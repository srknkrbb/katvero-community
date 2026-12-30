"""Package only reviewed source bytes. Never walk runtime directories."""
import hashlib, json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent
index = (root/'source-index.json').read_bytes()
out = root/'delivery/v1/bundle'
out.mkdir(exist_ok=True)
with ZipFile(out/'source.zip.tmp', 'w', ZIP_DEFLATED) as z:
    for expected, name in json.loads(index):
        p = root/name
        if not p.resolve().is_relative_to(root) or p.is_symlink() or '..' in Path(name).parts:
            raise ValueError('Invalid source path')
        data = p.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError('Source changed. Review and regenerate source-index.json before building.')
        z.writestr('Katvero/'+name, data)
    z.writestr('Katvero/source-index.json', index)
(out/'source.zip.tmp').replace(out/'source.zip')
