package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"signalbrief/internal/brief"
	"strings"
	"time"
)

var incidentService string

// One store per Grafana office and customer. No SMTP sender or cloud provider.
func (p *Plugin) incidentsRC(w http.ResponseWriter, r *http.Request, path, login, role string) {
	parts := strings.Split(path, "/")
	if len(parts) != 4 || parts[0] != "msp" || parts[1] != "servers" || r.URL.RawQuery != "" {
		w.WriteHeader(403)
		return
	}
	c, ok := p.deviceCustomer(parts[2], login, role)
	op := parts[3]
	if !ok || c.Source != "assets" || (op == "cases" && r.Method != "GET") || (op != "cases" && (role != "Editor" || r.Method != "POST" || strings.Split(r.Header.Get("Content-Type"), ";")[0] != "application/json")) {
		w.WriteHeader(403)
		return
	}
	db, err := brief.Open(filepath.Join(p.snapshotDir, fmt.Sprintf("customer-%d.db", c.Org)))
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	provider := brief.Provider{Socket: reviewSocket, Constrained: true}
	engine := brief.Engine{DB: db, LabRetrieval: true, Providers: []string{"local"}, Timeout: 9 * time.Second, Decide: provider.Request}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10))
	switch op {
	case "cases":
		list, err := engine.List(c.Org)
		if err == nil {
			err = engine.Timeline(r.Context(), c.Org, list)
		}
		if err != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"smtp": mailQueue(c.Org), "cases": list, "editor": role == "Editor", "actions": brief.Actions()})
	case "alerts", "alert-batch", "mail-hint":
		var ev brief.Event
		if dec.Decode(&ev) != nil || dec.Decode(new(any)) != io.EOF {
			w.WriteHeader(400)
			return
		}
		assets := incidentInventory(r.Context(), c.Org)
		if len(assets) == 0 {
			w.WriteHeader(503)
			return
		}
		groups, err := brief.Normalize(ev, assets)
		if err != nil || (op != "alert-batch" && len(groups) != 1) {
			w.WriteHeader(400)
			return
		}
		// Pending rules may recover before firing. Never persist them as cases
		// or start a competing SMTP delivery.
		if op == "mail-hint" {
			for _, a := range groups[0].Alerts {
				if a.Status != "firing" || a.Labels["severity"] != "warning" {
					w.WriteHeader(400)
					return
				}
			}
			json.NewEncoder(w).Encode(map[string]string{"hint": engine.PendingHint(r.Context(), c.Org, groups[0])})
			return
		}
		results := []brief.Case{}
		for _, group := range groups {
			if r.Context().Err() != nil {
				return
			}
			result, err := engine.Correlate(r.Context(), c.Org, group)
			if err != nil {
				w.WriteHeader(503)
				return
			}
			results = append(results, result...)
		}
		if op == "alerts" && len(results) == 1 {
			json.NewEncoder(w).Encode(results[0])
		} else {
			json.NewEncoder(w).Encode(results)
		}
	case "confirm":
		var req struct{ ID, Action string }
		dec.DisallowUnknownFields()
		if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || len(req.ID) != 32 || engine.Verify(c.Org, req.ID, login, req.Action) != nil {
			w.WriteHeader(409)
			return
		}
		json.NewEncoder(w).Encode(true)
	default:
		w.WriteHeader(403)
	}
}

// Validate the same owner and revision as the device mirror before grouping.
func incidentInventory(ctx context.Context, org int64) []brief.Asset {
	if inventoryDir == "" {
		return nil
	}
	file := filepath.Join(inventoryDir, fmt.Sprintf("org-%d.assets.db", org))
	now := time.Now().Unix()
	for _, path := range []string{inventoryDir, file} {
		info, err := os.Lstat(path)
		if err != nil || info.Mode()&os.ModeSymlink != 0 {
			return nil
		}
		if path == file && (!info.Mode().IsRegular() || info.ModTime().Unix() < now-15 || info.ModTime().Unix() > now+60) {
			return nil
		}
	}
	uri := url.URL{Scheme: "file", Path: file, RawQuery: "mode=ro&immutable=1"}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return nil
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil
	}
	defer tx.Rollback()
	var owner int64
	if tx.QueryRowContext(ctx, "SELECT org FROM katvero_owner WHERE id=1 AND (SELECT count(*) FROM katvero_owner)=1").Scan(&owner) != nil || owner != org {
		return nil
	}
	rows, err := tx.QueryContext(ctx, "SELECT site,name,last_seen FROM katvero_assets LIMIT 501")
	if err != nil {
		return nil
	}
	defer rows.Close()
	var assets []brief.Asset
	var revision int64
	for rows.Next() {
		var a brief.Asset
		var stamp int64
		if rows.Scan(&a.Site, &a.Name, &stamp) != nil || len(assets) >= 500 || stamp < now-1800 || stamp > now+60 || (revision != 0 && revision != stamp) {
			return nil
		}
		revision = stamp
		assets = append(assets, a)
	}
	if rows.Err() != nil {
		return nil
	}
	return assets
}
