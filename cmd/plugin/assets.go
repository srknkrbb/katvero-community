package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"time"
)

// Discovered assets have no credential or verification semantics.
type assetEvidence struct {
	Plan             *coveragePlan `json:",omitempty"`
	At               int64
	IP               string
	Services         []string
	Profiles, Checks map[string]string
	Stale            bool
}

type discoveredAsset struct {
 Card *deviceCard `json:",omitempty"`
	Recommendations                       []monitorTip    `json:",omitempty"`
	Gate                                  *releaseGate    `json:",omitempty"`
	Advice                                []serviceAdvice `json:",omitempty"`
	Archived, ArchivedRollbacks           int
	History                               []intervention `json:",omitempty"`
	Evidence                              *assetEvidence `json:",omitempty"`
	ID, Site, Name, Kind, Sources, Review string
	FirstSeen, LastSeen                   int64
}

func serveAssets(ctx context.Context, w http.ResponseWriter, tx *sql.Tx, org, synced int64, editor bool, decision *coverageDecision, login string) {
	fail := func() { w.WriteHeader(http.StatusServiceUnavailable) }
	var details int
	if tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='katvero_details'").Scan(&details) != nil {
		fail()
		return
	}
	query := "SELECT a.id,site,name,kind,sources,review,first_seen,last_seen,'' FROM katvero_assets a"
	if details == 1 {
		query = "SELECT a.id,site,name,kind,sources,review,first_seen,last_seen,coalesce(d.detail,'') FROM katvero_assets a LEFT JOIN katvero_details d ON d.id=a.id"
	}
	rows, err := tx.QueryContext(ctx, query+" ORDER BY site DESC,name,a.id LIMIT 501")
	if err != nil {
		fail()
		return
	}
	defer rows.Close()
	report := loadCoverage("/run/katvero-plans", org, time.Now().Unix())
	assets := []discoveredAsset{}
	var stamp int64
	sites := map[string]bool{}
	for rows.Next() {
		var a discoveredAsset
		var detail string
		if rows.Scan(&a.ID, &a.Site, &a.Name, &a.Kind, &a.Sources, &a.Review, &a.FirstSeen, &a.LastSeen, &detail) != nil ||
			(a.Site != "primary" && a.Site != "drc") || len(assets) >= 500 || a.FirstSeen <= 0 || a.LastSeen < a.FirstSeen || (stamp != 0 && stamp != a.LastSeen) {
			fail()
			return
		}
		if detail != "" {
			var e assetEvidence
			if json.Unmarshal([]byte(detail), &e) != nil || e.At <= 0 {
				fail()
				return
			}
			a.Evidence = &e
			e.Plan = report.match(a, detail)
			attachLab(report, a, editor)
		}
		sites[a.Site] = true
		stamp = a.LastSeen
		assets = append(assets, a)
	}
	if rows.Err() != nil || len(sites)>2 || tx.Commit() != nil {
		fail()
		return
	}
	now := time.Now().Unix()
	for _, a := range assets {
		if e := a.Evidence; e != nil && (now-e.At > 300 || e.At > now+60 || now-stamp > 1800 || now-synced > 15 || synced > now+60) {
			e.Stale = true
			e.Plan = nil
			e.Profiles = nil
			e.Checks = nil
		}
	}
	for i := range assets {
		assets[i].Recommendations = recommend(assets[i].Evidence)
	}
	if coverageLab == "yes" {
		db, err := sql.Open("sqlite", historyURI)
		if err == nil {
			defer db.Close()
			if attachHistory(ctx, db, org, assets) == nil {
				attachArchiveCounts(ctx, db, org, assets)
				attachServiceAdvice(ctx, db, org, assets)
			} else {
				for i := range assets {
					assets[i].History = nil
				}
			}
		}
	}
	if coverageLab == "yes" {
		for _, a := range assets {
			attachTrial("/run/katvero-lab", a, editor)
		}
	}
	if gateRequest(w, org, assets, editor, decision, login) {
		return
	}
	if decision != nil {
		decideLab(w, assets, *decision, login)
		return
	}
	if now-synced<=15 && synced<=now+60 {attachDeviceCards(org,stamp,assets)}
 if _,ok:=w.(officeResponse);ok {officeState(w,assets,now,stamp,synced);return}
 json.NewEncoder(w).Encode(map[string]any{
		"AgentLab": agentLab(), "VaultProbe": vaultProbe(org, stamp, now), "Management": managementLab(), "Drill": labDrill(org, stamp, now, len(assets)), "Org": org, "Assets": assets, "Telemetry": evidenceLab(), "FlowLab": flowReadOnly == "yes", "IncidentEnabled": incidentService == "yes", "ReviewEnabled": reviewService == "yes", "Editable": false, "Events": []physicalEvent{}, "Revision": stamp,
		"SourceAt": stamp, "SourceStale": now-stamp > 1800 || stamp > now+60,
		"SyncedAt": synced, "Stale": now-synced > 15 || synced > now+60,
	})
}

type inventoryDrill struct {
	Org, Revision, At, Count, DurationMS, Bytes int64
}

func labDrill(org, stamp, now int64, count int) *inventoryDrill {
	if !evidenceLab() {
		return nil
	}
	b, err := os.ReadFile(fmt.Sprintf("/run/katvero-plans/drill-%d.json", org))
	if err != nil {
		return nil
	}
	return parseDrill(b, org, stamp, now, count)
}
func parseDrill(b []byte, org, stamp, now int64, count int) *inventoryDrill {
	var d inventoryDrill
	if len(b) > 1024 || json.Unmarshal(b, &d) != nil || d.Org != org || d.Revision != stamp || d.Count != int64(count) || count <= 0 || d.At < stamp || d.At > now+5 || now-d.At > 1800 || d.DurationMS <= 0 || d.Bytes <= 0 {
		return nil
	}
	return &d
}
