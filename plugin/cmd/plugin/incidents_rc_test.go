package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"signalbrief/internal/brief"
	"testing"
	"time"
)

func TestIncidentBatch(t *testing.T) {
	old := inventoryDir
	inventoryDir = t.TempDir()
	defer func() { inventoryDir = old }()
	p := Plugin{orgID: 2, snapshotDir: t.TempDir(), msp: &mspConfig{Office: 2, SyncInventory: true, Readers: []string{"reader"}, Customers: []mspCustomer{{Org: 1, Devices: true, Source: "assets", Planners: []string{"planner"}}}}}
	var input struct {
		Assets []brief.Asset
		Event  brief.Event
	}
	sample := os.Getenv("KATVERO_SAMPLE")
	b := []byte(`{"assets":[{"site":"primary","name":"node-1.example.test"}],"event":{"alerts":[{"status":"firing","startsAt":"2026-01-01T00:00:00Z","fingerprint":"first","labels":{"device":"node-1","site":"primary","incident_signal":"path"}},{"status":"firing","startsAt":"2026-01-01T00:00:00Z","fingerprint":"second","labels":{"site":"primary","host":"node-1","incident_signal":"delivery"}}]}}`)
	if sample != "" {
		b, _ = os.ReadFile(sample)
	}
	if json.Unmarshal(b, &input) != nil {
		t.Fatal("input")
	}
	file := filepath.Join(inventoryDir, "org-1.assets.db")
	db, e := sql.Open("sqlite", file)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if _, e = db.Exec("CREATE TABLE katvero_owner(id,org);INSERT INTO katvero_owner VALUES(1,1);CREATE TABLE katvero_assets(site,name,last_seen)"); e != nil {
		t.Fatal(e)
	}
	now := time.Now().Unix()
	for _, a := range input.Assets {
		if _, e = db.Exec("INSERT INTO katvero_assets VALUES(?,?,?)", a.Site, a.Name, now); e != nil {
			t.Fatal(e)
		}
	}
	post := func(login, role, path string, status int) []byte {
		t.Helper()
		payload, _ := json.Marshal(input.Event)
		r := httptest.NewRequest("POST", "/", bytes.NewReader(payload))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		p.incidentsRC(w, r, "msp/servers/1/"+path, login, role)
		if w.Code != status {
			t.Fatalf("expected %d got %d", status, w.Code)
		}
		return w.Body.Bytes()
	}
	post("reader", "Viewer", "mail-hint", 403)
	post("other", "Editor", "mail-hint", 403)
	post("reader", "Viewer", "alert-batch", 403)
	post("other", "Editor", "alert-batch", 403)
	if _, e = db.Exec("UPDATE katvero_owner SET org=3"); e != nil {
		t.Fatal(e)
	}
	post("planner", "Editor", "alert-batch", 503)
	if _, e = db.Exec("UPDATE katvero_owner SET org=1"); e != nil {
		t.Fatal(e)
	}
	if sample == "" {
		for i := range input.Event.Alerts {
			input.Event.Alerts[i].Labels["severity"] = "critical"
		}
		post("planner", "Editor", "mail-hint", 400)
		for i := range input.Event.Alerts {
			input.Event.Alerts[i].Labels["severity"] = "warning"
		}
		post("planner", "Editor", "mail-hint", 200)
		store, err := brief.Open(filepath.Join(p.snapshotDir, "customer-1.db"))
		if err != nil {
			t.Fatal(err)
		}
		if rows, err := (brief.Engine{DB: store}).List(1); err != nil || len(rows) != 0 {
			t.Fatal("pending case written")
		}
		store.Close()
	}
	var cases []brief.Case
	if json.Unmarshal(post("planner", "Editor", "alert-batch", 200), &cases) != nil || len(cases) == 0 {
		t.Fatal("no cases")
	}
	if sample == "" {
		if len(cases) != 1 || len(cases[0].Signals) != 2 || cases[0].Route != "standard" {
			t.Fatal("fallback")
		}
		post("planner", "Editor", "alerts", 200)
	} else {
		for _, c := range cases {
			if c.Route != "local" || c.State != "preview" {
				t.Fatal("local model failed")
			}
		}
		t.Log("local cases", len(cases))
	}
	post("planner", "Editor", "alert-batch", 200)
	store, e := brief.Open(filepath.Join(p.snapshotDir, "customer-1.db"))
	if e != nil {
		t.Fatal(e)
	}
	defer store.Close()
	var n int
	if store.QueryRow("SELECT count(*) FROM incidents").Scan(&n) != nil || n != len(cases) {
		t.Fatal("replay")
	}
	past := time.Now().Add(-time.Minute)
	if os.Chtimes(file, past, past) != nil {
		t.Fatal("time")
	}
	post("planner", "Editor", "alert-batch", 503)
}
