package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

//go:embed tr.json
var officeConfig []byte

//go:embed en.json
var officeEnglish []byte

type officeResponse struct{ http.ResponseWriter }
type officeDefinition struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Label  string `json:"metricLabel"`
	Source string `json:"source"`
}
type sampleOffice struct {
	count int
	at    int64
	ttl   int64
	valid bool
}

type gapRecord struct{ Due, Observed int64 }
type sourceTransition struct{ Previous, Resumed int64 }
type queueItem struct {
	At       int64
	Attempts int
}
type queueSwitch struct {
	At       int64
	From, To string
}
type officeQueue struct {
	At, Oldest                          int64
	Pending, Open, Recovered, Completed int
	Items                               []queueItem
	Switches                            []queueSwitch
}
type officeRehearsal struct {
	Queue  *officeQueue
	Before []int64
	Calls  int
	Final  bool
}

func (q *officeQueue) valid(now, ttl int64) bool {
	if q == nil || q.Items == nil || q.Switches == nil || q.At <= 0 || q.At > now || now-q.At > ttl || q.Pending < 0 || q.Open < 0 || q.Recovered < 0 || q.Completed < q.Recovered || len(q.Items) != min(q.Pending, 5) || len(q.Switches) > 5 {
		return false
	}
	if q.Pending == 0 && q.Oldest != 0 || q.Pending > 0 && q.Oldest != q.Items[0].At {
		return false
	}
	for _, it := range q.Items {
		if it.At <= 0 || it.At > q.At || it.Attempts < 0 {
			return false
		}
	}
	for _, s := range q.Switches {
		if s.At <= q.At-86400 || s.At > q.At || !(s.From == "permanent" && s.To == "legacy" || s.From == "legacy" && s.To == "permanent") {
			return false
		}
	}
	return true
}

type officeHistory struct {
	Gaps                          []gapRecord
	Transition                    *sourceTransition
	First, Last, GapStart, GapEnd int64
	Count, Issues, Missing        int
	Legacy                        *int
	Prior, Delayed                bool
	Hours                         string
}

func (h *officeHistory) valid(at int64) bool {
	if h == nil || h.Count < 0 || h.Count > 289 || h.Issues < 0 || h.Issues > h.Count || h.Missing < 0 || h.Missing > 288 || len(h.Hours) != 24 {
		return false
	}
	for _, v := range h.Hours {
		switch v {
		case '-', 'p', 'o', 'g', 'e':
		default:
			return false
		}
	}
	if h.Count == 0 {
		return h.First == 0 && h.Last == 0 && h.Missing == 0 && h.Delayed && !h.Prior
	}
	if h.First <= at-86400 || h.Last < h.First || h.Last > at {
		return false
	}
	if h.Legacy != nil && (*h.Legacy < 0 || *h.Legacy > h.Missing) {
		return false
	}
	return h.Missing == 0 || (h.GapStart >= at-86400 && h.GapStart < h.GapEnd && h.GapEnd <= h.Last)
}

type officeActivity struct {
	Queue                          *officeQueue
	Lab                            *officeRehearsal
	History                        *officeHistory
	Org, Revision, Sync, At, Frame int64
	Logs, Flows                    *int
	AI                             *struct {
		At                                        int64
		Active, Matched, Cases, Analyzed, Replies *int
	}
}

func readOfficeActivity(now, stamp, synced int64) officeActivity {
	var v officeActivity
	file, err := os.Open(inventoryDir + "/org-1.office.json")
	if err != nil {
		return v
	}
	defer file.Close()
	b, err := io.ReadAll(io.LimitReader(file, 8193))
	if err != nil || len(b) > 8192 || json.Unmarshal(b, &v) != nil || v.Org != 1 || v.Revision != stamp || v.Sync > synced || synced-v.Sync > 15 || now < v.At || now-v.At > 15 {
		return officeActivity{}
	}
	if !v.History.valid(v.At) {
		v.History = nil
	}
	if h := v.History; h != nil {
		if len(h.Gaps) > min(h.Missing, 8) {
			h.Gaps = nil
		}
		for _, g := range h.Gaps {
			if g.Due <= v.At-86400 || g.Due > v.At || g.Observed != 0 && (g.Observed <= v.At-86400 || g.Observed > v.At || g.Observed <= g.Due-150 || g.Observed >= g.Due+150) {
				h.Gaps = nil
				break
			}
		}
		if t := h.Transition; t != nil && (t.Previous <= v.At-86400 || t.Previous >= t.Resumed || t.Resumed > v.At) {
			h.Transition = nil
		}
	}
	if !v.Queue.valid(v.At, 15) {
		v.Queue = nil
	}
	if l := v.Lab; l != nil && (!l.Queue.valid(now, 86400) || len(l.Before) > 5 || l.Calls < 0 || !l.Final && now-l.Queue.At > 120) {
		v.Lab = nil
	}
	if l := v.Lab; l != nil {
		for _, t := range l.Before {
			if t <= l.Queue.At-86400 || t > l.Queue.At {
				v.Lab = nil
				break
			}
		}
	}
	a := v.AI
	if a != nil && (a.At <= 0 || a.At > v.At || now-a.At > 660 || a.Active == nil || a.Matched == nil || a.Cases == nil || a.Analyzed == nil || a.Replies == nil || *a.Cases < 0 || *a.Cases > *a.Matched || *a.Matched > *a.Active || *a.Analyzed < 0 || *a.Analyzed > *a.Cases || *a.Replies < 0) {
		v.AI = nil
	}
	return v
}

func officeState(w http.ResponseWriter, assets []discoveredAsset, now, stamp, synced int64) {
	type officeLabels struct {
		Agents                                                                          []officeDefinition
		InventoryOutput, ReviewOutput, CardsOutput, CardDetails, AIOutput, AICardOutput string
	}
	var config, en officeLabels
	if json.Unmarshal(officeConfig, &config) != nil || json.Unmarshal(officeEnglish, &en) != nil {
		w.WriteHeader(500)
		return
	}
	fresh := now >= synced && now-synced <= 15 && now >= stamp && now-stamp <= 1800
	inv := sampleOffice{len(assets), synced, 15, fresh}
	metrics := sampleOffice{ttl: 300, valid: fresh && len(assets) > 0}
	matches := sampleOffice{ttl: 660, valid: metrics.valid}
	primary, reviews := 0, 0
	validReviews := fresh
	cases := map[string]bool{}
	for _, asset := range assets {
		if asset.Site == "primary" {
			primary++
		}
		switch asset.Review {
		case "AD eşleşmedi", "VM eşleşmedi", "Kimlik çakışması", "Adres eşleşti · doğrula":
			reviews++
		case "", "AD istisnası", "VM adresi doğrulandı":
		default:
			validReviews = false
		}
		c := asset.Card
		if c == nil || c.At > now || now-c.At > 300 {
			metrics.valid = false
			matches.valid = false
			continue
		}
		metrics.at = c.At
		if c.Sources["metrics"] {
			for _, series := range c.Series {
				if len(series) > 0 {
					metrics.count++
					break
				}
			}
		}
		if !c.Sources["ai"] || !c.Sources["alerts"] {
			matches.valid = false
			continue
		}
		for _, alert := range c.Alerts {
			if alert.State == "active" && alert.AI.valid(c.At) {
				matches.count++
				cases[alert.AI.Case] = true
				if alert.AI.Checked > matches.at {
					matches.at = alert.AI.Checked
				}
			}
		}
	}
	// An empty series collection cannot distinguish absence from a failed collector.
	if metrics.count == 0 {
		metrics.valid = false
	}
	var pending, replies *int
	var history *officeHistory
	var queue *officeQueue
	var lab *officeRehearsal
	outputs := map[string]string{}
	english := map[string]string{}
	if fresh {
		meta := readOfficeActivity(now, stamp, synced)
		history = meta.History
		queue = meta.Queue
		outputs["inventory"] = fmt.Sprintf(config.InventoryOutput, primary, len(assets)-primary)
		english["inventory"] = fmt.Sprintf(en.InventoryOutput, primary, len(assets)-primary)
		if validReviews {
			pending = &reviews
			outputs["inventory"] += fmt.Sprintf(config.ReviewOutput, reviews)
			english["inventory"] += fmt.Sprintf(en.ReviewOutput, reviews)
		}
		if metrics.valid {
			outputs["metrics"] = fmt.Sprintf(config.CardsOutput, len(assets), metrics.count)
			english["metrics"] = fmt.Sprintf(en.CardsOutput, len(assets), metrics.count)
			if meta.Frame == metrics.at && meta.Logs != nil && meta.Flows != nil && *meta.Logs >= 0 && *meta.Flows >= 0 && *meta.Logs <= len(assets) && *meta.Flows <= len(assets) {
				outputs["metrics"] += fmt.Sprintf(config.CardDetails, *meta.Logs, *meta.Flows)
				english["metrics"] += fmt.Sprintf(en.CardDetails, *meta.Logs, *meta.Flows)
			}
		}
		if matches.valid && matches.at > 0 {
			outputs["matches"] = fmt.Sprintf(config.AICardOutput, matches.count, len(cases))
			english["matches"] = fmt.Sprintf(en.AICardOutput, matches.count, len(cases))
		}
		if ai := meta.AI; ai != nil {
			replies = ai.Replies
			matches = sampleOffice{*ai.Matched, ai.At, 660, true}
			outputs["matches"] = fmt.Sprintf(config.AIOutput, *ai.Active, *ai.Matched, *ai.Cases, *ai.Analyzed)
			english["matches"] = fmt.Sprintf(en.AIOutput, *ai.Active, *ai.Matched, *ai.Cases, *ai.Analyzed)
		}
	}
	signals := map[string]sampleOffice{"inventory": inv, "metrics": metrics, "matches": matches}
	agents := []map[string]any{}
	working := 0
	for _, d := range config.Agents {
		s := signals[d.Source]
		a := map[string]any{"id": d.ID, "name": d.Name, "metricLabel": d.Label, "metricValue": nil, "status": "unknown", "lastRunAt": nil, "lastMessage": nil, "lastOutputSummary": nil, "recentErrors": nil}
		if d.Source == "not_installed" {
			a["status"] = "not_installed"
		}
		if s.at > 0 && s.at <= now && now-s.at <= s.ttl && s.valid {
			a["lastRunAt"] = time.Unix(s.at, 0).UTC().Format(time.RFC3339)
			a["metricValue"] = s.count
			if output := outputs[d.Source]; output != "" {
				a["lastOutputSummary"] = output
				a["lastOutputSummaryEN"] = english[d.Source]
			}
			a["status"] = "idle"
			if now-s.at < 10 {
				a["status"] = "working"
				working++
			}
		}
		agents = append(agents, a)
	}
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(map[string]any{"agents": agents, "summary": map[string]any{"history": history, "queue": queue, "lab": lab, "working": working, "total": len(agents), "waitingForYou": pending, "conversations24h": replies}})
}
