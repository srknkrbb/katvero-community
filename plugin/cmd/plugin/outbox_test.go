package main

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestOutboxScopeAndAtomicAudit(t *testing.T) {
	oldDir, oldInv := outboxDir, inventoryDir
	outboxDir = t.TempDir()
	inventoryDir = t.TempDir()
	defer func() { outboxDir, inventoryDir = oldDir, oldInv }()
	p := Plugin{orgID: 1, msp: &mspConfig{Office: 1, Customers: []mspCustomer{{Org: 2, Devices: true, Source: "assets", Planners: []string{"planner"}}}}}
	db, err := sql.Open("sqlite", filepath.Join(outboxDir, "org-2.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	sqlRun := func(s string) {
		t.Helper()
		if _, err := db.Exec(s); err != nil {
			t.Fatal(err)
		}
	}
	sqlRun(`CREATE TABLE queue_scope(singleton,org);INSERT INTO queue_scope VALUES(1,3);
 CREATE TABLE digests(id TEXT PRIMARY KEY,body,submitted);
 CREATE TABLE dispatch(id TEXT PRIMARY KEY,owner,phase,due,attempts);
 CREATE TABLE queue_receipt(id,at);
 CREATE TABLE queue_audit(revision INTEGER PRIMARY KEY,id,actor,action,at);
 WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<26)
 INSERT INTO digests SELECT printf('%064d',n),'private-body',0 FROM numbers;`)
	call := func(method, path, body string, want int) string {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		p.outbox(w, r, "msp/servers/2/outbox", "planner", "Editor")
		if w.Code != want || strings.Contains(w.Body.String(), "private-body") {
			t.Fatalf("unexpected response %d", w.Code)
		}
		return w.Body.String()
	}
	call("GET", "/", "", 503)
	sqlRun("UPDATE queue_scope SET org=2")
	for page, size := range map[string]int{"0": 25, "1": 1} {
		var result struct {
			Items []dispatchRow
			More  bool
		}
		if json.Unmarshal([]byte(call("GET", "/?page="+page, "", 200)), &result) != nil || len(result.Items) != size || result.More != (size == 25) {
			t.Fatal("pagination")
		}
	}
	sqlRun("CREATE TRIGGER reject_event BEFORE INSERT ON queue_audit BEGIN SELECT RAISE(ABORT,'audit failed'); END")
	body := `{"ID":"` + strings.Repeat("0", 63) + `1","State":"pending","Action":"hold"}`
	call("POST", "/", body, 503)
	var n int
	if db.QueryRow("SELECT count(*) FROM dispatch").Scan(&n) != nil || n != 0 {
		t.Fatal("mutation without audit")
	}
	sqlRun("DROP TRIGGER reject_event")
	call("POST", "/", body, 200)
	call("POST", "/", body, 409)
}
