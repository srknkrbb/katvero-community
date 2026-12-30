package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRecoveryScope(t *testing.T) {
	p := queueFixture(t, ":memory:")
	p.snapshotDir = t.TempDir()
	file := filepath.Join(p.snapshotDir, "recovery.sqlite")
	invoked := 0
	run := func(method, path, body string) int {
		r := httptest.NewRequest(method, "/"+path, strings.NewReader(body))
		w := httptest.NewRecorder()
		p.recovery(w, r, path, func(step string, v any) bool {
			invoked++
			if step != "recovery/backup" {
				t.Fatal(step)
			}
			if info, err := os.Stat(file); err != nil || info.Size() == 0 {
				t.Fatal("snapshot absent")
			}
			return false
		})
		return w.Code
	}
	for _, bad := range []struct{ method, path, body string }{
		{"GET", "recovery/backup", ""}, {"POST", "recovery/restore", "null"}, {"POST", "recovery/backup", `{"path":"elsewhere"}`}, {"POST", "recovery/restore?target=other", "{}"}, {"POST", "recovery/extra", "{}"},
	} {
		if run(bad.method, bad.path, bad.body) < 400 {
			t.Fatal("unsafe request accepted")
		}
	}
	p.mutation.Lock()
	status := run("POST", "recovery/backup", "{}")
	p.mutation.Unlock()
	if status != 409 || invoked != 0 {
		t.Fatal("busy backup was allowed")
	}
	if run("POST", "recovery/backup", "{}") != 503 || invoked != 1 {
		t.Fatal("bridge error not reported")
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("plaintext snapshot left behind")
	}
}

func TestProtectionRoutes(t *testing.T) {
	for _, route := range []string{"recovery/policy/daily/both/standard", "recovery/policy/off/sftp/extended", "recovery/restore-s3", "recovery/restore-sftp", "recovery/point/1735000000-abcdef1234567890.kv"} {
		if !recoveryAction.MatchString(route) {
			t.Fatal("valid recovery action denied")
		}
	}
	for _, route := range []string{"recovery/point/../latest.kv", "recovery/policy/hourly/other/standard", "recovery/restore-s3/target", "recovery/point/unknown", "recovery/policy/off/local/unlimited"} {
		if recoveryAction.MatchString(route) {
			t.Fatal("unapproved path accepted")
		}
	}
}
