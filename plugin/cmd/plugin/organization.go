package main

import (
	"database/sql"
	"fmt"
)

// Reject a misplaced snapshot before its queues or model are opened for use.
func bindStore(db *sql.DB, org int64) error {
	if org < 1 {
		return fmt.Errorf("organization required")
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("CREATE TABLE IF NOT EXISTS katvero_owner (id INTEGER PRIMARY KEY CHECK(id=1), org INTEGER NOT NULL)"); err != nil {
		return err
	}
	var owner int64
	err = tx.QueryRow("SELECT org FROM katvero_owner WHERE id=1").Scan(&owner)
	if err == sql.ErrNoRows {
		// Only initialize a fresh engine database. A legacy archive needs explicit migration.
		var populated int
		if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM incidents) OR EXISTS(SELECT 1 FROM decisions) OR EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT IN ('incidents','decisions','katvero_owner'))").Scan(&populated); err != nil || populated != 0 {
			return fmt.Errorf("unbound organization data")
		}
		if _, err = tx.Exec("INSERT INTO katvero_owner VALUES(1,?)", org); err != nil {
			return err
		}
	} else if err != nil || owner != org {
		return fmt.Errorf("organization mismatch")
	}
	return tx.Commit()
}

func (p *Plugin) organization(role string) map[string]any {
	admin := role == "Admin"
	result := map[string]any{"id": p.orgID, "name": p.customer, "role": role, "lab": testLabDir != ""}
	if admin {
		result["providers"] = p.config.Order
		result["cloud"] = p.config.CloudConsent
		result["worker"] = p.queue != nil
	}
	return result
}
