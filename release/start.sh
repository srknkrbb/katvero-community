#!/bin/sh
set -eu
cd "$(dirname "$0")"
test -z "${DOCKER_HOST:-}"
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in unix:*) ;; *) exit 1;; esac
if command -v sha256sum >/dev/null; then sha256sum -c SHA256SUMS;else shasum -a 256 -c SHA256SUMS;fi
test "$(docker info --format '{{.Architecture}}')" = "$(cat architecture)" || { echo 'Wrong Docker architecture';exit 1; }
docker load -i images.tar.gz >/dev/null
docker compose -f compose.yaml up -d --pull never --no-build
echo 'Open http://127.0.0.1:18976/ for local enrollment. Check docker compose ps -a for status.'
