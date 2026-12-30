package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var recoveryAction = regexp.MustCompile(`^recovery/(backup|verify|restore(-s3|-sftp)?|point/[0-9]{10}-[a-f0-9]{16}[.]kv|policy/(off|hourly|daily)/(local|s3|sftp|both)/(standard|extended))$`)

type protectionStatus struct {
	Profile   string   `json:"profile"`
	Target    string   `json:"target"`
	Retention string   `json:"retention"`
	Source    string   `json:"source"`
	Due       int64    `json:"due"`
	DrillDue  int64    `json:"drillDue"`
	LastDrill int64    `json:"lastDrill"`
	Duration  int      `json:"duration"`
	Age       int      `json:"age"`
	RPO       int      `json:"rpo"`
	RTO       int      `json:"rto"`
	S3        int64    `json:"s3"`
	SFTP      int64    `json:"sftp"`
	Catalog   []string `json:"catalog"`
	Points    int      `json:"points"`
	Alerts    []string `json:"alerts"`
	History   []struct {
		Code   string `json:"code"`
		Active bool   `json:"active"`
		At     int64  `json:"at"`
	} `json:"history"`
}
type recoveryReport struct {
	Protection *protectionStatus `json:"protection,omitempty"`
	State      string            `json:"state"`
	Created    int64             `json:"created"`
	Size       int               `json:"size"`
	Cases      int               `json:"cases"`
	Policies   int               `json:"policies"`
	Settings   int               `json:"settings"`
	Queue      int               `json:"queue"`
	Waiting    int               `json:"waiting"`
	Audit      int               `json:"audit"`
	Seconds    int               `json:"seconds"`
}

func (p *Plugin) recovery(w http.ResponseWriter, r *http.Request, path string, exchange func(string, any) bool) {
	action := "status"
	if r.URL.RawQuery != "" {
		w.WriteHeader(400)
		return
	}
	if r.Method == "POST" {
		if !recoveryAction.MatchString(path) {
			w.WriteHeader(404)
			return
		}
		action = strings.TrimPrefix(path, "recovery/")
		if data, err := io.ReadAll(io.LimitReader(r.Body, 3)); err != nil || string(data) != "{}" {
			w.WriteHeader(400)
			return
		}
	} else if r.Method != "GET" || path != "recovery" {
		w.WriteHeader(405)
		return
	}
	if action == "backup" {
		// Do not split an intervention and its outcome across the two snapshots.
		if !p.mutation.TryLock() {
			w.WriteHeader(409)
			return
		}
		defer p.mutation.Unlock()
		file := filepath.Join(p.snapshotDir, "recovery.sqlite")
		if p.snapshotDir == "" {
			w.WriteHeader(503)
			return
		}
		if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
			w.WriteHeader(503)
			return
		}
		defer os.Remove(file)
		if _, err := p.engine.DB.Exec("VACUUM INTO ?", file); err != nil {
			w.WriteHeader(503)
			return
		}
	}
	var report recoveryReport
	if !exchange("recovery/"+action, &report) {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(report)
}
