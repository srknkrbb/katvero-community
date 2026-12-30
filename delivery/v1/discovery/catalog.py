"""Only the customer's explicitly approved exporter records can be enrolled."""
import hashlib,http.client,ipaddress,json,re,ssl,time
from pathlib import Path

KINDS={'linux':'node_exporter_build_info','windows':'windows_exporter_build_info',
       'sql':'mssql_up','network':'snmp_scrape_duration_seconds','prometheus':'prometheus_build_info'}
CONFIG=Path('/config/scrape.json')
PLAN=Path('/plan/desired.json')
RAM=Path('/profiles')

def registry(doc,customer):
    if not isinstance(doc,dict) or not customer or doc.get('customer')!=customer['id']:raise ValueError()
    nets=[ipaddress.IPv4Network(n) for n in customer['networks']]
    items=doc.get('services')
    if not isinstance(items,list) or len(items)>100:raise ValueError()
    result={}
    for item in items:
        if item.get('approved') is not True:continue
        if set(item)!={'ip','port','device','site','kind','profile','approved','ca','bearer'}:raise ValueError()
        ip=ipaddress.IPv4Address(item['ip'])
        if not any(ip in n and (n.prefixlen>=31 or ip not in (n.network_address,n.broadcast_address)) for n in nets):continue
        if item['kind'] not in KINDS or item['site'] not in ('primary','drc'):raise ValueError()
        if type(item['port'])!=int or not 1<=item['port']<=65535:raise ValueError()
        if not all(re.fullmatch('[A-Za-z0-9][A-Za-z0-9._-]{0,62}',item[k]) for k in ('device','profile')):raise ValueError()
        if not re.fullmatch('[A-Za-z0-9._~+/=-]{16,1024}',item['bearer']):raise ValueError()
        if len(item['ca'])>16384 or 'PRIVATE KEY' in item['ca']:raise ValueError()
        ssl.create_default_context(cadata=item['ca'])
        uid=hashlib.sha256(f"{customer['id']}|{ip}|{item['port']}".encode()).hexdigest()[:24]
        if uid in result:raise ValueError()
        result[uid]=item
    return result

def description(item):
    return {k:item[k] for k in ('device','profile','ip','port','kind','site')}

def verify(item):
    # Exactly one HTTPS read to the IP bound to the selected Vault record.
    ctx=ssl.create_default_context(cadata=item['ca'])
    conn=http.client.HTTPSConnection(item['ip'],item['port'],context=ctx,timeout=4)
    try:
        conn.request('GET','/metrics',headers={'Authorization':'Bearer '+item['bearer']})
        r=conn.getresponse()
        if r.status!=200:return 'denied' if r.status in (401,403) else 'unavailable'
        content=r.read(2097153)
        if len(content)>2097152:return 'oversize'
        sample=rb'(?m)^'+KINDS[item['kind']].encode()+rb'(?:\{[^\n]*\})?\s+[-+0-9.]'
        return 'verified' if re.search(sample,content) else 'mismatch'
    except ssl.SSLError:return 'tls'
    except (OSError,http.client.HTTPException):return 'unavailable'
    finally:conn.close()

def process(state,request,actor):
    kind=request['action']
    entries=state.setdefault('services',{})
    uid=request.get('id','')
    if kind=='withdraw':
        if uid not in entries:raise ValueError()
        del entries[uid]
        state['keys'].pop('service-'+uid,None)
        return
    if kind=='discover':
        records=registry(request['catalog'],state['customer'])
        if not records:raise ValueError()
        for k,v in records.items():
            if k in entries and description(v)!=description(entries[k]):raise ValueError()
        for k in list(entries):
            if k not in records:
                state['keys'].pop('service-'+k,None)
                del entries[k]
        for k,v in records.items():
            secret=dict(bearer=v['bearer'],ca=v['ca'])
            if state['keys'].get('service-'+k)!=secret:
                entries[k]=dict(description(v),status='pending')
            state['keys']['service-'+k]=secret
        return
    item=entries[uid]
    if kind!='enroll' or item.get('status')=='verified':raise ValueError()
    if item.get('checked',0)>time.time()-60:raise ValueError()
    item.update(status=verify(dict(item,**state['keys']['service-'+uid])),checked=int(time.time()),actor=actor)

def render(state,write):
    if not PLAN.parent.is_dir():return
    cfg=json.loads(Path('/base/scrape.json').read_bytes())
    for uid,item in state.get('services',{}).items():
        if item['status']!='verified':continue
        secret=state['keys']['service-'+uid]
        token=RAM/(uid+'.token')
        ca=RAM/(uid+'.crt')
        write(token,secret['bearer'])
        write(ca,secret['ca'])
        labels=dict(site=item['site'],device=item['device'],kind=item['kind'],katvero_service=uid)
        cfg['scrape_configs'].append(dict(job_name='kv_'+uid,scheme='https',follow_redirects=False,
            bearer_token_file=str(token),tls_config=dict(ca_file=str(ca)),
            static_configs=[dict(targets=[f"{item['ip']}:{item['port']}"],labels=labels)]))
    write(PLAN,cfg)
    for p in RAM.iterdir():
        if p.stem not in state.get('services',{}) or state['services'][p.stem]['status']!='verified':p.unlink()

def report(state,signals):
    result={}
    applied=PLAN.exists() and CONFIG.exists() and PLAN.read_bytes()==CONFIG.read_bytes()
    for uid,rec in state.get('services',{}).items():
        item=dict(rec)
        if rec['status']=='verified':
            health=(signals.get('ServiceHealth') or {}).get(uid)
            item['status']='applying' if not applied else 'waiting' if health is None else 'up' if health else 'down'
        result[uid]=item
    return result
