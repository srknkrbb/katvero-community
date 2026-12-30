# SPDX-License-Identifier: AGPL-3.0-only
"""Only probe explicitly configured TCP endpoints. No listener or command path."""
import http.client
import json
import socket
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
    ctx = tls()
    with ThreadPoolExecutor(max_workers=8) as pool:
        while True:
            rows = list(pool.map(probe, targets))
            conn = http.client.HTTPSConnection(url.hostname, url.port or 443, context=ctx, timeout=10)
            try:
                conn.request("POST", "/v1/samples", json.dumps(rows), {"Content-Type": "application/json"})
                print("Collection accepted" if conn.getresponse().status == 204 else "Collection rejected")
            except (OSError, http.client.HTTPException):
                print("Intake unavailable")
            finally:
                conn.close()
            time.sleep(10)


if __name__ == "__main__":
    run()
