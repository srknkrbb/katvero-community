#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:?new absolute output directory}
[[ "$out" = /* && ! -e "$out" ]]
mkdir -p "$out/release"
cp release/ACCEPTANCE.md release/start.sh README.md LICENSE THIRD_PARTY.md "$out/"
cp release/recovery.sh release/doctor.py "$out/release/"
for f in compose.yaml compose.collector.yaml compose.intake.yaml compose.application.yaml compose.local-ai.yaml compose.cloud.yaml compose.issuer.yaml compose.remediation-lab.yaml compose.managed-lab.yaml;do
 sed -E '/^    build:/d; /^      (context|target):/d; s/pull_policy: build/pull_policy: never/;s/^name: katvero-community-preview$/name: katvero-local/' "$f" > "$out/$f"
done
cd "$out"
docker compose config --quiet
docker info --format '{{.Architecture}}' > architecture
images=$(awk '/^    image: katvero-preview\//{print $2}' compose*.yaml|sort -u)
docker image inspect --format '{{.Id}}' $images > image-ids
docker save $images | gzip -1 > images.tar.gz
shasum -a 256 images.tar.gz architecture image-ids compose*.yaml start.sh release/recovery.sh release/doctor.py >SHA256SUMS
