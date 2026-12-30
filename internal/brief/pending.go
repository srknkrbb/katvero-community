package brief

import (
	"context"
	"time"
)

// PendingHint is advisory only. Only bounded delivery checks leave this path.
func (e Engine) PendingHint(ctx context.Context, org int64, ev Event) string {
	c, err := Parse(ev)
	if err != nil || org <= 0 || c.Status != "firing" || !e.LabRetrieval || e.Decide == nil || e.Send != nil {
		return ""
	}
	for _, s := range c.Signals {
		switch s {
		case "application", "system", "security", "delivery", "agent", "path":
		default:
			return ""
		}
	}
	evidence, preferred, err := e.localEvidence(org, c)
	if err != nil {
		return ""
	}
	call, cancel := context.WithTimeout(ctx, 7*time.Second)
	defer cancel()
	code, err := e.Decide(call, "local", c.Signals, evidence)
	if err != nil || call.Err() != nil || !safe(c.Signals, code) {
		return ""
	}
	if preferred != "" && safe(c.Signals, preferred) {
		return preferred
	}
	return code
}
