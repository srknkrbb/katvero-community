package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"
)

// Set by the isolated Docker build only. Neither plugin settings nor HTTP
// parameters can enable writes in a distribution build.
var coverageLab string

type coverageDecision struct {
	Asset, Revision, Action, Reason string
}
type labCheck struct {
	At          int64
	Phase, Code string
	Passed      bool
}

func readLabChecks(dir, revision string, decided int64) []labCheck {
	path := filepath.Join(dir, "results", revision+".health")
	fi, err := os.Lstat(path)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() > 8192 {
		return nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	return decodeChecks(raw, decided)
}

func decodeChecks(raw []byte, decided int64) []labCheck {
	var checks []labCheck
	if json.Unmarshal(raw, &checks) != nil || len(checks) > 32 {
		return nil
	}
	now := time.Now().Unix()
	for _, c := range checks {
		if c.At < decided || c.At > now+5 ||
			!slices.Contains([]string{"before", "after", "restored", "verify", "baseline"}, c.Phase) ||
			!slices.Contains([]string{"sql_base", "sql_ok", "sql_boundary", "log_base", "security", "syslog", "wrong_route", "missing", "probe_error"}, c.Code) {
			return nil
		}
		decided = c.At
	}
	return checks
}

type labProgress struct {
	Alternative                              *alternativeTrial `json:",omitempty"`
	Checks                                   []labCheck        `json:",omitempty"`
	Org                                      int64
	Asset, Revision, Decision, Reason, State string
	CanDecide                                bool
}
type coverageJob struct {
	coverageDecision
	Org     int64
	Actor   string
	Decided int64
}

func labState(dir string, org int64, key, revision string, editor bool) *labProgress {
	state := &labProgress{Org: org, Asset: key, Revision: revision, State: "pending", CanDecide: editor}
	raw, err := os.ReadFile(filepath.Join(dir, "requests", revision+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return state
	}
	state.CanDecide = false
	var job coverageJob
	if err != nil || json.Unmarshal(raw, &job) != nil || job.Asset != key || job.Org != org || job.Revision != revision {
		state.State = "unavailable"
		return state
	}
	state.Decision = job.Action
	state.Reason = job.Reason
	if job.Action == "reject" {
		state.State = "rejected"
		return state
	}
	state.State = "queued"
	if raw, err = os.ReadFile(filepath.Join(dir, "results", revision+".json")); err == nil {
		var result struct{ State string }
		if json.Unmarshal(raw, &result) == nil && slices.Contains([]string{"running", "healthy", "rolled_back", "rollback_failed", "invalidated", "precheck_failed"}, result.State) {
			state.State = result.State
			if job.Action == "approve" {
				state.Checks = readLabChecks(dir, revision, job.Decided)
			}
		}
	}
	return state
}

func recordDecision(dir string, d coverageDecision, a discoveredAsset, login string) (int, *labProgress) {
	if login == "" || a.Evidence == nil || a.Evidence.Plan == nil || a.Evidence.Plan.Status != "simulated" {
		return 409, nil
	}
	s := a.Evidence.Plan.Lab
	review := s != nil && s.State == "rolled_back" && s.Alternative != nil && s.Alternative.Outcome == "passed" && s.Alternative.Review != nil && d.Revision == s.Alternative.Review.Revision
	suffix := ".json"
	if review {
		s = s.Alternative.Review
		suffix = ".review"
	}
	if s == nil || !s.CanDecide || s.Revision != d.Revision || s.Asset != d.Asset {
		return 409, nil
	}
	if !((d.Action == "approve" && d.Reason == "") || (d.Action == "reject" && slices.Contains([]string{"scope", "risk", "evidence"}, d.Reason))) {
		return 400, nil
	}
	// Publish an immutable, complete request once, even on concurrent clicks.
	folder := filepath.Join(dir, "requests")
	f, err := os.CreateTemp(folder, ".decision-")
	if err != nil {
		return 503, nil
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(coverageJob{d, s.Org, login, time.Now().Unix()})
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return 503, nil
	}
	if err = os.Link(f.Name(), filepath.Join(folder, s.Revision+suffix)); errors.Is(err, os.ErrExist) {
		return 409, nil
	} else if err != nil {
		return 503, nil
	}
	if review {
		out := *s
		out.CanDecide = false
		out.Decision = d.Action
		out.Reason = d.Reason
		out.State = "review_approved"
		if d.Action == "reject" {
			out.State = "rejected"
		}
		return 200, &out
	}
	return 200, labState(dir, s.Org, s.Asset, s.Revision, true)
}

func attachLab(report coverageReport, a discoveredAsset, editor bool) {
	if coverageLab != "yes" || a.Evidence == nil || a.Evidence.Plan == nil || a.Evidence.Plan.Status != "simulated" {
		return
	}
	p := report.Results[a.ID]
	if !solutionID.MatchString(p.Solution) {
		return
	}
	rev := fmt.Sprintf("%x-%d", sha256.Sum256([]byte(p.Fingerprint+"|"+p.Solution)), report.At)
	a.Evidence.Plan.Lab = labState("/run/katvero-lab", report.Org, a.ID, rev, editor)
}

func decideLab(w http.ResponseWriter, assets []discoveredAsset, d coverageDecision, login string) {
	for _, a := range assets {
		if a.ID == d.Asset {
			status, res := recordDecision("/run/katvero-lab", d, a, login)
			w.WriteHeader(status)
			if res != nil {
				json.NewEncoder(w).Encode(res)
			}
			return
		}
	}
	w.WriteHeader(409)
}
