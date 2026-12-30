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

func TestOnlyFixedAPIEndpoint(t *testing.T) {
	// A nil underlying transport would panic if any invalid request reached the network.
	for _, tc := range []struct{ method, target, host string }{
		{"GET", "http://other.invalid:8091/v1/resource", ""},
		{"GET", "http://katvero-api:80/v1/resource", ""},
		{"GET", endpoint + "/other", ""},
		{"GET", endpoint + "?other=1", ""},
		{"GET", endpoint, "other.invalid"},
		{"DELETE", endpoint, ""},
	} {
		r, err := http.NewRequestWithContext(t.Context(), tc.method, tc.target, nil)
		if err != nil {
			t.Fatal(err)
		}
		if tc.host != "" {
			r.Host = tc.host
		}
		if _, err := (apiTransport{}).RoundTrip(r); err == nil {
			t.Fatal("unexpected destination accepted")
		}
	}
}

func TestAdminRequestRejectsRedirect(t *testing.T) {
	instance, err := create(t.Context(), backend.AppInstanceSettings{DecryptedSecureJSONData: map[string]string{"serviceKey": strings.Repeat("x", 64)}})
	if err != nil {
		t.Fatal(err)
	}
	b := instance.(*bridge)
	defer b.Dispose()
	calls := 0
	b.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		calls++
		data, err := io.ReadAll(r.Body)
		if err != nil || string(data) != "{}" || r.URL.String() != endpoint || r.Host != r.URL.Host || r.Method != "POST" || r.Header.Get("X-Katvero-Path") != "/organization" {
			t.Fatal("unexpected request")
		}
		return &http.Response{StatusCode: 302, Header: http.Header{"Location": {"http://other.invalid/"}}, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	r := httptest.NewRequest("POST", "/organization", strings.NewReader("{}"))
	r.Host = "other.invalid"
	ctx := backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: 1, User: &backend.User{Login: "reviewer", Role: "Admin"}})
	w := httptest.NewRecorder()
	b.forward(w, r.WithContext(ctx))
	if calls != 1 || w.Code != 502 {
		t.Fatalf("requests=%d status=%d", calls, w.Code)
	}
}
