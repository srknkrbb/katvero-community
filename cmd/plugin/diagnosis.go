package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Only bounded categories and numeric summaries cross the local inference boundary.
type observations struct {
	Profile                            string
	CPU, Memory, Disk, FirstDisk       float64
	Samples, Events, Similar, Verified int
	Warning, ChannelRecovered          bool
	MetricsOK, LogsOK                  bool
	Signal, Prerequisite               int
	Confirmed, Stable                  bool
}
type alarmKey struct {
	Org, Created int64
	Login, Alert string
}
type reviewEvidence struct {
	Variants [2]alternative
	Evidence observations
	State    string
	Latest   int64
}
type analysisCache struct {
	sync.Mutex
	entries map[alarmKey]savedReview
}
type savedReview struct {
	Review reviewEvidence
	Until  int64
}

func (a *analysisCache) update(k alarmKey, v savedReview, now int64) {
	a.Lock()
	defer a.Unlock()
	if a.entries == nil {
		a.entries = make(map[alarmKey]savedReview)
	}
	for key, item := range a.entries {
		if item.Until <= now || key == k {
			delete(a.entries, key)
		}
	}
	if v.Until > now && len(a.entries) < 128 {
		a.entries[k] = v
	}
}
func (a *analysisCache) consume(k alarmKey, e reviewEvidence, now int64) bool {
	a.Lock()
	defer a.Unlock()
	v := a.entries[k]
	delete(a.entries, k)
	return v.Until > now && v.Review == e
}

type signalRule struct {
	metric, prerequisite, event, cause, step string
	fault, expected, ready                   int
}

// Each plan has a distinct fault signal, supporting event and prerequisite.
var signalRules = map[string]signalRule{
	"channels": {"security_configured", "other_channels", "security_excluded", "channel_gap", "scope", 0, 1, 2},
	"alloy":    {"alloy_running", "alloy_installed", "service_stopped", "stopped", "service", 0, 1, 1},
	"monitor":  {"route_primary", "primary_ready", "route_stale", "routing", "route", 0, 1, 1},
	"drift":    {"interval_seconds", "approved_seconds", "interval_changed", "interval", "baseline", 300, 60, 60},
}

func (c mspCustomer) mayRehearse(login, kind string, now int64) bool {
	c.Checks = slices.Concat(c.Checks, c.Rehearsals)
	return c.permits(login, kind, now)
}

func (e reviewEvidence) actionable(stamp int64) bool {
	finding := e.conclusion(stamp)
	if e.Evidence.Profile == "disk" {
		return finding == "pressure"
	}
	rule, ok := signalRules[e.Evidence.Profile]
	return ok && finding == rule.cause
}

func (e *observations) readSignal(d labDevice, rule signalRule, created int64) int64 {
	e.Signal, e.Prerequisite = -1, -1
	if !e.MetricsOK {
		return 0
	}
	ready := map[int64]float64{}
	for _, p := range d.Metrics[rule.prerequisite] {
		ready[p.At] = p.Value
	}
	var last int64
	consecutive := 0
	for _, p := range d.Metrics[rule.metric] {
		if p.At < created-900 || p.At > created+300 {
			continue
		}
		if p.At <= last {
			return 0
		}
		required, ok := ready[p.At]
		if !ok || p.Value != float64(int(p.Value)) || required != float64(int(required)) {
			return 0
		}
		e.Signal, e.Prerequisite = int(p.Value), int(required)
		if e.Signal == rule.fault && e.Prerequisite == rule.ready {
			if p.At-last > 360 {
				consecutive = 0
			}
			consecutive++
		} else {
			consecutive = 0
		}
		e.Samples++
		last = p.At
	}
	e.Stable = consecutive >= 3
	return last
}

func evidenceFor(d labDevice, active deviceCase, metrics, logs bool) reviewEvidence {
	o := observations{Profile: labSignals[active.Alert].kind, CPU: -1, Memory: -1, Disk: -1, FirstDisk: -1, MetricsOK: metrics, LogsOK: logs}
	rule, special := signalRules[o.Profile]
	var latest int64
	// Seeded lab snapshots do not advance. Use event time, never a later unrelated sample.
	for _, key := range []string{"cpu", "memory", "disk"} {
		for _, pt := range d.Metrics[key] {
			if !metrics || pt.At < active.Created-3600 || pt.At > active.Created+300 || pt.Value < 0 || pt.Value > 100 {
				continue
			}
			switch key {
			case "cpu":
				o.CPU = pt.Value
			case "memory":
				o.Memory = pt.Value
			case "disk":
				if special {
					o.Disk = pt.Value
					continue
				}
				if o.Samples == 0 {
					o.FirstDisk = pt.Value
				}
				latest = pt.At
				o.Disk = pt.Value
				o.Samples++
			}
		}
	}
	if special {
		latest = o.readSignal(d, rule, active.Created)
	}
	for _, l := range d.Logs {
		if !logs || l.At < active.Created-900 || l.At > active.Created+300 {
			continue
		}
		if special && l.Code == rule.event {
			o.Confirmed = true
			o.Events++
			continue
		}
		switch l.Code {
		case "space_warning":
			o.Warning = true
		case "channel_recovered":
			o.ChannelRecovered = true
		case "sample_ok", "backup_ok", "collector_ready":
		default:
			continue
		}
		o.Events++
	}
	for _, h := range d.Cases.History {
		if h.Alert == active.Alert && h.Created < active.Created && h.Decision <= active.Created {
			o.Similar++
			if h.State == "healthy" {
				o.Verified++
			}
		}
	}
	return reviewEvidence{Evidence: o, State: active.State, Latest: latest}
}

func (e reviewEvidence) conclusion(created int64) string {
	o := e.Evidence
	if !o.LogsOK || !o.MetricsOK || o.Events == 0 {
		return "insufficient"
	}
	if o.Profile == "disk" && o.Warning && o.Samples >= 3 && e.Latest >= created-900 {
		if o.Disk >= 80 {
			return "pressure"
		}
		return "mismatch"
	}
	if rule, ok := signalRules[o.Profile]; ok {
		if e.Latest < created-900 || o.Samples < 3 {
			return "insufficient"
		}
		if o.Profile == "channels" && o.ChannelRecovered {
			return "recovery"
		}
		if !o.Confirmed {
			return "insufficient"
		}
		if o.Signal == rule.expected {
			return "conflict"
		}
		if o.Signal == rule.fault && o.Prerequisite == rule.ready && o.Stable {
			return rule.cause
		}
	}
	return "insufficient"
}

type healthTrial struct {
	Org, Stamp, At                                               int64
	Profile, Mode, Before, After, Restored, Outcome, Model, Next string
}

func (h healthTrial) valid(org, stamp int64, profile string) bool {
	if h.Org != org || h.Stamp != stamp || h.Profile != profile || h.At <= 0 || (h.Mode != "normal" && h.Mode != "fault") {
		return false
	}
	initial := map[string]string{"channels": "missing_security", "disk": "low_space", "monitor": "wrong_route", "drift": "drifted", "alloy": "stopped"}[profile]
	failure := map[string]string{"channels": "missing_security", "disk": "low_space", "monitor": "not_ready", "drift": "reload_failed", "alloy": "no_heartbeat"}[profile]
	offline := h.Model == "" && h.Next == ""
	switch h.Outcome {
	case "healthy":
		return h.Mode == "normal" && h.Before == initial && h.After == "healthy" && h.Restored == "" && (offline || h.Model == "improved" && (h.Next == "observe" || h.Next == "repeat"))
	case "restored":
		return h.Mode == "fault" && h.Before == initial && h.After == failure && h.Restored == initial && (offline || h.Model == "reverted" && (h.Next == "investigate" || h.Next == "compare"))
	case "failed":
		return (offline || h.Model == "unknown" && (h.Next == "inspect" || h.Next == "repeat")) && slices.Contains([]string{"unknown", initial}, h.Before) && slices.Contains([]string{"unknown", failure, "healthy"}, h.After) && (h.Restored == "" || h.Restored == initial)
	}
	return false
}

type interventionStats struct {
	Score, Success, Total, FailuresInRow int
}

type interventionConfidence struct {
	interventionStats
	Org     int64
	Profile string
	Held    bool
}

func (v interventionConfidence) valid(org int64, profile string) bool {
	return v.Org == org && v.Profile == profile && v.Total >= 0 && v.Total <= 20 &&
		v.Success >= 0 && v.FailuresInRow >= 0 && v.Success <= v.Total && v.FailuresInRow <= v.Total-v.Success &&
		(v.Success > 0 || v.FailuresInRow == v.Total) && v.Score == 100*v.Success/(v.Total+2) && v.Held == (v.FailuresInRow >= 2)
}

func (p *Plugin) confidence(ctx context.Context, profile string) *interventionConfidence {
	var v interventionConfidence
	if !p.exchangeContext(ctx, "confidence/"+profile, &v) || !v.valid(p.orgID, profile) {
		return nil
	}
	return &v
}

func (v *interventionConfidence) accepts(kind, cause, next string) bool {
	if v != nil && v.Held {
		return (next == "logs" || next == "review") && validChoice(kind, cause, "compare")
	}
	return validChoice(kind, cause, next)
}

type diagnosis struct {
	Review                             *comparison
	AutoCompare, CanDecide, CanPropose bool
	Alternatives                       []alternative
	CanTryAlternative                  bool
	Confidence                         *interventionConfidence
	Trials                             []healthTrial
	Org, Created                       int64
	Alert, Finding, Model, Next        string
	Evidence                           observations
	CanCheck                           bool
}

type textPlan struct {
	Issue             string `json:"Issue,omitempty"`
	Profile, Sequence string
	A, B              int
}

// Only fixed feedback codes may reach the client. Never echo the submitted text.
func (plan textPlan) issueCode() string {
	switch plan.Issue {
	case "format", "range", "unsupported", "first", "second", "duplicate", "labels", "amounts", "ambiguous":
		return plan.Issue
	}
	return "invalid"
}

func readIdea(body io.Reader) (string, bool) {
	data, err := io.ReadAll(io.LimitReader(body, 2049))
	if err != nil || len(data) > 2048 {
		return "", false
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	var text string
	start, err := dec.Token()
	if err != nil || start != json.Delim('{') {
		return "", false
	}
	key, err := dec.Token()
	if err != nil || key != "text" || dec.Decode(&text) != nil || dec.More() {
		return "", false
	}
	end, err := dec.Token()
	return text, err == nil && end == json.Delim('}') && dec.Decode(new(any)) == io.EOF && strings.TrimSpace(text) != "" && len([]rune(text)) <= 320
}

func (p *Plugin) diagnose(w http.ResponseWriter, r *http.Request, path, login, role string) {
	parts := strings.Split(path, "/")
	if len(parts) != 5 || r.URL.RawQuery != "" {
		w.WriteHeader(403)
		return
	}
	c, ok := p.deviceCustomer(parts[2], login, role)
	sig, known := labSignals[parts[3]]
	stamp, err := strconv.ParseInt(parts[4], 10, 64)
	method, alternate := strings.CutPrefix(parts[1], "trial-alt-")
	if alternate && !slices.Contains(variantCatalog[sig.kind], method) {
		w.WriteHeader(403)
		return
	}
	op := strings.TrimPrefix(parts[1], "trial-")
	decide := decisionPath.MatchString(op) && strings.HasPrefix(parts[1], "trial-")
	compare := parts[1] == "trial-compare"
	custom := proposalPath.MatchString(op) && strings.HasPrefix(parts[1], "trial-")
	draft := strings.HasPrefix(parts[1], "trial-draft-") && reviewID.MatchString(strings.TrimPrefix(op, "draft-"))
	adopt := strings.HasPrefix(parts[1], "trial-adopt-") && reviewID.MatchString(strings.TrimPrefix(op, "adopt-"))
	trial := adopt || draft || custom || compare || decide || alternate || parts[1] == "trial-normal" || parts[1] == "trial-fault"
	check := parts[1] == "rehearse" || trial
	if !check && parts[1] != "diagnose" {
		w.WriteHeader(403)
		return
	}
	if !ok || !known || err != nil || stamp <= 0 || strconv.FormatInt(stamp, 10) != parts[4] || (!check && r.Method != "GET") || (check && (role != "Editor" || r.Method != "POST" || !c.mayRehearse(login, sig.kind, time.Now().Unix()))) {
		w.WriteHeader(403)
		return
	}
	var idea string
	if draft {
		var valid bool
		idea, valid = readIdea(r.Body)
		if !valid {
			w.WriteHeader(400)
			return
		}
	} else if check {
		body, err := io.ReadAll(io.LimitReader(r.Body, 3))
		if err != nil || string(body) != "{}" {
			w.WriteHeader(400)
			return
		}
	}
	timeout := 16 * time.Second
	if trial {
		if !p.batchLock.TryLock() {
			w.WriteHeader(409)
			return
		}
		defer p.batchLock.Unlock()
		timeout = 110 * time.Second
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	tenant := Plugin{orgID: c.Org}
	var v deviceSnapshot
	if !tenant.exchangeContext(ctx, "devices", &v) || v.Org != c.Org || !v.InventoryOK {
		w.WriteHeader(503)
		return
	}
	now := time.Now().Unix()
	s, err := readMSPStats(ctx, filepath.Dir(p.snapshotDir), c, now, true)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	var active deviceCase
	matches := 0
	for _, item := range s.Devices[sig.host].Open {
		if item.Alert == parts[3] && item.Created == stamp {
			active = item
			matches++
		}
	}
	if matches != 1 {
		w.WriteHeader(409)
		return
	}
	index := slices.IndexFunc(v.Devices, func(d labDevice) bool { return d.Name == sig.host })
	if index < 0 {
		w.WriteHeader(409)
		return
	}
	d := v.Devices[index]
	d.Cases = s.Devices[sig.host]
	e := evidenceFor(d, active, v.MetricsOK, v.LogsOK)
	key := alarmKey{c.Org, stamp, login, active.Alert}
	confidence := tenant.confidence(ctx, sig.kind)
	var candidates []alternative
	if confidence != nil && confidence.Held && e.actionable(stamp) {
		candidates = tenant.variants(ctx, sig.kind)
		copy(e.Variants[:], candidates)
	}
	permitted := confidence != nil && role == "Editor" && c.mayRehearse(login, sig.kind, now) && !s.Paused && s.Allowed[sig.kind]
	allowed := permitted && !confidence.Held
	if check {
		if adopt || compare || decide || custom || draft {
			if !permitted || !confidence.Held || !e.actionable(stamp) {
				w.WriteHeader(409)
				return
			}
			if draft {
				prior := tenant.comparison(ctx, "read", sig.kind, parts[4], login, e)
				if prior == nil || prior.State != "exhausted" || prior.Operator != nil || op != "draft-"+prior.ID {
					w.WriteHeader(409)
					return
				}
				payload, _ := json.Marshal(map[string]string{"Profile": sig.kind, "Text": idea})
				var plan textPlan
				if !tenant.exchangeBody(ctx, "draft", &plan, bytes.NewReader(payload)) {
					w.WriteHeader(503)
					return
				}
				if plan.Issue != "" || plan.Profile != sig.kind || !bounded(plan.A, plan.B) || (plan.Sequence != "normal" && plan.Sequence != "fault") {
					w.WriteHeader(422)
					json.NewEncoder(w).Encode(map[string]string{"Issue": plan.issueCode()})
					return
				}
				json.NewEncoder(w).Encode(plan)
				return
			}
			if compare {
				if len(candidates) == 0 || !p.analysis.consume(key, e, time.Now().Unix()) {
					w.WriteHeader(409)
					return
				}
				op = "run"
			}
			report := tenant.comparison(ctx, op, sig.kind, parts[4], login, e)
			if report == nil || report.State == "none" || (decide && (!strings.HasSuffix(op, "-"+report.ID) || (report.State == "rejected" && op != "reject-"+report.Reason+"-"+report.ID) || report.State != map[string]string{"approve": "approved", "reject": "rejected"}[strings.Split(op, "-")[0]])) {
				w.WriteHeader(409)
				return
			}
			if adopt && (report.Pair == nil || report.Pair.ApprovedAt == 0 || op != "adopt-"+report.Pair.ID) {
				w.WriteHeader(409)
				return
			}
			if custom && (report.State != "exhausted" || report.Operator == nil || !matchesProposal(op, report)) {
				w.WriteHeader(409)
				return
			}
			var previous *comparison
			if decide && report.State == "rejected" {
				previous = report
				follow := tenant.comparison(ctx, "follow-"+report.ID, sig.kind, parts[4], login, e)
				if follow != nil && follow.Parent == report.ID && follow.PreviousMethod == report.Winner && follow.PreviousReason == report.Reason {
					report = follow
				}
			}
			json.NewEncoder(w).Encode(struct {
				Previous     *comparison
				Review       *comparison
				Alternatives []alternative
			}{previous, report, tenant.variants(ctx, sig.kind)})
			return
		}
		if alternate {
			allowed = permitted && confidence.Held && slices.ContainsFunc(candidates, func(a alternative) bool { return a.Method == method })
		}
		if !p.analysis.consume(key, e, time.Now().Unix()) || !allowed || !e.actionable(stamp) {
			w.WriteHeader(409)
			return
		}
		if alternate {
			var result variantResult
			if !tenant.exchangeContext(ctx, "variants/"+sig.kind+"/"+method+"/"+parts[4], &result) || result.Org != c.Org || result.Profile != sig.kind || result.Method != method || result.Stamp != stamp || (result.Outcome != "healthy" && result.Outcome != "failed") {
				w.WriteHeader(503)
				return
			}
			result.Choices = tenant.variants(ctx, sig.kind)
			json.NewEncoder(w).Encode(result)
			return
		}
		if trial {
			mode := strings.TrimPrefix(parts[1], "trial-")
			var result healthTrial
			if !tenant.exchangeContext(ctx, "trial/"+sig.kind+"/"+mode+"/"+parts[4], &result) || !result.valid(c.Org, stamp, sig.kind) || result.Mode != mode {
				w.WriteHeader(503)
				return
			}
			json.NewEncoder(w).Encode(struct {
				healthTrial
				Confidence *interventionConfidence
			}{result, tenant.confidence(ctx, sig.kind)})
			return
		}
		// Reuse the batch gate and its lock. No run, approve or playbook argument is accepted.
		p.checkPlans(w, r, sig.kind, map[int64]mspCustomer{c.Org: c})
		return
	}
	p.analysis.update(key, savedReview{}, now)
	answer := diagnosis{Confidence: confidence, Org: c.Org, Created: stamp, Alert: active.Alert, Evidence: e.Evidence, Finding: e.conclusion(stamp)}
	if confidence != nil && confidence.Held && e.actionable(stamp) {
		answer.Review = tenant.comparison(ctx, "read", sig.kind, parts[4], login, e)
		answer.CanPropose = permitted && answer.Review != nil && answer.Review.State == "exhausted" && answer.Review.Operator == nil
		answer.CanDecide = permitted && answer.Review != nil && answer.Review.State == "pending"
	}
	var history []healthTrial
	if tenant.exchangeContext(ctx, "trials/"+sig.kind+"/"+parts[4], &history) && history != nil && len(history) <= 5 {
		answer.Trials = []healthTrial{}
		for _, item := range history {
			if !item.valid(c.Org, stamp, sig.kind) {
				answer.Trials = nil
				break
			}
			answer.Trials = append(answer.Trials, item)
		}
	}
	input := struct {
		observations
		Confidence   *interventionStats
		Alternatives map[string]int
	}{observations: e.Evidence}
	if confidence != nil {
		input.Confidence = &confidence.interventionStats
	}
	if report := answer.Review; report != nil && report.Parent != "" {
		if report.State == "exhausted" {
			candidates = nil
		} else {
			candidates = slices.DeleteFunc(candidates, func(v alternative) bool { return v.Method == report.PreviousMethod })
		}
	}
	if len(candidates) > 0 {
		input.Alternatives = map[string]int{}
		for _, v := range candidates {
			input.Alternatives[v.Method] = v.Score
		}
	}
	payload, _ := json.Marshal(input)
	var choice struct {
		Org                    int64
		Cause, Next, Preferred string
	}
	if tenant.exchangeBody(ctx, "diagnosis", &choice, bytes.NewReader(payload)) && choice.Org == c.Org &&
		confidence.accepts(e.Evidence.Profile, choice.Cause, choice.Next) && preferredVariant(candidates, choice.Preferred) {
		answer.Model = choice.Cause
		if confidence != nil {
			answer.Next = choice.Next
		}
		if len(candidates) > 0 && answer.Model == answer.Finding {
			if candidates[0].Method != choice.Preferred {
				candidates[0], candidates[1] = candidates[1], candidates[0]
			}
			answer.Alternatives = candidates
			answer.CanTryAlternative = permitted
			answer.AutoCompare = permitted && answer.Review != nil && (answer.Review.State == "none" || answer.Review.State == "offline")
		}
		if (allowed || answer.CanTryAlternative) && e.actionable(stamp) && answer.Model == answer.Finding {
			p.analysis.update(key, savedReview{e, now + 300}, now)
			answer.CanCheck = allowed
		}
	}
	json.NewEncoder(w).Encode(answer)
}

func validChoice(kind, cause, next string) bool {
	switch cause {
	case "insufficient":
		return next == "compare" || next == "collector"
	case "pressure":
		return kind == "disk" && (next == "growth" || next == "compare")
	case "mismatch":
		return kind == "disk" && (next == "threshold" || next == "compare")
	case "recovery":
		return kind == "channels" && (next == "collector" || next == "compare")
	case "conflict":
		return kind != "disk" && (next == "compare" || next == "collector")
	}
	rule, ok := signalRules[kind]
	return ok && cause == rule.cause && (next == rule.step || next == "compare")
}
