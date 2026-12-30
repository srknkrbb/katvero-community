#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
test -z "${DOCKER_HOST:-}"
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in unix:*) ;; *) exit 1;; esac
sh prepare.sh
sh test.sh
docker compose build
docker compose up --no-build --pull never -d
