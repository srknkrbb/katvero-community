package main

import (
	"database/sql"
	"strings"
	"testing"
)

func TestCaseLifecycle(t *testing.T) {
	d, e := sql.Open("sqlite", ":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	d.SetMaxOpenConns(1)
	id := strings.Repeat("a", 64)
	d.Exec("CREATE TABLE inbox(id,scope,stamp,body,state)")
	if e = bookSchema(d); e != nil {
		t.Fatal(e)
	}
	d.Exec(`INSERT INTO inbox VALUES(?,'scope',0,'{"Signal":"cpu"}','sent')`, id)
	c := caseChange{ID: id, Status: "Investigating"}
	if transition(d, "foreign", "owner", c) || !transition(d, "scope", "owner", c) || transition(d, "scope", "owner", c) {
		t.Fatal("scope or stale")
	}
	c.Status = "Closed"
	c.Sequence = 1
	if transition(d, "scope", "owner", c) {
		t.Fatal("missing reason")
	}
	c.Note = "Verified CPU recovered"
	if !transition(d, "scope", "owner", c) || learned(d, alarmRecord{Scope: "scope", Signal: "cpu"}) == "" || learned(d, alarmRecord{Scope: "other", Signal: "cpu"}) != "" {
		t.Fatal("history")
	}
	c.Status = "Open"
	c.Sequence = 2
	if !transition(d, "scope", "owner", c) || learned(d, alarmRecord{Scope: "scope", Signal: "cpu"}) != "" {
		t.Fatal("reopened")
	}
}
