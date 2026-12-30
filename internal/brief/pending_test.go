package brief

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
)

func TestPendingHintNeverSendsOrCreatesIncident(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "lab.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ev := event(7)
	e := Engine{DB: db, LabRetrieval: true}
	ctx := context.Background()
	for _, tt := range []struct {
		code string
		err  error
		want string
	}{
		{"check_path", nil, "check_path"},
		{"check_listener", nil, "check_listener"},
		{"check_profile", nil, ""},
		{"check_path", errors.New("offline"), ""},
		{"unexpected", nil, ""},
	} {
		e.Decide = func(_ context.Context, provider string, signals, history []string) (string, error) {
			if provider != "local" || len(signals) != 2 {
				t.Fatal("provider/scope")
			}
			return tt.code, tt.err
		}
		if hint := e.PendingHint(ctx, 1, ev); hint != tt.want {
			t.Fatal("wrong hint")
		}
	}
	e.Decide = func(context.Context, string, []string, []string) (string, error) {
		t.Fatal("unexpected inference")
		return "", nil
	}
	e.Send = func(context.Context, Case) error { t.Fatal("competing sender"); return nil }
	if e.PendingHint(ctx, 1, ev) != "" {
		t.Fatal("mail configured")
	}
	e.Send = nil
	ev.Alerts[0].Labels["incident_signal"] = "firewall_disabled"
	if e.PendingHint(ctx, 1, ev) != "" {
		t.Fatal("security scope")
	}
	if rows, err := e.List(1); err != nil || len(rows) != 0 {
		t.Fatal("pending stored")
	}
}
