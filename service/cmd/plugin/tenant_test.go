package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTenantSecurity(t *testing.T) {
	dir := t.TempDir() + "/db"
	fixture := func(org int64, id string) planningCustomer {
		d := rackUnit{Name: "Server", Kind: "Server", Model: "Model", U: 1, Size: 1, Bindings: []targetBinding{{"", id}}}
		return planningCustomer{Name: id, GrafanaOrg: org, Datacenters: []datacenter{{"Lab", []cabinet{{"Rack", 4, []rackUnit{d}}}}}}
	}
	p := capacityPlan{0, []planningCustomer{fixture(2, "one"), fixture(3, "two")}}
	save := func(expected int) {
		b, _ := json.Marshal(p)
		w := httptest.NewRecorder()
		servePlanning(w, httptest.NewRequest("POST", "/", bytes.NewReader(b)), dir)
		if w.Code != expected {
			t.Fatalf("save %d", w.Code)
		}
	}
	save(200)
	for _, id := range []int64{2, 3} {
		a, ok := readTenant(dir, id)
		if !ok || len(a.Customers) != 1 || a.Customers[0].Name != p.Customers[id-2].Name {
			t.Fatal("wrong customer")
		}
		for _, q := range []evidenceRequest{{1, 15, []string{"one", "two"}}, {1, 15, nil}, {0, 15, []string{"one"}}, {1, 1, []string{"two"}}} {
			if q.allowed(a) {
				t.Fatal("scope bypass")
			}
		}
		if !(evidenceRequest{1, 15, []string{a.Customers[0].Name}}).allowed(a) {
			t.Fatal("missing evidence")
		}
	}
	if _, ok := readTenant(dir, 4); ok {
		t.Fatal("unassigned")
	}
	p.Revision = 1
	p.Customers[0].GrafanaOrg = 4
	save(409)
	p.Customers[0].GrafanaOrg = 3
	save(400)
	key := strings.Repeat("a", 64)
	for _, org := range []string{"1", "3", "0", ""} {
		req := httptest.NewRequest("GET", "/v1/resource", nil)
		req.Header.Set("Authorization", "Bearer "+orgKey(key, 2))
		req.Header.Set("X-Katvero-Login", "test")
		req.Header.Set("X-Katvero-Role", "Viewer")
		req.Header.Set("X-Katvero-Org", org)
		req.Header.Set("X-Katvero-Path", "/reviews")
		w := httptest.NewRecorder()
		apiHandler(&Plugin{}, key).ServeHTTP(w, req)
		if w.Code != 403 {
			t.Fatal("forged organization")
		}
	}
}

func TestCollectorOwnership(t *testing.T) {
	for _, test := range []struct {
		id  string
		org int64
		ok  bool
	}{
		{"kvc:3:local:192.168.1.10:8080", 3, true},
		{"kvc:5:local:192.168.1.10:8080", 3, false},
		{"kvc:5:local:192.168.1.10:8080", 5, true},
		{"kvc:5:local:192.168.1.10:8080", 0, true},
		{"kvc:05:local:192.168.1.10:8080", 5, false},
		{"kvc:3:local:192.168.1.10:0", 3, false},
		{"kvc:3:local:127.0.0.1:8080", 3, false},
	} {
		if edgeOwner(test.id, test.org) != test.ok {
			t.Fatal(test.id)
		}
	}
}
