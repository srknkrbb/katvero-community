# SPDX-License-Identifier: AGPL-3.0-only
"""Map authenticated clients to server-owned scopes before writing telemetry."""
import hashlib
import http.client
import http.server
import json
import re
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


class Sample(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        pin = hashlib.sha256(self.connection.getpeercert(binary_form=True)).hexdigest()
        identity = self.server.identities.get(pin)
        if not identity or self.path != "/v1/samples":
            return self.send_error(403)
        if self.server.next_time.get(pin, 0) > time.monotonic():
            return self.send_error(429)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 1 <= n <= 16384 or "Transfer-Encoding" in self.headers:
                raise ValueError()
            metrics, logs = encode(identity, json.loads(self.rfile.read(n)), time.time_ns())
        except (KeyError, TypeError, ValueError, RecursionError):
            return self.send_error(400)
        self.server.next_time[pin] = time.monotonic() + 4
        try:
            write("metrics", 8428, "/api/v1/import", metrics)
            write("logs", 3100, "/loki/api/v1/push", logs)
        except (OSError, http.client.HTTPException):
            return self.send_error(503)
        self.send_response(204)
        self.end_headers()


class Intake(http.server.ThreadingHTTPServer):
    def get_request(self):
        conn, addr = super().get_request()
        conn.settimeout(6)
        return self.ctx.wrap_socket(conn, server_side=True, do_handshake_on_connect=False), addr


if __name__ == "__main__":
    with Intake(("0.0.0.0", 9443), Sample) as server:
        server.identities = registrations(config()["clients"])
        server.next_time = {}
        server.ctx = tls(server=True)
        server.serve_forever()
