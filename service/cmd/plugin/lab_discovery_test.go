package main

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestLabCatalogScope(t *testing.T) {
	c := labCatalog{Org: 1, Runner: netip.MustParseAddr("172.20.0.4"), Loki: netip.MustParseAddr("172.20.0.5"), Prefix: netip.MustParsePrefix("172.20.0.0/16"), Services: []string{"node", "loki", "ssh"}}
	if !c.valid(1) || c.valid(2) {
		t.Fatal("tenant mismatch")
	}
	for _, tc := range []struct {
		site, prefix, target string
		want                 bool
	}{
		{"lab", "172.20.0.4/32", "ssh", true},
		{"lab", "172.20.0.4/32", "loki", false},
		{"lab", "172.20.0.5/32", "loki", true},
		{"lab", "172.20.0.0/16", "snmpv3", false},
		{"lab", "172.20.0.0/16", "sql", false},
		{"lab", "172.20.0.0/16", "node", true},
		{"lab", "172.20.0.0/15", "node", false},
		{"lab", "172.20.0.4/24", "node", false},
		{"lab", "172.21.0.0/16", "node", false},
		{"primary", "172.20.0.0/16", "node", false},
	} {
		if c.matches(tc.target, networkPlan{tc.site, tc.prefix}) != tc.want {
			t.Error(tc)
		}
	}
	for _, extra := range []string{"winrm", "ssh", "external"} {
		invalid := c
		invalid.Services = append(c.Services, extra)
		if invalid.valid(1) {
			t.Error("unexpected service accepted", extra)
		}
	}
	c.Loki = netip.MustParseAddr("172.21.0.5")
	if c.valid(1) {
		t.Fatal("cross-network address")
	}
}

func TestLabDiscoveryRejectsUnplannedRequests(t *testing.T) {
	w := &labCollector{}
	p := monitorPlan{Version: 3, Networks: []networkPlan{{"lab", "172.20.0.0/16"}}}
	base := planChange{Action: "discover", Site: "lab", Prefix: p.Networks[0].Prefix, Version: 3}
	for _, field := range []string{"site", "prefix", "kind", "name", "version"} {
		cmd := base
		switch field {
		case "site":
			cmd.Site = "drc"
		case "prefix":
			cmd.Prefix = "172.20.0.4/32"
		case "name":
			cmd.Name = "custom"
		case "kind":
			cmd.Kind = "sql"
		case "version":
			cmd.Version--
		}
		if _, code := w.inventory(context.Background(), 1, p, cmd, "operator"); code != 409 {
			t.Error(field, code)
		}
	}
}

// One failed readback must not activate the check, suppress its healthy
// sibling, or cause a different profile to be tried.
func TestLabDiscoveryPartialEnrollment(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`CREATE TABLE watch_state(org,target,enabled INTEGER,version,last_try,stamp,value,state,PRIMARY KEY(org,target));
 CREATE TABLE watch_actions(org,target,version,stamp,actor,action,state)`)
	if err != nil {
		t.Fatal(err)
	}
	w := &labCollector{db: db, vault: map[string]string{}}
	for _, target := range []string{"node", "loki", "postgres", "docker"} {
		w.vault[vaultField(1, target)] = strings.Repeat(target[:1], 64)
	}
	hits := map[string]int{}
	w.client = &http.Client{Transport: watchMock(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "runner:19443" || r.URL.Scheme != "https" || r.Method != "POST" {
			t.Fatal("unexpected endpoint")
		}
		target := strings.TrimPrefix(r.URL.Path, "/1/")
		hits[target]++
		code := 200
		var body string
		switch target {
		case "catalog":
			body = `{"Org":1,"Runner":"172.20.0.4","Loki":"172.20.0.5","Prefix":"172.20.0.0/16","Services":["node","loki","postgres","ssh"]}`
		case "node":
			code = 502
		case "postgres":
			body = fmt.Sprintf(`{"Org":1,"Target":"postgres","At":%d,"Value":8}`, time.Now().Unix())
		default:
			t.Fatal("unbound or unselected service contacted")
		}
		binding := target
		if binding == "catalog" {
			binding = "docker"
		}
		if r.Header.Get("Authorization") != "Bearer "+w.vault[vaultField(1, binding)] {
			t.Fatal("wrong binding")
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	p := monitorPlan{Version: 4, Networks: []networkPlan{{"lab", "172.20.0.4/32"}, {"lab", "172.20.0.5/32"}}}
	cmd := planChange{Action: "discover", Site: "lab", Prefix: p.Networks[0].Prefix, Version: 4}
	result, status := w.inventory(context.Background(), 1, p, cmd, "planner")
	if status != 200 || len(result.Items) != 4 {
		t.Fatal("missing inventory", status)
	}
	for _, row := range result.Items {
		if row.Enabled != (row.Target == "postgres") || row.Target == "node" && row.State != "storage" {
			t.Error("wrong enrollment", row.Target)
		}
	}
	if hits["catalog"] != 1 || hits["node"] != 1 || hits["postgres"] != 1 {
		t.Fatal("unexpected retries")
	}
}
