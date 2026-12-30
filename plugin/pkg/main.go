// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/app"
	"github.com/grafana/grafana-plugin-sdk-go/backend/instancemgmt"
	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
	"github.com/grafana/grafana-plugin-sdk-go/backend/resource/httpadapter"
)

var resource = regexp.MustCompile(`^/?(api/office/(state|setup|connections|production|analyze|evidence|planning|collectors|discovery|operations|remote|panels)|organization|reviews|msp(/servers/[a-zA-Z0-9_-]+/physical)?)$`)

const pluginID = "katvero-signalbrief-app"

const endpoint = "http://katvero-api:8091/v1/resource"

// Check the final wire destination independently of request construction.
type apiTransport struct{ *http.Transport }

func (t apiTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL == nil || r.URL.String() != endpoint || r.Host != r.URL.Host ||
		r.RequestURI != "" || (r.Method != http.MethodGet && r.Method != http.MethodPost) {
		return nil, errors.New("invalid Katvero API destination")
	}
	return t.Transport.RoundTrip(r)
}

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
		Transport: apiTransport{&http.Transport{MaxIdleConnsPerHost: 5, IdleConnTimeout: 30 * time.Second}},
		Timeout:   32 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	b.CallResourceHandler = httpadapter.New(http.HandlerFunc(b.forward))
	return b, nil
}

func (b *bridge) forward(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	pc := backend.PluginConfigFromContext(r.Context())
	if pc.OrgID < 1 || pc.User == nil || pc.User.Login == "" || (pc.User.Role != "Admin" && pc.User.Role != "Editor" && pc.User.Role != "Viewer") {
		w.WriteHeader(403)
		return
	}
	if r.Method != "GET" && r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	route := strings.TrimPrefix(r.URL.Path, "/")
	if pc.OrgID > 1 {
		if pc.User.Role != "Viewer" || !(r.Method == "GET" && (route == "reviews" || route == "api/office/planning") || r.Method == "POST" && (route == "api/office/remote" || route == "api/office/evidence" || route == "api/office/analyze")) {
			w.WriteHeader(403)
			return
		}
	} else if r.Method == "POST" && pc.User.Role != "Admin" {
		w.WriteHeader(403)
		return
	}
	if !resource.MatchString(r.URL.Path) || r.URL.RawQuery != "" || strings.Contains(r.URL.Path, "..") || strings.Contains(r.URL.Path, "//") {
		w.WriteHeader(400)
		return
	}
	method := http.MethodGet
	if r.Method == http.MethodPost {
		method = http.MethodPost
	}
	req, err := http.NewRequestWithContext(r.Context(), method, endpoint, nil)
	if err != nil {
		w.WriteHeader(500)
		return
	}
	if method == http.MethodPost {
		req.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		req.ContentLength = -1
	}
	req.Header.Set("X-Katvero-Path", "/"+strings.TrimPrefix(r.URL.Path, "/"))
	req.Header.Set("Authorization", "Bearer "+b.key)
	req.Header.Set("X-Katvero-Login", pc.User.Login)
	req.Header.Set("X-Katvero-Role", pc.User.Role)
	req.Header.Set("X-Katvero-Org", strconv.FormatInt(pc.OrgID, 10))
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
