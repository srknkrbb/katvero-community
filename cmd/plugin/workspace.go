package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"
)

// Only the disposable RC7 fixture mounts both markers.
func managementLab() bool {
	b, err := os.ReadFile("/run/katvero-plans/workspace.lab")
	return err == nil && string(b) == "isolated-rc7" && evidenceLab()
}

type workspaceEntry struct {
	ID                               int64
	Kind, Asset, Scope, State, Actor string
	At                               int64
	CanVote                          bool
}

func (p *Plugin) workspace(w http.ResponseWriter, r *http.Request, path, login, role string) {
	parts := strings.Split(path, "/")
	deny := func() { w.WriteHeader(403) }
	if len(parts) != 4 || r.URL.RawQuery != "" || !managementLab() || (r.Method != "GET" && r.Method != "POST") {
		deny()
		return
	}
	c, ok := p.deviceCustomer(parts[2], login, role)
	if !ok || c.Source != "assets" || role != "Editor" && (role != "Viewer" || r.Method != "GET") {
		deny()
		return
	}
	if r.Method == "POST" {
		if strings.Split(r.Header.Get("Content-Type"), ";")[0] != "application/json" {
			deny()
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 8192)
	}
	switch parts[3] {
	case "workspace-monitor", "workspace-health", "workspace-operations":
		p.monitorPlan(w, r, c.Org, login, role)
		return
	case "workspace-setup":
		p.onboarding(w, r, c.Org, login, role)
		return
	case "workspace-settings":
		p.settings(w, r, "settings", c.Org, login)
		return
	case "workspace-rollout":
		p.rolloutSettings(w, r, c.Org, login)
		return
	case "workspace-records":
	default:
		deny()
		return
	}
	var q struct {
		Kind, Asset, Scope, Action string
		ID                         int64
		Revision                   int64
	}
	ctx := r.Context()
	db := p.engine.DB
	fail := func() { w.WriteHeader(503) }
	_, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS workspace_review(id INTEGER PRIMARY KEY,org INTEGER NOT NULL,kind TEXT NOT NULL,asset TEXT NOT NULL,scope TEXT NOT NULL,stamp INTEGER NOT NULL,author TEXT NOT NULL,created INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'pending',reviewer TEXT NOT NULL DEFAULT '',decided INTEGER NOT NULL DEFAULT 0,UNIQUE(org,kind,asset,scope,stamp))`)
	if err != nil {
		fail()
		return
	}
	if r.Method == "POST" {
		if !strict(r, &q) || q.Revision <= 0 || len(q.Scope) > 180 || len(q.Asset) > 64 {
			w.WriteHeader(400)
			return
		}
		read := r.Clone(ctx)
		read.Method = "GET"
		read.Body = http.NoBody
		cap := &flowCapture{status: 200}
		p.servers(cap, read, "msp/servers/"+parts[2]+"/physical", login, role)
		var v struct {
			Org, Revision      int64
			Stale, SourceStale bool
			Assets             []discoveredAsset
			Drill              *inventoryDrill
		}
		if cap.status != 200 || json.Unmarshal(cap.Bytes(), &v) != nil || v.Org != c.Org || v.Stale || v.SourceStale || v.Revision != q.Revision {
			w.WriteHeader(409)
			return
		}
		valid := false
		for _, a := range v.Assets {
			if a.ID != q.Asset {
				continue
			}
			switch q.Kind {
			case "discovery":
				valid = a.Review != "" && q.Scope == a.Site
			case "profile":
				if a.Evidence != nil && !a.Evidence.Stale {
					for proto, choice := range a.Evidence.Profiles {
						if strings.HasPrefix(choice, "candidate:") && q.Scope == proto+"|"+choice {
							valid = true
						}
					}
				}
			case "automation":
				valid = a.Evidence != nil && a.Evidence.Plan != nil && a.Evidence.Plan.Status == "simulated" && q.Scope == strings.Join(a.Evidence.Plan.Controls, ",")+"|"+a.Evidence.Plan.Solution
			}
		}
		if q.Kind == "recovery" && v.Drill != nil && q.Asset == "inventory" && q.Scope == fmt.Sprint(v.Drill.At) {
			valid = true
		}
		if !valid {
			w.WriteHeader(409)
			return
		}
		now := time.Now().Unix()
		actor := identity(login)
		if q.Action == "submit" && q.ID == 0 {
			res, e := db.ExecContext(ctx, `INSERT INTO workspace_review(org,kind,asset,scope,stamp,author,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`, c.Org, q.Kind, q.Asset, q.Scope, q.Revision, actor, now)
			if e != nil {
				fail()
				return
			}
			if n, _ := res.RowsAffected(); n != 1 {
				w.WriteHeader(409)
				return
			}
		} else if (q.Action == "approve" || q.Action == "reject") && q.ID > 0 {
			res, e := db.ExecContext(ctx, `UPDATE workspace_review SET state=?,reviewer=?,decided=? WHERE org=? AND id=? AND kind=? AND asset=? AND scope=? AND stamp=? AND state='pending' AND author<>? AND created>? `, q.Action, actor, now, c.Org, q.ID, q.Kind, q.Asset, q.Scope, q.Revision, actor, now-86400)
			if e != nil {
				fail()
				return
			}
			if n, _ := res.RowsAffected(); n != 1 {
				w.WriteHeader(409)
				return
			}
		} else {
			w.WriteHeader(400)
			return
		}
	}
	rows, e := db.QueryContext(ctx, `SELECT id,kind,asset,scope,stamp,author,created,state,reviewer,decided FROM workspace_review WHERE org=? ORDER BY id DESC LIMIT 500`, c.Org)
	if e != nil {
		fail()
		return
	}
	defer rows.Close()
	type item struct {
		workspaceEntry
		Revision, Decided int64
		Reviewer          string
	}
	records := []item{}
	for rows.Next() {
		var x item
		if rows.Scan(&x.ID, &x.Kind, &x.Asset, &x.Scope, &x.Revision, &x.Actor, &x.At, &x.State, &x.Reviewer, &x.Decided) != nil {
			fail()
			return
		}
		x.CanVote = role == "Editor" && x.Actor != identity(login) && x.State == "pending" && x.At > time.Now().Unix()-86400
		records = append(records, x)
	}
	if rows.Err() != nil {
		fail()
		return
	}
	json.NewEncoder(w).Encode(map[string]any{"Org": c.Org, "Editor": role == "Editor", "Records": records})
}

func workspaceHealth(ctx context.Context, d settingsDraft) []healthResult {
	urls := map[string]string{"grafana": "http://127.0.0.1:3000/api/health", "metrics": "http://metrics:8428/api/v1/query?query=vector%281%29", "logs": "http://logs:3100/loki/api/v1/query?query=vector%281%29"}
	if d.Metrics != "victoria_metrics" {
		delete(urls, "metrics")
	}
	if d.Logs != "loki" {
		delete(urls, "logs")
	}

	checks := []healthResult{}
	for _, probe := range labPlan(d) {
		if probe.service == "local" && d.Mounted && d.Models["local"] == "local" {
			checks = append(checks, probeSocket(ctx, reviewSocket, probe))
			continue
		}
		start := time.Now()
		x := healthResult{Service: probe.service, Status: "unconfigured"}
		if url, ok := urls[probe.service]; ok {
			x.Attempts = 1
			x.Status = "unreachable"
			var data json.RawMessage
			if loadEvidence(ctx, url, &data) && serviceReady(probe.service, data) {
				x.Status = "ok"
			}
		}
		x.MS = time.Since(start).Milliseconds()
		checks = append(checks, x)
	}
	return checks
}

// This is short-lived test evidence only. Grafana never receives a Vault client.
func vaultProbe(org, revision, now int64) int64 {
	if org != 1 || !managementLab() {
		return 0
	}
	b, err := os.ReadFile("/run/katvero-plans/vault-1.json")
	var v struct{ Org, Revision, At int64 }
	if err != nil || len(b) > 256 || json.Unmarshal(b, &v) != nil || v.Org != org || v.Revision != revision || v.At < revision || v.At > now+5 || now-v.At > 1800 {
		return 0
	}
	return v.At
}
