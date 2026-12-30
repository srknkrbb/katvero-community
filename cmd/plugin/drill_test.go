package main

import "testing"

func TestInventoryDrillScope(t *testing.T) {
	b := []byte(`{"Org":1,"Revision":999,"At":1000,"Count":60,"DurationMS":8,"Bytes":65536}`)
	if parseDrill(b, 1, 999, 1005, 60) == nil {
		t.Fatal("valid drill missing")
	}
	for _, v := range [][4]int64{{2, 999, 1005, 60}, {1, 998, 1005, 60}, {1, 999, 2801, 60}, {1, 999, 994, 60}, {1, 999, 1005, 59}} {
		if parseDrill(b, v[0], v[1], v[2], int(v[3])) != nil {
			t.Fatal("mismatched report")
		}
	}
}
