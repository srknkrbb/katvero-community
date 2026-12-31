#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker compose config --quiet
(cd delivery/edge && python3 -B -m unittest test_edge)
(cd delivery/v1 && python3 -B -m unittest test_control test_connectors test_discovery)
(cd plugin && go test ./pkg/...)
(cd service && go test ./cmd/plugin ./internal/... ./simulation)
(cd release && python3 -B -m unittest test_doctor)
