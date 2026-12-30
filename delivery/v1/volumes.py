"""Offline, networkless archive helper. Never follow links or accept device nodes."""
import io,json,os,sqlite3,sys,tarfile
from pathlib import Path
root=Path('/snapshot')
folders=sorted(x.name for x in root.iterdir())
if not folders: raise SystemExit('No volumes mounted')
if sys.argv[1]=='save':
    with tarfile.open(fileobj=sys.stdout.buffer,mode='w|gz') as tar:
        manifest=json.dumps(folders).encode()
        meta=tarfile.TarInfo('volumes.json');meta.size=len(manifest)
        tar.addfile(meta,io.BytesIO(manifest))
        for name in folders:
            for path in sorted((root/name).rglob('*')):
                if path.is_symlink():raise SystemExit('Unexpected symlink')
                if path.is_file() or path.is_dir():
                    tar.add(path,arcname=str(path.relative_to(root)),recursive=False)
else:
    if any(list(x.iterdir()) for x in root.iterdir()):raise SystemExit('Restore requires empty volumes')
    with tarfile.open(fileobj=sys.stdin.buffer,mode='r|gz') as tar:
        first=tar.next()
        if first.name!='volumes.json' or first.size>4096 or json.load(tar.extractfile(first))!=folders:
            raise SystemExit('Volume set mismatch')
        while (m:=tar.next()) is not None:
            p=Path(m.name)
            if (not p.parts or p.parts[0] not in folders or len(p.parts)<2 or '..' in p.parts or
                not (m.isfile() or m.isdir())):raise SystemExit('Unsafe archive entry')
            tar.extract(m,path=root,filter='data')
            os.chmod(root/p,m.mode & 0o777)
    verified=0
    for p in root.rglob('*'):
        if p.is_file():
            with p.open('rb') as f: header=f.read(16)
            if header==b'SQLite format 3\0':
                with sqlite3.connect(p.as_uri()+'?mode=ro',uri=True) as db:
                    if db.execute('pragma integrity_check').fetchall()!=[('ok',)]:raise SystemExit('Database integrity error')
                verified+=1
    print('Restored volumes:',len(folders),'SQLite checks:',verified)
