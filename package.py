"""Package Grafana Webpack and Mage output. Do not include local credentials or extra files."""
import json,sys,zipfile
from pathlib import Path
base=Path(__file__).resolve().parent
dist=base/'dist'
meta=json.loads((dist/'plugin.json').read_bytes())
assert meta['info']['version']==json.loads((base/'package.json').read_bytes())['version']
files={'module.js','module.js.map','plugin.json','img/logo.svg','img/office.jpg','README.md','CHANGELOG.md','LICENSE','LICENSE.txt','office/tr.json','office/en.json','go_plugin_build_manifest','gpx_signalbrief_linux_arm64','gpx_signalbrief_linux_amd64'}
assert files=={f.relative_to(dist).as_posix() for f in dist.rglob('*') if f.is_file()}
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:
    for f in sorted(files | {'NOTICES.txt'}):
        p=(base if f=='NOTICES.txt' else dist)/f
        if p.is_symlink(): raise ValueError(f)
        i=zipfile.ZipInfo(meta['id']+'/'+f,(2026,12,30,0,0,0))
        i.create_system=3
        i.external_attr=(0o100755 if f.startswith('gpx_') else 0o100644)<<16
        z.writestr(i,p.read_bytes(),compress_type=zipfile.ZIP_DEFLATED)
