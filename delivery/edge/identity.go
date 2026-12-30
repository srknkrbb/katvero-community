// SPDX-License-Identifier: AGPL-3.0-only
// Called by the collector for managed enrollment and renewal only.
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func must(ok bool) {
	if !ok {
		os.Exit(1)
	}
}
func read(path string) []byte { b, e := os.ReadFile(path); must(e == nil); return b }
func save(path string, b []byte) {
	f, e := os.CreateTemp("/buffer", ".cert-")
	must(e == nil)
	_, e = f.Write(b)
	must(e == nil && f.Sync() == nil && f.Close() == nil && os.Rename(f.Name(), path) == nil)
}
func main() {
	var cfg struct{ Issuer string }
	must(json.Unmarshal(read("/identity/config.json"), &cfg) == nil)
	u, e := url.Parse(cfg.Issuer)
	must(e == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.Path == "" && u.RawQuery == "" && u.Fragment == "")
	roots := x509.NewCertPool()
	must(roots.AppendCertsFromPEM(read("/identity/ca.pem")))
	conf := &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS13}
	const key = "/buffer/client.key"
	const cert = "/buffer/client.pem"
	var code string
	if _, e = os.Stat(cert); e == nil {
		pair, e := tls.LoadX509KeyPair(cert, key)
		must(e == nil)
		x, e := x509.ParseCertificate(pair.Certificate[0])
		must(e == nil)
		if time.Until(x.NotAfter) > x.NotAfter.Sub(x.NotBefore)/3-2*time.Second {
			return
		}
		conf.Certificates = []tls.Certificate{pair}
	} else {
		must(os.IsNotExist(e))
		code = strings.TrimSpace(string(read("/identity/enrollment.code")))
		must(len(code) == 64)
		if _, e = os.Stat(key); os.IsNotExist(e) {
			_, priv, e := ed25519.GenerateKey(rand.Reader)
			must(e == nil)
			der, e := x509.MarshalPKCS8PrivateKey(priv)
			must(e == nil)
			save(key, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
		}
	}
	block, _ := pem.Decode(read(key))
	must(block != nil)
	priv, e := x509.ParsePKCS8PrivateKey(block.Bytes)
	must(e == nil)
	csr, e := x509.CreateCertificateRequest(rand.Reader, &x509.CertificateRequest{}, priv)
	must(e == nil)
	body, e := json.Marshal(struct {
		Code string
		CSR  []byte
	}{code, csr})
	must(e == nil)
	client := http.Client{Timeout: 6 * time.Second, Transport: &http.Transport{TLSClientConfig: conf}, CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("redirect disabled") }}
	resp, e := client.Post(cfg.Issuer+"/v1/certificate", "application/json", bytes.NewReader(body))
	must(e == nil && resp.StatusCode == 200)
	defer resp.Body.Close()
	b, e := io.ReadAll(io.LimitReader(resp.Body, 8192))
	must(e == nil)
	pair, e := tls.X509KeyPair(b, read(key))
	must(e == nil)
	x, e := x509.ParseCertificate(pair.Certificate[0])
	must(e == nil)
	_, e = x.Verify(x509.VerifyOptions{Roots: roots, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth}})
	must(e == nil)
	save(cert, b)
}
