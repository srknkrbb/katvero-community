package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// Only aggregate counts from a dedicated tenant spool. No Docker access here.
type mailSample struct {
	Org, At, Total, Deferred, Oldest, Bytes, Peak int64
}

func mailQueue(org int64) *mailSample {
	if inventoryDir == "" || org < 1 {
		return nil
	}
	path := filepath.Join(inventoryDir, fmt.Sprintf("org-%d.smtp.json", org))
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 2048 {
		return nil
	}
	b, err := os.ReadFile(path)
	var v mailSample
	now := time.Now().Unix()
	if err != nil || json.Unmarshal(b, &v) != nil || v.Org != org || v.At < now-90 || v.At > now+5 || v.Deferred < 0 || v.Total < v.Deferred || v.Peak < v.Total || v.Bytes < 0 || v.Oldest < 0 {
		return nil
	}
	return &v
}
