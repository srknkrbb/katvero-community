package main

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"signalbrief/internal/brief"
)

func queueFixture(t *testing.T, path string) *Plugin {
	t.Helper()
	db, err := brief.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err = ensureLab(db); err != nil {
		t.Fatal(err)
	}
	return &Plugin{orgID: 1, engine: brief.Engine{DB: db, LabRetrieval: true}}
}

func TestRetryBudgetAndRecovery(t *testing.T) {
	path := filepath.Join(t.TempDir(), "queue.db")
	p := queueFixture(t, path)
	id, _, code := p.enqueue(operationEvent(t), "alloy", "normal")
	if code != 200 {
		t.Fatal(code)
	}
	exec := func(query string) {
		t.Helper()
		if _, err := p.engine.DB.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE lab_operations SET stage='checking',plan='old'")
	p.engine.DB.Close()
	p = queueFixture(t, path)
	attempts := 0
	drain := func() { p.consume(context.Background(), func(string, any) bool { attempts++; return false }, nil) }
	for i := 1; i <= 4; i++ {
		drain()
		var stage string
		var n int
		var due int64
		if err := p.engine.DB.QueryRow("SELECT stage,attempts,due FROM lab_operations JOIN lab_inbox USING(id) WHERE id=?", id).Scan(&stage, &n, &due); err != nil {
			t.Fatal(err)
		}
		if n != i || attempts != i {
			t.Fatal(n, attempts)
		}
		if i == 4 {
			if stage != "dead" {
				t.Fatal(stage)
			}
		} else if stage != "retry" || due <= time.Now().Unix() {
			t.Fatal(stage, due)
		}
		drain()
		if attempts != i {
			t.Fatal("early retry")
		}
		exec("UPDATE lab_inbox SET due=0")
	}
	drain()
	if attempts != 4 {
		t.Fatal("budget ignored")
	}
	exec("UPDATE lab_operations SET stage='checking';UPDATE lab_inbox SET attempts=0;INSERT INTO lab_interventions(id,state) VALUES('old','running')")
	drain()
	if attempts != 4 {
		t.Fatal("replayed ambiguous intervention")
	}
}

func TestParallelInboxAndInvalidation(t *testing.T) {
	p := queueFixture(t, ":memory:")
	results := make(chan int, 20)
	for i := 0; i < 20; i++ {
		e := operationEvent(t)
		e.Alerts[0].Fingerprint = fmt.Sprintf("event%d", i%10)
		go func() { _, _, code := p.enqueue(e, "alloy", "normal"); results <- code }()
	}
	for i := 0; i < 20; i++ {
		if code := <-results; code != 200 {
			t.Fatal(code)
		}
	}
	db := p.engine.DB
	var inbox, receipts int
	if err := db.QueryRow("SELECT count(*),(SELECT count(*) FROM lab_receipts) FROM lab_inbox").Scan(&inbox, &receipts); err != nil || inbox != 1 || receipts != 10 {
		t.Fatal(err, inbox, receipts)
	}
	if _, err := db.Exec("INSERT INTO lab_policy VALUES('alloy',1,3,80,'medium','test',0)"); err != nil {
		t.Fatal(err)
	}
	e := operationEvent(t)
	if _, _, code := p.enqueue(e, "alloy", "normal"); code != 200 {
		t.Fatal(code)
	}
	if _, err := db.Exec("UPDATE lab_operations SET created=1 WHERE revision=1"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		p.consume(context.Background(), nil, nil)
	}
	var first, second string
	if err := db.QueryRow("SELECT (SELECT stage FROM lab_operations WHERE revision=0),stage FROM lab_operations WHERE revision=1").Scan(&first, &second); err != nil || first != "superseded" || second != "expired" {
		t.Fatal(err, first, second)
	}
}

func TestStartWindow(t *testing.T) {
	db := queueFixture(t, ":memory:").engine.DB
	now := time.Now().Unix()
	check := func(kind, want string) {
		t.Helper()
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if got, err := startBarrier(tx, kind, now); err != nil || got != want {
			t.Fatal(err, got, want)
		}
	}
	for i := 0; i < 12; i++ {
		if _, err := db.Exec("INSERT INTO lab_interventions(id,scenario,state,started) VALUES(?,?,'healthy',?)", i, []string{"channels-normal", "disk-fault", "drift-normal", "alloy-normal"}[i/3], now); err != nil {
			t.Fatal(err)
		}
		if i == 2 {
			check("channels", "limited")
			check("disk", "")
		}
	}
	check("monitor", "limited")
	now += 600
	check("monitor", "")
	if _, err := db.Exec("UPDATE lab_interventions SET started=?,state='running' WHERE id='0'", now); err != nil {
		t.Fatal(err)
	}
	check("monitor", "limited")
}

func TestMergeBoundaries(t *testing.T) {
	p := queueFixture(t, ":memory:")
	send := func(fingerprint, mode string) string {
		t.Helper()
		ev := operationEvent(t)
		ev.Alerts[0].Fingerprint = fingerprint
		ev.Alerts[0].Labels["lab_mode"] = mode
		id, duplicate, code := p.enqueue(ev, "alloy", mode)
		if duplicate || code != 200 {
			t.Fatal(duplicate, code)
		}
		return id
	}
	first := send("first", "normal")
	if send("second", "fault") == first {
		t.Fatal("merged different modes")
	}
	if _, err := p.engine.DB.Exec("UPDATE lab_operations SET created=? WHERE id=?", time.Now().Unix()-mergeSeconds, first); err != nil {
		t.Fatal(err)
	}
	fresh := send("third", "normal")
	if fresh == first {
		t.Fatal("merged outside window")
	}
	if _, err := p.engine.DB.Exec("UPDATE lab_operations SET stage='observed' WHERE id=?", fresh); err != nil {
		t.Fatal(err)
	}
	if send("fourth", "normal") == fresh {
		t.Fatal("merged into completed operation")
	}
}
