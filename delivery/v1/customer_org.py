"""Run in a trusted administration container on the private Grafana bridge."""
import base64
import hmac
import json
import os
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler

PLUGIN='katvero-signalbrief-app'

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def provision(org, password, master):
    if not 2 <= org <= 2147483647 or len(master) != 64:
        raise ValueError('Invalid customer configuration')
    opener=build_opener(ProxyHandler({}),NoRedirect())
    def api(path, payload=None):
        req=Request('http://grafana:3000/api/'+path,headers={
            'X-Grafana-Org-Id':str(org),
            'Authorization':'Basic '+base64.b64encode(b'admin:'+password).decode(),
            'Content-Type':'application/json'
        },data=json.dumps(payload).encode() if payload else None)
        with opener.open(req,timeout=10) as res:
            return json.load(res)
    if api('org')['id']!=org or api('datasources'):
        raise ValueError('Expected a dedicated customer organization without data sources')
    for member in api('org/users'):
        if member['login']=='admin':
            continue
        if member['role']!='Viewer' or member.get('isAdmin') or member.get('isGrafanaAdmin'):
            raise ValueError('Only customer viewers allowed')
        account=api('users/'+str(member['userId']))
        memberships=api('users/'+str(member['userId'])+'/orgs')
        if account.get('isGrafanaAdmin') or [m['orgId'] for m in memberships]!=[org]:
            raise ValueError('Customer must belong exclusively to this organization')
    scoped=hmac.digest(master,('katvero/view/'+str(org)).encode(),'sha256').hex()
    api('plugins/'+PLUGIN+'/settings',{'enabled':True,'pinned':True,'jsonData':{},'secureJsonData':{'serviceKey':scoped}})

if __name__=='__main__':
    provision(int(os.environ['CUSTOMER_ORG']),Path('/run/secrets/admin').read_bytes().strip(),
              Path('/run/katvero-auth/service-key').read_bytes().strip())
    print('Customer plugin configured')
