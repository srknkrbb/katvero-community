package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

type healthResult struct {
	Service  string `json:"service"`
	Status   string `json:"status"`
	Attempts int    `json:"attempts"`
	MS       int64  `json:"ms"`
}

type labProbe struct{ service, socket, path string }

func labPlan(d settingsDraft) []labProbe {
	proxy := "/api/datasources/proxy/uid/"
	plan := []labProbe{
		{"grafana", "grafana", "/api/health"},
		{"metrics", "grafana", proxy + d.Metrics + "/api/v1/query?query=vector%281%29"},
		{"logs", "grafana", proxy + d.Logs + "/loki/api/v1/query?query=vector%281%29"},
	}
	if d.Enrich {
		for _, id := range d.Providers {
			plan = append(plan, labProbe{id, id, "/health"})
		}
	}
	return plan
}

func serviceReady(service string, body []byte) bool {
	var response struct {
		Database string
		Status   string
		Data     struct {
			ResultType string
			Result     []struct{ Value []json.RawMessage }
		}
	}
	if json.Unmarshal(body, &response) != nil {
		return false
	}
	switch service {
	case "grafana":
		return response.Database == "ok"
	case "logs", "metrics":
		data := response.Data
		if response.Status != "success" || data.ResultType != "vector" || len(data.Result) != 1 || len(data.Result[0].Value) != 2 {
			return false
		}
		var val string
		return json.Unmarshal(data.Result[0].Value[1], &val) == nil && val == "1"
	default:
		return response.Status == "ok"
	}
}

// Use only dedicated lab Unix sockets. No DNS, proxy environment, redirects,
// production clients, tenant-supplied hosts, credentials or inference calls.
func (p *Plugin) checkService(ctx context.Context, org int64, probe labProbe) healthResult {
	result := healthResult{Service: probe.service, Status: "unconfigured"}
	if !filepath.IsAbs(p.labDir) {
		return result
	}
	addr := filepath.Join(p.labDir, strconv.FormatInt(org, 10), probe.socket+".sock")
	return probeSocket(ctx, addr, probe)
}
func probeSocket(ctx context.Context, addr string, probe labProbe) healthResult {
	result := healthResult{Service: probe.service, Status: "unconfigured"}
	tr := &http.Transport{DisableKeepAlives: true, MaxResponseHeaderBytes: 8192,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", addr)
		}}
	client := http.Client{Transport: tr, Timeout: 350 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	start := time.Now()
	for i := 1; i <= 2; i++ {
		if i > 1 {
			select {
			case <-ctx.Done():
				result.Status = "timeout"
				return result
			case <-time.After(50 * time.Millisecond):
			}
		}
		result.Attempts = i
		result.Status = "unreachable"
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://lab"+probe.path, nil)
		if err != nil {
			result.Status = "invalid"
			break
		}
		resp, err := client.Do(req)
		if err == nil {
			body, readErr := io.ReadAll(io.LimitReader(resp.Body, 16385))
			resp.Body.Close()
			err = readErr
			if err == nil {
				switch {
				case resp.StatusCode != 200:
					result.Status = "http"
				case len(body) > 16384 || !serviceReady(probe.service, body):
					result.Status = "invalid"
				default:
					result.Status = "ok"
				}
			}
		}
		if errors.Is(err, context.DeadlineExceeded) {
			result.Status = "timeout"
		}
		if result.Status == "ok" {
			break
		}
	}
	result.MS = time.Since(start).Milliseconds()
	return result
}

func (p *Plugin) labChecks(ctx context.Context, org int64, d settingsDraft) []healthResult {
	if managementLab() {
		return workspaceHealth(ctx, d)
	}
	plan := labPlan(d)
	checks := make([]healthResult, len(plan))
	var wg sync.WaitGroup
	for i, probe := range plan {
		wg.Go(func() { checks[i] = p.checkService(ctx, org, probe) })
	}
	wg.Wait()
	return checks
}

func healthy(checks []healthResult) bool {
	if len(checks) == 0 {
		return false
	}
	for _, c := range checks {
		if c.Status != "ok" {
			return false
		}
	}
	return true
}
