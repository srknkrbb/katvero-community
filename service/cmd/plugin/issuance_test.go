// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestCodeAndRenewal(t *testing.T) {
	pub, key, _ := ed25519.GenerateKey(rand.Reader)
	template := &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour), IsCA: true, BasicConstraintsValid: true, MaxPathLenZero: true, KeyUsage: x509.KeyUsageCertSign}
	der, _ := x509.CreateCertificate(rand.Reader, template, template, pub, key)
	ca, _ := x509.ParseCertificate(der)
	a := issuer{ca, key, time.Hour, t.TempDir() + "/clients.json"}
	code := strings.Repeat("a", 64)
	records := []enrollmentRecord{{Org: 3, Name: "test", Pin: strings.Repeat("b", 64), Targets: []string{"10.0.0.1:80"}, CodeHash: digest([]byte(code)), Until: time.Now().Unix() - 1}}
	save := func() {
		if e := saveRegistry(a.registry, records); e != nil {
			t.Fatal(e)
		}
	}
	save()
	_, client, _ := ed25519.GenerateKey(rand.Reader)
	submit := func(token string, leaf *x509.Certificate, priv ed25519.PrivateKey, expected int) *x509.Certificate {
		t.Helper()
		csr, _ := x509.CreateCertificateRequest(rand.Reader, &x509.CertificateRequest{}, priv)
		b, _ := json.Marshal(map[string]any{"Code": token, "CSR": csr})
		req := httptest.NewRequest("POST", "/v1/certificate", bytes.NewReader(b))
		req.TLS = &tls.ConnectionState{}
		if leaf != nil {
			req.TLS.VerifiedChains = [][]*x509.Certificate{{leaf, ca}}
		}
		w := httptest.NewRecorder()
		a.serve(w, req)
		if w.Code != expected {
			t.Fatalf("expected %d got %d", expected, w.Code)
		}
		if expected != 200 {
			return nil
		}
		block, _ := pem.Decode(w.Body.Bytes())
		cert, e := x509.ParseCertificate(block.Bytes)
		if e != nil || cert.CheckSignatureFrom(ca) != nil || cert.IsCA {
			t.Fatal("certificate")
		}
		return cert
	}
	submit(code, nil, client, 403)
	records[0].Until = time.Now().Unix() + 600
	save()
	first := submit(code, nil, client, 200)
	submit(code, nil, client, 403)
	submit("", first, client, 409)
	load := func() {
		b, e := os.ReadFile(a.registry)
		records = nil
		if e != nil || json.Unmarshal(b, &records) != nil || records[0].CodeHash != "" {
			t.Fatal("consumption")
		}
	}
	load()
	records[0].Expires = time.Now().Unix() + 20
	save()
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	submit("", first, other, 403)
	next := submit("", first, client, 200)
	if next.Equal(first) || !submit("", first, client, 200).Equal(next) {
		t.Fatal("rotation")
	}
	load()
	records[0].Revoked = true
	save()
	submit("", next, client, 403)
}
