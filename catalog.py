"""Package an unsigned review candidate after prepare.sh using only the indexed source tree."""
from pathlib import Path
import hashlib,json,sys,zipfile
root=Path(__file__).resolve().parent
dest=Path(sys.argv[1])
app='katvero-signalbrief-app'
binaries={'gpx_signalbrief_linux_'+a for a in ('amd64','arm64')}
files=binaries|{'plugin.json','module.js','img/logo.svg'}
with zipfile.ZipFile(root/'delivery/v1/bundle/plugin.zip') as z:
    if sorted(z.namelist())!=sorted(app+'/'+f for f in files): raise ValueError('bundle contents')
    data={f:z.read(app+'/'+f) for f in files}
meta=json.loads(data['plugin.json'])
if meta['id']!=app or meta['info']['version']!='1.0.0': raise ValueError('wrong release')
meta['info']['screenshots']=[dict(name='Agent Office with synthetic data',path='img/office.jpg')]
data['plugin.json']=json.dumps(meta,indent=2,ensure_ascii=False).encode()
index={p:h for h,p in json.loads((root/'source-index.json').read_bytes())}
for f in ('LICENSE','NOTICES.txt','dependencies.json','office.jpg','plugin/plugin/README.md','plugin/plugin/CHANGELOG.md'):
    raw=(root/f).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=index[f]:raise ValueError('source mismatch')
    data['img/office.jpg' if f=='office.jpg' else Path(f).name]=raw
with zipfile.ZipFile(dest,'x') as z:
    for name,raw in sorted(data.items()):
        f=zipfile.ZipInfo(app+'/'+name,date_time=(2026,12,30,0,0,0))
        f.create_system=3
        f.external_attr=(0o100755 if name in binaries else 0o100644)<<16
        z.writestr(f,raw,compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(dest) as z:
    if z.testzip() or len(z.namelist())!=11:raise ValueError('archive validation failed')
dest.with_suffix('.zip.sha256').write_text(hashlib.sha256(dest.read_bytes()).hexdigest()+'  '+dest.name+'\n')
