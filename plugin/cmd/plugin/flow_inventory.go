package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Read-only flow snapshots for inventory builds. No decision or deployment route.
var flowReadOnly string
var vmAlias = regexp.MustCompile("^[PD]-[1-9][0-9]{0,5}$")

type inventoryFlows struct {
	Org, Revision, Skipped int64
	IDs                    map[string]string
	Window                 struct {
		Minutes int64           `json:"minutes,omitempty"`
		Format  string          `json:"format"`
		End     int64           `json:"end"`
		Mapped  int64           `json:"mapped"`
		Rows    json.RawMessage `json:"rows"`
	}
}

func validFeed(ctx context.Context, tx *sql.Tx, v *inventoryFlows, org, synced, now int64) bool {
	if v.Window.Minutes != 0 && v.Window.Minutes != 60 && v.Window.Minutes != 15 && v.Window.Minutes != 5 {
		return false
	}
	if v.Org != org || v.Revision < now-1800 || v.Revision > now+60 || synced < now-15 || synced > now+60 ||
		v.Window.Format != "katvero-akvorado-1" || v.Window.End < now-150 || v.Window.End > now+10 ||
		v.Window.Mapped < now-86400 || v.Window.Mapped > v.Window.End || len(v.IDs) < 2 || len(v.IDs) > 500 || v.Skipped < 0 {
		return false
	}
	rows, err := tx.QueryContext(ctx, "SELECT id,site,kind,sources,last_seen FROM katvero_assets")
	if err != nil {
		return false
	}
	defer rows.Close()
	sites := map[string]string{}
	for rows.Next() {
		var id, site, kind, sources string
		var stamp int64
		if rows.Scan(&id, &site, &kind, &sources, &stamp) != nil || stamp != v.Revision {
			return false
		}
		if kind == "VM" && strings.Contains(","+sources+",", ",vCenter,") {
			sites[id] = site
		}
	}
	if rows.Err() != nil {
		return false
	}
	for alias, id := range v.IDs {
		if !vmAlias.MatchString(alias) || (alias[0] == 'P' && sites[id] != "primary") || (alias[0] == 'D' && sites[id] != "drc") {
			return false
		}
		delete(sites, id)
	}
	return true
}

func serveFlows(ctx context.Context, w http.ResponseWriter, tx *sql.Tx, org, synced int64) {
	w.Header().Set("Cache-Control", "no-store")
	dir := inventoryDir
	if incidentService == "yes" {
		dir = "/run/katvero-flows"
	}
	path := filepath.Join(dir, fmt.Sprintf("org-%d.flows.json", org))
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 8<<20 {
		w.WriteHeader(503)
		return
	}
	raw, err := os.ReadFile(path)
	var v inventoryFlows
	if err != nil || len(raw) > 8<<20 || json.Unmarshal(raw, &v) != nil || !validFeed(ctx, tx, &v, org, synced, time.Now().Unix()) {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(v)
}
