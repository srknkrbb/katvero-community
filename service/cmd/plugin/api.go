// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

func orgKey(master string, org int64) string {
	if org == 1 {
		return master
	}
	h := hmac.New(sha256.New, []byte(master))
	h.Write([]byte("katvero/view/" + strconv.FormatInt(org, 10)))
	return hex.EncodeToString(h.Sum(nil))
}
func apiHandler(p *Plugin, key string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/advice" {
			handleAdvice(w, r, key)
			return
		}
		login, role := r.Header.Get("X-Katvero-Login"), r.Header.Get("X-Katvero-Role")
		org, err := strconv.ParseInt(r.Header.Get("X-Katvero-Org"), 10, 64)
		if err != nil || org < 1 || len(key) != 64 || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+orgKey(key, org))) != 1 || login == "" || len(login) > 256 ||
			(role != "Viewer" && role != "Editor" && role != "Admin") || org == 1 && (r.Method != "GET" && (r.Method != "POST" || role != "Admin")) {
			w.WriteHeader(403)
			return
		}
		route := r.Header.Get("X-Katvero-Path")
		if r.URL.Path != "/v1/resource" || !strings.HasPrefix(route, "/") || strings.Contains(route, "..") || strings.Contains(route, "//") {
			w.WriteHeader(400)
			return
		}
		if org > 1 {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Content-Type", "application/json")
			r.Header.Del("Authorization")
			if role != "Viewer" || r.URL.RawQuery != "" {
				w.WriteHeader(403)
				return
			}
			tenantRoute(w, r, org, route, productionDir)
			return
		}
		r.URL.Path = route
		r.URL.RawPath = ""
		ctx := backend.WithPluginContext(r.Context(), backend.PluginContext{PluginID: id, OrgID: 1, User: &backend.User{Login: login, Role: role}})
		r.Header.Del("Authorization")
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		p.serve(w, r.WithContext(ctx))
	})
}
func main() {
	inventoryDir = "/run/katvero-inventory"
	var k []byte
	var err error
	for i := 0; i < 60; i++ {
		k, err = os.ReadFile("/run/katvero-auth/service-key")
		if err == nil && len(k) == 64 {
			break
		}
		time.Sleep(time.Second)
	}
	if err != nil || len(strings.TrimSpace(string(k))) != 64 {
		println("API credential unavailable")
		os.Exit(1)
	}
	ctx := backend.WithPluginContext(context.Background(), backend.PluginContext{PluginID: id, OrgID: 1})
	instance, err := create(ctx, backend.AppInstanceSettings{})
	if err != nil {
		println("Cannot open organization store", err.Error())
		os.Exit(1)
	}
	p := instance.(*Plugin)
	defer p.Dispose()
	if startIssuer() != nil {
		panic("Invalid issuer configuration")
	}
	go scheduledDiscovery(productionDir)
	go processInbox()
	server := http.Server{Addr: ":8091", Handler: apiHandler(p, strings.TrimSpace(string(k))), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 35 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32768}
	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		println("API unavailable")
		os.Exit(1)
	}
}
