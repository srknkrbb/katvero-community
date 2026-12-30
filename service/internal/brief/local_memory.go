package brief

import (
	"encoding/json"
	"slices"
	"sort"
)

// Lab retrieval stays inside one organization, site and host. Related cases
// must share an observed signal and support the same safe diagnostic action.
func (e Engine) localEvidence(org int64, c Case) ([]string, string, error) {
	rows, err := e.DB.Query(`SELECT d.action,i.signals FROM incidents i JOIN decisions d
 ON i.id=d.id AND i.org=d.org WHERE i.org=? AND i.scope=? AND i.id<>?
 AND i.verified=1 AND i.status='firing' ORDER BY d.stamp DESC,d.rowid DESC LIMIT 100`, org, scope(c), c.ID)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	var history []string
	scores := map[string]int{}
	for rows.Next() {
		var code, raw string
		if err := rows.Scan(&code, &raw); err != nil {
			return nil, "", err
		}
		var prior []string
		if json.Unmarshal([]byte(raw), &prior) != nil || !safe(prior, code) || !safe(c.Signals, code) {
			continue
		}
		weight := 0
		for _, s := range c.Signals {
			if slices.Contains(prior, s) {
				weight = 1
				break
			}
		}
		if weight == 0 {
			continue
		}
		if slices.Equal(prior, c.Signals) {
			weight = 3
		}
		scores[code] += weight
		history = append(history, code)
		if len(history) == 12 {
			break
		}
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	sort.SliceStable(history, func(i, j int) bool { return scores[history[i]] > scores[history[j]] })
	preferred := ""
	if len(history) > 0 {
		preferred = history[0]
		for k, v := range scores {
			if k != preferred && v == scores[preferred] {
				preferred = ""
				break
			}
		}
	}
	return history, preferred, nil
}
