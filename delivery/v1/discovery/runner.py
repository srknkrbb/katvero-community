"""The playbook and inventory are fixed. No remote execution or network."""
import hashlib,os,subprocess,time
from pathlib import Path
os.umask(0o077)
plan=Path('/plan/desired.json')
live=Path('/config/scrape.json')
while True:
    if plan.exists() and (not live.is_file() or live.read_bytes()!=plan.read_bytes()):
        try:
            result=subprocess.run(['ansible-playbook','-i','localhost,','/app/monitor.yml'],capture_output=True,timeout=18)
            if result.returncode or live.read_bytes()!=plan.read_bytes():raise RuntimeError()
            print('Ansible · monitoring configuration installed',flush=True)
        except Exception:print('Ansible · monitoring configuration unavailable',flush=True)
    time.sleep(1)
