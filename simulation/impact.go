// Package simulation evaluates anonymous evidence. It has no execution capability.
package simulation

import (
	_ "embed"
	"encoding/json"
	"errors"
	"slices"
	"sort"
)

//go:embed tasks.json
var catalog []byte

type Task struct {
	Name        string
	Categories  []string
	Field, Risk string
	Depends     []string
	Order       int
}
type Group struct {
	Zone, Category, State           string
	Count                           int
	Metric, Logs, Rules, Onboarding *bool
}
type Input struct {
	Format int
	Groups []Group
}
type Plan struct {
	ID, Zone, Task, Risk, Status                      string
	Scope, Direct, Indirect, Total, Required, Granted int
	Depends                                           []string
	CanVote                                           bool
}
type Impact struct {
	Eligible, Excluded, Unique int
	Plans                      []Plan
}

func (g Group) evidence(field string) bool {
	switch field {
	case "metric":
		return *g.Metric
	case "logs":
		return *g.Logs
	case "onboarding":
		return *g.Onboarding
	case "rules":
		return *g.Rules
	}
	return false
}
func Analyze(input Input) (Impact, error) {
	var tasks map[string]Task
	if err := json.Unmarshal(catalog, &tasks); err != nil {
		return Impact{}, err
	}
	return calculate(input, tasks)
}
func calculate(in Input, tasks map[string]Task) (Impact, error) {
	bad := errors.New("invalid coverage input or dependency graph")
	var out Impact
	if in.Format != 1 || len(in.Groups) < 1 || len(in.Groups) > 128 {
		return out, bad
	}
	order := make([]string, len(tasks))
	for id, t := range tasks {
		if t.Order < 0 || t.Order >= len(order) || order[t.Order] != "" || !slices.Contains([]string{"low", "medium", "high"}, t.Risk) {
			return out, bad
		}
		order[t.Order] = id
		for _, dep := range t.Depends {
			if prev, ok := tasks[dep]; !ok || prev.Order >= t.Order {
				return out, bad
			}
		}
	}
	plans := map[string]*Plan{}
	seen := map[string]bool{}
	for _, g := range in.Groups {
		if (g.Zone != "A" && g.Zone != "B") || g.Count < 1 || g.Count > 10000 || g.Metric == nil || g.Rules == nil || g.Logs == nil || g.Onboarding == nil {
			return out, bad
		}
		identity := g
		identity.Count = 0
		b, _ := json.Marshal(identity)
		if seen[string(b)] {
			return out, bad
		}
		seen[string(b)] = true
		if g.State != "ready" {
			if !slices.Contains([]string{"held", "offline", "alias", "incomplete", "unverified"}, g.State) || g.Category != "excluded" || *g.Metric || *g.Logs || *g.Onboarding || *g.Rules {
				return out, bad
			}
			out.Excluded += g.Count
			continue
		}
		if !slices.Contains([]string{"vm", "windows", "device"}, g.Category) {
			return out, bad
		}
		out.Eligible += g.Count
		affected := map[string]bool{}
		for _, name := range order {
			t := tasks[name]
			if !slices.Contains(t.Categories, g.Category) {
				continue
			}
			id := g.Zone + "-" + name
			if plans[id] == nil {
				plans[id] = &Plan{ID: id, Zone: g.Zone, Task: name, Risk: t.Risk, Status: "aligned", Depends: []string{}}
			}
			p := plans[id]
			p.Scope += g.Count
			for _, dep := range t.Depends {
				did := g.Zone + "-" + dep
				if affected[dep] {
					affected[name] = true
					if !slices.Contains(p.Depends, did) {
						p.Depends = append(p.Depends, did)
					}
				}
			}
			if !g.evidence(t.Field) {
				p.Direct += g.Count
				affected[name] = true
			} else if affected[name] {
				p.Indirect += g.Count
			}
		}
		if len(affected) > 0 {
			out.Unique += g.Count
		}
	}
	for _, zone := range []string{"A", "B"} {
		for _, name := range order {
			p := plans[zone+"-"+name]
			if p == nil {
				continue
			}
			p.Total = p.Direct + p.Indirect
			sort.Strings(p.Depends)
			if p.Total > 0 {
				p.Status = "pending"
				p.Required = 1
				if len(p.Depends) > 0 {
					p.Status = "waiting"
				}
				if p.Risk == "high" {
					p.Required = 2
				}
			}
			out.Plans = append(out.Plans, *p)
		}
	}
	if out.Eligible == 0 {
		return out, bad
	}
	return out, nil
}
