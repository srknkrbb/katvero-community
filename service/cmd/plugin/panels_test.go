// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"net/http/httptest"
	"testing"
)

func TestPanelCatalog(t *testing.T) {
	dir := t.TempDir() + "/journal"
	var b bytes.Buffer
	png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 500, 70)))
	p := panelRecord{Vendor: "Lab", Model: "S2", Revision: "A", Kind: "Server", Side: "Front", Units: 2, Credit: "Example", Source: "Original", License: "Owned", Photo: b.Bytes(), Approved: true}
	call := func(m string, e panelEdit, expected int) panelList {
		t.Helper()
		buf, _ := json.Marshal(e)
		w := httptest.NewRecorder()
		servePanels(w, httptest.NewRequest(m, "/", bytes.NewReader(buf)), dir)
		if w.Code != expected {
			t.Fatalf("status %d expected %d", w.Code, expected)
		}
		var l panelList
		if expected == 200 && json.Unmarshal(w.Body.Bytes(), &l) != nil {
			t.Fatal("invalid response")
		}
		return l
	}
	call("POST", panelEdit{Item: p}, 200)
	p.Model = "s2"
	call("POST", panelEdit{Version: 1, Item: p}, 409)
	p.Side = "Rear"
	call("POST", panelEdit{Item: p}, 409)
	call("POST", panelEdit{Version: 1, Item: p}, 200)
	list := call("GET", panelEdit{}, 200)
	if len(list.Items) != 2 || !bytes.HasPrefix(list.Items[0].Photo, []byte{255, 216}) {
		t.Fatal("missing reencoded photo")
	}
	call("POST", panelEdit{Version: 2, Item: p, Remove: true}, 200)
	p.Approved = false
	call("POST", panelEdit{Version: 3, Item: p}, 400)
	p.Approved = true
	p.Photo = []byte("<svg/>")
	call("POST", panelEdit{Version: 3, Item: p}, 400)
}
