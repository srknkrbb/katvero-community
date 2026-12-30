package main

import (
	"strings"
	"testing"
)

func TestVariantSelection(t *testing.T) {
	a := alternative{Method: "archive", Score: 50, Total: 2, Success: 2, LastSuccess: 41}
	b := alternative{Method: "compress", Score: 33, Total: 1, Success: 1, LastSuccess: 42}
	h := variantHistory{Org: 1, Profile: "disk", Choices: []alternative{a, b}}
	if !h.valid(1, "disk") || h.valid(2, "disk") || h.valid(1, "alloy") || !preferredVariant(h.Choices, "archive") || preferredVariant(h.Choices, "compress") || preferredVariant(h.Choices, "standby") {
		t.Fatal("invalid preference")
	}
	for _, items := range [][]alternative{{b, a}, {a, a}, {a, {Method: "relay", Score: 33, Total: 1, Success: 1, LastSuccess: 20}}, {a, {Method: "compress", Score: 99, Total: 1, Success: 1, LastSuccess: 20}}} {
		h.Choices = items
		if h.valid(1, "disk") {
			t.Fatal("invalid candidates")
		}
	}
	var cache analysisCache
	key := alarmKey{Org: 1, Alert: "VolumeSpaceLow"}
	e := reviewEvidence{Variants: [2]alternative{a, b}}
	cache.update(key, savedReview{e, 301}, 1)
	e.Variants[0].LastSuccess++
	if cache.consume(key, e, 5) {
		t.Fatal("stale alternative authorization")
	}
}

func TestReviewRejectsUnsafeWinner(t *testing.T) {
	v := comparison{Org: 1, Profile: "disk", Stamp: 10, At: 20, ID: "aa123456789012345678901234567890", State: "pending", Winner: "compress", Next: "observe",
		Results: []trialScore{{operatorFeedback{}, "archive", "medium", "healthy", 60, 3, 3}, {operatorFeedback{}, "compress", "low", "healthy", 50, 2, 2}}}
	if !v.valid(1, 10, "disk") || v.valid(2, 10, "disk") || v.valid(1, 11, "disk") {
		t.Fatal("bad scope")
	}
	v.Winner = "archive"
	if v.valid(1, 10, "disk") {
		t.Fatal("risk override")
	}
	v.Results[1].Outcome = "failed"
	if !v.valid(1, 10, "disk") {
		t.Fatal("passing fallback")
	}
	v.Winner = "compress"
	if v.valid(1, 10, "disk") {
		t.Fatal("failed winner")
	}
	v.Results[1].Risk = "medium"
	if v.valid(1, 10, "disk") {
		t.Fatal("risk tampering")
	}
}

func TestOperatorFeedbackBounds(t *testing.T) {
	for _, tc := range []struct {
		f     operatorFeedback
		score int
		ok    bool
	}{
		{operatorFeedback{Risk: 1, Last: "risk"}, 40, true},
		{operatorFeedback{Evidence: 1, Last: "evidence"}, 44, true},
		{operatorFeedback{Approve: 20, Last: "approve"}, 59, true},
		{operatorFeedback{Approve: 21, Last: "approve"}, 59, false},
		{operatorFeedback{Timing: 1, Last: "timing"}, 50, true},
		{operatorFeedback{Mismatch: 2, Last: "mismatch"}, 30, true},
		{operatorFeedback{Risk: 1, Last: "timing"}, 40, false},
		{operatorFeedback{Risk: 1, Last: "risk"}, 50, false},
	} {
		if tc.f.valid(tc.score, 2, 2) != tc.ok {
			t.Fatal(tc)
		}
	}
}

func TestReplacementReview(t *testing.T) {
	v := comparison{Org: 1, Profile: "disk", Stamp: 10, At: 20, ID: "aa123456789012345678901234567890", Parent: "ab123456789012345678901234567890", PreviousReason: "evidence", PreviousMethod: "compress", Checks: 2, State: "pending", Winner: "archive", Next: "verify", Results: []trialScore{{Method: "archive", Risk: "medium", Outcome: "healthy", Total: 3, Success: 3, Score: 60}}}
	if !v.valid(1, 10, "disk") {
		t.Fatal("valid replacement rejected")
	}
	v.Checks = 1
	if v.valid(1, 10, "disk") {
		t.Fatal("missing probe")
	}
	v.PreviousReason = "risk"
	if v.valid(1, 10, "disk") {
		t.Fatal("risk increased")
	}
	v.PreviousReason = "timing"
	v.PreviousMethod = "archive"
	if v.valid(1, 10, "disk") {
		t.Fatal("repeated method")
	}
}

func TestOperatorProposalBoundary(t *testing.T) {
	v := comparison{Org: 1, Profile: "disk", Stamp: 10, At: 20, ID: "aa123456789012345678901234567890", Parent: "ab123456789012345678901234567890", PreviousReason: "risk", PreviousMethod: "compress", State: "exhausted", Operator: &operatorTrial{8, 8, "learned", "fault"}}
	if !v.valid(1, 10, "disk") || !proposalPath.MatchString("custom-8-10-"+v.ID) {
		t.Fatal("missing operator result")
	}
	for _, bad := range []string{"custom-11-1-", "custom-01-7-", "custom-8-0-", "custom-cmd-3-"} {
		if proposalPath.MatchString(bad + v.ID) {
			t.Fatal("unexpected proposal")
		}
	}
	v.Operator.A = 0
	if v.valid(1, 10, "disk") {
		t.Fatal("invalid value")
	}
	v.Operator.A = 8
	v.Operator.Sequence = "apply"
	if v.valid(1, 10, "disk") {
		t.Fatal("invalid sequence")
	}
}

func TestOperatorText(t *testing.T) {
	for _, bad := range []string{`{}`, `{"text":" "}`, `{"text":"a","text":"b"}`, `{"text":"x","host":"x"}`, `{"text":1}`, `{"text":"x"}{}`, `{"text":"` + strings.Repeat("ş", 321) + `"}`} {
		if _, ok := readIdea(strings.NewReader(bad)); ok {
			t.Fatal("accepted invalid request")
		}
	}
	if got, ok := readIdea(strings.NewReader(`{"text":"Önbellekten 8 birim, geçici dosyalardan 7 birim temizle."}`)); !ok || got == "" {
		t.Fatal("Turkish rejected")
	}
	report := comparison{Profile: "disk", ID: strings.Repeat("a", 32), Operator: &operatorTrial{8, 7, "learned", "fault"}}
	if !matchesProposal("custom-fault-8-7-"+report.ID, &report) || matchesProposal("custom-normal-8-7-"+report.ID, &report) {
		t.Fatal("wrong check order")
	}
}

func TestPlanIssueCodes(t *testing.T) {
	for _, reason := range []string{"range", "format", "first", "second", "duplicate", "ambiguous", "unsupported", "labels", "amounts"} {
		if (textPlan{Issue: reason}).issueCode() != reason {
			t.Fatal(reason)
		}
	}
	for _, reason := range []string{"", "untrusted message", "toString"} {
		if (textPlan{Issue: reason}).issueCode() != "invalid" {
			t.Fatal("untrusted detail disclosed")
		}
	}
}

func TestPlanPairValidity(t *testing.T) {
	pair := &planPair{Original: planChecks{1, 1, "fail", "pass"}, Suggested: planChecks{7, 8, "pass", "pass"}, At: 42, Sequence: "normal"}
	v := comparison{Profile: "disk", Org: 1, Stamp: 10, At: 20, State: "exhausted", ID: strings.Repeat("a", 32), Parent: strings.Repeat("b", 32), PreviousMethod: "archive", PreviousReason: "mismatch", Pair: pair, Operator: &operatorTrial{1, 1, "failed", "normal"}}
	if !v.valid(1, 10, "disk") || !matchesProposal("custom-1-1-"+v.ID, &v) {
		t.Fatal("valid pair rejected")
	}
	pair.Suggested.A = 6
	if v.valid(1, 10, "disk") {
		t.Fatal("accepted under-target correction")
	}
	pair.Suggested.A = 7
	pair.Original.Rollback = "unknown"
	if v.valid(1, 10, "disk") {
		t.Fatal("unrecognized result")
	}
	pair.Original.Rollback = "pass"
	pair.ID = strings.Repeat("c", 32)
	pair.ApprovedAt = 43
	if v.valid(1, 10, "disk") {
		t.Fatal("mismatched approval")
	}
	v.Operator = &operatorTrial{7, 8, "learned", "normal"}
	if !v.valid(1, 10, "disk") {
		t.Fatal("valid adoption denied")
	}
	pair.Suggested.Health = "fail"
	if v.valid(1, 10, "disk") {
		t.Fatal("failed health accepted")
	}
	pair.Suggested.Health = "pass"
	pair.ApprovedAt = 942
	if v.valid(1, 10, "disk") {
		t.Fatal("expired comparison accepted")
	}
	v.Operator = &operatorTrial{1, 1, "failed", "normal"}
	v.Pair = nil
	if matchesProposal("custom-1-1-"+v.ID, &v) {
		t.Fatal("original without comparison")
	}
}
