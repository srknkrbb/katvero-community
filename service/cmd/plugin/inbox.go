// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"time"
)

type alarmRecord struct {
	Scope, Target, ID, Mode, Severity, Signal string
	Org                                       int64
}
type inboxEntry struct {
	ID, Tip, Source, State string
	At                     int64
}

func notices() (*sql.DB, error) {
	db, e := sql.Open("sqlite", "file:/ai/inbox.db?_pragma=busy_timeout(3000)&_txlock=immediate")
	if e != nil {
		return nil, e
	}
	_, e = db.Exec("CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY,scope TEXT,body TEXT,stamp INTEGER,tip TEXT,source TEXT,state TEXT,due INTEGER)")
	if e != nil {
		db.Close()
		return nil, e
	}
	if e = bookSchema(db); e != nil {
		db.Close()
		return nil, e
	}
	return db, nil
}
func listInbox(scope string) []inboxEntry {
	db, e := notices()
	if e != nil {
		return nil
	}
	defer db.Close()
	rows, e := db.Query("SELECT id,tip,source,state,stamp FROM inbox WHERE scope=? ORDER BY stamp DESC LIMIT 12", scope)
	if e != nil {
		return nil
	}
	defer rows.Close()
	var out []inboxEntry
	for rows.Next() {
		var a inboxEntry
		if rows.Scan(&a.ID, &a.Tip, &a.Source, &a.State, &a.At) == nil {
			out = append(out, a)
		}
	}
	return out
}
func handleAdvice(w http.ResponseWriter, r *http.Request, key string) {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte("katvero/advice/v1"))
	if r.Method != "POST" || len(key) != 64 || !hmac.Equal([]byte(r.Header.Get("Authorization")), []byte("Bearer "+hex.EncodeToString(mac.Sum(nil)))) {
		w.WriteHeader(403)
		return
	}
	var payload struct {
		Alerts []struct {
			Labels                        map[string]string
			Status, StartsAt, Fingerprint string
		}
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&payload) != nil || len(payload.Alerts) == 0 {
		w.WriteHeader(400)
		return
	}
	p, ok := loadDiscoveryPlan(productionDir)
	if !ok {
		w.WriteHeader(503)
		return
	}
	db, e := notices()
	if e != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	for _, a := range payload.Alerts {
		if a.Status != "firing" && a.Status != "resolved" {
			continue
		}
		l := a.Labels
		v := alarmRecord{Scope: l["katvero_scope"], Target: l["instance"], Mode: l["katvero_mode"], Severity: l["severity"], Signal: l["katvero_signal"]}
		if v.Mode != "threshold" && v.Mode != "anomaly" {
			v.Mode = "health"
		}
		if v.Severity != "critical" && v.Severity != "warning" && v.Severity != "info" {
			v.Severity = "unknown"
		}
		match := false
		for _, c := range p.Customers {
			if !customerTargets(c)[v.Target] {
				continue
			}
			q := profileOp{Customer: c.Name, Revision: p.Revision, Target: v.Target, Profile: "service"}
			if v.Scope != "" && q.scope(p) == v.Scope {
				v.Org = c.GrafanaOrg
				match = true
				break
			}
		}
		if !match || a.StartsAt == "" || a.Fingerprint == "" {
			w.WriteHeader(422)
			return
		}
		b, _ := json.Marshal([]string{v.Scope, a.Fingerprint, a.StartsAt})
		v.ID = digest(b)
		if a.Status == "resolved" {
			if _, e = db.Exec("INSERT INTO case_signals(id,cleared) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET cleared=excluded.cleared WHERE cleared=0", v.ID, time.Now().Unix()); e != nil {
				w.WriteHeader(503)
				return
			}
			continue
		}
		body, _ := json.Marshal(v)
		_, e = db.Exec("INSERT OR IGNORE INTO inbox VALUES(?,?,?,?,'','','analyzing',0)", v.ID, v.Scope, string(body), time.Now().Unix())
		if e != nil {
			w.WriteHeader(503)
			return
		}
	}
	w.WriteHeader(202)
}
func processInbox() {
	if _, err := os.Stat("/ai"); err != nil {
		return
	}
	for {
		time.Sleep(3 * time.Second)
		db, e := notices()
		if e != nil {
			continue
		}
		processOne(db)
		db.Close()
	}
}
func processOne(db *sql.DB) {
	var raw string
	if db.QueryRow("SELECT body FROM inbox WHERE state='analyzing' ORDER BY stamp LIMIT 1").Scan(&raw) != nil {
		return
	}
	var a alarmRecord
	if json.Unmarshal([]byte(raw), &a) != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 28*time.Second)
	defer cancel()
	counts := tenantSnapshot(ctx, evidenceRequest{Minutes: 15, Instances: []string{a.Target}}, a.Org)
	firing := 1
	obs := observation{Question: "A managed Grafana alert fired. Recommend a safe read-only check for this event.", Minutes: 15, Firing: &firing}
	if a.Mode == "anomaly" {
		obs.Question = "A deviation alert fired. Suggest a safe comparison against historical observations."
	}
	if signal := map[string]string{"up": "availability", "duration": "scrape duration", "memory": "collector memory", "cpu": "collector CPU"}[a.Signal]; signal != "" {
		obs.Question += " Signal: " + signal + ". Severity: " + a.Severity + "."
	}
	for k, ptr := range map[string]**int{"logs": &obs.LogLines, "errors": &obs.ErrorLines, "timeouts": &obs.Timeouts, "refused": &obs.Refused, "up": &obs.DownNow} {
		rows, ok := counts[k].([]tenantRow)
		if !ok || rows == nil {
			continue
		}
		n := 0
		for _, v := range rows {
			if k == "up" {
				if v.Value == 0 {
					n++
				}
			} else {
				n += int(v.Value)
			}
		}
		if k == "up" {
			if len(rows) == 0 {
				continue
			}
			m := len(rows)
			obs.Targets = &m
		}
		*ptr = &n
	}
	for k, dest := range map[string]**int{"cpu": &obs.CollectorCPUPercent, "memory": &obs.CollectorAvailableMiB, "events": &obs.ApplicationEvents, "appErrors": &obs.ApplicationErrors, "failures": &obs.HadOutage} {
		if rows, ok := counts[k].([]tenantRow); ok && len(rows) == 1 && rows[0].Value >= 0 {
			n := int(rows[0].Value)
			if k == "failures" {
				n = 0
				if rows[0].Value == 0 {
					n = 1
				}
			}
			*dest = &n
		}
	}
	if obs.LogLines == nil || *obs.LogLines == 0 {
		obs.LogLines = nil
		obs.ErrorLines = nil
		obs.Timeouts = nil
		obs.Refused = nil
	}
	obs.Question += learned(db, a)
	evidence, _ := json.Marshal(obs)
	if _, err := db.Exec("INSERT INTO case_signals(id,evidence) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET evidence=excluded.evidence", a.ID, string(evidence)); err != nil {
		return
	}
	body, _ := json.Marshal(obs)
	out := httptest.NewRecorder()
	serveAnalysis(out, httptest.NewRequest("POST", "/analysis", bytes.NewReader(body)).WithContext(ctx))
	tip := "Check current scrape availability and compare it with the alert interval and recent service logs."
	src := "Local AI unavailable · fallback"
	var result diagnosisReply
	if out.Code == 200 && json.Unmarshal(out.Body.Bytes(), &result) == nil && strings.TrimSpace(result.Recommendation) != "" {
		src = "Local AI"
		tip = "Hypothesis: " + result.Hypothesis + " Check: " + result.Recommendation
	}
	if obs.DownNow != nil {
		tip += fmt.Sprintf(" Latest unavailable targets: %d.", *obs.DownNow)
	}
	tip += " Run the approved Ansible check to verify the current scrape and recent error counts."
	db.Exec("UPDATE inbox SET tip=?,source=?,state='pending' WHERE id=? AND state='analyzing'", tip, src, a.ID)
}
func resolveInbox(w http.ResponseWriter, p capacityPlan, id string) {
	db, e := notices()
	if e != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	var body string
	var a alarmRecord
	if db.QueryRow("SELECT body FROM inbox WHERE id=?", id).Scan(&body) == nil && json.Unmarshal([]byte(body), &a) == nil {
		for _, c := range p.Customers {
			q := profileOp{Customer: c.Name, Target: a.Target, Revision: p.Revision, Profile: "service"}
			if a.Scope != "" && q.scope(p) == a.Scope {
				json.NewEncoder(w).Encode(q)
				return
			}
		}
	}
	w.WriteHeader(404)
}
