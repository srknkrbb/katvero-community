package main

import (
	"encoding/json"
	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"net/http/httptest"
	"signalbrief/internal/brief"
	"strings"
	"testing"
)

func TestRollout(t *testing.T) { exerciseRollout(t, &Plugin{labDir: mockLab(t, nil)}, nil) }
func exerciseRollout(t *testing.T, p *Plugin, outage func()) {
	db, err := brief.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p.engine = brief.Engine{DB: db}
	request := func(org int64, role, actor, path, body string, code int) rolloutView {
		method := "POST"
		if body == "" {
			method = "GET"
		}
		r := httptest.NewRequest(method, "/"+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r = r.WithContext(backend.WithPluginContext(r.Context(), backend.PluginContext{OrgID: org, User: &backend.User{Login: actor, Role: role}}))
		w := httptest.NewRecorder()
		p.orgID = org // Simulate SDK instance selection while testing row-level isolation.
		p.serve(w, r)
		if w.Code != code {
			t.Fatalf("%s %s %d want %d", path, actor, w.Code, code)
		}
		var v rolloutView
		if code == 200 && path == "settings/rollout" {
			if e := json.Unmarshal(w.Body.Bytes(), &v); e != nil {
				t.Fatal(e)
			}
		}
		return v
	}
	draft := labDraft()
	save := func(base, ttl int) {
		draft.TTL = ttl
		b, _ := json.Marshal(map[string]any{"base": base, "draft": draft})
		request(1, "Admin", "author", "settings", string(b), 200)
	}
	step := func(actor, action string, target, seq, code int) rolloutView {
		b, _ := json.Marshal(map[string]any{"target": target, "seq": seq, "action": action})
		return request(1, "Admin", actor, "settings/rollout", string(b), code)
	}
	save(0, 90)
	request(2, "Admin", "admin", "settings/rollout", "", 409)
	request(1, "Editor", "x", "settings/rollout", "", 403)
	v := step("owner", "submit", 1, 0, 200)
	if v.Required != 2 || v.Active != 0 || v.CanVote {
		t.Fatal("first rollout")
	}
	step("OWNER", "approve", 1, 1, 403)
	step("author", "approve", 1, 1, 403)
	v = step("one", "approve", 1, 1, 200)
	if v.State != "pending" || v.Current != nil {
		t.Fatal("early application")
	}
	step("one", "approve", 1, 2, 403)
	step("two", "approve", 1, 1, 409)
	v = step("two", "approve", 1, 2, 200)
	if v.Active != 1 || v.Current.TTL != 90 || v.State != "applied" {
		t.Fatal("activation")
	}
	if !healthy(v.Checks) || len(v.Checks) != 4 {
		t.Fatal("missing healthy checks")
	}
	if outage != nil {
		for i, uid := range []string{"missing", "slow", "loki"} {
			if i == 2 {
				outage()
				draft.Low = false
			}
			draft.Logs = uid
			save(i+1, 60)
			seq := 3 + i*3
			step("author", "submit", i+2, seq, 200)
			step("one", "approve", i+2, seq+1, 200)
			v = step("two", "approve", i+2, seq+2, 200)
			if v.State != "rolledBack" || v.Active != 1 || v.Current.TTL != 90 || healthy(v.Checks) || len(v.Recovery) != 4 || healthy(v.Recovery) != (i < 2) {
				t.Fatalf("case %d failed %v %v", i, v.Checks, v.Recovery)
			}
			if i == 1 && v.Checks[2].Status != "timeout" {
				t.Fatal("missing timeout")
			}
			got := request(1, "Admin", "other", "settings/rollout", "", 200)
			if got.Current.Logs != "loki" || got.Active != 1 || len(got.History[0].Checks) != 4 || len(got.History[0].Recovery) != 4 {
				t.Fatal("missing durable rollback")
			}
			t.Logf("v%d rejected, active v%d, previous services healthy=%t", i+2, v.Active, healthy(v.Recovery))
		}
		return
	}
	save(1, 60)
	step("author", "submit", 2, 3, 200)
	if _, e := db.Exec("CREATE TRIGGER broken AFTER INSERT ON katvero_lab BEGIN UPDATE katvero_lab SET body='{}'; END"); e != nil {
		t.Fatal(e)
	}
	v = step("one", "approve", 2, 4, 200)
	if v.State != "rolledBack" || v.Active != 1 {
		t.Fatal("failed verification")
	}
	v = request(1, "Admin", "one", "settings/rollout", "", 200)
	if v.Current.TTL != 90 || v.Active != 1 || len(v.History) != 5 {
		t.Fatal("rollback not persisted")
	}
	if _, e := db.Exec("DROP TRIGGER broken"); e != nil {
		t.Fatal(e)
	}
	step("author", "submit", 2, 5, 200)
	v = step("one", "approve", 2, 6, 200)
	if v.Active != 2 || v.Current.TTL != 60 {
		t.Fatal("retry")
	}
	save(2, 50)
	step("owner", "submit", 3, 7, 200)
	save(3, 40)
	step("one", "approve", 3, 8, 409)
	step("one", "approve", 4, 8, 403)
	step("owner", "submit", 4, 8, 200)
	step("one", "reject", 4, 9, 200)
	step("two", "approve", 4, 10, 403)
	v = request(1, "Admin", "other", "settings/rollout", "", 200)
	if v.Active != 2 || v.State != "rejected" || v.Current.TTL != 60 {
		t.Fatal("rejected changes")
	}

	save(4, 35)
	v = step("owner", "submit", 5, 10, 200)
	v.Expires = 1
	stale, _ := json.Marshal(v.rollout)
	if _, err = db.Exec("UPDATE katvero_rollouts SET body=? WHERE org=1 AND seq=11", string(stale)); err != nil {
		t.Fatal(err)
	}
	step("one", "approve", 5, 11, 403)
	v = request(1, "Admin", "other", "settings/rollout", "", 200)
	if v.State != "expired" || v.Active != 2 {
		t.Fatal("expired approval")
	}
	step("owner", "submit", 5, 11, 200)
	if _, err = db.Exec("CREATE TRIGGER reject_write BEFORE INSERT ON katvero_lab BEGIN SELECT RAISE(ABORT,'test'); END"); err != nil {
		t.Fatal(err)
	}
	v = step("one", "approve", 5, 12, 200)
	if v.State != "rolledBack" || v.Active != 2 || v.Current.TTL != 60 {
		t.Fatal("write failure")
	}
}

func labDraft() settingsDraft {
	return settingsDraft{"katvero-draft-1", []string{"local"}, map[string]string{"local": "local", "openai": "", "azure": "", "gemini": "", "anthropic": ""}, false, true, "", "victoria_metrics", "loki", true, 90, 120, true, true, "simulation", "grafana-email", false, 2}
}
