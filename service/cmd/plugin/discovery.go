// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/netip"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type networkScope struct{ CIDR, Collector string }

func validNetworks(c planningCustomer) bool {
	if len(c.Networks) > 64 || (c.Interval != 0 && c.Interval != 15 && c.Interval != 60 && c.Interval != 360) {
		return false
	}
	for i, n := range c.Networks {
		p, e := netip.ParsePrefix(n.CIDR)
		if e != nil || !p.Addr().Is4() || !p.Addr().IsPrivate() || p != p.Masked() || p.String() != n.CIDR || (n.Collector != "" && (!collectorName.MatchString(n.Collector) || c.GrafanaOrg < 2)) {
			return false
		}
		ok := false
		for _, block := range []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"} {
			group := netip.MustParsePrefix(block)
			if group.Contains(p.Addr()) && p.Bits() >= group.Bits() {
				ok = true
			}
		}
		if !ok {
			return false
		}
		for _, b := range c.Networks[:i] {
			if (b.Collector == "" || n.Collector == "" || n.Collector == b.Collector) && p.Overlaps(netip.MustParsePrefix(b.CIDR)) {
				return false
			}
		}
	}
	return true
}

type foundTarget struct {
	Instance, Endpoint, Collector, Subnet, Status string
	Linked                                        bool
}
type discoveryResult struct {
	At      int64
	Items   []foundTarget
	Problem string
}
type discoveryQuery struct {
	Customer string
	Revision int
	Run      bool
}

var discoveryMu sync.Mutex

func candidates(c planningCustomer, entries []enrollmentRecord) []foundTarget {
	linked := customerTargets(c)
	byID := map[string]foundTarget{}
	add := func(id, endpoint, source string) {
		ap, e := netip.ParseAddrPort(endpoint)
		if e != nil || ap.Port() == 0 || ap.String() != endpoint {
			return
		}
		for _, s := range c.Networks {
			p, e := netip.ParsePrefix(s.CIDR)
			if e == nil && (s.Collector == "" || s.Collector == source) && p.Contains(ap.Addr()) {
				byID[id] = foundTarget{id, endpoint, source, s.CIDR, "No recent sample", linked[id]}
			}
		}
	}
	for id := range linked {
		if !strings.HasPrefix(id, "kvc:") {
			add(id, id, "")
		}
	}
	for _, r := range entries {
		if c.GrafanaOrg < 2 || r.Org != c.GrafanaOrg || r.Revoked || r.CodeHash != "" || !r.valid() {
			continue
		}
		for _, t := range r.Targets {
			add(fmt.Sprintf("kvc:%d:%s:%s", r.Org, r.Name, t), t, r.Name)
		}
	}
	items := []foundTarget{}
	for _, row := range byID {
		items = append(items, row)
	}
	sort.Slice(items, func(i, j int) bool { return items[i].Instance < items[j].Instance })
	return items
}
func loadDiscoveryPlan(dir string) (capacityPlan, bool) {
	db, e := openJournal(dir)
	if e != nil {
		return capacityPlan{}, false
	}
	defer db.Close()
	var p capacityPlan
	var data string
	if db.QueryRow("SELECT rev,body FROM cabinet_plan WHERE id=1").Scan(&p.Revision, &data) != nil || json.Unmarshal([]byte(data), &p.Customers) != nil {
		return p, false
	}
	migratePlan(&p)
	return p, validPlan(p)
}
func discovery(ctx context.Context, dir string, c planningCustomer, run, scheduled bool) (discoveryResult, error) {
	discoveryMu.Lock()
	defer discoveryMu.Unlock()
	var entries []enrollmentRecord
	var out discoveryResult
	raw, e := os.ReadFile("/registry/clients.json")
	if e == nil {
		if e = json.Unmarshal(raw, &entries); e != nil {
			return out, e
		}
	} else if !os.IsNotExist(e) {
		return out, e
	}
	rows := candidates(c, entries)
	bytes, _ := json.Marshal([]any{c.Name, c.GrafanaOrg, c.Networks, rows})
	scope := digest(bytes)
	db, e := openJournal(dir)
	if e != nil {
		return out, e
	}
	defer db.Close()
	if _, e = db.Exec("CREATE TABLE IF NOT EXISTS discovery_history(scope TEXT PRIMARY KEY,stamp INTEGER,body TEXT)"); e != nil {
		return out, e
	}
	var body string
	if db.QueryRow("SELECT body FROM discovery_history WHERE scope=?", scope).Scan(&body) == nil {
		if e = json.Unmarshal([]byte(body), &out); e != nil {
			return out, e
		}
	}
	now := time.Now().Unix()
	if !run || scheduled && (c.Interval == 0 || now-out.At < int64(c.Interval)*60) {
		return out, nil
	}
	if len(c.Networks) == 0 {
		return out, fmt.Errorf("missing scope")
	}
	out = discoveryResult{At: now, Items: rows}
	if len(rows) > 512 {
		out.Items = nil
		out.Problem = "Narrow the network selection to 512 endpoints or fewer."
	} else {
		for i := 0; i < len(rows); {
			end := min(i+32, len(rows))
			for k := i + 1; k < end; k++ {
				if (rows[k].Collector == "") != (rows[i].Collector == "") {
					end = k
					break
				}
			}
			ids := []string{}
			allowed := map[string]bool{}
			for _, r := range rows[i:end] {
				ids = append(ids, regexp.QuoteMeta(r.Instance))
				allowed[r.Instance] = true
			}
			start := i
			label := ""
			if rows[i].Collector != "" {
				label = strconv.FormatInt(c.GrafanaOrg, 10)
			}
			i = end
			expr := `last_over_time(up{instance=~` + strconv.Quote(strings.Join(ids, "|")) + `,katvero_org="` + label + `"}[90s])`
			up := fetchCounts(ctx, false, expr, now, allowed)
			if up == nil {
				out.Problem = "Metrics unavailable. Coverage is incomplete."
				continue
			}
			for _, v := range up {
				for k := start; k < end; k++ {
					if rows[k].Instance == v.Name {
						rows[k].Status = "Down"
						if v.Value == 1 {
							rows[k].Status = "Up"
						}
					}
				}
			}
		}
	}
	encoded, _ := json.Marshal(out)
	_, e = db.Exec("INSERT OR REPLACE INTO discovery_history VALUES(?,?,?)", scope, now, string(encoded))
	if e == nil {
		_, _ = db.Exec("DELETE FROM discovery_history WHERE stamp<?", now-30*86400)
	}
	return out, e
}
func serveDiscovery(w http.ResponseWriter, r *http.Request, dir string) {
	var q discoveryQuery
	if r.Method != "POST" || !decodeInput(w, r, &q, 2048) {
		w.WriteHeader(400)
		return
	}
	p, ok := loadDiscoveryPlan(dir)
	if !ok || p.Revision != q.Revision {
		w.WriteHeader(409)
		return
	}
	for _, c := range p.Customers {
		if c.Name == q.Customer {
			if q.Run && len(c.Networks) == 0 {
				w.WriteHeader(400)
				return
			}
			result, e := discovery(r.Context(), dir, c, q.Run, false)
			if e != nil {
				w.WriteHeader(503)
				return
			}
			if latest, ok := loadDiscoveryPlan(dir); !ok || latest.Revision != p.Revision {
				w.WriteHeader(409)
				return
			}
			json.NewEncoder(w).Encode(result)
			return
		}
	}
	w.WriteHeader(403)
}
func scheduledDiscovery(dir string) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		p, ok := loadDiscoveryPlan(dir)
		if !ok {
			continue
		}
		for _, c := range p.Customers {
			if c.Interval != 0 && len(c.Networks) > 0 {
				ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
				if _, e := discovery(ctx, dir, c, true, true); e != nil {
					println("Scheduled discovery failed")
				}
				cancel()
			}
		}
	}
}
