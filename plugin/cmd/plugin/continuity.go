package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"time"

	"signalbrief/internal/brief"
)

const (
	mergeSeconds = 60
	limitWindow  = 600
	profileLimit = 3
	globalLimit  = 12
	maxAttempts  = 4
)

const continuitySchema = `
 CREATE TABLE IF NOT EXISTS lab_switch(id INTEGER PRIMARY KEY CHECK(id=1),paused INTEGER NOT NULL,actor TEXT,stamp INTEGER);
 INSERT OR IGNORE INTO lab_switch VALUES(1,0,'',0);
 CREATE TABLE IF NOT EXISTS lab_switch_log(paused INTEGER,actor TEXT,stamp INTEGER);
 CREATE TABLE IF NOT EXISTS lab_inbox(id TEXT PRIMARY KEY, payload BLOB, attempts INTEGER DEFAULT 0,due INTEGER);
 CREATE TABLE IF NOT EXISTS lab_receipts(event TEXT PRIMARY KEY,operation TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS receipt_group ON lab_receipts(operation);
 CREATE INDEX IF NOT EXISTS queue_due ON lab_inbox(due);
 CREATE INDEX IF NOT EXISTS action_time ON lab_interventions(started);
`

type queueLoop struct {
	cancel context.CancelFunc
	done   chan struct{}
}

// Each lab uses one local SQLite connection. Commit the receipt and the work
// together. Keep only the fields required to reconstruct this fixed fixture.
func (p *Plugin) enqueue(ev brief.Event, kind, mode string) (string, bool, int) {
	if !p.engine.LabRetrieval || p.engine.Send != nil {
		return "", false, 403
	}
	k, m, valid := labSignal(ev)
	c, err := brief.Parse(ev)
	if err != nil || !valid || k != kind || m != mode {
		return "", false, 422
	}
	ev.Alerts = append(ev.Alerts[:0:0], ev.Alerts...)
	ev.GroupKey = ""
	ev.Alerts[0].EndsAt = ""
	ev.Alerts[0].Labels = map[string]string{"alertname": ev.Alerts[0].Labels["alertname"], "site": c.Site, "host": c.Host, "lab_mode": mode}
	raw, err := json.Marshal(ev)
	if err != nil {
		return "", false, 503
	}
	db := p.engine.DB
	tx, err := db.Begin()
	if err != nil {
		return "", false, 503
	}
	defer tx.Rollback()
	var key string
	err = tx.QueryRow("SELECT operation FROM lab_receipts WHERE event=? UNION ALL SELECT id FROM lab_operations WHERE id=? LIMIT 1", c.ID, c.ID).Scan(&key)
	if err == nil {
		return key, true, 200
	}
	if err != sql.ErrNoRows {
		return "", false, 503
	}
	rule, err := loadPolicy(tx, kind)
	if err != nil {
		return "", false, 503
	}
	// Each catalog profile has exactly one site, host and symptom. Never merge
	// across policy revisions, fault modes or completed interventions.
	err = tx.QueryRow(`SELECT o.id FROM lab_operations o JOIN lab_inbox q ON q.id=o.id
 LEFT JOIN lab_interventions i ON i.id=o.plan
 WHERE o.profile=? AND o.mode=? AND o.revision=? AND o.created>?
 AND COALESCE(i.state,o.stage) IN ('queued','retry','analyzing','checking','running')
 ORDER BY o.rowid DESC LIMIT 1`, kind, mode, rule.Revision, c.Created-mergeSeconds).Scan(&key)
	if err == sql.ErrNoRows {
		key = c.ID
		_, err = tx.Exec("INSERT INTO lab_operations(id,profile,mode,created,level,revision,stage) VALUES(?,?,?,?,?,?,'queued')", key, kind, mode, c.Created, rule.Level, rule.Revision)
		if err == nil {
			_, err = tx.Exec("INSERT INTO lab_inbox(id,payload,due) VALUES(?,?,?)", key, raw, c.Created)
		}
	}
	if err == nil {
		_, err = tx.Exec("INSERT INTO lab_receipts VALUES(?,?)", c.ID, key)
	}
	if err != nil || tx.Commit() != nil {
		return "", false, 503
	}
	return key, false, 200
}

func (p *Plugin) startQueue() error {
	db := p.engine.DB
	if err := ensureLab(db); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	q := &queueLoop{cancel, make(chan struct{})}
	p.queue = q
	go func() {
		defer close(q.done)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				p.consume(ctx, p.labExchange, p.exerciseWorker)
			}
		}
	}()
	return nil
}

// Only reversible preparation may be retried. Once the plan is committed, its
// state owns execution. An ambiguous run must never be replayed by the queue.
func (p *Plugin) consume(ctx context.Context, exchange func(string, any) bool, worker func(string) string) {
	if !p.mutation.TryLock() {
		return
	}
	defer p.mutation.Unlock()
	db := p.engine.DB
	var id, kind, mode string
	var raw []byte
	var revision, attempts int
	var created int64
	now := time.Now().Unix()
	err := db.QueryRow(`SELECT o.id,o.profile,o.mode,o.revision,o.created,q.payload,q.attempts
 FROM lab_inbox q JOIN lab_operations o ON o.id=q.id LEFT JOIN lab_interventions i ON i.id=o.plan
 WHERE i.id IS NULL AND o.stage IN ('queued','retry','analyzing','checking')
 AND q.due<=? AND (SELECT paused FROM lab_switch WHERE id=1)=0
 ORDER BY q.due,q.rowid LIMIT 1`, now).Scan(&id, &kind, &mode, &revision, &created, &raw, &attempts)
	if err != nil {
		return
	}
	finish := func(state string) { db.Exec("UPDATE lab_operations SET stage=? WHERE id=?", state, id) }
	rule, err := loadPolicy(db, kind)
	if err != nil {
		return
	}
	if rule.Revision != revision {
		finish("superseded")
		return
	}
	if created <= now-1800 {
		finish("expired")
		return
	}
	var ev brief.Event
	if json.Unmarshal(raw, &ev) != nil {
		finish("dead")
		return
	}
	k, m, ok := labSignal(ev)
	c, err := brief.Parse(ev)
	if !ok || k != kind || m != mode || err != nil || c.ID != id || attempts >= maxAttempts {
		finish("dead")
		return
	}
	if _, err = db.Exec("UPDATE lab_inbox SET attempts=attempts+1 WHERE id=?", id); err != nil {
		return
	}
	if _, err = db.Exec("UPDATE lab_operations SET stage='analyzing' WHERE id=?", id); err != nil {
		return
	}
	if p.processAlarm(ctx, ev, rule, mode, exchange, worker) {
		return
	}
	if attempts+1 >= maxAttempts {
		finish("dead")
		return
	}
	if _, err = db.Exec("UPDATE lab_inbox SET due=? WHERE id=?", time.Now().Unix()+(2<<attempts), id); err == nil {
		finish("retry")
	}
}

// Run under the same SQLite transaction that marks the execution started.
// The emergency switch deliberately does not wait for the planner mutex.
func startBarrier(tx *sql.Tx, kind string, now int64) (string, error) {
	var paused, total, same, active int
	err := tx.QueryRow("SELECT paused FROM lab_switch WHERE id=1").Scan(&paused)
	if err != nil {
		return "", err
	}
	if paused != 0 {
		return "paused", nil
	}
	err = tx.QueryRow(`SELECT COUNT(*),COUNT(CASE WHEN scenario IN (?,?) OR (?='channels' AND scenario IN ('normal','fault')) THEN 1 END),
 COUNT(CASE WHEN state='running' AND started>? THEN 1 END) FROM lab_interventions WHERE started>?`, kind+"-normal", kind+"-fault", kind, now-120, now-limitWindow).Scan(&total, &same, &active)
	if err != nil {
		return "", err
	}
	if active > 0 || same >= profileLimit || total >= globalLimit {
		return "limited", nil
	}
	return "", nil
}

type continuityReport struct {
	Paused                                        bool
	Actor                                         string
	Changed                                       int64
	Waiting, Retry, Dead, Merged, Running, Starts int
	ProfileLimit, GlobalLimit, Window, Merge      int
	Worker, Model, Memory, Ansible                bool
}

func (p *Plugin) continuity(w http.ResponseWriter, r *http.Request, path, login string) {
	db := p.engine.DB
	if login == "" || r.URL.RawQuery != "" {
		w.WriteHeader(400)
		return
	}
	if r.Method == "POST" && (path == "continuity/stop" || path == "continuity/resume") {
		body, readErr := io.ReadAll(io.LimitReader(r.Body, 3))
		if readErr != nil || string(body) != "{}" {
			w.WriteHeader(400)
			return
		}
		tx, err := db.Begin()
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer tx.Rollback()
		paused, stamp := path == "continuity/stop", time.Now().Unix()
		_, err = tx.Exec("UPDATE lab_switch SET paused=?,actor=?,stamp=? WHERE id=1", paused, login, stamp)
		if err == nil {
			_, err = tx.Exec("INSERT INTO lab_switch_log VALUES(?,?,?)", paused, login, stamp)
		}
		if err == nil && paused {
			for _, kind := range profiles {
				if err = revokeProfile(tx, kind, "paused", login, stamp); err != nil {
					break
				}
			}
		}
		if err != nil || tx.Commit() != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(map[string]bool{"paused": paused})
		return
	}
	if r.Method != "GET" || path != "continuity" {
		w.WriteHeader(405)
		return
	}
	v := continuityReport{ProfileLimit: profileLimit, GlobalLimit: globalLimit, Window: limitWindow, Merge: mergeSeconds}
	now := time.Now().Unix()
	err := db.QueryRow(`SELECT paused,actor,stamp,
 (SELECT count(*) FROM lab_operations o LEFT JOIN lab_interventions i ON i.id=o.plan WHERE i.id IS NULL AND o.stage IN ('queued','analyzing','checking','retry')),
 (SELECT count(*) FROM lab_operations WHERE stage='retry'),
 (SELECT count(*) FROM lab_operations WHERE stage='dead'),
 (SELECT COUNT(*)-COUNT(DISTINCT operation) FROM lab_receipts),
 (SELECT count(*) FROM lab_interventions WHERE state='running' AND started>?),
 (SELECT count(*) FROM lab_interventions WHERE started>?)
 FROM lab_switch WHERE id=1`, now-120, now-limitWindow).Scan(&v.Paused, &v.Actor, &v.Changed, &v.Waiting, &v.Retry, &v.Dead, &v.Merged, &v.Running, &v.Starts)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	var health struct{ Model, Memory, Ansible bool }
	v.Worker = p.labExchange("health", &health)
	if v.Worker {
		v.Model, v.Memory, v.Ansible = health.Model, health.Memory, health.Ansible
	}
	json.NewEncoder(w).Encode(v)
}
