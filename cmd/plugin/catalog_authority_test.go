package main

import (
	"database/sql"
	"testing"
)

func TestCatalogBoundary(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = ensureLab(db); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	const now = 2000000000
	for _, kind := range profiles {
		rule := defaultPolicy(kind)
		rule.Level = 4
		rule.Revision = 1
		p := permit{Profile: kind, Revision: 1}
		grant := func() {
			if err := recordPermit(tx, &p, "normal", "granted", "operator", now); err != nil {
				t.Fatal(err)
			}
		}
		check := func(mode, gate, want string, at int64) {
			t.Helper()
			got, e := consumePermit(tx, rule, mode, gate, at)
			if e != nil || got != want {
				t.Fatalf("%s got %s, want %s (%v)", kind, got, want, e)
			}
		}
		grant()
		check("fault", "auto", "permission", now)
		rule.Revision++
		check("normal", "auto", "permission", now)
		rule.Revision--
		check("normal", "auto", "auto", now+grantTTL-1)
		check("normal", "auto", "permission", now+grantTTL-1)
		p, err = currentPermit(tx, kind, now)
		if err != nil || p.Reason != "spent" {
			t.Fatal(kind, err)
		}
		grant()
		check("normal", "confidence", "confidence", now)
		check("normal", "auto", "permission", now)
		p, err = currentPermit(tx, kind, now)
		if err != nil || p.Reason != "invalid" {
			t.Fatal(kind, err)
		}
		grant()
		check("normal", "auto", "permission", now+grantTTL)
		p, err = currentPermit(tx, kind, now+grantTTL)
		if err != nil || p.Reason != "expired" || p.Epoch != 6 {
			t.Fatal(kind, err)
		}
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO lab_interventions(id,scenario,state,decided) VALUES('a','channels-normal','approved',?),('b','disk-normal','approved',?),('c','channels-fault','running',0)", now, now); err != nil {
		t.Fatal(err)
	}
	if err = finishCatalog(db, "c", "channels", "restored"); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = db.QueryRow("SELECT count(*) FROM lab_interventions WHERE (id='a' AND state='pending') OR (id='b' AND state='approved') OR (id='c' AND state='restored')").Scan(&n); err != nil || n != 3 {
		t.Fatal(n, err)
	}
}
