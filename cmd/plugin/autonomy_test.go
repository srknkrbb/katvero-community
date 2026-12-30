package main

import (
	"net/http/httptest"
	"signalbrief/internal/brief"
	"strings"
	"testing"
)

func TestAutomaticThresholds(t *testing.T) {
	for _, kind := range profiles {
		rule := defaultPolicy(kind)
		if rule.Level != 3 || rule.MaxRisk != "medium" {
			t.Fatal("unexpected automatic default")
		}
		rule.Level = 4
		history := outcomeHistory{Profile: kind, Counts: map[string]int{"healthy": 8, "restored": 0, "failed": 0}, Last: "healthy"}
		check := func(gate string, score int) {
			t.Helper()
			g, s := rule.gate(history)
			if g != gate || s != score {
				t.Fatalf("%s got %s %d, expected %s %d", kind, g, s, gate, score)
			}
		}
		if rule.Risk == "high" {
			check("risk", -1)
			rule.MaxRisk = "high"
		}
		rule.Minimum = 80
		check("auto", 80)
		rule.Minimum = 81
		check("confidence", 80)
		rule.Minimum = 0
		history.Counts["healthy"] = 4
		check("sample", 66)
		history.Counts["healthy"] = 5
		check("auto", 71)
		history.Counts["failed"] = 1
		history.Last = "failed"
		check("last", 62)
		history.Last = "restored"
		check("missing", -1)
		history.Counts["restored"] = 1
		check("last", 55)
		history.Profile = "other"
		check("missing", -1)
		history.Profile = kind
		history.Counts["healthy"] = 99
		check("missing", -1)
		history = outcomeHistory{}
		check("missing", -1)
		rule.Level = 3
		check("manual", -1)
	}
}

func TestAutonomyRolesAndDefaults(t *testing.T) {
	db, err := brief.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p := Plugin{engine: brief.Engine{DB: db}}
	post := func(role, path string, expected int) {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/interventions/"+path, strings.NewReader("{}"))
		p.interventions(w, r, "interventions/"+path, role, "operator", func(step string) string { t.Fatalf("unexpected invocation %s", step); return "" })
		if w.Code != expected {
			t.Fatalf("%s %s got %d", role, path, w.Code)
		}
	}
	post("Editor", "policy/disk/4/80/high/0", 403)
	post("Admin", "policy/disk/4/80/high/0", 200)
	post("Editor", "plan/disk-normal/1/"+strings.Repeat("0", 32), 403)
	post("Admin", "plan/disk-normal/0/"+strings.Repeat("1", 32), 409)
	post("Admin", "policy/disk/0/80/high/1", 200)
	post("Admin", "plan/disk-fault", 403)
	post("Admin", "advice/disk", 403)
	post("Admin", "policy/channels/1/85/medium/0", 200)
	post("Admin", "plan/normal", 403)
	post("Admin", "policy/channels/4/0/high/0", 409)
	if v, err := loadPolicy(db, "disk"); err != nil || v.Revision != 2 || v.Level != 0 {
		t.Fatal(v, err)
	}
	if v, err := loadPolicy(db, "monitor"); err != nil || v.Level != 3 || v.Revision != 0 {
		t.Fatal(v, err)
	}
}

func TestStaleWorkerSuccess(t *testing.T) {
	db, err := brief.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	rule := defaultPolicy("channels")
	rule.Level = 4
	evidence := outcomeHistory{Profile: "channels", Counts: map[string]int{"healthy": 8, "restored": 0, "failed": 0}, Last: "healthy"}
	if _, err = db.Exec("CREATE TABLE lab_interventions(scenario TEXT,state TEXT,started INTEGER)"); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ scenario, state, expected string }{
		{"disk-normal", "failed", "auto"}, {"normal", "running", "unconfirmed"}, {"channels-fault", "restored", "unconfirmed"}, {"channels-normal", "failed", "unconfirmed"}, {"channels-normal", "healthy", "auto"},
	} {
		if _, err = db.Exec("INSERT INTO lab_interventions VALUES(?,?,1)", tc.scenario, tc.state); err != nil {
			t.Fatal(err)
		}
		if got, _ := rule.evaluate(db, evidence); got != tc.expected {
			t.Fatalf("%s: %s", tc.state, got)
		}
	}
}
