package brief

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"sync"
	"time"
)

// A single plugin process owns each local preview store. Serialize writes per
// customer, including across separate HTTP requests opening the same SQLite file.
var chainLocks [64]sync.Mutex

const episodeSpan = 10 * time.Minute

// Correlate accepts only scoped, normalized events. Each onset is immutable.
// Persist only the minimum fields needed to reconstruct a diagnostic group.
func (e Engine) Correlate(ctx context.Context, org int64, ev Event) ([]Case, error) {
	if !e.LabRetrieval || e.Send != nil || org <= 0 {
		return nil, errScope
	}
	if _, err := Parse(ev); err != nil {
		return nil, err
	}
	mu := &chainLocks[org%64]
	mu.Lock()
	defer mu.Unlock()
	if err := e.performanceSchema(); err != nil {
		return nil, err
	}
	_, err := e.DB.Exec(`CREATE TABLE IF NOT EXISTS episode_members(
 org INTEGER,scope TEXT,fp TEXT,start INTEGER,family TEXT,severity TEXT,id TEXT,signal TEXT,
 PRIMARY KEY(org,scope,fp,start));
 CREATE INDEX IF NOT EXISTS episodes ON episode_members(org,scope,family,severity,start);
 CREATE INDEX IF NOT EXISTS episode_ids ON episode_members(org,id)`)
	if err != nil {
		return nil, err
	}
	tx, err := e.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	ids := []string{}
	seen := map[string]bool{}
	// Resolve onset order independently of sender traversal order.
	ev.Alerts = append(ev.Alerts[:0:0], ev.Alerts...)
	sort.SliceStable(ev.Alerts, func(i, j int) bool {
		a, _ := time.Parse(time.RFC3339Nano, ev.Alerts[i].StartsAt)
		b, _ := time.Parse(time.RFC3339Nano, ev.Alerts[j].StartsAt)
		if a.Equal(b) {
			return ev.Alerts[i].Fingerprint < ev.Alerts[j].Fingerprint
		}
		return a.Before(b)
	})
	for _, a := range ev.Alerts {
		one := Event{}
		one.Alerts = append(one.Alerts, a)
		c, err := Parse(one)
		if err != nil {
			return nil, err
		}
		at, _ := time.Parse(time.RFC3339Nano, a.StartsAt)
		if at.Year() < 2000 || at.After(time.Now().Add(time.Minute)) {
			return nil, errScope
		}
		start := at.UnixNano()
		var id string
		err = tx.QueryRow("SELECT id FROM episode_members WHERE org=? AND scope=? AND fp=? AND start=?", org, scope(c), a.Fingerprint, start).Scan(&id)
		if err != nil && err != sql.ErrNoRows {
			return nil, err
		}
		if c.Status == "resolved" {
			end, bad := time.Parse(time.RFC3339Nano, a.EndsAt)
			if bad != nil || end.Before(at) || end.After(time.Now().Add(time.Minute)) {
				return nil, errScope
			}
			if _, err = tx.Exec("INSERT INTO recoveries VALUES(?,?,?,?,?) ON CONFLICT(org,scope,fingerprint,start) DO UPDATE SET finish=max(finish,excluded.finish)", org, scope(c), a.Fingerprint, start, end.UnixNano()); err != nil {
				return nil, err
			}
			if id == "" {
				// A recovery can arrive first. Persist the terminal case atomically
				// using the identity of its original firing event.
				one.Alerts[0].Status = "firing"
				opening, bad := Parse(one)
				if bad != nil {
					return nil, bad
				}
				id = opening.ID
				_, err = tx.Exec("INSERT INTO episode_members VALUES(?,?,?,?,?,?,?,?)", org, scope(c), a.Fingerprint, start, "closed", a.Labels["severity"], id, opening.Signals[0])
				if err != nil {
					return nil, err
				}
				_, err = tx.Exec(`INSERT INTO incidents(org,id,created,status,scope,signals,action,route,state,related)
                 VALUES(?,?,?,'resolved',?,?,'recovered','standard','preview','[]')
                 ON CONFLICT(org,id) DO UPDATE SET status='resolved',action='recovered'`, org, id, at.Unix(), scope(c), encode(opening.Signals))
				if err != nil {
					return nil, err
				}
			}
		} else if id == "" {
			signal := c.Signals[0]
			family := signal
			switch signal {
			case "delivery", "security", "system", "application", "agent", "path":
				family = "delivery"
			case "other":
				family = "other:" + a.Labels["__alert_rule_uid__"]
			}
			sev := a.Labels["severity"]
			err = tx.QueryRow(`SELECT m.id FROM episode_members m
    LEFT JOIN recoveries r ON m.org=r.org AND m.scope=r.scope AND m.fp=r.fingerprint AND m.start=r.start
    LEFT JOIN incidents i ON i.org=m.org AND i.id=m.id
    WHERE m.org=? AND m.scope=? AND m.family=? AND m.severity=? AND coalesce(i.verified,0)=0 AND coalesce(i.status,'firing')='firing'
    GROUP BY m.id HAVING min(m.start)>=? AND max(m.start)<=? AND count(*)<100
    AND count(r.finish)<count(*) AND sum(m.fp=?)=0
    ORDER BY max(m.start) DESC,m.id LIMIT 1`, org, scope(c), family, sev, start-int64(episodeSpan), start+int64(episodeSpan), a.Fingerprint).Scan(&id)
			if err == sql.ErrNoRows {
				id = c.ID
			} else if err != nil {
				return nil, err
			}
			if _, err = tx.Exec("INSERT INTO episode_members VALUES(?,?,?,?,?,?,?,?)", org, scope(c), a.Fingerprint, start, family, sev, id, signal); err != nil {
				return nil, err
			}
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	out := []Case{}
	for _, id := range ids {
		rows, err := e.DB.QueryContext(ctx, `SELECT m.fp,m.start,m.signal,r.finish IS NULL FROM episode_members m
    LEFT JOIN recoveries r ON m.org=r.org AND m.scope=r.scope AND m.fp=r.fingerprint AND m.start=r.start
    WHERE m.org=? AND m.id=? ORDER BY m.start,m.fp`, org, id)
		if err != nil {
			return nil, err
		}
		group := Event{}
		for rows.Next() {
			var fp, sig string
			var start int64
			var active bool
			if err = rows.Scan(&fp, &start, &sig, &active); err != nil {
				rows.Close()
				return nil, err
			}
			if !active {
				continue
			}
			a := ev.Alerts[0]
			a.Fingerprint = fp
			a.Status = "firing"
			a.StartsAt = time.Unix(0, start).UTC().Format(time.RFC3339Nano)
			a.Labels = map[string]string{"site": a.Labels["site"], "host": a.Labels["host"], "incident_signal": sig}
			group.Alerts = append(group.Alerts, a)
		}
		rows.Close()
		if err = rows.Err(); err != nil {
			return nil, err
		}
		if len(group.Alerts) == 0 {
			_, err = e.DB.Exec("UPDATE incidents SET status='resolved',action='recovered' WHERE org=? AND id=?", org, id)
			if err != nil {
				return nil, err
			}
			out = append(out, Case{ID: id, Status: "resolved", Action: "recovered", State: "preview"})
			continue
		}
		c, err := e.process(ctx, org, group, id)
		if err != nil {
			return nil, err
		}
		if c.ID != id {
			return nil, errors.New("episode mismatch")
		}
		out = append(out, c)
	}
	return out, nil
}

// Timeline exposes no fingerprints, raw labels or payloads to the browser.
type ChainPoint struct {
	Signal    string
	Start     int64
	Recovered bool
	Finish    int64
}

func (e Engine) Timeline(ctx context.Context, org int64, list []Case) error {
	var exists int
	if err := e.DB.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='episode_members'").Scan(&exists); err != nil || exists == 0 {
		return err
	}
	for i := range list {
		rows, err := e.DB.QueryContext(ctx, `SELECT m.signal,m.start,coalesce(r.finish,0) FROM episode_members m
    LEFT JOIN recoveries r ON m.org=r.org AND m.scope=r.scope AND m.fp=r.fingerprint AND m.start=r.start
    WHERE m.org=? AND m.id=? ORDER BY m.start,m.fp LIMIT 100`, org, list[i].ID)
		if err != nil {
			return err
		}
		for rows.Next() {
			var point ChainPoint
			if err = rows.Scan(&point.Signal, &point.Start, &point.Finish); err != nil {
				rows.Close()
				return err
			}
			point.Recovered = point.Finish > 0
			point.Finish /= int64(time.Second)
			point.Start /= int64(time.Second)
			list[i].Timeline = append(list[i].Timeline, point)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
	}
	return nil
}
