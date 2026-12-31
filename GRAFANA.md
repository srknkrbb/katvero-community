# Grafana integration · 2.0.0-rc.1

RC1 runs inside the Grafana instance supplied by the Katvero Compose stack. Use the matching plugin and service from the same checkout. A standalone ZIP does not provision the API or telemetry. For a local install follow the [operator walkthrough](README.md#operator-walkthrough). For release evidence see [REVIEW.md](REVIEW.md).

The central organization manages cases and rules. A dedicated customer organization has separately scoped read-only access. The authenticated Katvero webhook records firing and recovery states. A case closure records an operator decision and does not change the Grafana rule. Live alert series can omit Grafana-managed alerts. Compare provisioned rules under Incident center → Monitoring coverage.

## Historical catalog submission · 1.0.2

The existing catalog review is for 1.0.2. RC1 has not been submitted or signed. The following instructions document that earlier submission only.

Use the [platform tag](https://github.com/srknkrbb/katvero-community/tree/v1.0.2) for Docker Compose. The [catalog source tag](https://github.com/srknkrbb/katvero-community/tree/grafana-v1.0.2) contains the same plugin subtree with src/plugin.json at its root. See plugin/README.md for the Webpack and Mage build. The original Agent Office screenshot is illustrative and uses synthetic data.

## Review procedure

1. Follow README.md on an isolated Docker host. Build from a fresh source checkout. Never mount existing volumes. The lab provisions Grafana, the app, Loki, VictoriaMetrics and a self-contained OpenBao test instance.
2. Visit http://127.0.0.1:18976/ and create a disposable administrator. No shared password is necessary. Create a synthetic customer, then verify the monitoring endpoints. An empty inventory on first run is expected. Leave external AI, mail, remote credentials, discovery and intervention disabled.
3. In Grafana, inspect Katvero's setup and inventory views. The setup resource is /api/plugins/katvero-signalbrief-app/resources/api/office/setup. Verify it returns 200 for the provisioned administrator and denies anonymous requests. The service has no host port.
4. Run sh test.sh for service and bridge regression tests. Stop the lab with docker compose down.

## Trust boundary

The dedicated backend runs with organization 1. The signed-in identity originates from the Grafana SDK context. The bridge sends only approved paths to one fixed internal endpoint. It never passes browser cookies or Authorization headers. Viewer and Editor accounts cannot POST. The server checks the trusted service identity, role and workspace membership again. Persistent SQLite records, inventory, socket access and diagnostics belong to katvero-api. Only the bridge in Grafana and the API share their internal network.

The setup process derives a separate API key from the OpenBao-backed installation key. It writes the API credential and Grafana secureJsonData provisioning document to separate memory volumes. The isolated Docker link uses HTTP. Do not extend this network to untrusted services or other hosts. For production, add an authenticated encrypted transport and independently protected recovery keys.

The app is submitted for the free catalog. Optional integrations can use hosted services. No paid service is required for review. The lab permits the unsigned app. Do not copy this development exception to production.
