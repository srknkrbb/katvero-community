package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLabConcurrentDecision(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "requests"), 0700); err != nil {
		t.Fatal(err)
	}
	lab := labState(dir, 1, "device", "revision", true)
	asset := discoveredAsset{ID: "device", Evidence: &assetEvidence{Plan: &coveragePlan{Status: "simulated", Lab: lab}}}
	codes := make(chan int, 2)
	for _, d := range []coverageDecision{{"device", "revision", "approve", ""}, {"device", "revision", "reject", "risk"}} {
		go func(d coverageDecision) { code, _ := recordDecision(dir, d, asset, "editor"); codes <- code }(d)
	}
	counts := map[int]int{}
	for range 2 {
		counts[<-codes]++
	}
	if counts[200] != 1 || counts[409] != 1 {
		t.Fatal(counts)
	}
	winner := labState(dir, 1, "device", "revision", true)
	if winner.CanDecide || !(winner.State == "queued" || winner.State == "rejected" && winner.Reason == "risk") {
		t.Fatal(winner)
	}
	if labState(dir, 2, "device", "revision", true).State != "unavailable" {
		t.Fatal("foreign decision exposed")
	}
}

func TestLabChecks(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "results"), 0700); err != nil {
		t.Fatal(err)
	}
	write := func(data string) {
		if err := os.WriteFile(filepath.Join(dir, "results", "rev.health"), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(`[{"At":42,"Phase":"after","Code":"wrong_route","Passed":false}]`)
	if len(readLabChecks(dir, "rev", 41)) != 1 || readLabChecks(dir, "other", 41) != nil || readLabChecks(dir, "rev", 43) != nil {
		t.Fatal("revision or timestamp mismatch")
	}
	write(`[{"At":42,"Phase":"after","Code":"unfiltered text"}]`)
	if readLabChecks(dir, "rev", 41) != nil {
		t.Fatal("unsafe evidence")
	}
}

func TestReviewIsNotAnExecution(t *testing.T) {
	dir := t.TempDir()
	for _, d := range []string{"requests", "trials"} {
		if err := os.Mkdir(filepath.Join(dir, d), 0700); err != nil {
			t.Fatal(err)
		}
	}
	one := "1.0.0@" + strings.Repeat("a", 64)
	two := "2.0.0@" + strings.Repeat("b", 64)
	for _, choice := range []coverageDecision{{Action: "approve"}, {Action: "reject", Reason: "risk"}} {
		key := choice.Action
		lab := &labProgress{Org: 1, Asset: key, Revision: key, State: "rolled_back", Decision: "approve"}
		plan := &coveragePlan{Status: "simulated", Controls: []string{"syslog"}, Solution: two, Lab: lab}
		a := discoveredAsset{ID: key, Evidence: &assetEvidence{Plan: plan}, Advice: []serviceAdvice{{Control: "syslog", Selected: one}}}
		raw, _ := json.Marshal(alternativeTrial{Asset: key, Parent: key, Original: two, Solution: one, At: 1, Control: "syslog", Before: true, After: true, Outcome: "passed"})
		if err := os.WriteFile(filepath.Join(dir, "trials", key+".trial"), raw, 0600); err != nil {
			t.Fatal(err)
		}
		attachTrial(dir, a, false)
		choice.Asset = key
		choice.Revision = lab.Alternative.Review.Revision
		if status, _ := recordDecision(dir, choice, a, "viewer"); status != 409 {
			t.Fatal(status)
		}
		attachTrial(dir, a, true)
		if status, _ := recordDecision(dir, choice, a, "editor"); status != 200 {
			t.Fatal(status)
		}
		if status, _ := recordDecision(dir, choice, a, "editor"); status != 409 {
			t.Fatal(status)
		}
		attachTrial(dir, a, true)
		if lab.Alternative.Review.CanDecide || lab.Alternative.Review.Decision != choice.Action {
			t.Fatal("review not retained")
		}
	}
	if jobs, _ := filepath.Glob(filepath.Join(dir, "requests", "*.json")); len(jobs) != 0 {
		t.Fatal("review queued execution")
	}
}
