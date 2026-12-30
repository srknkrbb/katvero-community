// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"database/sql"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

type profileOp struct {
	Change                                     *caseChange
	Repair                                     *rehearsalQuery
	Customer, Target, Profile, Action, Version string
	Revision                                   int
}
type receipt struct {
	Action, Actor, Profile, Version, Status string
	At                                      int64
}
type engine struct {
	Rehearsal             bool
	Inbox                 []inboxEntry
	Core, Version, Status string
	Collections           []string
	History               []receipt
	Scope                 string
}

func (q profileOp) scope(p capacityPlan) string {
	if q.Revision != p.Revision || q.Target == "" || !strings.Contains("|server|database|network|storage|web|service|", "|"+q.Profile+"|") || strings.Contains(q.Profile, "|") {
		return ""
	}
	for _, c := range p.Customers {
		if c.Name == q.Customer && customerTargets(c)[q.Target] {
			b, _ := json.Marshal([]any{c.Name, c.GrafanaOrg, q.Target})
			return digest(b)
		}
	}
	return ""
}
func allowedStage(db *sql.DB, key string, q profileOp, actor string) bool {
	var v receipt
	var rev int
	err := db.QueryRow("SELECT action,actor,profile,version,status,stamp,revision FROM ops15 WHERE scope=? ORDER BY rowid DESC LIMIT 1", key).Scan(&v.Action, &v.Actor, &v.Profile, &v.Version, &v.Status, &v.At, &rev)
	return err == nil && v.Action == "simulate" && v.Status == "Passed" && v.Version == q.Version && v.Profile == q.Profile && v.Actor == actor && rev == q.Revision && v.At >= time.Now().Unix()-900
}

var workerGate = make(chan bool, 1)

func serveOperations(w http.ResponseWriter, r *http.Request, dir, actor string) {
	var q profileOp
	if r.Method != "POST" || !decodeInput(w, r, &q, 4096) || (q.Action != "cases" && q.Action != "review" && q.Action != "repair" && q.Action != "resolve" && q.Action != "list" && q.Action != "simulate" && q.Action != "stage" && q.Action != "diagnose") {
		w.WriteHeader(400)
		return
	}
	p, ok := loadDiscoveryPlan(dir)
	if !ok || q.Revision != p.Revision {
		w.WriteHeader(409)
		return
	}
	if q.Action == "cases" || q.Action == "review" {
		serveBook(w, p, q, actor)
		return
	}
	if q.Action == "resolve" {
		resolveInbox(w, p, q.Target)
		return
	}
	key := q.scope(p)
	if key == "" {
		w.WriteHeader(403)
		return
	}
	if q.Action == "repair" {
		serveRehearsal(w, r, q, key, actor)
		return
	}
	select {
	case workerGate <- true:
		defer func() { <-workerGate }()
	default:
		w.WriteHeader(429)
		return
	}
	db, e := openJournal(dir)
	if e != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	_, e = db.Exec("CREATE TABLE IF NOT EXISTS ops15(scope TEXT,action TEXT,actor TEXT,profile TEXT,version TEXT,status TEXT,stamp INTEGER,revision INTEGER)")
	if e != nil {
		w.WriteHeader(503)
		return
	}
	if q.Action == "stage" && !allowedStage(db, key, q, actor) {
		w.WriteHeader(409)
		return
	}
	var out engine
	sample := map[string]string{"scope": key, "action": q.Action, "profile": q.Profile, "version": q.Version}
	if q.Action == "diagnose" {
		var org int64
		for _, c := range p.Customers {
			if c.Name == q.Customer {
				org = c.GrafanaOrg
			}
		}
		counts := tenantSnapshot(r.Context(), evidenceRequest{Minutes: 15, Instances: []string{q.Target}}, org)
		sample["availability"] = "unknown"
		sample["errors"] = "unknown"
		if up, _ := counts["up"].([]tenantRow); len(up) > 0 {
			sample["availability"] = "up"
			for _, v := range up {
				if v.Value != 1 {
					sample["availability"] = "down"
				}
			}
		}
		if logs, _ := counts["logs"].([]tenantRow); len(logs) > 0 {
			if errs, _ := counts["errors"].([]tenantRow); errs != nil {
				sample["errors"] = "clear"
				if len(errs) > 0 {
					sample["errors"] = "observed"
				}
			}
		}
	}

	conn, e := net.DialTimeout("unix", "/jobs/worker.sock", time.Second)
	if e == nil {
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(23 * time.Second))
		e = json.NewEncoder(conn).Encode(sample)
		if e == nil {
			e = json.NewDecoder(io.LimitReader(conn, 65536)).Decode(&out)
		}
	}
	if e != nil {
		out.Status = "Unavailable"
	}
	if q.Action != "list" {
		_, e = db.Exec("INSERT INTO ops15 VALUES(?,?,?,?,?,?,?,?)", key, q.Action, actor, q.Profile, q.Version, out.Status, time.Now().Unix(), q.Revision)
		if e != nil {
			w.WriteHeader(503)
			return
		}
	}
	rows, e := db.Query("SELECT action,actor,profile,version,status,stamp FROM ops15 WHERE scope=? ORDER BY rowid DESC LIMIT 30", key)
	if e != nil {
		w.WriteHeader(503)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var v receipt
		if rows.Scan(&v.Action, &v.Actor, &v.Profile, &v.Version, &v.Status, &v.At) != nil {
			w.WriteHeader(503)
			return
		}
		out.History = append(out.History, v)
	}
	out.Rehearsal = rehearsalEnabled()
	out.Scope = key
	out.Inbox = listInbox(key)
	json.NewEncoder(w).Encode(out)
}
