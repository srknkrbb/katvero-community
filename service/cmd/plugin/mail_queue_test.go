package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestQueueSnapshot(t *testing.T) {
	old := inventoryDir
	inventoryDir = t.TempDir()
	defer func() { inventoryDir = old }()
	path := filepath.Join(inventoryDir, "org-2.smtp.json")
	now := time.Now().Unix()
	for _, tc := range []struct {
		row   mailSample
		valid bool
	}{
		{mailSample{2, now, 24, 12, 80, 4096, 24}, true},
		{mailSample{2, now, 0, 0, 0, 0, 24}, true},
		{mailSample{1, now, 24, 12, 80, 4096, 24}, false},
		{mailSample{2, now - 91, 0, 0, 0, 0, 24}, false},
		{mailSample{2, now + 60, 0, 0, 0, 0, 24}, false},
		{mailSample{2, now, 1, 2, 0, 1, 24}, false},
	} {
		raw, _ := json.Marshal(tc.row)
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
		if (mailQueue(2) != nil) != tc.valid {
			t.Fatal("invalid scope or freshness")
		}
	}
	if os.Symlink(path, filepath.Join(inventoryDir, "org-1.smtp.json")) != nil || mailQueue(1) != nil {
		t.Fatal("symlink")
	}
}
