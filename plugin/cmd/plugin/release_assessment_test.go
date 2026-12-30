package main

import (
	"strings"
	"testing"
)

func TestReleaseAssessmentIsAdvisory(t *testing.T) {
	v := versionScore{Solution: "3.0.0@" + strings.Repeat("a", 64), Success: 5, Rate: 100, Score: 71,
		Assessment: &releaseAssessment{Previous: 66, Streak: 5, Reason: "candidate"}}
	a := serviceAdvice{Control: "sql_backup", Step: "target", Active: 5, Success: 5, Score: 71, Versions: []versionScore{v}}
	if !a.valid() {
		t.Fatal("valid candidate rejected")
	}
	a.Selected = v.Solution
	if a.valid() {
		t.Fatal("assessment authorized execution")
	}
	a.Selected = ""
	a.Versions[0].Eligible = true
	if a.valid() {
		t.Fatal("eligible build escaped review")
	}
	a.Versions[0].Eligible = false
	a.Held = true
	if a.valid() {
		t.Fatal("held candidate")
	}
	a.Held = false
	v.Assessment.Streak = 1
	if a.valid() {
		t.Fatal("inconsistent streak")
	}
}
