package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"regexp"
	"signalbrief/internal/brief"
	"slices"
	"time"
)

type testRun struct {
	Reasons   map[string]string            `json:"reasons,omitempty"`
	At        int64                        `json:"at"`
	Seconds   float64                      `json:"seconds"`
	Versions  map[string]string            `json:"versions"`
	Tests     map[string]string            `json:"tests"`
	Snapshots map[string]map[string]string `json:"snapshots"`
}
type testReport struct {
	Format string    `json:"format"`
	Runs   []testRun `json:"runs"`
}

var buildID = regexp.MustCompile("^(v?[0-9]+[.][0-9]+[.][0-9]+|[a-f0-9]{12})$")
var testIDs = []string{"ui", "backend", "network", "grafana", "plugin", "logs", "local", "metrics", "logQuery", "inference", "votes", "activation", "rollback", "recovery", "retry", "restart", "history", "cleanup"}

func validReport(r testReport) bool {
	if r.Format != "kv-tests-1" || len(r.Runs) > 20 || r.Runs == nil {
		return false
	}
	for _, run := range r.Runs {
		if run.At <= 0 || run.Seconds < 0 || len(run.Versions) != 5 || len(run.Tests) != len(testIDs) || run.Snapshots == nil {
			return false
		}
		for _, k := range []string{"grafana", "logs", "metrics", "local", "plugin"} {
			if !buildID.MatchString(run.Versions[k]) {
				return false
			}
		}
		for _, k := range testIDs {
			switch run.Tests[k] {
			case "pass", "fail", "skip":
			default:
				return false
			}
		}
		for k, reason := range run.Reasons {
			if run.Tests[k] != "fail" {
				return false
			}
			switch reason {
			case "docker", "checksum", "timeout", "missing", "assertion", "http", "exit", "snapshot", "marker", "cleanup":
			default:
				return false
			}
		}
		for phase, checks := range run.Snapshots {
			if (phase != "activation" && phase != "rollback" && phase != "retry") || len(checks) != 4 {
				return false
			}
			for _, k := range []string{"grafana", "logs", "metrics", "local"} {
				switch checks[k] {
				case "ok", "timeout", "http", "invalid", "unconfigured", "unreachable":
				default:
					return false
				}
			}
		}
	}
	return true
}

// The laboratory publishes completed reports into a read-only mount. No commands are accepted.
func verification(w http.ResponseWriter, r *http.Request, org int64, root string) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}
	f, err := os.Open(fmt.Sprintf("%s/%d.json", root, org))
	if errors.Is(err, os.ErrNotExist) {
		json.NewEncoder(w).Encode(testReport{"kv-tests-1", []testRun{}})
		return
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > 131072 {
		w.WriteHeader(422)
		return
	}
	var result testReport
	dec := json.NewDecoder(io.LimitReader(f, 131073))
	dec.DisallowUnknownFields()
	if dec.Decode(&result) != nil || dec.Decode(new(any)) != io.EOF || !validReport(result) {
		w.WriteHeader(422)
		return
	}
	json.NewEncoder(w).Encode(result)
}

// Optional per-org Unix socket. Only the lab worker can access Docker.
type jobStatus struct {
	State   string `json:"state"`
	Done    int    `json:"done"`
	Seconds int    `json:"seconds"`
}

func labControl(w http.ResponseWriter, r *http.Request, org int64, root, path string) {
	match := learningRoute.FindStringSubmatch(path)
	learning := match != nil && slices.Contains(testIDs, match[1])
	setting := false
	switch path {
	case "/schedule/0", "/schedule/15", "/schedule/60", "/schedule/360", "/schedule/1440", "/schedule/10080":
		setting = true
	case "/schedule", "/job", "/report", "/failures", "/performance":
	default:
		if learning {
			setting = true
			break
		}
		w.WriteHeader(400)
		return
	}
	if (r.Method == "GET" && setting) || (r.Method != "GET" && !(r.Method == "POST" && (setting || path == "/job"))) {
		w.WriteHeader(405)
		return
	}
	if r.Method == "POST" {
		b, err := io.ReadAll(io.LimitReader(r.Body, 3))
		if err != nil || string(b) != "{}" || r.URL.RawQuery != "" {
			w.WriteHeader(400)
			return
		}
	}
	socket := fmt.Sprintf("%s/%d.sock", root, org)
	if _, err := os.Lstat(socket); errors.Is(err, os.ErrNotExist) && path == "/job" && r.Method == "GET" {
		json.NewEncoder(w).Encode(jobStatus{State: "disabled"})
		return
	}
	timeout := 3 * time.Second
	if learning {
		timeout = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	req, _ := http.NewRequestWithContext(ctx, r.Method, "http://lab"+path, nil)
	res, err := transport.RoundTrip(req)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		w.WriteHeader(502)
		return
	}
	dec := json.NewDecoder(io.LimitReader(res.Body, 262145))
	dec.DisallowUnknownFields()
	if path == "/performance" {
		var report brief.Performance
		if dec.Decode(&report) != nil || dec.Decode(new(any)) != io.EOF || report.Rows == nil || len(report.Rows) > 800 {
			w.WriteHeader(502)
			return
		}
		allowed := []string{"", "target", "compare", "logs"}
		for _, v := range report.Rows {
			if v.CaseID != "" || v.Trust != nil || !slices.Contains(testIDs, v.Stage) || !slices.Contains([]string{"docker", "checksum", "timeout", "missing", "assertion", "http", "exit", "snapshot", "marker", "cleanup", "unknown"}, v.Reason) || v.At <= 0 || v.Seconds != nil && *v.Seconds < 0 || !slices.Contains(allowed, v.First) || !slices.Contains(allowed, v.Model) || (v.Vote != "none" && !slices.Contains(allowed, v.Vote)) || v.First == "" && (v.Model != "" || v.Learned || v.Retro) {
				w.WriteHeader(502)
				return
			}
		}
		report.Assess()
		json.NewEncoder(w).Encode(report)
		return
	}
	if path == "/report" {
		var report testReport
		if dec.Decode(&report) != nil || dec.Decode(new(any)) != io.EOF || !validReport(report) {
			w.WriteHeader(502)
			return
		}
		json.NewEncoder(w).Encode(report)
		return
	}
	if learning {
		var result labRanking
		if dec.Decode(&result) != nil || dec.Decode(new(any)) != io.EOF || !result.valid() {
			w.WriteHeader(502)
			return
		}
		json.NewEncoder(w).Encode(result)
		return
	}
	if path == "/schedule" || setting {
		var plan struct {
			Minutes int   `json:"minutes"`
			Due     int64 `json:"due"`
		}
		if dec.Decode(&plan) != nil || dec.Decode(new(any)) != io.EOF || plan.Due < 0 || (plan.Minutes == 0) != (plan.Due == 0) {
			w.WriteHeader(502)
			return
		}
		switch plan.Minutes {
		case 0, 15, 60, 360, 1440, 10080:
			json.NewEncoder(w).Encode(plan)
		default:
			w.WriteHeader(502)
		}
		return
	}
	if path == "/failures" {
		var rows []struct {
			Stage     string `json:"stage"`
			Reason    string `json:"reason"`
			Count     int    `json:"count"`
			First     int64  `json:"first"`
			Last      int64  `json:"last"`
			Prior     int64  `json:"prior"`
			Recovered int64  `json:"recovered"`
			Changed   bool   `json:"changed"`
		}
		if dec.Decode(&rows) != nil || dec.Decode(new(any)) != io.EOF || rows == nil || len(rows) > 198 {
			w.WriteHeader(502)
			return
		}
		for _, v := range rows {
			if !slices.Contains(testIDs, v.Stage) || v.Count < 1 || v.First < 1 || v.First > v.Last || v.Prior < 0 || v.Prior >= v.Last || (v.Recovered != 0 && v.Recovered <= v.Last) {
				w.WriteHeader(502)
				return
			}
			switch v.Reason {
			case "unknown", "docker", "checksum", "timeout", "missing", "assertion", "http", "exit", "snapshot", "marker", "cleanup":
			default:
				w.WriteHeader(502)
				return
			}
		}
		json.NewEncoder(w).Encode(rows)
		return
	}
	var status jobStatus
	if dec.Decode(&status) != nil || dec.Decode(new(any)) != io.EOF || status.Done < 0 || status.Done > len(testIDs) || status.Seconds < 0 {
		w.WriteHeader(502)
		return
	}
	switch status.State {
	case "running", "passed", "failed", "idle", "error", "busy":
		json.NewEncoder(w).Encode(status)
	default:
		w.WriteHeader(502)
	}
}

var learningRoute = regexp.MustCompile(`^/learn/([a-zA-Z]{1,24})/[1-9][0-9]{0,10}/(rank|target|compare|logs|none)$`)

type labRanking struct {
	Order     []string       `json:"order"`
	Model     string         `json:"model"`
	Confirmed string         `json:"confirmed"`
	Counts    map[string]int `json:"counts"`
	Scores    map[string]int `json:"scores"`
	Previous  int            `json:"previous"`
}

func (v labRanking) valid() bool {
	allowed := []string{"target", "compare", "logs"}
	if len(v.Order) != 3 || len(v.Counts) != 3 || len(v.Scores) != 3 || v.Previous < 0 || v.Previous > 1000 || (v.Model != "" && !slices.Contains(allowed, v.Model)) || (v.Confirmed != "" && v.Confirmed != "none" && v.Confirmed != v.Order[0]) {
		return false
	}
	for _, k := range allowed {
		n, ok := v.Counts[k]
		score, exists := v.Scores[k]
		if !ok || !exists || !slices.Contains(v.Order, k) || n < 0 || n > 100 || score < n || score > 4*n {
			return false
		}
	}
	return true
}
