package main

import (
	"context"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"net/http"
	"net/http/httptest"
	"signalbrief/internal/brief"
	"strings"
	"testing"
	"time"
)

func TestNative(t *testing.T) {
	d, err := brief.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	p := Plugin{orgID: 1, hook: strings.Repeat("x", 32)}
	calls := 0
	p.engine = brief.Engine{DB: d, Timeout: time.Second, Providers: []string{"local"}, Decide: func(context.Context, string, []string, []string) (string, error) { calls++; return "check_path", nil }}
	request := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/analyze", strings.NewReader(`{"alerts":[{"fingerprint":"test","startsAt":"2026-01-01T00:00:00Z","status":"firing","labels":{"host":"web","site":"lab","incident_signal":"path"}}]}`))
		r.Header.Set("X-SignalBrief-Key", p.hook)
		r = r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: 1, User: &backend.User{Role: "Viewer"}}))
		w := httptest.NewRecorder()
		p.serve(w, r)
		return w
	}
	for i := 0; i < 2; i++ {
		w := request()
		if w.Code != 200 || !strings.Contains(w.Body.String(), "check_path") {
			t.Fatal(w.Code)
		}
	}
	if calls != 1 {
		t.Fatal("duplicate analysis")
	}
	p.engine.Send = func(context.Context, brief.Case) error { t.Fatal("second sender"); return nil }
	if request().Code != 409 {
		t.Fatal("dual delivery allowed")
	}
}
