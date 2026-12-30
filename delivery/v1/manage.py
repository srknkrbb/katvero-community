"""Katvero portable single-tenant distribution. No SSH, remote Docker or device commands."""
import tomllib
import argparse,fcntl,getpass,hashlib,json,os,re,secrets,shutil,signal,subprocess as sp,sys,tarfile,tempfile,time,zipfile
from pathlib import Path
from urllib.parse import urlsplit
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import connectors
PLUGIN='katvero-signalbrief-app'
BASE='plugins/'+PLUGIN+'/'
VER='1.1.0-preview.10'
IMAGES=json.loads((HERE/'images.json').read_text())
os.umask(0o077)

def require(ok,text):
    if not ok:raise RuntimeError(text)

def run(*cmd,data=None,timeout=300):
    p=sp.run(cmd,input=data,stdout=sp.PIPE,stderr=sp.PIPE,timeout=timeout,env={k:v for k,v in os.environ.items() if not k.startswith('COMPOSE_')})
    if p.returncode:
        err=p.stderr.decode(errors='replace')
        message=next((x for x in ['port is already allocated','address already in use','permission denied','no space left on device','Cannot connect to the Docker daemon','no matching manifest','connection refused','image not found'] if x in err),'komut başarısız')
        raise RuntimeError(Path(cmd[0]).name+' · '+message)
    return p.stdout.strip()

def write(path,data,mode=0o600):
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_name('.'+path.name+'.tmp')
    temp.write_bytes(data if isinstance(data,bytes) else (data if isinstance(data,str) else json.dumps(data,ensure_ascii=False,indent=2)).encode())
    temp.chmod(mode)
    temp.replace(path)

def read(path):return json.loads(path.read_bytes())
def sha(b):return hashlib.sha256(b).hexdigest()
def local():
    require(not os.getenv('DOCKER_HOST') and run('docker','context','inspect','--format','{{.Endpoints.docker.Host}}').startswith(b'unix://'),'Yerel Docker soketi gerekli')
    run('docker','compose','version')
    require(run('docker','info','--format','{{.OSType}}')==b'linux','Linux konteynerleri gerekli')

def validurl(s):
    u=urlsplit(s)
    require(u.scheme=='https' and u.hostname and not u.username and not u.password and not u.query and not u.fragment and not any(c.isspace() or c in '$\\' for c in s),'Kimlik bilgisi içermeyen bir HTTPS adresi gerekli')
    return s.rstrip('/')

def plugin(archive,dest,root):
    expected={'CHANGELOG.md','LICENSE','LICENSE.txt','README.md','go_plugin_build_manifest','module.js.map','img/office.jpg','office/en.json','office/tr.json','NOTICES.txt','plugin.json','module.js','gpx_signalbrief_linux_amd64','img/logo.svg'}
    with zipfile.ZipFile(archive) as z:
        if PLUGIN+'/gpx_signalbrief_linux_arm64' in z.namelist():expected.add('gpx_signalbrief_linux_arm64')
        if root:expected.add('MANIFEST.txt')
        require(sorted(z.namelist())==sorted(PLUGIN+'/'+f for f in expected) and sum(i.file_size for i in z.infolist())<128<<20,'Eklenti içeriği veya imza modu geçersiz')
        data={f:z.read(PLUGIN+'/'+f) for f in expected}
    meta=json.loads(data['plugin.json'])
    require(meta['id']==PLUGIN and meta['info']['version']==VER and data['gpx_signalbrief_linux_amd64'].startswith(b'\x7fELF'),'Yanlış eklenti sürümü')
    if root:
        manifest=data['MANIFEST.txt'].decode()
        doc=json.JSONDecoder().raw_decode(manifest[manifest.index('{'):])[0]
        require(doc['plugin']==PLUGIN and doc['version']==VER and doc.get('signedByOrg')=='katvero' and doc.get('signatureType')=='private' and doc['rootUrls']==[root.rstrip('/')] and doc['files']=={n:sha(v) for n,v in data.items() if n!='MANIFEST.txt'},'Kök adresi veya imzalı özetler uyuşmuyor')
    for name,b in data.items():write(dest/name,b,0o755 if name.startswith('gpx_') else 0o644)
    for d in [dest,dest/'img']:d.chmod(0o755)

    if root:
        trust=HERE/'grafana_trust.py'
        if not trust.is_file():trust=HERE.parents[1]/'roles/katvero_release/files/grafana_trust.py'
        for img in ('grafana','python'):
            try:run('docker','image','inspect',IMAGES[img])
            except RuntimeError:run('docker','pull',IMAGES[img],timeout=600)
        run(sys.executable,'-IB',str(trust),str(dest),root.rstrip('/'),VER)

def validate(c):
    connectors.validate(c.get('integrations',{}))
    require(isinstance(c['tenant'],str) and 1<=len(c['tenant'])<=64 and c['tenant'].isprintable(),'Müşteri adı gerekli')
    require(1024<=c['port']<=65535 and c['org']>0,'Port veya organizasyon geçersiz')
    require(c['existing'] is False and 'service' not in c and isinstance(c['readers'],list),'Yalnız bağımsız Grafana kurulumu desteklenir')
    require(c['readers'] and all(re.fullmatch(r'[a-zA-Z0-9_.@+-]{1,100}',x) for x in c['readers']),'Grafana kullanıcı adı gerekli')
    require(all(x in ('primary','drc') for x in c['sites'].values()),'Saha kodu eşleşmedi')
    if c['root']:require(urlsplit(c['root']).path=='/' and validurl(c['root'])+'/'==c['root'],'HTTPS kökü geçersiz')
    for k in ['metrics','logs','alerts','model']:
        if c.get(k):validurl(c[k])
    require(bool(c.get('metrics'))==bool(c.get('logs')),'Metrik ve Loki adreslerini birlikte girin')
    require(not c['metrics'] or not c['targets'],'Harici kaynakta hedefleri kaynak sistemde tanımlayın')
    require(c['org']==1,'Yeni Grafana kendi 1 numaralı organizasyonunu kullanır')
    require(not c.get('model_file') or not c.get('model'),'Tek bir AI kaynağı seçin')
    for x in c['targets']:
        require(re.fullmatch(r'[a-zA-Z0-9_.-]+:[0-9]{1,5}',x['address']) and 0<int(x['address'].split(':')[1])<65536 and x['site'] in ('primary','drc'),'Hedef biçimi geçersiz')
    require(isinstance(c['selector'],str) and c['selector'].startswith('{') and len(c['selector'])<=500,'Loki seçicisi gerekli')

def compose(d,*args,timeout=300):
    return run('docker','compose','--env-file','/dev/null','-p',read(d/'instance.json')['project'],'-f',str(d/'stack.json'),*args,timeout=timeout)

def generate(d,c):
    validate(c)
    uid=read(d/'instance.json')['uid']
    boundary=c['root'] or 'http://127.0.0.1:'+str(c['port'])+'/'
    src=dict(c)
    src['local']=not c['metrics']
    services={}
    def service(name,img,mounts,**kw):
        services[name]=dict(image=IMAGES[img],user=f'{uid}:{uid}',restart='unless-stopped',security_opt=['no-new-privileges:true'],cap_drop=['ALL'],volumes=mounts,logging={'driver':'local','options':{'max-size':'8m','max-file':'3'}},**kw)
    for path in ('mirror','selection','memory','grafana','metrics','logs','settings','keys','provision','secret','msp','code'):
        (d/path).mkdir(exist_ok=True)
        if os.getuid()==0:os.chown(d/path,uid,uid)
    for folder in ('control','mail','auth','targets'):
        (d/folder).mkdir(exist_ok=True)
    if src['local']:
        src.update(metrics='http://metrics:8428',logs='http://logs:3100')
        targets=[dict(targets=['metrics:8428','logs:3100'],labels=dict(site='primary',kind='server'))]
        if not (d/'targets/katvero.json').exists():write(d/'targets/katvero.json',[])
        write(d/'scrape.json',{'global':{'scrape_interval':'15s'},'scrape_configs':[dict(job_name='katvero',static_configs=targets,file_sd_configs=[dict(files=['/targets/*.json'])])]},0o644)
        service('metrics','metrics',['./targets:/targets:ro','./metrics:/storage','./scrape.json:/etc/scrape.yml:ro'],command=['-storageDataPath=/storage','-promscrape.config=/etc/scrape.yml','-search.latencyOffset=0s','-promscrape.fileSDCheckInterval=10s'])
        write(d/'loki.yaml',(HERE/'loki.yaml').read_bytes(),0o644)
        service('logs','logs',['./logs:/loki','./loki.yaml:/etc/loki/katvero.yaml:ro'],command=['-config.file=/etc/loki/katvero.yaml'])
    if c.get('model_file'):
        model=Path(c['model_file'])
        require(model.is_absolute() and model.is_file() and model.suffix.lower()=='.gguf' and not any(a in str(model) for a in '$:'),'GGUF yolu geçersiz')
        src['model']='http://llama:8080'
        service('llama','llama',[str(model)+':/model.gguf:ro'],command=['-m','/model.gguf','--alias','local','--host','0.0.0.0','--port','8080','-t','2','-np','1','-c','2048','--no-webui','--reasoning','off'],cpus=2,mem_limit='5g')
    opts=c.get('integrations',{})
    settings={k:src.get(k) for k in ('tenant','metrics','logs','selector','sites','local','model','alerts')}
    settings['integrations']={k:v for k,v in opts.items() if k in ('smtp','akvorado')}
    write(d/'settings/config.json',settings,0o644)
    write(d/'msp/msp.json',dict(office=c['org'],inventoryOnly=True,syncInventory=True,readers=c['readers'],customers=[dict(org=1,name=c['tenant'],devices=True,source='assets')]),0o644)
    service('collector','python',['./code:/app:ro','./settings:/settings:ro','./keys:/keys:ro','./memory:/state','./mirror:/mirror','./selection:/selection:ro'],command=['python','-IB','/app/collector.py'],read_only=True,mem_limit='256m')
    mounts=['./plugin:/opt/katvero/'+PLUGIN+':ro','./mirror:/run/katvero-inventory:ro','./msp/msp.json:/run/katvero-msp.json:ro','./selection:/run/katvero-selection']
    bus=read(d/'instance.json')['project']+'-bus'
    mounts.extend(['bus:/run/katvero-bus:ro','./auth:/run/katvero-auth:ro'])
    services['collector']['volumes'].append('./dispatch:/dispatch')
    service('mailer','python',['./code:/app:ro','./mail:/mail:ro','./dispatch:/state'],command=['python','-IB','/app/connectors.py'],read_only=True,mem_limit='96m')
    service('setup','python',['./code:/app:ro','./control:/control','./settings:/settings','./auth:/auth','./mail:/mail',
         './targets:/targets','./selection:/selection:ro','./mirror:/mirror:ro','./dispatch:/dispatch','bus:/tmp'],
         environment={'KATVERO_UI':boundary+'a/'+PLUGIN+'#integrations'},command=['python','-IB','/app/control.py'],read_only=True,mem_limit='128m')
    for k in ('collector','mailer'):
        services[k]['depends_on']=['setup']
    ldap_env={}
    if (d/'credentials/ca.pem').is_file():
        ca='./credentials/ca.pem:/run/katvero-ca.pem:ro'
        mounts.append(ca)
        for k in ('collector','mailer','setup'):services[k]['volumes'].append(ca)
    if not (d/'control/state.json').exists():
        keys={k:(d/'keys'/k).read_text() for k in ('metrics','logs','alerts','model') if (d/'keys'/k).is_file()}
        for k in ('akvorado','smtp'):
            if (d/'credentials'/k).exists():keys[k]=(d/'credentials'/k).read_text()
        if 'ad' in opts:
            keys['ad']=tomllib.loads((d/'credentials/ldap.toml').read_text())['servers'][0]['bind_password']
            write(d/'auth/ldap.toml',(d/'credentials/ldap.toml').read_bytes())
        sources={k:c[k] for k in ('metrics','logs','alerts','model','selector')}
        sources.update(workspace=c['tenant'],targets=[dict(address=x['address'],site=x['site']) for x in c['targets']])
        state=dict(cfg=dict(opts,sources=sources),keys=keys,linked=list(opts.get('vault',{}).get('fields',{})),
                   completed=False,external=False,org=c['org'])
        write(d/'control/state.json',dict(current=state,previous=None,revision=1,history=[]))
    env=dict(GF_SECURITY_ADMIN_PASSWORD__FILE='/run/admin',GF_SERVER_ROOT_URL=boundary,GF_PLUGINS_PREINSTALL_DISABLED='true',GF_ANALYTICS_REPORTING_ENABLED='false',GF_ANALYTICS_CHECK_FOR_UPDATES='false',GF_SMTP_ENABLED='false',GF_PATHS_PLUGINS='/opt/katvero',GF_PATHS_PROVISIONING='/opt/provision',GF_USERS_DEFAULT_LANGUAGE='en-US')
    env.update(ldap_env)
    if not c['root']:env.update(GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS=PLUGIN,GF_PLUGINS_PUBLIC_KEY_RETRIEVAL_DISABLED='true')
    if c['root']:env['GF_SECURITY_COOKIE_SECURE']='true'
    write(d/'provision/plugins/app.yaml',dict(apiVersion=1,apps=[dict(type=PLUGIN,org_id=1,disabled=False,pinned=True,jsonData={})]),0o644)
    for sub in ['plugins','datasources']:(d/'provision'/sub).mkdir(exist_ok=True);(d/'provision'/sub).chmod(0o755)
    if src['local']:
        write(d/'provision/datasources/monitoring.yaml',dict(apiVersion=1,datasources=[dict(name=name,uid=key,type=typ,access='proxy',url=src[k],editable=False) for name,key,typ,k in [('VictoriaMetrics','victoria_metrics','prometheus','metrics'),('Loki','loki','loki','logs')]]),0o644)
    mounts.append('./code/grafana-start.sh:/katvero-start.sh:ro')
    service('grafana','grafana',mounts+['./secret/admin:/run/admin:ro','./grafana:/var/lib/grafana','./provision:/opt/provision:ro'],entrypoint=['/bin/sh','/katvero-start.sh'],depends_on=['setup'],platform='linux/amd64',ports=[f"127.0.0.1:{c['port']}:3000"],environment=env)
    write(d/'stack.json',{'services':services,'volumes':{'bus':{'name':bus}}})

def health(d,timeout=100):
    cfg=read(d/'config.json')
    deadline=time.monotonic()+timeout
    while time.monotonic()<deadline:
        try:
            s=read(d/'mirror/connections.json')
            require(0<=time.time()-s['At']<35 and s['Metrics'] and s['Logs'] and s['Candidates'],'sources')
            require(not (cfg.get('model') or cfg.get('model_file')) or s['Model'],'model')
            require(not cfg.get('alerts') or s['Alerts'],'alerts')
            running=set(compose(d,'ps','--services','--status','running').decode().split())
            require(running==set(read(d/'stack.json')['services']),'services')
            cid=compose(d,'ps','-q','grafana').decode()
            def api(path):
                return json.loads(run('docker','exec','-i',cid,'curl','-fsS','--max-time','6','-K','-','http://127.0.0.1:3000/api/'+path,data=('user = '+json.dumps('admin:'+(d/'secret/admin').read_text())+'\n').encode(),timeout=10))
            meta=api(BASE+'settings')
            require(meta['enabled'] and meta['info']['version']==VER,'plugin')
            if cfg['root']:require(meta['signature']=='valid' and meta['signatureType']=='private','signature')
            view=api(BASE+'resources/msp/servers/1/physical')
            require(not view['Stale'] and not view['SourceStale'] and view['Assets'] and any(x.get('Card') for x in view['Assets']),'cards')
            require(api(BASE+'resources/api/office/connections')['Metrics'],'setup')
            if cfg.get('integrations'):
                print('Bağlayıcılar ·',', '.join(sorted(cfg['integrations'])))
                if 'akvorado' in cfg['integrations']:print('Akvorado ·',str(s.get('Edges',0))+' yönlü kart kaydı' if s.get('Akvorado') else 'erişilemedi')
                if 'smtp' in cfg['integrations']:
                    import sqlite3
                    print('SMTP ·', 'etkin' if (d/'dispatch/mail.enabled').exists() else 'beklemede')
                    try:
                        with sqlite3.connect((d/'dispatch/notices.db').as_uri()+'?mode=ro',uri=True) as db:
                            for state,count in db.execute('SELECT state,count(*) FROM notice GROUP BY state'):
                                if state in ('pending','accepted','unknown','sending','inactive'):print(state,count)
                    except sqlite3.Error:print('Kuyruk bilgisi alınamadı')
            print('Hazır ·',len(s['Candidates']),'hedef ·',sum(x['Selected'] for x in s['Candidates']),'seçili · müdahale kapalı')
            print((cfg['root'] or f"http://127.0.0.1:{cfg['port']}/")+'a/'+PLUGIN)
            return
        except (ValueError,KeyError,RuntimeError,OSError,TypeError):time.sleep(2)
    raise RuntimeError('Sağlık kontrolü geçmedi. Yerel Docker servislerini, kaynakları, izinleri ve imza adresini kontrol edin.')

def init(d,args):
    c=dict(tenant='Katvero',readers=['admin'],org=1,port=18860,existing=False,root='',metrics='',logs='',alerts='',model='',model_file='',sites={},selector='{job=~".+"}',targets=[],integrations={})
    if args.config:
        custom=read(args.config)
        require(not set(custom)-set(c)-{'service','uid'},'Bilinmeyen ayar')
        c.update(custom)
    elif not args.defaults:
        c['tenant']=input('1/4 · Müşteri adı [Katvero] ').strip() or 'Katvero'
        c['root']=input('2/4 · İmzalı eklenti HTTPS kökü [boş = yerel laboratuvar] ').strip()
        c['model_file']=input('3/4 · İsteğe bağlı yerel GGUF mutlak yolu ').strip()
        c['targets']=[dict(address=t.strip(),site='primary') for t in input('4/4 · Prometheus hedefleri (adres:port, virgülle) [yalnız sistem] ').split(',') if t.strip()]
    if c['root']:c['root']=validurl(c['root'])+'/'
    if 'admin' not in c['readers']:c['readers'].append('admin')
    validate(c)
    require(bool(args.plugin)==bool(c['root']),'İmzalı adres ve --plugin birlikte gereklidir')
    require(not d.exists(),'Hedef mevcut. status veya upgrade kullanın')
    uid=c.get('uid',os.getuid() or 472)
    require(type(uid)==int and uid>0,'Geçersiz servis kimliği')
    d.mkdir(parents=True,mode=0o700)
    write(d/'instance.json',dict(project='katvero-'+secrets.token_hex(6),uid=uid,version=VER))
    write(d/'config.json',c)
    for k in ['metrics','logs','model','alerts']:
        token=os.getenv('KATVERO_'+k.upper()+'_TOKEN')
        if token:
            require(c.get(k) and token.isprintable(),'Token için HTTPS kaynağı gerekli')
            write(d/'keys'/k,token)
    password=os.getenv('KATVERO_PASSWORD') or (secrets.token_urlsafe(30) if args.defaults or not sys.stdin.isatty() else getpass.getpass('Grafana admin parolası (en az 14 karakter) '))
    require(len(password)>=14 and password.isprintable() and password==password.strip(),'Password requirements not met')
    write(d/'secret/admin',password)
    try:
        stage(d,args)
        ownership(d)
    except BaseException:
        shutil.rmtree(d)
        raise
    print('Kurulum dizini',d,flush=True)
    try:start(d)
    except BaseException:
        compose(d,'down')
        raise

def stage(d,args):
    c=read(d/'config.json')
    archive=args.plugin or HERE/'katvero-plugin.zip'
    if not args.plugin:
        require(sha(archive.read_bytes())==(HERE/'plugin.sha256').read_text().split()[0],'Eklenti özet hatası')
    if c['root']:require(args.plugin,'İmzalı ZIP için --plugin verin')
    else:require(not args.plugin,'Yerel laboratuvar yalnız paket içindeki eklentiyi yükler')
    plugin(archive,d/'plugin',c['root'])
    opts=c.get('integrations',{})
    try:
        ca=os.getenv('KATVERO_CA_FILE') if opts else None
        if ca:
            import ssl
            pem=Path(ca).read_bytes()
            require(b'PRIVATE KEY' not in pem,'Yalnız CA sertifikası gerekli')
            ssl.create_default_context(cafile=ca)
            write(d/'credentials/ca.pem',pem,0o644)
        credentials={} if (d/"control/state.json").exists() else connectors.resolve(opts)
        for k,v in credentials.items():
            if k=='ad':write(d/'credentials/ldap.toml',connectors.ldap(opts[k],v,c['org'],bool(ca)))
            else:write(d/'credentials'/k,v)
    except Exception:raise RuntimeError('Bağlantı kimliği veya Vault okuması doğrulanamadı') from None
    write(d/'code/connectors.py',(HERE/'connectors.py').read_bytes(),0o644)
    for file in ('control.py','grafana-start.sh'):write(d/'code'/file,(HERE/file).read_bytes(),0o644)
    write(d/'code/collector.py',(HERE/'collector.py').read_bytes(),0o644)
    write(d/'release.zip',archive.read_bytes())
    generate(d,c)
    if os.getuid()==0:
        uid=read(d/'instance.json')['uid']
        for folder in ['keys','secret']:
            for f in (d/folder).iterdir():os.chown(f,uid,uid)

def start(d):
    compose(d,'up','-d','--remove-orphans',timeout=600)
    health(d)

def sign(args):
    root=validurl(args.root)
    require(re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?',root) and 0<(urlsplit(root).port or 443)<65536,'Grafana için alt yolsuz HTTPS kökü girin')
    out=args.out
    require(out and not out.exists() and out.suffix==('.zip' if args.submit else '.json'),'Yeni --out dosyası seçin')
    archive=HERE/'katvero-plugin.zip'
    require(sha(archive.read_bytes())==(HERE/'plugin.sha256').read_text().split()[0],'Eklenti özeti uyuşmadı')
    with tempfile.TemporaryDirectory() as t:
        tmp=Path(t)
        dist=tmp/'dist'
        plugin(archive,dist,'')
        files={f.relative_to(dist).as_posix():sha(f.read_bytes()) for f in dist.rglob('*') if f.is_file()}
        if not args.submit:
            write(out,dict(plugin=PLUGIN,version=VER,rootUrls=[root],files=files))
            print('İmza talebi hazırlandı, dışarı gönderilmedi')
            return
        local()
        src=HERE/'signing'
        if not src.exists():src=HERE.parents[1]/'products/signalbrief/dev/signing'
        for f in ['package.json','package-lock.json']:shutil.copy(src/f,tmp/f)
        env={k:os.environ[k] for k in ['PATH','HOME','TMPDIR','LANG'] if k in os.environ}
        def invoke(*cmd):
            p=sp.run(cmd,cwd=tmp,env=env,stdout=sp.PIPE,stderr=sp.PIPE,timeout=180)
            require(p.returncode==0,'İmza aracı başarısız. Node sürümü, bağlantı ve yayıncı yetkisini kontrol edin')
        invoke('npm','ci','--ignore-scripts','--no-audit','--no-fund')
        require(sys.stdin.isatty(),'Gizli giriş için terminal gerekli')
        env['GRAFANA_ACCESS_POLICY_TOKEN']=getpass.getpass('Yayıncı tokenı (gizli) ')
        require(env['GRAFANA_ACCESS_POLICY_TOKEN'],'Token gerekli')
        invoke('node','node_modules/@grafana/sign-plugin/dist/bin/run.js','--distDir','dist','--rootUrls',root)
        env.clear()
        candidate=tmp/'candidate.zip'
        with zipfile.ZipFile(candidate,'x',zipfile.ZIP_DEFLATED) as z:
            for n in [*files,'MANIFEST.txt']:z.write(dist/n,PLUGIN+'/'+n)
        plugin(candidate,tmp/'verified',root+'/')
        write(out,candidate.read_bytes())
        write(Path(str(out)+'.sha256'),sha(out.read_bytes())+'  '+out.name+'\n')
        print('Özel imza izole Grafana üzerinde doğrulandı')

def main():
    ap=argparse.ArgumentParser(description='Katvero 1.0')
    ap.add_argument('action',choices=['sign','mail-enable','mail-disable','install','status','start','stop','backup','restore','upgrade','rollback','uninstall','purge'])
    ap.add_argument('--dir',type=Path,default=Path.home()/'Katvero-1')
    ap.add_argument('--defaults',action='store_true')
    ap.add_argument('--lab',action='store_true')
    ap.add_argument('--config',type=Path)
    ap.add_argument('--plugin',type=Path)
    ap.add_argument('--archive',type=Path)
    ap.add_argument('--key',type=Path)
    ap.add_argument('--confirm')
    ap.add_argument('--port',type=int)
    ap.add_argument('--root')
    ap.add_argument('--out',type=Path)
    ap.add_argument('--submit',action='store_true')
    args=ap.parse_args()
    if args.action=='sign':return sign(args)
    require(not args.dir.expanduser().is_symlink(),'Bağlantı yerine gerçek dizini kullanın')
    d=args.dir.expanduser().resolve()
    require(d not in (Path('/'),Path.home(),HERE) and not HERE.is_relative_to(d) and not any(s in str(d) for s in '$:\n'),'Ayrı bir kurulum dizini seçin')
    local()
    d.parent.mkdir(parents=True,exist_ok=True)
    with (d.parent/('.'+d.name+'.lock')).open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.action=='install':return init(d,args)
        if args.action=='restore':return restore(d,args)
        require(not (d/'instance.json').is_symlink() and re.fullmatch('katvero-[0-9a-f]{12}',read(d/'instance.json')['project']),'Kurulum bulunamadı')
        require(read(d/'config.json').get('existing') is False,'Bu paket yalnız bağımsız kurulumları yönetir')
        if args.action in ('mail-enable','mail-disable'):
            require('smtp' in read(d/'config.json').get('integrations',{}),'SMTP yapılandırması gerekli')
            flag=d/'dispatch/mail.enabled'
            if args.action=='mail-enable':
                health(d,10)
                write(flag,'1',0o644)
            else:flag.unlink(missing_ok=True)
            return
        if args.action=='start':return start(d)
        if args.action=='status':return health(d,6)
        if args.action=='stop':return compose(d,'stop')
        if args.action=='uninstall':return compose(d,'down','--remove-orphans')
        return lifecycle(d,args)

def snapdir(d):
    return d.parent/(d.name+'.backups')

def keypath(d,args):
    p=(args.key or d.parent/(d.name+'.agekey')).resolve()
    require(not p.is_relative_to(d) and not p.is_relative_to(snapdir(d)),'Anahtarı yedek ve kurulum dışında saklayın')
    return p

def backup(d,args):
    key=keypath(d,args)
    if not key.exists():
        require(not snapdir(d).exists(),'Var olan kurtarma anahtarını --key ile seçin')
        run('age-keygen','-o',str(key))
    require(not key.stat().st_mode&0o077,'Kurtarma anahtarı yalnız sahibi tarafından okunmalı')
    recipient=run('age-keygen','-y',str(key)).decode()
    folder=snapdir(d)
    require(not folder.is_symlink(),'Yedek dizini bağlantı olamaz')
    folder.mkdir(mode=0o700,exist_ok=True)
    dest=folder/(str(time.time_ns())+'.tar.age')
    with tempfile.TemporaryDirectory(dir=folder) as t:
        tmp=Path(t)
        plain=tmp/'snapshot.tar'
        with tarfile.open(plain,'w') as tar:
            for f in d.rglob('*'):
                if f.is_file() and not f.is_symlink():
                    info=tar.gettarinfo(str(f),str(f.relative_to(d)))
                    if info.isfile():
                        with f.open('rb') as src:tar.addfile(info,src)
        run('age','-r',recipient,'-o',str(tmp/'encrypted'),str(plain),timeout=3600)
        run('age','-d','-i',str(key),'-o',str(tmp/'verify'),str(tmp/'encrypted'),timeout=3600)
        with plain.open('rb') as a,(tmp/'verify').open('rb') as b:
            require(hashlib.file_digest(a,'sha256').digest()==hashlib.file_digest(b,'sha256').digest(),'Şifreli yedek doğrulanamadı')
        (tmp/'encrypted').rename(dest)
    write(Path(str(dest)+'.sha256'),digestfile(dest))
    print('Doğrulanan yedek',dest,'· anahtar konumu',key,flush=True)
    return dest

def digestfile(file):
    with file.open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()

def unpack(archive,key,tmp):
    require(archive.is_file() and key.is_file() and digestfile(archive)==Path(str(archive)+'.sha256').read_text().strip(),'Arşiv, anahtar veya özet eksik')
    plain=tmp/'restore.tar'
    run('age','-d','-i',str(key),'-o',str(plain),str(archive),timeout=3600)
    root=tmp/'restored'
    root.mkdir()
    with tarfile.open(plain,'r:') as tar:
        for member in tar:
            require(member.isfile() and not Path(member.name).is_absolute() and '..' not in Path(member.name).parts,'Arşiv yolu geçersiz')
            f=root/member.name
            require(not f.exists(),'Yinelenen dosya')
            f.parent.mkdir(parents=True,exist_ok=True)
            with tar.extractfile(member) as source, f.open('xb') as target:shutil.copyfileobj(source,target)
            f.chmod(member.mode&0o755)
    for base in ['plugin','code','msp','settings','provision']:
        for p in (root/base).rglob('*'):
            if p.is_dir():p.chmod(0o755)
    require(read(root/'instance.json')['version']==VER,'Farklı sürüm için ilgili kurucuyu kullanın')
    validate(read(root/'config.json'))
    return root

def ownership(d):
    uid=read(d/'instance.json')['uid']
    for name in ['control','auth','mail','targets','credentials','dispatch','grafana','memory','logs','metrics','selection','mirror','keys','secret','settings','provision','code','msp','plugin']:
        folder=d/name
        folder.mkdir(exist_ok=True)
        if os.getuid()==0:
            for p in [folder,*folder.rglob('*')]:
                if not p.is_symlink():os.chown(p,uid,uid)
        elif name in ('grafana','memory','logs','metrics','selection','mirror'):
            require(os.getuid()==uid,'Kurulum sahibi farklı')
        if name in ('plugin','code','msp','provision'):folder.chmod(0o755)

def restore(d,args):
    require(args.archive and not d.exists(),'Yeni, boş bir hedef ve --archive gerekli')
    with tempfile.TemporaryDirectory(dir=d.parent) as t:
        root=unpack(args.archive,keypath(d,args),Path(t))
        conf=read(root/'config.json')
        if args.port:conf['port']=args.port
        write(root/'instance.json',dict(project='katvero-'+secrets.token_hex(6),uid=conf.get('uid',os.getuid() or 472),version=VER))
        write(root/'config.json',conf)
        root.rename(d)
    (d/'dispatch/mail.enabled').unlink(missing_ok=True)
    plugin(d/'release.zip',d/'plugin',conf['root'])
    for file in ('control.py','grafana-start.sh'):write(d/'code'/file,(HERE/file).read_bytes(),0o644)
    write(d/'code/collector.py',(HERE/'collector.py').read_bytes(),0o644)
    write(d/'code/connectors.py',(HERE/'connectors.py').read_bytes(),0o644)
    generate(d,conf)
    ownership(d)
    try:start(d)
    except BaseException:
        compose(d,'down')
        raise

def lifecycle(d,args):
    action=args.action
    if action=='purge':
        allowed=set('gui.local control auth mail targets credentials dispatch config.json instance.json plugin mirror selection memory grafana logs metrics settings provision secret code keys msp release.zip stack.json scrape.json loki.yaml grafana.override.json'.split())
        require(all(x.name in allowed and not x.is_symlink() for x in d.iterdir()),'Dizinde yönetilmeyen dosyalar var')
        require(args.confirm==d.name and not d.is_symlink(),'Silme için --confirm ile kurulum dizini adını doğrulayın')
    if action=='upgrade' and (d/'control/state.json').exists() and args.config:
        require(not (set(read(args.config)) & {'targets','integrations','metrics','logs','alerts','model','selector'}),'Bu ayarları Grafana içinden değiştirin')
    if action=='upgrade' and args.config:
        current=read(d/'config.json')
        current.setdefault('integrations',{})
        change=read(args.config)
        require(set(change)<=set(current) and all(change.get(k,current.get(k))==current.get(k) for k in ('tenant','org','existing','root','uid','service')),'Sabit kurulum ayarı değiştirilemez')
        validate(dict(current,**change))
        for k in ('metrics','logs','alerts','model'):
            require(not (d/'keys'/k).exists() or current[k]==change.get(k,current[k]),'Kayıtlı token farklı adrese taşınamaz')
    if action=='rollback':
        last=args.archive
        if not last:
            last=Path((snapdir(d)/'previous').read_text())
        require(last.is_file(),'Geri dönüş arşivi gerekli')
    was_running=bool(compose(d,'ps','--status','running','-q'))
    compose(d,'stop',timeout=180)
    try:
        saved=backup(d,args)
    except BaseException:
        if was_running:compose(d,'start')
        raise
    if action=='backup':
        if was_running:start(d)
        return
    compose(d,'down')
    if action=='purge':
        shutil.rmtree(d)
        return
    previous=d.parent/(d.name+'.prior-'+secrets.token_hex(6))
    project=read(d/'instance.json')
    try:
        if action=='upgrade':
            previous.mkdir()
            for name in ('credentials','plugin','code','provision','msp','settings','release.zip','stack.json','config.json','instance.json','loki.yaml','scrape.json','grafana.override.json'):
                if (d/name).exists():(d/name).rename(previous/name)
            config=read(previous/'config.json')
            config.setdefault('integrations',{})
            if (previous/'credentials/ca.pem').is_file():write(d/'credentials/ca.pem',(previous/'credentials/ca.pem').read_bytes(),0o644)
            if args.config:
                change=read(args.config)
                require(set(change)<=set(config) and all(change.get(k,config[k])==config[k] for k in ('tenant','org','existing','root')),'Kimlik veya imza kapsamı değiştirilemez')
                config.update(change)
                require(all(not (d/'keys'/k).exists() or config[k]==read(previous/'config.json')[k] for k in ('metrics','logs','alerts','model')),'Token adresi değiştirilemez')
            write(d/'config.json',config)
            write(d/'instance.json',dict(project,version=VER))
            if config.get('integrations',{}).get('smtp')!=read(previous/'config.json').get('integrations',{}).get('smtp'):
                (d/'dispatch/mail.enabled').unlink(missing_ok=True)
            stage(d,args)
        else:
            with tempfile.TemporaryDirectory(dir=d.parent) as tmp:
                root=unpack(last,keypath(d,args),Path(tmp))
                require(read(root/'instance.json')['project']==project['project'],'Farklı kurulum')
                plugin(root/'release.zip',root/'plugin',read(root/'config.json')['root'])
                (root/'dispatch/mail.enabled').unlink(missing_ok=True)
                if (d/'dispatch').exists():
                    if (root/'dispatch').exists():shutil.rmtree(root/'dispatch')
                    shutil.copytree(d/'dispatch',root/'dispatch')
                    (root/'dispatch/mail.enabled').unlink(missing_ok=True)
                d.rename(previous)
                root.rename(d)
        ownership(d)
        start(d)
    except BaseException:
        if (d/'stack.json').exists() and (d/'instance.json').exists():
            try:compose(d,'down')
            except Exception:pass
        with tempfile.TemporaryDirectory(dir=d.parent) as tmp:
            root=unpack(saved,keypath(d,args),Path(tmp))
            if d.exists():d.rename(Path(tmp)/'failed')
            root.rename(d)
        ownership(d)
        if was_running:start(d)
        if previous.exists():shutil.rmtree(previous)
        raise RuntimeError('İşlem başarısız, önceki kurulum geri yüklendi')
    write(snapdir(d)/'previous',str(saved))
    shutil.rmtree(previous)

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as e:
        print(str(e) if type(e)==RuntimeError else 'İşlem durdu · '+type(e).__name__,file=sys.stderr)
        sys.exit(1)
