package main

import (
	"testing"
	"time"
)

func TestOpsBoundary(t *testing.T) {
	c := planningCustomer{Name: "east", Datacenters: []datacenter{{Racks: []cabinet{{Devices: []rackUnit{{Bindings: []targetBinding{{Instance: "metrics:8428"}}}}}}}}}
	p := capacityPlan{Revision: 2, Customers: []planningCustomer{c}}
	q := profileOp{Customer: "east", Target: "metrics:8428", Profile: "server", Revision: 2, Version: "v1"}
	key := q.scope(p)
	if key == "" {
		t.Fatal("valid scope")
	}
	for _, field := range []*string{&q.Customer, &q.Target, &q.Profile} {
		s := *field
		*field = "unknown"
		if q.scope(p) != "" {
			t.Fatal("bad scope")
		}
		*field = s
	}
	db, e := openJournal(t.TempDir() + "/ops")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	_, e = db.Exec("CREATE TABLE ops15(scope,action,actor,profile,version,status,stamp,revision)")
	if e != nil {
		t.Fatal(e)
	}
	_, e = db.Exec("INSERT INTO ops15 VALUES(?,?,?,?,?,?,?,?)", key, "simulate", "operator", "server", "v1", "Passed", time.Now().Unix(), 2)
	if e != nil {
		t.Fatal(e)
	}
	if !allowedStage(db, key, q, "operator") || allowedStage(db, key, q, "other") {
		t.Fatal("actor")
	}
	q.Version = "v2"
	if allowedStage(db, key, q, "operator") {
		t.Fatal("version")
	}
}
