package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

const grantTTL = 300
const catalogSchema = `
CREATE TABLE IF NOT EXISTS lab_permit(profile TEXT PRIMARY KEY,epoch INTEGER,revision INTEGER,mode TEXT,until_at INTEGER,actor TEXT,reason TEXT);
CREATE TABLE IF NOT EXISTS lab_permit_log(profile TEXT,epoch INTEGER,revision INTEGER,mode TEXT,stamp INTEGER,actor TEXT,reason TEXT);
`

var permitRoute = regexp.MustCompile("^interventions/authority/(channels|alloy|disk|monitor|drift)/(normal|fault|revoke)/([0-9]{1,9})/([0-9]{1,12})$")

type permit struct {
	Profile, Mode, Reason                    string
	Epoch, Revision, Until, Starts, Approved int64
}
type authorityReport struct {
	Paused                             bool
	Now                                int64
	Limit, Global, Window, TTL, Starts int
	Profiles                           []permit
}

func currentPermit(tx *sql.Tx, kind string, now int64) (permit, error) {
	p := permit{Profile: kind}
	err := tx.QueryRow("SELECT epoch,revision,mode,until_at,reason FROM lab_permit WHERE profile=?", kind).Scan(&p.Epoch, &p.Revision, &p.Mode, &p.Until, &p.Reason)
	if err != nil && err != sql.ErrNoRows {
		return p, err
	}
	if p.Until != 0 && p.Until <= now {
		if err := recordPermit(tx, &p, "", "expired", "policy", now); err != nil {
			return p, err
		}
	}
	err = tx.QueryRow(`SELECT count(*) FROM lab_interventions WHERE started>? AND
 (scenario IN (?,?) OR (?='channels' AND scenario IN ('normal','fault')))`, now-limitWindow, kind+"-normal", kind+"-fault", kind).Scan(&p.Starts)
	return p, err
}

func recordPermit(tx *sql.Tx, p *permit, mode, reason, actor string, now int64) error {
	p.Epoch++
	p.Mode, p.Reason, p.Until = mode, reason, 0
	if mode != "" {
		p.Until = now + grantTTL
	}
	if _, err := tx.Exec("INSERT OR REPLACE INTO lab_permit VALUES(?,?,?,?,?,?,?)", p.Profile, p.Epoch, p.Revision, mode, p.Until, actor, reason); err != nil {
		return err
	}
	_, err := tx.Exec("INSERT INTO lab_permit_log VALUES(?,?,?,?,?,?,?)", p.Profile, p.Epoch, p.Revision, mode, now, actor, reason)
	return err
}

func revokeProfile(tx *sql.Tx, kind, reason, actor string, now int64) error {
	p, err := currentPermit(tx, kind, now)
	if err != nil {
		return err
	}
	if err = recordPermit(tx, &p, "", reason, actor, now); err != nil {
		return err
	}
	_, err = tx.Exec(`UPDATE lab_interventions SET state='pending',reviewer='',decided=0 WHERE state='approved' AND
 (scenario IN (?,?) OR (?='channels' AND scenario IN ('normal','fault')))`, kind+"-normal", kind+"-fault", kind)
	return err
}

func authorityAPI(db *sql.DB, w http.ResponseWriter, path, actor string) {
	now := time.Now().Unix()
	tx, err := db.Begin()
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	report := authorityReport{Now: now, Limit: profileLimit, Global: globalLimit, Window: limitWindow, TTL: grantTTL}
	if tx.QueryRow("SELECT paused FROM lab_switch WHERE id=1").Scan(&report.Paused) != nil {
		w.WriteHeader(503)
		return
	}
	if path != "interventions/authority" {
		m := permitRoute.FindStringSubmatch(path)
		if m == nil {
			w.WriteHeader(400)
			return
		}
		kind, mode := m[1], m[2]
		rule, e := loadPolicy(tx, kind)
		p, err := currentPermit(tx, kind, now)
		if e != nil || err != nil {
			w.WriteHeader(503)
			return
		}
		if strconv.Itoa(rule.Revision) != m[3] || strconv.FormatInt(p.Epoch, 10) != m[4] {
			w.WriteHeader(409)
			return
		}
		if mode == "revoke" {
			err = revokeProfile(tx, kind, "revoked", actor, now)
		} else {
			if report.Paused {
				w.WriteHeader(423)
				return
			}
			if rule.Level != 4 || riskRank[rule.Risk] > riskRank[rule.MaxRisk] || p.Mode != "" {
				w.WriteHeader(409)
				return
			}
			barrier, e := startBarrier(tx, kind, now)
			if e != nil {
				w.WriteHeader(503)
				return
			}
			if barrier != "" {
				w.WriteHeader(429)
				return
			}
			p.Revision = int64(rule.Revision)
			err = recordPermit(tx, &p, mode, "granted", actor, now)
		}
		if err != nil {
			w.WriteHeader(503)
			return
		}
	}
	for _, kind := range profiles {
		p, e := currentPermit(tx, kind, now)
		if e != nil {
			w.WriteHeader(503)
			return
		}
		if tx.QueryRow(`SELECT count(*) FROM lab_interventions WHERE state='approved' AND decided>? AND
 (scenario IN (?,?) OR (?='channels' AND scenario IN ('normal','fault')))`, now-grantTTL, kind+"-normal", kind+"-fault", kind).Scan(&p.Approved) != nil {
			w.WriteHeader(503)
			return
		}
		report.Profiles = append(report.Profiles, p)
		report.Starts += int(p.Starts)
	}
	if tx.Commit() != nil {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(report)
}

// The same transaction reserves the run and spends its mode-specific permit.
func consumePermit(tx *sql.Tx, v autonomy, mode, reason string, now int64) (string, error) {
	p, err := currentPermit(tx, v.Profile, now)
	if err != nil {
		return "", err
	}
	if reason != "auto" {
		if p.Mode != "" {
			err = recordPermit(tx, &p, "", "invalid", "policy", now)
		}
		return reason, err
	}
	if p.Mode != mode || p.Revision != int64(v.Revision) || p.Until <= now {
		return "permission", nil
	}
	return reason, recordPermit(tx, &p, "", "spent", "worker", now)
}

func finishCatalog(db *sql.DB, key, kind, state string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	if _, err = tx.Exec("UPDATE lab_interventions SET state=?,finished=? WHERE id=? AND state='running'", state, now, key); err != nil {
		return err
	}
	if state != "healthy" {
		if err = revokeProfile(tx, kind, "failure", "policy", now); err != nil {
			return err
		}
	}
	return tx.Commit()
}
