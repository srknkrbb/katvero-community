package brief

import (
	"errors"
	"net"
	"strings"
)

type Asset struct{ Site, Name string }

var errScope = errors.New("unverified inventory scope")

// Only a short name and its unique qualified counterpart are aliases.
// Never collapse two qualified domains, addresses or ambiguous inventory rows.
func resolve(assets []Asset, site, raw string) (string, error) {
	name := strings.TrimSuffix(strings.ToLower(raw), ".")
	if !word.MatchString(name) {
		return "", errScope
	}
	var hits []string
	for _, a := range assets {
		if !strings.EqualFold(a.Site, site) {
			continue
		}
		n := strings.TrimSuffix(strings.ToLower(a.Name), ".")
		if !word.MatchString(n) {
			continue
		}
		short, _, qualified := strings.Cut(name, ".")
		other, _, long := strings.Cut(n, ".")
		if n == name || (short != "" && short == other && qualified != long && net.ParseIP(n) == nil && net.ParseIP(name) == nil && !strings.ContainsAny(name+n, ":")) {
			hits = append(hits, n)
		}
	}
	if len(hits) != 1 {
		return "", errScope
	}
	return hits[0], nil
}

// One caller-authorized tenant and one notification snapshot per batch.
func Normalize(ev Event, assets []Asset) ([]Event, error) {
	if len(ev.Alerts) == 0 || len(ev.Alerts) > 100 || ev.TruncatedAlerts != 0 {
		return nil, errScope
	}
	groups := map[string]int{}
	seen := map[string]bool{}
	var out []Event
	for _, a := range ev.Alerts {
		l := a.Labels
		site := strings.ToLower(l["site"])
		if (site != "primary" && site != "drc") || seen[a.Fingerprint] || (l["exported_site"] != "" && !strings.EqualFold(l["exported_site"], site)) {
			return nil, errScope
		}
		seen[a.Fingerprint] = true
		name := l["host"]
		if name == "" {
			name = l["device"]
		}
		host, err := resolve(assets, site, name)
		if err != nil {
			return nil, err
		}
		if l["device"] != "" {
			device, e := resolve(assets, site, l["device"])
			if e != nil || device != host {
				return nil, errScope
			}
		}
		uid := l["__alert_rule_uid__"]
		signal := l["incident_signal"]
		family := "rule:" + uid
		switch uid {
		case "windows_public_firewall_disabled":
			signal = "firewall_disabled"
		case "powerstore_hardware_unhealthy":
			signal = "storage_health"
		default:
			if uid == "win_onboarding_loki" || strings.HasPrefix(uid, "win_delivery_") || strings.HasPrefix(uid, "win_ch_") {
				family = "delivery"
				signal = ""
			} else if uid != "" {
				signal = "other"
			} else {
				switch signal {
				case "agent", "delivery", "path", "security", "application", "system":
					family = "delivery"
				default:
					family = "manual:" + signal
				}
			}
		}
		severity := strings.ToLower(l["severity"])
		a.Labels = map[string]string{"site": site, "host": host, "severity": severity, "incident_signal": signal, "__alert_rule_uid__": uid, "channel": strings.ToLower(l["channel"])}
		key := encode([]string{site, host, family, severity, a.Status})
		i, ok := groups[key]
		if !ok {
			i = len(out)
			groups[key] = i
			out = append(out, Event{Status: a.Status})
		}
		out[i].Alerts = append(out[i].Alerts, a)
	}
	for _, g := range out {
		if _, err := Parse(g); err != nil {
			return nil, err
		}
	}
	return out, nil
}
