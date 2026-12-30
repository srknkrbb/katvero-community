package main

import (
	"context"
	"database/sql"
	"regexp"
	"slices"
)

var solutionID = regexp.MustCompile(`^[12]\.0\.0@[0-9a-f]{64}$`)

var sqlBuild = regexp.MustCompile(`^3\.0\.0@[0-9a-f]{64}$`)

func knownBuild(control, build string) bool {
	return solutionID.MatchString(build) || (control == "sql_backup" && sqlBuild.MatchString(build))
}

type intervention struct {
	Solution            string
	Run, Control, State string
	At                  int64
	Checks              []labCheck
}

var runID = regexp.MustCompile("^[a-f0-9]{24}$")

func attachHistory(ctx context.Context, db *sql.DB, org int64, assets []discoveredAsset) error {
	rows, err := db.QueryContext(ctx, `SELECT asset,site,run,decided,control,outcome,checks,solution FROM (
 SELECT *,row_number() OVER (PARTITION BY asset,site ORDER BY decided DESC,run DESC) AS n
 FROM intervention WHERE org=? AND length(checks)<=8192)
 WHERE n<=20 ORDER BY n`, org)
	if err != nil {
		return err
	}
	defer rows.Close()
	index := map[[2]string]*discoveredAsset{}
	for i := range assets {
		a := &assets[i]
		index[[2]string{a.ID, a.Site}] = a
	}
	for rows.Next() {
		var asset, site string
		var raw []byte
		var r intervention
		if err := rows.Scan(&asset, &site, &r.Run, &r.At, &r.Control, &r.State, &raw, &r.Solution); err != nil {
			return err
		}
		a := index[[2]string{asset, site}]
		if a == nil || !runID.MatchString(r.Run) || r.At <= 0 ||
			!slices.Contains([]string{"Security", "syslog", "sql_backup"}, r.Control) ||
			!slices.Contains([]string{"healthy", "rolled_back", "rollback_failed", "precheck_failed"}, r.State) {
			continue
		}
		if !knownBuild(r.Control, r.Solution) {
			r.Solution = ""
		}
		r.Checks = decodeChecks(raw, r.At)
		if r.Checks != nil {
			a.History = append(a.History, r)
		}
	}
	return rows.Err()
}
