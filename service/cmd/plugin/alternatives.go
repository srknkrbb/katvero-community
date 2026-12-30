package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strconv"
)

var variantCatalog = map[string][]string{
	"disk": {"archive", "compress"}, "alloy": {"standby", "relay"},
	"channels": {"forward", "journal"}, "monitor": {"secondary", "mirror"}, "drift": {"inherit", "schedule"},
}

type operatorFeedback struct {
	Approve  int `json:"approve"`
	Risk     int `json:"risk"`
	Mismatch int `json:"mismatch"`
	Evidence int `json:"evidence"`
	Timing   int `json:"timing"`
	Last     string
}

func (f operatorFeedback) valid(score, wins, total int) bool {
	counts := map[string]int{"approve": f.Approve, "risk": f.Risk, "mismatch": f.Mismatch, "evidence": f.Evidence, "timing": f.Timing}
	n := 0
	for _, c := range counts {
		if c < 0 || c > 20 {
			return false
		}
		n += c
	}
	if n > 20 || (n > 0 && counts[f.Last] == 0) || (n == 0 && f.Last != "") {
		return false
	}
	delta := max(-20, min(9, 3*f.Approve-10*f.Risk-12*f.Mismatch-6*f.Evidence))
	return score == max(1, min(100, 100*wins/(total+2)+delta))
}

type alternative struct {
	Feedback              operatorFeedback
	Method                string
	Score, Total, Success int
	LastSuccess           int64
}
type variantHistory struct {
	Org     int64
	Profile string
	Choices []alternative
}

func (h variantHistory) valid(org int64, profile string) bool {
	if h.Org != org || h.Profile != profile || len(h.Choices) > 2 {
		return false
	}
	for i, c := range h.Choices {
		if !slices.Contains(variantCatalog[profile], c.Method) || c.Total < 1 || c.Total > 20 || c.Success < 1 || c.Success > c.Total || !c.Feedback.valid(c.Score, c.Success, c.Total) || c.LastSuccess <= 0 {
			return false
		}
		if i > 0 && (h.Choices[0].Method == c.Method || h.Choices[0].Score < c.Score) {
			return false
		}
	}
	return true
}
func (p *Plugin) variants(ctx context.Context, profile string) []alternative {
	var h variantHistory
	if !p.exchangeContext(ctx, "variants/"+profile, &h) || !h.valid(p.orgID, profile) {
		return nil
	}
	return h.Choices
}

type variantResult struct {
	Org, Stamp               int64
	Profile, Method, Outcome string
	Choices                  []alternative
}

func preferredVariant(items []alternative, method string) bool {
	if len(items) == 0 {
		return method == ""
	}
	for _, v := range items {
		if method == v.Method && v.Score == items[0].Score {
			return true
		}
	}
	return false
}

type trialScore struct {
	Feedback              operatorFeedback
	Method, Risk, Outcome string
	Score, Total, Success int
}
type operatorTrial struct {
	A, B              int
	Outcome, Sequence string
}
type learnedPlan struct {
	A, B, Cases int
	Approvals   int `json:"Approvals,omitempty"`
}

var proposalPath = regexp.MustCompile("^custom-((fault|normal)-)?(10|[1-9])-(10|[1-9])-[a-f0-9]{32}$")

func bounded(a, b int) bool { return a >= 1 && a <= 10 && b >= 1 && b <= 10 }

type planChecks struct {
	A, B             int
	Health, Rollback string
}

func (c planChecks) valid() bool {
	allowed := []string{"pass", "fail", "error"}
	return bounded(c.A, c.B) && slices.Contains(allowed, c.Health) && slices.Contains(allowed, c.Rollback)
}
func (c planChecks) meets(profile string) bool {
	switch profile {
	case "disk":
		return c.A+c.B >= 15
	case "channels":
		return c.A*c.B >= 24
	case "alloy":
		return c.A*c.B >= 30
	case "monitor":
		return c.A >= 3 && c.B >= 4
	case "drift":
		return c.A*c.B == 60
	}
	return false
}

type planPair struct {
	ID                  string `json:"ID,omitempty"`
	ApprovedAt          int64  `json:"ApprovedAt,omitempty"`
	Original, Suggested planChecks
	Sequence            string
	At                  int64
}
type comparison struct {
	Pair                                   *planPair `json:"Pair,omitempty"`
	Operator                               *operatorTrial
	Learned                                *learnedPlan
	Parent, PreviousMethod, PreviousReason string
	Checks                                 int
	Reason                                 string
	Org, Stamp, At, Decided                int64
	ID, Profile, State, Winner, Next       string
	Results                                []trialScore
}

var decisionPath = regexp.MustCompile("^(approve|reject-(risk|mismatch|evidence|timing))-[a-f0-9]{32}$")
var reviewID = regexp.MustCompile("^[a-f0-9]{32}$")
var variantRisk = map[string]string{
	"archive": "medium", "compress": "low", "standby": "low", "relay": "medium",
	"forward": "medium", "journal": "low", "secondary": "low", "mirror": "medium", "inherit": "low", "schedule": "low",
}

func (v comparison) valid(org, stamp int64, profile string) bool {
	if v.Org != org || v.Stamp != stamp || v.Profile != profile {
		return false
	}
	if pair := v.Pair; pair != nil {
		if pair.ID != "" && !reviewID.MatchString(pair.ID) {
			return false
		}
		if pair.ApprovedAt != 0 {
			o, s := v.Operator, pair.Suggested
			if pair.ID == "" || pair.ApprovedAt < pair.At || pair.ApprovedAt-pair.At >= 900 ||
				s.Health != "pass" || s.Rollback != "pass" || o == nil || o.Outcome != "learned" ||
				o.Sequence != pair.Sequence || o.A != s.A || o.B != s.B {
				return false
			}
		}
		if v.State != "exhausted" || v.Parent == "" || pair.At <= 0 || (pair.Sequence != "normal" && pair.Sequence != "fault") ||
			!pair.Original.valid() || !pair.Suggested.valid() || pair.Original.meets(profile) || !pair.Suggested.meets(profile) {
			return false
		}
	}
	if v.Operator != nil || v.Learned != nil {
		if (v.State != "exhausted" || v.Parent == "") && (v.Operator != nil || v.Learned.Approvals < 1) {
			return false
		}
		if o := v.Operator; o != nil && (!bounded(o.A, o.B) || !slices.Contains([]string{"learned", "failed", "rollback", "error"}, o.Outcome) || (o.Sequence != "normal" && o.Sequence != "fault")) {
			return false
		}
		if l := v.Learned; l != nil && (!bounded(l.A, l.B) || l.Cases < 1 || l.Approvals < 0 || l.Approvals > l.Cases || !(planChecks{A: l.A, B: l.B}).meets(profile)) {
			return false
		}
	}
	if v.State == "none" {
		return v.ID == "" && len(v.Results) == 0
	}
	if !reviewID.MatchString(v.ID) || v.At <= 0 || len(v.Results) > 2 {
		return false
	}
	if v.Parent != "" {
		if !reviewID.MatchString(v.Parent) || v.ID == v.Parent || !slices.Contains(variantCatalog[profile], v.PreviousMethod) || !slices.Contains([]string{"risk", "mismatch", "evidence", "timing"}, v.PreviousReason) {
			return false
		}
		if v.State == "exhausted" {
			return len(v.Results) == 0 && v.Winner == "" && v.Checks == 0
		}
		if len(v.Results) != 1 || v.Results[0].Method == v.PreviousMethod {
			return false
		}
		if v.PreviousReason == "risk" && (variantRisk[v.PreviousMethod] != "medium" || v.Results[0].Risk != "low") {
			return false
		}
		checks := 1
		if v.PreviousReason == "evidence" {
			checks = 2
		}
		if v.State != "failed" && v.Checks != checks {
			return false
		}
		if v.Winner != "" && v.Next != "verify" {
			return false
		}
	} else if v.PreviousReason != "" || v.PreviousMethod != "" || v.Checks != 0 {
		return false
	}
	if len(v.Results) == 0 {
		return false
	}
	if v.State == "rejected" {
		if !slices.Contains([]string{"risk", "mismatch", "evidence", "timing"}, v.Reason) {
			return false
		}
	} else if v.Reason != "" {
		return false
	}
	best, winner := -1, -1
	for i, r := range v.Results {
		if !slices.Contains(variantCatalog[profile], r.Method) || r.Risk != variantRisk[r.Method] || r.Total < 1 || r.Total > 20 || r.Success < 0 || r.Success > r.Total || !r.Feedback.valid(r.Score, r.Success, r.Total) || (i > 0 && r.Method == v.Results[0].Method) {
			return false
		}
		if r.Outcome == "failed" {
			continue
		}
		if r.Outcome != "healthy" || r.Success == 0 {
			return false
		}
		score := r.Score
		if r.Risk == "low" {
			score += 101
		}
		best = max(best, score)
		if r.Method == v.Winner {
			if slices.Contains([]string{"risk", "mismatch", "evidence"}, r.Feedback.Last) && v.Next != "verify" {
				return false
			}
			winner = score
		}
	}
	switch v.State {
	case "offline", "assessing":
		return best >= 0 && v.Winner == ""
	case "failed":
		return best < 0 && v.Winner == ""
	case "pending", "approved", "rejected":
		return best >= 0 && winner == best && (v.Next == "verify" || v.Next == "observe")
	}
	return false
}

func (p *Plugin) comparison(ctx context.Context, op, profile, stamp, login string, e reviewEvidence) *comparison {
	e.Variants = [2]alternative{}
	data, _ := json.Marshal(e)
	path := fmt.Sprintf("comparison/%s/%s/%s/%x/%x", op, profile, stamp, sha256.Sum256(data), sha256.Sum256([]byte(login)))
	var report comparison
	if !p.exchangeContext(ctx, path, &report) || strconv.FormatInt(report.Stamp, 10) != stamp || !report.valid(p.orgID, report.Stamp, profile) {
		return nil
	}
	return &report
}

func matchesProposal(op string, report *comparison) bool {
	o := report.Operator
	if !(planChecks{A: o.A, B: o.B}).meets(report.Profile) {
		pair := report.Pair
		if pair == nil || pair.Original.A != o.A || pair.Original.B != o.B || pair.Sequence != o.Sequence || o.Outcome == "learned" {
			return false
		}
	}
	tail := strconv.Itoa(o.A) + "-" + strconv.Itoa(o.B) + "-" + report.ID
	return op == "custom-"+tail || op == "custom-"+o.Sequence+"-"+tail
}
