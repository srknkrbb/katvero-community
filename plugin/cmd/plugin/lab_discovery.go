package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"slices"
	"time"
)

// The agent publishes Docker DNS and local daemon identities. No address
// returned by the agent or supplied by the operator becomes a dial target.
type labCatalog struct {
	Org          int64
	Runner, Loki netip.Addr
	Prefix       netip.Prefix
	Services     []string
	Workloads    []workload
	Native       []workload `json:"-"`
	FeedError    bool
}
type discoveryItem struct {
	Device, Address string
	Ports           []string
	Health          string
	watchRow
}
type labInventory struct {
	Prefix       string
	NativePrefix string
	NativeError  bool
	Items        []discoveryItem
	FeedError    bool
}

func (c labCatalog) valid(org int64) bool {
	if c.Org != org || !c.Prefix.IsValid() || c.Prefix.Masked() != c.Prefix || !c.Prefix.Addr().Is4() || !c.Prefix.Addr().IsPrivate() || c.Runner == c.Loki || !c.Runner.IsPrivate() || !c.Loki.IsPrivate() || !c.Prefix.Contains(c.Runner) || !c.Prefix.Contains(c.Loki) || len(c.Services) > len(activeTargets) || !slices.Contains(c.Services, "node") {
		return false
	}
	for i, t := range c.Services {
		if !slices.Contains(activeTargets, t) || slices.Contains(c.Services[:i], t) {
			return false
		}
	}
	return c.validWorkloads()
}

func (w *labCollector) catalog(ctx context.Context, org int64) (labCatalog, error) {
	var c labCatalog
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	token := w.vault[vaultField(org, "docker")]
	if len(token) != 64 {
		return c, fmt.Errorf("agent unavailable")
	}
	req, err := http.NewRequestWithContext(ctx, "POST", fmt.Sprintf("https://runner:19443/%d/catalog", org), nil)
	if err != nil {
		return c, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := w.client.Do(req)
	if err != nil {
		return c, err
	}
	defer res.Body.Close()
	d := json.NewDecoder(io.LimitReader(res.Body, 32768))
	d.DisallowUnknownFields()
	if res.StatusCode != 200 || d.Decode(&c) != nil || d.Decode(new(any)) != io.EOF || !c.valid(org) {
		return c, fmt.Errorf("invalid lab catalog")
	}
	return c, nil
}

func (c labCatalog) matches(target string, scope networkPlan) bool {
	return c.covers(c.address(target), scope) && slices.Contains(c.Services, target)
}
func (c labCatalog) address(target string) netip.Addr {
	if target == "loki" {
		return c.Loki
	}
	return c.Runner
}

func (w *labCollector) inventory(ctx context.Context, org int64, plan monitorPlan, cmd planChange, login string) (*labInventory, int) {
	enroll := cmd.Action == "discover"
	selected := networkPlan{cmd.Site, cmd.Prefix}
	if enroll && (cmd.Version != plan.Version || cmd.Name != "" || cmd.Kind != "" || (selected.Site != "lab" && selected.Site != "native") || !slices.Contains(plan.Networks, selected)) {
		return nil, 409
	}
	c, err := w.catalog(ctx, org)
	if err != nil {
		return nil, 503
	}
	result := &labInventory{Prefix: c.Prefix.String(), Items: []discoveryItem{}}
	if len(w.vault[vaultField(org, "native")]) == 64 {
		result.NativePrefix = c.nativePrefix().String()
		if slices.ContainsFunc(plan.Networks, func(n networkPlan) bool { return n.Site == "native" }) {
			c.Native, err = w.nativeCatalog(ctx, c)
			result.NativeError = err != nil
			if err != nil && selected.Site == "native" {
				return nil, 503
			}
		}
	}
	for _, target := range c.Services {
		if !slices.ContainsFunc(plan.Networks, func(n networkPlan) bool { return c.matches(target, n) }) {
			continue
		}
		row, err := w.read(ctx, org, target)
		if err != nil {
			return nil, 503
		}
		// Rediscovery never overrides a stop or changes an active subscription.
		if enroll && c.matches(target, selected) && row.Bound && !row.Enabled && row.State != "stopped" {
			if status := w.apply(ctx, org, target, "discover", login, row.Version); status != 200 {
				return nil, status
			}
			row, err = w.read(ctx, org, target)
			if err != nil {
				return nil, 503
			}
		}
		device := "runner"
		if target == "loki" {
			device = "loki"
		}
		result.Items = append(result.Items, discoveryItem{Device: device, Address: c.address(target).String(), watchRow: row})
	}
	return result, w.workloadRows(ctx, org, c, plan, selected, login, result)
}
