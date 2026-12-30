package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"sync"
	"time"
)

// Only the read-only host mount can grant portfolio access. App settings,
// request parameters and customer-admin roles cannot enroll organizations.
type mspConfig struct {
	InventoryOnly bool
	SyncInventory bool
	Office        int64
	Readers       []string
	Customers     []mspCustomer
}
type mspCustomer struct {
	Source                       string
	Devices                      bool
	Org                          int64
	Name                         string
	SLA                          int64
	Critical                     []string
	Brand, Package               string
	Until                        int64
	Planners, Checks, Rehearsals []string
}

func readMSP(path string, org int64) *mspConfig {
	if testLabDir == "" && inventoryDir == "" {
		return nil
	}
	raw, err := os.ReadFile(path)
	var cfg mspConfig
	if err != nil || len(raw) > 65536 || json.Unmarshal(raw, &cfg) != nil || cfg.Office != org || org <= 0 || len(cfg.Customers) == 0 || len(cfg.Customers) > 100 {
		return nil
	}
	if inventoryDir != "" && (!cfg.InventoryOnly || !cfg.SyncInventory) {
		return nil
	}
	seen := map[int64]bool{org: true}
    if len(cfg.Customers)==1 && cfg.InventoryOnly && cfg.SyncInventory && cfg.Customers[0].Source=="assets" && cfg.Customers[0].Org==1 {seen=map[int64]bool{}}
	for _, c := range cfg.Customers {
		if c.Org <= 0 || seen[c.Org] || c.Name == "" || len(c.Name) > 80 || (inventoryDir == "" && (c.SLA <= 0 || c.SLA > 86400 || len(c.Critical) == 0)) {
			return nil
		}
		if inventoryDir != "" {
			if !c.Devices || (c.Source != "" && c.Source != "checks" && c.Source != "assets") {
				return nil
			}
			seen[c.Org] = true
			continue
		}
		if !slices.Contains([]string{"Core", "Plus"}, c.Package) || c.Until <= 0 || len(c.Brand) > 48 {
			return nil
		}
		for _, kind := range slices.Concat(c.Critical, c.Checks, c.Rehearsals) {
			if !slices.Contains(profiles, kind) {
				return nil
			}
		}
		seen[c.Org] = true
	}
	return &cfg
}
func (p *Plugin) canMSP(login, role string) bool {
	if (testLabDir == "" && inventoryDir == "") || p.msp == nil || p.msp.Office != p.orgID || login == "" {
		return false
	}
	if role == "Editor" {
		for _, c := range p.msp.Customers {
			if slices.Contains(c.Planners, login) {
				return true
			}
		}
	}
	var additional []string
    if raw,e:=os.ReadFile("/run/katvero-auth/readers.json"); e==nil {json.Unmarshal(raw,&additional)}
    return role == "Viewer" && (slices.Contains(p.msp.Readers, login)||slices.Contains(additional,login))
}

type mspStats struct {
	Devices map[string]caseList `json:"-"`
	periodStats
	Week                                       periodStats
	Allowed                                    map[string]bool `json:"-"`
	Paused                                     bool
	Pending, Approved, Expired, Running, Queue int
	OldestPlan                                 int64
	Critical                                   map[string]int
	Oldest, OldestUnanswered                   int64
}
type mspHealth struct {
	Capacity                           *capacityForecast
	WeekHits, WeekReviews              int
	Org                                int64
	RPOExceeded, RTOExceeded, Drilling bool
	Model, Memory, Ansible             bool
	RPO, RTO, Age, Duration, LastDrill int64
	Alerts, Reviews, Hits              int
}
type mspRow struct {
	Insight insight
	Org     int64
	Name    string
	SLA     int64
	Status  string
	Stats   *mspStats
	Health  *mspHealth
}

const monthSeconds = 30 * 86400

func mspRead(ctx context.Context, root string, c mspCustomer, now int64) (*mspStats, error) {
	return readMSPStats(ctx, root, c, now, false)
}
func readMSPStats(ctx context.Context, root string, c mspCustomer, now int64, details bool) (*mspStats, error) {
	file := filepath.Join(root, fmt.Sprintf("org-%d", c.Org), "cases.db")
	for _, path := range []string{filepath.Dir(file), file} {
		if fi, e := os.Lstat(path); e != nil || fi.Mode()&os.ModeSymlink != 0 {
			return nil, fmt.Errorf("unavailable")
		}
	}
	uri := url.URL{Scheme: "file", Path: file, RawQuery: "mode=ro"}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return nil, err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var v mspStats
	v.Critical = map[string]int{}
	err = tx.QueryRowContext(ctx, `SELECT paused FROM lab_switch WHERE id=1 AND (SELECT org FROM katvero_owner WHERE id=1)=?`, c.Org).Scan(&v.Paused)
	if err != nil {
		return nil, err
	}
	err = tx.QueryRowContext(ctx, `SELECT count(*) FILTER(WHERE state='pending' AND created>?1),
 count(*) FILTER(WHERE state='approved' AND created>?1),
 count(*) FILTER(WHERE state IN ('pending','approved') AND created<=?1 AND created>=?2),
 count(*) FILTER(WHERE state='running'),
 COALESCE(min(created) FILTER(WHERE state IN ('pending','approved') AND created>?1),0)
 FROM lab_interventions`, now-1800, now-monthSeconds).Scan(&v.Pending, &v.Approved, &v.Expired, &v.Running, &v.OldestPlan)
	if err != nil {
		return nil, err
	}
	v.Allowed = map[string]bool{}
	for _, kind := range slices.Concat(c.Checks, c.Rehearsals) {
		policy, e := loadPolicy(tx, kind)
		if e != nil {
			return nil, e
		}
		v.Allowed[kind] = policy.Level >= 2
	}
	var evidence int
	if err = tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('initial_advice','active_members','recoveries')").Scan(&evidence); err != nil {
		return nil, err
	}
	resolved := "0"
	if evidence == 3 {
		err = tx.QueryRowContext(ctx, `SELECT count(*),count(*) FILTER(WHERE d.action=a.first_choice),count(*) FILTER(WHERE i.created>=?1),count(*) FILTER(WHERE i.created>=?1 AND d.action=a.first_choice)
 FROM initial_advice a JOIN incidents i USING(org,id) JOIN decisions d USING(org,id)
 WHERE a.org=? AND i.created>=? AND a.first_choice<>'' AND d.action<>''`, now-7*86400, c.Org, now-monthSeconds).Scan(&v.Reviews, &v.Hits, &v.Week.Reviews, &v.Week.Hits)
		if err != nil {
			return nil, err
		}
		// Lab fixtures have one firing member per operation.
		resolved = `EXISTS(SELECT 1 FROM active_members a JOIN incidents e USING(org,id)
 JOIN recoveries r ON r.org=a.org AND r.scope=e.scope AND r.fingerprint=a.fingerprint AND r.start=a.start
 WHERE a.org=(SELECT org FROM katvero_owner WHERE id=1) AND a.id=o.id)`
	} else if evidence != 0 {
		return nil, fmt.Errorf("incomplete history")
	}
	order := ""
	if details {
		v.Devices = map[string]caseList{}
		order = " ORDER BY o.created DESC,o.rowid DESC"
	}
	rows, err := tx.QueryContext(ctx, `SELECT o.profile,o.created,COALESCE(i.created,o.created),COALESCE(i.state,o.stage),
 COALESCE(NULLIF(i.decided,0),i.started,0),`+resolved+`
 FROM lab_operations o LEFT JOIN lab_interventions i ON i.id=o.plan`+order)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, state string
		var created, planCreated, decision int64
		var recovered bool
		if err = rows.Scan(&kind, &created, &planCreated, &state, &decision, &recovered); err != nil {
			return nil, err
		}
		if !slices.Contains(profiles, kind) {
			return nil, fmt.Errorf("invalid profile")
		}
		if slices.Contains([]string{"queued", "retry", "analyzing", "checking"}, state) {
			v.Queue++
		}
		critical := slices.Contains(c.Critical, kind)
		failed := slices.Contains([]string{"failed", "blocked", "dead", "restored"}, state)
		open := !recovered && state != "healthy"
		if details {
			display := state
			if recovered {
				display = "recovered"
			}
			if (state == "pending" || state == "approved") && !recovered && planCreated <= now-1800 {
				display = "expired"
			}
			v.addCase(kind, display, created, decision, open, critical || failed)
		}
		if open && (critical || failed) {
			v.Critical[kind]++
			if v.Oldest == 0 || created < v.Oldest {
				v.Oldest = created
			}
			if critical && decision == 0 && (v.OldestUnanswered == 0 || created < v.OldestUnanswered) {
				v.OldestUnanswered = created
			}
		}
		if critical && created >= now-monthSeconds && !(recovered && decision == 0) {
			v.response(created, decision, now, c.SLA)
			if created >= now-7*86400 {
				v.Week.response(created, decision, now, c.SLA)
			}
		}
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return &v, nil
}

func (r *mspRow) classify() {
	s, h := r.Stats, r.Health
	switch {
	case s == nil:
		r.Status = "unknown"
	case len(s.Critical) > 0:
		r.Status = "critical"
	case h == nil:
		r.Status = "unknown"
	case !h.Model || !h.Memory || !h.Ansible || s.Paused || s.Missed > 0 || s.Pending+s.Approved+s.Expired+s.Queue > 0 || h.Alerts > 0 || h.RPOExceeded || h.RTOExceeded || h.Age < 0 || h.RPO <= 0 || h.RTO <= 0 || h.LastDrill <= 0 || h.Duration < 0 || h.Age > h.RPO || h.Duration > h.RTO:
		r.Status = "attention"
	default:
		r.Status = "healthy"
	}
}
func (p *Plugin) portfolio(w http.ResponseWriter, r *http.Request, login, role string) {
	if !p.canMSP(login, role) || r.Method != "GET" || r.URL.RawQuery != "" {
		w.WriteHeader(403)
		return
	}
	now := time.Now().Unix()
	planner := ""
	if role == "Editor" {
		planner = login
	}
	customers := p.msp.Customers
	if role == "Editor" {
		customers = slices.DeleteFunc(slices.Clone(customers), func(c mspCustomer) bool { return !slices.Contains(c.Planners, login) })
	}
	rows := make([]mspRow, len(customers))
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	slots := make(chan struct{}, 8)
	for i, c := range customers {
		if raw,e:=os.ReadFile("/run/katvero-auth/workspace"); e==nil && len(raw)>0 {c.Name=string(raw)}
        rows[i] = mspRow{Org: c.Org, Name: c.Name, SLA: c.SLA, Status: "unknown"}
		if p.msp.InventoryOnly {
			continue
		}
		wg.Go(func() {
			defer rows[i].assess(c, planner, now)
			select {
			case slots <- struct{}{}:
			case <-ctx.Done():
				return
			}
			defer func() { <-slots }()
			if ctx.Err() != nil {
				return
			}
			s, err := mspRead(ctx, filepath.Dir(p.snapshotDir), c, now)
			if err != nil {
				return
			}
			row := &rows[i]
			row.Stats = s
			var h mspHealth
			tenant := Plugin{orgID: c.Org}
			if tenant.exchangeContext(ctx, "msp", &h) && h.Org == c.Org && h.Reviews >= h.Hits && h.Hits >= 0 {
				row.Health = &h
			}
			row.classify()
		})
	}
	wg.Wait()
	rank := map[string]int{"critical": 0, "unknown": 1, "attention": 2, "healthy": 3}
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].Status == rows[j].Status {
			a, b := rows[i].Insight.Risk, rows[j].Insight.Risk
			return a == nil && b != nil || a != nil && b != nil && *a > *b
		}
		return rank[rows[i].Status] < rank[rows[j].Status]
	})
	json.NewEncoder(w).Encode(map[string]any{"at": now, "customers": rows, "inventoryOnly": p.msp.InventoryOnly})
}
