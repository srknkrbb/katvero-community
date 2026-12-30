"""Run only inside the disposable, dedicated test client. Never print data or API bodies."""
import hashlib, json, secrets, sqlite3, sys
from pathlib import Path
sys.path.insert(0,'/code')
from provision import provision
from secrets_store import api, access, save, load

home=Path('/tmp/bao-smoke')
def require(condition):
    if not condition:
        raise RuntimeError('check failed')
def digest(record):
    return hashlib.sha256(json.dumps(record,sort_keys=True).encode()).hexdigest()
def denied(path,body,token):
    try:
        api(path,body,token)
    except RuntimeError:
        return
    raise RuntimeError('unexpected authorization')

def test(phase):
    require(phase in ('fresh','restart'))
    require(api('sys/seal-status')['version'] in ('2.7.4','2.7.4+katvero.1'))
    require(api('sys/init')['initialized']==(phase=='restart'))
    if phase=='restart':
        require(api('sys/seal-status')['sealed'])
    provision()
    require(not api('sys/seal-status')['sealed'])
    require(not Path('/escrow/pending').exists())
    if phase=='fresh':
        home.mkdir(mode=0o700)
        data={k:{'keys':{'example':secrets.token_urlsafe(30)}} for k in ('current','previous')}
        save(home,data)
        require(load(home)==data)
        require(all(v['keys']['example'].encode() not in (home/'catalog.sqlite').read_bytes() for v in data.values()))
        (home/'expected').write_text(digest(data))
    require(digest(load(home))==(home/'expected').read_text())
    with sqlite3.connect(home/'catalog.sqlite') as db:
        ref=db.execute('SELECT ref FROM settings WHERE id=1').fetchone()[0]
    path='kv/data/katvero/state/'+ref
    t=access()
    api(path,token=t)
    denied(path,None,t)
    denied('sys/mounts',None,access())
    denied(path,dict(options={'cas':0},data={'example':'duplicate'}),access())
    require(digest(load(home))==(home/'expected').read_text())
    print('PASS',phase,'TLS Raft AppRole KV2 SQLite redaction ACL duplicate protection')

if __name__=='__main__':
    try:
        test(sys.argv[1])
    except Exception as e:
        tb=e.__traceback__
        while tb.tb_next:tb=tb.tb_next
        print('FAIL',type(e).__name__,Path(tb.tb_frame.f_code.co_filename).name,tb.tb_lineno)
        raise SystemExit(1)
