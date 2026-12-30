package main

import (
	"encoding/json"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"signalbrief/internal/brief"
	"strings"
	"testing"
)

func TestSettings(t *testing.T) {
	path := filepath.Join(t.TempDir(), "draft.db")
	db, err := brief.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	cfg := brief.Config{Order: []string{"local"}, MountedLocal: true}
	p := Plugin{engine: brief.Engine{DB: db}, config: cfg}
	defer func() { p.engine.DB.Close() }()
	request := func(org int64, role, path, body string, status int) string {
		method := "POST"
		if body == "" {
			method = "GET"
		}
		r := httptest.NewRequest(method, "/"+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r = r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: org, User: &backend.User{Login: "admin-demo", Role: role}}))
		w := httptest.NewRecorder()
		p.orgID = org // Simulate SDK instance selection while testing row-level isolation.
		p.serve(w, r)
		if w.Code != status {
			t.Fatalf("%s expected %d got %d", path, status, w.Code)
		}
		return w.Body.String()
	}
	draft := `{"format":"katvero-draft-1","providers":["local"],"models":{"local":"local","openai":"","azure":"","anthropic":"","gemini":""},"cloudConsent":false,"mountedLocal":true,"azureResource":"","metrics":"victoria_metrics","logs":"loki","enrich":true,"ttl":90,"pending":120,"editorSubmit":true,"editorLow":true,"execution":"simulation","delivery":"grafana-email","selfApproval":false,"highAdmins":2}`
	body := `{"base":0,"draft":` + draft + `}`
	request(1, "Editor", "settings", body, 403)
	request(1, "Viewer", "settings", "", 403)
	request(1, "Admin", "settings", strings.Replace(body, "simulation", "run", 1), 400)
	request(1, "Admin", "settings", strings.Replace(body, `"ttl":90`, `"ttl":120`, 1), 400)
	request(1, "Admin", "settings", strings.Replace(body, `"format"`, `"unexpected":1,"format"`, 1), 400)
	request(1, "Admin", "settings", body, 200)
	request(1, "Admin", "settings", body, 409)
	request(1, "Admin", "settings", strings.NewReplacer(`"base":0`, `"base":1`, `"ttl":90`, `"ttl":60`).Replace(body), 200)
	request(2, "Admin", "settings", `{"base":0,"source":1}`, 409)
	if strings.TrimSpace(request(2, "Admin", "settings", "", 200)) != "[]" {
		t.Fatal("org isolation")
	}
	request(1, "Admin", "settings", `{"base":2,"source":1}`, 200)
	db.Close()
	p.engine.DB, err = brief.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	var history []settingsRevision
	if json.Unmarshal([]byte(request(1, "Admin", "settings", "", 200)), &history) != nil || len(history) != 3 || history[0].Source != 1 || history[0].Draft.TTL != 90 || history[1].Draft.TTL != 60 || history[0].Actor != "admin-demo" {
		t.Fatal("restore or persistence")
	}
	socket := filepath.Join(t.TempDir(), "test.sock")
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	srv := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/v1/chat/completions" {
			t.Error("unexpected request")
		}
		w.Write([]byte(`{"choices":[{"message":{"content":"inspect"}}]}`))
	})}
	defer srv.Close()
	go srv.Serve(ln)
	provider := brief.Provider{Config: cfg, Socket: socket}
	p.engine.Decide = provider.Request
	probe := `{"provider":"local","draft":` + draft + `}`
	request(1, "Editor", "settings/test", probe, 403)
	request(1, "Admin", "settings/test", strings.Replace(probe, `"provider":"local"`, `"provider":"azure"`, 1), 409)
	if strings.TrimSpace(request(1, "Admin", "settings/test", probe, 200)) != `{"ok":true}` {
		t.Fatal("local probe")
	}
	srv.Close()
	if strings.TrimSpace(request(1, "Admin", "settings/test", probe, 200)) != `{"ok":false}` {
		t.Fatal("failed probe")
	}
}
