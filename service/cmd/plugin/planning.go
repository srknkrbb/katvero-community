// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"encoding/json"
	"net/http"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
)

type targetBinding struct{ Service, Instance string }
type rackUnit struct {
	Bindings                            []targetBinding `json:",omitempty"`
	HardwareRevision                    string          `json:",omitempty"`
	Name, Model, Kind, Parent, Services string
	U, Size                             int
}
type cabinet struct {
	Name    string
	Height  int
	Devices []rackUnit
}
type datacenter struct {
	Name  string
	Racks []cabinet
}
type planningCustomer struct {
	Networks    []networkScope `json:",omitempty"`
	Interval    int            `json:",omitempty"`
	GrafanaOrg  int64          `json:",omitempty"`
	Datacenters []datacenter
	Name        string
	Racks       []cabinet `json:",omitempty"`
}
type capacityPlan struct {
	Revision  int
	Customers []planningCustomer
}

var planText = regexp.MustCompile(`^[\pL\pN .,()_+/:#-]{1,100}$`)

func validPlan(p capacityPlan) bool {
	if p.Customers == nil || len(p.Customers) > 100 {
		return false
	}
	names := map[string]bool{}
	unique := func(set map[string]bool, s string) bool {
		k := strings.ToLower(strings.TrimSpace(s))
		if k == "" || !planText.MatchString(s) || set[k] {
			return false
		}
		set[k] = true
		return true
	}
	orgs := map[int64]bool{}
	targets := map[string]bool{}
	for _, c := range p.Customers {
		if c.GrafanaOrg != 0 {
			if c.GrafanaOrg < 2 || c.GrafanaOrg > 2147483647 || orgs[c.GrafanaOrg] {
				return false
			}
			orgs[c.GrafanaOrg] = true
		}
		if !validNetworks(c) || !unique(names, c.Name) || c.Racks != nil || c.Datacenters == nil || len(c.Datacenters) > 100 {
			return false
		}
		sites := map[string]bool{}
		for _, dc := range c.Datacenters {
			if !unique(sites, dc.Name) || dc.Racks == nil || len(dc.Racks) > 100 {
				return false
			}
			racks := map[string]bool{}
			devices := map[string]bool{}
			for _, r := range dc.Racks {
				if !unique(racks, r.Name) || r.Height < 1 || r.Height > 52 || r.Devices == nil || len(r.Devices) > 200 {
					return false
				}
				var used [53]bool
				hosts := map[string]bool{}
				for _, d := range r.Devices {
					if d.Kind == "Server" {
						hosts[d.Name] = true
					}
				}
				for _, d := range r.Devices {
					services := map[string]bool{"": true}
					for _, svc := range strings.Split(d.Services, ",") {
						services[strings.TrimSpace(svc)] = true
					}
					for _, b := range d.Bindings {
						if !edgeOwner(b.Instance, c.GrafanaOrg) || !services[b.Service] || !instanceLabel.MatchString(b.Instance) || targets[b.Instance] {
							return false
						}
						targets[b.Instance] = true
					}
					if d.HardwareRevision != "" && (d.Kind == "VM" || !planText.MatchString(d.HardwareRevision)) {
						return false
					}
					if !unique(devices, d.Name) || !planText.MatchString(d.Model) || (d.Services != "" && !planText.MatchString(d.Services)) {
						return false
					}
					if d.Kind == "VM" {
						if !hosts[d.Parent] || d.U != 0 || d.Size != 0 {
							return false
						}
						continue
					}
					if (d.Kind != "Server" && d.Kind != "Switch" && d.Kind != "Storage") || d.Parent != "" || d.U < 1 || d.Size < 1 || d.Size > 52 || d.U > r.Height-d.Size+1 {
						return false
					}
					for u := d.U; u < d.U+d.Size; u++ {
						if used[u] {
							return false
						}
						used[u] = true
					}
				}
			}
		}
	}
	return true
}

var collectorName = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)

func edgeOwner(instance string, org int64) bool {
	if !strings.HasPrefix(instance, "kvc:") {
		return true
	}
	parts := strings.SplitN(instance, ":", 4)
	if len(parts) != 4 || !collectorName.MatchString(parts[2]) {
		return false
	}
	id, e := strconv.ParseInt(parts[1], 10, 32)
	if e != nil || id < 2 || strconv.FormatInt(id, 10) != parts[1] || org != 0 && id != org {
		return false
	}
	target, e := netip.ParseAddrPort(parts[3])
	return e == nil && target.Addr().Is4() && target.Addr().IsPrivate() && target.Port() > 0 && target.String() == parts[3]
}

var instanceLabel = regexp.MustCompile(`^[a-zA-Z0-9_.:\[\]-]{1,160}$`)

func migratePlan(p *capacityPlan) {
	for i := range p.Customers {
		c := &p.Customers[i]
		if c.Datacenters == nil {
			c.Datacenters = []datacenter{}
			if len(c.Racks) > 0 {
				c.Datacenters = append(c.Datacenters, datacenter{"Unassigned", c.Racks})
			}
			c.Racks = nil
		}
	}
}
func servePlanning(w http.ResponseWriter, r *http.Request, dir string) {
	if r.URL.RawQuery != "" || (r.Method != "GET" && r.Method != "POST") {
		w.WriteHeader(405)
		return
	}
	db, err := openJournal(dir)
	if err != nil {
		w.WriteHeader(500)
		return
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE IF NOT EXISTS cabinet_plan(id INTEGER PRIMARY KEY,rev INTEGER,body TEXT); INSERT OR IGNORE INTO cabinet_plan VALUES(1,0,'[]')"); err != nil {
		w.WriteHeader(500)
		return
	}
	var p capacityPlan
	if r.Method == "POST" {
		if !decodeInput(w, r, &p, 128000) || !validPlan(p) {
			w.WriteHeader(400)
			return
		}
		data, _ := json.Marshal(p.Customers)
		tx, e := db.Begin()
		if e != nil {
			w.WriteHeader(500)
			return
		}
		defer tx.Rollback()
		if _, e = tx.Exec("CREATE TABLE IF NOT EXISTS target_owners(instance TEXT PRIMARY KEY,org INTEGER NOT NULL)"); e != nil {
			w.WriteHeader(500)
			return
		}
		for _, c := range p.Customers {
			if c.GrafanaOrg == 0 {
				continue
			}
			for target := range customerTargets(c) {
				if _, e = tx.Exec("INSERT OR IGNORE INTO target_owners(instance,org) VALUES(?,?)", target, c.GrafanaOrg); e != nil {
					w.WriteHeader(500)
					return
				}
				var owner int64
				if tx.QueryRow("SELECT org FROM target_owners WHERE instance=?", target).Scan(&owner) != nil || owner != c.GrafanaOrg {
					w.WriteHeader(409)
					return
				}
			}
		}
		res, e := tx.Exec("UPDATE cabinet_plan SET rev=rev+1,body=? WHERE id=1 AND rev=?", string(data), p.Revision)
		if e != nil {
			w.WriteHeader(500)
			return
		}
		if n, _ := res.RowsAffected(); n != 1 {
			w.WriteHeader(409)
			return
		}
		if tx.Commit() != nil {
			w.WriteHeader(500)
			return
		}
		p.Revision++
	} else {
		var data string
		if db.QueryRow("SELECT rev,body FROM cabinet_plan WHERE id=1").Scan(&p.Revision, &data) != nil || json.Unmarshal([]byte(data), &p.Customers) != nil {
			w.WriteHeader(500)
			return
		}
	}
	migratePlan(&p)
	json.NewEncoder(w).Encode(p)
}
