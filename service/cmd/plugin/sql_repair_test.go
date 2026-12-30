package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSQLRepairReview(t *testing.T) {
	dir := t.TempDir()
	for _, d := range []string{"requests", "trials"} {
		if err := os.Mkdir(filepath.Join(dir, d), 0700); err != nil {
			t.Fatal(err)
		}
	}
	save := func(name string, v any) []byte {
		raw, err := json.Marshal(v)
		if err != nil || os.WriteFile(filepath.Join(dir, name), raw, 0600) != nil {
			t.Fatal(name)
		}
		return raw
	}
	now := time.Now().Unix()
	one, two := "1.0.0@"+strings.Repeat("a", 64), "2.0.0@"+strings.Repeat("b", 64)
	lab := &labProgress{Org: 1, Asset: "asset", Revision: "parent", State: "rolled_back", Decision: "approve"}
	plan := &coveragePlan{Status: "simulated", Controls: []string{"sql_backup"}, Solution: two, Lab: lab}
	checks := []labCheck{{now, "before", "sql_base", true}, {now, "after", "sql_boundary", false}, {now, "restored", "sql_base", true}, {now, "baseline", "sql_base", true}}
	last := intervention{Run: "last", At: now, Control: "sql_backup", State: "rolled_back", Solution: one, Checks: checks}
	first := last
	first.Run, first.At, first.Solution = "first", now-10, two
	a := discoveredAsset{ID: "asset", Evidence: &assetEvidence{Plan: plan}, Advice: []serviceAdvice{{Control: "sql_backup", Held: true, Cause: "sql_boundary"}}, History: []intervention{last, first}}
	raw := save("trials/parent.trial", alternativeTrial{Asset: "asset", Parent: "parent", Original: two, Solution: one, At: now, Control: "sql_backup", Before: true, After: true, Outcome: "passed"})
	prior := fmt.Sprintf("trial-%x", sha256.Sum256(raw))
	save("requests/"+prior+".review", coverageJob{coverageDecision{Asset: "asset", Action: "approve", Revision: prior}, 1, "editor", now})
	p := sqlRepair{Asset: "asset", Parent: "parent", Previous: prior, FirstRun: "first", LastRun: "last", Cause: "sql_boundary", Operator: "gt", Observed: "011011", Actual: "001001", Expected: "001001", Plan: strings.Repeat("c", 64), Source: "local", Full: 192, Log: 24, At: now}
	for _, bad := range []func(*sqlRepair){func(q *sqlRepair) { q.LastRun = "old" }, func(q *sqlRepair) { q.Actual = "011011" }, func(q *sqlRepair) { q.Operator = "gte" }, func(q *sqlRepair) { q.At -= 301 }} {
		q := p
		bad(&q)
		save("trials/parent.repair", q)
		attachTrial(dir, a, true)
		if lab.Alternative != nil {
			t.Fatal("invalid repair offered")
		}
	}
	save("trials/parent.repair", p)
	attachTrial(dir, a, true)
	d := coverageDecision{Action: "approve", Asset: "asset", Revision: lab.Alternative.Review.Revision}
	if d.Revision == prior {
		t.Fatal("decision reused")
	}
	if code, _ := recordDecision(dir, d, a, "editor"); code != 200 {
		t.Fatal(code)
	}
	attachTrial(dir, a, true)
	if lab.Alternative.Review.CanDecide || lab.Alternative.Review.State != "review_approved" {
		t.Fatal("lost review")
	}
	if jobs, _ := filepath.Glob(filepath.Join(dir, "requests", "*.json")); len(jobs) > 0 {
		t.Fatal("execution queued")
	}
}
