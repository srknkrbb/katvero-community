"""Isolated HTTP fixture and serialized, version-bound Ansible transactions."""
import hashlib
import http.client
import http.server
import json
import os
from pathlib import Path
import re
import secrets
import signal
import socketserver
import socket
import sqlite3
import subprocess
import threading
import time

ROOT = Path('/lab')
BOOK = Path('/app/repair.yml')
BOUND = os.environ.get('KATVERO_MANAGED_REF','')
if BOUND and not re.fullmatch('[0-9a-f]{64}',BOUND):
    raise ValueError('Invalid case binding')
VERSION = hashlib.sha256(BOUND.encode() + BOOK.read_bytes() + Path(__file__).read_bytes()).hexdigest()
CATALOG = {
    'route': ('Restore service route', 'GET /health returns HTTP 200'),
    'metrics': ('Enable metrics endpoint', 'GET /metrics returns a valid sample'),
    'logging': ('Restore access logging', 'A fresh request produces a matching log record'),
    'capacity': ('Raise request limit to 4 KiB', 'The service accepts a 2 KiB POST'),
    'content': ('Restore response type', 'JSON response has the correct content type'),
}
HEX = re.compile('[a-f0-9]{64}')


class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        match = re.fullmatch(r'/([a-f0-9]{64})/(health|metrics|log|data|upload)', self.path)
        if not match:
            return self.send_error(404)
        root = ROOT / match[1]
        def on(name):
            return (root / name).read_text() == 'enabled'
        status, mime, body = 200, 'text/plain', b'OK'
        if match[2] == 'health':
            status = 200 if on('route') else 503
        elif match[2] == 'metrics':
            status, body = (200, b'fixture_up 1\n') if on('metrics') else (404, b'')
        elif match[2] == 'log' and on('logging'):
            (root / 'last.log').write_text(self.headers.get('X-Probe', '')[:32])
        elif match[2] == 'upload':
            size = int(self.headers.get('Content-Length', 0))
            status = 201 if size <= (4096 if on('capacity') else 1024) else 413
        elif match[2] == 'data':
            mime = 'application/json' if on('content') else 'text/plain'
            body = b'{"ok":true}'
        if self.headers.get('X-Lab-Failure')=='yes':
            status=503
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_GET


def setting_value(ref,k):
    if ref != BOUND:
        return (ROOT/ref/k).read_text()
    endpoint=Path('/managed/health.txt')
    if not endpoint.exists():
        return 'disabled'
    return 'enabled' if endpoint.read_bytes()==b'ready' else 'drift'


class Probe(http.client.HTTPConnection):
    def connect(self):
        self.sock=socket.socket(socket.AF_UNIX)
        self.sock.settimeout(2)
        self.sock.connect('/probe/web.sock')


def probe(ref, setting, drill=False):
    if ref == BOUND:
        conn=Probe('localhost',timeout=2)
        try:
            conn.request('GET','/health')
            r=conn.getresponse()
            healthy=r.status==200 and r.read(20)==b'ready'
            return healthy and not drill, 'Nginx HTTP '+str(r.status)
        finally:
            conn.close()

    token = secrets.token_hex(12)
    url = dict(route='health', metrics='metrics', logging='log', capacity='upload', content='data')[setting]
    conn = http.client.HTTPConnection('127.0.0.1', 17831, timeout=2)
    try:
        upload = setting == 'capacity'
        conn.request('POST' if upload else 'GET', '/'+ref+'/'+url, b'x'*2048 if upload else None, {'X-Probe': token,'X-Lab-Failure':'yes' if drill else 'no'})
        r = conn.getresponse()
        data = r.read()
        detail = 'HTTP '+str(r.status)
        ok = r.status == (201 if upload else 200)
        if setting == 'logging':
            log = ROOT / ref / 'last.log'
            ok = ok and log.exists() and log.read_text() == token
            detail += ' · '+('log recorded' if ok else 'missing log')
        if setting == 'content':
            mime = r.getheader('Content-Type')
            ok = ok and mime == 'application/json' and json.loads(data) == {'ok': True}
            detail += ' · '+mime
        if setting == 'metrics':
            ok = ok and data == b'fixture_up 1\n'
        return ok, detail
    finally:
        conn.close()


def play(ref, setting, value, check=False):
    params = dict(managed=ref==BOUND,reference=ref, setting=setting, value=value)
    argv = ['ansible-playbook','-i','localhost,',str(BOOK),'-e',json.dumps(params)]
    if check:
        argv.append('--check')
    p = subprocess.Popen(argv,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
    try:
        return p.wait(timeout=8) == 0
    except subprocess.TimeoutExpired:
        os.killpg(p.pid,signal.SIGKILL)
        p.wait()
        return False


def journal():
    db = sqlite3.connect(ROOT/'history.db')
    db.row_factory = sqlite3.Row
    db.execute('CREATE TABLE IF NOT EXISTS events(ref,setting,run,actor,rev,version,state,stamp,before,after,reason)')
    return db


def latest(db,ref):
    return db.execute('SELECT * FROM events WHERE ref=? ORDER BY rowid DESC LIMIT 1',(ref,)).fetchone()


def record(db,q,state,before='',after='',reason=''):
    with db:
        db.execute('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                   (q['ref'],q['setting'],q['run'],q['actor'],q['rev'],VERSION,state,int(time.time()),before,after,reason))


def restore(db,q,reason):
    ref,k = q['ref'],q['setting']
    record(db,q,'Restoring',q['before'],reason=reason)
    success, detail = False,'Probe unavailable'
    try:
        written = play(ref,k,'disabled')
        _, detail = probe(ref,k)
        success = written and setting_value(ref,k)=='disabled' and detail==q['before']
    except (OSError,ValueError,http.client.HTTPException):
        pass
    record(db,q,'Restored' if success else 'Recovery required',q['before'],detail,reason)


def recover(db):
    rows = db.execute('SELECT * FROM events WHERE rowid IN (SELECT max(rowid) FROM events GROUP BY ref)').fetchall()
    for row in rows:
        if row['state'] in ('Applying','Restoring'):
            if row['version']!=VERSION:
                raise RuntimeError('Recover with the prior build and binding first')
            restore(db,dict(row),'Interrupted transaction')


def handle(db,q):
    ref,k,action=q['ref'],q['setting'],q['action']
    if not HEX.fullmatch(ref) or k not in CATALOG or not q['actor']:
        return {'error':'Invalid scope'}
    if ref==BOUND and k!='route':
        return {'error':'Only the Nginx readiness endpoint is authorized'}
    root = ROOT/ref
    root.mkdir(mode=0o700,exist_ok=True)
    previous = latest(db,ref)
    if not previous:
        for key in CATALOG:
            if not (root/key).exists():
                (root/key).write_text('disabled')
    if action != 'inspect':
        if q['version'] != VERSION:
            return {'error':'Catalog updated. Refresh the case.'}
        if action=='simulate':
            if previous and previous['state'] in ('Applying','Applied','Restoring','Recovery required'):
                return {'error':'Restore the prior change first.'}
            q['run']=('drill-' if q.get('drill') else 'standard-')+secrets.token_hex(16)
            ok,before = probe(ref,k)
            if ok or setting_value(ref,k)!='disabled' or (ref==BOUND and before!='Nginx HTTP 503'):
                return {'error':'No matching fault. No changes made.'}
            checked = play(ref,k,'enabled',True)
            same = setting_value(ref,k)=='disabled' and probe(ref,k)==(False,before)
            record(db,q,'Simulated' if checked and same else 'Simulation failed',before,before,'Ansible check mode')
        else:
            expected={'approve':'Simulated','reject':'Simulated','apply':'Approved','rollback':'Applied','retry':'Recovery required'}
            if action not in expected or not previous or previous['state']!=expected[action] or previous['run']!=q['run'] or previous['setting']!=k:
                return {'error':'Invalid or replayed transition.'}
            q['before']=previous['before']
            q['drill']=q['run'].startswith('drill-')
            if ref==BOUND and action=='approve' and previous['actor'].casefold()==q['actor'].casefold():
                return {'error':'A second administrator must approve this run.'}
            if previous['version']!=VERSION and action in ('rollback','retry'):
                return {'error':'Restore using the original binding and build.'}
            if action in ('rollback','retry'):
                restore(db,q,'Operator rollback')
            elif previous['rev']!=q['rev'] or previous['version']!=VERSION or (previous['actor']!=q['actor'] and not (ref==BOUND and action=='approve')) or time.time()-previous['stamp']>900:
                return {'error':'Approval context expired or changed. Simulate again.'}
            elif action in ('approve','reject'):
                record(db,q,'Approved' if action=='approve' else 'Rejected',q['before'])
            else:
                if setting_value(ref,k)!='disabled' or probe(ref,k)!=(False,q['before']):
                    return {'error':'Health drift detected. Simulate again.'}
                record(db,q,'Applying',q['before'])
                reason='Playbook execution failed'
                try:
                    if play(ref,k,'enabled'):
                        ok,after=probe(ref,k,q.get('drill',False))
                        if q.get('drill'):
                            after+=' · injected outage'
                        if ok and setting_value(ref,k)=='enabled':
                            record(db,q,'Applied',q['before'],after,'Health check passed')
                            reason=''
                        else:
                            reason='Health gate failed · '+after
                except (OSError,ValueError,http.client.HTTPException):
                    reason='Post-check unavailable'
                if reason:
                    restore(db,q,reason)
    rows=db.execute('SELECT setting,run,actor,version,state,stamp,before,after,reason FROM events WHERE ref=? ORDER BY rowid DESC LIMIT 40',(ref,))
    return dict(managed=ref==BOUND,version=VERSION,catalog={'route':('Publish Nginx readiness endpoint','HTTP 200 and exact readiness body')} if ref==BOUND else CATALOG,events=[dict(row) for row in rows])


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(3)
        db=journal()
        try:
            recover(db)
            response=handle(db,json.loads(self.rfile.readline(4096)))
        except Exception:
            response={'error':'Rehearsal unavailable. Refresh history before retrying.'}
        finally:
            db.close()
        self.wfile.write(json.dumps(response).encode()+b'\n')


if __name__=='__main__':
    os.umask(0o077)
    server=http.server.HTTPServer(('127.0.0.1',17831),Fixture)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    db=journal()
    recover(db)
    db.close()
    addr=Path('/pipe/rehearsal.sock')
    addr.unlink(missing_ok=True)
    socketserver.UnixStreamServer(str(addr),Handler).serve_forever()
