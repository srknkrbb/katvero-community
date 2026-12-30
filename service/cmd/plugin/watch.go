package main

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The MSP laboratory provisions these bindings out of band. A user-entered
// name, address, subnet or alias is never used to construct a connection.
var activeTargets = []string{"node", "loki", "postgres", "ssh", "snmpv3"}
var labTargets = slices.Concat(activeTargets, []string{"winrm", "sql"})

type watchSample struct {
	Org    int64
	Target string
	Value  float64
	At     int64
}
type watchRow struct {
	Target                    string
	Available, Bound, Enabled bool
	Version, LastTry, At      int64
	Value                     float64
	State                     string
}
type watchBoard struct {
	Org      int64
	Editable bool
	Items    []watchRow
}
type labCollector struct {
	mu     sync.Mutex
	client *http.Client
	vault  map[string]string
	db     *sql.DB
	cancel context.CancelFunc
	done   chan struct{}
}

func vaultField(org int64, target string) string {
	if workloadID.MatchString(target) {
		target = strings.SplitN(target, "-", 2)[0]
	}
	return fmt.Sprintf("watch%d%s", org, target)
}
func (p *Plugin) startWatch(fields map[string]string) error {
	if testLabDir == "" || p.msp == nil || p.msp.Office != p.orgID {
		return nil
	}
	cert, err := os.ReadFile("/run/watch-cert.pem")
	if os.IsNotExist(err) {
		return nil
	}
	pool := x509.NewCertPool()
	if err != nil || !pool.AppendCertsFromPEM(cert) {
		return fmt.Errorf("invalid lab trust anchor")
	}
	w := &labCollector{vault: map[string]string{}, db: p.engine.DB, done: make(chan struct{}),
		client: &http.Client{Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
			Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS13}, DisableKeepAlives: true}}}
	for _, c := range p.msp.Customers {
		if !c.Devices {
			continue
		}
		for _, target := range slices.Concat(labTargets, []string{"docker", "native", "server", "switch"}) {
			key := vaultField(c.Org, target)
			if len(fields[key]) == 64 {
				w.vault[key] = fields[key]
			}
		}
	}
	_, err = w.db.Exec(`CREATE TABLE IF NOT EXISTS watch_state(org INTEGER,target TEXT,enabled INTEGER,version INTEGER,last_try INTEGER,stamp INTEGER,value REAL,state TEXT,PRIMARY KEY(org,target));
 CREATE TABLE IF NOT EXISTS watch_actions(org INTEGER,target TEXT,version INTEGER,stamp INTEGER,actor TEXT,action TEXT,state TEXT)`)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	w.cancel = cancel
	p.collector = w
	go func() {
		defer close(w.done)
		tick := time.NewTicker(30 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				for _, c := range p.msp.Customers {
					if !c.Devices || c.Until <= time.Now().Unix() {
						continue
					}
					extra, _ := w.workloadTargets(ctx, c.Org)
					for _, target := range slices.Concat(labTargets, extra) {
						if ctx.Err() != nil {
							return
						}
						w.apply(ctx, c.Org, target, "refresh", "", -1)
					}
				}
			}
		}
	}()
	return nil
}

func (w *labCollector) read(ctx context.Context, org int64, target string) (watchRow, error) {
	v := watchRow{Target: target, Available: workloadID.MatchString(target) || slices.Contains(activeTargets, target), Bound: len(w.vault[vaultField(org, target)]) == 64, State: "idle"}
	err := w.db.QueryRowContext(ctx, "SELECT enabled,version,last_try,stamp,value,state FROM watch_state WHERE org=? AND target=?", org, target).Scan(&v.Enabled, &v.Version, &v.LastTry, &v.At, &v.Value, &v.State)
	if err == sql.ErrNoRows {
		err = nil
	}
	return v, err
}

func (w *labCollector) probe(ctx context.Context, org int64, target string) (watchSample, string) {
	var sample watchSample
	key := vaultField(org, target)
	if !workloadID.MatchString(target) && !slices.Contains(activeTargets, target) || len(w.vault[key]) != 64 {
		return sample, "unbound"
	}
	req, err := http.NewRequestWithContext(ctx, "POST", fmt.Sprintf("https://runner:19443/%d/%s", org, target), nil)
	if err != nil {
		return sample, "unavailable"
	}
	req.Header.Set("Authorization", "Bearer "+w.vault[key])
	res, err := w.client.Do(req)
	if err != nil {
		return sample, "unavailable"
	}
	defer res.Body.Close()
	if res.StatusCode == 403 {
		return sample, "denied"
	}
	if res.StatusCode == 502 {
		return sample, "storage"
	}
	if res.StatusCode != 200 {
		return sample, "unavailable"
	}
	d := json.NewDecoder(io.LimitReader(res.Body, 1024))
	d.DisallowUnknownFields()
	now := time.Now().Unix()
	if d.Decode(&sample) != nil || d.Decode(new(any)) != io.EOF || sample.Org != org || sample.Target != target || sample.At < now-10 || sample.At > now+2 || sample.Value < 0 || sample.Value > 1e6 {
		return watchSample{}, "unavailable"
	}
	if strings.HasPrefix(target, "docker-") && sample.Value != 1 || nativeID.MatchString(target) && sample.Value <= 0 {
		return sample, "unavailable"
	}
	return sample, "verified"
}

func (w *labCollector) apply(ctx context.Context, org int64, target, op, actor string, version int64) int {
	if !workloadID.MatchString(target) && !slices.Contains(activeTargets, target) {
		return 409
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	v, err := w.read(ctx, org, target)
	if err != nil {
		return 503
	}
	if op == "refresh" && !v.Enabled {
		return 200
	}
	if op != "refresh" && v.Version != version {
		return 409
	}
	if op == "discover" {
		var stopped bool
		err := w.db.QueryRowContext(ctx, `SELECT coalesce((SELECT action='stop' FROM watch_actions WHERE org=? AND target=? AND action IN ('enable','stop','discover') ORDER BY version DESC LIMIT 1),0)`, org, target).Scan(&stopped)
		if err != nil {
			return 503
		}
		if stopped || v.Enabled {
			return 200
		}
	}
	if op == "stop" {
		v.Enabled = false
		v.State = "stopped"
	} else {
		sample, state := w.probe(ctx, org, target)
		v.State = state
		v.LastTry = time.Now().Unix()
		if state == "verified" {
			v.At = sample.At
			v.Value = sample.Value
			if op == "enable" || op == "discover" {
				v.Enabled = true
			}
		}
	}
	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return 503
	}
	defer tx.Rollback()
	if op != "refresh" {
		v.Version++
		_, err = tx.ExecContext(ctx, "INSERT INTO watch_actions VALUES(?,?,?,?,?,?,?)", org, target, v.Version, time.Now().Unix(), fmt.Sprintf("%x", sha256.Sum256([]byte(actor))), op, v.State)
		if err != nil {
			return 503
		}
	}
	_, err = tx.ExecContext(ctx, "INSERT OR REPLACE INTO watch_state VALUES(?,?,?,?,?,?,?,?)", org, target, v.Enabled, v.Version, v.LastTry, v.At, v.Value, v.State)
	if err != nil || tx.Commit() != nil {
		return 503
	}
	return 200
}
func (p *Plugin) watch(w http.ResponseWriter, r *http.Request, path, login, role string) {
	id := strings.TrimSuffix(strings.TrimPrefix(path, "msp/servers/"), "/watch")
	c, ok := p.deviceCustomer(id, login, role)
	if !ok || c.Until <= time.Now().Unix() || r.URL.RawQuery != "" || path != "msp/servers/"+strconv.FormatInt(c.Org, 10)+"/watch" || (r.Method != "GET" && (r.Method != "POST" || role != "Editor")) {
		w.WriteHeader(403)
		return
	}
	if p.collector == nil {
		w.WriteHeader(503)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	extra, err := p.collector.workloadTargets(ctx, c.Org)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	targets := slices.Concat(labTargets, extra)
	if r.Method == "POST" {
		var cmd struct {
			Target, Action string
			Version        int64
		}
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512))
		d.DisallowUnknownFields()
		if d.Decode(&cmd) != nil || d.Decode(new(any)) != io.EOF || !slices.Contains(targets, cmd.Target) || !slices.Contains([]string{"test", "enable", "stop"}, cmd.Action) || cmd.Version < 0 {
			w.WriteHeader(400)
			return
		}
		if code := p.collector.apply(ctx, c.Org, cmd.Target, cmd.Action, login, cmd.Version); code != 200 {
			w.WriteHeader(code)
			return
		}
	}
	board := watchBoard{Org: c.Org, Editable: role == "Editor"}
	for _, target := range targets {
		row, err := p.collector.read(ctx, c.Org, target)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		board.Items = append(board.Items, row)
	}
	json.NewEncoder(w).Encode(board)
}
