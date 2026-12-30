package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"

	"signalbrief/internal/brief"
)

func operationEvent(t *testing.T) brief.Event {
	t.Helper()
	var event brief.Event
	if err := json.Unmarshal([]byte(`{"status":"firing","alerts":[{"status":"firing","fingerprint":"test001","startsAt":"2026-01-01T00:00:00Z","labels":{"site":"katvero-lab","host":"lab-win-02","alertname":"AlloyHeartbeatLost","lab_mode":"normal"}}]}`), &event); err != nil {
		t.Fatal(err)
	}
	return event
}
func TestAlarmScope(t *testing.T) {
	e := operationEvent(t)
	if kind, mode, ok := labSignal(e); !ok || kind != "alloy" || mode != "normal" {
		t.Fatal("expected fixed lab profile")
	}
	for key, value := range map[string]string{"site": "another", "host": "lab-win-01", "alertname": "other", "lab_mode": "live"} {
		ev := operationEvent(t)
		ev.Alerts[0].Labels[key] = value
		if _, _, ok := labSignal(ev); ok {
			t.Fatal("accepted mismatched", key)
		}
	}
	e.Alerts[0].Status = "resolved"
	if _, _, ok := labSignal(e); ok {
		t.Fatal("accepted recovery")
	}
	e = operationEvent(t)
	e.Alerts = append(e.Alerts, e.Alerts[0])
	if _, _, ok := labSignal(e); ok {
		t.Fatal("accepted group")
	}
}
func TestAlarmReplayAndPreflight(t *testing.T) {
	db, err := brief.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p := Plugin{orgID: 1, engine: brief.Engine{DB: db}}
	e := operationEvent(t)
	analysis, preflight := 0, 0
	call := func() (string, bool, int) {
		return p.enqueue(e, "alloy", "normal")
	}
	if err := ensureLab(db); err != nil {
		t.Fatal(err)
	}
	drain := func() {
		p.consume(context.Background(), func(route string, out any) bool {
			analysis++
			if route != "alloy/advice" {
				t.Fatal(route)
			}
			*out.(*interventionAdvice) = interventionAdvice{Profile: "alloy", Counts: map[string]int{"healthy": 0, "failed": 0, "restored": 0}, Step: "logs"}
			return true
		}, func(step string) string {
			preflight++
			if step != "alloy/plan" {
				t.Fatal(step)
			}
			return "failed"
		})
	}
	if _, _, code := call(); code != 403 {
		t.Fatal("enabled outside lab")
	}
	p.engine.LabRetrieval = true
	p.engine.Send = func(context.Context, brief.Case) error { t.Fatal("unexpected delivery"); return nil }
	if _, _, code := call(); code != 403 {
		t.Fatal("enabled with delivery")
	}
	p.engine.Send = nil
	first, replay, code := call()
	if code != 200 || replay || first == "" {
		t.Fatal(first, replay, code)
	}
	drain()
	second, replay, code := call()
	drain()
	if code != 200 || !replay || first != second || analysis != 1 || preflight != 1 {
		t.Fatal("duplicate effects")
	}
	w := httptest.NewRecorder()
	p.operations(w)
	var rows []operation
	if json.Unmarshal(w.Body.Bytes(), &rows) != nil || len(rows) != 1 || rows[0].State != "blocked" || rows[0].Plan != "" || rows[0].Step != "logs" {
		t.Fatal("unconfirmed preflight")
	}
}
