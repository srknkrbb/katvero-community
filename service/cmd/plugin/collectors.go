// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"
)

type enrollmentRecord struct {
	CodeHash    string   `json:"codeHash,omitempty"`
	Until       int64    `json:"until,omitempty"`
	Expires     int64    `json:"expires,omitempty"`
	Managed     bool     `json:"managed,omitempty"`
	Previous    string   `json:"previous,omitempty"`
	Grace       int64    `json:"grace,omitempty"`
	Certificate []byte   `json:"certificate,omitempty"`
	ID          string   `json:"id,omitempty"`
	Org         int64    `json:"org"`
	Name        string   `json:"collector"`
	Pin         string   `json:"sha256"`
	Targets     []string `json:"targets"`
	Revoked     bool     `json:"revoked"`
}
type collectorHealth struct {
	CPU                                              *float64
	Seen, Sampled, Pending, Dropped, Skipped, Events int64
	Source                                           string
	System                                           map[string]int64
	Legacy                                           bool
}
type collectorView struct {
	Org         int64
	Name, State string
	Targets     []string
	Health      *collectorHealth
	Expires     int64
	Managed     bool
}

var registryLock sync.Mutex
var pinFormat = regexp.MustCompile("^[0-9a-f]{64}$")

func (c enrollmentRecord) valid() bool {
	if c.ID != "" && !pinFormat.MatchString(c.ID) {
		return false
	}
	if c.Org < 2 || !collectorName.MatchString(c.Name) || !pinFormat.MatchString(c.Pin) || len(c.Targets) < 1 || len(c.Targets) > 64 {
		return false
	}
	seen := map[string]bool{}
	for _, t := range c.Targets {
		if seen[t] || !edgeOwner(fmt.Sprintf("kvc:%d:%s:%s", c.Org, c.Name, t), c.Org) {
			return false
		}
		seen[t] = true
	}
	return true
}
func saveRegistry(path string, items []enrollmentRecord) error {
	f, e := os.CreateTemp(filepath.Dir(path), ".registry-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	e = json.NewEncoder(f).Encode(items)
	if e == nil {
		e = f.Sync()
	}
	if err := f.Close(); e == nil {
		e = err
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), path)
}
func serveCollectors(w http.ResponseWriter, r *http.Request, dir, registry, health string) {
	registryLock.Lock()
	defer registryLock.Unlock()
	path := filepath.Join(registry, "clients.json")
	if _, err := os.Stat(registry); err != nil {
		w.WriteHeader(503)
		return
	}
	items := []enrollmentRecord{}
	b, e := os.ReadFile(path)
	if e == nil {
		e = json.Unmarshal(b, &items)
	}
	if e != nil && !os.IsNotExist(e) {
		w.WriteHeader(500)
		return
	}
	for _, item := range items {
		if !item.valid() {
			w.WriteHeader(500)
			return
		}
	}
	if r.Method == "POST" {
		var input struct {
			Org     int64    `json:"org"`
			Name    string   `json:"collector"`
			Pin     string   `json:"sha256"`
			Targets []string `json:"targets"`
			Revoked bool     `json:"revoked"`
			Invite  bool     `json:"invite"`
		}
		if !decodeInput(w, r, &input, 16384) {
			w.WriteHeader(400)
			return
		}
		c := enrollmentRecord{Org: input.Org, Name: input.Name, Pin: input.Pin, Targets: input.Targets, Revoked: input.Revoked}
		var code string
		if input.Invite {
			if !enrollmentEnabled || c.Pin != "" || c.Revoked {
				w.WriteHeader(400)
				return
			}
			var secret [32]byte
			rand.Read(secret[:])
			code = hex.EncodeToString(secret[:])
			c.CodeHash = digest([]byte(code))
			c.Until = time.Now().Add(10 * time.Minute).Unix()
			rand.Read(secret[:])
			c.ID = hex.EncodeToString(secret[:])
			c.Pin = c.ID
		}
		if !c.Revoked {
			if !c.valid() {
				w.WriteHeader(400)
				return
			}
			if _, ok := readTenant(dir, c.Org); !ok {
				w.WriteHeader(409)
				return
			}
		}
		found := false
		for i, x := range items {
			if c.Name == x.Name && c.Org == x.Org {
				if code != "" && x.CodeHash != "" && !x.Revoked {
					items[i] = c
					found = true
					continue
				}
				if !c.Revoked || x.Revoked {
					w.WriteHeader(409)
					return
				}
				items[i].Revoked = true
				found = true
			} else if x.Pin == c.Pin {
				w.WriteHeader(409)
				return
			}
		}
		if c.Revoked && !found || !c.Revoked && len(items) >= 500 {
			w.WriteHeader(409)
			return
		}
		if !c.Revoked && !found {
			items = append(items, c)
		}
		if saveRegistry(path, items) != nil {
			w.WriteHeader(500)
			return
		}
		if code != "" {
			w.Header().Set("Cache-Control", "no-store")
			json.NewEncoder(w).Encode(map[string]any{"code": code, "until": c.Until})
			return
		}
	} else if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}
	out := []collectorView{}
	now := time.Now().Unix()
	for _, x := range items {
		v := collectorView{x.Org, x.Name, "Awaiting data", x.Targets, nil, x.Expires, x.Managed}
		key := x.Pin
		if x.ID != "" {
			key = x.ID
		}
		var h collectorHealth
		if data, e := os.ReadFile(filepath.Join(health, key)); e == nil && json.Unmarshal(data, &h) == nil {
			v.Health = &h
			switch {
			case now-h.Seen > 90:
				v.State = "Offline"
			case now-h.Sampled > 90 || h.Pending > 0:
				v.State = "Catching up"
			case h.Source == "unavailable":
				v.State = "Log source unavailable"
			case h.Legacy:
				v.State = "Legacy"
			default:
				v.State = "Online"
			}
		}
		if x.CodeHash != "" {
			v.State = "Pending enrollment"
			if x.Until <= now {
				v.State = "Code expired"
			}
		}
		if x.Managed && x.Expires <= now {
			v.State = "Certificate expired"
		}
		if x.Revoked {
			v.State = "Revoked"
		}
		out = append(out, v)
	}
	json.NewEncoder(w).Encode(out)
}
