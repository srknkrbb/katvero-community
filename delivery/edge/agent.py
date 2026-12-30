# SPDX-License-Identifier: AGPL-3.0-only
"""Only probe explicitly configured TCP endpoints. No listener or command path."""
import http.client
import json
import socket
import subprocess
from pathlib import Path
from buffered import drain, enqueue, open_buffer
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

from common import address, config, tls


def probe(target):
    try:
        with socket.create_connection(address(target), timeout=2):
            state = "up"
    except ConnectionRefusedError:
        state = "connection refused"
    except TimeoutError:
        state = "timeout"
    except OSError:
        state = "unreachable"
    return {"target": target, "state": state}


def run():
    cfg = config()
    url = urlsplit(cfg["central"])
    if url.scheme != "https" or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ("", "/"):
        raise ValueError("Invalid intake origin")
    targets = cfg["targets"]
    if not 1 <= len(targets) <= 64 or len(set(targets)) != len(targets):
        raise ValueError("Expected 1-64 distinct targets")
    for target in targets:
        address(target)
    managed = bool(cfg.get("issuer"))
    ctx = None if managed else tls()
    db = open_buffer("/buffer/events.db")
    path = Path("/source/application.jsonl") if cfg.get("applicationLog") is True else None

    def send(sample):
        conn = http.client.HTTPSConnection(url.hostname, url.port or 443, context=ctx, timeout=10)
        try:
            conn.request("POST", "/v2/samples", json.dumps(sample), {"Content-Type":"application/json"})
            code = conn.getresponse().status
            if code != 204:
                print("Batch retained, HTTP",code)
            return code == 204
        except (OSError, http.client.HTTPException):
            print("Intake unavailable, batch retained")
            return False
        finally:
            conn.close()

    with ThreadPoolExecutor(max_workers=8) as pool:
        while True:
            started = time.monotonic()
            enqueue(db, list(pool.map(probe, targets)), path)
            if managed:
                try:
                    subprocess.run(["/app/identity-client"], check=True, timeout=8)
                    ctx = tls(managed=True)
                except (OSError, subprocess.SubprocessError):
                    print("Enrollment or renewal unavailable")
            if ctx is not None:
                drain(db, send)
            time.sleep(max(1,10-(time.monotonic()-started)))


if __name__ == "__main__":
    run()
