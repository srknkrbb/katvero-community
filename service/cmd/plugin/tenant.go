// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

func customerTargets(c planningCustomer) map[string]bool {
	targets := map[string]bool{}
	for _, dc := range c.Datacenters {
		for _, rack := range dc.Racks {
			for _, d := range rack.Devices {
				for _, b := range d.Bindings {
					targets[b.Instance] = true
				}
			}
		}
	}
	return targets
}
func readTenant(dir string, org int64) (capacityPlan, bool) {
	var p capacityPlan
	if org < 2 {
		return p, false
	}
	db, e := openJournal(dir)
	if e != nil {
		return p, false
	}
	defer db.Close()
	var data string
	if db.QueryRow("SELECT rev,body FROM cabinet_plan WHERE id=1").Scan(&p.Revision, &data) != nil || json.Unmarshal([]byte(data), &p.Customers) != nil {
		return capacityPlan{}, false
	}
	migratePlan(&p)
	if !validPlan(p) {
		return capacityPlan{}, false
	}
	for _, c := range p.Customers {
		if c.GrafanaOrg == org {
			c.GrafanaOrg = 0
			p.Customers = []planningCustomer{c}
			return p, true
		}
	}
	return capacityPlan{}, false
}

type evidenceRequest struct {
	Revision  int
	Minutes   int
	Instances []string
}

func (q evidenceRequest) allowed(p capacityPlan) bool {
	if q.Revision != p.Revision || len(q.Instances) == 0 || len(q.Instances) > 128 || len(p.Customers) != 1 || (q.Minutes != 15 && q.Minutes != 60 && q.Minutes != 360 && q.Minutes != 1440) {
		return false
	}
	all := customerTargets(p.Customers[0])
	for _, id := range q.Instances {
		if !all[id] || !instanceLabel.MatchString(id) {
			return false
		}
		delete(all, id)
	}
	return true
}
func tenantRoute(w http.ResponseWriter, r *http.Request, org int64, route, dir string) {
	p, ok := readTenant(dir, org)
	if !ok {
		w.WriteHeader(403)
		return
	}
	if r.Method == "GET" {
		switch route {
		case "/reviews":
			json.NewEncoder(w).Encode(map[string]any{"role": "Viewer", "reviews": []string{}, "msp": true, "inventoryOnly": true, "tenantPlan": p})
			return
		case "/api/office/planning":
			json.NewEncoder(w).Encode(p)
			return
		}
	}
	if r.Method == "POST" && route == "/api/office/evidence" {
		var q windowRequest
		if !decodeInput(w, r, &q, 32768) || !q.allowed(p) {
			w.WriteHeader(403)
			return
		}
		result := readWindows(r.Context(), q, org)
		if current, ok := readTenant(dir, org); !ok || current.Revision != p.Revision {
			w.WriteHeader(403)
			return
		}
		json.NewEncoder(w).Encode(result)
		return
	}
	if r.Method == "POST" && route == "/api/office/remote" {
		remoteAnalysis(w, r, r.Header.Get("X-Katvero-Login"), org)
		return
	}
	// This endpoint has no data access, tools or conversation memory.
	if r.Method == "POST" && route == "/api/office/analyze" {
		serveAnalysis(w, r)
		return
	}
	w.WriteHeader(403)
}

type tenantRow struct {
	Name  string  `json:"name"`
	Value float64 `json:"value"`
	At    int64   `json:"at"`
}

var evidenceClient = &http.Client{Timeout: 8 * time.Second, Transport: &http.Transport{MaxIdleConnsPerHost: 8, IdleConnTimeout: 30 * time.Second}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func fetchCounts(ctx context.Context, loki bool, expr string, at int64, allowed map[string]bool) []tenantRow {
	endpoint := "http://metrics:8428/api/v1/query"
	if loki {
		endpoint = "http://logs:3100/loki/api/v1/query"
	}
	req, err := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	if err != nil {
		return nil
	}
	req.URL.RawQuery = url.Values{"query": {expr}, "time": {strconv.FormatInt(at, 10)}}.Encode()
	resp, err := evidenceClient.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil
	}
	var data struct {
		Status string
		Data   struct {
			ResultType string
			Result     []struct {
				Metric struct{ Instance string }
				Value  []json.RawMessage
			}
		}
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&data) != nil || data.Status != "success" || data.Data.ResultType != "vector" {
		return nil
	}
	rows := []tenantRow{}
	for _, v := range data.Data.Result {
		if !allowed[v.Metric.Instance] || len(v.Value) != 2 {
			continue
		}
		var s string
		if json.Unmarshal(v.Value[1], &s) != nil {
			return nil
		}
		n, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return nil
		}
		rows = append(rows, tenantRow{v.Metric.Instance, n, at})
	}
	return rows
}
func tenantSnapshot(ctx context.Context, q evidenceRequest, org int64) map[string]any {
	return snapshotAt(ctx, q, org, time.Now().Unix())
}

type windowRequest struct {
	evidenceRequest
	Compare bool
}

// Windows share a server timestamp. Clients cannot override the clock or selector.
func readWindows(ctx context.Context, q windowRequest, org int64) map[string]any {
	at := time.Now().Unix()
	current := snapshotAt(ctx, q.evidenceRequest, org, at)
	if q.Compare && ctx.Err() == nil {
		current["previous"] = snapshotAt(ctx, q.evidenceRequest, org, at-int64(q.Minutes)*60)
	}
	return current
}

func snapshotAt(ctx context.Context, q evidenceRequest, org, at int64) map[string]any {
	out := map[string]any{"minutes": q.Minutes, "time": at * 1000, "instances": q.Instances}
	allowed := map[string]bool{}
	parts := []string{}
	edge := 0
	for _, id := range q.Instances {
		if strings.HasPrefix(id, "kvc:") {
			edge++
		}
		allowed[id] = true
		parts = append(parts, regexp.QuoteMeta(id))
	}
	sel := "instance=~" + strconv.Quote(strings.Join(parts, "|"))
	if edge > 0 {
		label := strconv.FormatInt(org, 10)
		if edge == len(q.Instances) {
			sel += ",katvero_org=" + strconv.Quote(label)
		} else {
			sel += ",katvero_org=~" + strconv.Quote(label+"|")
		}
	} else {
		sel += `,katvero_org=""`
	}
	window := "[" + strconv.Itoa(q.Minutes) + "m]"
	up := "up{" + sel + "}"
	current := up
	if edge > 0 {
		current = "last_over_time(" + up + "[90s])"
	}
	queries := map[string]string{"up": current, "failures": "min_over_time(" + up + window + ")", "alerts": `ALERTS{alertstate="firing",` + sel + "}"}
	for k, pat := range map[string]string{"logs": "", "refused": "connection refused|econnrefused", "timeouts": "timeout|timed out", "errors": "error|failed|failure|fatal|scrape down|timeout|timed out|connection refused|econnrefused"} {
		filter := ""
		if pat != "" {
			filter = " |~ " + strconv.Quote("(?i)"+pat)
		}
		queries[k] = `sum by (instance) (count_over_time({job="katvero",` + sel + "}" + filter + " " + window + "))"
	}
	systemIDs := map[string]bool{}
	var names []string
	for _, id := range q.Instances {
		if !strings.HasPrefix(id, "kvc:") || !edgeOwner(id, org) {
			continue
		}
		host := strings.Join(strings.SplitN(id, ":", 4)[:3], ":") + ":system"
		if !systemIDs[host] {
			names = append(names, regexp.QuoteMeta(host))
			systemIDs[host] = true
		}
	}
	if len(names) > 0 {
		selector := `{job="katvero_collector",katvero_org="` + strconv.FormatInt(org, 10) + `",instance=~` + strconv.Quote(strings.Join(names, "|")) + "}"
		queries["cpu"] = "100 * rate(katvero_cpu_busy_ticks" + selector + "[90s]) / rate(katvero_cpu_total_ticks" + selector + "[90s])"
		queries["memory"] = "last_over_time(katvero_memory_available_bytes" + selector + "[90s]) / 1048576"
		app := strings.TrimSuffix(selector, "}") + `,source="application"}`
		queries["events"] = "sum by (instance) (count_over_time(" + app + " " + window + "))"
		queries["appErrors"] = "sum by (instance) (count_over_time(" + app + ` | json | level=~"error|critical" or status=~"[45][0-9][0-9]" ` + window + "))"
	}
	out["expressions"] = queries
	var mu sync.Mutex
	var wg sync.WaitGroup
	for key, expr := range queries {
		wg.Add(1)
		go func(k, s string) {
			defer wg.Done()
			permitted := allowed
			if k == "cpu" || k == "memory" || k == "events" || k == "appErrors" {
				permitted = systemIDs
			}
			rows := fetchCounts(ctx, k != "up" && k != "failures" && k != "alerts" && k != "cpu" && k != "memory", s, at, permitted)
			mu.Lock()
			out[k] = rows
			mu.Unlock()
		}(key, expr)
	}
	wg.Wait()
	return out
}

// Organization 1 operators may inspect one mapped customer at a time.
func operatorEvidence(w http.ResponseWriter, r *http.Request, dir string) {
	var q windowRequest
	if r.Method != "POST" || !decodeInput(w, r, &q, 32768) || len(q.Instances) == 0 {
		w.WriteHeader(400)
		return
	}
	parts := strings.Split(q.Instances[0], ":")
	if len(parts) != 5 || parts[0] != "kvc" {
		w.WriteHeader(403)
		return
	}
	org, e := strconv.ParseInt(parts[1], 10, 64)
	p, ok := readTenant(dir, org)
	if e != nil || !ok || !q.allowed(p) {
		w.WriteHeader(403)
		return
	}
	result := readWindows(r.Context(), q, org)
	if current, ok := readTenant(dir, org); !ok || current.Revision != p.Revision {
		w.WriteHeader(403)
		return
	}
	json.NewEncoder(w).Encode(result)
}
