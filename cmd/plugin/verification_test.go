package main

import (
	"encoding/json"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVerification(t *testing.T) {
	root := t.TempDir()
	request := func(org int64, method string, status int) testReport {
		r := httptest.NewRequest(method, "/verification", nil)
		w := httptest.NewRecorder()
		verification(w, r, org, root)
		if w.Code != status {
			t.Fatalf("unexpected report status %d", w.Code)
		}
		var result testReport
		if status == 200 && json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatal("invalid JSON")
		}
		return result
	}
	run := testRun{At: 100, Seconds: 42, Versions: map[string]string{"plugin": "0.5.2", "grafana": "13.3.2", "logs": "3.7.11", "metrics": "v1.157.0", "local": "1643806f19c1"}, Tests: map[string]string{}, Snapshots: map[string]map[string]string{}}
	for _, id := range testIDs {
		run.Tests[id] = "skip"
	}
	run.Tests["ui"] = "fail"
	save := func() {
		body, _ := json.Marshal(testReport{"kv-tests-1", []testRun{run}})
		if err := os.WriteFile(filepath.Join(root, "1.json"), body, 0600); err != nil {
			t.Fatal(err)
		}
	}
	save()
	if len(request(1, "GET", 200).Runs) != 1 || len(request(2, "GET", 200).Runs) != 0 {
		t.Fatal("report isolation")
	}
	request(1, "POST", 405)
	run.Tests["ui"] = "unexpected"
	save()
	request(1, "GET", 422)
	r := httptest.NewRequest("GET", "/verification", nil)
	r = r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: 1, User: &backend.User{Role: "Editor"}}))
	w := httptest.NewRecorder()
	(&Plugin{orgID: 1}).serve(w, r)
	if w.Code != 403 {
		t.Fatal("report access")
	}
}

func TestLabControl(t *testing.T) {
	root, err := os.MkdirTemp("/tmp", "kvs")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(root)
	listener, err := net.Listen("unix", filepath.Join(root, "1.sock"))
	if err != nil {
		t.Fatal(err)
	}
	srv := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/report" {
			io.WriteString(w, `{"format":"kv-tests-1","runs":[]}`)
			return
		}
		if r.Method == "POST" {
			io.WriteString(w, `{"state":"running","done":2,"seconds":5}`)
			return
		}
		io.WriteString(w, `{"state":"running","done":19,"seconds":5}`)
	})}
	go srv.Serve(listener)
	defer srv.Close()
	check := func(org int64, path, method, body string, status int, match string) {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		w := httptest.NewRecorder()
		labControl(w, r, org, root, path)
		if w.Code != status || !strings.Contains(w.Body.String(), match) {
			t.Fatalf("bad response %d", w.Code)
		}
	}
	check(1, "/job", "POST", "{}", 200, "running")
	check(1, "/job", "POST", `{"target":"example"}`, 400, "")
	check(1, "/job", "GET", "", 502, "")
	check(2, "/job", "GET", "", 200, "disabled")
	check(1, "/report", "GET", "", 200, "kv-tests-1")
	check(1, "/report", "POST", "{}", 405, "")
	r := httptest.NewRequest("POST", "/verification/job", strings.NewReader("{}"))
	r = r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: 1, User: &backend.User{Role: "Editor"}}))
	w := httptest.NewRecorder()
	(&Plugin{orgID: 1}).serve(w, r)
	if w.Code != 403 {
		t.Fatal("editor can launch")
	}
}
