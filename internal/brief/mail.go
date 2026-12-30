package brief

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/mail"
	"net/smtp"
	"strings"
	"time"
)

// A fixed, operator-managed relay is independent of the model providers.
// No relay destination or recipient is ever taken from an event.
type Relay struct {
	roots                             *x509.CertPool
	Address, From, To, User, Password string
}

func (r Relay) Deliver(ctx context.Context, c Case) error {
	host, _, err := net.SplitHostPort(r.Address)
	if err != nil {
		return err
	}
	for _, addr := range []string{r.From, r.To} {
		a, err := mail.ParseAddress(addr)
		if err != nil || a.Address != addr || strings.ContainsAny(addr, "\r\n") {
			return errors.New("bad envelope")
		}
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", r.Address)
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, ok := ctx.Deadline()
	if !ok {
		deadline = time.Now().Add(8 * time.Second)
	}
	conn.SetDeadline(deadline)
	cl, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer cl.Close()
	if err = cl.StartTLS(&tls.Config{RootCAs: r.roots, ServerName: host, MinVersion: tls.VersionTLS12}); err != nil {
		return err
	}
	if r.User != "" {
		if err = cl.Auth(smtp.PlainAuth("", r.User, r.Password, host)); err != nil {
			return err
		}
	}
	if err = cl.Mail(r.From); err != nil {
		return err
	}
	if err = cl.Rcpt(r.To); err != nil {
		return err
	}
	data, err := cl.Data()
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(data, "From: %s\r\nTo: %s\r\nDate: %s\r\nMessage-ID: <%s@%s>\r\nSubject: [%s] %s / %s - %d signals\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n%s\r\n%s\r\n",
		r.From, r.To, time.Now().Format(time.RFC1123Z), c.ID, host, strings.ToUpper(c.Status), c.Site, c.Host, len(c.Signals), strings.Join(c.Signals, ", "), advice[c.Action], c.Route)
	if err != nil {
		return err
	}
	return data.Close()
}
