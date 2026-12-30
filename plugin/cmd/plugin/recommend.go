package main

import (
	"sort"
	"strings"
)

// Only advise on checks scoped by the inventory publisher. Never dispatch a job.
type monitorTip struct {
	Control, Status, Action, Profile string
	Priority                         int
}

func recommend(e *assetEvidence) []monitorTip {
	if e == nil || e.Stale {
		return nil
	}
	controls := map[string]string{"metrics": "", "alerts": ""}
	for _, role := range e.Services {
		switch role {
		case "windows":
			for _, key := range []string{"winrm", "Application", "System", "Security"} {
				controls[key] = "winrm"
			}
		case "iis":
			controls["iis_metrics"] = "winrm"
			controls["http_probe"] = ""
		case "mssql":
			controls["sql_metrics"] = "sql"
			controls["sql_backup"] = "sql"
		case "linux":
			controls["node_exporter"] = "ssh"
			controls["syslog"] = "ssh"
		case "switch", "firewall":
			controls["snmp_metrics"] = "snmpv3"
			controls["syslog"] = "snmpv3"
			if role == "firewall" {
				controls["flows"] = "snmpv3"
			}
		default:
			return nil
		}
	}
	var tips []monitorTip
	for key, profile := range controls {
		status := e.Checks[key]
		if status == "ok" {
			continue
		}
		t := monitorTip{key, status, "add", profile, 2}
		switch status {
		case "failed":
			t.Action = "repair"
			t.Priority = 1
		case "missing":
			if key == "Security" || key == "sql_backup" {
				t.Priority = 1
			}
		default:
			t.Status = "unknown"
			t.Action = "inspect"
			t.Priority = 3
		}
		if profile != "" && !strings.HasPrefix(e.Profiles[profile], "candidate:") {
			t.Action = "profile"
		}
		for _, p := range e.Profiles {
			if p == "review" {
				t.Action = "identity"
			}
		}
		tips = append(tips, t)
	}
	sort.Slice(tips, func(i, j int) bool {
		if tips[i].Priority != tips[j].Priority {
			return tips[i].Priority < tips[j].Priority
		}
		return tips[i].Control < tips[j].Control
	})
	return tips
}
