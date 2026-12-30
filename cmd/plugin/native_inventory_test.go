package main

import (
	"net/netip"
	"strings"
	"testing"
)

func TestNativeInventoryBoundaries(t *testing.T) {
	c := labCatalog{Org: 1}
	endpoint := workload{Target: "server-" + strings.Repeat("a", 24), Address: netip.MustParseAddr("192.0.2.10"), Device: "web", Health: "healthy", Ports: []string{"8080/tcp"}}
	sw := workload{Target: "switch-" + strings.Repeat("a", 24), Address: netip.MustParseAddr("192.0.2.1"), Device: "sw", Health: "healthy"}
	if !c.validNative([]workload{endpoint, sw}) || c.validNative([]workload{endpoint, endpoint}) || (labCatalog{Org: 2}).validNative([]workload{endpoint}) {
		t.Fatal("native tenant validation")
	}
	if vaultField(1, endpoint.Target) != "watch1server" || vaultField(1, sw.Target) != "watch1switch" || vaultField(1, sw.Target) == vaultField(2, sw.Target) {
		t.Fatal("role mismatch")
	}
	narrow := networkPlan{"native", "192.0.2.1/32"}
	if c.nativeCovers(endpoint.Address, narrow) || !c.nativeCovers(sw.Address, narrow) {
		t.Fatal("host scope")
	}
	for _, scope := range []networkPlan{{"native", "192.0.2.0/23"}, {"lab", "192.0.2.0/24"}, {"native", "198.51.100.0/24"}, {"primary", "192.0.2.0/24"}} {
		if c.nativeCovers(sw.Address, scope) {
			t.Error("invalid scope accepted")
		}
	}
	endpoint.Target = "docker-" + strings.Repeat("b", 24)
	if c.validNative([]workload{endpoint}) {
		t.Fatal("docker role accepted")
	}
	c.Prefix = c.nativePrefix()
	c.Workloads = []workload{sw}
	if c.validWorkloads() {
		t.Fatal("native role accepted in docker feed")
	}
}
