package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

func agentLab() bool {
	b, err := os.ReadFile("/run/katvero-plans/agents.lab")
	return err == nil && string(b) == "rc11" && setupLab()
}

// This endpoint is only available in the disposable MSP lab. The caller cannot
// supply a host, Grafana URL, query, playbook, user, profile or dashboard ID.
func (p *Plugin) monitorPlan(w http.ResponseWriter, r *http.Request, org int64, login, role string) {
	if !setupLab() || org != 1 || p.orgID != 3 {
		w.WriteHeader(403)
		return
	}
	var q struct {
		Asset, Control, Action string
		Base                   int64
	}
	var site, name string
	var stamp int64
	if strings.HasSuffix(r.URL.Path, "/workspace-operations") {
		if r.Method != "GET" || !agentLab() {
			w.WriteHeader(403)
			return
		}
		q.Action = "operations"
	} else if strings.HasSuffix(r.URL.Path, "/workspace-health") {
		if r.Method != "GET" || !agentLab() {
			w.WriteHeader(403)
			return
		}
		q.Action = "health"
	} else if r.Method == "POST" {
		if !strict(r, &q) || q.Asset == "" || q.Control == "" || q.Base < 0 {
			w.WriteHeader(400)
			return
		}
		switch q.Action {
		case "simulate", "approve":
			req := r.Clone(r.Context())
			req.Method = "GET"
			req.Body = http.NoBody
			c := &flowCapture{status: 200}
			p.servers(c, req, "msp/servers/1/physical", login, role)
			var v struct {
				Org                int64
				Assets             []discoveredAsset
				Stale, SourceStale bool
			}
			if c.status != 200 || json.Unmarshal(c.Bytes(), &v) != nil || v.Org != org || v.Stale || v.SourceStale {
				w.WriteHeader(409)
				return
			}
			for _, a := range v.Assets {
				if a.ID != q.Asset || a.Evidence == nil || a.Evidence.Stale {
					continue
				}
				for _, tip := range a.Recommendations {
					if agentLab() && (a.Name != "node-2" || q.Control != "node_exporter") {
						continue
					}
					if tip.Control == q.Control && (tip.Action == "add" || tip.Action == "repair") {
						site, name, stamp = a.Site, a.Name, a.Evidence.At
					}
				}
			}
			if site == "" {
				w.WriteHeader(409)
				return
			}
		case "reject", "rollback":
		default:
			w.WriteHeader(400)
			return
		}
	} else {
		q.Action = "read"
	}
	raw, _ := json.Marshal(map[string]any{"request": q, "actor": identity(login), "editor": role == "Editor", "site": site, "name": name, "stamp": stamp})
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", "/run/katvero-monitor/worker.sock")
	}}
	req, _ := http.NewRequestWithContext(r.Context(), "POST", "http://worker/plan", bytes.NewReader(raw))
	res, err := (&http.Client{Timeout: 45 * time.Second, Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(req)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		w.WriteHeader(res.StatusCode)
		return
	}
	type buffer struct{ Count, Bytes, Age int64 }
	var result struct {
		At       int64
		Services []struct{ Name, State string }
		Jobs     []struct {
			Site, Name, Control, State string
			Rev, At                    int64
		}
		Sites []struct {
			Site              string
			Rotation, Spool   string
			Last, Next, Limit int64
			Metrics, Logs     buffer
		}
		Backup struct {
			At, Restored, Duration, Bytes, Count int64
			State                                string
		}
		Health []struct {
			Site, Name, Service, Metrics, Logs string
			MetricAt, LogAt                    int64
		}
		Editor bool
		Rows   []struct {
			Asset, Control, State, UID string
			Rev                        int64
			Vote                       bool
		}
	}
	if json.NewDecoder(res.Body).Decode(&result) != nil {
		w.WriteHeader(502)
		return
	}
	json.NewEncoder(w).Encode(result)
}
