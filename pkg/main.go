// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/app"
	"github.com/grafana/grafana-plugin-sdk-go/backend/instancemgmt"
	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
	"github.com/grafana/grafana-plugin-sdk-go/backend/resource/httpadapter"
)

var resource = regexp.MustCompile(`^/?(api/office/(state|setup|connections|production)|organization|reviews|msp(/servers/[a-zA-Z0-9_-]+/physical)?)$`)

const pluginID = "katvero-signalbrief-app"

type bridge struct {
	backend.CallResourceHandler
	client *http.Client
	key    string
}

func (b *bridge) Dispose() { b.client.CloseIdleConnections() }

func create(_ context.Context, s backend.AppInstanceSettings) (instancemgmt.Instance, error) {
	key := s.DecryptedSecureJSONData["serviceKey"]
	if len(key) != 64 {
		return nil, errors.New("Katvero service not provisioned")
	}
	b := &bridge{key: key, client: &http.Client{
		Transport: &http.Transport{MaxIdleConnsPerHost: 5, IdleConnTimeout: 30 * time.Second},
		Timeout:   32 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	b.CallResourceHandler = httpadapter.New(http.HandlerFunc(b.forward))
	return b, nil
}

func (b *bridge) forward(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	pc := backend.PluginConfigFromContext(r.Context())
	if pc.OrgID != 1 || pc.User == nil || pc.User.Login == "" || (pc.User.Role != "Admin" && pc.User.Role != "Editor" && pc.User.Role != "Viewer") {
		w.WriteHeader(403)
		return
	}
	if r.Method != "GET" && r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	if r.Method == "POST" && pc.User.Role != "Admin" {
		w.WriteHeader(403)
		return
	}
	if !resource.MatchString(r.URL.Path) || r.URL.RawQuery != "" || strings.Contains(r.URL.Path, "..") || strings.Contains(r.URL.Path, "//") {
		w.WriteHeader(400)
		return
	}
	const endpoint = "http://katvero-api:8091/v1/resource"
	var body io.Reader
	if r.Method == "POST" {
		body = http.MaxBytesReader(w, r.Body, 1<<20)
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, endpoint, body)
	if err != nil {
		w.WriteHeader(400)
		return
	}
	req.Header.Set("X-Katvero-Path", "/"+strings.TrimPrefix(r.URL.Path, "/"))
	req.Header.Set("Authorization", "Bearer "+b.key)
	req.Header.Set("X-Katvero-Login", pc.User.Login)
	req.Header.Set("X-Katvero-Role", pc.User.Role)
	for _, k := range []string{"Content-Type", "X-Katvero-Setup"} {
		if v := r.Header.Get(k); v != "" {
			req.Header.Set(k, v)
		}
	}
	res, err := b.client.Do(req)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 && res.StatusCode < 400 {
		w.WriteHeader(502)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(res.StatusCode)
	_, _ = io.Copy(w, res.Body)
}

func main() {
	if err := app.Manage(pluginID, create, app.ManageOpts{}); err != nil {
		log.DefaultLogger.Error("Katvero bridge stopped")
	}
}
