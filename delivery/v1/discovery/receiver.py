"""Internal HTTPS receiver for a minimal, structured observation. No raw log bodies."""
from contextlib import closing
import http.client,ipaddress,json,os,re,ssl,time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,HTTPServer

ROOT=Path('/intake')

def allowed(ip,nets):
    return any(ipaddress.ip_address(ip) in ipaddress.ip_network(n) for n in nets)

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_POST(self):
        try:
            ip=self.client_address[0]
            if self.path!='/v1/events' or not allowed(ip,json.loads((ROOT/'scope').read_bytes())):return self.send_error(403)
            n=int(self.headers.get('Content-Length','0'))
            if not 0<n<=2048:return self.send_error(400)
            record=json.loads(self.rfile.read(n))
            if set(record)!={'service','event'} or not re.fullmatch('[a-z][a-z0-9_-]{0,39}',record['service']):return self.send_error(400)
            if record['event'] not in ('available','unavailable','authentication_failure'):return self.send_error(400)
            labels=dict(job='katvero',device_ip=ip,service_name=record['service'],event=record['event'])
            body={'streams':[dict(stream=labels,values=[[str(time.time_ns()),record['event']]])]}
            with closing(http.client.HTTPConnection('logs',3100,timeout=3)) as client:
                client.request('POST','/loki/api/v1/push',json.dumps(body),{'Content-Type':'application/json'})
                if client.getresponse().status!=204:return self.send_error(503)
            self.send_response(204)
            self.end_headers()
        except (ValueError,TypeError,KeyError):self.send_error(400)
        except Exception:self.send_error(503)

class Receiver(HTTPServer):
    def get_request(self):
        raw,addr=self.socket.accept()
        try:
            raw.settimeout(4)
            if not allowed(addr[0],json.loads((ROOT/'scope').read_bytes())):raise OSError()
            ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.minimum_version=ssl.TLSVersion.TLSv1_2
            ctx.verify_mode=ssl.CERT_REQUIRED
            ctx.load_verify_locations(cafile=str(ROOT/'clients.pem'))
            ctx.load_cert_chain(ROOT/'server.crt',ROOT/'server.key')
            tls=ctx.wrap_socket(raw,server_side=True)
            if ('IP Address',addr[0]) not in tls.getpeercert().get('subjectAltName',()):
                tls.close()
                raise OSError()
            return tls,addr
        except Exception:
            raw.close()
            raise OSError() from None
if __name__=='__main__':
    Receiver(('0.0.0.0',9443),Handler).serve_forever()
