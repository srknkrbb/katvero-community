// Offline export uses exactly the same impact engine as the app.
package main

import (
	"encoding/json"
	"io"
	"os"
	"signalbrief/simulation"
)

func main() {
	var snapshot simulation.Input
	d := json.NewDecoder(io.LimitReader(os.Stdin, 65537))
	d.DisallowUnknownFields()
	if d.Decode(&snapshot) != nil || d.Decode(&struct{}{}) != io.EOF {
		os.Exit(1)
	}
	report, err := simulation.Analyze(snapshot)
	if err != nil {
		os.Exit(1)
	}
	if json.NewEncoder(os.Stdout).Encode(report) != nil {
		os.Exit(1)
	}
}
