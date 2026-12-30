# SPDX-License-Identifier: AGPL-3.0-only
import ipaddress
import json
import ssl
from pathlib import Path

ROOT = Path("/identity")
PRIVATE = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
STATES = ("up", "connection refused", "timeout", "unreachable")


def address(value):
    host, port = value.split(":")
    ip = ipaddress.IPv4Address(host)
    if not any(ip in net for net in PRIVATE) or not 1 <= int(port) <= 65535 or str(int(port)) != port:
        raise ValueError("Expected a private IPv4 address and port")
    return host, int(port)


def config():
    return json.loads((ROOT / "config.json").read_bytes())


def tls(server=False, managed=False):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER if server else ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_3
    ctx.verify_mode = ssl.CERT_REQUIRED
    ctx.load_verify_locations(cafile=str(ROOT / "ca.pem"))
    if managed:
        ctx.load_cert_chain("/buffer/client.pem", "/buffer/client.key")
    else:
        ctx.load_cert_chain(ROOT / "cert.pem", ROOT / "key.pem")
    return ctx
