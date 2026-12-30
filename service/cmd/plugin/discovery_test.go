package main

import (
	"strings"
	"testing"
)

func TestCustomerDiscovery(t *testing.T) {
	c := planningCustomer{Name: "Amber", GrafanaOrg: 3, Networks: []networkScope{{"192.168.1.0/24", "branch"}}, Interval: 15}
	if !validNetworks(c) {
		t.Fatal("valid network")
	}
	for _, net := range []string{"192.168.1.1/24", "8.8.8.0/24", "10.0.0.0/7", "0.0.0.0/0", "192.168.1.0/26", "::/0"} {
		bad := c
		bad.Networks = append(bad.Networks, networkScope{net, ""})
		if validNetworks(bad) {
			t.Fatal(net)
		}
	}
	x := enrollmentRecord{Org: 3, Name: "branch", Targets: []string{"192.168.1.10:8080", "192.168.3.10:80"}, Pin: strings.Repeat("a", 64)}
	y := x
	y.Org = 4
	z := x
	z.Name = "second"
	rows := candidates(c, []enrollmentRecord{x, y, z})
	if len(rows) != 1 || rows[0].Instance != "kvc:3:branch:192.168.1.10:8080" {
		t.Fatal(rows)
	}
	x.Revoked = true
	if len(candidates(c, []enrollmentRecord{x, y})) != 0 {
		t.Fatal("revoked")
	}
}
