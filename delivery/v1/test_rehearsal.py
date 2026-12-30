"""Execute as stdin in a disposable, networkless rehearsal image only."""
import sys
import threading
import hashlib
from pathlib import Path
sys.path.insert(0,'/app')
import rehearsal as r

assert not any(r.ROOT.iterdir())
http=r.http.server.HTTPServer(('127.0.0.1',17831),r.Fixture)
threading.Thread(target=http.serve_forever,daemon=True).start()
db=r.journal()
for k in r.CATALOG:
    ref=hashlib.sha256(k.encode()).hexdigest()
    q=dict(ref=ref,version=r.VERSION,actor='operator',rev=1,setting=k,run='')
    def request(action,**extra):
        return r.handle(db,{**q,'action':action,**extra})
    def step(action,state,**extra):
        result=request(action,**extra)
        last=result['events'][0]
        assert last['state']==state,(action,last)
        q['run']=last['run']
        return last
    assert 'error' in request('apply')
    assert 'error' in request('simulate',setting='invalid')
    assert 'error' in request('simulate',ref='../')
    step('simulate','Simulated')
    assert 'error' in request('approve',actor='another')
    assert 'error' in request('approve',rev=2)
    assert 'error' in request('approve',version='old')
    assert 'error' in request('apply')
    step('reject','Rejected')
    assert 'error' in request('apply')
    step('simulate','Simulated')
    step('approve','Approved')
    assert 'error' in request('apply',ref='a'*64)
    assert 'error' in request('apply',actor='another')
    success=step('apply','Applied')
    assert r.probe(ref,k)[0] and 'error' in request('apply')
    db.close()
    db=r.journal()
    step('rollback','Restored')
    assert not r.probe(ref,k)[0]
    step('simulate','Simulated',drill=True)
    step('approve','Approved')
    fail=step('apply','Restored')
    assert '503' in fail['reason'] and fail['before']==fail['after'] and not r.probe(ref,k)[0]
    print(k,success['before'],'->',success['after'],'-> rollback OK, injected 503 ->',fail['after'],flush=True)
step('simulate','Simulated')
with db:db.execute('update events set stamp=0 where run=?',(q['run'],))
assert 'error' in request('approve')
r.record(db,q,'Applying',r.probe(ref,k)[1])
(r.ROOT/ref/k).write_text('enabled')
r.recover(db)
assert r.latest(db,ref)['state']=='Restored'
print('Expiry, actor, wrong case, replay, invalid catalog and interruption checks passed')
