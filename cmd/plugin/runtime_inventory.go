package main

import (
	"context"
	"net/netip"
	"regexp"
	"slices"
)

var workloadID = regexp.MustCompile(`^(docker|server|switch)-[a-f0-9]{24}$`)
var runtimeName = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)
var declaredPort = regexp.MustCompile(`^[0-9]{1,5}/(tcp|udp)$`)

type workload struct {
	Device, Target, Health string
	Address                netip.Addr
	Ports                  []string
}

func (c labCatalog) validWorkloads() bool {
	seen := map[string]bool{}
	if len(c.Workloads) > 32 {
		return false
	}
	for _, v := range c.Workloads {
		if nativeID.MatchString(v.Target) || !workloadID.MatchString(v.Target) || seen[v.Target] || !runtimeName.MatchString(v.Device) || !c.Prefix.Contains(v.Address) || v.Address == c.Runner || v.Address == c.Loki || len(v.Ports) > 8 || !slices.Contains([]string{"healthy", "unhealthy", "starting", "none"}, v.Health) {
			return false
		}
		for _, port := range v.Ports {
			if !declaredPort.MatchString(port) {
				return false
			}
		}
		seen[v.Target] = true
	}
	return true
}
func (c labCatalog) covers(address netip.Addr, n networkPlan) bool {
	prefix, err := netip.ParsePrefix(n.Prefix)
	return n.Site == "lab" && err == nil && prefix == prefix.Masked() && prefix.Bits() >= c.Prefix.Bits() && c.Prefix.Contains(prefix.Addr()) && prefix.Contains(address)
}

func (w *labCollector) workloadRows(ctx context.Context, org int64, c labCatalog, plan monitorPlan, selected networkPlan, login string, result *labInventory) int {
	result.FeedError = c.FeedError
	rows := c.Workloads
	if c.FeedError {
		rows = nil
	}
	rows = slices.Concat(rows, c.Native)
	for _, v := range rows {
		covers := c.covers
		if nativeID.MatchString(v.Target) {
			covers = c.nativeCovers
		}
		if !slices.ContainsFunc(plan.Networks, func(n networkPlan) bool { return covers(v.Address, n) }) {
			continue
		}
		row, err := w.read(ctx, org, v.Target)
		if err != nil {
			return 503
		}
		if v.Health == "healthy" && row.Bound && !row.Enabled && row.State != "stopped" && covers(v.Address, selected) {
			if code := w.apply(ctx, org, v.Target, "discover", login, row.Version); code != 200 {
				return code
			}
			row, err = w.read(ctx, org, v.Target)
			if err != nil {
				return 503
			}
		}
		if v.Health == "none" {
			row.Bound = false
		}
		result.Items = append(result.Items, discoveryItem{Device: v.Device, Address: v.Address.String(), Health: v.Health, Ports: v.Ports, watchRow: row})
	}
	return 200
}

// Only previously enrolled workload identities are eligible for recurring checks.
func (w *labCollector) workloadTargets(ctx context.Context, org int64) ([]string, error) {
	rows, err := w.db.QueryContext(ctx, "SELECT target FROM watch_state WHERE org=? AND (target LIKE 'docker-%' OR target LIKE 'server-%' OR target LIKE 'switch-%') ORDER BY target", org)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []string
	for rows.Next() {
		var target string
		if err := rows.Scan(&target); err != nil {
			return nil, err
		}
		if workloadID.MatchString(target) {
			list = append(list, target)
		}
	}
	return list, rows.Err()
}
