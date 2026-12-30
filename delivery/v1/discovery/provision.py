"""Bootstrap an isolated evaluation Vault. No credentials go to stdout."""
import datetime as dt
import json,os,time,secrets
from pathlib import Path
from secrets_store import api,IDENTITY

os.umask(0o077)
recovery=Path('/escrow')
cert=Path('/cert')
def put(path,value):
    tmp=path.with_suffix('.tmp')
    tmp.write_bytes(value)
    tmp.chmod(0o600)
    tmp.replace(path)

def certificate():
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    if not (cert/'server.crt').exists():
        key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
        name=x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME,'vault')])
        now=dt.datetime.now(dt.timezone.utc)
        crt=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now-dt.timedelta(minutes=1))
            .not_valid_after(now+dt.timedelta(days=90))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName('vault')]),False).sign(key,hashes.SHA256()))
        put(cert/'server.key',key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
        put(cert/'server.crt',crt.public_bytes(serialization.Encoding.PEM))
    put(IDENTITY/'server.crt',(cert/'server.crt').read_bytes())

def provision():
    if not api('sys/init')['initialized']:
        if (recovery/'unseal').exists() or (IDENTITY/'role').exists():raise RuntimeError('Vault volume mismatch')
        result=api('sys/init',dict(secret_shares=1,secret_threshold=1))
        put(recovery/'unseal',result['keys'][0].encode())
        put(recovery/'pending',result['root_token'].encode())
    if api('sys/seal-status')['sealed']:
        if api('sys/unseal',dict(key=(recovery/'unseal').read_text()))['sealed']:raise RuntimeError()
    if (recovery/'pending').exists():
        root=(recovery/'pending').read_text()
        if 'kv/' not in api('sys/mounts',token=root):api('sys/mounts/kv',dict(type='kv',options={'version':'2'}),root)
        if 'approle/' not in api('sys/auth',token=root):api('sys/auth/approle',dict(type='approle'),root)
        api('sys/policies/acl/setup',dict(policy='path "kv/data/katvero/state/*" { capabilities = ["create","read"] }'),root)
        api('auth/approle/role/setup',dict(token_policies=['setup'],token_no_default_policy=True,token_ttl='60s',token_num_uses=1),root)
        role=api('auth/approle/role/setup/role-id',token=root)['data']['role_id']
        secret=api('auth/approle/role/setup/secret-id',{},root)['data']['secret_id']
        put(IDENTITY/'role',json.dumps(dict(role_id=role,secret_id=secret)).encode())
        api('auth/token/revoke-self',{},root)
        (recovery/'pending').unlink()

if __name__=='__main__':
    import sys
    if 'tls' in sys.argv:certificate()
    else:
        while True:
            try:provision()
            except Exception:
                print('Vault bootstrap unavailable',flush=True)
                time.sleep(4)
            else:time.sleep(15)
