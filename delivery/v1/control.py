"""Katvero management plane. Only the Katvero API shares this local socket."""
import secrets,re,sys,os,ssl,socket,socketserver,http.server,sqlite3,time,json,tomllib,copy,ipaddress,smtplib
from pathlib import Path
from urllib.parse import urlsplit
sys.path.insert(0,str(Path(__file__).resolve().parent))
import connectors as co
SECURE=os.getenv('KATVERO_VAULT_STATE')=='1'
if SECURE:
    from discovery import catalog,secrets_store

def store_state(doc):
    if SECURE:secrets_store.save(HOME,doc)
    else:write(HOME/'state.json',doc)

os.umask(0o077)
HOME=Path('/control')
NAMES=('smtp','ad','vault','akvorado','sources')
SOURCES=('metrics','logs','alerts','model')
def read(p):return json.loads(p.read_bytes())
def write(p,value):
    raw=value if isinstance(value,str) else json.dumps(value,ensure_ascii=False)
    if p.exists() and p.read_text()==raw:return False
    tmp=p.with_suffix('.pending')
    tmp.write_text(raw)
    os.replace(tmp,p)
    return True

class Deny(Exception):pass
def need(v,why='invalid'):
    if not v:raise Deny(why)

def endpoint(address):
    u=urlsplit(address)
    need(u.scheme=='https' and co.host(u.hostname) and not u.username and not u.password and not u.query and not u.fragment and u.port!=0)
    return u.hostname

def permitted(name):
    need(co.host(name))
    for a in socket.getaddrinfo(name,None,type=socket.SOCK_STREAM):
        ip=ipaddress.ip_address(a[4][0])
        need(not (ip.is_link_local or ip.is_loopback or ip.is_multicast or ip.is_unspecified),'address')

def ldap_probe(c,secret):
    # Single LDAPS service bind. No directory enumeration.
    def tlv(tag,b):
        size=len(b)
        return bytes([tag])+(bytes([size]) if size<128 else b'\x82'+size.to_bytes(2,'big'))+b
    bind=tlv(0x60,b'\x02\x01\x03'+tlv(4,c['bind_dn'].encode())+tlv(128,secret.encode()))
    with socket.create_connection((c['host'],c.get('port',636)),timeout=5) as s:
        with co.trust().wrap_socket(s,server_hostname=c['host']) as tls:
            tls.sendall(tlv(48,b'\x02\x01\x01'+bind))
            def take(n):
                b=b''
                while len(b)<n:
                    chunk=tls.recv(n-len(b))
                    need(chunk,'connection')
                    b+=chunk
                return b
            def size(tag):
                need(take(1)==bytes([tag]),'connection')
                n=take(1)[0]
                need(n<131 and n!=128,'connection')
                return n if n<128 else int.from_bytes(take(n-128),'big')
            size(48)
            need(take(3)==b'\x02\x01\x01','connection')
            size(97)
            need(take(3)==b'\x0a\x01\x00','connection')

def probe(name,c,secret):
    if name in ('smtp','ad'):
        permitted(c['host'])
        if name=='ad':return ldap_probe(c,secret)
        with smtplib.SMTP(c['host'],c.get('port',587),timeout=5) as server:
            server.starttls(context=co.trust())
            if c.get('user'):server.login(c['user'],secret)
            need(server.noop()[0]==250,'connection')
    elif name=='akvorado':
        permitted(endpoint(c['url']))
        co.flows(c,secret,{}, {},int(time.time()))
    elif name=='sources':
        for k,suffix in zip(SOURCES,('/api/v1/query?query=up','/loki/api/v1/labels','/api/alertmanager/grafana/api/v2/alerts','/health')):
            if not c[k]:continue
            permitted(endpoint(c[k]))
            token=secret.get(k)
            b=co.fetch(c[k].rstrip('/')+suffix,{'Authorization':'Bearer '+token} if token else {})
            if k=='metrics':need(b['status']=='success' and b['data']['result'],'connection')
            elif k=='logs':need(b['status']=='success','connection')
            elif k=='model':need(b['status']=='ok','connection')
            else:need(isinstance(b,list),'connection')

def getvault(v,token):
    need(co.text(token),'token')
    permitted(endpoint(v['url']))
    data=co.fetch(v['url'].rstrip('/')+'/v1/'+v['mount']+'/data/'+v['path'],{'X-Vault-Token':token})['data']['data']
    result={k:data[f] for k,f in v['fields'].items()}
    need(all(co.text(x) for k,x in result.items() if k not in ('discovery','intake')),'token')
    if 'discovery' in result:catalog.registry(result['discovery'],LIVE.get('customer'))
    if 'intake' in result:
        import tempfile
        tls=result['intake']
        need(set(tls)=={'server.key','server.crt','clients.pem'})
        with tempfile.TemporaryDirectory(dir='/intake') as folder:
            for field,pem in tls.items():write(Path(folder)/field,pem)
            ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_verify_locations(cafile=str(Path(folder)/'clients.pem'))
            ctx.load_cert_chain(Path(folder)/'server.crt',Path(folder)/'server.key')
    return result

def prepare(cur,q):
    k=q['name']
    need(k in NAMES)
    state=copy.deepcopy(cur)
    cfg=state['cfg']
    keys=state['keys']
    old=cfg.get(k,{})
    cas=state.setdefault('ca',{})
    pem=q.get('ca')
    if pem:
        need(isinstance(pem,str) and len(pem)<32768 and re.fullmatch(r'(?:\s*-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\s]+-----END CERTIFICATE-----\s*)+',pem),'cert')
        ssl.create_default_context(cadata=pem)
        cas[k]=pem
    if q.get('resetCA'):cas.pop(k,None)
    ca_changed=cas.get(k)!=cur.get('ca',{}).get(k)
    val=q.get('value')
    if k=='ad':need(not state['external'],'external')
    if val is None:
        need(k!='sources')
        cas.pop(k,None)
        if k=='ad':state['readers']=[]
        cfg.pop(k,None)
        keys.pop(k,None)
        if k=='vault':state['linked']=[];keys.pop('intake',None)
        elif k in state['linked']:state['linked'].remove(k)
        return state
    need(isinstance(val,dict))
    cfg[k]=val
    if k=='sources':
        need(set(val)==set(SOURCES)|{'workspace','selector','targets'})
        need(co.text(val['workspace']) and 1<=len(val['workspace'].strip())<=64)
        need(co.text(val['selector']) and val['selector'].startswith('{') and len(val['selector'])<500)
        need(bool(val['metrics'])==bool(val['logs']))
        need(isinstance(val['targets'],list) and len(val['targets'])<=100 and not (val['metrics'] and val['targets']))
        if SECURE:need(not val['targets'],'scope')
        for t in val['targets']:
            need(set(t)=={'address','site'} and t['site'] in ('primary','drc'))
            host,port=t['address'].split(':')
            need(co.host(host) and port.isdigit() and 0<int(port)<65536)
            if t not in old.get('targets',[]):permitted(host)
        for src in SOURCES:
            if val[src]:endpoint(val[src])
            token=q.get('tokens',{}).get(src)
            if token:
                need(co.text(token) and val[src])
                keys[src]=token
            elif old.get(src)!=val[src] or ca_changed:keys.pop(src,None)
        return state
    co.validate({k:val})
    if k=='vault':
        need(set(val['fields'])<=({'smtp','ad','akvorado','discovery','intake'} if SECURE else {'smtp','ad','akvorado'}))
        return state
    if k=='ad':
        readers=q.get('readers',state.get('readers',[]))
        need(isinstance(readers,list) and len(readers)<=100 and all(re.fullmatch(r'[a-zA-Z0-9_@.+-]{1,100}',x) for x in readers))
        state['readers']=readers
    use=q.get('useVault',False)
    if use and ca_changed:need(q.get('token'),'token')
    if use:need(k in cfg.get('vault',{}).get('fields',{}),'vault')
    pw=q.get('secret')
    if k=='smtp' and not val.get('user'):
        keys.pop(k,None)
        use=False
    elif not use:
        if pw:
            need(co.text(pw) and pw==pw.strip())
            keys[k]=pw
        else:
            need(not ca_changed and keys.get(k) and all(old.get(n)==val.get(n) for n in ('url','host','port','user','bind_dn')),'secret')
    if not use and k in state['linked']:state['linked'].remove(k)
    if use and k not in state['linked']:state['linked'].append(k)
    return state

def test(state,k,q):
    cfg,keys=state['cfg'],state['keys']
    if k not in cfg:return
    co.EXTRA_CA=state.get('ca',{}).get(k)
    if k=='vault':
        v=cfg[k]
        result=getvault(v,q.get('token'))
        if 'intake' in result:keys['intake']=result['intake']
        else:keys.pop('intake',None)
        need(set(state['linked'])<=set(result),'vault')
        for n in state['linked']:
            if n in cfg:
                co.EXTRA_CA=state.get('ca',{}).get(n)
                probe(n,cfg[n],result[n])
                keys[n]=result[n]
        return
    if k in state['linked']:
        old=LIVE['cfg'].get(k,{})
        if q.get('token'):
            co.EXTRA_CA=state.get('ca',{}).get('vault')
            keys[k]=getvault(cfg['vault'],q['token'])[k]
            co.EXTRA_CA=state.get('ca',{}).get(k)
        else:need(keys.get(k) and all(old.get(n)==cfg[k].get(n) for n in ('url','host','port','user','bind_dn')),'token')
    if k=='ad':co.ldap(cfg[k],keys[k],state['org'],False)
    probe(k,cfg[k],keys if k=='sources' else keys.get(k))

def managed_files(s):
    src=s['cfg'].get('sources',{})
    if not src:return {}
    targets=[dict(targets=[t['address']],labels=dict(site=t['site'],kind='server')) for t in src['targets']]
    return {'targets':(Path('/targets/katvero.json'),targets),'heading':(Path('/api-access/workspace'),src['workspace'])}

def missing(s):
    return [k for k,(p,_) in managed_files(s).items() if not p.exists() and not p.is_symlink()]

def project(s,apply=(),initial=False):
    c=s['cfg'];keys=s['keys']
    if SECURE:
        catalog.render(s,write)
        folder=Path('/intake')
        tls=keys.get('intake') if 'intake' in c.get('vault',{}).get('fields',{}) else None
        if tls:
            for key,pem in tls.items():write(folder/key,pem)
        else:
            for key in ['server.key','server.crt','clients.pem']:(folder/key).unlink(missing_ok=True)
        write(folder/'scope',s.get('customer',{}).get('networks',[]) if tls else [])
    ldap=co.ldap(c['ad'],keys['ad'],s['org'],Path('/run/katvero-ca.pem').exists()) if 'ad' in c else ''
    ca=s.get('ca',{})
    changed=write(Path('/auth/ldap.pem'),ca.get('ad',''))
    if ca.get('ad'):
        ldap=co.ldap(c['ad'],keys['ad'],s['org'],True).replace('/run/katvero-ca.pem','/run/katvero-auth/ldap.pem')
    write(Path('/api-access/readers.json'),s.get('readers',[]))
    if write(Path('/auth/ldap.toml'),ldap) or changed:write(Path('/auth/revision'),str(time.time_ns()))
    src=c['sources']
    for event,(path,value) in managed_files(s).items():
        if initial or event in apply:write(path,value)
    write(Path('/runtime/active.json' if SECURE else '/settings/active.json'),dict(enrolled=[uid for uid,r in s.get('services',{}).items() if r['status']=='verified'],networks=s.get('customer',{}).get('networks',[]),sourceCA=ca.get('sources'),flowCA=ca.get('akvorado'),sources=src,keys={k:keys[k] for k in (*SOURCES,'akvorado') if k in keys},smtp={'window':c['smtp'].get('window',60)} if 'smtp' in c else None,akvorado=c.get('akvorado')))
    write(Path('/mail/active.json'),dict(review=os.getenv('KATVERO_UI'),ca=ca.get('smtp'),config=c.get('smtp'),secret=keys.get('smtp')))

def customer_record(value, previous, actor):
    need(isinstance(value,dict) and set(value)=={'name','networks'})
    label=value['name']
    need(co.text(label) and 1<=len(label.strip())<=64 and label.isprintable())
    need(not previous or previous['name']==label.strip())
    need(isinstance(value['networks'],list) and len(value['networks'])<=64)
    private=[ipaddress.IPv4Network(s) for s in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16')]
    nets=[]
    for cidr in value['networks']:
        need(isinstance(cidr,str) and '/' in cidr)
        try: net=ipaddress.IPv4Network(cidr)
        except ValueError:raise Deny('invalid') from None
        need(any(net.subnet_of(r) for r in private) and not any(net.overlaps(r) for r in nets))
        nets.append(net)
    record=previous or dict(id=secrets.token_hex(16),name=label.strip(),created=int(time.time()),owner=actor)
    return dict(record,networks=list(map(str,nets)))

def public():
    queue={}
    try:
        with sqlite3.connect('file:/dispatch/notices.db?mode=ro',uri=True) as db:
            queue=dict(db.execute('select state,count(*) from notice group by state'))
    except sqlite3.Error:pass
    status={}
    try:
        s=read(Path('/mirror/connections.json'))
        if time.time()-s['At']<90:status={k:s.get(k) for k in ['Akvorado','Edges','Metrics','Logs','Alerts','Model','At','Discovery','ServiceHealth']}
    except Exception:pass
    return dict(vaultState=SECURE,services=catalog.report(LIVE,status) if SECURE else {},policies=LIVE.get('policies',{}),missing=missing(LIVE),customer=LIVE.get("customer"),cas=list(LIVE.get('ca',{})),readers=LIVE.get('readers',[]),revision=REV,cfg=LIVE['cfg'],linked=LIVE['linked'],stored=list(LIVE['keys']),external=LIVE['external'],
                completed=LIVE['completed'],history=HISTORY,mail=FLAG.exists(),queue=queue,signals=status,undo=PREV is not None)

def change(q,actor):
    global LIVE,REV,PREV,HISTORY
    need(type(q.get('revision'))==int and q['revision']==REV,'stale')
    kind=q['action']
    name=q.get('name','')
    nxt=copy.deepcopy(LIVE)
    apply=[]
    if kind in ('discover','enroll','withdraw','importCatalog'):
        need(SECURE and LIVE.get('customer') and not LIVE['cfg']['sources']['metrics'])
        name='discovery'
        try:
            if kind=='discover':
                co.EXTRA_CA=LIVE.get('ca',{}).get('vault')
                q['catalog']=getvault(LIVE['cfg']['vault'],q.get('token'))['discovery']
            if kind=='importCatalog':
                q=dict(action='discover',catalog=q['value']['catalog'])
            catalog.process(nxt,q,actor)
        except Deny:raise
        except Exception:raise Deny('discovery') from None
    elif kind in ('automatic','manual','repair'):
        need(LIVE.get('customer') and name in managed_files(LIVE))
        if kind=='repair':
            need(name in missing(LIVE),'stale')
            apply=[name]
        else:
            nxt.setdefault('policies',{})[name]=kind=='automatic'
    elif kind=='customer':
        if not LIVE.get('customer'):apply=['heading']
        name='customer'
        nxt['customer']=customer_record(q['value'],LIVE.get('customer'),actor)
        nxt['cfg']['sources']['workspace']=nxt['customer']['name']
    elif kind in ('test','save'):
        nxt=prepare(LIVE,q)
        if LIVE.get('customer'):need(nxt['cfg']['sources']['workspace']==LIVE['customer']['name'])
        if kind=='test':need(name in nxt['cfg'])
        if name=='vault' and LIVE['external'] and 'ad' in LIVE['linked']:raise Deny('external')
        try:test(nxt,name,q)
        except Deny:raise
        except Exception:raise Deny('connection') from None
        if kind=='test':return
        if name=='sources' and nxt['cfg']['sources']['targets']!=LIVE['cfg']['sources']['targets']:apply=['targets']
    elif kind=='finish':
        need(LIVE.get('customer'))
        need(Path('/selection/selected.json').is_file(),'selection')
        nxt['completed']=True
        name='sources'
    elif kind=='undo':
        need(PREV is not None)
        if LIVE['external']:need(PREV['cfg'].get('ad')==LIVE['cfg'].get('ad') and PREV['keys'].get('ad')==LIVE['keys'].get('ad'),'external')
        nxt=copy.deepcopy(PREV)
        if SECURE:nxt['keys']['grafanaKey']=LIVE['keys']['grafanaKey']
        nxt['initialized']=True
        nxt['services']=LIVE.get('services',{})
        nxt['keys'].update({k:v for k,v in LIVE['keys'].items() if k.startswith('service-')})
        for key in list(nxt['keys']):
            if key.startswith('service-') and key not in LIVE['keys']:del nxt['keys'][key]
        nxt['policies']=LIVE.get('policies',{})
        if managed_files(nxt).get('targets')!=managed_files(LIVE).get('targets'):apply=['targets']
        nxt['completed']=LIVE['completed']
        if LIVE.get('customer'):
            nxt['customer']=LIVE['customer']
            nxt['cfg']['sources']['workspace']=LIVE['customer']['name']
        name='all'
    elif kind in ('pause','send'):
        need('smtp' in LIVE['cfg'])
        if kind=='send':
            co.EXTRA_CA=LIVE.get('ca',{}).get('smtp')
            try:probe('smtp',LIVE['cfg']['smtp'],LIVE['keys'].get('smtp'))
            except Exception:raise Deny('connection') from None
        name='smtp'
    else:raise Deny('invalid')
    if LIVE.get('services') and kind not in ('discover','withdraw','enroll','importCatalog'):
        need(nxt.get('customer')==LIVE['customer'] and nxt['cfg'].get('vault')==LIVE['cfg'].get('vault')
             and not nxt['cfg']['sources']['metrics'] and nxt.get('ca',{}).get('vault')==LIVE.get('ca',{}).get('vault'),'scope')
    if name in ('all','smtp','vault','sources'):FLAG.unlink(missing_ok=True)
    prev=LIVE if kind in ('undo','save') else PREV
    event=dict(actor=actor,action=kind,name=name,at=int(time.time()))
    if kind in ('enroll','withdraw'):
        item=(nxt if kind=='enroll' else LIVE)['services'][q['id']]
        event.update(device=item['device'],profile=item['profile'],result=item['status'] if kind=='enroll' else 'removed')
    history=[event]+HISTORY[:29]
    try:
        project(nxt,apply)
        if kind=='repair':need(name not in missing(nxt))
        store_state(dict(current=nxt,previous=prev,revision=REV+1,history=history))
    except Exception:
        project(LIVE,apply if kind!="repair" else [])
        raise
    LIVE,PREV,HISTORY,REV=nxt,prev,history,REV+1
    if kind=='send':write(FLAG,'1')

FLAG=Path('/dispatch/mail.enabled')
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def serve(self):
        try:
            need(self.path=='/config')
            if self.command=='POST':
                size=int(self.headers.get('Content-Length',0))
                need(0<size<=65536)
                change(json.loads(self.rfile.read(size)),self.headers['X-Operator'])
            code,reply=200,public()
        except Deny as e:code,reply=409,dict(error=str(e))
        except Exception as exc:
            import traceback
            print('Setup request failed',type(exc).__name__,[(f.name,f.lineno) for f in traceback.extract_tb(exc.__traceback__)[-4:]],flush=True)
            code,reply=400,dict(error='invalid')
        self.send_response(code)
        self.end_headers()
        self.wfile.write(json.dumps(reply).encode())
    do_GET=do_POST=serve

class LocalServer(socketserver.UnixStreamServer):
    next_check=0
    def service_actions(self):
        if time.monotonic()<self.next_check:return
        self.next_check=time.monotonic()+15
        try:
            write(Path('/settings/missing.json'),dict(at=int(time.time()),events=missing(LIVE)))
            for event in missing(LIVE):
                if LIVE.get('policies',{}).get(event) is not True:continue
                if any(item['name']==event and item['action']=='repair' and item['at']>time.time()-3600 for item in HISTORY):continue
                change(dict(revision=REV,action='repair',name=event),'Katvero · auto')
        except Exception:print('Local repair failed',flush=True)

if __name__=='__main__':
    if SECURE:
        for attempt in range(30):
            try:
                record=secrets_store.load(HOME)
                break
            except (OSError,RuntimeError):time.sleep(2)
        else:raise SystemExit('Vault unavailable')
    else:record=read(HOME/'state.json')
    LIVE,PREV,REV,HISTORY=[record[k] for k in ('current','previous','revision','history')]
    if SECURE:
        if 'grafanaKey' not in LIVE['keys']:
            LIVE['keys']['grafanaKey']=secrets.token_hex(32)
            store_state(record)
        import hmac
        key=LIVE['keys']['grafanaKey']
        service_key=hmac.digest(key.encode(),b'katvero-api/org/1/v1','sha256').hex()
        if Path('/alert-config').is_dir():
            hook=hmac.digest(service_key.encode(),b"katvero/advice/v1","sha256").hex()
            write(Path('/alert-config/katvero.yaml'),dict(apiVersion=1,contactPoints=[dict(orgId=1,name='Katvero AI',receivers=[dict(uid='katvero_ai15',type='webhook',disableResolveMessage=False,settings=dict(url='http://katvero-api:8091/v1/advice',httpMethod='POST',authorization_scheme='Bearer',authorization_credentials=hook))])]))
        write(Path('/api-access/service-key'),service_key)
        write(Path('/plugin-config/app.yaml'),dict(apiVersion=1,apps=[dict(
            type='katvero-signalbrief-app',org_id=1,disabled=False,pinned=True,
            jsonData={},secureJsonData=dict(serviceKey=service_key))]))
        write(Path('/auth/grafana-key'),key)
    first=not LIVE.get('initialized')
    project(LIVE,initial=first,apply=['heading'] if SECURE else [])
    if first:
        LIVE['initialized']=True
        store_state(record)
    path=Path('/tmp/control.sock')
    path.unlink(missing_ok=True)
    with LocalServer(str(path),Handler) as server:
        path.chmod(0o600)
        server.serve_forever()
