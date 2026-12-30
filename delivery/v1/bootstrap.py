"""Offline, one-shot initialization of Compose volumes."""
from pathlib import Path
import os, sys
sys.path.insert(0,'/app')
import manage as m

def init():
    root=Path('/seed')
    state=Path('/vol')
    for p in state.iterdir():
        os.chown(p,472,472)
    os.chown(root,472,472)
    os.setgid(472)
    os.setuid(472)
    conf=dict(tenant='Katvero',readers=['admin'],org=1,port=18862,existing=False,
              root='',metrics='',logs='',alerts='',model='',model_file='',sites={},
              selector='{job=~".+"}',targets=[],integrations={})
    root.mkdir(exist_ok=True)
    m.write(root/'instance.json',dict(uid=472,project='katvero'))
    m.generate(root,conf)
    archive=Path('/app/bundle/plugin.zip')
    m.require(m.sha(archive.read_bytes())==Path('/app/bundle/digest').read_text().split()[0],'Invalid plugin digest')
    m.plugin(archive,state/'plugins'/m.PLUGIN,'')
    for folder in ['control','settings','provision','targets']:
        for src in (root/folder).rglob('*'):
            dest=state/src.relative_to(root)
            if folder=='control' and (state/'control/catalog.sqlite').exists():continue
            if src.is_file() and not dest.exists():
                m.write(dest,src.read_bytes())
    for directory in ('dashboards','alerting'):
        (state/'provision'/directory).mkdir(mode=0o755,exist_ok=True)
    m.write(state/'base/scrape.json',(root/'scrape.json').read_bytes())
    if not (state/'config/scrape.json').exists():
        m.write(state/'config/scrape.json',(root/'scrape.json').read_bytes())
    if (state/'grafana/grafana.db').is_file():m.write(state/'marker/created','1')

if __name__=='__main__':init()
