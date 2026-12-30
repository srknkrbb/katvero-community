package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"
)

// The mount exists only in the dedicated SQL authority lab.
const gateFile = "/run/katvero-gate/authority.db"

type releaseGate struct {
	Asset, Build, Revision, State, Scenario string
	Expires, Next                           int64
	Editor, Candidate                       bool
}

func gateCandidate(a discoveredAsset, build string) bool {
	if a.Site != "drc" || a.Evidence == nil || a.Evidence.Stale || !sqlBuild.MatchString(build) {
		return false
	}
	for _, opt := range a.Advice {
		if opt.Control != "sql_backup" || opt.Held || !opt.valid() {
			continue
		}
		for _, v := range opt.Versions {
			if v.Solution == build && v.Assessment != nil && v.Assessment.Reason == "candidate" && !v.Eligible {
				return true
			}
		}
	}
	return false
}

func gateAction(action string) bool {
	switch action {
	case "gate-grant", "gate-revoke", "gate-stop", "gate-resume":
		return true
	}
	return false
}

func gateRequest(w http.ResponseWriter, org int64, assets []discoveredAsset, editor bool, d *coverageDecision, login string) bool {
	write := d != nil && gateAction(d.Action)
	if org != 1 || coverageLab != "yes" {
		return false
	}
	if _, err := os.Stat(gateFile); err != nil {
		return false
	}
	status, g := changeGate(gateFile, assets, editor, d, login, time.Now().Unix())
	if write {
		w.WriteHeader(status)
		if status == 200 {
			json.NewEncoder(w).Encode(g)
		}
		return true
	}
	if status == 200 {
		for i := range assets {
			if assets[i].ID == g.Asset {
				assets[i].Gate = g
			}
		}
	}
	return false
}

func changeGate(path string, assets []discoveredAsset, editor bool, d *coverageDecision, login string, now int64) (int, *releaseGate) {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=rw&_pragma=busy_timeout(3000)&_txlock=immediate")
	if err != nil {
		return 503, nil
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		return 503, nil
	}
	defer tx.Rollback()
	g := &releaseGate{Editor: editor}
	var epoch, until int64
	if tx.QueryRow("SELECT asset,build,scenario,state,epoch,expires,next,valid_until FROM authority WHERE org=1 AND site='drc' AND control='sql_backup'").Scan(&g.Asset, &g.Build, &g.Scenario, &g.State, &epoch, &g.Expires, &g.Next, &until) != nil {
		return 503, nil
	}
	for _, a := range assets {
		if a.ID == g.Asset {
			g.Candidate = now <= until && gateCandidate(a, g.Build)
		}
	}
	revision := func() string { return fmt.Sprintf("gate-%s-%s-%d", g.Build, g.Scenario, epoch) }
	action := ""
	actor := login
	if d != nil && gateAction(d.Action) {
		if !editor || login == "" {
			return 403, nil
		}
		if d.Asset != g.Asset || d.Reason != "" || (d.Action != "gate-stop" && d.Revision != revision()) {
			return 409, nil
		}
		action = d.Action
	}
	if g.State == "granted" && (now >= g.Expires || !g.Candidate) && action != "gate-stop" {
		action = "gate-invalid"
		actor = "policy"
	}
	if action != "" {
		switch action {
		case "gate-grant":
			if !g.Candidate || g.Next > now || g.State != "idle" && g.State != "revoked" && g.State != "spent" {
				return 409, nil
			}
			g.State = "granted"
			g.Expires = min(now+300, until)
		case "gate-stop":
			g.State = "paused"
		case "gate-resume":
			if g.State != "paused" {
				return 409, nil
			}
			var blocked int
			if tx.QueryRow("SELECT count(*) FROM attempts WHERE outcome!='healthy'").Scan(&blocked) != nil {
				return 503, nil
			}
			if blocked > 0 {
				g.State = "blocked"
			} else {
				g.State = "idle"
			}
		case "gate-revoke", "gate-invalid":
			if g.State != "granted" {
				return 409, nil
			}
			g.State = "revoked"
		}
		if g.State != "granted" {
			g.Expires = 0
		}
		epoch++
		if _, err = tx.Exec("UPDATE authority SET state=?,epoch=?,expires=? WHERE org=1", g.State, epoch, g.Expires); err != nil {
			return 503, nil
		}
		if _, err = tx.Exec("INSERT INTO audit VALUES(?,?,?,?)", epoch, now, actor, strings.TrimPrefix(action, "gate-")); err != nil {
			return 503, nil
		}
	}
	g.Revision = revision()
	if tx.Commit() != nil {
		return 503, nil
	}
	if action == "gate-invalid" && d != nil {
		return 409, nil
	}
	return 200, g
}
