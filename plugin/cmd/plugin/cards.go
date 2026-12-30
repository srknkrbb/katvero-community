package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"time"
)

type cardSample struct {
	At    int64
	Value float64
}
type cardLog struct {
	At                   int64
	Channel, Level, Code string
}
type cardAdvice struct {
	Case, Action      string
	Analyzed, Checked int64
	Members           int
}

func (ai *cardAdvice) valid(at int64) bool {
	if ai == nil || len(ai.Case) != 20 || ai.Analyzed <= 0 || ai.Checked < ai.Analyzed || ai.Checked > at || at-ai.Checked > 660 || ai.Members < 1 || ai.Members > 100 {
		return false
	}
	for _, ch := range ai.Case {
		if !(ch >= 'a' && ch <= 'f' || ch >= '0' && ch <= '9') {
			return false
		}
	}
	switch ai.Action {
	case "check_availability","check_policy", "check_profile", "check_array", "check_port", "check_delivery", "inspect":
		return true
	}
	return false
}

type cardAlert struct {
	AI                    *cardAdvice `json:",omitempty"`
	At                    int64
	Name, Severity, State string
}
type cardEdge struct {
	Peer, Direction, Sensor, Proto, Observation string
	Port                                        int
	Bytes                                       int64
}
type portFault struct {
	Peer, Node               string
	Port                     int
	Start, Checked, Measured int64
	Rate                     float64
	SwitchDelta              *float64
}
type deviceCard struct {
	PortFaults []portFault `json:",omitempty"`
	ID, Site   string
	At         int64
	Series     map[string][]cardSample
	Logs       []cardLog
	Alerts     []cardAlert
	Edges      []cardEdge
	Sources    map[string]bool
	Minutes    int
	FlowEnd    int64
}

func attachDeviceCards(org, stamp int64, assets []discoveredAsset) {
	if org != 1 || time.Now().Unix()-stamp > 1800 || stamp > time.Now().Unix()+60 {
		return
	}
	f, err := os.Open(fmt.Sprintf("%s/org-%d.cards.json", inventoryDir, org))
	if err != nil {
		return
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 2097153))
	var frame struct {
		Org, Revision, At int64
		Cards             map[string]*deviceCard
	}
	if err != nil || len(b) > 2097152 || json.Unmarshal(b, &frame) != nil || frame.Org != org || frame.Revision != stamp || frame.At > time.Now().Unix()+5 || time.Now().Unix()-frame.At > 300 {
		return
	}
	sites := map[string]string{}
	ids := map[string]bool{}
	for _, a := range assets {
		ids[a.ID] = true
		sites[a.ID] = a.Site
	}
	for i, a := range assets {
		c := frame.Cards[a.ID]
		if c == nil || c.ID != a.ID || c.Site != a.Site || c.At != frame.At || len(c.Series) > 5 || len(c.Logs) > 12 || len(c.Alerts) > 20 || len(c.Edges) > 16 {
			continue
		}
		valid := true
		faults := c.PortFaults
		c.PortFaults = nil
		now := time.Now().Unix()
		if len(faults) <= 2 && c.Sources["alerts"] {
			for _, f := range faults {
				if f.Peer == a.ID || sites[f.Peer] != a.Site || (f.Node != "A" && f.Node != "B") || f.Port < 1 || f.Port > 65535 || f.Rate <= 0 || f.Checked > now+5 || now-f.Checked > 90 || f.Measured > f.Checked || now-f.Measured > 1200 || (f.SwitchDelta != nil && *f.SwitchDelta < 0) {
					continue
				}
				for _, alert := range c.Alerts {
					if alert.Name == "PowerStore Ethernet portunda alım tamponu yetersizliği nedeniyle paket kaybı" && alert.State == "active" && alert.At == f.Start {
						c.PortFaults = append(c.PortFaults, f)
						break
					}
				}
			}
		}
		for j := range c.Alerts {
			alert := &c.Alerts[j]
			if alert.State != "active" || !c.Sources["ai"] || !c.Sources["alerts"] || !alert.AI.valid(frame.At) {
				alert.AI = nil
			}
		}
		for _, points := range c.Series {
			if len(points) > 61 {
				valid = false
			}
		}
		for _, e := range c.Edges {
			if !ids[e.Peer] || e.Peer == a.ID || e.Port < 1 || e.Port > 65535 || e.Bytes < 0 {
				valid = false
			}
		}
		if valid {
			assets[i].Card = c
		}
	}
}
