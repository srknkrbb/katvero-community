"""Rebuild the review candidate in a clean source tree with locked dependencies."""
import os
from pathlib import Path
import subprocess as sp
from zipfile import ZIP_DEFLATED, ZipFile

def run(*args, **kwargs):
    sp.run(args, check=True, **kwargs)

os.chdir(Path(__file__).resolve().parent)
run("node","build.mjs","--live",cwd="dev/office")
run("node_modules/.bin/tsc","--outDir","private-preview/tmp/grafana-observation")
run("node","build.mjs","--observation-lab")
office=Path("private-preview/tmp/office/office.js").read_bytes()
main=Path("private-preview/tmp/grafana-observation/module.js").read_bytes()
js=(b"(function(){let cached;function officeBundle(){if(cached)return cached;\n"+office+
    b"\nreturn cached=KVOffice;}\n"+main+b"\n})();")
files={"module.js":js,"plugin.json":Path("metadata/plugin.json").read_bytes(),
       "img/logo.svg":Path("metadata/logo.svg").read_bytes()}
for arch in ("amd64","arm64"):
    run("go","build","-mod=readonly","-trimpath","-buildvcs=false",
        "-ldflags=-s -w -X main.inventoryDir=/run/katvero-inventory",
        "-o","private-preview/pilot","./cmd/plugin",
        env=dict(os.environ,GOOS="linux",GOARCH=arch,CGO_ENABLED="0"))
    files["gpx_signalbrief_linux_"+arch]=Path("private-preview/pilot").read_bytes()
with ZipFile("candidate.zip","x",ZIP_DEFLATED) as z:
    for name,raw in files.items():
        if name in ("module.js","plugin.json"):
            raw=raw.replace(b"1.0.0-rc.26",b"1.0.0")
        z.writestr("katvero-signalbrief-app/"+name,raw)
