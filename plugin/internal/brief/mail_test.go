package brief

import (
	"bufio"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"strings"
	"testing"
	"time"
)

// One ephemeral loopback receiver with a test-only trust root. No SMTP traffic leaves the container.
func TestNoProviderDeliversToTLSReceiver(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour), IPAddresses: []net.IP{net.ParseIP("127.0.0.1")}, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}, KeyUsage: x509.KeyUsageDigitalSignature}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, pub, priv)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AppendCertsFromPEM(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	inbox := make(chan string, 1)
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		c.SetDeadline(time.Now().Add(4 * time.Second))
		fmt.Fprint(c, "220 relay.test ESMTP\r\n")
		reader := bufio.NewReader(c)
		secured := false
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			switch {
			case strings.HasPrefix(line, "EHLO") && !secured:
				fmt.Fprint(c, "250-relay.test\r\n250 STARTTLS\r\n")
			case strings.HasPrefix(line, "STARTTLS"):
				fmt.Fprint(c, "220 ready\r\n")
				c = tls.Server(c, &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: priv}}})
				reader = bufio.NewReader(c)
				secured = true
			case strings.HasPrefix(line, "DATA") && secured:
				fmt.Fprint(c, "354 send\r\n")
				var msg strings.Builder
				for {
					line, err = reader.ReadString('\n')
					if err != nil {
						return
					}
					if line == ".\r\n" {
						break
					}
					msg.WriteString(line)
				}
				inbox <- msg.String()
				fmt.Fprint(c, "250 accepted\r\n")
				return
			default:
				fmt.Fprint(c, "250 OK\r\n")
			}
		}
	}()
	e := engine(t)
	relay := Relay{roots: pool, Address: l.Addr().String(), From: "ops@example.test", To: "team@example.test"}
	e.Send = relay.Deliver
	e.Providers = []string{"local", "openai", "azure", "anthropic", "gemini"}
	calls := 0
	e.Decide = func(context.Context, string, []string, []string) (string, error) {
		calls++
		return "", errors.New("offline")
	}
	c, err := e.Process(context.Background(), 1, event(2))
	if err != nil || calls != 5 || c.State != "accepted" {
		t.Fatal("fallback delivery failed", err)
	}
	msg := <-inbox
	for _, part := range []string{"[FIRING]", "private.example.test", "application, path", "standard"} {
		if !strings.Contains(msg, part) {
			t.Fatal("incomplete message")
		}
	}
	if strings.Contains(msg, "forbidden") {
		t.Fatal("unknown label leaked")
	}
}
