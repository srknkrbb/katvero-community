package main

import (
	"bytes"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Test executable only. This isolated loopback preview has no Grafana sessions,
// secrets, connected devices or access to any external customer store.
func TestPhysicalPreview(t *testing.T) {
	if os.Getenv("KATVERO_PHYSICAL_PREVIEW") != "1" {
		t.Skip("manual lab preview")
	}
	dir, err := filepath.Abs("../../private-preview")
	if err != nil {
		t.Fatal(err)
	}
	page, err := os.ReadFile(filepath.Join(dir, "Katvero-Offline.html"))
	if err != nil {
		t.Fatal(err)
	}
	page = bytes.Replace(page, []byte("connect-src 'none'"), []byte("connect-src 'self'"), 1)
	page = bytes.Replace(page, []byte("<script>"), []byte(`<script>
 const base="/";
 async function api(path,data){
 const response=await fetch(path,{method:data?"POST":"GET",headers:{"X-Katvero-Lab":"physical","Content-Type":"application/json"},body:data?JSON.stringify(data):undefined});
 if(!response.ok)throw Error();
 return response.json()
 }
 function getBackendSrv(){return {get:api,post:api}}
 </script><script>`), 1)
	page = bytes.ReplaceAll(page, []byte("Ağ erişimi yok"), []byte("Yerel SQLite"))
	page = bytes.ReplaceAll(page, []byte("No network access"), []byte("Local SQLite"))
	p := physicalLab(t, filepath.Join(dir, "physical-sqlite"))
	const addr = "127.0.0.1:18934"
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Frame-Options", "DENY")
		if r.Host != addr || r.URL.RawQuery != "" {
			w.WriteHeader(403)
			return
		}
		if r.Method == "GET" && r.URL.Path == "/" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Write(page)
			return
		}
		if r.Header.Get("X-Katvero-Lab") != "physical" || (r.Method == "POST" && r.Header.Get("Origin") != "http://"+addr) || (r.URL.Path != "/msp/servers/1/physical" && r.URL.Path != "/msp/servers/2/physical") {
			w.WriteHeader(403)
			return
		}
		p.serve(w, labIdentity(r, "planner", "Editor"))
	})
	srv := http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 10 * time.Second}
	t.Fatal(srv.ListenAndServe())
}
