package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
)

type coveragePlan struct {
	Solution  string
	Automatic bool
	Lab       *labProgress `json:",omitempty"`
	Controls  []string
	Status    string
	At        int64
}
type coverageReport struct {
	Org, At int64
	Results map[string]struct {
		Fingerprint, Status, Solution string
		Automatic                     bool
		Controls                      []string
	}
}

func loadCoverage(dir string, org, now int64) coverageReport {
	path := filepath.Join(dir, fmt.Sprintf("org-%d.json", org))
	var report coverageReport
	fi, err := os.Lstat(path)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() > 1<<20 {
		return coverageReport{}
	}
	raw, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(raw, &report) != nil || report.Org != org || report.At > now+5 || now-report.At > 300 {
		return coverageReport{}
	}
	return report
}

func (r coverageReport) match(a discoveredAsset, raw string) *coveragePlan {
	p, ok := r.Results[a.ID]
	if !ok || a.Evidence == nil || !slices.Contains([]string{"simulated", "review", "unsupported", "batch_failed"}, p.Status) {
		return nil
	}
	digest := sha256.Sum256([]byte(fmt.Sprintf("%d|%d|%s|%s|%s", r.Org, a.LastSeen, a.ID, a.Site, raw)))
	if fmt.Sprintf("%x", digest) != p.Fingerprint {
		return nil
	}
	missing := []string{}
	for k, v := range a.Evidence.Checks {
		if v == "missing" {
			missing = append(missing, k)
		}
	}
	slices.Sort(missing)
	if len(missing) == 0 || !slices.Equal(missing, p.Controls) {
		return nil
	}
	return &coveragePlan{Solution: p.Solution, Automatic: p.Automatic, Controls: missing, Status: p.Status, At: r.At}
}
