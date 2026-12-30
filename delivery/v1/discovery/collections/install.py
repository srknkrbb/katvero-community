"""Offline collection installation. Lock file maps archive file names to reviewed SHA256."""
import hashlib,json,re,subprocess
from pathlib import Path
pins=json.loads(Path("lock.json").read_text())
if set(pins)!={p.name for p in Path(".").glob("*.tar.gz")}:
    raise SystemExit("Unexpected or missing collection")
for name,checksum in pins.items():
    if not re.fullmatch(r"[a-z0-9_]+-[a-z0-9_]+-\d+\.\d+\.\d+\.tar\.gz",name) or hashlib.sha256(Path(name).read_bytes()).hexdigest()!=checksum:
        raise SystemExit("Collection verification failed")
    subprocess.run(["ansible-galaxy","collection","install","--offline","--no-deps","-p","/opt/ansible","./"+name],check=True)
