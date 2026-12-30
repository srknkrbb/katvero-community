package main

import (
	"context"
	"database/sql"
	"testing"
)

func TestFlowFeedBinding(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	_, err = tx.Exec(`CREATE TABLE katvero_assets(id,site,kind,sources,last_seen);
 INSERT INTO katvero_assets VALUES ('a','primary','VM','vCenter,AD',200000),('b','drc','VM','vCenter',200000),('c','drc','VM','AD',200000);`)
	if err != nil {
		t.Fatal(err)
	}
	base := inventoryFlows{Org: 1, Revision: 200000, IDs: map[string]string{"P-1": "a", "D-2": "b"}}
	base.Window.End = 200000
	base.Window.Mapped = 199000
	base.Window.Format = "katvero-akvorado-1"
	valid := func(f inventoryFlows, org, synced, now int64) bool {
		return validFeed(context.Background(), tx, &f, org, synced, now)
	}
	if !valid(base, 1, 200000, 200000) || valid(base, 2, 200000, 200000) || valid(base, 1, 199984, 200000) || valid(base, 1, 200151, 200151) {
		t.Fatal("owner or freshness check")
	}
	for _, ids := range []map[string]string{{"P-1": "a", "D-1": "c"}, {"P-1": "a", "P-2": "a"}, {"P-1": "b", "D-2": "a"}, {"P-1": "a", "D-1": "unknown"}} {
		f := base
		f.IDs = ids
		if valid(f, 1, 200000, 200000) {
			t.Fatal("invalid device accepted")
		}
	}
	base.Revision--
	if valid(base, 1, 200000, 200000) {
		t.Fatal("wrong inventory revision")
	}
}
