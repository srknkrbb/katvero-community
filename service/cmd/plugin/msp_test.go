package main

import (
	"os"
	"path/filepath"
	"testing"

	"signalbrief/internal/brief"
)

func TestPortfolioMetrics(t *testing.T) {
	root := t.TempDir()
	org := filepath.Join(root, "org-1")
	if err := os.Mkdir(org, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := brief.Open(filepath.Join(org, "cases.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = bindStore(db, 1); err != nil {
		t.Fatal(err)
	}
	if err = ensureLab(db); err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO lab_operations(id,profile,created,stage,plan) VALUES
 ('1','disk',3999000,'planned','a'),
 ('2','disk',3999000,'planned','b'),
 ('3','disk',3999099,'queued',NULL),
 ('4','disk',3999100,'retry',NULL),
 ('5','disk',1,'healthy',NULL),
 ('6','monitor',3998000,'blocked',NULL);
 INSERT INTO lab_interventions(id,state,created,decided,started) VALUES
 ('a','approved',3999000,3999900,0),
 ('b','healthy',3999000,0,3999901),
 ('c','pending',3998200,0,0),
 ('d','pending',3998201,0,0)`)
	if err != nil {
		t.Fatal(err)
	}
	c := mspCustomer{Org: 1, Critical: []string{"disk"}, SLA: 900}
	s, err := mspRead(t.Context(), root, c, 4000000)
	if err != nil {
		t.Fatal(err)
	}
	if s.Met != 1 || s.Missed != 2 || s.Awaiting != 1 || s.Pending != 1 || s.Approved != 1 || s.Expired != 1 || s.Queue != 2 || s.Critical["disk"] != 3 || s.Critical["monitor"] != 1 || s.OldestUnanswered != 3999099 {
		t.Fatalf("unexpected metrics %+v", s)
	}
	detail, err := readMSPStats(t.Context(), root, c, 4000000, true)
	if err != nil {
		t.Fatal(err)
	}
	disk := detail.Devices["lab-disk-01"]
	if len(s.Devices) != 0 || len(disk.Open) != 3 || len(disk.History) != 2 || disk.Open[0].Alert != "VolumeSpaceLow" || disk.History[0].State != "healthy" || len(detail.Devices["lab-monitor-01"].Open) != 1 {
		t.Fatal("device association")
	}
	c.Org = 2
	other := filepath.Join(root, "org-2")
	if _, err = mspRead(t.Context(), root, c, 4000000); err == nil {
		t.Fatal("missing tenant")
	}
	if err = os.Symlink(org, other); err != nil {
		t.Fatal(err)
	}
	if _, err = mspRead(t.Context(), root, c, 4000000); err == nil {
		t.Fatal("alias")
	}
	if err = os.Rename(org, filepath.Join(root, "org-3")); err != nil {
		t.Fatal(err)
	}
	c.Org = 3
	if _, err = mspRead(t.Context(), root, c, 4000000); err == nil {
		t.Fatal("foreign owner")
	}
}

func TestPortfolioHealth(t *testing.T) {
	r := mspRow{Stats: &mspStats{}}
	check := func(status string) {
		t.Helper()
		r.classify()
		if r.Status != status {
			t.Fatalf("%s expected %s", r.Status, status)
		}
	}
	check("unknown")
	r.Health = &mspHealth{Model: true, Memory: true, Ansible: true, Age: 60, RPO: 60, Duration: 30, RTO: 30, LastDrill: 1}
	check("healthy")
	r.Health.Age++
	check("attention")
	r.Health.Age--
	r.Health.Duration++
	check("attention")
	r.Health = nil
	r.Stats.Critical = map[string]int{"disk": 1}
	check("critical")
	r.Stats = nil
	check("unknown")
}

func TestPortfolioRiskAndPlans(t *testing.T) {
	c := mspCustomer{Org: 1, Package: "Plus", Until: 1100, Planners: []string{"editor"}, Checks: []string{"disk"}}
	if !c.permits("editor", "disk", 1099) || c.permits("editor", "disk", 1100) || c.permits("other", "disk", 1099) || c.permits("editor", "monitor", 1099) {
		t.Fatal("invalid entitlement")
	}
	c.Package = "Core"
	if c.permits("editor", "disk", 1000) {
		t.Fatal("core must not run plans")
	}
	c.Package = "Plus"
	days := 30
	s := &mspStats{Critical: map[string]int{"disk": 1}, OldestUnanswered: 925, Allowed: map[string]bool{"disk": true}}
	r := mspRow{Stats: s, SLA: 100}
	r.assess(c, "editor", 1000)
	if r.Insight.Risk != nil {
		t.Fatal("partial score")
	}
	r.Health = &mspHealth{Model: true, Memory: true, Ansible: true, LastDrill: 1, Capacity: &capacityForecast{Days: &days}}
	r.assess(c, "editor", 1000)
	if *r.Insight.Risk != 50 || len(r.Insight.Checks) != 1 {
		t.Fatal("SLA warning or capacity")
	}
	s.Paused = true
	s.Critical["disk"] = 5
	s.Missed = 1
	r.Health.Alerts = 1
	r.assess(c, "editor", 1026)
	if *r.Insight.Risk != 100 || len(r.Insight.Checks) != 0 {
		t.Fatal("pause or score cap")
	}
}

func TestMSPDeviceScope(t *testing.T) {
	old := testLabDir
	testLabDir = "/lab"
	t.Cleanup(func() { testLabDir = old })
	p := Plugin{orgID: 3, msp: &mspConfig{Office: 3, Readers: []string{"reader"}, Customers: []mspCustomer{
		{Org: 1, Devices: true, Planners: []string{"planner"}}, {Org: 2, Devices: true}, {Org: 4, Devices: false},
	}}}
	for _, tc := range []struct {
		id, login, role string
		want            bool
	}{
		{"1", "planner", "Editor", true}, {"2", "planner", "Editor", false}, {"2", "reader", "Viewer", true},
		{"4", "reader", "Viewer", false}, {"1", "other", "Viewer", false}, {"1", "reader", "Admin", false},
		{"01", "reader", "Viewer", false}, {"2/1", "reader", "Viewer", false},
	} {
		if _, ok := p.deviceCustomer(tc.id, tc.login, tc.role); ok != tc.want {
			t.Fatalf("unexpected access %v", tc)
		}
	}
}
