package main

import (
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const productionDir = "/var/lib/grafana/katvero-decisions"

type decision struct {
	Asset, Action, Plan, Stage, Solution string
	Start                                int64
}
type operatorEvent struct {
	decision
	Site, Actor string
	At          int64
}
type productionScore struct {
	Site, Action                           string
	Samples, Failed, Streak, Score, Recent int64
}

func openJournal(dir string) (*sql.DB, error) {
	if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
		return nil, err
	}
	st, err := os.Lstat(dir)
	if err != nil || !st.IsDir() || st.Mode().Perm() != 0700 {
		return nil, os.ErrPermission
	}
	file := filepath.Join(dir, "outcomes.sqlite3")
	if s, e := os.Lstat(file); e == nil && !s.Mode().IsRegular() {
		return nil, os.ErrPermission
	}
	db, err := sql.Open("sqlite", "file:"+file+"?_pragma=busy_timeout(3000)&_pragma=synchronous(FULL)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`CREATE TABLE IF NOT EXISTS production_events(
 id INTEGER PRIMARY KEY, asset TEXT NOT NULL,site TEXT NOT NULL,action TEXT NOT NULL,
 plan TEXT NOT NULL,start INTEGER NOT NULL,stage TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL,solution TEXT NOT NULL,
 UNIQUE(asset,site,action,plan,start,stage))`)
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func (d decision) key() string {
	if d.Plan == "main" {
		return d.Action
	}
	return d.Action + "/alt/" + d.Plan
}
func decideScores(tx *sql.Tx, now int64) ([]productionScore, error) {
	rows, err := tx.Query(`WITH a AS (
 SELECT site,action,plan,stage,at,row_number() OVER(PARTITION BY site,action,plan ORDER BY id DESC) pos
 FROM production_events WHERE stage IN ('success','failure','rollback') AND at BETWEEN ? AND ?)
 SELECT site,action,plan,count(*),sum(stage!='success'),coalesce(min(CASE WHEN stage='success' THEN pos END)-1,count(*)),max(at)
 FROM a GROUP BY site,action,plan`, now-90*86400, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []productionScore{}
	for rows.Next() {
		var s productionScore
		var d decision
		if err = rows.Scan(&s.Site, &d.Action, &d.Plan, &s.Samples, &s.Failed, &s.Streak, &s.Recent); err != nil {
			return nil, err
		}
		s.Action = d.key()
		s.Score = (200*(s.Samples-s.Failed+1) + s.Samples + 2) / (2 * (s.Samples + 2))
		out = append(out, s)
	}
	return out, rows.Err()
}

func recordProductionDecision(db *sql.DB, d decision, site, login string, now int64) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var prev string
	err = tx.QueryRow("SELECT stage FROM production_events WHERE asset=? AND site=? AND action=? AND plan=? AND start=? ORDER BY id DESC LIMIT 1", d.Asset, site, d.Action, d.Plan, d.Start).Scan(&prev)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if d.Stage == "applied" {
		valid := d.Solution == "diagnosis"
		switch d.Action {
		case "check_policy", "check_profile":
			valid = valid || d.Solution == "gpo" || d.Solution == "local" || d.Solution == "exception"
		case "check_array", "check_port":
			valid = valid || d.Solution == "link" || d.Solution == "storage" || d.Solution == "vendor"
		}
		if !valid {
			return os.ErrInvalid
		}
	} else if d.Solution != "" {
		return os.ErrInvalid
	}
	switch d.Stage {
	case "approved":
		if prev != "" {
			return os.ErrInvalid
		}
		scores, err := decideScores(tx, now)
		if err != nil {
			return err
		}
		for _, s := range scores {
			if s.Site == site && s.Action == d.key() && s.Streak >= 2 {
				return os.ErrInvalid
			}
		}
	case "applied", "cancelled":
		if prev != "approved" {
			return os.ErrInvalid
		}
	case "success", "failure", "rollback":
		if prev != "applied" {
			return os.ErrInvalid
		}
	default:
		return os.ErrInvalid
	}
	_, err = tx.Exec("INSERT INTO production_events(asset,site,action,plan,start,stage,actor,at,solution) VALUES(?,?,?,?,?,?,?,?,?)", d.Asset, site, d.Action, d.Plan, d.Start, d.Stage, login, now, d.Solution)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func currentDecision(d decision, a discoveredAsset, now int64) bool {
	c := a.Card
	if c == nil || a.ID != d.Asset || !c.Sources["ai"] || !c.Sources["alerts"] || now < c.At || now-c.At > 300 || d.Start <= 0 || d.Start > now {
		return false
	}
	active := false
	for _, x := range c.Alerts {
		if x.State == "active" && x.At == d.Start && x.AI != nil && x.AI.Action == d.Action && now >= x.AI.Checked && now-x.AI.Checked <= 660 {
			active = true
		}
	}
	if !active {
		return false
	}
	switch d.Action {
	case "check_policy", "check_profile":
		if d.Plan == "main" || d.Plan == "inventory" {
			return true
		}
		if d.Plan == "preserve" && c.Sources["flows"] && now >= c.FlowEnd && now-c.FlowEnd <= 300 {
			for _, e := range c.Edges {
				if e.Proto == "TCP" && (e.Port == 3389 || e.Port == 5985 || e.Port == 5986) {
					return true
				}
			}
		}
	case "check_array", "check_port":
		if d.Plan == "main" || d.Plan == "capture" {
			return true
		}
		if d.Plan == "physical" {
			for _, f := range c.PortFaults {
				if f.Start == d.Start && now >= f.Checked && now-f.Checked <= 90 && f.SwitchDelta != nil && *f.SwitchDelta > 0 {
					return true
				}
			}
		}
	}
	return false
}

func (p *Plugin) productionRecords(w http.ResponseWriter, r *http.Request, login, role string, org int64) {
	customer, allowed := p.deviceCustomer("1", login, "Viewer")
	if p.msp == nil || org != p.msp.Office || login == "" || role != "Admin" || !allowed || customer.Source != "assets" || !p.canMSP(login, "Viewer") || r.URL.RawQuery != "" || (r.Method != "GET" && r.Method != "POST") {
		w.WriteHeader(403)
		return
	}
	now := time.Now().Unix()
	db, err := openJournal(productionDir)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	if r.Method == "POST" {
		if strings.Split(r.Header.Get("Content-Type"), ";")[0] != "application/json" {
			w.WriteHeader(415)
			return
		}
		var d decision
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
		dec.DisallowUnknownFields()
		if dec.Decode(&d) != nil || dec.Decode(&struct{}{}) != io.EOF || len(d.Asset) != 20 {
			w.WriteHeader(400)
			return
		}
		var site string
		if d.Stage == "approved" || d.Stage == "validate" {
			rr := httptest.NewRecorder()
			req := r.Clone(r.Context())
			req.Method = "GET"
			req.Body = http.NoBody
			req.URL.Path = "/msp/servers/1/physical"
			p.servers(rr, req, "msp/servers/1/physical", login, "Viewer")
			var v struct {
				Org                int
				Stale, SourceStale bool
				Assets             []discoveredAsset
			}
			if rr.Code != 200 || json.Unmarshal(rr.Body.Bytes(), &v) != nil || v.Org != 1 || v.Stale || v.SourceStale {
				w.WriteHeader(409)
				return
			}
			for _, a := range v.Assets {
				if currentDecision(d, a, now) {
					site = a.Site
					break
				}
			}
		} else {
			err = db.QueryRow("SELECT site FROM production_events WHERE asset=? AND action=? AND plan=? AND start=? AND stage='approved'", d.Asset, d.Action, d.Plan, d.Start).Scan(&site)
			if err != nil {
				w.WriteHeader(409)
				return
			}
		}
		if site != "primary" && site != "drc" {
			w.WriteHeader(409)
			return
		}
		if d.Stage == "validate" {
			json.NewEncoder(w).Encode(map[string]bool{"eligible": true})
			return
		}
		if err = recordProductionDecision(db, d, site, login, now); err != nil {
			if err == os.ErrInvalid {
				w.WriteHeader(409)
			} else {
				w.WriteHeader(503)
			}
			return
		}
		json.NewEncoder(w).Encode(map[string]bool{"saved": true})
		return
	}
	tx, err := db.Begin()
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	scores, err := decideScores(tx, now)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	rows, err := tx.Query(`WITH e AS (SELECT *,row_number() OVER(PARTITION BY asset,site,action,plan,start ORDER BY id DESC) pos FROM production_events)
 SELECT asset,site,action,plan,start,stage,actor,at,solution FROM e WHERE id IN (SELECT id FROM production_events ORDER BY id DESC LIMIT 200) OR (pos=1 AND stage IN ('approved','applied')) ORDER BY id DESC`)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer rows.Close()
	events := []operatorEvent{}
	for rows.Next() {
		var e operatorEvent
		if rows.Scan(&e.Asset, &e.Site, &e.Action, &e.Plan, &e.Start, &e.Stage, &e.Actor, &e.At, &e.Solution) != nil {
			w.WriteHeader(503)
			return
		}
		events = append(events, e)
	}
	if rows.Err() != nil {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(map[string]any{"events": events, "scores": scores})
}
