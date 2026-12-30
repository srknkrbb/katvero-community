// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"crypto/subtle"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"net/http"
	"os"
	"strings"
	"time"
)

// The single-organization deployment accepts identity only from the provisioned bridge.
func apiHandler(p *Plugin, key string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		login, role := r.Header.Get("X-Katvero-Login"), r.Header.Get("X-Katvero-Role")
		if len(key) != 64 || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+key)) != 1 || login == "" || len(login) > 256 ||
			(role != "Viewer" && role != "Editor" && role != "Admin") || (r.Method != "GET" && (r.Method != "POST" || role != "Admin")) {
			w.WriteHeader(403)
			return
		}
		route := r.Header.Get("X-Katvero-Path")
		if r.URL.Path != "/v1/resource" || !strings.HasPrefix(route, "/") || strings.Contains(route, "..") || strings.Contains(route, "//") {
			w.WriteHeader(400)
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
	server := http.Server{Addr: ":8091", Handler: apiHandler(p, strings.TrimSpace(string(k))), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 35 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32768}
	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		println("API unavailable")
		os.Exit(1)
	}
}
