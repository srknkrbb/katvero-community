#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Read-only checks of the local base Compose stack. Never print container configuration."""
import argparse
import json
import os
import subprocess
import sys
import http.client

ONESHOT = {"init", "cert-init"}
BASE = ONESHOT | set("vault vault-init ansible gateway enrollment metrics logs setup receiver collector mailer grafana katvero-api".split())


def inspect(rows):
    findings = []
    ports = []
    for name in sorted(BASE):
        matches = [r for r in rows if r["Service"] == name]
        if len(matches) != 1:
            findings.append(f"{name}: expected one container. Check project name and compose ps -a.")
            continue
        row = matches[0]
        if name in ONESHOT:
            if row["State"] != "exited" or row["ExitCode"] != 0:
                findings.append(f"{name}: initialization incomplete. Inspect setup logs before retrying.")
        elif row["State"] != "running" or row.get("Health") not in (None, "", "healthy"):
            findings.append(f"{name}: not ready. Inspect container status and recent logs locally.")
    for row in rows:
        for p in row.get("Publishers") or []:
            if not p.get("PublishedPort"):
                continue
            if (row["Service"] == "gateway" and p.get("URL") == "127.0.0.1"
                    and p.get("Protocol") == "tcp" and p.get("TargetPort") == 8080):
                ports.append(int(p["PublishedPort"]))
            else:
                findings.append("Unexpected port binding. Review published ports against the isolated base profile.")
    if len(ports) != 1:
        findings.append("Expected one local gateway. Check the 127.0.0.1 port mapping.")
    return findings, ports


def command(*args):
    return subprocess.check_output(["docker", *args], stderr=subprocess.DEVNULL, timeout=15, text=True)


def check():
    if os.getenv("DOCKER_HOST") or not command("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").strip().startswith("unix:"):
        raise ValueError()
    raw = command("compose", "ps", "-a", "--format", "json").strip()
    rows = json.loads(raw) if raw.startswith("[") else [json.loads(x) for x in raw.splitlines()]
    findings, ports = inspect(rows)
    if len(ports) == 1:
        conn = http.client.HTTPConnection("127.0.0.1", ports[0], timeout=5)
        try:
            conn.request("GET", "/api/health", headers={"Host": "127.0.0.1:18976"})
            response = conn.getresponse()
            if response.status != 200 or json.loads(response.read(4096)).get("database") != "ok":
                raise ValueError()
        except (ValueError, OSError, http.client.HTTPException, AttributeError):
            findings.append("Grafana health endpoint unavailable. Inspect gateway, Grafana and database readiness.")
        finally:
            conn.close()
    return findings


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        issues = check()
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError):
        issues = ["Cannot inspect the local Docker project. Check context, permissions and Compose directory."]
    if args.json:
        print(json.dumps({"ready": not issues, "issues": issues}))
    else:
        print("\n".join(issues) if issues else "Base containers, loopback binding and Grafana database check passed.")
    sys.exit(int(bool(issues)))
