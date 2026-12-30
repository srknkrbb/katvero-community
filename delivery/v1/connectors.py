"""Optional adapters. No customer defaults or writable device clients."""
import ipaddress, json, os, re, ssl, time, smtplib, sqlite3, hashlib
from email.message import EmailMessage
from pathlib import Path
from urllib import request,parse

def check(ok):
    if not ok:raise ValueError('integration configuration')

def text(s):
    return isinstance(s,str) and 0<len(s)<=1024 and s.isprintable()

def host(s):
    return text(s) and re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}',s)

def validate(i):
    spec={'smtp':('host sender recipient','port user window'),
          'ad':('host bind_dn base_dn groups','port'),
          'vault':('url mount path fields',''),
          'akvorado':('url user table','minutes aliases')}
    check(isinstance(i,dict) and i.keys()<=spec.keys())
    for name,c in i.items():
        req,opt=spec[name]
        check(isinstance(c,dict) and set(req.split())<=c.keys()<=set((req+' '+opt).split()))
        if 'host' in c:check(host(c['host']))
        if 'port' in c:check(type(c['port'])==int and 1<=c['port']<=65535)
        if 'url' in c:
            u=parse.urlsplit(c['url'])
            check(text(c['url']) and u.scheme=='https' and host(u.hostname) and not u.username and not u.password and not u.query and not u.fragment and u.path in ('','/') and u.port!=0)
        if 'user' in c:check(text(c['user']))
        if name=='smtp':
            for k in ['sender','recipient']:check(re.fullmatch(r'[a-zA-Z0-9_+.-]+@[a-zA-Z0-9.-]+',c[k]))
            check(type(c.get('window',60))==int and 10<=c.get('window',60)<=900)
        if name=='ad':
            check(text(c['bind_dn']) and text(c['base_dn']) and isinstance(c['groups'],dict) and c['groups'])
            check(all(role in ['Admin','Editor','Viewer'] and text(dn) and dn.lower().startswith('cn=') for role,dn in c['groups'].items()))
            check(len(set(x.lower() for x in c['groups'].values()))==len(c['groups']))
        if name=='akvorado':
            check(re.fullmatch(r'[A-Za-z_]\w*\.[A-Za-z_]\w*',c['table']))
            check(type(c.get('minutes',5))==int and 1<=c.get('minutes',5)<=30)
            for ip,label in c.get('aliases',{}).items():check(str(ipaddress.ip_address(ip))==ip and text(label))
        if name=='vault':
            check(all(re.fullmatch('[A-Za-z0-9_-]+',x) for x in [c['mount'],*c['path'].split('/')]))
            check(isinstance(c['fields'],dict) and c['fields'] and all(text(x) for x in c['fields'].values()))

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None

EXTRA_CA=None
def trust():
    ctx=ssl.create_default_context()
    if EXTRA_CA:ctx.load_verify_locations(cadata=EXTRA_CA)
    if os.getenv('KATVERO_CA_FILE'):ctx.load_verify_locations(os.environ['KATVERO_CA_FILE'])
    if Path('/run/katvero-ca.pem').is_file():ctx.load_verify_locations('/run/katvero-ca.pem')
    return ctx

def fetch(url,headers,body=None):
    with request.build_opener(request.ProxyHandler({}),request.HTTPSHandler(context=trust()),NoRedirect()).open(request.Request(url,headers=headers,data=body),timeout=6) as r:
        b=r.read(4194305)
        check(len(b)<=4194304)
        return json.loads(b)

def resolve(i):
    needs={n for n in ('ad','akvorado','smtp') if n in i and (n!='smtp' or i[n].get('user'))}
    v=i.get('vault')
    fields=v['fields'] if v else {}
    check(set(fields)<=needs)
    data={}
    if v:
        token=os.environ['KATVERO_VAULT_TOKEN']
        check(text(token))
        data=fetch(v['url'].rstrip('/')+'/v1/'+v['mount']+'/data/'+v['path'],{'X-Vault-Token':token})['data']['data']
    result={}
    for n in needs:
        value=data[fields[n]] if n in fields else os.environ['KATVERO_'+n.upper()+'_PASSWORD']
        check(text(value) and value.strip()==value)
        result[n]=value
    return result

def ldap(c,pw,org,ca=False):
    q=lambda s:json.dumps(s,ensure_ascii=False)
    # Grafana expands dollar-prefixed references in LDAP configuration.
    check(all('$' not in x for x in [pw,c['bind_dn'],c['base_dn'],*c['groups'].values()]))
    conf=f'''[[servers]]
host = {q(c["host"])}
port = {c.get("port",636)}
use_ssl = true
start_tls = false
ssl_skip_verify = false
bind_dn = {q(c["bind_dn"])}
bind_password = {q(pw)}
search_filter = "(&(objectCategory=person)(objectClass=user)(sAMAccountName=%s))"
search_base_dns = [{q(c["base_dn"])}]
[servers.attributes]
name = "givenName"
surname = "sn"
username = "sAMAccountName"
member_of = "memberOf"
email = "mail"
'''
    if ca:conf=conf.replace('[servers.attributes]','root_ca_cert = "/run/katvero-ca.pem"\n[servers.attributes]')
    for role in ('Admin','Editor','Viewer'):
        if role in c['groups']:
            conf+=f'[[servers.group_mappings]]\ngroup_dn = {q(c["groups"][role])}\norg_role = "{role}"\norg_id = {org}\ngrafana_admin = false\n'
    return conf

def flows(c,key,rows,cards,now):
    minutes=c.get('minutes',5)
    sql=f"""SELECT toString(SrcAddr) AS src,toString(DstAddr) AS dst,
    Proto AS proto,DstPort AS port,sum(Bytes) AS volume,toUnixTimestamp(max(TimeReceived)) AS last_seen
    FROM {c['table']} WHERE TimeReceived >= now() - INTERVAL {minutes} MINUTE
    AND TimeReceived <= now() AND Proto IN (6,17) AND DstPort>0
    GROUP BY SrcAddr,DstAddr,Proto,DstPort ORDER BY volume DESC LIMIT 5000 FORMAT JSON"""
    data=fetch(c['url'].rstrip('/')+'/?readonly=1&max_threads=2&max_execution_time=5&max_result_bytes=4000000',
               {'X-ClickHouse-User':c['user'],'X-ClickHouse-Key':key},sql.encode())
    check('exception' not in data and isinstance(data['data'],list))
    aliases=c.get('aliases',{})
    def peer(raw):
        ip=ipaddress.ip_address(raw)
        addr=str(getattr(ip,'ipv4_mapped',None) or ip)
        label=aliases.get(addr,addr)
        hits=[k for k,v in rows.items() if label in (v['Name'],v['instance'],v['instance'].rsplit(':',1)[0].strip('[]'))]
        return hits[0] if len(hits)==1 else None
    edges={k:[] for k in cards}
    for r in data['data']:
        a,b=peer(r['src']),peer(r['dst'])
        if a==b or a not in cards or b not in cards:continue
        size,port=int(r['volume']),int(r['port'])
        check(0<=size<2**63 and 0<port<65536 and now-minutes*60-10<=int(r['last_seen'])<=now+10)
        for k,p,direction in [(a,b,'out'),(b,a,'in')]:
            if len(edges[k])<16:
                edges[k].append(dict(Peer=p,Direction=direction,Sensor='Akvorado',Observation='flow',Proto={6:'TCP',17:'UDP'}[int(r['proto'])],Port=port,Bytes=size))
    for k,card in cards.items():
        card.update(Edges=edges[k],Minutes=minutes,FlowEnd=now)
        card['Sources']['flows']=True
    return sum(map(len,edges.values()))

TIPS={'check_policy':'Etkin ilke ve yerel ayarları karşılaştırın.',
      'check_profile':'Etkin güvenlik duvarı profilini doğrulayın.',
      'check_array':'Depolama olaylarını ve sayaç artışlarını karşılaştırın.',
      'check_port':'Port sayaçlarını ve optik seviyeleri inceleyin.',
      'check_delivery':'Kaynak olay zamanını, Alloy kuyruğunu ve Loki alımını karşılaştırın.',
      'inspect':'Alarm anındaki metrik ve günlükleri karşılaştırın.',
      'check_availability':'Son ölçümü, erişimi ve exporter sağlığını kontrol edin.'}

def discovery(entries,networks):
    """Aggregate existing structured Loki events only. Never retain log bodies."""
    devices={}
    for row in entries:
        labels=row.get('stream',{})
        raw=labels.get('device_ip') or labels.get('instance','').split(':')[0]
        try:addr=ipaddress.IPv4Address(raw)
        except ValueError:continue
        if not any(addr in n for n in networks):continue
        failed=labels.get('event_id')=='4625' or labels.get('event')=='authentication_failure'
        for item in row.get('values',[]):
            try:stamp=int(item[0])//10**9
            except (IndexError,TypeError,ValueError):continue
            if not 0<stamp<4102444800:continue
            r=devices.setdefault(str(addr),dict(ip=str(addr),failed=0,last=0))
            service=labels.get('service_name','')
            if re.fullmatch('[A-Za-z0-9_.-]{1,40}',service):
                services=r.setdefault('services',[])
                if service not in services and len(services)<8:services.append(service)
            r['last']=max(r['last'],stamp)
            if failed:r['failed']+=1
    return sorted(devices.values(),key=lambda r:(-r['failed'],-r['last']))[:100]

def schema(db):
    db.execute('CREATE TABLE IF NOT EXISTS notice(event TEXT PRIMARY KEY,grp TEXT,device TEXT,name TEXT,tip TEXT,due INTEGER,state TEXT,batch TEXT,seen INTEGER)')
def enqueue(db,group,event,device,name,tip,now,window):
    schema(db)
    db.execute("INSERT OR IGNORE INTO notice VALUES (?,?,?,?,?,?,'pending',NULL,?)",(event,group,device,name,tip,now+window,now))
    db.execute("UPDATE notice SET tip=coalesce(?,tip),seen=? WHERE event=? AND state='pending'",(tip,now,event))

def deliver(db,c,password,now,review=None):
    db.execute('BEGIN IMMEDIATE')
    row=db.execute("SELECT grp FROM notice WHERE state='pending' AND due<=? AND seen>=? ORDER BY due LIMIT 1",(now,now-90)).fetchone()
    if not row:
        db.commit()
        return
    items=db.execute("SELECT event,device,name,tip FROM notice WHERE grp=? AND state='pending' AND seen>=? ORDER BY event",(*row,now-90)).fetchall()
    batch=hashlib.sha256(json.dumps([x[0] for x in items]).encode()).hexdigest()
    db.execute("UPDATE notice SET state='sending',batch=? WHERE grp=? AND state='pending' AND seen>=?",(batch,*row,now-90))
    db.commit()
    state='pending'
    try:
        msg=EmailMessage()
        msg['From'],msg['To']=c['sender'],c['recipient']
        msg['Subject']=f'Katvero · {len(items)} alarm · 1 vaka'
        msg['Message-ID']=f'<{batch}@{c["sender"].split("@")[1]}>'
        tips=list(dict.fromkeys(TIPS[x[3]] for x in items if x[3] in TIPS))
        intro='Katvero AI önerisi\n'+'\n'.join(tips) if tips else 'AI önerisi mevcut değil. Alarm kayıtlarını inceleyin.'
        if review and review.startswith('https://'):
            intro+='\n\nKatvero’da incele · Yönetici onayı gerekir\n'+review
        msg.set_content(intro+'\n\n'+'\n'.join(f'{d} · {n}' for _,d,n,_ in items)+'\n\nOtomatik müdahale yapılmadı.')
        with smtplib.SMTP(c['host'],c.get('port',587),timeout=8) as smtp:
            smtp.starttls(context=trust())
            if c.get('user'):smtp.login(c['user'],password)
            state='unknown'
            smtp.send_message(msg)
            state='accepted'
    except smtplib.SMTPResponseException:
        if state!='accepted':state='pending'
    except smtplib.SMTPRecipientsRefused:state='pending'
    except Exception:pass
    finally:
        with db:db.execute('UPDATE notice SET state=?,due=? WHERE batch=?',(state,now+90,batch))
    return state

def send_advice(db,c,password,now):
    import html
    db.execute('BEGIN IMMEDIATE')
    row=db.execute("SELECT id,body,tip,source FROM inbox WHERE state='pending' AND due<=? ORDER BY stamp LIMIT 1",(now,)).fetchone()
    if not row:
        db.commit()
        return
    uid,body,tip,source=row
    data=json.loads(body)
    db.execute("UPDATE inbox SET state='sending' WHERE id=?",(uid,))
    db.commit()
    state='pending'
    try:
        msg=EmailMessage()
        msg['From'],msg['To']=c['sender'],c['recipient']
        msg['Subject']='Katvero · '+data['Severity']+' · '+data['Mode']+' · '+uid[:10]
        msg['Message-ID']=f'<{uid}@{c["sender"].split("@")[1]}>'
        base=os.getenv('KATVERO_REVIEW_ORIGIN','http://127.0.0.1:18976')
        if base!='http://127.0.0.1:18976' and not re.fullmatch('https://[a-zA-Z0-9.-]+(:[0-9]+)?',base):raise ValueError()
        link=base+'/a/katvero-signalbrief-app?kiosk&advice='+uid+'#ansible'
        intro=source+' · Recommendation\n'+tip+'\n\nTarget · '+data['Target']+'\nNo automatic changes. Sign in to review the Ansible check.'
        msg.set_content(intro+'\n'+link)
        msg.add_alternative('<h2>'+html.escape(source)+'</h2><p>'+html.escape(intro).replace('\n','<br>')+'</p><a style="display:inline-block;padding:12px;background:#124148;color:white" href="'+html.escape(link)+'">Review Ansible check</a>',subtype='html')
        with smtplib.SMTP(c['host'],c.get('port',587),timeout=8) as smtp:
            smtp.starttls(context=trust())
            if c.get('user'):smtp.login(c['user'],password)
            state='unknown'
            smtp.send_message(msg)
            state='accepted'
    except (smtplib.SMTPResponseException,smtplib.SMTPRecipientsRefused):
        if state!='accepted':state='pending'
    except Exception:pass
    finally:
        with db:db.execute("UPDATE inbox SET state=?,due=? WHERE id=?",(state,now+90,uid))
    return state

def worker():
    ai=None
    db=sqlite3.connect('/state/notices.db',timeout=10)
    schema(db)
    with db:db.execute("UPDATE notice SET state='unknown' WHERE state='sending'")
    global EXTRA_CA
    while True:
        if Path('/state/mail.enabled').is_file():
            try:
                active=json.loads(Path('/mail/active.json').read_bytes())
                EXTRA_CA=active.get('ca')
                if active['config'] and Path('/ai/inbox.db').is_file():
                    if ai is None:
                        ai=sqlite3.connect('/ai/inbox.db',timeout=5)
                        with ai:ai.execute("UPDATE inbox SET state='unknown' WHERE state='sending'")
                    try:send_advice(ai,active['config'],active['secret'],int(time.time()))
                    except Exception:ai.rollback()
                if active['config']:deliver(db,active['config'],active['secret'],int(time.time()),active.get('review'))
            except (OSError,ValueError,sqlite3.OperationalError):db.rollback()
        time.sleep(3)

if __name__=='__main__':worker()
