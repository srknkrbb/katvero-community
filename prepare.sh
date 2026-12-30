#!/bin/sh
set -eu
cd "$(dirname "$0")"
base=$PWD
python3 -B source_bundle.py
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/src"
cp -R plugin/. "$work/src/"
cd "$work/src"
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix dev/office ci --ignore-scripts --no-audit --no-fund
python3 -B rebuild.py
python3 - "$base/delivery/v1" <<'PY'
import hashlib,sys
from pathlib import Path
out=Path(sys.argv[1])/'bundle'
out.mkdir(exist_ok=True)
data=Path('candidate.zip').read_bytes()
(out/'plugin.zip').write_bytes(data)
(out/'digest').write_text(hashlib.sha256(data).hexdigest()+'  plugin.zip\n')
PY
sh "$base/build-bao.sh"
