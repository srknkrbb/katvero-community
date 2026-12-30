package main

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type watchMock func(*http.Request) (*http.Response, error)

func (f watchMock) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestWatchProbes(t *testing.T) {
	w := &labCollector{vault: map[string]string{vaultField(1, "node"): strings.Repeat("a", 64)}}
	now := time.Now().Unix()
	good := fmt.Sprintf(`{"Org":1,"Target":"node","At":%d,"Value":3.5}`, now)
	for _, tc := range []struct {
		code        int
		body, state string
	}{
		{200, good, "verified"},
		{403, "", "denied"}, {502, "", "storage"}, {503, "", "unavailable"},
		{200, strings.Replace(good, "node", "loki", 1), "unavailable"},
		{200, strings.Replace(good, `"Org":1`, `"Org":2`, 1), "unavailable"},
		{200, strings.Replace(good, fmt.Sprint(now), "1", 1), "unavailable"},
		{200, good + "{}", "unavailable"},
	} {
		w.client = &http.Client{Transport: watchMock(func(r *http.Request) (*http.Response, error) {
			if r.URL.String() != "https://runner:19443/1/node" || r.Method != "POST" || len(r.Header.Get("Authorization")) != 71 {
				t.Fatal("unexpected request")
			}
			return &http.Response{StatusCode: tc.code, Body: io.NopCloser(strings.NewReader(tc.body))}, nil
		})}
		_, state := w.probe(context.Background(), 1, "node")
		if state != tc.state {
			t.Fatalf("expected %s got %s", tc.state, state)
		}
	}
	w.client = nil
	for _, x := range []struct {
		org    int64
		target string
	}{{1, "other"}, {2, "node"}, {1, "loki"}} {
		if _, state := w.probe(context.Background(), x.org, x.target); state != "unbound" {
			t.Fatal("unknown profile")
		}
	}
}

func TestWatchEnrollmentRequiresReadback(t *testing.T) {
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
	code := 502
	hits := 0
	w := &labCollector{db: db, vault: map[string]string{vaultField(1, "loki"): strings.Repeat("b", 64)}}
	w.client = &http.Client{Transport: watchMock(func(r *http.Request) (*http.Response, error) {
		hits++
		body := fmt.Sprintf(`{"Org":1,"Target":"loki","At":%d,"Value":1.5}`, time.Now().Unix())
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	ctx := context.Background()
	apply := func(op string, version int64, status int, enabled bool, state string) {
		t.Helper()
		if result := w.apply(ctx, 1, "loki", op, "operator", version); result != status {
			t.Fatalf("unexpected response %d", result)
		}
		v, err := w.read(ctx, 1, "loki")
		if err != nil || v.Enabled != enabled || v.State != state {
			t.Fatalf("state %v %v", v, err)
		}
	}
	apply("enable", 0, 200, false, "storage")
	code = 403
	apply("enable", 1, 200, false, "denied")
	code = 200
	apply("test", 2, 200, false, "verified")
	apply("enable", 2, 409, false, "verified")
	apply("enable", 3, 200, true, "verified")
	code = 503
	apply("refresh", -1, 200, true, "unavailable")
	v, _ := w.read(ctx, 1, "loki")
	if v.Value != 1.5 || v.At == 0 {
		t.Fatal("last good measurement missing")
	}
	apply("stop", 4, 200, false, "stopped")
	apply("refresh", -1, 200, false, "stopped")
	apply("test", 5, 200, false, "unavailable")
	apply("discover", 6, 200, false, "unavailable")
	if hits != 6 {
		t.Fatal("stale or stopped request reached adapter")
	}
}

func TestWatchReservedProfilesStayOffline(t *testing.T) {
	w := &labCollector{vault: map[string]string{}}
	for _, target := range []string{"winrm", "sql"} {
		w.vault[vaultField(1, target)] = strings.Repeat("a", 64)
		for _, op := range []string{"test", "enable", "refresh"} {
			if w.apply(context.Background(), 1, target, op, "operator", 0) != 409 {
				t.Fatal("reserved profile accepted", target, op)
			}
		}
		if _, state := w.probe(context.Background(), 1, target); state != "unbound" {
			t.Fatal("reserved profile probed", target)
		}
	}
}
