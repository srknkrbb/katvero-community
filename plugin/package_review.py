"""Package only reviewed files. Does not sign, publish, or replace a customer build."""
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from pathlib import Path
import json, sys

here=Path(__file__).resolve().parent
app='katvero-signalbrief-app'
binaries={'gpx_signalbrief_linux_'+a for a in ['amd64','arm64']}
allowed=binaries | {'module.js','plugin.json','img/logo.svg'}
def require(ok):
    if not ok:
        raise ValueError('unexpected archive')
def build(original, dest):
    with ZipFile(original) as z:
        require(sorted(z.namelist())==sorted(app+'/'+f for f in allowed))
        data={f:z.read(app+'/'+f) for f in allowed}
    meta=json.loads(data['plugin.json'])
    require(meta['id']==app and meta['info']['version']=='1.0.0')
    for f in ['README.md','CHANGELOG.md']:
        data[f]=(here/'plugin'/f).read_bytes()
    with ZipFile(dest,'x') as z:
        for f in sorted(data):
            info=ZipInfo(app+'/'+f, date_time=(2026,12,30,0,0,0))
            info.create_system=3
            info.external_attr=(0o100755 if f in binaries else 0o100644)<<16
            z.writestr(info,data[f],compress_type=ZIP_DEFLATED)
    with ZipFile(dest) as z:
        for f,raw in data.items():
            require(z.read(app+'/'+f)==raw)
            require(z.getinfo(app+'/'+f).external_attr>>16==(0o100755 if f in binaries else 0o100644))
if __name__=='__main__':
    build(Path(sys.argv[1]),Path(sys.argv[2]))
