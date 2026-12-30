package brief

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func TestWindowAndRecovery(t *testing.T) {
	path := filepath.Join(t.TempDir(), "incidents.sqlite")
	open := func() Engine {
		db, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { db.Close() })
		return Engine{DB: db, LabRetrieval: true}
	}
	e := open()
	start := time.Now().UTC().Add(-time.Hour).Truncate(time.Second)
	run := func(org int64, fp, sig, site, sev string, offset int, done bool) Case {
		t.Helper()
		ev := event(4)
		ev.Alerts = ev.Alerts[:1]
		a := &ev.Alerts[0]
		a.Fingerprint = fp
		a.Labels = map[string]string{"site": site, "host": "node", "incident_signal": sig, "severity": sev}
		a.StartsAt = start.Add(time.Duration(offset) * time.Second).Format(time.RFC3339)
		if done {
			a.Status = "resolved"
			a.EndsAt = start.Add(30 * time.Minute).Format(time.RFC3339)
		}
		rows, err := e.Correlate(context.Background(), org, ev)
		if err != nil || len(rows) != 1 {
			t.Fatal(err, len(rows))
		}
		return rows[0]
	}
	one := run(1, "first", "application", "primary", "warning", 0, false)
	e.DB.Close()
	e = open()
	two := run(1, "second", "path", "primary", "warning", 600, false)
	if two.ID != one.ID || len(two.Signals) != 2 {
		t.Fatal("boundary")
	}
	for _, c := range []Case{
		run(1, "other", "path", "primary", "warning", 601, false),
		run(1, "different", "path", "primary", "critical", 12, false),
		run(1, "third", "firewall_disabled", "primary", "warning", 15, false),
		run(1, "peer", "path", "drc", "warning", 9, false),
		run(2, "differentTenant", "path", "primary", "warning", 1, false),
	} {
		if c.ID == one.ID {
			t.Fatal("isolation")
		}
	}
	if c := run(1, "first", "application", "primary", "warning", 0, true); c.Status != "firing" || len(c.Signals) != 1 {
		t.Fatal("partial recovery")
	}
	if c := run(1, "second", "path", "primary", "warning", 600, true); c.Status != "resolved" {
		t.Fatal("recovery")
	}
	if c := run(1, "first", "application", "primary", "warning", 0, false); c.Status != "resolved" {
		t.Fatal("late replay")
	}
	if c := run(1, "next", "system", "primary", "warning", 3, false); c.ID == one.ID {
		t.Fatal("closed episode reopened")
	}
}

func TestRecoveryBeforeOpening(t *testing.T) {
	path := filepath.Join(t.TempDir(), "delayed.db")
	start := time.Now().UTC().Add(-time.Hour).Truncate(time.Second)
	run := func(offset int, status string) Case {
		db, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		e := Engine{DB: db, LabRetrieval: true}
		ev := event(22)
		ev.Alerts = ev.Alerts[:1]
		a := &ev.Alerts[0]
		a.StartsAt = start.Add(time.Duration(offset) * time.Second).Format(time.RFC3339)
		a.EndsAt = start.Add(time.Duration(offset+20) * time.Second).Format(time.RFC3339)
		a.Status = status
		res, err := e.Correlate(context.Background(), 1, ev)
		if err != nil || len(res) != 1 {
			t.Fatalf("correlate %v", err)
		}
		return res[0]
	}
	first := run(0, "resolved")
	newer := run(40, "firing")
	if newer.ID == first.ID || newer.Status != "firing" {
		t.Fatal("new onset suppressed")
	}
	for _, s := range []string{"firing", "resolved", "firing"} {
		if got := run(0, s); got.ID != first.ID || got.Status != "resolved" {
			t.Fatal("reopened")
		}
	}
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	e := Engine{DB: db, LabRetrieval: true}
	list, err := e.List(1)
	if err != nil || len(list) != 2 || list[0].ID != newer.ID || list[1].Status != "resolved" || list[1].Created != start.Unix() {
		t.Fatal("order", err)
	}
	if e.Timeline(context.Background(), 1, list) != nil || list[1].Timeline[0].Finish != start.Unix()+20 {
		t.Fatal("finish")
	}
}
