package brief

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func event(n int) Event {
	var e Event
	raw := fmt.Sprintf(`{"alerts":[{"status":"firing","fingerprint":"f%d","startsAt":"2026-01-01T00:00:00Z","labels":{"site":"west","host":"private.example.test","incident_signal":"path","secret":"forbidden"}},{"status":"firing","fingerprint":"g%d","startsAt":"2026-01-01T00:00:00Z","labels":{"site":"west","host":"private.example.test","incident_signal":"application"}}]}`, n, n)
	if json.Unmarshal([]byte(raw), &e) != nil {
		panic("fixture")
	}
	return e
}
func engine(t *testing.T) Engine {
	d, err := Open(filepath.Join(t.TempDir(), "cases.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	return Engine{DB: d, Timeout: time.Second, Providers: []string{"local"}, Decide: func(context.Context, string, []string, []string) (string, error) { return "check_path", nil }}
}
func TestMemorySurvivesRestartAndProviderChange(t *testing.T) {
	path := filepath.Join(t.TempDir(), "org.db")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	e := engine(t)
	e.DB = db
	c, err := e.Process(context.Background(), 1, event(1))
	if err != nil {
		t.Fatal(err)
	}
	if e.Verify(2, c.ID, "operator", "check_path") == nil || e.Verify(1, c.ID, "operator", "check_agent") == nil {
		t.Fatal("crossed scope")
	}
	if err = e.Verify(1, c.ID, "operator", "check_path"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	e.DB, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer e.DB.Close()
	e.Providers = []string{"gemini"}
	e.Decide = func(_ context.Context, p string, _ []string, m []string) (string, error) {
		if p != "gemini" || len(m) != 1 || m[0] != "check_path" {
			t.Fatal("memory missing")
		}
		return m[0], nil
	}
	c, err = e.Process(context.Background(), 1, event(2))
	if err != nil || c.Route != "gemini" {
		t.Fatal(err)
	}
	e.Providers = nil
	c, err = e.Process(context.Background(), 2, event(2))
	if err != nil || len(c.History) != 0 {
		t.Fatal("org leak")
	}
	list, err := e.List(2)
	if err != nil || len(list) != 1 {
		t.Fatal("list leak")
	}
}
func TestFallback(t *testing.T) {
	for _, mode := range []string{"offline", "timeout", "unsafe", "storage", "none"} {
		t.Run(mode, func(t *testing.T) {
			e := engine(t)
			e.Timeout = 30 * time.Millisecond
			e.Providers = []string{"local", "openai"}
			if mode == "storage" {
				e.DB.Close()
			}
			if mode == "none" {
				e.Providers = nil
			}
			e.Decide = func(ctx context.Context, _ string, _ []string, _ []string) (string, error) {
				if mode == "timeout" {
					<-ctx.Done()
					return "", ctx.Err()
				}
				if mode == "unsafe" {
					return "check_agent", nil
				}
				return "", errors.New("offline")
			}
			deliveries := 0
			e.Send = func(ctx context.Context, c Case) error {
				deliveries++
				if ctx.Err() != nil || c.Route != "standard" || c.Status != "firing" || len(c.Signals) != 2 {
					t.Fatal("lost alert")
				}
				return nil
			}
			start := time.Now()
			_, err := e.Process(context.Background(), 1, event(1))
			if err != nil || deliveries != 1 || time.Since(start) > time.Second {
				t.Fatal("fallback", err)
			}
		})
	}
}
func TestRetryAndConcurrentDelivery(t *testing.T) {
	e := engine(t)
	var count atomic.Int32
	e.Send = func(context.Context, Case) error {
		if count.Add(1) == 1 {
			return errors.New("test")
		}
		return nil
	}
	if _, err := e.Process(context.Background(), 1, event(1)); err == nil {
		t.Fatal("lost error")
	}
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); e.Process(context.Background(), 1, event(1)) }()
	}
	wg.Wait()
	if count.Load() != 2 {
		t.Fatal("duplicate")
	}
}

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestCloudBoundary(t *testing.T) {
	for _, name := range []string{"openai", "azure", "gemini", "anthropic"} {
		t.Run(name, func(t *testing.T) {
			e := engine(t)
			calls := 0
			p := Provider{Config: Config{Models: map[string]string{name: "test"}, AzureResource: "example"}, Keys: map[string]string{name: "dummy"}}
			p.Transport = transport(func(r *http.Request) (*http.Response, error) {
				calls++
				body, _ := io.ReadAll(r.Body)
				if strings.Contains(string(body), "private.example") || strings.Contains(string(body), "forbidden") || !strings.Contains(string(body), "path") || r.URL.Scheme != "https" {
					t.Fatal("payload")
				}
				sample := `{"choices":[{"message":{"content":"check_path"}}]}`
				if name == "anthropic" {
					sample = `{"content":[{"text":"check_path"}]}`
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(sample))}, nil
			})
			e.Decide = p.Request
			e.Providers = []string{name}
			if _, err := e.Process(context.Background(), 1, event(1)); err != nil || calls != 0 {
				t.Fatal("unauthorized")
			}
			p.CloudConsent = true
			e.Decide = p.Request
			c, err := e.Process(context.Background(), 1, event(2))
			if err != nil || c.Route != name || calls != 1 {
				t.Fatal("adapter", err)
			}
			if _, err = p.Request(context.Background(), name, []string{"user supplied"}, nil); err == nil || calls != 1 {
				t.Fatal("untrusted field")
			}
		})
	}
}
func TestScope(t *testing.T) {
	ev := event(1)
	ev.Alerts[0].Labels["site"] = "north"
	if _, err := Parse(ev); err == nil {
		t.Fatal("mixed targets")
	}
	ev = event(2)
	ev.TruncatedAlerts = 1
	if _, err := Parse(ev); err == nil {
		t.Fatal("truncated")
	}
}
func TestSocket(t *testing.T) {
	path := os.Getenv("TEST_SOCKET")
	if path == "" {
		t.Skip("no local model")
	}
	p := Provider{Socket: path}
	s, err := p.Request(context.Background(), "local", []string{"delivery", "path"}, []string{"check_path"})
	t.Log("authorized code", s)
	if err != nil || !safe([]string{"path", "delivery"}, s) {
		t.Fatal("local provider did not return a valid path check", err)
	}
}

func TestSecondProvider(t *testing.T) {
	e := engine(t)
	e.Providers = []string{"local", "azure", "anthropic"}
	attempts := 0
	e.Decide = func(ctx context.Context, p string, _ []string, _ []string) (string, error) {
		attempts++
		if p == "local" {
			return "", unavailable
		}
		return "check_path", nil
	}
	c, err := e.Process(context.Background(), 1, event(1))
	if err != nil || c.Route != "azure" || attempts != 2 {
		t.Fatal("wrong provider")
	}
}

func TestLocalRelatedEvidence(t *testing.T) {
	e := engine(t)
	e.LabRetrieval = true
	ctx := context.Background()
	first := event(100)
	first.Alerts = first.Alerts[:1]
	c, err := e.Process(ctx, 1, first)
	if err != nil || e.Verify(1, c.ID, "operator", "check_listener") != nil {
		t.Fatal("record")
	}
	next, err := e.Process(ctx, 1, event(101))
	if err != nil || next.Action != "check_listener" || len(next.History) != 1 {
		t.Fatal("related feedback ignored")
	}
	if e.Verify(1, next.ID, "operator", "check_path") != nil {
		t.Fatal("record exact")
	}
	exact, err := e.Process(ctx, 1, event(102))
	if err != nil || exact.Action != "check_path" || len(exact.History) != 2 || exact.History[0] != "check_path" {
		t.Fatal("exact priority")
	}
	for i, key := range []string{"host", "site"} {
		v := event(103 + i)
		for _, a := range v.Alerts {
			a.Labels[key] = "different"
		}
		other, err := e.Process(ctx, 1, v)
		if err != nil || len(other.History) != 0 {
			t.Fatal("scope leak")
		}
	}
	v := event(110)
	v.Alerts[0].Labels["incident_signal"] = "agent"
	parsed, _ := Parse(v)
	history, _, err := e.localEvidence(1, parsed)
	if err != nil || len(history) != 0 {
		t.Fatal("incompatible action")
	}
	other, err := e.Process(ctx, 2, event(111))
	if err != nil || len(other.History) != 0 {
		t.Fatal("org leak")
	}
	e.Providers = []string{"local", "openai"}
	e.Decide = func(_ context.Context, provider string, _ []string, evidence []string) (string, error) {
		if provider == "local" {
			return "", errors.New("offline")
		}
		if len(evidence) != 1 || evidence[0] != "check_path" {
			t.Fatal("local evidence left lab")
		}
		return "check_path", nil
	}
	if _, err = e.Process(ctx, 1, event(112)); err != nil {
		t.Fatal(err)
	}
}

func TestLabPerformance(t *testing.T) {
	e := engine(t)
	if _, err := e.Performance(1); err == nil {
		t.Fatal("enabled outside lab")
	}
	e.LabRetrieval = true
	ev := event(29)
	c, err := e.Process(context.Background(), 1, ev)
	if err != nil {
		t.Fatal(err)
	}
	if err = e.Verify(1, c.ID, "operator", "none"); err != nil {
		t.Fatal(err)
	}
	resolve := func(i int, org int64, end string) {
		r := ev
		r.Alerts = append(r.Alerts[:0:0], ev.Alerts[i])
		r.Alerts[0].Status = "resolved"
		r.Alerts[0].EndsAt = end
		if _, err := e.Process(context.Background(), org, r); err != nil {
			t.Fatal(err)
		}
	}
	resolve(0, 1, "2026-01-01T00:01:00Z")
	resolve(1, 2, "2026-01-01T00:01:30Z")
	report, err := e.Performance(1)
	if err != nil || len(report.Rows) != 1 || report.Rows[0].Seconds != nil {
		t.Fatal("premature recovery", err)
	}
	resolve(1, 1, "2026-01-01T00:03:00Z")
	report, err = e.Performance(1)
	if err != nil {
		t.Fatal(err)
	}
	row := report.Rows[0]
	if row.Seconds == nil || *row.Seconds != 180 || row.First != "check_path" || row.Model != row.First || row.Vote != "none" {
		t.Fatal("incorrect performance record")
	}
	if other, err := e.Performance(2); err != nil || len(other.Rows) != 0 {
		t.Fatal("org leak")
	}
}
