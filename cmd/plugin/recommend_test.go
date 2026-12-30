package main

import "testing"

func TestRecommendations(t *testing.T) {
	for _, tc := range []struct{ role, check, kind string }{
		{"windows", "Security", "winrm"}, {"windows", "Application", "winrm"}, {"windows", "System", "winrm"},
		{"iis", "iis_metrics", "winrm"}, {"iis", "http_probe", ""}, {"mssql", "sql_backup", "sql"},
		{"mssql", "sql_metrics", "sql"}, {"linux", "node_exporter", "ssh"}, {"linux", "syslog", "ssh"},
		{"switch", "snmp_metrics", "snmpv3"}, {"firewall", "flows", "snmpv3"},
	} {
		roles := []string{tc.role}
		if tc.role == "iis" || tc.role == "mssql" {
			roles = append(roles, "windows")
		}
		e := &assetEvidence{Services: roles, Checks: map[string]string{}, Profiles: map[string]string{tc.kind: "candidate:demo", "winrm": "candidate:sample"}}
		for _, tip := range recommend(e) {
			e.Checks[tip.Control] = "ok"
		}
		e.Checks["irrelevant"] = "failed"
		if len(recommend(e)) != 0 {
			t.Fatal("healthy device")
		}
		for status, op := range map[string]string{"missing": "add", "failed": "repair", "unknown": "inspect"} {
			e.Checks[tc.check] = status
			got := recommend(e)
			if len(got) != 1 || got[0].Action != op || got[0].Profile != tc.kind || got[0].Control != tc.check {
				t.Fatal(tc, got)
			}
		}
		if tc.kind != "" {
			e.Profiles[tc.kind] = "ambiguous"
			if recommend(e)[0].Action != "profile" {
				t.Fatal(tc)
			}
			e.Profiles[tc.kind] = "review"
			if recommend(e)[0].Action != "identity" {
				t.Fatal(tc)
			}
		}
		e.Stale = true
		if len(recommend(e)) > 0 {
			t.Fatal("stale")
		}
	}
}

func TestRecommendationOrderAndScope(t *testing.T) {
	e := &assetEvidence{
		Services: []string{"windows", "iis", "mssql"},
		Checks:   map[string]string{"sql_backup": "missing", "metrics": "missing", "alerts": "unknown", "winrm": "ok", "Application": "ok", "Security": "failed", "System": "ok", "http_probe": "ok", "iis_metrics": "ok", "sql_metrics": "ok", "flows": "failed"},
		Profiles: map[string]string{"winrm": "candidate:lab", "sql": "candidate:lab"},
	}
	tips := recommend(e)
	want := []string{"Security", "sql_backup", "metrics", "alerts"}
	if len(tips) != len(want) {
		t.Fatal(tips)
	}
	for i, k := range want {
		if tips[i].Control != k || tips[i].Priority != []int{1, 1, 2, 3}[i] {
			t.Fatal(tips)
		}
	}
	e.Services = []string{"unrecognized"}
	if recommend(e) != nil || recommend(nil) != nil {
		t.Fatal("no actionable evidence")
	}
}
