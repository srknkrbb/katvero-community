// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

type historyProbe struct{ t *testing.T }

func (probe historyProbe) RoundTrip(r *http.Request) (*http.Response, error) {
	q := r.URL.Query()
	if !strings.Contains(q.Get("query"), "one") || !strings.Contains(q.Get("query"), "katvero_org") {
		probe.t.Error("missing scope")
	}
	body := `{"status":"success","data":{"resultType":"vector","result":[{"metric":{"instance":"one"},"value":[1,"` + q.Get("time") + `"]},{"metric":{"instance":"other"},"value":[1,"99"]}]}}`
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
}
func TestWindows(t *testing.T) {
	old := evidenceClient
	defer func() { evidenceClient = old }()
	evidenceClient = &http.Client{Transport: historyProbe{t}}
	var q windowRequest
	if json.Unmarshal([]byte(`{"Revision":1,"Minutes":15,"Instances":["one"],"Compare":true}`), &q) != nil || q.Minutes != 15 {
		t.Fatal("invalid window")
	}
	now := readWindows(context.Background(), q, 2)
	prior := now["previous"].(map[string]any)
	if now["time"].(int64)-prior["time"].(int64) != 900000 {
		t.Fatal("window drift")
	}
	for _, result := range []map[string]any{prior, now} {
		for _, key := range []string{"logs", "up", "errors", "failures"} {
			rows := result[key].([]tenantRow)
			if len(rows) != 1 || rows[0].Value != float64(result["time"].(int64)/1000) {
				t.Fatal("unexpected scope or timestamp")
			}
		}
	}
	q.Compare = false
	if readWindows(context.Background(), q, 2)["previous"] != nil {
		t.Fatal("unexpected historical read")
	}
}
