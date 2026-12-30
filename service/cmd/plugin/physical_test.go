package main

import (
	"encoding/json"
	"fmt"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"signalbrief/internal/brief"
	"strings"
	"testing"
)

func physicalLab(t *testing.T, root string) *Plugin {
	t.Helper()
	old := testLabDir
	testLabDir = root
	t.Cleanup(func() { testLabDir = old })
	p := &Plugin{snapshotDir: filepath.Join(root, "org-3"), orgID: 3, msp: &mspConfig{Office: 3, Readers: []string{"reader"}}}
	for _, id := range []int64{1, 2} {
		dir := filepath.Join(root, fmt.Sprint("org-", id))
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		db, err := brief.Open(filepath.Join(dir, "cases.db"))
		if err != nil {
			t.Fatal(err)
		}
		if err = bindStore(db, id); err != nil {
			t.Fatal(err)
		}
		db.Close()
		p.msp.Customers = append(p.msp.Customers, mspCustomer{Org: id, Devices: true, Planners: []string{"planner"}})
	}
	return p
}
func labIdentity(r *http.Request, login, role string) *http.Request {
	return r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: 3, User: &backend.User{Login: login, Role: role}}))
}
func TestPhysicalSQLite(t *testing.T) {
	root := t.TempDir()
	p := physicalLab(t, root)
	request := func(id int, login, role, body string, status int) physicalView {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "POST"
		}
		w := httptest.NewRecorder()
		p.serve(w, labIdentity(httptest.NewRequest(method, fmt.Sprintf("/msp/servers/%d/physical", id), strings.NewReader(body)), login, role))
		if w.Code != status {
			t.Fatalf("unexpected status %d expected %d", w.Code, status)
		}
		var v physicalView
		if status == 200 && json.Unmarshal(w.Body.Bytes(), &v) != nil {
			t.Fatal("bad response")
		}
		return v
	}
	seed := `{"Mode":"seed","Prefix":"192.0.2.0/24","Revision":0}`
	request(1, "reader", "Viewer", seed, 403)
	request(1, "stranger", "Editor", "", 403)
	request(1, "planner", "Editor", seed, 200)
	request(1, "planner", "Editor", seed, 409)
	request(1, "planner", "Editor", `{"Mode":"baseline","Address":"198.51.100.44","Profile":"orion-access","Revision":3}`, 400)
	request(1, "planner", "Editor", `{"Mode":"baseline","State":"eligible","Revision":3}`, 400)
	request(1, "planner", "Editor", `{"Mode":"stopped","Address":"192.0.2.40","Profile":"fixture-1-40-backup","Revision":3}`, 400)
	retry := `{"Mode":"baseline","Address":"192.0.2.43","Profile":"fixture-1-43%s","Revision":%d}`
	request(1, "planner", "Editor", fmt.Sprintf(retry, "", 3), 200)
	request(1, "planner", "Editor", fmt.Sprintf(retry, "-backup", 4), 200)
	request(1, "planner", "Editor", `{"Mode":"baseline","Address":"192.0.2.44","Profile":"atlas-edge","Revision":5}`, 200)
	p = physicalLab(t, root)
	v := request(1, "reader", "Viewer", "", 200)
	if v.Editable || v.Revision != 6 || len(v.Events) != 6 || v.Events[3].State != "readback" || v.Events[4].State != "eligible" || v.Events[5].Profile != "atlas-edge" {
		t.Fatal("history lost after restart")
	}
	if len(request(2, "reader", "Viewer", "", 200).Events) != 0 {
		t.Fatal("cross tenant")
	}
	for i := 6; i < 109; i++ {
		v = request(1, "planner", "Editor", fmt.Sprintf(retry, "", i), 200)
	}
	if len(v.Events) != 104 || v.Events[3].Profile != "fixture-1-43-backup" {
		t.Fatal("lost active binding")
	}
	p.msp.Customers[0].Planners = nil
	request(1, "planner", "Editor", "", 403)
	testLabDir = ""
	request(1, "reader", "Viewer", "", 403)
}

func TestPhysicalConcurrentClients(t *testing.T) {
	p := physicalLab(t, t.TempDir())
	const path = "/msp/servers/1/physical"
	send := func(body string) *httptest.ResponseRecorder {
		r := labIdentity(httptest.NewRequest("POST", path, strings.NewReader(body)), "planner", "Editor")
		w := httptest.NewRecorder()
		p.serve(w, r)
		return w
	}
	if send(`{"Mode":"seed","Prefix":"192.0.2.0/24","Revision":0}`).Code != 200 {
		t.Fatal("seed")
	}
	results := make(chan int, 2)
	for _, profile := range []string{"fixture-1-43", "fixture-1-43-backup"} {
		go func() {
			results <- send(fmt.Sprintf(`{"Mode":"baseline","Address":"192.0.2.43","Profile":"%s","Revision":3}`, profile)).Code
		}()
	}
	a, b := <-results, <-results
	if !(a == 200 && b == 409 || b == 200 && a == 409) {
		t.Fatal(a, b)
	}
}

func TestLegacyImport(t *testing.T) {
	p := physicalLab(t, t.TempDir())
	const path = "/msp/servers/1/physical"
	send := func(rev int64, events []legacyCheck, want int) physicalView {
		t.Helper()
		raw, err := json.Marshal(physicalAction{Revision: &rev, Mode: "import", Legacy: events})
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		p.serve(w, labIdentity(httptest.NewRequest("POST", path, strings.NewReader(string(raw))), "planner", "Editor"))
		if w.Code != want {
			t.Fatalf("%d expected %d", w.Code, want)
		}
		var v physicalView
		if want == 200 && json.Unmarshal(w.Body.Bytes(), &v) != nil {
			t.Fatal("invalid response")
		}
		return v
	}
	a := legacyCheck{1, "baseline", "192.0.2.43", "fixture-1-43-backup", 300}
	b := legacyCheck{1, "baseline", "192.0.2.43", "fixture-1-43", 100}
	bad := b
	bad.Org = 2
	send(0, []legacyCheck{a, bad}, 400)
	v := send(0, []legacyCheck{a, a, b}, 200)
	if len(v.Events) != 2 || v.Imported != 2 || v.Skipped != 1 || v.Events[1].At != 300 || v.Revision != 2 {
		t.Fatal("initial import, sort or rollback")
	}
	v = send(v.Revision, []legacyCheck{a, b}, 200)
	if v.Skipped != 2 || v.Imported != 0 || v.Revision != 2 {
		t.Fatal("repeat")
	}
	b.At = 101
	v = send(v.Revision, []legacyCheck{b}, 200)
	if v.Imported != 1 || len(v.Events) != 3 || v.Events[2].State != "eligible" {
		t.Fatal("distinct retry")
	}
	var many []legacyCheck
	for i := 400; i < 510; i++ {
		item := b
		item.At = int64(i)
		many = append(many, item)
	}
	v = send(v.Revision, many, 200)
	v = send(v.Revision, []legacyCheck{a, b}, 200)
	if len(v.Events) != 100 || v.Skipped != 2 || v.Events[0].At != 300 {
		t.Fatal("retention and receipts")
	}
}

func TestLegacyAlreadyInSQLite(t *testing.T) {
	p := physicalLab(t, t.TempDir())
	const path = "/msp/servers/1/physical"
	post := func(action physicalAction) physicalView {
		t.Helper()
		raw, err := json.Marshal(action)
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		p.serve(w, labIdentity(httptest.NewRequest("POST", path, strings.NewReader(string(raw))), "planner", "Editor"))
		var view physicalView
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &view) != nil {
			t.Fatal("import request failed", w.Code)
		}
		return view
	}
	var rev int64
	seed := post(physicalAction{Mode: "seed", Prefix: "192.0.2.0/24", Revision: &rev})
	e := seed.Events[0]
	batch := []legacyCheck{{1, e.Mode, e.Address, e.Profile, e.At}, {1, "baseline", "192.0.2.43", "fixture-1-43", e.At - 2}, {1, "baseline", "192.0.2.43", "fixture-1-43-backup", e.At - 1}}
	first := post(physicalAction{Revision: &seed.Revision, Mode: "import", Legacy: batch})
	if first.Imported != 2 || first.Skipped != 1 || len(first.Events) != 5 {
		t.Fatal("overlap with existing checks")
	}
	again := post(physicalAction{Revision: &first.Revision, Mode: "import", Legacy: batch})
	if again.Imported != 0 || again.Skipped != 3 || again.Revision != first.Revision || len(again.Events) != 5 {
		t.Fatal("duplicate after retry")
	}
}
