"""Dedicated local Vault KV client. No proxy, redirects or token logging."""
import http.client
import json
import os
from pathlib import Path
import secrets
import sqlite3
import ssl

IDENTITY=Path('/identity')

def api(path,body=None,token=None):
    ctx=ssl.create_default_context(cafile=str(IDENTITY/'server.crt'))
    conn=http.client.HTTPSConnection('vault',8200,context=ctx,timeout=60 if path in ("sys/init","sys/unseal") else 5)
    try:
        headers={'Content-Type':'application/json'}
        if token:headers['X-Vault-Token']=token
        conn.request('GET' if body is None else 'POST','/v1/'+path,None if body is None else json.dumps(body),headers)
        response=conn.getresponse()
        if response.status not in (200,204):raise RuntimeError('Vault request denied')
        return json.loads(response.read(2097152) or '{}')
    finally:conn.close()

def access():
    return api('auth/approle/login',json.loads((IDENTITY/'role').read_bytes()))['auth']['client_token']

def save(home,record):
    # Persist only the redacted document and opaque Vault references locally.
    import copy
    doc=copy.deepcopy(record)
    material={}
    for slot in ('current','previous'):
        if doc.get(slot):
            material[slot]=doc[slot].pop('keys')
    ref=secrets.token_hex(16)
    api('kv/data/katvero/state/'+ref,dict(options={'cas':0},data=material),access())
    with sqlite3.connect(home/'catalog.sqlite') as db:
        db.execute('CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, ref TEXT, document TEXT)')
        db.execute('INSERT OR REPLACE INTO settings VALUES(1,?,?)',(ref,json.dumps(doc)))

def load(home):
    with sqlite3.connect(home/'catalog.sqlite') as db:
        db.execute('CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, ref TEXT, document TEXT)')
        row=db.execute('SELECT ref,document FROM settings WHERE id=1').fetchone()
    if not row:
        doc=json.loads((home/'state.json').read_bytes())
        save(home,doc)
    else:
        ref,data=row
        doc=json.loads(data)
        values=api('kv/data/katvero/state/'+ref,token=access())['data']['data']
        for slot,keys in values.items():doc[slot]['keys']=keys
    (home/'state.json').unlink(missing_ok=True)
    return doc
