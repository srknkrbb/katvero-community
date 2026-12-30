package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type rehearsal struct {
	ID, Scenario, Owner, Reviewer, Runner, State string
	Created, Decided, Started, Finished          int64
	CanReview                                    bool
	Gate                                         string
	Score, PolicyRevision                        int
}

var exerciseRoute = regexp.MustCompile("^interventions/(approve|reject|run)/([a-f0-9]{32})$")

// Allow only the five synthetic profiles and the two fixed test modes.
var planMode = regexp.MustCompile("^(?:(channels|alloy|disk|monitor|drift)-)?(normal|fault)$")
var advicePath = regexp.MustCompile("^interventions/advice/(channels|alloy|disk|monitor|drift)$")

func scenarioParts(s string) (string, string) {
	parts := planMode.FindStringSubmatch(s)
	if parts == nil {
		return "", ""
	}
	if parts[1] == "" {
		parts[1] = "channels"
	}
	return parts[1], parts[2]
}

type interventionAdvice struct {
	Profile string         `json:"profile"`
	Counts  map[string]int `json:"counts"`
	Last    string         `json:"last"`
	Score   int            `json:"score"`
	Model   string         `json:"model"`
	Step    string         `json:"step"`
}

func (a interventionAdvice) valid(kind string) bool {
	actions := []string{"compare", "logs", "target"}
	if a.Profile != kind || len(a.Counts) != 3 || !slices.Contains(actions, a.Step) || (a.Model != "" && !slices.Contains(actions, a.Model)) {
		return false
	}
	n := 0
	for _, k := range []string{"healthy", "restored", "failed"} {
		v, ok := a.Counts[k]
		if !ok || v < 0 || v > 100 {
			return false
		}
		n += v
	}
	return n <= 100 && a.Score == 100*a.Counts["healthy"]/(n+2) && ((n == 0 && a.Last == "") || (n > 0 && a.Counts[a.Last] > 0))
}

func (p *Plugin) labExchange(step string, value any) bool {
	return p.exchangeContext(context.Background(), step, value)
}
func (p *Plugin) exchangeContext(parent context.Context, step string, value any) bool {
	return p.exchangeBody(parent, step, value, nil)
}
func (p *Plugin) exchangeBody(parent context.Context, step string, value any, body io.Reader) bool {
	timeout := 100 * time.Second
	if step == "devices" || step == "health" || step == "msp" {
		timeout = 4 * time.Second
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", fmt.Sprintf("/run/katvero-control/%d.sock", p.orgID))
	}}
	req, err := http.NewRequestWithContext(ctx, "POST", "http://lab/intervention/"+step, body)
	if err != nil {
		return false
	}
	res, err := transport.RoundTrip(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	limit := int64(1024)
	if step == "devices" {
		limit = 65536
	}
	if strings.HasPrefix(step, "comparison/") || strings.HasPrefix(step, "recovery/") || strings.HasPrefix(step, "trials/") {
		limit = 4096
	}
	d := json.NewDecoder(io.LimitReader(res.Body, limit))
	d.DisallowUnknownFields()
	return res.StatusCode == 200 && d.Decode(value) == nil && d.Decode(new(any)) == io.EOF
}

func (p *Plugin) exerciseWorker(step string) string {
	var result string
	if !p.labExchange(step, &result) {
		if strings.HasSuffix(step, "/plan") {
			return "unavailable"
		}
		return "failed"
	}
	parts := strings.Split(step, "/")
	if len(parts) >= 2 && (parts[1] == "plan" && result == "checked" || parts[1] == "normal" && result == "healthy" || parts[1] == "fault" && result == "restored") {
		return result
	}
	return "failed"
}

func (p *Plugin) interventions(w http.ResponseWriter, r *http.Request, path, role, login string, worker func(string) string) {
	actor := strings.ToLower(strings.TrimSpace(login))
	scenarioName := strings.TrimPrefix(path, "interventions/plan/")
	version := versionedPlan.FindStringSubmatch(path)
	if version != nil {
		scenarioName = version[1]
	}
	kind, modeName := scenarioParts(scenarioName)
	proposal := kind != "" && scenarioName != path
	if actor == "" || len(actor) > 190 || (role != "Admin" && !(role == "Editor" && proposal)) {
		w.WriteHeader(403)
		return
	}
	if r.URL.RawQuery != "" {
		w.WriteHeader(400)
		return
	}
	if r.Method == "POST" {
		body, err := io.ReadAll(io.LimitReader(r.Body, 3))
		if err != nil || string(body) != "{}" {
			w.WriteHeader(400)
			return
		}
		if !p.mutation.TryLock() {
			w.WriteHeader(409)
			return
		}
		defer p.mutation.Unlock()
	} else if r.Method != "GET" || (path != "interventions" && path != "interventions/policies" && path != "interventions/authority") {
		w.WriteHeader(405)
		return
	}
	db := p.engine.DB
	err := ensureLab(db)
	if err == nil {
		now := time.Now().Unix()
		_, err = db.Exec("UPDATE lab_interventions SET state='pending',reviewer='',decided=0 WHERE state='approved' AND (decided<=? OR decided>?)", now-grantTTL, now)
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if path == "interventions/authority" && r.Method == "GET" || strings.HasPrefix(path, "interventions/authority/") && r.Method == "POST" {
		authorityAPI(db, w, path, actor)
		return
	}
	if path == "interventions/policies" && r.Method == "GET" || strings.HasPrefix(path, "interventions/policy/") {
		policyAPI(db, w, path, actor)
		return
	}
	if m := advicePath.FindStringSubmatch(path); m != nil {
		v, err := loadPolicy(db, m[1])
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if v.Level < 1 {
			w.WriteHeader(403)
			return
		}
		var report interventionAdvice
		if !p.labExchange(m[1]+"/advice", &report) || !report.valid(m[1]) {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(report)
		return
	}
	now := time.Now().Unix()
	enc := json.NewEncoder(w)
	if r.Method == "GET" {
		rows, err := db.Query("SELECT i.id,scenario,owner,state,created,reviewer,decided,runner,started,finished,COALESCE(g.reason,'manual'),COALESCE(g.score,-1),COALESCE(g.revision,0) FROM lab_interventions i LEFT JOIN lab_gate g ON g.id=i.id ORDER BY i.rowid DESC LIMIT 50")
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer rows.Close()
		list := []rehearsal{}
		for rows.Next() {
			var v rehearsal
			if rows.Scan(&v.ID, &v.Scenario, &v.Owner, &v.State, &v.Created, &v.Reviewer, &v.Decided, &v.Runner, &v.Started, &v.Finished, &v.Gate, &v.Score, &v.PolicyRevision) != nil {
				w.WriteHeader(503)
				return
			}
			if (v.State == "pending" || v.State == "approved") && v.Created <= now-1800 {
				v.State = "expired"
			}
			if v.State == "running" && v.Started <= now-120 {
				v.State = "unknown"
			}
			v.CanReview = v.State == "pending" && actor != v.Owner
			list = append(list, v)
		}
		if rows.Err() != nil {
			w.WriteHeader(503)
			return
		}
		enc.Encode(list)
		return
	}
	if proposal {
		policy, err := loadPolicy(db, kind)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if policy.Level < 2 {
			w.WriteHeader(403)
			return
		}
		if version == nil && policy.Level == 4 || version != nil && version[2] != strconv.Itoa(policy.Revision) {
			w.WriteHeader(409)
			return
		}
		if policy.Level == 4 && role == "Editor" && actor != "lab-planner" {
			w.WriteHeader(403)
			return
		}
		var nonce [16]byte
		if _, err = rand.Read(nonce[:]); err != nil {
			w.WriteHeader(503)
			return
		}
		key := hex.EncodeToString(nonce[:])
		if version != nil {
			key = version[3]
			var exists int
			if db.QueryRow("SELECT COUNT(*) FROM lab_interventions WHERE id=?", key).Scan(&exists) != nil || exists != 0 {
				w.WriteHeader(409)
				return
			}
		}
		result, code := p.submitPlan(db, policy, modeName, key, actor, worker, true)
		if code != 200 {
			w.WriteHeader(code)
			return
		}
		enc.Encode(result)
		return
	}
	match := exerciseRoute.FindStringSubmatch(path)
	if match == nil {
		w.WriteHeader(400)
		return
	}
	action, key := match[1], match[2]
	var scenario, owner, state string
	if db.QueryRow("SELECT scenario,owner,state FROM lab_interventions WHERE id=?", key).Scan(&scenario, &owner, &state) != nil {
		w.WriteHeader(404)
		return
	}
	if owner == actor {
		w.WriteHeader(403)
		return
	}
	profile, mode := scenarioParts(scenario)
	if profile == "" {
		w.WriteHeader(409)
		return
	}
	policy, err := loadPolicy(db, profile)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if policy.Level < 3 {
		w.WriteHeader(403)
		return
	}
	next := "approved"
	if action == "reject" {
		next = "rejected"
	}
	if action == "run" {
		var paused int
		if db.QueryRow("SELECT paused FROM lab_switch WHERE id=1").Scan(&paused) != nil {
			w.WriteHeader(503)
			return
		}
		if paused != 0 {
			w.WriteHeader(423)
			return
		}
		if state != "approved" {
			w.WriteHeader(409)
			return
		}
		tx, err := db.Begin()
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer tx.Rollback()
		barrier, err := startBarrier(tx, profile, now)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if barrier == "paused" {
			w.WriteHeader(423)
			return
		}
		if barrier != "" {
			w.WriteHeader(429)
			return
		}
		res, err := tx.Exec("UPDATE lab_interventions SET state='running',runner=?,started=? WHERE id=? AND state='approved' AND reviewer<>owner AND created>? AND decided>? AND decided<=?", actor, now, key, now-1800, now-grantTTL, now)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if n, _ := res.RowsAffected(); n != 1 {
			w.WriteHeader(409)
			return
		}
		if tx.Commit() != nil {
			w.WriteHeader(503)
			return
		}
		next = worker(profile + "/" + mode + "/" + key)
		err = finishCatalog(db, key, profile, next)
		if err != nil {
			w.WriteHeader(503)
			return
		}
	} else {
		res, err := db.Exec("UPDATE lab_interventions SET state=?,reviewer=?,decided=? WHERE id=? AND state='pending' AND created>? AND (?='rejected' OR (SELECT paused FROM lab_switch WHERE id=1)=0)", next, actor, now, key, now-1800, next)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if n, _ := res.RowsAffected(); n != 1 {
			w.WriteHeader(409)
			return
		}
	}
	enc.Encode(map[string]string{"state": next})
}

func ensureLab(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS lab_interventions (
 id TEXT PRIMARY KEY,scenario TEXT,owner TEXT,state TEXT,created INTEGER,reviewer TEXT DEFAULT '',decided INTEGER DEFAULT 0,
 runner TEXT DEFAULT '',started INTEGER DEFAULT 0,finished INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS lab_policy(profile TEXT,revision INTEGER,level INTEGER,minimum INTEGER,maxrisk TEXT,actor TEXT,changed INTEGER,PRIMARY KEY(profile,revision));
 CREATE TABLE IF NOT EXISTS lab_gate(id TEXT PRIMARY KEY, reason TEXT,score INTEGER,revision INTEGER);
CREATE TABLE IF NOT EXISTS lab_operations(
 id TEXT PRIMARY KEY,profile TEXT,mode TEXT,created INTEGER,level INTEGER,revision INTEGER,stage TEXT,
 model TEXT DEFAULT '',step TEXT DEFAULT '',score INTEGER DEFAULT -1,previous TEXT DEFAULT '',plan TEXT UNIQUE);` + continuitySchema + catalogSchema)
	return err
}

// Caller holds p.mutation across the preflight, gate and any automatic run.
func (p *Plugin) submitPlan(db *sql.DB, policy autonomy, modeName, key, actor string, worker func(string) string, allowAuto bool) (map[string]any, int) {
	if policy.Level < 2 {
		return nil, 403
	}
	kind := policy.Profile
	scenarioName := kind + "-" + modeName
	now := time.Now().Unix()
	if check := worker(kind + "/plan"); check == "unavailable" {
		return nil, 502
	} else if check != "checked" {
		return nil, 503
	}
	reason, score, state, runner, started := "manual", -1, "pending", "", int64(0)
	if policy.Level == 2 {
		reason, state = "plan", "planned"
	}
	if policy.Level == 4 {
		var h outcomeHistory
		if riskRank[policy.Risk] <= riskRank[policy.MaxRisk] && !p.labExchange(kind+"/history", &h) {
			h = outcomeHistory{}
		}
		reason, score = policy.evaluate(db, h)
		if reason == "auto" && !allowAuto {
			reason = "model"
		}
		if reason == "auto" {
			state, runner, started = "running", "katvero-lab", time.Now().Unix()
		}
	}
	tx, err := db.Begin()
	if err != nil {
		return nil, 503
	}
	defer tx.Rollback()
	if reason == "auto" {
		barrier, err := startBarrier(tx, kind, time.Now().Unix())
		if err != nil {
			return nil, 503
		}
		if barrier != "" {
			state, runner, started, reason = "pending", "", 0, barrier
		}
	}
	if policy.Level == 4 {
		reason, err = consumePermit(tx, policy, modeName, reason, time.Now().Unix())
		if err != nil {
			return nil, 503
		}
		if reason != "auto" {
			state, runner, started = "pending", "", 0
		}
	}
	_, err = tx.Exec("INSERT INTO lab_interventions(id,scenario,owner,state,created,runner,started) VALUES(?,?,?,?,?,?,?)", key, scenarioName, actor, state, now, runner, started)
	if err == nil {
		_, err = tx.Exec("INSERT INTO lab_gate VALUES(?,?,?,?)", key, reason, score, policy.Revision)
	}
	if err != nil || tx.Commit() != nil {
		return nil, 503
	}
	if reason == "auto" {
		state = worker(kind + "/" + modeName + "/" + key)
		if err = finishCatalog(db, key, kind, state); err != nil {
			return nil, 503
		}
	}
	return map[string]any{"id": key, "state": state, "gate": reason, "score": score}, 200
}
