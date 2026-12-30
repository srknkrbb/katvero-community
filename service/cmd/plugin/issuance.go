// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"net"
	"net/http"
	"os"
	"time"
)

type issuer struct {
	ca       *x509.Certificate
	key      ed25519.PrivateKey
	lifetime time.Duration
	registry string
}

var enrollmentEnabled bool

func digest(data []byte) string { v := sha256.Sum256(data); return hex.EncodeToString(v[:]) }
func startIssuer() error {
	if os.Getenv("KATVERO_ISSUER") != "1" {
		return nil
	}
	pair, e := tls.LoadX509KeyPair("/issuer/issuer.pem", "/issuer/issuer.key")
	if e != nil {
		return e
	}
	cert, e := x509.ParseCertificate(pair.Certificate[0])
	key, ok := pair.PrivateKey.(ed25519.PrivateKey)
	if e != nil || !ok || !cert.IsCA || !cert.MaxPathLenZero || cert.KeyUsage&x509.KeyUsageCertSign == 0 {
		return errors.New("invalid issuing CA")
	}
	pool := x509.NewCertPool()
	pool.AddCert(cert)
	lifetime := 30 * 24 * time.Hour
	if os.Getenv("KATVERO_DISPOSABLE_TEST") == "1" {
		lifetime = 120 * time.Second
	}
	a := issuer{cert, key, lifetime, "/registry/clients.json"}
	server := http.Server{Addr: ":9444", Handler: http.HandlerFunc(a.serve), ReadTimeout: 8 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 8192, TLSConfig: &tls.Config{MinVersion: tls.VersionTLS13, ClientAuth: tls.VerifyClientCertIfGiven, ClientCAs: pool}}
	serverPair, e := tls.LoadX509KeyPair("/issuer/server.pem", "/issuer/server.key")
	if e != nil {
		return e
	}
	server.TLSConfig.Certificates = []tls.Certificate{serverPair}
	listener, e := net.Listen("tcp", server.Addr)
	if e != nil {
		return e
	}
	enrollmentEnabled = true
	go func() {
		if server.ServeTLS(listener, "", "") != nil {
			println("Enrollment listener unavailable")
		}
	}()
	return nil
}
func (a issuer) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var req struct {
		Code string
		CSR  []byte
	}
	if r.Method != "POST" || r.URL.RequestURI() != "/v1/certificate" || r.TLS == nil || !decodeInput(w, r, &req, 4096) {
		w.WriteHeader(400)
		return
	}
	csr, e := x509.ParseCertificateRequest(req.CSR)
	if e != nil || csr.PublicKeyAlgorithm != x509.Ed25519 || csr.CheckSignature() != nil {
		w.WriteHeader(400)
		return
	}
	now := time.Now()
	var pin, hash string
	if len(r.TLS.VerifiedChains) > 0 {
		leaf := r.TLS.VerifiedChains[0][0]
		if req.Code != "" || !csr.PublicKey.(ed25519.PublicKey).Equal(leaf.PublicKey) {
			w.WriteHeader(403)
			return
		}
		pin = digest(leaf.Raw)
	} else if len(req.Code) == 64 {
		hash = digest([]byte(req.Code))
	} else {
		w.WriteHeader(403)
		return
	}
	registryLock.Lock()
	defer registryLock.Unlock()
	var items []enrollmentRecord
	data, e := os.ReadFile(a.registry)
	if e != nil || json.Unmarshal(data, &items) != nil {
		w.WriteHeader(403)
		return
	}
	for i := range items {
		c := &items[i]
		if c.Revoked || !c.valid() {
			continue
		}
		if pin != "" {
			if !c.Managed || c.Pin != pin && !(c.Previous == pin && c.Grace > now.Unix()) {
				continue
			}
			if c.Previous == pin {
				w.Write(c.Certificate)
				return
			}
			if c.Expires-now.Unix() > int64(a.lifetime.Seconds()/3) {
				w.WriteHeader(409)
				return
			}
		} else if c.CodeHash != hash || c.Until <= now.Unix() {
			continue
		}
		expires := now.Add(a.lifetime)
		if expires.After(a.ca.NotAfter) || now.Before(a.ca.NotBefore) {
			w.WriteHeader(503)
			return
		}
		serial, e := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
		if e != nil {
			w.WriteHeader(500)
			return
		}
		tpl := &x509.Certificate{SerialNumber: serial, Subject: pkix.Name{CommonName: c.Name}, NotBefore: now.Add(-5 * time.Second), NotAfter: expires, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth}, BasicConstraintsValid: true}
		der, e := x509.CreateCertificate(rand.Reader, tpl, a.ca, csr.PublicKey, a.key)
		if e != nil {
			w.WriteHeader(500)
			return
		}
		c.Previous = pin
		c.Grace = now.Add(5 * time.Minute).Unix()
		c.Pin = digest(der)
		c.CodeHash = ""
		c.Until = 0
		c.Expires = expires.Unix()
		c.Managed = true
		c.Certificate = pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
		if saveRegistry(a.registry, items) != nil {
			w.WriteHeader(500)
			return
		}
		w.Write(c.Certificate)
		return
	}
	w.WriteHeader(403)
}
