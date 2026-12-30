package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type serverSpec struct {
	Service, Profile                           string
	ID, Revision                               int64
	Name, Address, OS, Site, Environment, Role string
	Tags                                       []string
	Archived                                   bool
}
type serverEntry struct {
	serverSpec
	Updated int64
}
type serverList struct {
	Discovery   *labInventory `json:",omitempty"`
	Plan        monitorPlan
	Suggestions []networkPlan
	Org         int64
	Editable    bool
	Servers     []serverEntry
}

var hostLabel = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)
var serverTag = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}._-]{0,31}$`)
var numericHost = regexp.MustCompile(`^[0-9.]+$`)

func (s *serverSpec) normalize() bool {
	s.Name = strings.ToLower(strings.TrimSpace(s.Name))
	s.Address = strings.ToLower(strings.TrimSpace(s.Address))
	if !hostLabel.MatchString(s.Name) || len(s.Address) > 253 || !serverTag.MatchString(s.Site) || !serverTag.MatchString(s.Role) ||
		!slices.Contains([]string{"windows", "linux", "switch", "firewall", "storage", "other"}, s.OS) || !slices.Contains([]string{"production", "test", "development", "staging"}, s.Environment) ||
		s.ID < 0 || s.Revision < 0 || (s.ID == 0) != (s.Revision == 0) || (s.ID == 0 && s.Archived) || len(s.Tags) > 12 {
		return false
	}
	if ip, err := netip.ParseAddr(s.Address); err == nil {
		ip = ip.Unmap()
		if ip.Zone() != "" || !ip.IsGlobalUnicast() {
			return false
		}
		s.Address = ip.String()
	} else {
		if numericHost.MatchString(s.Address) || !strings.Contains(s.Address, ".") {
			return false
		}
		for _, v := range strings.Split(s.Address, ".") {
			if !hostLabel.MatchString(v) {
				return false
			}
		}
	}
	s.Site = strings.ToLower(s.Site)
	if (s.Service != "" && targetKind(*s) == "") || (s.Profile != "" && !hostLabel.MatchString(s.Profile)) {
		return false
	}
	s.Role = strings.ToLower(s.Role)
	tags := []string{}
	for _, tag := range s.Tags {
		tag = strings.ToLower(strings.TrimSpace(tag))
		if !serverTag.MatchString(tag) {
			return false
		}
		if !slices.Contains(tags, tag) {
			tags = append(tags, tag)
		}
	}
	slices.Sort(tags)
	s.Tags = tags
	return true
}

func (p *Plugin) servers(w http.ResponseWriter, r *http.Request, path, login, role string) {
	parts := strings.Split(strings.TrimPrefix(path, "msp/servers/"), "/")
	c, ok := p.deviceCustomer(parts[0], login, role)
	write := r.Method == "POST"
	deciding := coverageLab == "yes" && inventoryDir != "" && write && len(parts) == 2 && parts[1] == "decision" && c.Source == "assets"
	archive := coverageLab == "yes" && inventoryDir != "" && !write && len(parts) == 2 && strings.HasPrefix(parts[1], "archive-") && c.Source == "assets"
	flows := flowReadOnly == "yes" && inventoryDir != "" && !write && len(parts) == 2 && parts[1] == "flows" && c.Source == "assets"
	telemetry := inventoryDir != "" && !write && len(parts) == 2 && evidencePath.MatchString(parts[1]) && c.Source == "assets" && evidenceLab()
	physical := telemetry || flows || archive || deciding || len(parts) == 2 && parts[1] == "physical"
	planEdit := write && len(parts) == 2 && parts[1] == "plan"
	check := write && len(parts) == 2 && parts[1] == "check"
	if !ok || p.snapshotDir == "" || r.URL.RawQuery != "" || len(parts) > 2 || (write && (role != "Editor" || len(parts) != 1 && !planEdit && !check && !physical)) || (!write && r.Method != "GET") {
		w.WriteHeader(403)
		return
	}
	mirror := physical && p.msp.SyncInventory
	if (inventoryDir != "" && !mirror) || (mirror && write && !deciding) {
		w.WriteHeader(403)
		return
	}
	var spec serverSpec
	var change planChange
	var action physicalAction
	var decision *coverageDecision
	if write {
		limit := int64(4096)
		if physical && !deciding {
			limit = 128 << 10
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
		dec.DisallowUnknownFields()
		var payload any = &spec
		if deciding {
			decision = &coverageDecision{}
			payload = decision
		} else if physical {
			payload = &action
		} else if planEdit {
			payload = &change
		}
		if dec.Decode(payload) != nil || dec.Decode(new(any)) != io.EOF || !physical && !planEdit && !spec.normalize() {
			w.WriteHeader(400)
			return
		}
	}
	// Emergency stop must remain available without a healthy inventory mirror.
	if deciding && decision.Action == "gate-stop" {
		if !gateRequest(w, c.Org, nil, true, decision, login) {
			w.WriteHeader(403)
		}
		return
	}
	var history int64
	if len(parts) == 2 && !write && !physical {
		id, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil || id < 1 || strconv.FormatInt(id, 10) != parts[1] {
			w.WriteHeader(400)
			return
		}
		history = id
	}
	discover := planEdit && change.Action == "discover"
	timeout := 5 * time.Second
	if discover {
		if p.collector == nil || c.Until <= time.Now().Unix() {
			w.WriteHeader(403)
			return
		}
		timeout = 12 * time.Second
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	file := filepath.Join(filepath.Dir(p.snapshotDir), fmt.Sprintf("org-%d", c.Org), "cases.db")
	options := "mode=rw&_pragma=busy_timeout(3000)&_txlock=immediate"
	assets := mirror && inventoryDir != "" && c.Source == "assets"
	var syncedAt int64
	if mirror {
		file = filepath.Join(testLabDir, "inventory", fmt.Sprintf("org-%d.db", c.Org))
		if inventoryDir != "" {
			pattern := "org-%d.db"
			if assets {
				pattern = "org-%d.assets.db"
			}
			file = filepath.Join(inventoryDir, fmt.Sprintf(pattern, c.Org))
		}
		options = "mode=ro&immutable=1"
	}
	for _, name := range []string{filepath.Dir(file), file} {
		info, err := os.Lstat(name)
		if err != nil || info.Mode()&os.ModeSymlink != 0 {
			w.WriteHeader(503)
			return
		}
		if mirror && name == file {
			if !info.Mode().IsRegular() {
				w.WriteHeader(503)
				return
			}
			syncedAt = info.ModTime().Unix()
		}
	}
	uri := url.URL{Scheme: "file", Path: file, RawQuery: options}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	var owner int64
	if tx.QueryRowContext(ctx, "SELECT org FROM katvero_owner WHERE id=1").Scan(&owner) != nil || owner != c.Org {
		w.WriteHeader(403)
		return
	}
	if assets && telemetry {
		serveTelemetry(ctx, w, tx, c.Org, syncedAt, parts[1])
		return
	}
	if assets && flows {
		serveFlows(ctx, w, tx, c.Org, syncedAt)
		return
	}
	if assets && archive {
		serveArchived(ctx, w, tx, c.Org, parts[1])
		return
	}
	if assets {
		serveAssets(ctx, w, tx, c.Org, syncedAt, role == "Editor", decision, login)
		return
	}
	if physical {
		servePhysical(ctx, w, tx, c.Org, role == "Editor" && !mirror, write, action, syncedAt)
		return
	}
	var ready int
	if tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='server_registry'").Scan(&ready) != nil {
		w.WriteHeader(503)
		return
	}
	result := serverList{Org: c.Org, Editable: role == "Editor", Servers: []serverEntry{}}
	plan, err := readPlan(ctx, tx)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	result.Plan = plan
	if discover {
		// Keep the plan version locked during this bounded, lab-only enrollment.
		inventory, status := p.collector.inventory(ctx, c.Org, plan, change, login)
		if status != 200 {
			w.WriteHeader(status)
			return
		}
		json.NewEncoder(w).Encode(inventory)
		return
	}
	if write && !planEdit {
		if (check || spec.Profile != "") && !plan.compatible(spec) {
			w.WriteHeader(422)
			json.NewEncoder(w).Encode(map[string]string{"issue": "scope"})
			return
		}
		if check {
			json.NewEncoder(w).Encode(map[string]any{"org": c.Org, "compatible": true, "kind": targetKind(spec)})
			return
		}
		if ready == 0 {
			_, err = tx.ExecContext(ctx, `CREATE TABLE server_registry(id INTEGER PRIMARY KEY,name TEXT UNIQUE,address TEXT UNIQUE,revision INTEGER,doc TEXT);
 CREATE TABLE server_revisions(id INTEGER,revision INTEGER,actor TEXT,doc TEXT,PRIMARY KEY(id,revision))`)
			if err != nil {
				w.WriteHeader(503)
				return
			}
		}
		var duplicates, total int
		if tx.QueryRowContext(ctx, "SELECT count(*),coalesce(sum(id!=? AND (name=? OR address=?)),0) FROM server_registry", spec.ID, spec.Name, spec.Address).Scan(&total, &duplicates) != nil {
			w.WriteHeader(503)
			return
		}
		if duplicates > 0 || spec.ID == 0 && total >= 250 {
			w.WriteHeader(409)
			return
		}
		if spec.ID == 0 {
			spec.ID = int64(total + 1)
		} else {
			var current int64
			if tx.QueryRowContext(ctx, "SELECT revision FROM server_registry WHERE id=?", spec.ID).Scan(&current) != nil || current != spec.Revision {
				w.WriteHeader(409)
				return
			}
		}
		spec.Revision++
		entry := serverEntry{spec, time.Now().Unix()}
		raw, _ := json.Marshal(entry)
		_, err = tx.ExecContext(ctx, `INSERT INTO server_registry VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
 name=excluded.name,address=excluded.address,revision=excluded.revision,doc=excluded.doc`, spec.ID, spec.Name, spec.Address, spec.Revision, string(raw))
		if err == nil {
			_, err = tx.ExecContext(ctx, "INSERT INTO server_revisions VALUES(?,?,?,?)", spec.ID, spec.Revision, fmt.Sprintf("%x", sha256.Sum256([]byte(login))), string(raw))
		}
		if err != nil || tx.Commit() != nil {
			w.WriteHeader(503)
			return
		}
		result.Servers = append(result.Servers, entry)
	} else if ready != 0 {
		query := "SELECT doc FROM server_registry ORDER BY name LIMIT 250"
		args := []any{}
		if history > 0 {
			query = "SELECT doc FROM server_revisions WHERE id=? ORDER BY revision DESC LIMIT 20"
			args = append(args, history)
		}
		rows, err := tx.QueryContext(ctx, query, args...)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer rows.Close()
		for rows.Next() {
			var raw string
			var e serverEntry
			if rows.Scan(&raw) != nil || json.Unmarshal([]byte(raw), &e) != nil || !e.normalize() {
				w.WriteHeader(503)
				return
			}
			result.Servers = append(result.Servers, e)
		}
		if rows.Err() != nil {
			w.WriteHeader(503)
			return
		}
	}
	if planEdit {
		savePlan(ctx, tx, w, result, change, login)
		return
	}
	if !write && history == 0 {
		result.Suggestions = plan.suggest(result.Servers)
		tx.Rollback()
		if p.collector != nil && c.Until > time.Now().Unix() {
			result.Discovery, _ = p.collector.inventory(ctx, c.Org, plan, planChange{}, login)
		}
	}
	json.NewEncoder(w).Encode(result)
}
