package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

var policyRoute = regexp.MustCompile("^interventions/policy/(channels|alloy|disk|monitor|drift)/([0-4])/([0-9]|[1-9][0-9]|100)/(low|medium|high)/(0|[1-9][0-9]{0,8})$")
var versionedPlan = regexp.MustCompile("^interventions/plan/((?:channels|alloy|disk|monitor|drift)-(?:normal|fault))/(0|[1-9][0-9]{0,8})/([a-f0-9]{32})$")
var profiles = []string{"channels", "alloy", "disk", "monitor", "drift"}
var riskRank = map[string]int{"low": 1, "medium": 2, "high": 3}

type autonomy struct {
	Profile, Risk, MaxRisk, Actor string
	Level, Minimum, Revision      int
	Changed                       int64
}

func defaultPolicy(kind string) autonomy {
	risk, minimum := "medium", 80
	switch kind {
	case "disk", "monitor":
		risk, minimum = "high", 90
	case "drift":
		minimum = 85
	}
	return autonomy{Profile: kind, Risk: risk, Level: 3, Minimum: minimum, MaxRisk: "medium"}
}

type policyReader interface{ QueryRow(string, ...any) *sql.Row }

func loadPolicy(db policyReader, kind string) (autonomy, error) {
	v := defaultPolicy(kind)
	err := db.QueryRow("SELECT revision,level,minimum,maxrisk,actor,changed FROM lab_policy WHERE profile=? ORDER BY revision DESC LIMIT 1", kind).Scan(&v.Revision, &v.Level, &v.Minimum, &v.MaxRisk, &v.Actor, &v.Changed)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	if v.Level < 0 || v.Level > 4 || v.Minimum < 0 || v.Minimum > 100 || riskRank[v.MaxRisk] == 0 {
		return v, errors.New("invalid policy")
	}
	return v, err
}

func policyAPI(db *sql.DB, w http.ResponseWriter, path, actor string) {
	enc := json.NewEncoder(w)
	if path == "interventions/policies" {
		list := []autonomy{}
		for _, k := range profiles {
			v, err := loadPolicy(db, k)
			if err != nil {
				w.WriteHeader(503)
				return
			}
			list = append(list, v)
		}
		enc.Encode(list)
		return
	}
	m := policyRoute.FindStringSubmatch(path)
	if m == nil {
		w.WriteHeader(400)
		return
	}
	tx, err := db.Begin()
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	v, err := loadPolicy(tx, m[1])
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if strconv.Itoa(v.Revision) != m[5] {
		w.WriteHeader(409)
		return
	}
	v.Revision++
	v.Level, _ = strconv.Atoi(m[2])
	v.Minimum, _ = strconv.Atoi(m[3])
	v.MaxRisk = m[4]
	v.Actor = actor
	v.Changed = time.Now().Unix()
	_, err = tx.Exec("INSERT INTO lab_policy VALUES(?,?,?,?,?,?,?)", v.Profile, v.Revision, v.Level, v.Minimum, v.MaxRisk, v.Actor, v.Changed)
	if err == nil {
		// A new policy cannot elevate an old plan, including legacy channel plans.
		_, err = tx.Exec(`UPDATE lab_interventions SET state='superseded' WHERE state IN ('pending','approved','planned') AND
 (scenario IN (?,?) OR (?='channels' AND scenario IN ('normal','fault')))`, v.Profile+"-normal", v.Profile+"-fault", v.Profile)
	}
	if err == nil {
		err = revokeProfile(tx, v.Profile, "policy", actor, v.Changed)
	}
	if err != nil || tx.Commit() != nil {
		w.WriteHeader(503)
		return
	}
	enc.Encode(v)
}

type outcomeHistory struct {
	Profile string         `json:"profile"`
	Counts  map[string]int `json:"counts"`
	Last    string         `json:"last"`
}

func (v autonomy) gate(history outcomeHistory) (string, int) {
	if v.Level != 4 {
		return "manual", -1
	}
	if riskRank[v.Risk] == 0 || riskRank[v.Risk] > riskRank[v.MaxRisk] {
		return "risk", -1
	}
	if history.Profile != v.Profile || len(history.Counts) != 3 {
		return "missing", -1
	}
	n := 0
	for _, name := range []string{"healthy", "restored", "failed"} {
		x, ok := history.Counts[name]
		if !ok || x < 0 || x > 100 {
			return "missing", -1
		}
		n += x
	}
	if n == 0 || n > 100 || history.Counts[history.Last] == 0 {
		return "missing", -1
	}
	hits := history.Counts["healthy"]
	score := 100 * hits / (n + 2)
	switch {
	case history.Last != "healthy":
		return "last", score
	case hits < 5:
		return "sample", score
	case score < v.Minimum:
		return "confidence", score
	default:
		return "auto", score
	}
}

// Failure to persist a rehearsal in the worker must not let an earlier good
// outcome re-enable automation. Also block an interrupted run after restart.
func (v autonomy) evaluate(db *sql.DB, history outcomeHistory) (string, int) {
	reason, score := v.gate(history)
	if reason != "auto" {
		return reason, score
	}
	var state string
	err := db.QueryRow(`SELECT state FROM lab_interventions WHERE started>0 AND
 (scenario IN (?,?) OR (?='channels' AND scenario IN ('normal','fault')))
 ORDER BY started DESC,rowid DESC LIMIT 1`, v.Profile+"-normal", v.Profile+"-fault", v.Profile).Scan(&state)
	if errors.Is(err, sql.ErrNoRows) {
		return reason, score
	}
	if err != nil || state != "healthy" {
		return "unconfirmed", score
	}
	return reason, score
}
