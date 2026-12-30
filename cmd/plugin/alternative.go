package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

type alternativeTrial struct {
	Repair                                              *sqlRepair `json:",omitempty"`
	Asset, Parent, Original, Solution, Outcome, Control string
	At                                                  int64
	Before, After                                       bool
	Review                                              *labProgress `json:",omitempty"`
}

func attachTrial(dir string, a discoveredAsset, editor bool) {
	if a.Evidence == nil || a.Evidence.Plan == nil {
		return
	}
	plan := a.Evidence.Plan
	s := plan.Lab
	if s == nil || s.State != "rolled_back" || s.Decision != "approve" || len(plan.Controls) != 1 {
		return
	}
	raw, err := os.ReadFile(filepath.Join(dir, "trials", s.Revision+".trial"))
	if err != nil || len(raw) > 2048 {
		return
	}
	var trial alternativeTrial
	if json.Unmarshal(raw, &trial) != nil || trial.Parent != s.Revision || trial.Asset != a.ID || trial.Original != plan.Solution || trial.Control != plan.Controls[0] || trial.At < plan.At || trial.At > time.Now().Unix()+5 {
		return
	}
	trial.Review = nil
	trial.Repair = nil
	switch trial.Outcome {
	case "unavailable", "failed":
		if trial.Solution != "" && !solutionID.MatchString(trial.Solution) {
			return
		}
	case "passed":
		if !trial.Before || !trial.After || trial.Original == trial.Solution || !solutionID.MatchString(trial.Solution) {
			return
		}
		eligible := false
		for _, option := range a.Advice {
			if option.Control == trial.Control && !option.Held && option.Selected == trial.Solution {
				eligible = true
			}
		}
		if !eligible {
			trial.Repair, raw = readRepair(dir, a, trial, raw, s.Org)
			if trial.Repair == nil {
				return
			}
		}
		revision := fmt.Sprintf("trial-%x", sha256.Sum256(raw))
		review := &labProgress{Org: s.Org, Asset: a.ID, Revision: revision, State: "pending", CanDecide: editor}
		b, e := os.ReadFile(filepath.Join(dir, "requests", revision+".review"))
		if !os.IsNotExist(e) {
			var job coverageJob
			if e != nil || json.Unmarshal(b, &job) != nil || job.Revision != revision || job.Asset != a.ID || job.Org != s.Org {
				return
			}
			review.CanDecide = false
			review.Decision = job.Action
			review.Reason = job.Reason
			if job.Action == "approve" {
				review.State = "review_approved"
			} else {
				review.State = "rejected"
			}
		}
		trial.Review = review
	default:
		return
	}
	s.Alternative = &trial
}
