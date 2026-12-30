package main

import "testing"

func TestMonitorTypes(t *testing.T) {
	for _, tc := range []struct{ os, service, want string }{
		{"windows", "", "winrm"}, {"linux", "", "ssh"}, {"switch", "", "snmpv3"}, {"firewall", "", "snmpv3"}, {"storage", "", "https"},
		{"windows", "mssql", "sql"}, {"linux", "postgresql", "postgres"}, {"windows", "iis", "https"}, {"other", "vcenter", "https"}, {"linux", "http", "https"},
		{"linux", "iis", ""}, {"switch", "mssql", ""}, {"other", "", ""}, {"linux", "unlisted", ""},
	} {
		s := serverSpec{OS: tc.os, Service: tc.service, Site: "primary", Profile: "read"}
		if got := targetKind(s); got != tc.want {
			t.Fatalf("%v got %s", tc, got)
		}
		if tc.want == "" {
			continue
		}
		m := monitorPlan{Profiles: []monitorProfile{{Name: "read", Site: "primary", Kind: tc.want}}}
		if !m.compatible(s) {
			t.Fatal("valid scope rejected")
		}
		s.Site = "drc"
		if m.compatible(s) {
			t.Fatal("wrong site")
		}
	}
}
func TestNetworkPlanning(t *testing.T) {
	var m monitorPlan
	rows := []serverEntry{
		{serverSpec: serverSpec{Site: "a", Address: "192.0.2.10"}},
		{serverSpec: serverSpec{Site: "a", Address: "192.0.2.11"}},
		{serverSpec: serverSpec{Site: "a", Address: "2001:db8:1::1"}},
		{serverSpec: serverSpec{Site: "a", Address: "example.test"}},
		{serverSpec: serverSpec{Site: "a", Address: "198.51.100.2", Archived: true}},
	}
	if hints := m.suggest(rows); len(hints) != 2 || hints[0].Prefix != "192.0.2.0/24" || hints[1].Prefix != "2001:db8:1::/64" {
		t.Fatal("suggestions")
	}
	c := planChange{Action: "add-network", Site: "a"}
	for _, prefix := range []string{"192.0.2.1/24", "0.0.0.0/0", "::/0", "host.test", "ff02::/16", "127.0.0.0/8", "::ffff:192.0.2.0/120"} {
		c.Prefix = prefix
		if m.change(c, nil) != 400 {
			t.Fatal("invalid prefix", prefix)
		}
	}
	c.Prefix = "192.0.2.0/24"
	if m.change(c, nil) != 200 || len(m.suggest(rows)) != 1 {
		t.Fatal("add network")
	}
	c.Prefix = "192.0.2.128/25"
	if m.change(c, nil) != 409 {
		t.Fatal("overlap")
	}
	c.Site = "b"
	if m.change(c, nil) != 200 {
		t.Fatal("separate sites")
	}
	c.Action = "remove-network"
	if m.change(c, nil) != 200 || len(m.Networks) != 1 {
		t.Fatal("remove")
	}
}
func TestBoundProfile(t *testing.T) {
	var m monitorPlan
	c := planChange{Action: "add-profile", Name: "read", Site: "primary", Kind: "ssh"}
	if m.change(c, nil) != 200 || m.change(c, nil) != 409 {
		t.Fatal("duplicate")
	}
	c.Action = "remove-profile"
	if m.change(c, []serverEntry{{serverSpec: serverSpec{Profile: "read", Archived: true}}}) != 409 {
		t.Fatal("archived reference")
	}
	if m.change(c, nil) != 200 || len(m.Profiles) != 0 {
		t.Fatal("remove")
	}
}
