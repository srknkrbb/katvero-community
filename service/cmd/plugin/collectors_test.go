// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCollectorRegistry(t *testing.T) {
	dir, reg, health := t.TempDir() + "/db", t.TempDir(), t.TempDir()
	w := httptest.NewRecorder()
	servePlanning(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"Revision":0,"Customers":[{"Name":"Amber","GrafanaOrg":3,"Datacenters":[]}]}`)), dir)
	if w.Code != 200 {
		t.Fatal(w.Code)
	}
	pin := strings.Repeat("a", 64)
	request := func(body string, code int) {
		t.Helper()
		res := httptest.NewRecorder()
		serveCollectors(res, httptest.NewRequest("POST", "/", strings.NewReader(body)), dir, reg, health)
		if res.Code != code || strings.Contains(res.Body.String(), pin) {
			t.Fatalf("unexpected response %d", res.Code)
		}
	}
	body := `{"org":3,"collector":"alpha","sha256":"` + pin + `","targets":["10.1.1.1:80"]}`
	request(strings.Replace(body, "10.1.", "8.1.", 1), 400)
	request(strings.Replace(body, ":3,", ":4,", 1), 409)
	request(body, 200)
	request(body, 409)
	request(`{"org":3,"collector":"alpha","revoked":true}`, 200)
	request(body, 409)
	request(strings.Replace(body, "alpha", "beta", 1), 409)
}
