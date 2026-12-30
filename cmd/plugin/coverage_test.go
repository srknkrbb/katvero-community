package main

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestScopedPlanReport(t *testing.T) {
	dir := t.TempDir()
	a := discoveredAsset{ID: "asset", Site: "primary", LastSeen: 900, Evidence: &assetEvidence{Checks: map[string]string{"Security": "missing", "syslog": "unknown"}}}
	hash := sha256.Sum256([]byte("1|900|asset|primary|evidence"))
	body := fmt.Sprintf(`{"Org":1,"At":1000,"Results":{"asset":{"Fingerprint":"%x","Controls":["Security"],"Status":"simulated"}}}`, hash)
	for _, file := range []string{"org-1.json", "org-2.json"} {
		if err := os.WriteFile(filepath.Join(dir, file), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	r := loadCoverage(dir, 1, 1010)
	if r.match(a, "evidence") == nil {
		t.Fatal("missing valid plan")
	}
	if loadCoverage(dir, 2, 1010).match(a, "evidence") != nil || loadCoverage(dir, 1, 1301).match(a, "evidence") != nil || r.match(a, "changed") != nil {
		t.Fatal("invalid plan accepted")
	}
	a.Site = "drc"
	if r.match(a, "evidence") != nil {
		t.Fatal("wrong site accepted")
	}
	a.Site = "primary"
	a.Evidence.Checks["Security"] = "ok"
	if r.match(a, "evidence") != nil {
		t.Fatal("resolved control accepted")
	}
}
