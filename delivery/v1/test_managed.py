"""Run in a clean, isolated managed lab without the regular worker."""
import sys,os
sys.path.insert(0,'/app')
import rehearsal as r
assert r.BOUND and r.BOUND=='b'*64
db=r.journal()
q=dict(ref=r.BOUND,setting='route',run='',version=r.VERSION,rev=1,actor='first')
def step(action,actor='first',**kw):
    return r.handle(db,{**q,'action':action,'actor':actor,**kw})
assert 'error' in step('simulate',setting='metrics')
for drill in (False,True):
    a=step('simulate',drill=drill)['events'][0]
    assert a['state']=='Simulated' and a['before']=='Nginx HTTP 503'
    q['run']=a['run']
    assert 'error' in step('approve')
    assert step('approve','second')['events'][0]['state']=='Approved'
    assert 'error' in step('apply')
    v=step('apply','second')['events'][0]
    if drill:
        assert v['state']=='Restored' and 'Health gate failed' in v['reason']
    else:
        assert v['state']=='Applied' and r.probe(r.BOUND,'route')==(True,'Nginx HTTP 200')
        assert step('rollback','second')['events'][0]['state']=='Restored'
    assert r.probe(r.BOUND,'route')==(False,'Nginx HTTP 503')
    print('PASS managed Nginx, distinct reviewers, rollback, fault injection:',drill)
