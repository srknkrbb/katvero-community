// Package brief contains the provider-independent incident and delivery logic.
package brief

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type Event struct {
	Status, GroupKey string
	TruncatedAlerts  int
	Alerts           []struct {
		Status, Fingerprint, StartsAt, EndsAt string
		Labels                                map[string]string
	}
}
type Case struct {
	Timeline                                     []ChainPoint `json:"Timeline,omitempty"`
	Options                                      []string
	Confirmed                                    string
	ID, Site, Host, Status, Action, Route, State string
	Signals                                      []string
	History                                      []string
	Created                                      int64
	Verified                                     bool
}

type Decide func(context.Context, string, []string, []string) (string, error)
type Send func(context.Context, Case) error
type Engine struct {
	LabRetrieval bool
	DB           *sql.DB
	Providers    []string
	Decide       Decide
	Send         Send
	Timeout      time.Duration
}

var word = regexp.MustCompile("^[a-zA-Z0-9_.:-]{1,128}$")
var advice = map[string]string{
	"check_profile":      "Verify the active Windows network category and effective public firewall profile. Compare with approved policy.",
	"check_policy":       "Compare resultant domain policy and local firewall state before any change.",
	"check_port":         "Inspect affected storage port health and error deltas against switch counters.",
	"check_array":        "Correlate array health events with affected components and path redundancy.",
	"check_listener":     "Verify that the receiver is listening and ready. Compare with a healthy sender.",
	"check_bookmark":     "Check collector bookmarks and event channel filters against recent local events.",
	"check_service_logs": "Review agent startup errors and the last successful configuration load.",
	"check_path":         "Check receiver readiness and the network path. Confirm a policy denial before changing access.",
	"check_agent":        "Check service status and installation before considering a restart.",
	"check_channel":      "Compare local event times with the shipping bookmarks and receiver labels.",
	"check_delivery":     "Compare host reachability, collector health and the last received events.",
	"inspect":            "Review the original rule and current evidence.",
	"recovered":          "Confirm fresh events before closing the incident.",
}

func Actions() map[string]string { return advice }
func Open(path string) (*sql.DB, error) {
	d, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	d.SetMaxOpenConns(1)
	_, err = d.Exec(`PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS incidents(
 org INTEGER NOT NULL, id TEXT NOT NULL, created INTEGER NOT NULL, status TEXT NOT NULL, scope TEXT NOT NULL,
 signals TEXT NOT NULL, action TEXT NOT NULL, route TEXT NOT NULL, state TEXT NOT NULL,
 verified INTEGER NOT NULL DEFAULT 0, related TEXT NOT NULL, PRIMARY KEY(org,id));
 CREATE INDEX IF NOT EXISTS by_scope ON incidents(org,scope,created DESC);
 CREATE TABLE IF NOT EXISTS decisions(org INTEGER,id TEXT,stamp INTEGER,actor TEXT,action TEXT);`)
	if err != nil {
		d.Close()
		return nil, err
	}
	return d, nil
}

// Only this vocabulary and verified action codes are allowed across the model boundary.
func Parse(e Event) (Case, error) {
	var c Case
	if len(e.Alerts) == 0 || len(e.Alerts) > 100 || e.TruncatedAlerts != 0 {
		return c, errors.New("invalid group size")
	}
	var ids []string
	seen := map[string]bool{}
	c.Status = "resolved"
	c.Created = time.Now().Unix()
	for _, a := range e.Alerts {
		h, s := strings.ToLower(a.Labels["host"]), strings.ToLower(a.Labels["site"])
		if !word.MatchString(h) || !word.MatchString(s) || !word.MatchString(a.Fingerprint) || a.StartsAt == "" ||
			(a.Status != "firing" && a.Status != "resolved") || (c.Host != "" && (c.Host != h || c.Site != s)) {
			return Case{}, errors.New("invalid scope")
		}
		if _, bad := time.Parse(time.RFC3339Nano, a.StartsAt); bad != nil || seen[a.Fingerprint] {
			return Case{}, errors.New("invalid alert identity")
		}
		seen[a.Fingerprint] = true
		c.Host, c.Site = h, s
		ids = append(ids, a.Fingerprint+"|"+a.StartsAt+"|"+a.Status)
		if a.Status != "firing" {
			continue
		}
		c.Status = "firing"
		sig := a.Labels["incident_signal"]
		if sig == "" {
			uid := a.Labels["__alert_rule_uid__"]
			switch {
			case uid == "win_onboarding_loki":
				sig = "path"
			case strings.HasPrefix(uid, "win_delivery_"):
				sig = "delivery"
			case strings.HasPrefix(uid, "win_ch_"):
				sig = strings.ToLower(a.Labels["channel"])
			}
		}
		switch sig {
		case "firewall_disabled", "storage_health", "path", "agent", "delivery", "application", "security", "system":
		default:
			sig = "other"
		}
		c.Signals = append(c.Signals, sig)
	}
	if c.Status == "resolved" {
		c.Signals = []string{"recovered"}
	}
	sort.Strings(ids)
	sort.Strings(c.Signals)
	c.ID = fmt.Sprintf("%x", sha256.Sum256([]byte(c.Site+"/"+c.Host+"/"+strings.Join(ids, ","))))[:32]
	return c, nil
}
func safe(signals []string, code string) bool {
	if len(signals) == 0 {
		return false
	}
	present := map[string]bool{}
	for _, s := range signals {
		present[s] = true
	}
	switch {
	case present["recovered"]:
		return code == "recovered"
	case present["other"]:
		return code == "inspect"
	case present["firewall_disabled"]:
		return len(present) == 1 && (code == "check_profile" || code == "check_policy")
	case present["storage_health"]:
		return len(present) == 1 && (code == "check_port" || code == "check_array")
	case present["path"]:
		return code == "check_path" || code == "check_listener"
	case present["agent"]:
		return code == "check_agent" || code == "check_service_logs"
	case present["delivery"]:
		return code == "check_delivery"
	default:
		return code == "check_channel" || code == "check_bookmark"
	}
}
func options(signals []string) []string {
	codes := []string{}
	for key := range advice {
		if safe(signals, key) {
			codes = append(codes, key)
		}
	}
	sort.Strings(codes)
	return codes
}
func scope(c Case) string      { return c.Site + "/" + c.Host }
func encode(a []string) string { b, _ := json.Marshal(a); return string(b) }
func (e Engine) remember(org int64, c Case) ([]string, error) {
	rows, err := e.DB.Query("SELECT d.action,i.signals FROM incidents i JOIN decisions d ON i.id=d.id AND i.org=d.org WHERE i.org=? AND i.scope=? AND i.verified=1 AND i.status='firing' ORDER BY d.stamp DESC LIMIT 100", org, scope(c))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	codes := []string{}
	for rows.Next() {
		var code, s string
		if err = rows.Scan(&code, &s); err != nil {
			return nil, err
		}
		if _, ok := advice[code]; ok && s == encode(c.Signals) {
			codes = append(codes, code)
			if len(codes) == 3 {
				break
			}
		}
	}
	return codes, rows.Err()
}
func (e Engine) Process(ctx context.Context, org int64, ev Event) (Case, error) {
	return e.process(ctx, org, ev, "")
}
func (e Engine) process(ctx context.Context, org int64, ev Event, episode string) (Case, error) {
	c, err := Parse(ev)
	if episode != "" {
		c.ID = episode
	}
	if err != nil || org < 1 {
		return Case{}, errors.New("invalid event")
	}
	c.Route = "standard"
	c.Action = "inspect"
	c.State = "reserved"
	if c.Status == "resolved" {
		c.Action = "recovered"
	}
	// Persist delivery ownership before inference. Suppress concurrent retries.
	res, err := e.DB.Exec(`INSERT INTO incidents(org,id,created,status,scope,signals,action,route,state,related)
 VALUES(?,?,?,?,?,?,?,?,?, '[]') ON CONFLICT(org,id) DO UPDATE SET state='reserved',created=excluded.created,signals=excluded.signals
 WHERE (incidents.state='preview' AND (? OR (? AND incidents.verified=0 AND incidents.signals<>excluded.signals))) OR incidents.state='failed' OR (incidents.state='reserved' AND incidents.created<excluded.created-90)`,
		org, c.ID, c.Created, c.Status, scope(c), encode(c.Signals), c.Action, c.Route, c.State, e.Send != nil, episode != "")
	if err != nil {
		// Memory failure must not block the normal alert. No retry guarantee without a store.
		if e.Send != nil {
			mailCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 8*time.Second)
			defer cancel()
			c.State = "untracked"
			return c, e.Send(mailCtx, c)
		}
		return c, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return c, err
	}
	if n == 0 {
		err = e.DB.QueryRow("SELECT state,route,action FROM incidents WHERE org=? AND id=?", org, c.ID).Scan(&c.State, &c.Route, &c.Action)
		if c.State == "reserved" {
			return c, errors.New("busy")
		}
		return c, err
	}
	modelChoice := ""
	past, herr := e.remember(org, c)
	c.History = past
	if c.Status == "firing" && herr == nil && !safe(c.Signals, "inspect") {
		deadline, cancel := context.WithTimeout(ctx, e.Timeout)
		for _, p := range e.Providers {
			if deadline.Err() != nil {
				break
			}
			evidence, preferred := past, ""
			if e.LabRetrieval && p == "local" {
				var readErr error
				evidence, preferred, readErr = e.localEvidence(org, c)
				if readErr != nil {
					continue
				}
			}
			call, stop := context.WithTimeout(deadline, 10*time.Second)
			code, problem := e.Decide(call, p, c.Signals, evidence)
			valid := problem == nil && call.Err() == nil && safe(c.Signals, code)
			stop()
			if valid {
				c.Route = p
				if p == "local" {
					modelChoice = code
				}
				c.History = evidence
				if preferred != "" {
					code = preferred
				}
				c.Action = code
				break
			}
		}
		cancel()
	}
	// Mail has its own time budget. Inference errors cannot cancel the standard path.
	c.State = "preview"
	if e.Send != nil {
		mailCtx, stop := context.WithTimeout(context.WithoutCancel(ctx), 8*time.Second)
		err = e.Send(mailCtx, c)
		stop()
		c.State = "accepted"
		if err != nil {
			c.State = "failed"
		}
	}
	_, writeErr := e.DB.Exec("UPDATE incidents SET state=?,route=?,action=?,related=? WHERE org=? AND id=?", c.State, c.Route, c.Action, encode(c.History), org, c.ID)
	if e.LabRetrieval && writeErr == nil {
		writeErr = e.observe(org, c, ev, modelChoice)
	}
	return c, errors.Join(err, writeErr)
}
func (e Engine) Verify(org int64, id, actor, code string) error {
	tx, err := e.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var s string
	err = tx.QueryRow("SELECT signals FROM incidents WHERE org=? AND id=? AND status='firing' AND verified=0 AND state IN ('accepted','preview')", org, id).Scan(&s)
	if err != nil {
		return err
	}
	var signals []string
	if json.Unmarshal([]byte(s), &signals) != nil || (!safe(signals, code) && !(e.LabRetrieval && code == "none")) {
		return errors.New("incompatible resolution")
	}
	if _, err = tx.Exec("UPDATE incidents SET verified=1 WHERE org=? AND id=?", org, id); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO decisions VALUES(?,?,?,?,?)", org, id, time.Now().Unix(), actor, code); err != nil {
		return err
	}
	return tx.Commit()
}
func (e Engine) List(org int64) ([]Case, error) {
	var episodes int
	if err := e.DB.QueryRow("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='episode_members'").Scan(&episodes); err != nil {
		return nil, err
	}
	stamp := "created*1000000000"
	if episodes == 1 {
		stamp = "coalesce((SELECT min(m.start) FROM episode_members m WHERE m.org=incidents.org AND m.id=incidents.id),created*1000000000)"
	}
	rows, err := e.DB.Query("SELECT id,("+stamp+")/1000000000,status,scope,signals,action,route,state,verified,related,COALESCE((SELECT action FROM decisions d WHERE d.org=incidents.org AND d.id=incidents.id LIMIT 1),'') FROM incidents WHERE org=? ORDER BY "+stamp+" DESC,rowid DESC LIMIT 100", org)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Case{}
	for rows.Next() {
		var c Case
		var s, raw, related string
		if err = rows.Scan(&c.ID, &c.Created, &c.Status, &s, &raw, &c.Action, &c.Route, &c.State, &c.Verified, &related, &c.Confirmed); err != nil {
			return nil, err
		}
		c.Site, c.Host, _ = strings.Cut(s, "/")
		if json.Unmarshal([]byte(raw), &c.Signals) != nil || json.Unmarshal([]byte(related), &c.History) != nil {
			return nil, errors.New("invalid history")
		}
		c.Options = options(c.Signals)
		list = append(list, c)
	}
	return list, rows.Err()
}
