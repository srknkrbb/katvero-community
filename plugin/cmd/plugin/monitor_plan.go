package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"time"
)

// These are lab references. No secret material, remote calls or discovery jobs.
type monitorProfile struct{ Name, Site, Kind string }
type networkPlan struct{ Site, Prefix string }
type monitorPlan struct {
	Version  int64
	Profiles []monitorProfile
	Networks []networkPlan
}
type planChange struct {
	Version                          int64
	Action, Name, Site, Kind, Prefix string
}

var profileKinds = map[string]string{
	"windows": "winrm", "linux": "ssh", "switch": "snmpv3", "firewall": "snmpv3", "storage": "https",
	"mssql": "sql", "postgresql": "postgres", "iis": "https", "vcenter": "https", "http": "https",
}

func targetKind(s serverSpec) string {
	switch s.Service {
	case "":
		return profileKinds[s.OS]
	case "iis":
		if s.OS != "windows" {
			return ""
		}
	case "mssql", "postgresql":
		if s.OS != "windows" && s.OS != "linux" {
			return ""
		}
	case "vcenter", "http":
		if s.OS == "switch" || s.OS == "firewall" {
			return ""
		}
	default:
		return ""
	}
	return profileKinds[s.Service]
}
func (m monitorPlan) compatible(s serverSpec) bool {
	for _, p := range m.Profiles {
		if p.Name == s.Profile && p.Kind == targetKind(s) && p.Site == s.Site {
			return true
		}
	}
	return false
}
func readPlan(ctx context.Context, tx *sql.Tx) (monitorPlan, error) {
	m := monitorPlan{Profiles: []monitorProfile{}, Networks: []networkPlan{}}
	var ready int
	err := tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='monitor_plans'").Scan(&ready)
	if err != nil || ready == 0 {
		return m, err
	}
	var raw string
	err = tx.QueryRowContext(ctx, "SELECT doc FROM monitor_plans ORDER BY version DESC LIMIT 1").Scan(&raw)
	if err != nil {
		return m, err
	}
	err = json.Unmarshal([]byte(raw), &m)
	return m, err
}

func (m *monitorPlan) change(c planChange, rows []serverEntry) int {
	if c.Version != m.Version {
		return 409
	}
	site := strings.ToLower(strings.TrimSpace(c.Site))
	name := strings.ToLower(strings.TrimSpace(c.Name))
	if !serverTag.MatchString(site) {
		return 400
	}
	switch c.Action {
	case "add-profile", "remove-profile":
		if c.Prefix != "" || !hostLabel.MatchString(name) || !slices.Contains([]string{"winrm", "ssh", "sql", "snmpv3", "https", "postgres"}, c.Kind) {
			return 400
		}
		item := monitorProfile{name, site, c.Kind}
		for i, p := range m.Profiles {
			if p.Name != name {
				continue
			}
			if c.Action != "remove-profile" || item != p {
				return 409
			}
			for _, row := range rows {
				if row.Profile == name {
					return 409
				}
			}
			m.Profiles = slices.Delete(m.Profiles, i, i+1)
			return 200
		}
		if c.Action != "add-profile" || len(m.Profiles) >= 64 {
			return 409
		}
		m.Profiles = append(m.Profiles, item)
	case "add-network", "remove-network":
		prefix, err := netip.ParsePrefix(strings.TrimSpace(c.Prefix))
		if c.Kind != "" || name != "" || err != nil || prefix != prefix.Masked() || prefix.Addr().Is4In6() || !prefix.Addr().IsGlobalUnicast() || prefix.Bits() == 0 {
			return 400
		}
		item := networkPlan{site, prefix.String()}
		for i, n := range m.Networks {
			existing, err := netip.ParsePrefix(n.Prefix)
			if err != nil {
				return 503
			}
			if c.Action == "remove-network" && item == n {
				m.Networks = slices.Delete(m.Networks, i, i+1)
				return 200
			}
			if c.Action == "add-network" && site == n.Site && prefix.Overlaps(existing) {
				return 409
			}
		}
		if c.Action != "add-network" || len(m.Networks) >= 128 {
			return 409
		}
		m.Networks = append(m.Networks, item)
	default:
		return 400
	}
	return 200
}

func (m monitorPlan) suggest(rows []serverEntry) []networkPlan {
	out := []networkPlan{}
	for _, s := range rows {
		ip, err := netip.ParseAddr(s.Address)
		if err != nil || s.Archived {
			continue
		}
		bits := 64
		if ip.Is4() {
			bits = 24
		}
		prefix := netip.PrefixFrom(ip, bits).Masked()
		item := networkPlan{s.Site, prefix.String()}
		if slices.Contains(out, item) {
			continue
		}
		if !slices.ContainsFunc(m.Networks, func(n networkPlan) bool {
			p, err := netip.ParsePrefix(n.Prefix)
			return err == nil && s.Site == n.Site && prefix.Overlaps(p)
		}) {
			out = append(out, item)
		}
	}
	return out
}

func savePlan(ctx context.Context, tx *sql.Tx, w http.ResponseWriter, v serverList, c planChange, login string) {
	if code := v.Plan.change(c, v.Servers); code != 200 {
		w.WriteHeader(code)
		return
	}
	v.Plan.Version++
	raw, _ := json.Marshal(v.Plan)
	if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS monitor_plans(version INTEGER PRIMARY KEY,actor TEXT,stamp INTEGER,doc TEXT)"); err != nil {
		w.WriteHeader(503)
		return
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO monitor_plans VALUES(?,?,?,?)", v.Plan.Version, fmt.Sprintf("%x", sha256.Sum256([]byte(login))), time.Now().Unix(), string(raw)); err != nil || tx.Commit() != nil {
		w.WriteHeader(503)
		return
	}
	v.Suggestions = v.Plan.suggest(v.Servers)
	json.NewEncoder(w).Encode(v)
}
