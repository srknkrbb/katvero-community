// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestReadAnalysis(t *testing.T) {
	for _, v := range []struct {
		flag, body string
		code       int
	}{{"0", "{}", 503}, {"1", `{"question":"why?","minutes":15,"url":"x"}`, 400}, {"1", `{"question":"password","minutes":15}`, 400}, {"1", `{"question":"why?","minutes":1}`, 400}} {
		t.Setenv("KATVERO_LOCAL_AI", v.flag)
		w := httptest.NewRecorder()
		serveAnalysis(w, httptest.NewRequest("POST", "/", strings.NewReader(v.body)))
		if w.Code != v.code {
			t.Fatal(w.Code)
		}
	}
}
func TestLocalQwen(t *testing.T) {
	if os.Getenv("TEST_LOCAL_QWEN") != "yes" {
		t.Skip()
	}
	for _, data := range []string{`{"Question":"What is the likely root cause?","Minutes":15,"Targets":2,"DownNow":1,"HadOutage":1,"Firing":1,"LogLines":120,"ErrorLines":15,"Refused":15,"Timeouts":0,"OutageWithErrors":1}`, `{"Question":"What is the likely root cause?","Minutes":15,"Targets":2,"DownNow":0,"HadOutage":0,"Firing":0,"LogLines":120,"ErrorLines":0,"Refused":0,"Timeouts":0,"OutageWithErrors":0}`} {
		w := httptest.NewRecorder()
		serveAnalysis(w, httptest.NewRequest("POST", "/", strings.NewReader(data)))
		if w.Code != 200 {
			t.Fatal(w.Code)
		}
		t.Log(w.Body.String())
	}
}
func TestPlanningValidation(t *testing.T) {
	d := rackUnit{Name: "A", Model: "Rack server", Kind: "Server", U: 2, Size: 2}
	p := capacityPlan{Customers: []planningCustomer{{Name: "Example", Racks: []cabinet{{"Rack", 4, []rackUnit{d}}}}}}
	migratePlan(&p)
	if !validPlan(p) {
		t.Fatal("valid rack")
	}
	d.Name = "B"
	d.U = 3
	r := &p.Customers[0].Datacenters[0].Racks[0]
	r.Devices = append(r.Devices, d)
	if validPlan(p) {
		t.Fatal("overlap")
	}
	r.Devices[1].U = 4
	if validPlan(p) {
		t.Fatal("overflow")
	}
}
func TestScopeIsolation(t *testing.T) {
	d := rackUnit{Name: "os", Model: "M", Kind: "Server", U: 1, Size: 1, Services: "Web, DB", Bindings: []targetBinding{{"Web", "logs:3100"}}}
	c := planningCustomer{Name: "A", Racks: []cabinet{{"Rack", 12, []rackUnit{d}}}}
	p := capacityPlan{Customers: []planningCustomer{c}}
	migratePlan(&p)
	if !validPlan(p) || p.Customers[0].Datacenters[0].Name != "Unassigned" {
		t.Fatal("legacy migration")
	}
	c.Name = "B"
	p.Customers = append(p.Customers, c)
	migratePlan(&p)
	if validPlan(p) {
		t.Fatal("shared target")
	}
	p.Customers = p.Customers[:1]
	for _, bad := range []targetBinding{{"Mail", "logs:3100"}, {"Web", ".*"}, {"DB", "bad\"}"}} {
		p.Customers[0].Datacenters[0].Racks[0].Devices[0].Bindings = []targetBinding{bad}
		if validPlan(p) {
			t.Fatal("invalid binding")
		}
	}
}

func TestRefusalUnits(t *testing.T) {
	n, count := 1, 15
	a := diagnosisReply{"1 refusal", "Verify the listener."}
	groundRefusals(observation{Minutes: 30, Targets: &n, DownNow: &n, Refused: &count}, &a)
	if !strings.Contains(a.Hypothesis, "30 minutes: 15.") || !strings.Contains(a.Hypothesis, "1 of 1") || a.Recommendation != "Verify the listener." {
		t.Fatal(a)
	}
}

func TestResourceClaims(t *testing.T) {
	cpu, ram, events, errors := 10, 3178, 2, 1
	a := diagnosisReply{"Low memory", "Increase memory"}
	groundCollector(observation{CollectorCPUPercent: &cpu, CollectorAvailableMiB: &ram, ApplicationEvents: &events, ApplicationErrors: &errors, Minutes: 15}, &a)
	if strings.Contains(a.Hypothesis, "Low") || !strings.Contains(a.Hypothesis, "3178 MiB") || !strings.Contains(a.Hypothesis, "Of 2 application events, 1") || strings.Contains(a.Recommendation, "Increase") {
		t.Fatal(a)
	}
}
