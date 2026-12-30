package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"time"
)

var nativeID = regexp.MustCompile(`^(server|switch)-[a-f0-9]{24}$`)

func (c labCatalog) nativePrefix() netip.Prefix {
	switch c.Org {
	case 1:
		return netip.MustParsePrefix("192.0.2.0/24")
	case 2:
		return netip.MustParsePrefix("198.51.100.0/24")
	}
	return netip.Prefix{}
}
func (c labCatalog) nativeCovers(addr netip.Addr, scope networkPlan) bool {
	prefix, err := netip.ParsePrefix(scope.Prefix)
	return scope.Site == "native" && err == nil && prefix == prefix.Masked() && prefix.Bits() >= 24 && c.nativePrefix().Contains(prefix.Addr()) && prefix.Contains(addr)
}

func (c labCatalog) validNative(rows []workload) bool {
	if len(rows) > 32 {
		return false
	}
	ids := map[string]bool{}
	addresses := map[netip.Addr]bool{}
	for _, row := range rows {
		if !nativeID.MatchString(row.Target) || !runtimeName.MatchString(row.Device) || ids[row.Target] || addresses[row.Address] || !c.nativePrefix().Contains(row.Address) || !slices.Contains([]string{"healthy", "unhealthy"}, row.Health) || len(row.Ports) > 8 {
			return false
		}
		for _, p := range row.Ports {
			if !declaredPort.MatchString(p) {
				return false
			}
		}
		ids[row.Target] = true
		addresses[row.Address] = true
	}
	return true
}

func (w *labCollector) nativeCatalog(ctx context.Context, c labCatalog) ([]workload, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", fmt.Sprintf("https://runner:19443/%d/native", c.Org), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+w.vault[vaultField(c.Org, "native")])
	res, err := w.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var rows []workload
	d := json.NewDecoder(io.LimitReader(res.Body, 32768))
	d.DisallowUnknownFields()
	if res.StatusCode != 200 || d.Decode(&rows) != nil || d.Decode(new(any)) != io.EOF || !c.validNative(rows) {
		return nil, fmt.Errorf("invalid native inventory")
	}
	return rows, nil
}
