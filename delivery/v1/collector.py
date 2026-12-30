"""Single-customer publisher. The only optional writes are to the bundled log store."""
import ipaddress,ssl,hashlib,json,math,os,re,sqlite3,sys,tempfile,time
from pathlib import Path
from urllib import request,parse

sys.path.insert(0,str(Path(__file__).resolve().parent))
import connectors
ROOT=Path('/app')
OUT=Path('/mirror')
STATE=Path('/state')
CFG=json.loads(Path('/settings/config.json').read_text())
DEFAULTS=CFG.copy()
OPTIONS={}
TOKENS={}
def reload_settings():
    global CFG,OPTIONS,TOKENS
    data=json.loads(Path('/runtime/active.json' if os.getenv('KATVERO_VAULT_STATE')=='1' else '/settings/active.json').read_bytes())
    src=data['sources']
    CFG=DEFAULTS.copy()
    CFG['enrolled']=set(data.get('enrolled',[]))
    CFG['networks']=[ipaddress.IPv4Network(n) for n in data.get('networks',[])]
    CFG.update({k:src[k] for k in ('metrics','logs','alerts','model','selector') if src[k]})
    CFG['local']=DEFAULTS['local'] and not src['metrics']
    OPTIONS={}
    if data['smtp']:OPTIONS['smtp']=data['smtp']
    if data['akvorado']:OPTIONS['akvorado']=data['akvorado']
    TOKENS=data['keys']
    connectors.EXTRA_CA=data.get('flowCA')
    ctx=ssl.create_default_context()
    if data.get('sourceCA'):ctx.load_verify_locations(cadata=data['sourceCA'])
    if Path('/run/katvero-ca.pem').exists():ctx.load_verify_locations('/run/katvero-ca.pem')
    global http
    http=request.build_opener(request.ProxyHandler({}),request.HTTPSHandler(context=ctx),Direct())
http=request.build_opener(request.ProxyHandler({}),request.HTTPSHandler(context=connectors.trust()))
class Direct(request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None
http.add_handler(Direct())

def get(which,path,data=None):
    url=CFG[which].rstrip('/')+path
    headers={'Content-Type':'application/json'}
    if TOKENS.get(which):headers['Authorization']='Bearer '+TOKENS[which]
    req=request.Request(url,headers=headers,data=json.dumps(data).encode() if data else None)
    with http.open(req,timeout=5 if which!='model' else 20) as r:
        raw=r.read(4194305)
        if len(raw)>4194304:raise ValueError('large response')
        return json.loads(raw) if raw else {}

def publish(name,obj):
    tmp=OUT/('.'+name)
    tmp.write_text(json.dumps(obj,allow_nan=False))
    tmp.chmod(0o644)
    tmp.replace(OUT/name)

def digest(*parts):
    return hashlib.sha256(json.dumps(parts,sort_keys=True).encode()).hexdigest()[:20]

def query(expr):
    v=get('metrics','/api/v1/query?'+parse.urlencode({'query':expr}))
    if v['status']!='success' or v.get('isPartial') or v.get('warnings'):raise ValueError('partial')
    return v['data']['result']

def sources():
    rows={}
    for r in query('up'):
        m=r['metric']
        instance=m.get('instance','')
        if not instance:continue
        if instance.startswith("kvc:"):continue  # Edge intake publishes its own scoped logs.
        site=CFG['sites'].get(m.get('site',''),m.get('site') or 'primary')
        if site not in ('primary','drc'):raise ValueError('site mapping required')
        managed=m.get('katvero_service','') if CFG['local'] and m.get('job')=='kv_'+m.get('katvero_service','') else ''
        if managed and managed not in CFG['enrolled']:continue
        name=m.get('device') or m.get('host') or instance
        if len(name)>128 or not name.isprintable():raise ValueError('invalid name')
        key=digest(CFG['tenant'],site,instance,m.get('job',''),name)
        if key in rows:raise ValueError('ambiguous instance')
        rows[key]=dict(service=managed,ID=key,Name=name,Site=site,Up=float(r['value'][1])==1,instance=instance,
                       kind=m.get('kind') or ('windows' if 'windows' in m.get('job','') else 'server'),
                       job=m.get('job',''))
    if not rows or len(rows)>500:raise ValueError('inventory size')
    return rows

def logs(rows,now):
    if CFG['local']:
        streams=[dict(stream=dict(job='katvero',instance=x['instance'],site=x['Site']),
                      values=[[str(time.time_ns()),'scrape up' if x['Up'] else 'scrape down']]) for x in rows.values()]
        get('logs','/loki/api/v1/push',dict(streams=streams))
    q={'query':CFG['selector'],'start':str((now-900)*10**9),'end':str(time.time_ns()),'limit':500}
    result=get('logs','/loki/api/v1/query_range?'+parse.urlencode(q))
    return result['data']['result']

def match(rows,labels):
    names=[labels.get(k) for k in ('instance','device','host') if labels.get(k)]
    raw=labels.get('site','')
    site=CFG['sites'].get(raw,raw)
    hits=[k for k,x in rows.items() if (not site or x['Site']==site)
          and any(n in (x['instance'],x['Name']) for n in names)]
    return hits[0] if len(hits)==1 else None

def alarms(rows):
    if CFG.get('alerts'):
        src=get('alerts','/api/alertmanager/grafana/api/v2/alerts')
        return [(x['labels'],x['startsAt']) for x in src if x['status']['state']=='active']
    return [(x['metric'],'') for x in query('ALERTS{alertstate="firing"}')]

def advice(db,key,labels,now,enabled):
    if not enabled:return None
    saved=db.execute('select action,stamp from advice where id=?',(key,)).fetchone()
    if not saved:
        uid=labels.get('__alert_rule_uid__','')
        group='firewall' if uid=='windows_public_firewall_disabled' else 'storage' if uid=='powerstore_hardware_unhealthy' else 'delivery' if uid.startswith(('win_ch_','win_delivery_')) else 'availability'
        opts={'firewall':['check_profile','check_policy'],'storage':['check_array','check_port'],
              'delivery':['inspect','check_delivery'],'availability':['inspect','check_availability']}[group]
        prompt='Select the first diagnostic for '+group+' severity '+('critical' if labels.get('severity')=='critical' else 'warning')+'. A: '+opts[0]+' B: '+opts[1]+'. Answer A or B.'
        res=get('model','/v1/chat/completions',dict(model='local',temperature=0,max_tokens=4,grammar='root ::= "A" | "B"',messages=[dict(role='user',content=prompt)]))
        answer=res['choices'][0]['message']['content']
        if answer not in ('A','B'):return None
        saved=(opts[int(answer=='B')],now)
        with db:db.execute('insert or replace into advice values(?,?,?)',(key,*saved))
    return dict(Case=key,Action=saved[0],Analyzed=saved[1],Checked=now,Members=1)

def collect(db):
    now=int(time.time())
    state=dict(At=now,Metrics=False,Alerts=False,Logs=False,Model=False,Candidates=[])
    try:rows=sources()
    except Exception as e:
        publish('connections.json',state)
        print('metrics unavailable',type(e).__name__,flush=True)
        return
    state['Metrics']=True
    sel=Path('/selection/selected.json')
    selected=set(json.loads(sel.read_bytes())) if sel.exists() else set(rows)
    state['ServiceHealth']={x['service']:x['Up'] for x in rows.values() if x['service']}
    selected.update(k for k,x in rows.items() if x['service'])
    def network(instance):
        try:address=ipaddress.IPv4Address(instance.split(':')[0])
        except ValueError:return ''
        return next((str(n) for n in CFG.get('networks',[]) if address in n),'')
    state['Candidates']=[dict(Network=network(x['instance']),ID=k,Name=x['Name'],Site=x['Site'],Up=x['Up'],Selected=k in selected) for k,x in rows.items()]
    visible={k:x for k,x in rows.items() if k in selected}
    try:
        entries=logs(visible,now)
        state['Logs']=True
        state['Discovery']=connectors.discovery(entries,CFG.get('networks',[]))
        known={x['instance'].split(':')[0] for x in rows.values()}
        for r in state['Discovery']:r['known']=r['ip'] in known
    except Exception:entries=[]
    try:
        alerts=alarms(rows)
        state['Alerts']=True
    except Exception:alerts=[]
    if CFG.get('model'):
        try:state['Model']=get('model','/health').get('status')=='ok'
        except Exception:pass
    cards={}
    with db:
        db.execute('delete from series where at<?',(now-3600,))
        for k,x in visible.items():
            db.execute('insert or replace into series values(?,?,?)',(k,now,int(x['Up'])))
            db.execute('insert or ignore into first values(?,?)',(k,now))
            series=[dict(At=a,Value=v) for a,v in db.execute('select at,value from series where id=? order by at desc limit 61',(k,))][::-1]
            cards[k]=dict(ID=k,Site=x['Site'],At=now,Minutes=0,FlowEnd=0,Series={'Up (0/1)':series},Logs=[],Alerts=[],Edges=[],
                          Sources=dict(metrics=True,logs=state['Logs'],alerts=state['Alerts'],flows=False,ai=state['Model']))
    if 'akvorado' in OPTIONS:
        state['Akvorado']=False
        try:
            state['Edges']=connectors.flows(OPTIONS['akvorado'],TOKENS['akvorado'],visible,cards,now)
            state['Akvorado']=True
        except Exception:pass
    publish('connections.json',state)
    for e in entries:
        key=match(rows,e['stream'])
        if key not in cards:continue
        for ts,_ in e['values']:
            if len(cards[key]['Logs'])<12:
                cards[key]['Logs'].append(dict(At=int(ts)//10**9,Channel='Loki',Level='unknown',Code='event'))
    events=[(match(rows,l),l,t) for l,t in alerts]
    for k,x in visible.items():
        if not x['Up']:
            events.append((k,dict(alertname='Exporter unavailable',severity='critical'),''))
    notices=[]
    try:
        report=json.loads(Path('/settings/missing.json').read_bytes())
        if 0<=now-report['at']<45:
            for event,label in [('targets','İzleme hedefleri dosyası'),('heading','Müşteri başlığı')]:
                if event not in report['events']:continue
                key=digest('local',event)
                episode.add(key)
                db.execute('insert or ignore into episodes values(?,?)',(key,now))
                opened=db.execute('select at from episodes where id=?',(key,)).fetchone()[0]
                notices.append((key,digest(key,opened),'Katvero',label+' eksik · Kayıtlı ayarlardan yeniden oluşturun',None))
    except (OSError,ValueError,KeyError):pass
    episode=set()
    budget=time.monotonic()+3
    for k,l,start in events:
        if k not in cards:continue
        case=digest(k,l,start)
        episode.add(case)
        db.execute('insert or ignore into episodes values(?,?)',(case,now))
        stamp=db.execute('select at from episodes where id=?',(case,)).fetchone()[0]
        aid=digest(case,stamp)
        try:ai=advice(db,aid,l,now,state['Model'] and (time.monotonic()<budget or db.execute('select 1 from advice where id=?',(aid,)).fetchone()))
        except Exception:ai=None
        if 'smtp' in OPTIONS:
            device=visible[k]['Name']
            family=l.get('__alert_rule_uid__') or l.get('alertname','Alert')
            group=digest(CFG['tenant'],visible[k]['Site'],device,family)
            notices.append((group,aid,device,l.get('alertname','Alert')[:180],(ai or {}).get('Action')))
        if len(cards[k]['Alerts'])>=20:continue
        cards[k]['Alerts'].append(dict(Name=l.get('alertname','Alert')[:180],Severity=l.get('severity','warning')[:20],At=stamp,State='active',AI=ai))
    if state['Alerts']:
        db.executemany('delete from episodes where id=?',[(x,) for x, in db.execute('select id from episodes') if x not in episode])
    db.commit()
    if 'smtp' in OPTIONS:
        with maildb:
            connectors.schema(maildb)
            for item in notices:connectors.enqueue(maildb,*item,now,OPTIONS['smtp'].get('window',60))
            if state['Alerts']:
                maildb.execute("UPDATE notice SET state='inactive' WHERE state='pending' AND seen<?",(now,))
    tmp=OUT/'next.db'
    tmp.unlink(missing_ok=True)
    dest=sqlite3.connect(tmp)
    with dest:
        dest.executescript('CREATE TABLE katvero_owner(id INTEGER PRIMARY KEY,org INTEGER); INSERT INTO katvero_owner VALUES(1,1); CREATE TABLE katvero_assets(id TEXT PRIMARY KEY,site,name,kind,sources,review,first_seen,last_seen);')
        for key,x in visible.items():
            first=db.execute('select at from first where id=?',(key,)).fetchone()[0]
            dest.execute('insert into katvero_assets values(?,?,?,?,?,?,?,?)',(key,x['Site'],x['Name'],x['kind'],'metrics','',first,now))
    dest.close()
    tmp.chmod(0o644)
    publish('org-1.cards.json',dict(Org=1,Revision=now,At=now,Cards=cards))
    tmp.replace(OUT/'org-1.assets.db')

if __name__=='__main__':
    maildb=sqlite3.connect('/dispatch/notices.db',timeout=10)
    db=sqlite3.connect(STATE/'memory.db')
    db.executescript('create table if not exists first(id primary key,at);create table if not exists series(id,at,value,primary key(id,at));create table if not exists episodes(id primary key,at);create table if not exists advice(id primary key,action,stamp);')
    while True:
        try:reload_settings();collect(db)
        except Exception as exc:print('collection incomplete',type(exc).__name__,flush=True)
        time.sleep(7)
