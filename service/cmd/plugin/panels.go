// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	_ "image/png"
	"net/http"
	"net/url"
	"strings"
	"sync"
)

type panelRecord struct {
	Vendor, Model, Revision, Kind, Side, Source, Credit, License string
	Units                                                        int
	Photo                                                        []byte
	Approved                                                     bool
}
type panelList struct {
	Version int
	Items   []panelRecord
}
type panelEdit struct {
	Version int
	Item    panelRecord
	Remove  bool
}

var panelLock sync.Mutex

func panelID(v panelRecord) string {
	return strings.ToLower(strings.Join(strings.Fields(v.Vendor+" "+v.Model), " ") + "|" + strings.Join(strings.Fields(v.Revision), " ") + "|" + v.Kind + "|" + v.Side)
}
func validatePhoto(p *panelRecord) bool {
	if !p.Approved || p.Units < 1 || p.Units > 52 || (p.Kind != "Server" && p.Kind != "Storage" && p.Kind != "Switch") || (p.Side != "Front" && p.Side != "Rear") {
		return false
	}
	for _, v := range []string{p.Vendor, p.Model, p.Revision, p.Credit, p.License} {
		if !planText.MatchString(v) || strings.TrimSpace(v) == "" {
			return false
		}
	}
	if !planText.MatchString(p.Vendor + " " + p.Model) {
		return false
	}
	if p.Source != "Original" {
		u, e := url.Parse(p.Source)
		if e != nil || len(p.Source) > 400 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return false
		}
	}
	if len(p.Photo) > 480000 {
		return false
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(p.Photo))
	if err != nil || cfg.Width < 200 || cfg.Height < 20 || cfg.Width > 4096 || cfg.Height > 2048 || cfg.Width*cfg.Height > 3200000 {
		return false
	}
	im, _, err := image.Decode(bytes.NewReader(p.Photo))
	if err != nil {
		return false
	}
	var b bytes.Buffer
	if jpeg.Encode(&b, im, &jpeg.Options{Quality: 88}) != nil || b.Len() > 150000 {
		return false
	}
	p.Photo = b.Bytes()
	return true
}
func servePanels(w http.ResponseWriter, r *http.Request, dir string) {
	if r.URL.RawQuery != "" || (r.Method != "GET" && r.Method != "POST") {
		w.WriteHeader(405)
		return
	}
	panelLock.Lock()
	defer panelLock.Unlock()
	db, err := openJournal(dir)
	if err != nil {
		w.WriteHeader(500)
		return
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE IF NOT EXISTS rack_panels(id INTEGER PRIMARY KEY,rev INTEGER,body TEXT); INSERT OR IGNORE INTO rack_panels VALUES(1,0,'[]')"); err != nil {
		w.WriteHeader(500)
		return
	}
	var list panelList
	var data string
	if db.QueryRow("SELECT rev,body FROM rack_panels WHERE id=1").Scan(&list.Version, &data) != nil || json.Unmarshal([]byte(data), &list.Items) != nil {
		w.WriteHeader(500)
		return
	}
	if r.Method == "POST" {
		var e panelEdit
		if !decodeInput(w, r, &e, 680000) {
			w.WriteHeader(400)
			return
		}
		if list.Version != e.Version {
			w.WriteHeader(409)
			return
		}
		idx := -1
		for i, v := range list.Items {
			if panelID(v) == panelID(e.Item) {
				idx = i
				break
			}
		}
		if e.Remove {
			if idx < 0 {
				w.WriteHeader(404)
				return
			}
			list.Items = append(list.Items[:idx], list.Items[idx+1:]...)
		} else {
			if idx >= 0 {
				w.WriteHeader(409)
				return
			}
			if len(list.Items) >= 100 || !validatePhoto(&e.Item) {
				w.WriteHeader(400)
				return
			}
			list.Items = append(list.Items, e.Item)
		}
		raw, err := json.Marshal(list.Items)
		if err != nil || len(raw) > 3200000 {
			w.WriteHeader(413)
			return
		}
		result, err := db.Exec("UPDATE rack_panels SET rev=rev+1,body=? WHERE id=1 AND rev=?", string(raw), list.Version)
		if err != nil {
			w.WriteHeader(500)
			return
		}
		if n, _ := result.RowsAffected(); n != 1 {
			w.WriteHeader(409)
			return
		}
		list.Version++
	}
	json.NewEncoder(w).Encode(list)
}
