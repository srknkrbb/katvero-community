package brief

import (
	"errors"
	"time"
)

// The browser receives categories and durations only. Member identities stay
// in the lab database so that split and out-of-order recoveries can be matched.
type Observation struct {
	CaseID        string `json:"caseId,omitempty"`
	Stage         string `json:"stage,omitempty"`
	Reason        string `json:"reason,omitempty"`
	Trust         *Trust `json:"trust,omitempty"`
	signature     string
	start, finish int64
	At            int64  `json:"at"`
	Seconds       *int64 `json:"seconds"`
	First         string `json:"first"`
	Model         string `json:"model"`
	Vote          string `json:"vote"`
	Learned       bool   `json:"learned"`
	Retro         bool   `json:"retro"`
}
type Performance struct {
	Rows      []Observation `json:"rows"`
	Truncated bool          `json:"truncated"`
}

func (e Engine) performanceSchema() error {
	if !e.LabRetrieval {
		return errors.New("lab only")
	}
	_, err := e.DB.Exec(`
 CREATE TABLE IF NOT EXISTS initial_advice(
 org INTEGER,id TEXT,first_choice TEXT,model TEXT,learned INTEGER, PRIMARY KEY(org,id));
 CREATE TABLE IF NOT EXISTS active_members(
 org INTEGER,id TEXT,fingerprint TEXT,start INTEGER,PRIMARY KEY(org,id,fingerprint));
 CREATE TABLE IF NOT EXISTS recoveries(
 org INTEGER,scope TEXT,fingerprint TEXT,start INTEGER,finish INTEGER,
 PRIMARY KEY(org,scope,fingerprint,start));`)
	return err
}

func (e Engine) observe(org int64, c Case, ev Event, model string) error {
	if err := e.performanceSchema(); err != nil {
		return err
	}
	tx, err := e.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if c.Status == "firing" {
		first := ""
		if c.Route == "local" {
			first = c.Action
		}
		_, err = tx.Exec("INSERT OR IGNORE INTO initial_advice VALUES(?,?,?,?,?)", org, c.ID, first, model, len(c.History) > 0)
		if err != nil {
			return err
		}
	}
	for _, a := range ev.Alerts {
		start, _ := time.Parse(time.RFC3339Nano, a.StartsAt)
		if a.Status == "firing" {
			_, err = tx.Exec("INSERT OR IGNORE INTO active_members VALUES(?,?,?,?)", org, c.ID, a.Fingerprint, start.UnixNano())
		} else {
			end, bad := time.Parse(time.RFC3339Nano, a.EndsAt)
			if bad != nil || end.Before(start) || end.After(time.Now()) {
				continue
			}
			_, err = tx.Exec("INSERT OR IGNORE INTO recoveries VALUES(?,?,?,?,?)", org, scope(c), a.Fingerprint, start.UnixNano(), end.UnixNano())
		}
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (e Engine) Performance(org int64) (Performance, error) {
	result := Performance{Rows: []Observation{}}
	if err := e.performanceSchema(); err != nil {
		return result, err
	}
	rows, err := e.DB.Query(`SELECT i.created,i.id,i.scope,i.signals,COALESCE(MIN(m.start),0),COALESCE(MAX(r.finish),0),
 CASE WHEN COUNT(m.fingerprint)>0 AND COUNT(m.fingerprint)=COUNT(r.finish)
 THEN (MAX(r.finish)-MIN(m.start))/1000000000 END,
 COALESCE(a.first_choice,''),COALESCE(a.model,''),COALESCE(d.action,''),COALESCE(a.learned,0)
 FROM incidents i LEFT JOIN initial_advice a ON i.org=a.org AND i.id=a.id
 LEFT JOIN decisions d ON d.org=i.org AND d.id=i.id
 LEFT JOIN active_members m ON m.org=i.org AND m.id=i.id
 LEFT JOIN recoveries r ON r.org=i.org AND r.scope=i.scope AND r.fingerprint=m.fingerprint AND r.start=m.start
 WHERE i.org=? AND i.status='firing' AND i.state IN ('preview','accepted')
 GROUP BY i.org,i.id ORDER BY i.created DESC,i.rowid DESC LIMIT 801`, org)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(result.Rows) == 800 {
			result.Truncated = true
			break
		}
		var item Observation
		var siteHost, signals string
		if err := rows.Scan(&item.At, &item.CaseID, &siteHost, &signals, &item.start, &item.finish, &item.Seconds, &item.First, &item.Model, &item.Vote, &item.Learned); err != nil {
			return result, err
		}
		item.signature = siteHost + "/" + signals
		if item.Seconds == nil {
			item.finish = 0
		}
		result.Rows = append(result.Rows, item)
	}
	result.Assess()
	return result, rows.Err()
}
