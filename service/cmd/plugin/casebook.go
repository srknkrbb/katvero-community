// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type caseChange struct {
	ID, Status, Note string
	Sequence         int64
}
type caseEvent struct {
	Sequence, At        int64
	Status, Actor, Note string
}
type caseRow struct {
	inboxEntry
	Customer, Target, Signal, Severity, Mode, Evidence string
	Cleared                                            int64
	Events                                             []caseEvent
}

func bookSchema(db *sql.DB) error {
	_, err := db.Exec(`CREATE INDEX IF NOT EXISTS inbox_scope_stamp ON inbox(scope,stamp);
 CREATE TABLE IF NOT EXISTS case_history(seq INTEGER PRIMARY KEY,id TEXT NOT NULL,actor TEXT,status TEXT,note TEXT,stamp INTEGER);
 CREATE INDEX IF NOT EXISTS case_sequence ON case_history(id,seq);
 CREATE TABLE IF NOT EXISTS case_signals(id TEXT PRIMARY KEY,cleared INTEGER NOT NULL DEFAULT 0,evidence TEXT NOT NULL DEFAULT '');`)
	return err
}
func transition(db *sql.DB, scope, actor string, c caseChange) bool {
	c.Note = strings.TrimSpace(c.Note)
	if scope == "" || actor == "" || len(c.ID) != 64 || len(c.Note) > 400 || privateText.MatchString(c.Note) || (c.Status == "Closed" && c.Note == "") {
		return false
	}
	tx, err := db.Begin()
	if err != nil {
		return false
	}
	defer tx.Rollback()
	var seq int64
	var status string
	err = tx.QueryRow(`SELECT coalesce(h.seq,0),coalesce(h.status,'Open') FROM inbox i LEFT JOIN case_history h ON h.id=i.id WHERE i.scope=? AND i.id=? ORDER BY h.seq DESC LIMIT 1`, scope, c.ID).Scan(&seq, &status)
	if err != nil || seq != c.Sequence {
		return false
	}
	switch status + ":" + c.Status {
	case "Open:Investigating", "Investigating:Closed", "Closed:Open":
	default:
		return false
	}
	_, err = tx.Exec("INSERT INTO case_history(id,actor,status,note,stamp) VALUES(?,?,?,?,?)", c.ID, actor, c.Status, c.Note, time.Now().Unix())
	return err == nil && tx.Commit() == nil
}
func serveBook(w http.ResponseWriter, p capacityPlan, q profileOp, actor string) {
	db, err := notices()
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	if q.Action == "review" {
		if q.Change == nil || !transition(db, q.scope(p), actor, *q.Change) {
			w.WriteHeader(409)
			return
		}
		json.NewEncoder(w).Encode(true)
		return
	}
	type origin struct{ Customer, Target string }
	scopes := map[string]origin{}
	for _, c := range p.Customers {
		if q.Customer != "" && c.Name != q.Customer {
			continue
		}
		for target := range customerTargets(c) {
			b, _ := json.Marshal([]any{c.Name, c.GrafanaOrg, target})
			scopes[digest(b)] = origin{c.Name, target}
		}
	}
	tx, err := db.Begin()
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	_, err = tx.Exec("CREATE TEMP TABLE IF NOT EXISTS selected_scopes(id TEXT PRIMARY KEY); DELETE FROM selected_scopes")
	for k := range scopes {
		if err != nil {
			break
		}
		_, err = tx.Exec("INSERT INTO selected_scopes VALUES(?)", k)
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	rows, err := tx.Query(`SELECT i.id,i.scope,i.tip,i.source,i.state,i.stamp,i.body,coalesce(s.cleared,0),coalesce(s.evidence,'') FROM selected_scopes t JOIN inbox i ON t.id=i.scope LEFT JOIN case_signals s ON s.id=i.id ORDER BY i.stamp DESC,i.id LIMIT 251`)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	out := []caseRow{}
	for rows.Next() {
		var k, raw string
		var v caseRow
		var a alarmRecord
		if rows.Scan(&v.ID, &k, &v.Tip, &v.Source, &v.State, &v.At, &raw, &v.Cleared, &v.Evidence) != nil || json.Unmarshal([]byte(raw), &a) != nil {
			rows.Close()
			w.WriteHeader(503)
			return
		}
		v.Customer = scopes[k].Customer
		v.Target = scopes[k].Target
		v.Severity = a.Severity
		v.Signal = a.Signal
		v.Mode = a.Mode
		out = append(out, v)
	}
	if rows.Err() != nil {
		w.WriteHeader(503)
		return
	}
	more := len(out) > 250
	if more {
		out = out[:250]
	}
	for i := range out {
		h, e := tx.Query("SELECT seq,stamp,status,actor,note FROM case_history WHERE id=? ORDER BY seq DESC LIMIT 30", out[i].ID)
		if e != nil {
			w.WriteHeader(503)
			return
		}
		for h.Next() {
			var v caseEvent
			if h.Scan(&v.Sequence, &v.At, &v.Status, &v.Actor, &v.Note) != nil {
				h.Close()
				w.WriteHeader(503)
				return
			}
			out[i].Events = append(out[i].Events, v)
		}
		if h.Err() != nil {
			w.WriteHeader(503)
			return
		}
	}
	json.NewEncoder(w).Encode(map[string]any{"Targets": scopes, "Items": out, "More": more, "Rehearsal": rehearsalEnabled()})
}
func learned(db *sql.DB, a alarmRecord) string {
	if a.Signal == "" {
		return ""
	}
	var n int
	err := db.QueryRow(`SELECT count(*) FROM inbox i JOIN case_history h ON h.seq=(SELECT max(seq) FROM case_history WHERE id=i.id) WHERE scope=? AND json_extract(body,'$.Signal')=? AND h.status='Closed' AND i.state!='lab-only' AND i.id!=?`, a.Scope, a.Signal, a.ID).Scan(&n)
	if err != nil || n == 0 {
		return ""
	}
	return " Previous closed cases for this signal: " + strconv.Itoa(n) + ". Verify the prior diagnosis against current evidence."
}
