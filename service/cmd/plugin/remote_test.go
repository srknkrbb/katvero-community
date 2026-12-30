package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestApprovalBound(t *testing.T) {
	dir := t.TempDir() + "/grant"
	ticket, ok := cloudPermit(dir, "viewer", "customer-a-chat", "")
	if !ok {
		t.Fatal()
	}
	for _, other := range []string{"customer-b-chat", "customer-a-alert", "new-body"} {
		if _, ok = cloudPermit(dir, "viewer", other, ticket); ok {
			t.Fatal(other)
		}
	}
	if _, ok = cloudPermit(dir, "admin", "customer-a-chat", ticket); ok {
		t.Fatal()
	}
	if _, ok = cloudPermit(dir, "viewer", "customer-a-chat", ticket); !ok {
		t.Fatal()
	}
	if _, ok = cloudPermit(dir, "viewer", "customer-a-chat", ticket); ok {
		t.Fatal()
	}
}
func TestProvider(t *testing.T) {
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.Header.Get("Authorization") == "" {
			t.Error("missing auth")
		}
		fmt.Fprint(w, `{"choices":[{"message":{"content":"{\"Hypothesis\":\"Sample\",\"Recommendation\":\"Check logs\"}"}}]}`)
	}))
	defer s.Close()
	if _, ok := cloudResponse(context.Background(), cloudConfig{Endpoint: s.URL, Model: "mock", Key: "fixture"}, []byte("{}"), s.Client()); !ok {
		t.Fatal()
	}
}
