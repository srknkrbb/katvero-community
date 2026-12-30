"""Loopback-only, one-time Grafana enrollment. No passwords in logs or URLs."""
from http.server import BaseHTTPRequestHandler,HTTPServer
from pathlib import Path
import os,secrets,urllib.parse,urllib.request

DEST=Path('/first/admin')
MARKER=Path('/marker/created')
HOST='127.0.0.1:18976'
TARGET='/a/katvero-signalbrief-app?kiosk'
NONCE=secrets.token_hex(32)
HEAD='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Katvero · Get started</title>
<style>*{box-sizing:border-box}body{margin:0;background:#091422;color:#eff7ff;display:grid;min-height:100vh;place-items:center;font:16px/1.5 system-ui}main{max-width:490px;padding:36px;background:#112338;border:1px solid #30465e;border-radius:18px;margin:16px}b,a{color:#68ebcb}h1{font-size:27px;margin-bottom:4px}p,small{color:#bed0e2}input,button{width:100%;padding:13px;font:inherit;border-radius:8px;margin:6px 0 18px}input{background:#091422;color:white;border:1px solid #4b6785}button{cursor:pointer;background:#68ebcb;color:#092126;font-weight:700;border:0}</style><main><b>KATVERO　/　01</b>'''
FORM=f'''<h1>Create your administrator account</h1><p>Choose a password of at least 14 characters for <strong>admin</strong>.</p>
<form method="post" action="/"><input type="hidden" name="nonce" value="{NONCE}">
<label>New password<input type="password" name="password" required minlength="14" maxlength="256" autocomplete="new-password"></label>
<label>Confirm password<input type="password" name="again" required minlength="14" maxlength="256" autocomplete="new-password"></label>
<button>Continue to Katvero</button></form><small>Next, create your workspace. Automated actions and email delivery are off.</small>'''

def accept(fields):
    password=fields.get('password',[''])[0]
    if (fields.get('nonce')!=[NONCE] or fields.get('again')!=[password] or
        not 14<=len(password)<=256 or not password.isprintable() or password!=password.strip()):return False
    pending=DEST.with_suffix('.new')
    pending.write_bytes(password.encode())
    try:os.link(pending,DEST)
    finally:pending.unlink()
    return True

class Setup(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def page(self,content,refresh=False):
        self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
        self.send_header('Referrer-Policy','same-origin')
        if refresh:self.send_header('Refresh','2; url=/')
        self.end_headers()
        self.wfile.write((HEAD+content+'</main></html>').encode())
    def do_GET(self):
        if self.path!='/' or self.headers.get('Host')!=HOST:return self.send_error(404)
        if not DEST.exists() and not MARKER.exists():return self.page(FORM)
        try:
            with urllib.request.urlopen('http://grafana:3000/api/health',timeout=2) as r:
                if r.status!=200:raise OSError
        except OSError:return self.page('<h1>Starting Katvero</h1><p>You will see the sign-in page as soon as the service is ready.</p>',True)
        if not MARKER.exists():
            MARKER.touch()
            DEST.write_text(secrets.token_hex(32))
        self.send_response(303)
        self.send_header('Location',TARGET)
        self.end_headers()
    def do_POST(self):
        if (self.path!='/' or self.headers.get('Host')!=HOST or self.headers.get('Origin')!='http://'+HOST
            or self.headers.get_content_type()!='application/x-www-form-urlencoded'):return self.send_error(403)
        if DEST.exists() or MARKER.exists():return self.send_error(409)
        try:
            n=int(self.headers.get('Content-Length','0'))
            if not 0<n<=8192:return self.send_error(400)
            fields=urllib.parse.parse_qs(self.rfile.read(n).decode(),max_num_fields=3,strict_parsing=True)
        except ValueError:return self.send_error(400)
        if not accept(fields):return self.page('<p>Check that both passwords match and contain at least 14 characters.</p>'+FORM)
        self.send_response(303)
        self.send_header('Location','/')
        self.end_headers()

if __name__=='__main__':
    os.umask(0o077)
    if MARKER.exists() and not DEST.exists():DEST.write_text(secrets.token_hex(32))
    HTTPServer(('0.0.0.0',int(os.getenv('ENROLLMENT_PORT','8080'))),Setup).serve_forever()
