package main

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

func TestReleaseGate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "gate.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	build := "3.0.0@" + strings.Repeat("c", 64)
	_, err = db.Exec(`CREATE TABLE authority(org,site,control,asset,build,scenario,state,epoch,expires,next,valid_until);
 CREATE TABLE audit(epoch PRIMARY KEY,stamp,actor,action);
 CREATE TABLE attempts(outcome);`)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO authority VALUES(1,'drc','sql_backup','target',?,'normal','idle',1,0,0,1000)", build); err != nil {
		t.Fatal(err)
	}
	v := versionScore{Solution: build, Success: 5, Rate: 100, Score: 71, Assessment: &releaseAssessment{Previous: 66, Streak: 5, Reason: "candidate"}}
	a := serviceAdvice{Control: "sql_backup", Step: "target", Active: 5, Success: 5, Score: 71, Versions: []versionScore{v}}
	assets := []discoveredAsset{{ID: "target", Site: "drc", Evidence: &assetEvidence{}, Advice: []serviceAdvice{a}}}
	read := func(now int64) *releaseGate {
		code, g := changeGate(path, assets, true, nil, "editor", now)
		if code != 200 {
			t.Fatal(code)
		}
		return g
	}
	g := read(100)
	grant := coverageDecision{Action: "gate-grant", Asset: "target", Revision: g.Revision}
	if code, _ := changeGate(path, assets, false, &grant, "viewer", 100); code != 403 {
		t.Fatal(code)
	}
	if code, g := changeGate(path, assets, true, &grant, "editor", 100); code != 200 || g.Expires != 400 {
		t.Fatal(code, g)
	}
	if code, _ := changeGate(path, assets, true, &grant, "editor", 101); code != 409 {
		t.Fatal("replay", code)
	}
	if read(400).State != "revoked" {
		t.Fatal("expired")
	}
	grant.Revision = read(401).Revision
	if code, _ := changeGate(path, assets, true, &grant, "editor", 401); code != 200 {
		t.Fatal(code)
	}
	assets[0].Evidence.Stale = true
	if read(402).State != "revoked" {
		t.Fatal("stale")
	}
	assets[0].Evidence.Stale = false
	grant.Revision = read(403).Revision
	if code, _ := changeGate(path, assets, true, &grant, "editor", 403); code != 200 {
		t.Fatal(code)
	}
	v.Assessment.Reason = "incomplete"
	if read(404).State != "revoked" {
		t.Fatal("lost trust")
	}
	stop := coverageDecision{Action: "gate-stop", Asset: "target"}
	if code, g := changeGate(path, nil, true, &stop, "editor", 405); code != 200 || g.State != "paused" {
		t.Fatal(code)
	}
}
