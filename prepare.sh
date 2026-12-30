#!/bin/sh
set -eu
cd "$(dirname "$0")"
base=$PWD
python3 -B source_bundle.py
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unzip -q delivery/v1/bundle/source.zip -d "$work"
cd "$work/Katvero/plugin"
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run build
GOBIN="$work/bin" go install github.com/magefile/mage@v1.15.0
export GOFLAGS="-trimpath -buildvcs=false"
"$work/bin/mage" build:linux
"$work/bin/mage" build:linuxARM64
python3 package.py "$base/delivery/v1/bundle/plugin.zip"
cd "$base/delivery/v1/bundle"
python3 -c 'import hashlib,pathlib;pathlib.Path("digest").write_text(hashlib.sha256(pathlib.Path("plugin.zip").read_bytes()).hexdigest()+"  plugin.zip\n")'
cd "$work/Katvero/service"
arch=${BAO_ARCH:-$(go env GOHOSTARCH)}
case "$arch" in amd64|arm64) ;; *) exit 1;; esac
GOOS=linux GOARCH="$arch" CGO_ENABLED=0 go build -mod=readonly -buildvcs=false -trimpath -ldflags='-s -w' -o "$base/delivery/v1/bundle/api-$arch" ./cmd/plugin
sh "$base/build-bao.sh"
