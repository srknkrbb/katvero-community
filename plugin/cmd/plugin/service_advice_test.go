package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"testing"
)

func TestScopedAdvice(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE service_advice(org,asset,site,body)"); err != nil {
		t.Fatal(err)
	}
	good := serviceAdvice{Control: "syslog", Active: 2, Archived: 2, Success: 3, Rollbacks: 1, Score: 42, Step: "compare", Cause: "wrong_route", Reference: "aaaaaaaaaaaaaaaaaaaaaaaa"}
	invalid := good
	invalid.Held = true
	body, _ := json.Marshal([]serviceAdvice{good, invalid})
	if _, err = db.Exec("INSERT INTO service_advice VALUES(1,'id','drc',?),(2,'id','primary',?)", body, body); err != nil {
		t.Fatal(err)
	}
	assets := []discoveredAsset{{ID: "id", Site: "primary"}, {ID: "id", Site: "drc"}}
	attachServiceAdvice(context.Background(), db, 1, assets)
	if len(assets[0].Advice) != 0 || len(assets[1].Advice) != 1 || assets[1].Advice[0].Reference != good.Reference {
		t.Fatal("advice not scoped or filtered")
	}
}
