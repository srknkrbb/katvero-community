package simulation

import (
	"encoding/json"
	"testing"
)

func TestGraph(t *testing.T) {
	yes, no := true, false
	in := Input{1, []Group{
		{"A", "vm", "ready", 7, &yes, &no, &no, &no},
		{"A", "device", "ready", 7, &yes, &no, &yes, &no},
		{"B", "windows", "ready", 2, &yes, &yes, &yes, &yes},
		{"B", "excluded", "held", 3, &no, &no, &no, &no}}}
	s, e := Analyze(in)
	if e != nil || s.Eligible != 16 || s.Excluded != 3 || s.Unique != 14 {
		t.Fatal(s, e)
	}
	if p := s.Plans[2]; p.Direct != 7 || p.Indirect != 7 || p.Total != 14 || p.Status != "waiting" {
		t.Fatal(p)
	}
	for _, p := range s.Plans {
		if p.Zone == "B" && p.Total != 0 {
			t.Fatal("cross-site")
		}
	}
	var tasks map[string]Task
	json.Unmarshal(catalog, &tasks)
	m := tasks["metric_scope"]
	m.Depends = []string{"rule_scope"}
	tasks["metric_scope"] = m
	if _, err := calculate(in, tasks); err == nil {
		t.Fatal("cycle")
	}
	in.Groups[0].Logs = nil
	if _, err := Analyze(in); err == nil {
		t.Fatal("missing observation")
	}
}
