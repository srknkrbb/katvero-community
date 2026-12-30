package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRepairDefaultClosed(t *testing.T) {
	t.Setenv("KATVERO_REHEARSAL", "")
	w := httptest.NewRecorder()
	serveRehearsal(w, httptest.NewRequest("POST", "/", nil), profileOp{Repair: &rehearsalQuery{Case: strings.Repeat("a", 64), Command: "apply"}}, "scope", "admin")
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
}
func TestRepairViewerForbidden(t *testing.T) {
	key := strings.Repeat("b", 64)
	for _, role := range []string{"Viewer", "Editor"} {
		req := httptest.NewRequest("POST", "/v1/resource", strings.NewReader(`{"Action":"repair"}`))
		req.Header.Set("Authorization", "Bearer "+key)
		req.Header.Set("X-Katvero-Path", "/api/office/operations")
		req.Header.Set("X-Katvero-Org", "1")
		req.Header.Set("X-Katvero-Login", "demo")
		req.Header.Set("X-Katvero-Role", role)
		w := httptest.NewRecorder()
		apiHandler(nil, key).ServeHTTP(w, req)
		if w.Code != 403 {
			t.Fatal(w.Code)
		}
	}
}
