package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"time"
)

// Only the isolated rehearsal target is writable. Nothing here reloads Grafana.
type rollout struct {
	Checks   []healthResult `json:"checks,omitempty"`
	Recovery []healthResult `json:"recovery,omitempty"`

	Seq      int      `json:"seq"`
	Target   int      `json:"target"`
	Active   int      `json:"active"`
	Owner    string   `json:"owner"`
	Votes    []string `json:"votes"`
	Required int      `json:"required"`
	State    string   `json:"state"`
	Expires  int64    `json:"expires"`
	Actor    string   `json:"actor"`
	At       int64    `json:"at"`
}
type rolloutView struct {
	rollout
	Current *settingsDraft `json:"current"`
	History []rollout      `json:"history"`
	CanVote bool           `json:"canVote"`
}

func approvalCount(old *settingsDraft, d settingsDraft) int {
	if old == nil || old.Cloud != d.Cloud || old.Azure != d.Azure || old.Metrics != d.Metrics || old.Logs != d.Logs || old.Submit != d.Submit || old.Low != d.Low || old.Enrich != d.Enrich || !slices.Equal(old.Providers, d.Providers) || d.Cloud && !reflect.DeepEqual(old.Models, d.Models) {
		return 2
	}
	return 1
}
func identity(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func readTarget(ctx context.Context, tx *sql.Tx, org int64) (int, *settingsDraft, error) {
	var id int
	var raw string
	err := tx.QueryRowContext(ctx, "SELECT rev,body FROM katvero_lab WHERE org=?", org).Scan(&id, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil, nil
	}
	var d settingsDraft
	if err != nil || !d.valid([]byte(raw)) {
		return 0, nil, errors.New("invalid lab state")
	}
	return id, &d, nil
}

// The savepoint keeps both a failed write and a failed readback out of the committed target.
func (p *Plugin) applyLab(ctx context.Context, tx *sql.Tx, org int64, id int, d settingsDraft, step *rollout, previous *settingsDraft) (bool, error) {
	if _, e := tx.ExecContext(ctx, "SAVEPOINT candidate"); e != nil {
		return false, e
	}
	raw, _ := json.Marshal(d)
	_, err := tx.ExecContext(ctx, "INSERT OR REPLACE INTO katvero_lab(org,rev,body) VALUES(?,?,?)", org, id, string(raw))
	if err == nil {
		got, v, e := readTarget(ctx, tx, org)
		if e == nil && got == id && reflect.DeepEqual(v, &d) {
			step.Checks = p.labChecks(ctx, org, *v)
			if healthy(step.Checks) {
				_, e = tx.ExecContext(ctx, "RELEASE candidate")
				return true, e
			}
		}
	}
	_, err = tx.ExecContext(ctx, "ROLLBACK TO candidate")
	if err != nil {
		return false, err
	}
	restored, value, err := readTarget(ctx, tx, org)
	if err != nil || restored != step.Active || !reflect.DeepEqual(value, previous) {
		return false, errors.New("rollback verification failed")
	}
	if previous != nil {
		step.Recovery = p.labChecks(ctx, org, *previous)
	}
	return false, nil
}
func (p *Plugin) rolloutSettings(w http.ResponseWriter, r *http.Request, org int64, user string) {
	actor := identity(user)
	if actor == "" || len(actor) > 190 {
		w.WriteHeader(403)
		return
	}
	var req struct {
		Target, Seq int
		Action      string
	}
	if r.Method == "POST" {
		media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if media != "application/json" || !strict(r, &req) || req.Target < 1 || !slices.Contains([]string{"submit", "approve", "reject"}, req.Action) {
			w.WriteHeader(400)
			return
		}
	} else if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}
	ctx := r.Context()
	fail := func() { w.WriteHeader(503) }
	tx, err := p.engine.DB.BeginTx(ctx, nil)
	if err != nil {
		fail()
		return
	}
	defer tx.Rollback()
	for _, stmt := range []string{
		"CREATE TABLE IF NOT EXISTS katvero_lab(org INTEGER PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL)",
		"CREATE TABLE IF NOT EXISTS katvero_rollouts(org INTEGER NOT NULL,seq INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(org,seq))"} {
		if _, err = tx.ExecContext(ctx, stmt); err != nil {
			fail()
			return
		}
	}
	var target int
	var raw, author string
	if tx.QueryRowContext(ctx, "SELECT rev,body,actor FROM katvero_settings WHERE org=? ORDER BY rev DESC LIMIT 1", org).Scan(&target, &raw, &author) != nil {
		w.WriteHeader(409)
		return
	}
	var draft settingsDraft
	if !draft.valid([]byte(raw)) {
		fail()
		return
	}
	active, current, err := readTarget(ctx, tx, org)
	if err != nil {
		fail()
		return
	}
	rows, err := tx.QueryContext(ctx, "SELECT body FROM katvero_rollouts WHERE org=? ORDER BY seq DESC LIMIT 50", org)
	if err != nil {
		fail()
		return
	}
	history := []rollout{}
	for rows.Next() {
		var v rollout
		var s string
		if rows.Scan(&s) != nil || json.Unmarshal([]byte(s), &v) != nil {
			rows.Close()
			fail()
			return
		}
		history = append(history, v)
	}
	if rows.Err() != nil {
		fail()
		return
	}
	now := time.Now().Unix()
	v := rollout{Target: target, Active: active, Required: approvalCount(current, draft), State: "ready", Votes: []string{}}
	if len(history) > 0 {
		prev := history[0]
		v.Seq = prev.Seq
		if prev.Active != active {
			fail()
			return
		}
		if prev.Target == target {
			v = prev
		}
	}
	if v.State == "pending" && v.Expires <= now {
		v.State = "expired"
	}
	if current != nil && reflect.DeepEqual(*current, draft) {
		v.State = "applied"
	}
	eligible := func() bool {
		return v.State == "pending" && actor != identity(author) && actor != v.Owner && !slices.Contains(v.Votes, actor)
	}
	if r.Method == "POST" {
		if req.Target != target || req.Seq != v.Seq {
			w.WriteHeader(409)
			return
		}
		if req.Action == "submit" {
			if v.State != "ready" && v.State != "rolledBack" && v.State != "expired" {
				w.WriteHeader(409)
				return
			}
			v.Checks = nil
			v.Recovery = nil
			v.Owner = actor
			v.State = "pending"
			v.Votes = []string{}
			v.Expires = now + 86400
			v.Required = approvalCount(current, draft)
		} else {
			if !eligible() {
				w.WriteHeader(403)
				return
			}
			if req.Action == "reject" {
				v.State = "rejected"
			} else {
				v.Votes = append(v.Votes, actor)
				if len(v.Votes) >= v.Required {
					ok, e := p.applyLab(ctx, tx, org, target, draft, &v, current)
					if e != nil {
						fail()
						return
					}
					if ok {
						v.Active = target
						current = &draft
						v.State = "applied"
					} else {
						v.State = "rolledBack"
					}
				}
			}
		}
		v.Seq++
		v.Actor = actor
		v.At = time.Now().Unix()
		body, _ := json.Marshal(v)
		if _, err = tx.ExecContext(ctx, "INSERT INTO katvero_rollouts(org,seq,body) VALUES(?,?,?)", org, v.Seq, string(body)); err != nil {
			fail()
			return
		}
		history = append([]rollout{v}, history...)
	}
	if tx.Commit() != nil {
		fail()
		return
	}
	json.NewEncoder(w).Encode(rolloutView{v, current, history[:min(len(history), 50)], eligible()})
}
