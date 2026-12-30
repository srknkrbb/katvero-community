package main

import "testing"

func TestIncidentEvidence(t *testing.T) {
	alarm := deviceCase{Alert: "VolumeSpaceLow", Created: 5000, State: "pending"}
	d := labDevice{
		Metrics: map[string][]devicePoint{"disk": {{1, 100}, {2000, 74}, {4200, 78}, {4900, 80}, {5301, 50}}},
		Logs:    []deviceEvent{{4000, "space_warning"}, {4999, "space_warning"}, {5100, "untrusted"}},
		Cases:   caseList{History: []deviceCase{{Alert: alarm.Alert, Created: 1000, State: "healthy"}, {Alert: alarm.Alert, Created: 5001, State: "healthy"}, {Alert: "WindowsSecuritySilent", Created: 12}}},
	}
	e := evidenceFor(d, alarm, true, true)
	if e.conclusion(5000) != "pressure" || e.Evidence.Samples != 3 || e.Evidence.FirstDisk != 74 || e.Evidence.Events != 1 || e.Evidence.Similar != 1 || e.Evidence.Verified != 1 {
		t.Fatal("incorrect incident boundaries")
	}
	if evidenceFor(d, alarm, false, true).conclusion(5000) != "insufficient" || evidenceFor(d, alarm, true, false).conclusion(5000) != "insufficient" {
		t.Fatal("missing sources")
	}
	d.Metrics["disk"][3].Value = 60
	if evidenceFor(d, alarm, true, true).conclusion(5000) != "mismatch" {
		t.Fatal("contradiction ignored")
	}
	d.Logs = d.Logs[:1]
	if evidenceFor(d, alarm, true, true).conclusion(5000) != "insufficient" {
		t.Fatal("used unrelated warning")
	}
}

func TestAnalysisScope(t *testing.T) {
	var cache analysisCache
	k := alarmKey{1, 30, "operator", "VolumeSpaceLow"}
	v := savedReview{reviewEvidence{State: "pending"}, 300}
	cache.update(k, v, 1)
	for _, other := range []alarmKey{{2, 30, "operator", k.Alert}, {1, 30, "reader", k.Alert}, {1, 31, "operator", k.Alert}} {
		if cache.consume(other, v.Review, 2) {
			t.Fatal("wrong scope")
		}
	}
	if !cache.consume(k, v.Review, 2) || cache.consume(k, v.Review, 2) {
		t.Fatal("reuse")
	}
	cache.update(k, v, 1)
	if cache.consume(k, v.Review, 300) {
		t.Fatal("expired")
	}
	cache.update(k, v, 1)
	if cache.consume(k, reviewEvidence{State: "approved"}, 2) {
		t.Fatal("changed state")
	}
}

func TestAdditionalInterventionEvidence(t *testing.T) {
	for alert, sig := range labSignals {
		if sig.kind == "disk" {
			continue
		}
		t.Run(sig.kind, func(t *testing.T) {
			rule := signalRules[sig.kind]
			d := labDevice{Metrics: map[string][]devicePoint{}, Logs: []deviceEvent{{4900, rule.event}}}
			active := deviceCase{Alert: alert, Created: 5000, State: "pending"}
			for _, stamp := range []int64{4500, 4700, 4900} {
				d.Metrics[rule.metric] = append(d.Metrics[rule.metric], devicePoint{stamp, float64(rule.fault)})
				d.Metrics[rule.prerequisite] = append(d.Metrics[rule.prerequisite], devicePoint{stamp, float64(rule.ready)})
			}
			evaluate := func() reviewEvidence { return evidenceFor(d, active, true, true) }
			e := evaluate()
			if !e.actionable(5000) || e.conclusion(5000) != rule.cause || !validChoice(sig.kind, rule.cause, rule.step) || validChoice(sig.kind, "pressure", "growth") {
				t.Fatal("incorrect profile mapping")
			}
			d.Metrics[rule.metric][2].Value = float64(rule.expected)
			if evaluate().conclusion(5000) != "conflict" || evaluate().actionable(5000) {
				t.Fatal("conflicting signal")
			}
			d.Metrics[rule.metric][2].Value = float64(rule.fault)
			d.Metrics[rule.prerequisite][1].Value = 0
			if evaluate().actionable(5000) {
				t.Fatal("unsafe prerequisite")
			}
			d.Metrics[rule.prerequisite][1].Value = float64(rule.ready)
			d.Logs[0].At = 4000
			if evaluate().actionable(5000) {
				t.Fatal("stale event")
			}
			d.Logs[0].At = 4900
			if sig.kind == "channels" {
				d.Logs = append(d.Logs, deviceEvent{4999, "channel_recovered"})
				if evaluate().conclusion(5000) != "recovery" || evaluate().actionable(5000) {
					t.Fatal("recovered channel")
				}
				d.Logs = d.Logs[:1]
			}
			d.Metrics[rule.metric] = d.Metrics[rule.metric][1:]
			if evaluate().actionable(5000) {
				t.Fatal("sparse samples")
			}
		})
	}
}

func TestRehearsalOnly(t *testing.T) {
	c := mspCustomer{Package: "Plus", Until: 100, Rehearsals: []string{"alloy"}, Planners: []string{"planner"}}
	if !c.mayRehearse("planner", "alloy", 1) || c.permits("planner", "alloy", 1) || c.mayRehearse("planner", "alloy", 100) || c.mayRehearse("reader", "alloy", 1) {
		t.Fatal("rehearsal permission escaped its scope")
	}
}

func TestTrialEvidence(t *testing.T) {
	h := healthTrial{Org: 1, Stamp: 20, At: 30, Profile: "alloy", Mode: "fault", Before: "stopped", After: "no_heartbeat", Restored: "stopped", Outcome: "restored", Model: "reverted", Next: "compare"}
	if !h.valid(1, 20, "alloy") || h.valid(2, 20, "alloy") || h.valid(1, 21, "alloy") || h.valid(1, 20, "disk") {
		t.Fatal("trial scope")
	}
	for _, mutate := range []func(*healthTrial){
		func(v *healthTrial) { v.Model = "improved"; v.Next = "observe" },
		func(v *healthTrial) { v.After = "healthy" },
		func(v *healthTrial) { v.Restored = "" },
		func(v *healthTrial) { v.Outcome = "healthy" },
		func(v *healthTrial) { v.Next = "execute" },
	} {
		v := h
		mutate(&v)
		if v.valid(1, 20, "alloy") {
			t.Fatal("inconsistent evidence accepted")
		}
	}
	h.Model, h.Next = "", ""
	if !h.valid(1, 20, "alloy") {
		t.Fatal("lost measurements during inference outage")
	}
}

func TestInterventionConfidence(t *testing.T) {
	v := interventionConfidence{interventionStats: interventionStats{Success: 1, Total: 3, Score: 20, FailuresInRow: 2}, Org: 1, Profile: "disk", Held: true}
	if !v.valid(1, "disk") || v.valid(2, "disk") || v.valid(1, "alloy") || v.accepts("disk", "pressure", "growth") || !v.accepts("disk", "pressure", "review") || v.accepts("disk", "stopped", "logs") {
		t.Fatal("invalid scope or recommendation during hold")
	}
	v.Held = false
	if v.valid(1, "disk") {
		t.Fatal("missing hold accepted")
	}
	v.FailuresInRow = 1
	if !v.valid(1, "disk") || v.accepts("disk", "pressure", "review") {
		t.Fatal("unexpected hold")
	}
	v.Score = 33
	if v.valid(1, "disk") {
		t.Fatal("inflated score accepted")
	}
	v.interventionStats = interventionStats{Total: 2}
	if v.valid(1, "disk") {
		t.Fatal("inconsistent streak accepted")
	}
}
