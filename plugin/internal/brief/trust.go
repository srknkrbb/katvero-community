package brief

import "sort"

// Trust is a current review of the evidence, never an execution grant.
type Trust struct {
	Prior   int    `json:"prior"`
	Reviews int    `json:"reviews"`
	Hits    int    `json:"hits"`
	Score   int    `json:"score"`
	Gate    string `json:"gate"`
	Task    string `json:"task,omitempty"`
}

// Assess uses separate timelines for each exact incident signature. Collapse
// repeated failures before recovery and never reward the current episode.
func (p *Performance) Assess() {
	groups := map[string][]*Observation{}
	for i := range p.Rows {
		r := &p.Rows[i]
		r.Trust = nil
		key := r.signature
		if key == "" {
			if r.Stage == "" || r.Reason == "" {
				continue
			}
			key = r.Stage + "/" + r.Reason
			r.start = r.At
			if r.Seconds != nil {
				r.finish = r.At + *r.Seconds
			}
		}
		groups[key] = append(groups[key], r)
	}
	for _, rows := range groups {
		sort.SliceStable(rows, func(i, j int) bool { return rows[i].start < rows[j].start })
		var prior [][]*Observation
		var finish int64
		var disputed bool
		for _, r := range rows {
			if len(prior) == 0 || (finish != 0 && finish < r.start) {
				prior = append(prior, []*Observation{r})
				finish = r.finish
				disputed = false
			} else {
				episode := prior[len(prior)-1]
				episode = append(episode, r)
				prior[len(prior)-1] = episode
				// If overlapping alerts close separately wait for all of them.
				if finish != 0 && (r.finish == 0 || r.finish > finish) {
					finish = r.finish
				}
			}
			disputed = disputed || (r.Vote != "" && r.Vote != r.First)
			t := &Trust{Prior: len(prior) - 1}
			r.Trust = t
			if r.Retro || r.First == "" {
				t.Gate = "excluded"
				continue
			}
			lastMiss := false
			for _, episode := range prior[:len(prior)-1] {
				reviewed, hit := false, true
				for _, v := range episode {
					if v.Retro || v.First != r.First || v.Vote == "" {
						continue
					}
					reviewed = true
					hit = hit && v.Vote == v.First
				}
				if reviewed {
					t.Reviews++
					lastMiss = !hit
					if hit {
						t.Hits++
					}
				}
			}
			t.Score = 100 * t.Hits / (t.Reviews + 2)
			switch {
			case r != rows[len(rows)-1]:
				t.Gate = "past"
			case p.Truncated:
				t.Gate = "partial"
			case r.Seconds != nil:
				t.Gate = "closed"
			case disputed || lastMiss:
				t.Gate = "miss"
			case t.Hits < 5 || t.Score < 70:
				t.Gate = "evidence"
			case r.signature != "" && (r.First == "check_channel" || r.First == "check_bookmark" || r.First == "check_agent"):
				t.Gate = "candidate"
				t.Task = "windows_logs"
			default:
				t.Gate = "unmapped"
			}
		}
	}
}
