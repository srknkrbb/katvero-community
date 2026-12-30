package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBridgeDeniesUntrustedClients(t *testing.T) {
	h := apiHandler(&Plugin{}, strings.Repeat("a", 64))
	for _, tc := range []struct {
		method, role, key string
		code              int
	}{
		{"GET", "Admin", "", 403}, {"POST", "Viewer", strings.Repeat("a", 64), 403}, {"GET", "other", strings.Repeat("a", 64), 403}, {"GET", "Admin", strings.Repeat("a", 64), 400},
	} {
		req := httptest.NewRequest(tc.method, "/v1/resource", nil)
		req.Header.Set("Authorization", "Bearer "+tc.key)
		req.Header.Set("X-Katvero-Login", "test")
		req.Header.Set("X-Katvero-Org", "1")
		req.Header.Set("X-Katvero-Role", tc.role)
		req.Header.Set("X-Katvero-Path", "/../outside")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != tc.code {
			t.Fatalf("status %d", w.Code)
		}
	}
}
