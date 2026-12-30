#!/usr/bin/env bash
# Offline backups only. Set COMPOSE_FILE to include every enabled overlay.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mode=${1:?save or restore}
project=${2:?project name}
file=${3:?absolute archive path}
key=${4:?absolute age recipients or identity file}
[[ "$project" =~ ^[a-z][a-z0-9_-]+$ && "$file" = /* && "$key" = /* && -f "$key" ]]
[[ "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix:* && -z "${DOCKER_HOST:-}" ]]
command -v age >/dev/null
image=katvero-preview/init:2.0.0-rc.1
docker image inspect "$image" >/dev/null
config=$(docker compose -p "$project" config --format json | python3 -c '
import json,sys,re
c=json.load(sys.stdin)
for k,v in sorted(c["volumes"].items()):
 if v.get("driver_opts",{}).get("type")=="tmpfs":continue
 if not re.fullmatch("[a-z0-9_-]+",k) or v.get("external") or v["name"]!=c["name"]+"_"+k:raise SystemExit("Nonlocal volume")
 print(k)')
[[ -n "$config" && -z "$(docker ps -q --filter label=com.docker.compose.project="$project")" ]] || { echo "Stop this project before recovery operations.";exit 1; }
mounts=()
if [[ "$mode" = save ]];then
 [[ ! -e "$file" ]]
 access=,readonly
elif [[ "$mode" = restore ]];then
 [[ -s "$file" ]]
 access=
 age -d -i "$key" "$file" >/dev/null
else exit 2;fi
for k in $config;do
 v="${project}_$k"
 if [[ "$mode" = save ]];then
   [[ "$(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "$v")" == "$project" ]]
   [[ -z "$(docker ps -q --filter volume="$v")" ]]
 elif docker volume inspect "$v" >/dev/null 2>&1;then echo "Refusing existing volume";exit 1;fi
 mounts+=("--mount" "type=volume,src=$v,dst=/snapshot/$k,volume-nocopy$access")
done
if [[ "$mode" = restore ]];then
 for k in $config;do
  v="${project}_$k"
  docker volume create --label com.docker.compose.project="$project" --label com.docker.compose.volume="$k" "$v" >/dev/null
  docker run --rm --pull never --network none --read-only --cap-drop ALL --cap-add CHOWN -v "$v:/restore" "$image" chown 472:472 /restore
 done
fi
run(){ docker run --rm -i --pull never --network none --read-only --tmpfs /tmp --user 472:472 --cap-drop ALL --security-opt no-new-privileges "${mounts[@]}" "$image" python -IB /app/volumes.py "$mode"; }
if [[ "$mode" = save ]];then
 tmp=$(mktemp "$file.partial.XXXXXX")
 trap 'rm -f "$tmp"' EXIT
 run | age -R "$key" >"$tmp"
 ln "$tmp" "$file"
 echo "Encrypted snapshot complete"
else
 age -d -i "$key" "$file" | run
fi
