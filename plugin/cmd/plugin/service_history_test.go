package main

import (
	"context"
	"database/sql"
	"testing"
)

func TestHistoryScopeAndLimit(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE intervention(org,asset,site,run,decided,control,outcome,checks,solution)"); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 23; i++ {
		if _, err = db.Exec(`INSERT INTO intervention VALUES(1,'id','primary',printf('%024x',?),?,'syslog','healthy','[]','')`, i, i); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = db.Exec(`INSERT INTO intervention VALUES (2,'id','primary','aaaaaaaaaaaaaaaaaaaaaaaa',30,'syslog','rolled_back','[]',''),(1,'id','drc','bbbbbbbbbbbbbbbbbbbbbbbb',31,'syslog','rolled_back','[]','')`); err != nil {
		t.Fatal(err)
	}
	a := []discoveredAsset{{ID: "id", Site: "primary"}, {ID: "id", Site: "drc"}, {ID: "other", Site: "primary"}}
	if err = attachHistory(context.Background(), db, 1, a); err != nil {
		t.Fatal(err)
	}
	if len(a[0].History) != 20 || a[0].History[0].At != 23 || a[0].History[19].At != 4 || len(a[1].History) != 1 || len(a[2].History) != 0 {
		t.Fatal("unexpected history scope or order")
	}
}

func TestArchivePage(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(`CREATE TABLE archived(org INTEGER,asset TEXT,site TEXT,run TEXT,decided INTEGER,control TEXT,outcome TEXT,checks TEXT,solution TEXT);
 WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<24)
 INSERT INTO archived SELECT 1,'id','primary',printf('%024x',i),i,'syslog',CASE WHEN i=2 THEN 'rolled_back' ELSE 'healthy' END,'[]','' FROM n;
 INSERT INTO archived SELECT 2,asset,site,run,decided,control,outcome,checks,solution FROM archived WHERE org=1;`); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	assets := []discoveredAsset{{ID: "id", Site: "primary"}, {ID: "id", Site: "drc"}}
	attachArchiveCounts(ctx, db, 1, assets)
	if assets[0].Archived != 24 || assets[0].ArchivedRollbacks != 1 || assets[1].Archived != 0 {
		t.Fatal("count scope")
	}
	for _, c := range []struct {
		start, end int64
		offset     int
		rollback   bool
		n          int
	}{
		{1, 25, 0, false, 21}, {1, 25, 20, false, 4}, {2, 3, 0, true, 1}, {3, 25, 0, true, 0}, {1, 2, 0, false, 1}} {
		rows, err := archivePage(ctx, db, 1, "id", "primary", c.start, c.end, c.offset, c.rollback)
		if err != nil || len(rows) != c.n {
			t.Fatal(c, err, len(rows))
		}
	}
}
