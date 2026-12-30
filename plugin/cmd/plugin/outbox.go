package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

var outboxDir = "/run/katvero-outbox"

type dispatchRow struct {
	ID, State, Last        string
	Attempts, Revision, At int64
	Receipt                bool
}

const dispatchSelect = `SELECT d.id, coalesce(q.phase,'pending'),coalesce(q.attempts,0),
 coalesce(a.revision,0),coalesce(a.action,''),coalesce(a.at,0),r.id IS NOT NULL
 FROM digests d LEFT JOIN dispatch q ON d.id=q.id
 LEFT JOIN queue_audit a ON a.revision=(SELECT max(revision) FROM queue_audit WHERE id=d.id)
 LEFT JOIN queue_receipt r ON r.id=d.id WHERE d.submitted=0`

func (p *Plugin) outbox(w http.ResponseWriter, r *http.Request, path, login, role string) {
	parts := strings.Split(path, "/")
	if len(parts) != 4 || parts[0] != "msp" || parts[1] != "servers" || parts[3] != "outbox" {
		w.WriteHeader(403)
		return
	}
	c, ok := p.deviceCustomer(parts[2], login, role)
	write := r.Method == "POST"
	if !ok || c.Source != "assets" || (!write && r.Method != "GET") || (write && (role != "Editor" || r.URL.RawQuery != "" || strings.Split(r.Header.Get("Content-Type"), ";")[0] != "application/json")) {
		w.WriteHeader(403)
		return
	}
	page := 0
	if r.URL.RawQuery != "" {
		n, e := strconv.Atoi(r.URL.Query().Get("page"))
		if e != nil || n < 0 || n > 100000 {
			w.WriteHeader(400)
			return
		}
		page = n
	}
	path = filepath.Join(outboxDir, fmt.Sprintf("org-%d.db", c.Org))
	info, e := os.Lstat(path)
	if e != nil || !info.Mode().IsRegular() {
		w.WriteHeader(503)
		return
	}
	opts := "?mode=ro"
	if write {
		opts = "?mode=rw&_txlock=immediate&_pragma=busy_timeout(3000)"
	}
	db, e := sql.Open("sqlite", "file:"+path+opts)
	if e != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	tx, e := db.BeginTx(r.Context(), nil)
	if e != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	var org int64
	if tx.QueryRow("SELECT org FROM queue_scope WHERE singleton=1").Scan(&org) != nil || org != c.Org {
		w.WriteHeader(503)
		return
	}
	if !write {
		rows, e := tx.Query(dispatchSelect+` ORDER BY CASE q.phase WHEN 'uncertain' THEN 0 WHEN 'held' THEN 1 ELSE 2 END,d.rowid LIMIT 26 OFFSET ?`, 25*page)
		if e != nil {
			w.WriteHeader(503)
			return
		}
		defer rows.Close()
		items := []dispatchRow{}
		for rows.Next() {
			var v dispatchRow
			if rows.Scan(&v.ID, &v.State, &v.Attempts, &v.Revision, &v.Last, &v.At, &v.Receipt) != nil {
				w.WriteHeader(503)
				return
			}
			items = append(items, v)
		}
		if rows.Err() != nil {
			w.WriteHeader(503)
			return
		}
		more := len(items) > 25
		if more {
			items = items[:25]
		}
		json.NewEncoder(w).Encode(map[string]any{"items": items, "more": more, "editor": role == "Editor"})
		return
	}
	var req struct {
		ID, Action, State  string
		Revision, Attempts int64
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	dec.DisallowUnknownFields()
	if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || len(req.ID) != 64 {
		w.WriteHeader(400)
		return
	}
	var v dispatchRow
	if tx.QueryRow(dispatchSelect+" AND d.id=?", req.ID).Scan(&v.ID, &v.State, &v.Attempts, &v.Revision, &v.Last, &v.At, &v.Receipt) != nil || v.State != req.State || v.Revision != req.Revision || v.Attempts != req.Attempts {
		w.WriteHeader(409)
		return
	}
	switch {
	case req.Action == "hold" && (v.State == "pending" || v.State == "retry"):
		_, e = tx.Exec(`INSERT INTO dispatch VALUES(?,'','held',0,0) ON CONFLICT(id) DO UPDATE SET phase='held'`, v.ID)
	case req.Action == "release" && v.State == "held":
		_, e = tx.Exec("UPDATE dispatch SET phase='retry' WHERE id=?", v.ID)
	case req.Action == "review" && v.State == "uncertain" && v.Last != "review":
	// Audit only. Never clear an active or ambiguous attempt.
	case req.Action == "verify" && v.State == "uncertain" && v.Receipt:
		_, e = tx.Exec("UPDATE dispatch SET phase='accepted' WHERE id=?", v.ID)
		if e == nil {
			_, e = tx.Exec("UPDATE digests SET submitted=1 WHERE id=?", v.ID)
		}
	default:
		w.WriteHeader(409)
		return
	}
	if e == nil {
		_, e = tx.Exec("INSERT INTO queue_audit(id,actor,action,at) VALUES(?,?,?,unixepoch())", v.ID, login, req.Action)
	}
	if e != nil || tx.Commit() != nil {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(true)
}
