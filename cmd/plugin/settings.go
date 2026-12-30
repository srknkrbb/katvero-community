package main

import (
	"encoding/json"
	"mime"
	"net/http"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"
)

type settingsDraft struct {
	Format    string            `json:"format"`
	Providers []string          `json:"providers"`
	Models    map[string]string `json:"models"`
	Cloud     bool              `json:"cloudConsent"`
	Mounted   bool              `json:"mountedLocal"`
	Azure     string            `json:"azureResource"`
	Metrics   string            `json:"metrics"`
	Logs      string            `json:"logs"`
	Enrich    bool              `json:"enrich"`
	TTL       int               `json:"ttl"`
	Pending   int               `json:"pending"`
	Submit    bool              `json:"editorSubmit"`
	Low       bool              `json:"editorLow"`
	Execution string            `json:"execution"`
	Delivery  string            `json:"delivery"`
	Self      bool              `json:"selfApproval"`
	High      int               `json:"highAdmins"`
}
type settingsRevision struct {
	ID     int           `json:"id"`
	At     int64         `json:"at"`
	Actor  string        `json:"actor"`
	Source int           `json:"source"`
	Draft  settingsDraft `json:"draft"`
}

var settingsIDs = []string{"local", "azure", "openai", "anthropic", "gemini"}
var modelID = regexp.MustCompile("^[a-zA-Z0-9_.:/-]{1,128}$")
var dataID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,40}$")
var resourceID = regexp.MustCompile("^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")
var sensitivePrefix = regexp.MustCompile("(?i)^(sk-|AIza|gh[pousr]_|github_pat_|eyJ|AKIA|xox[baprs]-)")

func (d *settingsDraft) valid(raw []byte) bool {
	// Require a full, canonical set of fields including explicit false values.
	var input, normalized any
	if json.Unmarshal(raw, d) != nil || json.Unmarshal(raw, &input) != nil {
		return false
	}
	b, _ := json.Marshal(d)
	if json.Unmarshal(b, &normalized) != nil || !reflect.DeepEqual(input, normalized) {
		return false
	}
	if d.Format != "katvero-draft-1" || d.Execution != "simulation" || d.Delivery != "grafana-email" || d.Self || d.High != 2 || d.TTL < 10 || d.TTL > 86400 || d.Pending < 0 || d.Pending > 86400 || d.Enrich && (d.Pending <= d.TTL || len(d.Providers) == 0) {
		return false
	}
	if !dataID.MatchString(d.Metrics) || !dataID.MatchString(d.Logs) || d.Metrics == d.Logs || len(d.Models) != len(settingsIDs) || d.Providers == nil {
		return false
	}
	for _, v := range []string{d.Metrics, d.Logs, d.Azure} {
		if sensitivePrefix.MatchString(v) {
			return false
		}
	}
	for i, id := range d.Providers {
		if !slices.Contains(settingsIDs, id) || slices.Contains(d.Providers[:i], id) || id != "local" && !d.Cloud {
			return false
		}
	}
	for _, id := range settingsIDs {
		v, ok := d.Models[id]
		if !ok || slices.Contains(d.Providers, id) != (v != "") || v != "" && (!modelID.MatchString(v) || strings.Contains(v, "://") || sensitivePrefix.MatchString(v)) {
			return false
		}
	}
	if slices.Contains(d.Providers, "azure") {
		return resourceID.MatchString(d.Azure)
	}
	return d.Azure == ""
}

// Versioned proposals never change provisioning, transport, or review gates.
func (p *Plugin) settings(w http.ResponseWriter, r *http.Request, path string, org int64, actor string) {
	if strings.TrimSpace(actor) == "" || len(actor) > 190 {
		w.WriteHeader(403)
		return
	}
	var req struct {
		Base     int
		Source   int
		Draft    json.RawMessage
		Provider string
	}
	var d settingsDraft
	ctx := r.Context()
	enc := json.NewEncoder(w)
	if r.Method == "POST" {
		media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if media != "application/json" || !strict(r, &req) || req.Base < 0 || req.Source < 0 {
			w.WriteHeader(400)
			return
		}
		if req.Source == 0 && !d.valid(req.Draft) {
			w.WriteHeader(400)
			return
		}
		if path == "settings/test" {
			id := req.Provider
			model := p.config.Models[id]
			if id == "local" && model == "" {
				model = "local"
			}
			// Never route credentials to a draft endpoint or bypass provisioned consent.
			if req.Source != 0 || !slices.Contains(d.Providers, id) || !slices.Contains(p.config.Order, id) || d.Models[id] != model || id != "local" && !p.config.CloudConsent || id == "azure" && d.Azure != p.config.AzureResource || id == "local" && d.Mounted != p.config.MountedLocal || p.engine.Decide == nil {
				w.WriteHeader(409)
				return
			}
			_, err := p.engine.Decide(ctx, id, []string{"other"}, nil)
			enc.Encode(map[string]bool{"ok": err == nil})
			return
		}
		if req.Provider != "" || req.Source > 0 && len(req.Draft) > 0 {
			w.WriteHeader(400)
			return
		}
	}
	if path != "settings" || r.Method != "GET" && r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	db := p.engine.DB
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS katvero_settings(org INTEGER NOT NULL, rev INTEGER NOT NULL, stamp INTEGER NOT NULL,actor TEXT NOT NULL,source INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(org,rev))`); err != nil {
		w.WriteHeader(503)
		return
	}
	if r.Method == "POST" {
		if req.Source > 0 {
			var raw string
			if err := db.QueryRowContext(ctx, "SELECT body FROM katvero_settings WHERE org=? AND rev=?", org, req.Source).Scan(&raw); err != nil || !d.valid([]byte(raw)) {
				w.WriteHeader(409)
				return
			}
		}
		body, _ := json.Marshal(d)
		res, err := db.ExecContext(ctx, `INSERT INTO katvero_settings(org,rev,stamp,actor,source,body)
 SELECT ?,?,?,?,?,? WHERE (SELECT COALESCE(MAX(rev),0) FROM katvero_settings WHERE org=?)=?`, org, req.Base+1, time.Now().Unix(), actor, req.Source, string(body), org, req.Base)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if n, _ := res.RowsAffected(); n != 1 {
			w.WriteHeader(409)
			return
		}
	}
	rows, err := db.QueryContext(ctx, "SELECT rev,stamp,actor,source,body FROM katvero_settings WHERE org=? ORDER BY rev DESC LIMIT 50", org)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer rows.Close()
	out := []settingsRevision{}
	for rows.Next() {
		var v settingsRevision
		var raw string
		if rows.Scan(&v.ID, &v.At, &v.Actor, &v.Source, &raw) != nil || !v.Draft.valid([]byte(raw)) {
			w.WriteHeader(503)
			return
		}
		out = append(out, v)
	}
	if rows.Err() != nil {
		w.WriteHeader(503)
		return
	}
	enc.Encode(out)
}
