package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
)

type releaseAssessment struct {
	Streak, Previous int
	Reason           string
}

func (v versionScore) validAssessment(held bool) bool {
	a := v.Assessment
	if a == nil {
		return true
	}
	if !sqlBuild.MatchString(v.Solution) || v.Eligible || a.Streak < 0 || a.Streak > v.Success || a.Previous < 0 || a.Previous > 100 || (v.Rollbacks == 0 && a.Streak != v.Success) {
		return false
	}
	switch {
	case v.Failed > 0:
		return a.Reason == "recovery"
	case a.Reason == "incomplete":
		return true
	case held:
		return a.Reason == "held"
	case a.Streak == 0:
		return a.Reason == "rollback"
	case v.Success < 5:
		return a.Reason == "samples"
	case a.Streak < 3:
		return a.Reason == "streak"
	case v.Score < 70:
		return a.Reason == "score"
	default:
		return a.Reason == "candidate"
	}
}

type versionScore struct {
	Assessment                              *releaseAssessment `json:",omitempty"`
	Solution                                string
	Success, Rollbacks, Failed, Rate, Score int
	Eligible                                bool
}
type serviceAdvice struct {
	Versions                                            []versionScore
	Selected                                            string
	Unknown                                             int
	Control, Reference, Cause, Step, Model              string
	Active, Archived, Success, Rollbacks, Failed, Score int
	Held                                                bool
}

func (a serviceAdvice) valid() bool {
	total := a.Active + a.Archived
	if len(a.Versions) > 3 || (len(a.Versions) > 2 && a.Control != "sql_backup") || a.Unknown < 0 || a.Unknown > total {
		return false
	}
	matched := a.Selected == ""
	for _, v := range a.Versions {
		n := v.Success + v.Rollbacks
		if !v.validAssessment(a.Held) || !knownBuild(a.Control, v.Solution) || (sqlBuild.MatchString(v.Solution) && v.Eligible) || n < 1 || n > total || v.Success < 0 || v.Rollbacks < 0 || v.Failed < 0 || v.Failed > v.Rollbacks || v.Rate != 100*v.Success/n || v.Score != 100*v.Success/(n+2+v.Rollbacks+v.Failed) {
			return false
		}
		if v.Solution == a.Selected && v.Eligible && !a.Held && n >= 3 && v.Failed == 0 && v.Success > v.Rollbacks {
			matched = true
		}
	}
	if !matched {
		return false
	}
	return slices.Contains([]string{"Security", "sql_backup", "syslog"}, a.Control) &&
		a.Active >= 0 && a.Archived >= 0 && total > 0 && total <= 100 &&
		a.Success >= 0 && a.Rollbacks >= 0 && a.Failed >= 0 && a.Failed <= a.Rollbacks &&
		a.Success+a.Rollbacks == total && a.Score == 100*a.Success/(total+2+a.Rollbacks+a.Failed) &&
		(a.Reference == "" || (!a.Held && a.Success > a.Rollbacks && runID.MatchString(a.Reference))) &&
		slices.Contains([]string{"", "sql_boundary", "wrong_route", "missing", "probe_error"}, a.Cause) &&
		slices.Contains([]string{"compare", "logs", "target"}, a.Step) &&
		slices.Contains([]string{"", "compare", "logs", "target"}, a.Model)
}

func attachServiceAdvice(ctx context.Context, db *sql.DB, org int64, assets []discoveredAsset) {
	rows, err := db.QueryContext(ctx, "SELECT asset,site,body FROM service_advice WHERE org=? AND length(body)<=4096", org)
	if err != nil {
		return
	}
	defer rows.Close()
	index := map[[2]string]*discoveredAsset{}
	for i := range assets {
		a := &assets[i]
		index[[2]string{a.ID, a.Site}] = a
	}
	for rows.Next() {
		var key, site string
		var body []byte
		if rows.Scan(&key, &site, &body) != nil {
			return
		}
		a := index[[2]string{key, site}]
		if a == nil {
			continue
		}
		var options []serviceAdvice
		if json.Unmarshal(body, &options) != nil || len(options) > 3 {
			continue
		}
		for _, o := range options {
			if o.valid() {
				a.Advice = append(a.Advice, o)
			}
		}
	}
}
