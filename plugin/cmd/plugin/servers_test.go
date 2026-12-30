package main

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestServerTagsAndAddress(t *testing.T) {
	example := serverSpec{Name: "WEB-01", Address: "2001:0db8::1", Site: "Primary", Role: "API", OS: "linux", Environment: "test", Tags: []string{"ERP", "erp", "ödeme"}}
	if !example.normalize() || example.Address != "2001:db8::1" || example.Name != "web-01" || strings.Join(example.Tags, ",") != "erp,ödeme" {
		t.Fatal("normalization")
	}
	for _, address := range []string{"", "127.0.0.1", "::", "10.0.1.0/24", "*.example.test", "user@example.test", "example.test:443", "https://example.test", "1.2.3.999", "fd00::1%en0", "169.254.1.1"} {
		v := example
		v.Address = address
		if v.normalize() {
			t.Error("unexpected address", address)
		}
	}
	for _, tag := range []string{"", "tag,tag", "two words", "<html>", strings.Repeat("a", 33)} {
		v := example
		v.Tags = []string{tag}
		if v.normalize() {
			t.Error("invalid tag accepted")
		}
	}
}

func TestServerRegister(t *testing.T) {
	old := testLabDir
	root := t.TempDir()
	testLabDir = root
	t.Cleanup(func() { testLabDir = old })
	dir := filepath.Join(root, "org-1")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, "cases.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE katvero_owner(id INTEGER PRIMARY KEY,org INTEGER);INSERT INTO katvero_owner VALUES(1,1)"); err != nil {
		t.Fatal(err)
	}
	p := Plugin{snapshotDir: filepath.Join(root, "org-3"), orgID: 3, msp: &mspConfig{Office: 3, Readers: []string{"reader"}, Customers: []mspCustomer{{Org: 1, Devices: true, Planners: []string{"planner"}}, {Org: 2, Devices: true}}}}
	request := func(path, body string) *httptest.ResponseRecorder {
		method := "GET"
		if body != "" {
			method = "POST"
		}
		w := httptest.NewRecorder()
		p.servers(w, httptest.NewRequest(method, "/"+path, strings.NewReader(body)), path, "planner", "Editor")
		return w
	}
	url := "msp/servers/1"
	spec := serverSpec{Name: "web-01", Address: "10.8.1.2", OS: "windows", Role: "web", Site: "drc", Environment: "test", Tags: []string{"site01"}}
	raw, _ := json.Marshal(spec)
	if request("msp/servers/2", string(raw)).Code != 403 || request(url, strings.TrimSuffix(string(raw), "}")+`,"Extra":1}`).Code != 400 {
		t.Fatal("scope")
	}
	if request(url, string(raw)).Code != 200 {
		t.Fatal("create")
	}
	spec.ID = 1
	spec.Revision = 1
	spec.Role = "sql"
	raw, _ = json.Marshal(spec)
	responses := make(chan int, 2)
	for range 2 {
		go func() { responses <- request(url, string(raw)).Code }()
	}
	first, second := <-responses, <-responses
	if first+second != 609 || first != 200 && second != 200 {
		t.Fatal("concurrent update", first, second)
	}
	var v serverList
	if json.Unmarshal(request(url+"/1", "").Body.Bytes(), &v) != nil || len(v.Servers) != 2 || v.Servers[0].Role != "sql" || v.Servers[1].Role != "web" {
		t.Fatal("history")
	}
	if _, err = db.Exec("CREATE TRIGGER reject_change BEFORE INSERT ON server_revisions BEGIN SELECT RAISE(ABORT,'test'); END"); err != nil {
		t.Fatal(err)
	}
	spec.Revision = 2
	spec.Archived = true
	raw, _ = json.Marshal(spec)
	if request(url, string(raw)).Code != 503 || json.Unmarshal(request(url, "").Body.Bytes(), &v) != nil || v.Servers[0].Archived || v.Servers[0].Revision != 2 {
		t.Fatal("failed audit should roll back")
	}
	if _, err = db.Exec("UPDATE katvero_owner SET org=2"); err != nil {
		t.Fatal(err)
	}
	if request(url, "").Code != 403 || request(url, string(raw)).Code != 403 {
		t.Fatal("misplaced file")
	}
}
