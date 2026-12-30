#!/bin/sh
# Katvero modification of OpenBao v2.7.4 and Okta SDK v2.20.0, 2026-12-30.
# Build from pinned sources without changing the shared Go cache.
set -eu
cd "$(dirname "$0")"
base=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GOWORK=off GOTOOLCHAIN=local
export GOARCH=${BAO_ARCH:-$(go env GOHOSTARCH)}
case "$GOARCH" in amd64|arm64) ;; *) exit 1;; esac
export GOOS=linux CGO_ENABLED=0
cd "$work"
git clone -q --depth 1 --branch v2.7.4 https://github.com/openbao/openbao.git src
cd src
test "$(git rev-parse HEAD)" = d4c90227aed1b223f313500d5aaccef7c39fdc3f

go mod edit -require=github.com/hashicorp/cap@v0.16.0
cat >> go.sum <<'SUMS'
github.com/hashicorp/cap v0.16.0 h1:HQCimgYGeQL1VCcOdbiDyQ8V/cUZ3CY/N7qyBPsptTU=
github.com/hashicorp/cap v0.16.0/go.mod h1:A+JiPqMWvppCWmehtcQHRN8iTcbI10qeJ0lavQt2dnw=
SUMS
go mod download github.com/hashicorp/cap@v0.16.0
okta=github.com/okta/okta-sdk-golang/v2
go mod download "$okta@v2.20.0"
cp -R "$(go env GOMODCACHE)/$okta@v2.20.0" ./okta-src
chmod -R u+w okta-src
for file in okta-src/okta/config.go okta-src/okta/requestExecutor.go; do
  grep -q 'go-jose/go-jose/v3' "$file"
  sed 's|go-jose/go-jose/v3|go-jose/go-jose/v4|g;s/jwtBuilder.CompactSerialize()/jwtBuilder.Serialize()/' "$file" > "$file.new"
  mv "$file.new" "$file"
done
go mod edit -replace="$okta=./okta-src"
go build -mod=readonly -trimpath -buildvcs=false -ldflags="-s -w -X github.com/openbao/openbao/v2/internal/version.fullVersion=2.7.4 -X github.com/openbao/openbao/v2/internal/version.VersionMetadata=katvero.1" -o ../bao-linux .
go version -m ../bao-linux > ../modules.txt
grep -q 'go-jose/go-jose/v4[[:space:]]v4.1.9' ../modules.txt
if grep -q 'go-jose/go-jose/v3' ../modules.txt; then exit 1; fi
out="$base/delivery/v1/bundle"
mkdir -p "$out"
cp LICENSE "$out/bao-LICENSE"
cp okta-src/LICENSE.md "$out/okta-LICENSE"
cp ../bao-linux "$out/bao-$GOARCH"
