package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/netip"
	"strings"
	"time"
)

// Lab-only. One journal per owner-checked cases.db. The latest successful
// event is also the binding, so failed retries cannot replace it.
type legacyCheck struct {
	Org                    int64
	Mode, Address, Profile string
	At                     int64
}
type physicalAction struct {
	Legacy                         []legacyCheck
	Revision                       *int64
	Mode, Address, Profile, Prefix string
}
type physicalEvent struct {
	Org     int64  `json:"org"`
	Mode    string `json:"mode"`
	Address string `json:"address"`
	Profile string `json:"profile"`
	At      int64  `json:"at"`
	State   string `json:"state"`
}
type physicalView struct {
	SyncedAt          int64 `json:",omitempty"`
	Stale             bool  `json:",omitempty"`
	Imported, Skipped int
	Org, Revision     int64
	Editable          bool
	Events            []physicalEvent
}

func sampleNetwork(org int64) string {
	switch org {
	case 1:
		return "192.0.2."
	case 2:
		return "198.51.100."
	}
	return ""
}

// The server derives status. Historical timestamps are accepted only on import.
func physicalState(org int64, mode, address, profile string) string {
	net := sampleNetwork(org)
	if net == "" {
		return ""
	}
	switch mode {
	case "baseline", "failed", "missing", "conflict", "expired", "stopped":
	default:
		return ""
	}
	if address == net+"44" && ((org == 1 && profile == "atlas-edge") || (org == 2 && profile == "orion-access")) {
		return "eligible"
	}
	for h := 40; h <= 43; h++ {
		if address != fmt.Sprint(net, h) {
			continue
		}
		primary := fmt.Sprintf("fixture-%d-%d", org, h)
		backup := profile == primary+"-backup"
		if !backup && profile != primary {
			return ""
		}
		switch {
		case h == 43:
			if !backup {
				return "readback"
			}
		case h == 40 && mode == "failed":
			if !backup {
				return "failed"
			}
		case h == 41 && mode == "expired":
		case h == 42 && mode == "missing" && backup:
		case mode == "baseline" && !backup:
		default:
			return ""
		}
		return "eligible"
	}
	return ""
}

// A browser record has no UUID. Scope the original five-field key to its
// owner-checked database and keep receipts after the history window rolls.
func importChecks(ctx context.Context, tx *sql.Tx, org int64, a physicalAction, v *physicalView) int {
	if len(a.Legacy) == 0 || len(a.Legacy) > 500 || a.Address != "" || a.Profile != "" || a.Prefix != "" {
		return 400
	}
	now := time.Now().UnixMilli()
	for _, e := range a.Legacy {
		if e.Org != org || e.At < 1 || e.At > now || physicalState(org, e.Mode, e.Address, e.Profile) == "" {
			return 400
		}
	}
	if _, err := tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS lab_physical_imports(address TEXT NOT NULL,profile TEXT NOT NULL,mode TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(address,profile,mode,at)) WITHOUT ROWID`); err != nil {
		return 503
	}
	for _, e := range a.Legacy {
		res, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO lab_physical_imports VALUES(?,?,?,?)`, e.Address, e.Profile, e.Mode, e.At)
		if err != nil {
			return 503
		}
		n, err := res.RowsAffected()
		if err != nil {
			return 503
		}
		if n == 0 {
			v.Skipped++
			continue
		}
		res, err = tx.ExecContext(ctx, `INSERT INTO lab_physical_checks(address,profile,mode,at,state) SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM lab_physical_checks WHERE address=? AND profile=? AND mode=? AND at=?)`, e.Address, e.Profile, e.Mode, e.At, physicalState(org, e.Mode, e.Address, e.Profile), e.Address, e.Profile, e.Mode, e.At)
		if err != nil {
			return 503
		}
		n, err = res.RowsAffected()
		if err != nil {
			return 503
		}
		if n == 0 {
			v.Skipped++
		} else {
			v.Imported++
		}
	}
	return 200
}

func servePhysical(ctx context.Context, w http.ResponseWriter, tx *sql.Tx, org int64, editable, write bool, a physicalAction, syncedAt int64) {
	net := sampleNetwork(org)
	published := inventoryDir != "" && syncedAt > 0 && !editable && !write
	if !published && (net == "" || testLabDir == "" || (write && !editable)) {
		w.WriteHeader(403)
		return
	}
	fail := func() { w.WriteHeader(503) }
	v := physicalView{SyncedAt: syncedAt, Stale: syncedAt > 0 && time.Now().Unix()-syncedAt > 15, Org: org, Editable: editable, Events: []physicalEvent{}}
	table := "lab_physical_checks"
	if published {
		table = "katvero_checks"
	}
	var exists int
	if tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", table).Scan(&exists) != nil {
		fail()
		return
	}
	if exists == 0 {
		if published {
			fail()
			return
		}
		if !write {
			json.NewEncoder(w).Encode(v)
			return
		}
		if _, err := tx.ExecContext(ctx, `CREATE TABLE lab_physical_checks(id INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT NOT NULL,profile TEXT NOT NULL,mode TEXT NOT NULL,at INTEGER NOT NULL,state TEXT NOT NULL CHECK(state IN ('eligible','failed','readback')))`); err != nil {
			fail()
			return
		}
	}
	if tx.QueryRowContext(ctx, "SELECT coalesce(max(id),0) FROM "+table).Scan(&v.Revision) != nil {
		fail()
		return
	}
	if write {
		if a.Revision == nil || *a.Revision != v.Revision {
			w.WriteHeader(409)
			return
		}
		add := func(mode, addr, profile string) bool {
			state := physicalState(org, mode, addr, profile)
			if state == "" {
				w.WriteHeader(400)
				return false
			}
			_, err := tx.ExecContext(ctx, "INSERT INTO lab_physical_checks(address,profile,mode,at,state) VALUES(?,?,?,?,?)", addr, profile, mode, time.Now().UnixMilli(), state)
			if err != nil {
				fail()
				return false
			}
			return true
		}
		if a.Mode != "import" && a.Legacy != nil {
			w.WriteHeader(400)
			return
		}
		if a.Mode == "import" {
			if status := importChecks(ctx, tx, org, a, &v); status != 200 {
				w.WriteHeader(status)
				return
			}
		} else if a.Mode == "seed" {
			prefix, err := netip.ParsePrefix(a.Prefix)
			if err != nil || prefix.Masked() != prefix || !strings.HasPrefix(a.Prefix, net) || prefix.Bits() < 24 || a.Address != "" || a.Profile != "" {
				w.WriteHeader(400)
				return
			}
			for h := 40; h <= 42; h++ {
				addr := fmt.Sprint(net, h)
				if !prefix.Contains(netip.MustParseAddr(addr)) {
					continue
				}
				var n int
				if tx.QueryRowContext(ctx, "SELECT count(*) FROM lab_physical_checks WHERE address=? AND state='eligible'", addr).Scan(&n) != nil {
					fail()
					return
				}
				if n == 0 && !add("baseline", addr, fmt.Sprintf("fixture-%d-%d", org, h)) {
					return
				}
			}
		} else {
			if a.Prefix != "" {
				w.WriteHeader(400)
				return
			}
			if !add(a.Mode, a.Address, a.Profile) {
				return
			}
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM lab_physical_checks WHERE id IN
 (SELECT id FROM (SELECT id,row_number() OVER(PARTITION BY address ORDER BY at DESC,id DESC) AS pos,
 first_value(id) OVER(PARTITION BY address ORDER BY (state='eligible') DESC,at DESC,id DESC) AS linked FROM lab_physical_checks)
 WHERE pos>99 AND id<>linked)`); err != nil {
			fail()
			return
		}
	}
	rows, err := tx.QueryContext(ctx, "SELECT id,address,profile,mode,at,state FROM "+table+" ORDER BY at,id LIMIT 501")
	if err != nil {
		fail()
		return
	}
	defer rows.Close()
	for rows.Next() {
		e := physicalEvent{Org: org}
		var id int64
		if rows.Scan(&id, &e.Address, &e.Profile, &e.Mode, &e.At, &e.State) != nil || (!published && physicalState(org, e.Mode, e.Address, e.Profile) != e.State) || len(v.Events) >= 500 {
			fail()
			return
		}
		v.Revision = max(v.Revision, id)
		v.Events = append(v.Events, e)
	}
	if rows.Err() != nil || tx.Commit() != nil {
		fail()
		return
	}
	json.NewEncoder(w).Encode(v)
}
