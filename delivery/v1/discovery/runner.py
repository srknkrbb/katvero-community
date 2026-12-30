"""The playbook and inventory are fixed. No remote execution or network."""
import hashlib,os,subprocess,time
from pathlib import Path
os.umask(0o077)
plan=Path('/plan/desired.json')
live=Path('/config/scrape.json')
import json,re,socketserver,threading,importlib.metadata
lock=threading.Lock()
book=Path('/app/profile.yml')
diag=Path("/app/diagnose.yml")
version=hashlib.sha256(book.read_bytes()+diag.read_bytes()).hexdigest()
installed=json.loads(Path('/opt/collections/lock.json').read_text())
class Jobs(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(5)
        q=json.loads(self.rfile.readline(2048))
        action=q['action']
        result=dict(version=version,core=importlib.metadata.version('ansible-core'),collections=sorted(installed),status='Ready')
        if action in ('simulate','stage','diagnose'):
            scope=q['scope']
            profile=q['profile']
            if not re.fullmatch('[0-9a-f]{64}',scope) or profile not in ('server','database','network','storage','web','service') or q['version']!=version:return
            argv=['ansible-playbook','-i','localhost,',str(book),'-e',json.dumps(dict(scope=scope,profile=profile))]
            if action=='diagnose':
                variables={k:q[k] for k in ('availability','errors')}
                if any(x not in ('up','down','clear','observed','unknown') for x in variables.values()):return
                argv=['ansible-playbook','-i','localhost,',str(diag),'-e',json.dumps(variables)]
            if action=='simulate':argv.append('--check')
            result['status']='Failed'
            try:
                with lock:
                    proc=subprocess.run(argv,capture_output=True,timeout=18)
                    if action=='diagnose' and proc.returncode in (0,2):
                        result['status']='Verified' if not proc.returncode else 'Check failed'
                        result['status']+=' · availability: '+variables['availability']+' · log errors: '+variables['errors']
                    elif not proc.returncode:
                        if action=='simulate':result['status']='Passed'
                        elif json.loads(Path('/config/katvero-'+scope+'.json').read_text())==dict(scope=scope,profile=profile,revision=1):
                            result['status']='Staged'
            except (OSError,ValueError,subprocess.TimeoutExpired):pass
        elif action!='list':return
        self.wfile.write(json.dumps(result).encode()+b'\n')
if Path('/jobs').is_dir():
    addr='/jobs/worker.sock'
    Path(addr).unlink(missing_ok=True)
    server=socketserver.UnixStreamServer(addr,Jobs)
    threading.Thread(target=server.serve_forever,daemon=True).start()

while True:
    if plan.exists() and (not live.is_file() or live.read_bytes()!=plan.read_bytes()):
        try:
            with lock:
                result=subprocess.run(['ansible-playbook','-i','localhost,','/app/monitor.yml'],capture_output=True,timeout=18)
            if result.returncode or live.read_bytes()!=plan.read_bytes():raise RuntimeError()
            print('Ansible · monitoring configuration installed',flush=True)
        except Exception:print('Ansible · monitoring configuration unavailable',flush=True)
    time.sleep(1)
