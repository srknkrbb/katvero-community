package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"time"

	"signalbrief/internal/brief"
)

// This table is the only mapping from an incoming synthetic alert to a fixture.
// Never accept a playbook, target or recommended action from alert annotations.
var labSignals = map[string]struct{ kind, host string }{
	"WindowsSecuritySilent": {"channels", "lab-win-01"},
	"AlloyHeartbeatLost":    {"alloy", "lab-win-02"},
	"VolumeSpaceLow":        {"disk", "lab-disk-01"},
	"MonitorUnavailable":    {"monitor", "lab-monitor-01"},
	"PollingIntervalDrift":  {"drift", "lab-config-01"},
}

func labSignal(e brief.Event) (string, string, bool) {
	if e.Status != "firing" || len(e.Alerts) != 1 || e.TruncatedAlerts != 0 {
		return "", "", false
	}
	a := e.Alerts[0]
	signal, ok := labSignals[a.Labels["alertname"]]
	mode := a.Labels["lab_mode"]
	if !ok || a.Status != "firing" || a.Labels["site"] != "katvero-lab" || a.Labels["host"] != signal.host ||
		(mode != "normal" && mode != "fault") {
		return "", "", false
	}
	return signal.kind, mode, true
}

type operation struct {
	ID, Profile, Mode, State, Model, Step, Previous, Plan, Gate string
	Created                                                     int64
	Count, Attempts, Level, Revision, Score                     int
}

func (p *Plugin) operations(w http.ResponseWriter) {
	db := p.engine.DB
	if ensureLab(db) != nil {
		w.WriteHeader(503)
		return
	}
	rows, err := db.Query(`SELECT o.id,o.profile,o.mode,o.created,o.level,o.revision,COALESCE(i.created,o.created),COALESCE(i.started,0),
 COALESCE(i.state,o.stage),o.model,o.step,o.score,o.previous,COALESCE(i.id,''),COALESCE(g.reason,''),(SELECT COUNT(*) FROM lab_receipts WHERE operation=o.id),COALESCE((SELECT attempts FROM lab_inbox WHERE id=o.id),0)
 FROM lab_operations o LEFT JOIN lab_interventions i ON i.id=o.plan
 LEFT JOIN lab_gate g ON g.id=i.id ORDER BY o.rowid DESC LIMIT 50`)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer rows.Close()
	result := []operation{}
	for rows.Next() {
		var v operation
		var planCreated, started int64
		if rows.Scan(&v.ID, &v.Profile, &v.Mode, &v.Created, &v.Level, &v.Revision, &planCreated, &started, &v.State, &v.Model, &v.Step, &v.Score, &v.Previous, &v.Plan, &v.Gate, &v.Count, &v.Attempts) != nil {
			w.WriteHeader(503)
			return
		}
		if (v.State == "approved" || v.State == "pending") && planCreated <= time.Now().Unix()-1800 {
			v.State = "expired"
		}
		if v.State == "running" && started <= time.Now().Unix()-120 {
			v.State = "unknown"
		}
		result = append(result, v)
	}
	if rows.Err() != nil {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(result)
}

func (p *Plugin) processAlarm(ctx context.Context, ev brief.Event, rule autonomy, mode string, exchange func(string, any) bool, worker func(string) string) bool {
	engine := p.engine
	engine.Providers = nil
	db := engine.DB
	kind := rule.Profile
	c, err := engine.Process(ctx, p.orgID, ev)
	if err != nil {
		return false
	}
	if rule.Level == 0 {
		_, err = db.Exec("UPDATE lab_operations SET stage='observed' WHERE id=?", c.ID)
		return err == nil
	}
	var a interventionAdvice
	if !exchange(kind+"/advice", &a) || !a.valid(kind) {
		return false
	}
	stage := "analyzed"
	var key string
	if rule.Level >= 2 {
		var token [16]byte
		if _, err = rand.Read(token[:]); err != nil {
			return false
		}
		key = hex.EncodeToString(token[:])
		stage = "checking"
	}
	if _, err = db.Exec(`UPDATE lab_operations SET stage=?,model=?,step=?,score=?,previous=?,plan=NULLIF(?,'') WHERE id=?`, stage, a.Model, a.Step, a.Score, a.Last, key, c.ID); err != nil {
		return false
	}
	if rule.Level >= 2 {
		_, code := p.submitPlan(db, rule, mode, key, "katvero-alarm", worker, a.Model != "")
		if code == 502 {
			return false
		}
		if code != 200 {
			if _, err = db.Exec("UPDATE lab_operations SET stage='blocked' WHERE id=?", c.ID); err != nil {
				return false
			}
		}
	}
	return true
}
