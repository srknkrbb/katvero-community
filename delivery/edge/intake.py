# SPDX-License-Identifier: AGPL-3.0-only
"""Map authenticated clients to server-owned scopes before writing telemetry."""
import hashlib
import http.client
import http.server
import json
import re
import os
import threading
from pathlib import Path
from buffered import event
import time

from common import address, config, STATES, tls


def registrations(entries):
    identities = {}
    collectors = set()
    for entry in entries:
        org, name, pin = entry["org"], entry["collector"], entry["sha256"]
        targets = set(entry["targets"])
        if (type(org) is not int or not 2 <= org <= 2147483647 or
                not re.fullmatch("[a-z][a-z0-9-]{0,31}", name) or
                not re.fullmatch("[a-f0-9]{64}", pin) or pin in identities or
                (org, name) in collectors or not 1 <= len(targets) <= 64):
            raise ValueError("Invalid or duplicate enrollment")
        for target in targets:
            address(target)
        identities[pin] = (str(org), name, targets)
        collectors.add((org, name))
    return identities


def encode(identity, rows, now):
    org, collector, permitted = identity
    if type(rows) is not list or len(rows) != len(permitted):
        raise ValueError()
    remaining = permitted.copy()
    series, streams = [], []
    for row in rows:
        if type(row) is not dict or set(row) != {"target", "state"} or row["state"] not in STATES:
            raise ValueError()
        target, state = row["target"], row["state"]
        remaining.remove(target)
        labels = dict(job="katvero", instance=f"kvc:{org}:{collector}:{target}",
                      katvero_org=org, collector=collector, endpoint=target)
        series.append(dict(metric=dict(labels, __name__="up"), values=[int(state == "up")],
                           timestamps=[now // 1000000]))
        streams.append(dict(stream=labels, values=[[str(now), "TCP check " + ("up" if state == "up" else "failed: " + state)]]))
    return ("\n".join(map(json.dumps, series))+"\n").encode(), json.dumps({"streams": streams}).encode()


def write(host, port, path, body):
    conn = http.client.HTTPConnection(host, port, timeout=4)
    try:
        conn.request("POST", path, body, {"Content-Type": "application/json"})
        if conn.getresponse().status not in (200, 204):
            raise OSError()
    finally:
        conn.close()


def batch(identity, row, now):
    if not isinstance(row,dict) or set(row) != {"at","checks","system","events","source","pending","dropped","skipped"}:
        raise ValueError()
    at, system, events = row["at"], row["system"], row["events"]
    if type(at)!=int or not now-86400*10**9 <= at <= now+5*10**9:
        raise ValueError()
    if type(events)!=list or len(events)>32 or row["source"] not in ("ready","disabled","unavailable"):
        raise ValueError()
    if type(system)!=dict or set(system)!={"memory_available_bytes","memory_total_bytes","cpu_busy_ticks","cpu_total_ticks"}:
        raise ValueError()
    if any(type(i)!=int or not 0<=i<2**63 for i in [*system.values(),row["pending"],row["dropped"],row["skipped"]]):
        raise ValueError()
    if system["memory_available_bytes"]>system["memory_total_bytes"] or system["cpu_busy_ticks"]>system["cpu_total_ticks"]:
        raise ValueError()
    metrics, logs = encode(identity,row["checks"],at)
    org, name, _ = identity
    labels = dict(job="katvero_collector",instance=f"kvc:{org}:{name}:system",katvero_org=org,collector=name)
    for k,v in system.items():
        metrics += (json.dumps(dict(metric=dict(labels,__name__="katvero_"+k),values=[v],timestamps=[at//1000000]))+"\n").encode()
    streams = json.loads(logs)["streams"]
    if events:
        values=[]
        for i,e in enumerate(events):
            if event(e)!=e:
                raise ValueError()
            values.append([str(at+i),json.dumps(e)])
        streams.append(dict(stream=dict(labels,source="application"),values=values))
    return metrics,json.dumps(dict(streams=streams)).encode()


REGISTRY = Path("/registry/clients.json")
HEALTH = Path("/health")
lock = threading.Lock()


def identities():
    if os.getenv("KATVERO_MANAGED")!="1":
        return registrations(config()["clients"])
    entries=json.loads(REGISTRY.read_bytes()) if REGISTRY.exists() else []
    # Retain revoked fingerprints and names so they cannot cross scopes later.
    items=registrations(entries)
    return {e["sha256"]:(items[e["sha256"]],e.get("id",e["sha256"])) for e in entries if not e["revoked"] and not e.get("codeHash")}


def commit(pin, identity, sample, now, legacy):
    path=HEALTH/pin
    result=json.loads(path.read_bytes()) if path.exists() else {}
    data=encode(identity,sample,now) if legacy else batch(identity,sample,now)
    at=now if legacy else sample["at"]
    if at<=result.get("at",0):
        return 204 if at==result["at"] else 409
    write("metrics",8428,"/api/v1/import",data[0])
    write("logs",3100,"/loki/api/v1/push",data[1])
    status=dict(at=at,seen=now//10**9,sampled=at//10**9,legacy=legacy)
    if not legacy:
        status.update({k:sample[k] for k in ("pending","dropped","skipped","source","system")})
        prev=result.get("system")
        if prev:
            total=sample["system"]["cpu_total_ticks"]-prev["cpu_total_ticks"]
            busy=sample["system"]["cpu_busy_ticks"]-prev["cpu_busy_ticks"]
            if total>0 and 0<=busy<=total:
                status["cpu"]=round(100*busy/total,1)
        status["events"]=result.get("events",0)+len(sample["events"])
    tmp=path.with_suffix(".tmp")
    tmp.write_text(json.dumps(status))
    tmp.replace(path)
    return 204


class Sample(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        pin=hashlib.sha256(self.connection.getpeercert(binary_form=True)).hexdigest()
        if self.path not in ("/v1/samples","/v2/samples"):
            return self.send_error(404)
        try:
            n=int(self.headers.get("Content-Length","0"))
            if not 1<=n<=16384 or "Transfer-Encoding" in self.headers:
                raise ValueError()
            payload=json.loads(self.rfile.read(n))
            with lock:
                identity=identities().get(pin)
                if not identity:
                    return self.send_error(403)
                times=[s for s in self.server.next_time.get(pin,[]) if s>time.monotonic()-10]
                if len(times)>=24:
                    return self.send_error(429)
                self.server.next_time[pin]=times+[time.monotonic()]
                if os.getenv("KATVERO_MANAGED")=="1":
                    identity,pin=identity
                    if not re.fullmatch("[a-f0-9]{64}",pin):
                        raise ValueError()
                code=commit(pin,identity,payload,time.time_ns(),self.path=="/v1/samples")
        except (KeyError,TypeError,ValueError,RecursionError,AttributeError):
            return self.send_error(400)
        except (OSError,http.client.HTTPException):
            return self.send_error(503)
        self.send_response(code)
        self.end_headers()


class Intake(http.server.ThreadingHTTPServer):
    def get_request(self):
        conn, addr = super().get_request()
        conn.settimeout(6)
        return self.ctx.wrap_socket(conn, server_side=True, do_handshake_on_connect=False), addr


if __name__ == "__main__":
    with Intake(("0.0.0.0", 9443), Sample) as server:
        identities()
        server.next_time = {}
        server.ctx = tls(server=True)
        server.serve_forever()
