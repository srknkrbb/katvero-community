package main

import (
	"context"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"signalbrief/internal/brief"
)

func TestOrganizationBoundary(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("SIGNALBRIEF_DIR", dir)
	t.Setenv("SIGNALBRIEF_SOCKET", "/not-a-lab-socket")
	old := testLabDir
	testLabDir = "/lab"
	t.Cleanup(func() { testLabDir = old })
	if _, err := create(context.Background(), backend.AppInstanceSettings{}); err == nil {
		t.Fatal("missing organization accepted")
	}
	open := func(org int64, secret string) *Plugin {
		ctx := backend.WithPluginContext(context.Background(), backend.PluginContext{OrgID: org})
		instance, err := create(ctx, backend.AppInstanceSettings{JSONData: []byte(`{"customer":"same","providers":["local"],"mountedLocal":true}`), DecryptedSecureJSONData: map[string]string{"webhookKey": secret}})
		if err != nil {
			t.Fatal(err)
		}
		p := instance.(*Plugin)
		t.Cleanup(p.Dispose)
		return p
	}
	a, b := open(1, strings.Repeat("a", 32)), open(2, strings.Repeat("b", 32))
	if a.snapshotDir == b.snapshotDir || localSocket(a.config, 1) == localSocket(b.config, 2) {
		t.Fatal("shared resources")
	}
	a.mutation.Lock()
	if !b.mutation.TryLock() {
		t.Fatal("one customer blocked another")
	}
	b.mutation.Unlock()
	a.mutation.Unlock()
	for _, path := range []string{"organization", "cases", "operations", "settings", "interventions", "verification/job", "continuity", "recovery", "reviews"} {
		req := httptest.NewRequest("GET", "/"+path, nil)
		req = req.WithContext(backend.WithPluginContext(req.Context(), backend.PluginContext{OrgID: 2, User: &backend.User{Role: "Admin", Login: "admin"}}))
		w := httptest.NewRecorder()
		a.serve(w, req)
		if w.Code != 403 {
			t.Fatal("mismatched org", path)
		}
	}
	req := httptest.NewRequest("POST", "/events", strings.NewReader("{}"))
	req.Header.Set("X-SignalBrief-Key", a.hook)
	req = req.WithContext(backend.WithPluginContext(req.Context(), backend.PluginContext{OrgID: 2, User: &backend.User{Role: "Admin", Login: "admin"}}))
	w := httptest.NewRecorder()
	b.serve(w, req)
	if w.Code != 403 {
		t.Fatal("foreign hook accepted")
	}
	if err := bindStore(a.engine.DB, 2); err == nil {
		t.Fatal("wrong owner accepted")
	}
	if err := bindStore(a.engine.DB, 1); err != nil {
		t.Fatal(err)
	}
}

func TestUnboundLabStore(t *testing.T) {
	db, err := brief.Open(filepath.Join(t.TempDir(), "cases.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = ensureLab(db); err != nil {
		t.Fatal(err)
	}
	if bindStore(db, 1) == nil {
		t.Fatal("unowned archive automatically assigned")
	}
}
