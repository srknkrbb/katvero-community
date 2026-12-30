package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestWorkloadIdentity(t *testing.T) {
	id := "docker-" + strings.Repeat("a", 24)
	c := labCatalog{Org: 1, Prefix: netip.MustParsePrefix("172.20.0.0/16"), Runner: netip.MustParseAddr("172.20.0.2"), Loki: netip.MustParseAddr("172.20.0.3"), Services: []string{"node"}}
	valid := workload{Device: "new-web", Address: netip.MustParseAddr("172.20.0.10"), Health: "healthy", Target: id, Ports: []string{"8080/tcp"}}
	c.Workloads = []workload{valid}
	if !c.valid(1) || vaultField(1, id) != vaultField(1, "docker") || vaultField(2, id) == vaultField(1, id) {
		t.Fatal("invalid tenant binding")
	}
	for _, kind := range []string{"address", "name", "id", "port", "status", "duplicate", "shared"} {
		item := valid
		switch kind {
		case "address":
			item.Address = netip.MustParseAddr("172.21.0.2")
		case "name":
			item.Device = "../name"
		case "id":
			item.Target = "ssh"
		case "port":
			item.Ports = []string{"invalid"}
		case "status":
			item.Health = "ok"
		case "shared":
			item.Address = c.Loki
		}
		c.Workloads = []workload{item}
		if kind == "duplicate" {
			c.Workloads = append(c.Workloads, item)
		}
		if c.valid(1) {
			t.Error(kind)
		}
	}
}

func TestNoAutomaticWorkloadOutsideScope(t *testing.T) {
	c := labCatalog{Prefix: netip.MustParsePrefix("172.20.0.0/16"), Workloads: []workload{{Address: netip.MustParseAddr("172.20.0.10")}}}
	p := monitorPlan{Networks: []networkPlan{{"lab", "172.20.0.2/32"}}}
	w := labCollector{}
	result := labInventory{}
	if w.workloadRows(context.Background(), 1, c, p, p.Networks[0], "", &result) != 200 || len(result.Items) > 0 {
		t.Fatal("out of scope")
	}
	c.FeedError = true
	p.Networks[0].Prefix = c.Prefix.String()
	if w.workloadRows(context.Background(), 1, c, p, p.Networks[0], "", &result) != 200 || !result.FeedError || len(result.Items) > 0 {
		t.Fatal("bad feed accepted")
	}
}

func TestWorkloadHealthRequired(t *testing.T) {
	target := "docker-" + strings.Repeat("d", 24)
	w := labCollector{vault: map[string]string{vaultField(1, "docker"): strings.Repeat("a", 64)}}
	for _, test := range []struct {
		value int
		want  string
	}{{0, "unavailable"}, {2, "unavailable"}, {1, "verified"}} {
		w.client = &http.Client{Transport: watchMock(func(r *http.Request) (*http.Response, error) {
			if r.URL.Host != "runner:19443" || r.URL.Path != "/1/"+target {
				t.Fatal("unexpected destination")
			}
			body := fmt.Sprintf(`{"Org":1,"Target":"%s","At":%d,"Value":%d}`, target, time.Now().Unix(), test.value)
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
		})}
		if _, got := w.probe(context.Background(), 1, target); got != test.want {
			t.Error(got)
		}
		if _, got := w.probe(context.Background(), 2, target); got != "unbound" {
			t.Error(got)
		}
	}
}
