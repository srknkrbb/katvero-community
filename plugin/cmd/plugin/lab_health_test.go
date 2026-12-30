package main

import (
	"context"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"signalbrief/internal/brief"
	"sync/atomic"
	"testing"
	"time"
)

const vectorOK = `{"status":"success","data":{"resultType":"vector","result":[{"value":[1,"1"]}]}}`

func mockLab(t *testing.T, override func(http.ResponseWriter, *http.Request) bool) string {
	t.Helper()
	root, err := os.MkdirTemp("", "kv-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(root) })
	dir := filepath.Join(root, "1")
	if err = os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"grafana", "local", "openai"} {
		ln, e := net.Listen("unix", filepath.Join(dir, id+".sock"))
		if e != nil {
			t.Fatal(e)
		}
		server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "GET" || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
				t.Error("unexpected method or credentials")
				w.WriteHeader(400)
				return
			}
			if override != nil && override(w, r) {
				return
			}
			if id != "grafana" && r.URL.Path == "/health" {
				w.Write([]byte(`{"status":"ok"}`))
				return
			}
			switch r.URL.Path {
			case "/api/health":
				w.Write([]byte(`{"database":"ok"}`))
			case "/api/datasources/proxy/uid/victoria_metrics/api/v1/query", "/api/datasources/proxy/uid/loki/loki/api/v1/query":
				if r.URL.Query().Get("query") != "vector(1)" {
					t.Error("unexpected query")
				}
				w.Write([]byte(vectorOK))
			default:
				w.WriteHeader(404)
			}
		})}
		go server.Serve(ln)
		t.Cleanup(func() { server.Close() })
	}
	return root
}
func TestHealthGate(t *testing.T) {
	var hits atomic.Int32
	p := Plugin{labDir: mockLab(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch r.URL.Path {
		case "/flaky":
			if hits.Add(1) == 1 {
				w.WriteHeader(503)
			} else {
				w.Write([]byte(`{"database":"ok"}`))
			}
		case "/bad":
			w.Write([]byte(`{"database":"error"}`))
		case "/redirect":
			http.Redirect(w, r, "/api/health", 302)
		case "/timeout":
			<-r.Context().Done()
		default:
			return false
		}
		return true
	})}
	for _, tc := range []struct{ path, status string }{{"/flaky", "ok"}, {"/bad", "invalid"}, {"/redirect", "http"}, {"/timeout", "timeout"}} {
		t.Run(tc.path, func(t *testing.T) {
			r := p.checkService(context.Background(), 1, labProbe{"grafana", "grafana", tc.path})
			t.Logf("%s after %d attempts (%d ms)", r.Status, r.Attempts, r.MS)
			if r.Status != tc.status || r.Attempts != 2 {
				t.Fatal(r)
			}
		})
	}
	d := settingsDraft{Metrics: "victoria_metrics", Logs: "loki", Enrich: true, Providers: []string{"local", "openai"}}
	if checks := p.labChecks(context.Background(), 1, d); !healthy(checks) || len(checks) != 5 {
		t.Fatal(checks)
	}
	if healthy(p.labChecks(context.Background(), 2, d)) {
		t.Fatal("organization isolation")
	}
	if healthy((&Plugin{}).labChecks(context.Background(), 1, d)) {
		t.Fatal("unconfigured lab passed")
	}
	d.Enrich = false
	if len(labPlan(d)) != 3 {
		t.Fatal("inactive AI")
	}
	if serviceReady("metrics", []byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`)) {
		t.Fatal("empty query result")
	}
}
func TestHealthRollback(t *testing.T) {
	var fail atomic.Bool
	p := Plugin{labDir: mockLab(t, func(w http.ResponseWriter, r *http.Request) bool {
		if fail.Load() && r.URL.Path == "/api/health" {
			w.WriteHeader(503)
			return true
		}
		if r.URL.Path == "/api/datasources/proxy/uid/slow/loki/api/v1/query" {
			select {
			case <-r.Context().Done():
			case <-time.After(2 * time.Second):
			}
			return true
		}
		return false
	})}
	exerciseRollout(t, &p, func() { fail.Store(true) })
}

func TestMissingLabNeverActivates(t *testing.T) {
	db, err := brief.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE katvero_lab(org INTEGER PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL)"); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	var step rollout
	ok, err := (&Plugin{}).applyLab(ctx, tx, 1, 1, labDraft(), &step, nil)
	if err != nil || ok || len(step.Checks) != 4 || len(step.Recovery) != 0 || step.Checks[0].Status != "unconfigured" {
		t.Fatal("unsafe first activation")
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	var n int
	if db.QueryRow("SELECT COUNT(*) FROM katvero_lab").Scan(&n) != nil || n != 0 {
		t.Fatal("candidate survived")
	}
}
