package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"strconv"
)

const historyURI = "file:/run/katvero-history/history.sqlite3?mode=ro&immutable=1&_pragma=trusted_schema(0)"

var archivePath = regexp.MustCompile(`^archive-([0-9a-f]{20})-([0-9]{1,11})-([0-9]{1,11})-([0-9]{1,9})-(all|rollback)$`)

func attachArchiveCounts(ctx context.Context, db *sql.DB, org int64, assets []discoveredAsset) {
	rows, err := db.QueryContext(ctx, `SELECT asset,site,count(*),sum(outcome in ('rolled_back','rollback_failed')) FROM archived WHERE org=? GROUP BY asset,site`, org)
	if err != nil {
		return
	}
	defer rows.Close()
	index := map[[2]string]*discoveredAsset{}
	for i := range assets {
		a := &assets[i]
		index[[2]string{a.ID, a.Site}] = a
	}
	for rows.Next() {
		var asset, site string
		var count, rollbacks int
		if rows.Scan(&asset, &site, &count, &rollbacks) != nil {
			return
		}
		if a := index[[2]string{asset, site}]; a != nil {
			a.Archived = count
			a.ArchivedRollbacks = rollbacks
		}
	}
}

func serveArchived(ctx context.Context, w http.ResponseWriter, tx *sql.Tx, org int64, path string) {
	m := archivePath.FindStringSubmatch(path)
	if m == nil {
		w.WriteHeader(400)
		return
	}
	start, _ := strconv.ParseInt(m[2], 10, 64)
	end, _ := strconv.ParseInt(m[3], 10, 64)
	offset, _ := strconv.Atoi(m[4])
	if start >= end {
		w.WriteHeader(400)
		return
	}
	var site string
	if tx.QueryRowContext(ctx, "SELECT site FROM katvero_assets WHERE id=?", m[1]).Scan(&site) != nil {
		w.WriteHeader(404)
		return
	}
	db, err := sql.Open("sqlite", historyURI)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer db.Close()
	runs, err := archivePage(ctx, db, org, m[1], site, start, end, offset, m[5] == "rollback")
	if err != nil {
		w.WriteHeader(503)
		return
	}
	more := len(runs) > 20
	if more {
		runs = runs[:20]
	}
	json.NewEncoder(w).Encode(map[string]any{"Org": org, "Asset": m[1], "Site": site, "Runs": runs, "More": more})
}

func archivePage(ctx context.Context, db *sql.DB, org int64, asset, site string, start, end int64, offset int, rollback bool) ([]intervention, error) {
	rows, err := db.QueryContext(ctx, `SELECT run,decided,control,outcome,checks,solution FROM archived
 WHERE org=? AND asset=? AND site=? AND decided>=? AND decided<? AND length(checks)<=8192
 AND (?=0 OR outcome IN ('rolled_back','rollback_failed'))
 ORDER BY decided DESC,run DESC LIMIT 21 OFFSET ?`, org, asset, site, start, end, rollback, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	runs := []intervention{}
	for rows.Next() {
		var r intervention
		var raw []byte
		if err := rows.Scan(&r.Run, &r.At, &r.Control, &r.State, &raw, &r.Solution); err != nil {
			return nil, err
		}
		if !runID.MatchString(r.Run) || r.At <= 0 || !slices.Contains([]string{"Security", "syslog", "sql_backup"}, r.Control) || !slices.Contains([]string{"healthy", "rolled_back", "rollback_failed", "precheck_failed"}, r.State) {
			continue
		}
		if !solutionID.MatchString(r.Solution) {
			r.Solution = ""
		}
		r.Checks = decodeChecks(raw, r.At)
		if r.Checks != nil {
			runs = append(runs, r)
		}
	}
	return runs, rows.Err()
}
