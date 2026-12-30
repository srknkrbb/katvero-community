package main

import (
	"encoding/json"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"net/http/httptest"
	"signalbrief/internal/brief"
	"strings"
	"testing"
	"time"
)

func TestReviews(t *testing.T) {
	db, e := brief.Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	p := Plugin{engine: brief.Engine{DB: db}}
	request := func(role, login string, org int64, path, body string, status int) string {
		method := "GET"
		if body != "" {
			method = "POST"
		}
		r := httptest.NewRequest(method, "/"+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Grafana-Role", "Admin")
		r = r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: org, User: &backend.User{Login: login, Role: role}}))
		w := httptest.NewRecorder()
		p.orgID = org // Simulate SDK instance selection while testing row-level isolation.
		p.serve(w, r)
		if w.Code != status {
			t.Fatalf("%s %s %s: got %d expected %d", path, role, login, w.Code, status)
		}
		return w.Body.String()
	}
	input := `{"format":1,"groups":[{"zone":"A","state":"ready","category":"vm","count":5,"metric":false,"logs":true,"rules":true,"onboarding":false}]}`
	request("Viewer", "view", 1, "reviews", input, 403)
	request("Editor", "planner", 1, "reviews", strings.Replace(input, "{", `{"risk":"low",`, 1), 400)
	request("Editor", "planner", 1, "cases", "", 403)
	request("Editor", "planner", 1, "reviews", input, 201)
	get := func() Review {
		var d struct{ Reviews []Review }
		json.Unmarshal([]byte(request("Viewer", "view", 1, "reviews", "", 200)), &d)
		return d.Reviews[0]
	}
	id := get().ID
	if strings.Contains(request("Admin", "root", 2, "reviews", "", 200), id) {
		t.Fatal("cross-org read")
	}
	vote := func(role, user string, org int64, plan string, revision, status int) {
		b, _ := json.Marshal(decisionRequest{id, "A-" + plan + "_scope", "approve", "scope_checked", revision})
		request(role, user, org, "reviews/vote", string(b), status)
	}
	vote("Admin", "other", 2, "metric", 0, 404)
	vote("Admin", "PLANNER", 1, "metric", 0, 403)
	vote("Viewer", "viewer", 1, "metric", 0, 403)
	vote("Admin", "one", 1, "rule", 0, 403)
	vote("Editor", "peer", 1, "metric", 0, 200)
	vote("Editor", "peer", 1, "metric", 0, 409)
	vote("Editor", "peer", 1, "log", 1, 403)
	vote("Admin", "one", 1, "log", 1, 200)
	vote("Admin", "one", 1, "rule", 2, 200)
	vote("Admin", "one", 1, "rule", 3, 403)
	vote("Admin", "two", 1, "rule", 3, 200)
	s := get()
	if len(s.Votes) != 4 || s.Impact.Plans[2].Status != "approved" || s.Impact.Plans[2].Indirect != 5 {
		t.Fatal("chain")
	}
	s.Votes = []Vote{{Plan: "A-metric_scope", Choice: "reject"}}
	s.evaluate("test", "Admin", time.Now().Unix())
	if s.Impact.Plans[2].Status != "blocked" {
		t.Fatal("rejection did not cascade")
	}
	s.Votes = nil
	s.evaluate("test", "Admin", s.Expires)
	if s.Impact.Plans[0].CanVote || s.Impact.Plans[0].Status != "expired" {
		t.Fatal("expiry")
	}
}
