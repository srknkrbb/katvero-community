package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

// The isolated lab publishes only two fixed service identities. No address or query comes from the client.
func setupLab() bool {
	b, e := os.ReadFile("/run/katvero-plans/setup.lab")
	return e == nil && string(b) == "rc8-fixtures" && managementLab()
}

type setupState struct {
	Org, Rev, Stamp, Verified, Sample                 int64
	Site, Mode, Asset, State, Author, Reviewer, Actor string
	Ready, Vote                                       bool
}

func targetOK(ctx context.Context, site string, auth bool) bool {
	if site != "primary" && site != "drc" {
		return false
	}
	client := http.Client{Transport: &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", "/run/katvero-setup/"+site+".sock")
	}}, Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	path := "/discover"
	if auth {
		path = "/verify"
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", "http://probe"+path, nil)
	res, e := client.Do(req)
	if e != nil {
		return false
	}
	defer res.Body.Close()
	var x struct {
		Site, Name, Service string
		Ready               bool
	}
	return res.StatusCode == 200 && json.NewDecoder(res.Body).Decode(&x) == nil && x.Name == "node-1" && x.Site == site && x.Service == "http-health" && x.Ready == auth
}
func (p *Plugin) setupInventory(r *http.Request, login, role, site string) string {
	read := r.Clone(r.Context())
	read.Method = "GET"
	read.Body = http.NoBody
	c := &flowCapture{status: 200}
	p.servers(c, read, "msp/servers/1/physical", login, role)
	var v struct {
		Org                int64
		Assets             []discoveredAsset
		Stale, SourceStale bool
	}
	if c.status != 200 || json.Unmarshal(c.Bytes(), &v) != nil || v.Org != 1 || v.Stale || v.SourceStale {
		return ""
	}
	id := ""
	for _, a := range v.Assets {
		if a.Site == site && a.Name == "node-1" {
			if id != "" {
				return ""
			}
			id = a.ID
		}
	}
	return id
}
func (p *Plugin) onboarding(w http.ResponseWriter, r *http.Request, org int64, login, role string) {
	if !setupLab() || org != 1 || p.orgID != 3 {
		w.WriteHeader(403)
		return
	}
	db := p.engine.DB
	ctx := r.Context()
	fail := func(n int) { w.WriteHeader(n) }
	if _, e := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS setup_events(org INTEGER,site TEXT,rev INTEGER,state TEXT,body TEXT,PRIMARY KEY(org,site,rev));
 CREATE TABLE IF NOT EXISTS setup_samples(org INTEGER,site TEXT,rev INTEGER,stamp INTEGER,ready INTEGER,PRIMARY KEY(org,site,rev))`); e != nil {
		fail(503)
		return
	}
	get := func(site string) (setupState, error) {
		x := setupState{Org: org, Site: site, State: "new"}
		var raw string
		e := db.QueryRowContext(ctx, "SELECT body FROM setup_events WHERE org=? AND site=? ORDER BY rev DESC LIMIT 1", org, site).Scan(&raw)
		if e == sql.ErrNoRows {
			return x, nil
		}
		if e != nil || json.Unmarshal([]byte(raw), &x) != nil || x.Org != org || x.Site != site {
			return x, fmt.Errorf("invalid record")
		}
		return x, nil
	}
	actor := identity(login)
	if r.Method == "POST" {
		var q struct {
			Mode, Site, Action, Profile string
			Base                        int64
		}
		if !strict(r, &q) || (q.Site != "primary" && q.Site != "drc") || (q.Mode != "plugin" && q.Mode != "stack") {
			fail(400)
			return
		}
		x, e := get(q.Site)
		if e != nil {
			fail(503)
			return
		}
		if x.Rev != q.Base || (x.Mode != "" && x.Mode != q.Mode && q.Action != "prepare") {
			fail(409)
			return
		}
		now := time.Now().Unix()
		switch q.Action {
		case "prepare":
			if x.State == "pending" || x.State == "monitoring" {
				fail(409)
				return
			}
			draft := settingsDraft{Metrics: "victoria_metrics", Logs: "loki"}
			if q.Mode == "stack" {
				draft.Enrich = true
				draft.Providers = []string{"local"}
				draft.Models = map[string]string{"local": "local"}
				draft.Mounted = true
			}
			if !healthy(workspaceHealth(ctx, draft)) {
				fail(503)
				return
			}
			x = setupState{Org: org, Rev: q.Base, Mode: q.Mode, Site: q.Site, State: "prepared"}
		case "discover":
			if x.State != "prepared" {
				fail(409)
				return
			}
			x.Asset = p.setupInventory(r, login, role, x.Site)
			if x.Asset == "" || !targetOK(ctx, x.Site, false) {
				fail(503)
				return
			}
			x.State = "discovered"
		case "verify":
			if x.State != "discovered" && x.State != "verified" {
				fail(409)
				return
			}
			if q.Profile != "lab-"+x.Site+"-health" {
				fail(403)
				return
			}
			if x.Asset != p.setupInventory(r, login, role, x.Site) || !targetOK(ctx, x.Site, true) {
				fail(503)
				return
			}
			x.Verified = now
			x.State = "verified"
		case "submit":
			if x.State != "verified" || now-x.Verified > 300 {
				fail(409)
				return
			}
			x.Author = actor
			x.State = "pending"
		case "approve", "reject":
			if x.State != "pending" {
				fail(409)
				return
			}
			if x.Author == actor {
				fail(403)
				return
			}
			x.Reviewer = actor
			x.State = "rejected"
			if q.Action == "approve" {
				if now-x.Verified > 300 || p.setupInventory(r, login, role, x.Site) != x.Asset {
					fail(409)
					return
				}
				if !targetOK(ctx, x.Site, true) {
					fail(503)
					return
				}
				x.State = "monitoring"
			}
		case "stop":
			if x.State != "monitoring" && x.State != "pending" {
				fail(409)
				return
			}
			x.State = "stopped"
		default:
			fail(400)
			return
		}
		x.Actor = actor
		x.Stamp = now
		x.Rev++
		raw, _ := json.Marshal(x)
		p.batchLock.Lock()
		res, err := db.ExecContext(ctx, `INSERT INTO setup_events SELECT ?,?,?,?,? WHERE (SELECT COALESCE(MAX(rev),0) FROM setup_events WHERE org=? AND site=?)=?`, org, x.Site, x.Rev, x.State, string(raw), org, x.Site, q.Base)
		p.batchLock.Unlock()
		if err != nil {
			fail(503)
			return
		}
		if n, _ := res.RowsAffected(); n != 1 {
			fail(409)
			return
		}
	}
	states := []setupState{}
	for _, site := range []string{"primary", "drc"} {
		x, e := get(site)
		if e != nil {
			fail(503)
			return
		}
		if x.State == "monitoring" {
			e = db.QueryRowContext(ctx, "SELECT stamp,ready FROM setup_samples WHERE org=? AND site=? AND rev=?", org, site, x.Rev).Scan(&x.Sample, &x.Ready)
			if e != nil && e != sql.ErrNoRows {
				fail(503)
				return
			}
		}
		x.Vote = role == "Editor" && x.State == "pending" && x.Author != actor
		states = append(states, x)
	}
	json.NewEncoder(w).Encode(map[string]any{"Org": org, "Editor": role == "Editor", "Rows": states})
}

func (p *Plugin) collectSetup(ctx context.Context) {
	if !setupLab() {
		return
	}
	for _, site := range []string{"primary", "drc"} {
		db := p.engine.DB
		var raw string
		if db.QueryRowContext(ctx, "SELECT body FROM setup_events WHERE org=1 AND site=? ORDER BY rev DESC LIMIT 1", site).Scan(&raw) != nil {
			continue
		}
		var x setupState
		if json.Unmarshal([]byte(raw), &x) != nil || x.State != "monitoring" || x.Org != 1 || x.Site != site || x.Author == x.Reviewer || x.Reviewer == "" {
			continue
		}
		if _, ok := p.deviceCustomer("1", x.Author, "Editor"); !ok {
			continue
		}
		if _, ok := p.deviceCustomer("1", x.Reviewer, "Editor"); !ok {
			continue
		}
		ok := targetOK(ctx, site, true)
		p.batchLock.Lock()
		func() {
			defer p.batchLock.Unlock()
			var rev int64
			if db.QueryRowContext(ctx, "SELECT MAX(rev) FROM setup_events WHERE org=1 AND site=?", site).Scan(&rev) != nil || rev != x.Rev {
				return
			}
			value := 0
			if ok {
				value = 1
			}
			now := time.Now().Unix()
			line := fmt.Sprintf("katvero_service_up{org=\"1\",site=%q,device=\"node-1\",service=\"http-health\",revision=\"%d\"} %d %d\n", site, x.Rev, value, now*1000)
			req, _ := http.NewRequestWithContext(ctx, "POST", "http://metrics:8428/api/v1/import/prometheus", strings.NewReader(line))
			resp, e := evidenceHTTP.Do(req)
			if e != nil {
				return
			}
			defer resp.Body.Close()
			if resp.StatusCode == 204 || resp.StatusCode == 200 {
				db.ExecContext(ctx, "INSERT OR REPLACE INTO setup_samples VALUES(1,?,?,?,?)", site, x.Rev, now, value)
			}
		}()
	}
}
func (p *Plugin) startSetup() {
	if p.orgID != 3 || p.msp == nil || !setupLab() {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	p.stopSetup = cancel
	p.setupWG.Add(1)
	go func() {
		defer p.setupWG.Done()
		tick := time.NewTicker(5 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				p.collectSetup(ctx)
			}
		}
	}()
}
