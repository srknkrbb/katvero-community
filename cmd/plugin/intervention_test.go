package main

import (
	"encoding/json"
	"net/http/httptest"
	"signalbrief/internal/brief"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
)

func TestInterventionIsolation(t *testing.T) {
	original := testLabDir
	defer func() { testLabDir = original }()
	p := Plugin{orgID: 1}
	for _, tc := range []struct {
		mount string
		org   int64
		local bool
	}{{"", 1, true}, {"/lab", 2, true}, {"/lab", 1, false}} {
		testLabDir = tc.mount
		p.config.MountedLocal = tc.local
		r := httptest.NewRequest("GET", "/interventions", nil)
		r = r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: tc.org, User: &backend.User{Login: "operator", Role: "Admin"}}))
		w := httptest.NewRecorder()
		p.serve(w, r)
		if w.Code != 403 {
			t.Fatal("unexpected access", w.Code)
		}
	}
}

func TestInterventionGuards(t *testing.T) {
	db, err := brief.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p := Plugin{engine: brief.Engine{DB: db}}
	var calls atomic.Int32
	worker := func(mode string) string {
		if mode == "channels/plan" {
			return "checked"
		}
		calls.Add(1)
		return "healthy"
	}
	post := func(who, path, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/interventions/"+path, strings.NewReader(body))
		p.interventions(w, r, "interventions/"+path, "Admin", who, worker)
		return w
	}
	plan := func() string {
		var v struct{ ID string }
		if json.Unmarshal(post("owner", "plan/normal", "{}").Body.Bytes(), &v) != nil || len(v.ID) != 32 {
			t.Fatal("plan missing")
		}
		return v.ID
	}
	if post("owner", "plan/normal", `{"target":"outside"}`).Code != 400 || post("owner", "plan/other", "{}").Code != 400 {
		t.Fatal("arbitrary plan")
	}
	key := plan()
	if post(" OWNER ", "approve/"+key, "{}").Code != 403 || post("peer", "run/"+key, "{}").Code != 409 {
		t.Fatal("approval bypass")
	}
	if post("peer", "approve/"+key, "{}").Code != 200 {
		t.Fatal("approval failed")
	}
	if _, err = db.Exec("UPDATE lab_interventions SET created=?", time.Now().Unix()-1801); err != nil {
		t.Fatal(err)
	}
	if post("peer", "run/"+key, "{}").Code != 409 {
		t.Fatal("expired plan ran")
	}
	key = plan()
	if post("peer", "approve/"+key, "{}").Code != 200 {
		t.Fatal("approval failed")
	}
	results := make(chan int, 2)
	for i := 0; i < 2; i++ {
		go func() { results <- post("peer", "run/"+key, "{}").Code }()
	}
	a, b := <-results, <-results
	if calls.Load() != 1 || !((a == 200 && b == 409) || (b == 200 && a == 409)) {
		t.Fatal(a, b, calls.Load())
	}
}

func TestCatalogContracts(t *testing.T) {
	for _, kind := range []string{"channels", "disk", "alloy", "monitor", "drift"} {
		for _, mode := range []string{"normal", "fault"} {
			k, m := scenarioParts(kind + "-" + mode)
			if k != kind || m != mode {
				t.Fatal(k, m)
			}
		}
	}
	for _, invalid := range []string{"other-fault", "disk/normal", "disk-normal/other", "alloy-live", "-normal"} {
		if k, _ := scenarioParts(invalid); k != "" {
			t.Fatal(invalid)
		}
	}
	v := interventionAdvice{Profile: "disk", Counts: map[string]int{"healthy": 1, "restored": 1, "failed": 0}, Last: "restored", Model: "", Step: "compare", Score: 25}
	if !v.valid("disk") || v.valid("monitor") {
		t.Fatal("profile boundary")
	}
	v.Score = 50
	if v.valid("disk") {
		t.Fatal("invalid score")
	}
	v.Score = 25
	v.Step = "apply"
	if v.valid("disk") {
		t.Fatal("invalid model action")
	}
}
