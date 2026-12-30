package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"signalbrief/internal/brief"
	"strings"
	"sync"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/instancemgmt"
	"github.com/grafana/grafana-plugin-sdk-go/backend/resource/httpadapter"
)

const id = "katvero-signalbrief-app"

// Empty in normal builds. The disposable Docker test binary uses a fixed mount
// because Grafana filters plugin environment variables by default.
var testLabDir string

// Dedicated read-only distribution. No lab runtime or operator actions.
var inventoryDir string

type Plugin struct {
	stopSetup context.CancelFunc
	setupWG   sync.WaitGroup
	collector *labCollector
	analysis  analysisCache
	msp       *mspConfig
	batchLock sync.Mutex
	orgID     int64
	mutation  sync.Mutex
	customer  string
	backend.CallResourceHandler
	engine      brief.Engine
	config      brief.Config
	hook        string
	labDir      string
	queue       *queueLoop
	snapshotDir string
}

func (p *Plugin) Dispose() {
	if p.stopSetup != nil {
		p.stopSetup()
		p.setupWG.Wait()
	}
	if p.collector != nil {
		p.collector.cancel()
		<-p.collector.done
	}
	if p.queue != nil {
		p.queue.cancel()
		<-p.queue.done
	}
	p.engine.DB.Close()
}
func (p *Plugin) CheckHealth(ctx context.Context, _ *backend.CheckHealthRequest) (*backend.CheckHealthResult, error) {
	result := &backend.CheckHealthResult{Status: backend.HealthStatusOk, Message: "Case store ready"}
	if p.engine.DB.PingContext(ctx) != nil {
		result.Status = backend.HealthStatusError
		result.Message = "Case store unavailable"
	}
	return result, nil
}
func create(ctx context.Context, s backend.AppInstanceSettings) (instancemgmt.Instance, error) {
	org := backend.PluginConfigFromContext(ctx).OrgID
	if org < 1 {
		return nil, fmt.Errorf("organization required")
	}
	dir := os.Getenv("SIGNALBRIEF_DIR")
	if dir == "" {
		dir = "/var/lib/grafana/signalbrief"
	}
	if !filepath.IsAbs(dir) {
		return nil, fmt.Errorf("absolute storage path required")
	}
	// Lab databases must be independently restorable. Never copy a legacy shared
	// database to a new organization. Normal builds retain their current layout.
	if testLabDir != "" || inventoryDir != "" {
		dir = filepath.Join(dir, fmt.Sprintf("org-%d", org))
		if info, err := os.Lstat(dir); err == nil && !info.IsDir() {
			return nil, fmt.Errorf("invalid organization directory")
		}
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	var config brief.Config
	if len(s.JSONData) > 0 {
		if err := json.Unmarshal(s.JSONData, &config); err != nil {
			return nil, err
		}
	}
	if len(config.Order) == 0 {
		config.Order = []string{"local"}
	}
	if len(config.Order) > 5 {
		return nil, fmt.Errorf("provider limit")
	}
	db, err := brief.Open(filepath.Join(dir, "cases.db"))
	if err != nil {
		return nil, err
	}
	if testLabDir != "" || inventoryDir != "" {
		if err = bindStore(db, org); err != nil {
			db.Close()
			return nil, err
		}
	}
	var meta struct {
		Customer string `json:"customer"`
	}
	json.Unmarshal(s.JSONData, &meta)
	if len(meta.Customer) > 80 {
		db.Close()
		return nil, fmt.Errorf("invalid customer name")
	}
	provider := brief.Provider{Config: config, Keys: s.DecryptedSecureJSONData, Socket: localSocket(config, org)}
	p := &Plugin{orgID: org, customer: meta.Customer, labDir: os.Getenv("KATVERO_LAB_DIR"), config: config, hook: s.DecryptedSecureJSONData["webhookKey"]}
	if testLabDir != "" || inventoryDir != "" {
		p.labDir = testLabDir
		p.snapshotDir = dir
		p.msp = readMSP("/run/katvero-msp.json", org)
	}
	p.engine = brief.Engine{LabRetrieval: testLabDir != "", DB: db, Providers: config.Order, Decide: provider.Request, Timeout: 18 * time.Second}
	// Delivery requires explicit per-organization administrator provisioning.
	var mail struct {
		Enabled           bool `json:"deliveryEnabled"`
		Sender, Recipient string
	}
	json.Unmarshal(s.JSONData, &mail)
	if mail.Enabled { return nil, fmt.Errorf("pilot delivery disabled") }; if mail.Enabled {
		if os.Getenv("SIGNALBRIEF_SMTP") == "" || mail.Sender == "" || mail.Recipient == "" || len(p.hook) < 32 {
			db.Close()
			return nil, fmt.Errorf("incomplete mail configuration")
		}
		relay := brief.Relay{Address: os.Getenv("SIGNALBRIEF_SMTP"), From: mail.Sender, To: mail.Recipient, User: os.Getenv("SIGNALBRIEF_SMTP_USER"), Password: os.Getenv("SIGNALBRIEF_SMTP_PASSWORD")}
		p.engine.Send = relay.Deliver
	}
	if testLabDir != "" && config.MountedLocal && p.engine.Send == nil {
		if err := p.startQueue(); err != nil {
			db.Close()
			return nil, err
		}
	}
	
	p.CallResourceHandler = httpadapter.New(http.HandlerFunc(p.serve))
	return p, nil
}
func (p *Plugin) serve(w http.ResponseWriter, r *http.Request) {
	pc := backend.PluginConfigFromContext(r.Context())
	org := pc.OrgID
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if pc.User == nil || org < 1 || p.orgID != org {
		w.WriteHeader(403)
		return
	}
	if inventoryDir != "" {
        route := strings.TrimPrefix(r.URL.Path, "/")
        if route=="api/office/remote" || route=="api/office/operations" || route=="api/office/discovery" || route=="api/office/collectors" || route=="api/office/evidence" {
            if org!=1 || pc.User.Role!="Admin" || !p.canMSP(pc.User.Login,"Viewer") {w.WriteHeader(403);return}
            if route=="api/office/remote"{remoteAnalysis(w,r,pc.User.Login,1);return}
            if route=="api/office/operations"{serveOperations(w,r,productionDir,pc.User.Login);return}
            if route=="api/office/discovery"{serveDiscovery(w,r,productionDir);return}
            if route=="api/office/evidence"{operatorEvidence(w,r,productionDir);return}
            serveCollectors(w,r,productionDir,"/registry","/health");return
        }
        if route=="api/office/analyze" || route=="api/office/planning" || route=="api/office/panels" {
            if pc.User.Role!="Admin" || !p.canMSP(pc.User.Login,"Viewer") {w.WriteHeader(403);return}
            if route=="api/office/analyze" {serveAnalysis(w,r)} else if route=="api/office/panels" {servePanels(w,r,productionDir)} else {servePlanning(w,r,productionDir)}
            return
        }
        if route=="api/office/setup" {p.control(w,r,pc.User.Login,pc.User.Role);return}
        if route=="api/office/connections" {p.connections(w,r,pc.User.Login,pc.User.Role);return}
        if route=="api/office/production" {p.productionRecords(w,r,pc.User.Login,pc.User.Role,org);return}
        if r.Method != "GET" || r.URL.RawQuery != "" || !(route=="api/office/state" || route=="reviews" || route=="organization" || route=="msp" || (strings.HasPrefix(route,"msp/servers/") && strings.HasSuffix(route,"/physical"))) {
            w.WriteHeader(403)
            return
        }
        if pc.User.Role!="Admin" && pc.User.Role!="Editor" && pc.User.Role!="Viewer" {
            w.WriteHeader(403)
            return
        }
        viewer:=*pc.User
        viewer.Role="Viewer"
        pc.User=&viewer
        if route!="reviews" && !p.canMSP(pc.User.Login, pc.User.Role) {
            w.WriteHeader(403)
            return
        }
		if route=="api/office/state" {
            customer,allowed:=p.deviceCustomer("1",pc.User.Login,pc.User.Role)
            if !allowed || customer.Source!="assets" {w.WriteHeader(403);return}
            p.servers(officeResponse{w}, r, "msp/servers/1/physical", pc.User.Login, pc.User.Role)
            return
        }
        if strings.HasPrefix(route, "msp/servers/") && strings.Contains(route, "/workspace-") {
			p.workspace(w, r, route, pc.User.Login, pc.User.Role)
			return
		}
		if incidentService == "yes" && strings.HasSuffix(route, "/outbox") {
			p.outbox(w, r, route, pc.User.Login, pc.User.Role)
			return
		}
		if incidentService == "yes" && (strings.HasSuffix(route, "/cases") || strings.HasSuffix(route, "/alerts") || strings.HasSuffix(route, "/mail-hint") || strings.HasSuffix(route, "/alert-batch") || strings.HasSuffix(route, "/confirm")) {
			p.incidentsRC(w, r, route, pc.User.Login, pc.User.Role)
			return
		}
		if reviewService == "yes" && strings.HasPrefix(route, "msp/servers/") && strings.HasSuffix(route, "/segment-check") {
			p.segmentReview(w, r, route, pc.User.Login, pc.User.Role)
			return
		}
		if coverageLab == "yes" && pc.User.Role == "Editor" && r.Method == "POST" && r.URL.RawQuery == "" && strings.HasPrefix(route, "msp/servers/") && strings.HasSuffix(route, "/decision") {
			p.servers(w, r, route, pc.User.Login, pc.User.Role)
			return
		}
		if r.Method != "GET" || r.URL.RawQuery != "" {
			w.WriteHeader(403)
			return
		}
		switch {
		case route == "reviews":
			json.NewEncoder(w).Encode(map[string]any{"msp": p.canMSP(pc.User.Login, pc.User.Role), "role": pc.User.Role, "inventoryOnly": true, "telemetry": evidenceLab(), "reviews": []any{}, "organization": p.organization(pc.User.Role)})
			return
		case route == "organization", route == "msp":
		case evidenceLab() && strings.HasPrefix(route, "msp/servers/") && strings.Contains(route, "/telemetry-"):
		case coverageLab == "yes" && strings.HasPrefix(route, "msp/servers/") && strings.Contains(route, "/archive-"):
		case flowReadOnly == "yes" && strings.HasPrefix(route, "msp/servers/") && strings.HasSuffix(route, "/flows"):
		case strings.HasPrefix(route, "msp/servers/") && strings.HasSuffix(route, "/physical"):
		default:
			w.WriteHeader(403)
			return
		}
	}
	admin := pc.User.Role == "Admin"
	path := strings.TrimPrefix(r.URL.Path, "/")
	if strings.HasPrefix(path, "msp/diagnose/") || strings.HasPrefix(path, "msp/rehearse/") || strings.HasPrefix(path, "msp/trial-") {
		p.diagnose(w, r, path, pc.User.Login, pc.User.Role)
		return
	}
	if strings.HasPrefix(path, "msp/servers/") {
		if strings.HasSuffix(path, "/watch") {
			p.watch(w, r, path, pc.User.Login, pc.User.Role)
			return
		}
		p.servers(w, r, path, pc.User.Login, pc.User.Role)
		return
	}
	if strings.HasPrefix(path, "msp/devices/") {
		p.devices(w, r, path, pc.User.Login, pc.User.Role)
		return
	}
	if strings.HasPrefix(path, "msp/") {
		p.batch(w, r, path, pc.User.Login, pc.User.Role)
		return
	}
	if path == "msp" {
		p.portfolio(w, r, pc.User.Login, pc.User.Role)
		return
	}
	if path == "organization" {
		if r.Method != "GET" || r.URL.RawQuery != "" {
			w.WriteHeader(403)
			return
		}
		json.NewEncoder(w).Encode(p.organization(pc.User.Role))
		return
	}
	if path == "recovery" || strings.HasPrefix(path, "recovery/") {
		if !admin || testLabDir == "" || !p.config.MountedLocal || p.queue == nil || pc.User.Login == "" {
			w.WriteHeader(403)
			return
		}
		p.recovery(w, r, path, p.labExchange)
		return
	}
	if path == "continuity" || strings.HasPrefix(path, "continuity/") {
		if !admin || testLabDir == "" || !p.config.MountedLocal || p.queue == nil {
			w.WriteHeader(403)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 8)
		p.continuity(w, r, path, pc.User.Login)
		return
	}
	if path == "operations" {
		if !admin || testLabDir == "" || !p.config.MountedLocal || r.Method != "GET" {
			w.WriteHeader(403)
			return
		}
		p.operations(w)
		return
	}
	if path == "interventions" || strings.HasPrefix(path, "interventions/") {
		if testLabDir == "" || !p.config.MountedLocal {
			w.WriteHeader(403)
			return
		}
		p.interventions(w, r, path, pc.User.Role, pc.User.Login, p.exerciseWorker)
		return
	}
	if path == "reviews" || path == "reviews/vote" {
		r.Body = http.MaxBytesReader(w, r.Body, 65536)
		p.reviews(w, r, path, org, pc.User.Login, pc.User.Role)
		return
	}
	if !admin && path != "events" && path != "analyze" {
		w.WriteHeader(403)
		return
	}
	if (strings.HasPrefix(path, "verification/learn/") || path == "verification/performance") && (testLabDir == "" || !p.config.MountedLocal) {
		w.WriteHeader(403)
		return
	}
	if strings.HasPrefix(path, "verification/") {
		labControl(w, r, org, "/run/katvero-control", strings.TrimPrefix(path, "verification"))
		return
	}
	if path == "verification" {
		verification(w, r, org, "/run/katvero-tests")
		return
	}
	if path == "settings/rollout" {
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		p.rolloutSettings(w, r, org, pc.User.Login)
		return
	}
	if path == "settings" || path == "settings/test" {
		r.Body = http.MaxBytesReader(w, r.Body, 8192)
		p.settings(w, r, path, org, pc.User.Login)
		return
	}
	var value any
	var err error
	r.Body = http.MaxBytesReader(w, r.Body, 256<<10)
	switch r.Method + " " + path {
	case "GET performance/alerts":
		if !p.engine.LabRetrieval {
			w.WriteHeader(403)
			return
		}
		value, err = p.engine.Performance(org)
	case "GET cases":
		var rows []brief.Case
		rows, err = p.engine.List(org)
		value = map[string]any{"labLearning": testLabDir != "" && p.config.MountedLocal, "cases": rows, "providers": p.config.Order, "cloud": p.config.CloudConsent, "delivery": p.engine.Send != nil, "actions": brief.Actions(), "local": localSocket(p.config, org) != ""}
	case "POST events", "POST analyze":
		// Native enrichment can never start a second delivery.
		if path == "analyze" && p.engine.Send != nil {
			w.WriteHeader(http.StatusConflict)
			return
		}
		if len(p.hook) < 32 || subtle.ConstantTimeCompare([]byte(p.hook), []byte(r.Header.Get("X-SignalBrief-Key"))) != 1 {
			w.WriteHeader(403)
			return
		}
		var event brief.Event
		if json.NewDecoder(r.Body).Decode(&event) != nil {
			w.WriteHeader(400)
			return
		}
		if _, bad := brief.Parse(event); bad != nil {
			w.WriteHeader(422)
			return
		}
		if kind, mode, ok := labSignal(event); ok && path == "events" && testLabDir != "" && p.config.MountedLocal {
			if !admin {
				w.WriteHeader(403)
				return
			}
			key, duplicate, code := p.enqueue(event, kind, mode)
			if code != 200 {
				w.WriteHeader(code)
				return
			}
			value = map[string]any{"received": true, "operation": key, "duplicate": duplicate}
			break
		}
		var decision brief.Case
		decision, err = p.engine.Process(r.Context(), org, event)
		value = map[string]bool{"received": err == nil}
		if path == "analyze" {
			hint := ""
			if decision.Route != "standard" && decision.State == "preview" {
				hint = decision.Action
			}
			value = map[string]string{"hint": hint}
		}
	case "POST verify":
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
			w.WriteHeader(415)
			return
		}
		var decision struct{ ID, Action string }
		if json.NewDecoder(r.Body).Decode(&decision) != nil {
			w.WriteHeader(400)
			return
		}
		if p.engine.Verify(org, decision.ID, pc.User.Login, decision.Action) != nil {
			w.WriteHeader(409)
			return
		}
		value = map[string]bool{"verified": true}
	default:
		w.WriteHeader(404)
		return
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(value)
}

// Grafana can filter host environment variables. Never accept arbitrary socket paths from tenants.
func localSocket(config brief.Config, org int64) string {
	if testLabDir != "" {
		if !config.MountedLocal || org < 1 {
			return ""
		}
		return fmt.Sprintf("/run/signalbrief/%d/local.sock", org)
	}
	if socket := os.Getenv("SIGNALBRIEF_SOCKET"); socket != "" {
		return socket
	}
	if config.MountedLocal {
		return "/run/signalbrief/llama.sock"
	}
	return ""
}
