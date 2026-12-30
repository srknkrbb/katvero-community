package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

var repairDigest = regexp.MustCompile("^[a-f0-9]{64}$")

type sqlRepair struct {
	Asset, Parent, Previous, FirstRun, LastRun, Cause, Operator, Observed, Expected, Actual, Plan, Source, Release, Scenario string
	Full, Log, At                                                                                                            int64
}

func boundaryFailure(r intervention) bool {
	if r.Control != "sql_backup" || r.State != "rolled_back" || len(r.Checks) != 4 {
		return false
	}
	for i, phase := range []string{"before", "after", "restored", "baseline"} {
		c := r.Checks[i]
		if c.Phase != phase || c.Passed != (i != 1) || (i == 1 && c.Code != "sql_boundary") || (i != 1 && c.Code != "sql_base") {
			return false
		}
	}
	return true
}

// A repair is a review artifact only. It is never a catalog release.
func readRepair(dir string, a discoveredAsset, t alternativeTrial, raw []byte, org int64) (*sqlRepair, []byte) {
	if org != 1 || t.Control != "sql_backup" || len(a.History) < 2 || len(a.Advice) != 1 {
		return nil, nil
	}
	opt := a.Advice[0]
	if opt.Control != t.Control || !opt.Held || opt.Selected != "" || opt.Cause != "sql_boundary" {
		return nil, nil
	}
	last, first := a.History[0], a.History[1]
	if !boundaryFailure(last) || !boundaryFailure(first) || last.Solution != t.Solution || first.Solution != t.Original || first.Run == last.Run {
		return nil, nil
	}
	prior := fmt.Sprintf("trial-%x", sha256.Sum256(raw))
	b, err := os.ReadFile(filepath.Join(dir, "requests", prior+".review"))
	var job coverageJob
	if err != nil || json.Unmarshal(b, &job) != nil || job.Org != org || job.Asset != a.ID || job.Revision != prior || job.Action != "approve" || job.Decided != last.At {
		return nil, nil
	}
	data, err := os.ReadFile(filepath.Join(dir, "trials", t.Parent+".repair"))
	var p sqlRepair
	now := time.Now().Unix()
	if err != nil || len(data) > 2048 || json.Unmarshal(data, &p) != nil || p.Asset != a.ID || p.Parent != t.Parent || p.Previous != prior || p.FirstRun != first.Run || p.LastRun != last.Run ||
		p.At < last.Checks[3].At || p.At > now+5 || p.At < now-300 || p.Cause != "sql_boundary" || p.Operator != "gt" || p.Full != 192 || p.Log != 24 || p.Observed != "011011" || p.Expected != "001001" || p.Actual != p.Expected || !repairDigest.MatchString(p.Plan) || (p.Source != "local" && p.Source != "rules") {
		return nil, nil
	}
	if p.Release != "" || p.Scenario != "" {
		if !sqlBuild.MatchString(p.Release) || (p.Scenario != "recovery" && p.Scenario != "normal") {
			return nil, nil
		}
	}
	return &p, data
}
