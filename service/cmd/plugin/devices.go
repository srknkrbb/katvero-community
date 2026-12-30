package main

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

type deviceCase struct {
	Alert, State      string
	Created, Decision int64
	Open, Critical    bool
}
type caseList struct {
	Open    []deviceCase
	History []deviceCase
}
type devicePoint struct {
	At    int64
	Value float64
}
type deviceEvent struct {
	At   int64
	Code string
}
type labDevice struct {
	OS, Address, Site, Service string
	Name                       string
	Metrics                    map[string][]devicePoint
	Logs                       []deviceEvent
	Cases                      caseList
}
type deviceSnapshot struct {
	Org, At                                 int64
	InventoryOK, MetricsOK, LogsOK, CasesOK bool
	Devices                                 []labDevice
}

func (p *Plugin) deviceCustomer(id, login, role string) (mspCustomer, bool) {
	if p.canMSP(login, role) {
		for _, c := range p.msp.Customers {
			if c.Devices && id == strconv.FormatInt(c.Org, 10) && (role == "Viewer" || slices.Contains(c.Planners, login)) {
				return c, true
			}
		}
	}
	return mspCustomer{}, false
}

func (p *Plugin) devices(w http.ResponseWriter, r *http.Request, path, login, role string) {
	c, ok := p.deviceCustomer(strings.TrimPrefix(path, "msp/devices/"), login, role)
	if !ok || r.Method != "GET" || r.URL.RawQuery != "" {
		w.WriteHeader(403)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 7*time.Second)
	defer cancel()
	tenant := Plugin{orgID: c.Org}
	var v deviceSnapshot
	if !tenant.exchangeContext(ctx, "devices", &v) || v.Org != c.Org || len(v.Devices) > 32 {
		w.WriteHeader(503)
		return
	}
	v.At = time.Now().Unix()
	stats, err := readMSPStats(ctx, filepath.Dir(p.snapshotDir), c, v.At, true)
	v.CasesOK = err == nil
	for i := range v.Devices {
		d := &v.Devices[i]
		d.Cases = caseList{}
		if v.CasesOK {
			d.Cases = stats.Devices[d.Name]
		}
	}
	json.NewEncoder(w).Encode(v)
}

// The fixed host mapping is also checked at alert ingestion by labSignal.
func (s *mspStats) addCase(kind, state string, created, decision int64, open, critical bool) {
	for name, signal := range labSignals {
		if signal.kind != kind {
			continue
		}
		d := s.Devices[signal.host]
		item := deviceCase{name, state, created, decision, open, critical}
		if open {
			d.Open = append(d.Open, item)
		} else if len(d.History) < 20 {
			d.History = append(d.History, item)
		}
		s.Devices[signal.host] = d
		return
	}
}
