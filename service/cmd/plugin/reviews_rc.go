package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

// Release builds opt in separately from the inventory and coverage labs.
var reviewService string

const reviewSocket = "/run/katvero-review/worker.sock"

type flowCapture struct {
	bytes.Buffer
	status int
}

func (c *flowCapture) Header() http.Header { return make(http.Header) }
func (c *flowCapture) WriteHeader(s int)   { c.status = s }

func (p *Plugin) segmentReview(w http.ResponseWriter, r *http.Request, route, login, role string) {
	customer := strings.TrimSuffix(strings.TrimPrefix(route, "msp/servers/"), "/segment-check")
	c, ok := p.deviceCustomer(customer, login, role)
	if !ok || c.Source != "assets" || r.URL.RawQuery != "" || r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" && !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json;") {
		w.WriteHeader(403)
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	var op struct {
		Op string `json:"op"`
	}
	if err != nil || json.Unmarshal(raw, &op) != nil {
		w.WriteHeader(400)
		return
	}
	switch op.Op {
	case "list":
	case "draft", "check", "repeat", "approve", "reject":
		if role != "Editor" {
			w.WriteHeader(403)
			return
		}
	default:
		w.WriteHeader(403)
		return
	}
	// Read an authorized, revision-checked snapshot. No client-supplied identity or flow totals.
	read := r.Clone(r.Context())
	read.Method = "GET"
	read.Body = http.NoBody
	capture := &flowCapture{status: 200}
	p.servers(capture, read, "msp/servers/"+customer+"/flows", login, role)
	if capture.status != 200 || !json.Valid(capture.Bytes()) {
		w.WriteHeader(503)
		return
	}
	data, err := json.Marshal(map[string]any{"login": login, "role": role, "office": p.orgID,
		"frame": json.RawMessage(capture.Bytes()), "request": json.RawMessage(raw)})
	if err != nil {
		w.WriteHeader(503)
		return
	}
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", reviewSocket)
	}}
	req, err := http.NewRequestWithContext(r.Context(), "POST", "http://worker/review", bytes.NewReader(data))
	if err != nil {
		w.WriteHeader(503)
		return
	}
	resp, err := (&http.Client{Transport: transport, Timeout: 32 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(req)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		switch resp.StatusCode {
		case 403, 409, 429:
			w.WriteHeader(resp.StatusCode)
		default:
			w.WriteHeader(503)
		}
		return
	}
	out, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil || !json.Valid(out) {
		w.WriteHeader(503)
		return
	}
	w.Write(out)
}
