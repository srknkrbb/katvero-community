package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type labEvidenceTransport string

func (s labEvidenceTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(s)))}, nil
}
func TestScopedTelemetry(t *testing.T) {
	old := evidenceHTTP
	defer func() { evidenceHTTP = old }()
	for _, route := range []string{"telemetry-abcdef1234567890abcd-10", "telemetry-abcd-15", "telemetry-abcdef1234567890abcd-15?customer=2"} {
		if evidencePath.MatchString(route) {
			t.Fatal("unexpected scope")
		}
	}
	data := evidenceResponse{ID: "abcdef1234567890abcd", At: 100, Site: "primary", Org: 1}
	ctx := context.Background()
	line := `{"metric": {"asset": "abcdef1234567890abcd", "site": "primary", "org": "1", "kind": "cpu"}, "timestamps": [100000], "values": [83]}`
	for _, s := range []string{strings.Replace(line, "primary", "drc", 1), strings.Replace(line, "100", "101", 1), strings.Replace(line, "83", "105", 1)} {
		evidenceHTTP = &http.Client{Transport: labEvidenceTransport(s)}
		data.metrics(ctx, "", 0)
		if data.MetricsOK {
			t.Fatal("accepted mismatched record")
		}
	}
	evidenceHTTP = &http.Client{Transport: labEvidenceTransport(line)}
	data.metrics(ctx, "", 0)
	if !data.MetricsOK || data.Metrics["cpu"][0].Value != 83 {
		t.Fatal("missing measurement")
	}
	logs := `{"status": "success", "data": {"result": [{"stream": {"asset": "abcdef1234567890abcd", "site": "primary", "org": "1", "kind": "cpu"}, "values": [["99000000000", "info heartbeat"], ["99000000000", "info unrelated"], ["99000000000", "warn queue_high arbitrary"]]}]}}`
	evidenceHTTP = &http.Client{Transport: labEvidenceTransport(logs)}
	data.logs(ctx, "", 0)
	if !data.LogsOK || len(data.Logs) != 1 || data.Logs[0].Code != "heartbeat" {
		t.Fatal("log allowlist failed")
	}
}
