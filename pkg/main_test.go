package main

import (
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestTrustedIdentity(t *testing.T) {
	b := bridge{key: strings.Repeat("x", 64)}
	b.client = &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "katvero-api:8091" || r.Header.Get("X-Katvero-Login") != "reviewer" || r.Header.Get("X-Katvero-Role") != "Viewer" || r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "Bearer "+b.key {
			t.Fatal("untrusted headers forwarded")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	})}
	for _, tc := range []struct {
		org          int64
		method, path string
		want         int
	}{
		{1, "GET", "/api/office/state", 200}, {1, "POST", "/api/office/setup", 403}, {2, "GET", "/msp", 403}, {1, "GET", "/../setup", 400}, {1, "DELETE", "/msp", 405},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		r.Header.Set("Cookie", "ignore")
		r.Header.Set("Authorization", "ignore")
		r.Header.Set("X-Katvero-Role", "Admin")
		ctx := backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: tc.org, User: &backend.User{Login: "reviewer", Role: "Viewer"}})
		w := httptest.NewRecorder()
		b.forward(w, r.WithContext(ctx))
		if w.Code != tc.want {
			t.Errorf("got %d want %d", w.Code, tc.want)
		}
	}
}
