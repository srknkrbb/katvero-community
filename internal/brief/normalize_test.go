package brief

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestNormalizeScope(t *testing.T) {
	assets := []Asset{{"primary", "one.example.test"}, {"drc", "one.example.test"}}
	ev := event(42)
	for i := range ev.Alerts {
		ev.Alerts[i].Labels = map[string]string{"site": "Primary", "device": "ONE", "__alert_rule_uid__": "powerstore_hardware_unhealthy", "severity": "warning"}
	}
	check := func(n int) {
		t.Helper()
		gs, err := Normalize(ev, assets)
		if (err != nil) != (n == 0) || len(gs) != n {
			t.Fatal(n, err, len(gs))
		}
	}
	check(1)
	l := ev.Alerts[1].Labels
	l["site"] = "drc"
	check(2)
	l["site"] = "primary"
	l["severity"] = "critical"
	check(2)
	l["severity"] = "warning"
	l["__alert_rule_uid__"] = "windows_public_firewall_disabled"
	check(2)
	l["host"] = "one.other.test"
	check(0)
	delete(l, "host")
	l["exported_site"] = "drc"
	check(0)
	delete(l, "exported_site")
	assets = append(assets, Asset{"primary", "one.other.test"})
	check(0)
	assets = assets[:2]
	ev.TruncatedAlerts = 1
	check(0)
	ev.TruncatedAlerts = 0
	ev.Alerts[1].Fingerprint = ev.Alerts[0].Fingerprint
	check(0)
}

func TestReplaySnapshot(t *testing.T) {
	input := os.Getenv("KATVERO_SAMPLE")
	if input == "" {
		t.Skip("isolated replay only")
	}
	var sample struct {
		Assets []Asset
		Event  Event
	}
	b, err := os.ReadFile(input)
	if err != nil || json.Unmarshal(b, &sample) != nil {
		t.Fatal("sample")
	}
	groups, err := Normalize(sample.Event, sample.Assets)
	if err != nil {
		t.Fatal(err)
	}
	db, err := Open(filepath.Join(t.TempDir(), "lab.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p := Provider{Socket: "/run/katvero-review/worker.sock", Constrained: true}
	engine := Engine{DB: db, LabRetrieval: true, Providers: []string{"local"}, Timeout: 9 * time.Second, Decide: p.Request}
	counts := map[string]int{}
	start := time.Now()
	for _, g := range groups {
		c, e := engine.Process(context.Background(), 1, g)
		if e != nil || c.State != "preview" || c.Route != "local" || !safe(c.Signals, c.Action) {
			t.Fatalf("inference failed %v %s", e, c.Route)
		}
		counts[c.Signals[0]]++
		for i, j := 0, len(g.Alerts)-1; i < j; i, j = i+1, j-1 {
			g.Alerts[i], g.Alerts[j] = g.Alerts[j], g.Alerts[i]
		}
		again, e := engine.Process(context.Background(), 1, g)
		if e != nil || again.ID != c.ID {
			t.Fatal("retry")
		}
	}
	var n, m int
	if db.QueryRow("select count(*) from incidents").Scan(&n) != nil || db.QueryRow("select count(*) from active_members").Scan(&m) != nil || n != len(groups) || m != len(sample.Event.Alerts) {
		t.Fatal("membership", n, m)
	}
	t.Log("alerts", m, "cases", n, "local", counts, "duration", time.Since(start))
}
