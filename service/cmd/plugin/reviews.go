package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"signalbrief/simulation"
	"strings"
	"time"
)

type Vote struct {
	Plan, Choice, Reason, Actor, Role string
	At                                int64
}
type Review struct {
	ID, Owner        string
	Created, Expires int64
	Revision         int
	Impact           simulation.Impact
	Votes            []Vote
}
type decisionRequest struct {
	ID, Plan, Choice, Reason string
	Revision                 int
}

func allowed(role, risk string) bool {
	return role == "Admin" || (role == "Editor" && risk == "low")
}

// Recompute gates in topological order. Decisions cannot authorize any execution.
func (s *Review) evaluate(login, role string, now int64) {
	state := map[string]string{}
	for i := range s.Impact.Plans {
		p := &s.Impact.Plans[i]
		p.CanVote = false
		p.Granted = 0
		p.Status = "aligned"
		if p.Total == 0 {
			state[p.ID] = p.Status
			continue
		}
		p.Status = "pending"
		for _, dep := range p.Depends {
			if state[dep] == "rejected" || state[dep] == "blocked" {
				p.Status = "blocked"
				break
			}
			if state[dep] != "approved" {
				p.Status = "waiting"
			}
		}
		voted := false
		for _, v := range s.Votes {
			if v.Plan != p.ID {
				continue
			}
			if v.Actor == login {
				voted = true
			}
			if v.Choice == "reject" {
				p.Status = "rejected"
			} else {
				p.Granted++
			}
		}
		if p.Granted >= p.Required {
			p.Status = "approved"
		}
		if now >= s.Expires && (p.Status == "pending" || p.Status == "waiting") {
			p.Status = "expired"
		}
		p.CanVote = p.Status == "pending" && allowed(role, p.Risk) && login != s.Owner && !voted
		state[p.ID] = p.Status
	}
}
func strict(r *http.Request, v any) bool {
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	return d.Decode(v) == nil && d.Decode(new(any)) == io.EOF
}
func (p *Plugin) reviews(w http.ResponseWriter, r *http.Request, path string, org int64, login, role string) {
	login = strings.ToLower(strings.TrimSpace(login))
	if login == "" || len(login) > 190 || (role != "Admin" && role != "Editor" && role != "Viewer") {
		w.WriteHeader(403)
		return
	}
	if r.Method == "POST" {
		if role == "Viewer" {
			w.WriteHeader(403)
			return
		}
		if media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); media != "application/json" {
			w.WriteHeader(415)
			return
		}
	}
	db := p.engine.DB
	now := time.Now().Unix()
	ctx := r.Context()
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS katman_reviews(
 org INTEGER NOT NULL,id TEXT NOT NULL,rev INTEGER NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(org,id))`); err != nil {
		w.WriteHeader(503)
		return
	}
	enc := json.NewEncoder(w)
	switch r.Method + " " + path {
	case "GET reviews":
		rows, err := db.QueryContext(ctx, "SELECT body FROM katman_reviews WHERE org=? ORDER BY rowid DESC LIMIT 50", org)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer rows.Close()
		list := []Review{}
		for rows.Next() {
			var b string
			var s Review
			if rows.Scan(&b) != nil || json.Unmarshal([]byte(b), &s) != nil {
				w.WriteHeader(503)
				return
			}
			s.evaluate(login, role, now)
			list = append(list, s)
		}
		if rows.Err() != nil {
			w.WriteHeader(503)
			return
		}
		enc.Encode(map[string]any{"msp": p.canMSP(login, role), "organization": p.organization(role), "role": role, "reviews": list, "labPerformance": role == "Admin" && testLabDir != "" && org == p.orgID && p.queue != nil})
	case "POST reviews":
		var in simulation.Input
		if !strict(r, &in) {
			w.WriteHeader(400)
			return
		}
		impact, err := simulation.Analyze(in)
		if err != nil {
			w.WriteHeader(422)
			return
		}
		raw := make([]byte, 16)
		rand.Read(raw)
		s := Review{ID: hex.EncodeToString(raw), Owner: login, Created: now, Expires: now + 86400, Impact: impact, Votes: []Vote{}}
		b, err := json.Marshal(s)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if _, err = db.ExecContext(ctx, "INSERT INTO katman_reviews VALUES(?,?,0,?)", org, s.ID, string(b)); err != nil {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(201)
		enc.Encode(map[string]string{"id": s.ID})
	case "POST reviews/vote":
		var d decisionRequest
		if !strict(r, &d) || !((d.Choice == "approve" && d.Reason == "scope_checked") || (d.Choice == "reject" && d.Reason == "evidence_missing")) {
			w.WriteHeader(400)
			return
		}
		var s Review
		var body string
		if db.QueryRowContext(ctx, "SELECT body FROM katman_reviews WHERE org=? AND id=?", org, d.ID).Scan(&body) != nil {
			w.WriteHeader(404)
			return
		}
		if json.Unmarshal([]byte(body), &s) != nil {
			w.WriteHeader(503)
			return
		}
		if s.Revision != d.Revision {
			w.WriteHeader(409)
			return
		}
		s.evaluate(login, role, now)
		eligible := false
		for _, plan := range s.Impact.Plans {
			if plan.ID == d.Plan && plan.CanVote {
				eligible = true
			}
		}
		if !eligible {
			w.WriteHeader(403)
			return
		}
		s.Votes = append(s.Votes, Vote{d.Plan, d.Choice, d.Reason, login, role, now})
		s.Revision++
		b, err := json.Marshal(s)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		result, err := db.ExecContext(ctx, "UPDATE katman_reviews SET rev=?,body=? WHERE org=? AND id=? AND rev=?", s.Revision, string(b), org, s.ID, d.Revision)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if n, e := result.RowsAffected(); e != nil || n != 1 {
			w.WriteHeader(409)
			return
		}
		enc.Encode(map[string]bool{"recorded": true, "applied": false})
	default:
		w.WriteHeader(405)
	}
}
