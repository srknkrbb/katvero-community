package brief

import "testing"

func TestTrustGates(t *testing.T) {
	const action = "check_channel"
	batch := func(n int) Performance {
		p := Performance{}
		duration := int64(1)
		for i := 1; i <= n; i++ {
			p.Rows = append(p.Rows, Observation{signature: "a", First: action, Vote: action, start: int64(10 * i), finish: int64(10*i + 5), Seconds: &duration})
		}
		p.Rows = append(p.Rows, Observation{signature: "a", First: action, start: 200})
		return p
	}
	test := func(p Performance, gate string, prior, hits, reviews, score int) {
		t.Helper()
		p.Assess()
		v := p.Rows[len(p.Rows)-1].Trust
		if v.Gate != gate || v.Prior != prior || v.Hits != hits || v.Reviews != reviews || v.Score != score || (v.Task == "windows_logs") != (gate == "candidate") {
			t.Fatalf("%+v expected %s", v, gate)
		}
	}
	test(batch(4), "evidence", 4, 4, 4, 66)
	test(batch(5), "candidate", 5, 5, 5, 71)
	p := batch(5)
	p.Truncated = true
	test(p, "partial", 5, 5, 5, 71)
	p = batch(8)
	p.Rows[7].Vote = "none"
	test(p, "miss", 8, 7, 8, 70)
	p.Rows[7].Vote = action
	p.Rows[0].Vote = "check_bookmark"
	test(p, "candidate", 8, 7, 8, 70)
	p.Rows[1].Vote = ""
	p.Rows[2].Retro = true
	p.Rows[3].signature = "b"
	p.Rows[4].First = "check_agent"
	test(p, "evidence", 7, 3, 4, 50)
	p = batch(5)
	p.Rows[0].finish = 21
	test(p, "evidence", 4, 4, 4, 66)
	p.Rows[1].Vote = "none"
	test(p, "evidence", 4, 3, 4, 50)
	p = batch(5)
	for i := range p.Rows {
		p.Rows[i].First = "check_path"
		if i < 5 {
			p.Rows[i].Vote = "check_path"
		}
	}
	test(p, "unmapped", 5, 5, 5, 71)
}

func TestChecksCollapseBeforeRecovery(t *testing.T) {
	p := Performance{}
	for i := 1; i <= 6; i++ {
		duration := int64(10 - i)
		p.Rows = append(p.Rows, Observation{At: int64(i), Seconds: &duration, Stage: "logs", Reason: "timeout", First: "target", Vote: "target"})
	}
	p.Rows = append(p.Rows, Observation{At: 11, Stage: "logs", Reason: "timeout", First: "target"}, Observation{At: 12, Stage: "logs", Reason: "http", First: "target"})
	p.Assess()
	if v := p.Rows[6].Trust; v.Prior != 1 || v.Hits != 1 || v.Score != 33 || v.Task != "" || p.Rows[7].Trust.Prior != 0 {
		t.Fatal(v)
	}
}
