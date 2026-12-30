package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

type periodStats struct{ Met, Missed, Awaiting, Hits, Reviews int }
type capacityForecast struct {
	Used, Daily float64
	Samples     int
	Days        *int
}
type factor struct {
	Code   string
	Points int
}
type insight struct {
	Package, Brand string
	Until          int64
	Risk           *int
	Factors        []factor
	Checks         []string
}

func (v *periodStats) response(created, decision, now, sla int64) {
	switch {
	case decision > 0 && decision-created <= sla:
		v.Met++
	case decision > 0 || now-created > sla:
		v.Missed++
	default:
		v.Awaiting++
	}
}

func (c mspCustomer) permits(login, kind string, now int64) bool {
	return login != "" && c.Package == "Plus" && now < c.Until && slices.Contains(c.Planners, login) && slices.Contains(c.Checks, kind) && slices.Contains(profiles, kind)
}

func (r *mspRow) assess(c mspCustomer, login string, now int64) {
	r.Insight = insight{}
	a := &r.Insight
	a.Package, a.Brand, a.Until = c.Package, c.Brand, c.Until
	s, h := r.Stats, r.Health
	if s == nil || h == nil {
		return
	}
	for _, kind := range c.Checks {
		if c.permits(login, kind, now) && !s.Paused && h.Ansible && s.Allowed[kind] {
			a.Checks = append(a.Checks, kind)
		}
	}
	score := 0
	add := func(code string, n int) {
		if n > 0 {
			score += n
			a.Factors = append(a.Factors, factor{code, n})
		}
	}
	n := 0
	for _, v := range s.Critical {
		n += v
	}
	add("critical", min(n*20, 40))
	if s.OldestUnanswered > 0 {
		left := r.SLA + s.OldestUnanswered - now
		if left < 0 {
			add("late", 25)
		} else if left*4 <= r.SLA {
			add("due", 15)
		}
	}
	if s.Missed > 0 {
		add("history", 10)
	}
	if s.Paused {
		add("pause", 10)
	}
	if s.Pending+s.Approved+s.Expired > 0 {
		add("plans", 5)
	}
	if !h.Model || !h.Memory || !h.Ansible {
		add("service", 15)
	}
	if h.Alerts > 0 || h.RPOExceeded || h.RTOExceeded {
		add("backup", 15)
	} else if h.Age < 0 || h.LastDrill == 0 {
		add("proof", 5)
	}
	if f := h.Capacity; f != nil && f.Days != nil && *f.Days <= 30 {
		add("capacity", 15)
		if r.Status == "healthy" {
			r.Status = "attention"
		}
	}
	score = min(score, 100)
	a.Risk = &score
}

// Validate the full selection before issuing any local plan check.
func (p *Plugin) batch(w http.ResponseWriter, r *http.Request, path, login, role string) {
	parts := strings.Split(path, "/")
	if !p.canMSP(login, role) || role != "Editor" || r.Method != "POST" || r.URL.RawQuery != "" || len(parts) != 4 || parts[1] != "check" || len(parts[3]) > 100 {
		w.WriteHeader(403)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 3))
	if err != nil || string(body) != "{}" {
		w.WriteHeader(400)
		return
	}
	kind := parts[2]
	ids := strings.Split(parts[3], "-")
	if len(ids) > 5 {
		w.WriteHeader(400)
		return
	}
	selected := map[int64]mspCustomer{}
	now := time.Now().Unix()
	for _, id := range ids {
		for _, c := range p.msp.Customers {
			if strconv.FormatInt(c.Org, 10) == id && c.permits(login, kind, now) {
				selected[c.Org] = c
			}
		}
	}
	if len(selected) != len(ids) {
		w.WriteHeader(403)
		return
	}
	p.checkPlans(w, r, kind, selected)
}
func (p *Plugin) checkPlans(w http.ResponseWriter, r *http.Request, kind string, selected map[int64]mspCustomer) {
	if !p.batchLock.TryLock() {
		w.WriteHeader(409)
		return
	}
	defer p.batchLock.Unlock()
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	results := map[int64]string{}
	for id, c := range selected {
		results[id] = "blocked"
		s, e := mspRead(ctx, filepath.Dir(p.snapshotDir), c, time.Now().Unix())
		if e != nil || s.Paused || !s.Allowed[kind] || time.Now().Unix() >= c.Until {
			continue
		}
		tenant := Plugin{orgID: id}
		var out string
		results[id] = "failed"
		if tenant.exchangeContext(ctx, kind+"/plan", &out) && out == "checked" {
			results[id] = "checked"
		}
	}
	json.NewEncoder(w).Encode(results)
}
