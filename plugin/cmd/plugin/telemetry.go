package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Only the isolated compose fixture mounts this marker. No user-supplied URLs or queries.
func evidenceLab() bool {
	b, e := os.ReadFile("/run/katvero-telemetry-lab")
	return e == nil && string(b) == "synthetic-v1"
}

var evidencePath = regexp.MustCompile("^telemetry-([a-f0-9]{20})-(15|60)$")
var evidenceHTTP = &http.Client{Transport: &http.Transport{MaxConnsPerHost: 4, IdleConnTimeout: 30 * time.Second}, Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

type telemetryPoint struct {
	At    int64
	Value float64
}
type logEvent struct {
	At          int64
	Level, Code string
}
type evidenceResponse struct {
	Org, Revision, At int64
	ID, Site          string
	Metrics           map[string][]telemetryPoint
	Logs              []logEvent
	MetricsOK, LogsOK bool
}

func loadEvidence(ctx context.Context, path string, v any) bool {
	req, e := http.NewRequestWithContext(ctx, "GET", path, nil)
	if e != nil {
		return false
	}
	res, e := evidenceHTTP.Do(req)
	if e != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return false
	}
	b, e := io.ReadAll(io.LimitReader(res.Body, 262145))
	return e == nil && len(b) <= 262144 && json.Unmarshal(b, v) == nil
}
func (r *evidenceResponse) matches(l map[string]string) bool {
	return l["org"] == strconv.FormatInt(r.Org, 10) && l["asset"] == r.ID && l["site"] == r.Site
}
func (r *evidenceResponse) metrics(ctx context.Context, labels string, start int64) {
	q := url.Values{"match[]": {"katvero_lab_percent{" + labels + "}"}, "start": {strconv.FormatInt(start, 10)}, "end": {strconv.FormatInt(r.At, 10)}}
	req, e := http.NewRequestWithContext(ctx, "GET", "http://metrics:8428/api/v1/export?"+q.Encode(), nil)
	if e != nil {
		return
	}
	res, e := evidenceHTTP.Do(req)
	if e != nil {
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return
	}
	limited := &io.LimitedReader{R: res.Body, N: 262145}
	dec := json.NewDecoder(limited)
	out := map[string][]telemetryPoint{}
	for {
		var series struct {
			Metric     map[string]string
			Values     []float64
			Timestamps []int64
		}
		err := dec.Decode(&series)
		if err == io.EOF {
			break
		}
		if err != nil || len(series.Values) != len(series.Timestamps) || !r.matches(series.Metric) {
			return
		}
		k := series.Metric["kind"]
		if k != "cpu" && k != "memory" && k != "disk" {
			return
		}
		for i, v := range series.Values {
			ts := series.Timestamps[i] / 1000
			if ts < start || ts > r.At || v < 0 || v > 100 || len(out[k]) >= 120 {
				return
			}
			out[k] = append(out[k], telemetryPoint{ts, v})
		}
	}
	if limited.N <= 0 {
		return
	}
	for _, samples := range out {
		sort.Slice(samples, func(i, j int) bool { return samples[i].At < samples[j].At })
	}
	r.Metrics = out
	r.MetricsOK = true
}
func (r *evidenceResponse) logs(ctx context.Context, labels string, start int64) {
	var body struct {
		Status string
		Data   struct {
			Result []struct {
				Stream map[string]string
				Values [][]string
			}
		}
	}
	q := url.Values{"query": {"{job=\"katvero_lab\"," + labels + "}"}, "start": {strconv.FormatInt(start, 10) + "000000000"}, "end": {strconv.FormatInt(r.At, 10) + "000000000"}, "limit": {"50"}, "direction": {"backward"}}
	if !loadEvidence(ctx, "http://logs:3100/loki/api/v1/query_range?"+q.Encode(), &body) || body.Status != "success" {
		return
	}
	out := []logEvent{}
	for _, s := range body.Data.Result {
		if !r.matches(s.Stream) {
			return
		}
		for _, pair := range s.Values {
			if len(pair) != 2 {
				return
			}
			ns, e := strconv.ParseInt(pair[0], 10, 64)
			ts := ns / 1e9
			if e != nil || ts < start || ts > r.At {
				return
			}
			level, code, ok := strings.Cut(pair[1], " ")
			if !ok || (level != "info" && level != "warn" && level != "error") {
				continue
			}
			switch code {
			case "heartbeat", "delivery_retry", "service_recovered", "queue_high":
				out = append(out, logEvent{ts, level, code})
			}
		}
	}
	r.Logs = out
	r.LogsOK = true
}
func serveTelemetry(ctx context.Context, w http.ResponseWriter, tx *sql.Tx, org, synced int64, path string) {
	m := evidencePath.FindStringSubmatch(path)
	if m == nil || !evidenceLab() {
		w.WriteHeader(403)
		return
	}
	r := evidenceResponse{Org: org, ID: m[1], At: time.Now().Unix()}
	err := tx.QueryRowContext(ctx, "SELECT site,last_seen FROM katvero_assets WHERE id=?", r.ID).Scan(&r.Site, &r.Revision)
	if errors.Is(err, sql.ErrNoRows) {
		w.WriteHeader(404)
		return
	}
	if err != nil || tx.Commit() != nil || (r.Site != "primary" && r.Site != "drc") || synced < r.At-15 || synced > r.At+60 || r.Revision < r.At-1800 || r.Revision > r.At+60 {
		w.WriteHeader(503)
		return
	}
	minutes, _ := strconv.Atoi(m[2])
	start := r.At - int64(minutes*60)
	labels := "org=\"" + strconv.FormatInt(org, 10) + "\",site=\"" + r.Site + "\",asset=\"" + r.ID + "\""
	done := make(chan struct{})
	go func() { defer close(done); r.metrics(ctx, labels, start) }()
	r.logs(ctx, labels, start)
	<-done
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(r)
}
