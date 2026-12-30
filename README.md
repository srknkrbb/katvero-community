# Katvero · Community 1.1.0-preview.3

[AGPL-3.0-only](LICENSE) · [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY.md)

Katvero brings monitoring, inventory and AI-assisted incident review into Grafana. This source snapshot targets a fresh Docker Compose lab only. It contains no customer database, signed distribution or Kubernetes release. An external AI provider is not provisioned automatically.

![Katvero Agent Office with synthetic data](office.jpg)

The Agent Office screenshot uses synthetic data. See the [service architecture and review guide](GRAFANA.md). A new installation starts with an empty inventory.

## Isolated build

Use a disposable host with Docker Compose v2, Python 3.12, Git, Go 1.27.5, unzip, Node.js 24.5+ and npm 11. Use a network without access to production. OpenBao requires GitHub access. Package and image downloads require registry access or populated caches. The host builds the native Linux architecture. Set BAO_ARCH to arm64 or amd64 for cross compilation. Avoid existing volumes and check network overlap in compose.yaml first.

```sh
sh test.sh
sh prepare.sh
docker compose build
docker compose up -d
docker compose ps -a
```

Open http://127.0.0.1:18976/ locally and create a synthetic administrator and customer. Keep real targets and credentials out of this preview. Stop with `docker compose down` to retain volumes. The service named `vault` runs OpenBao for internal API compatibility.

## Ask Katvero

Open Overview or Ask Katvero after creating a workspace. Ask “How healthy is my infrastructure?” and follow up with “Any errors in the last hour?” or select one of the observed targets. View evidence shows the queries used for that answer.

The guided assistant queries the bundled Grafana data sources through the signed-in session. It uses VictoriaMetrics scrape availability, current firing alert series and counts from Loki streams labelled `job="katvero"`. Error matches are patterns, not confirmed incidents. Time windows are 15 minutes, 1 hour, 6 hours or 24 hours. Samples may cover only part of the selected period. Target selection filters returned series by instance. No raw log lines or operator prompts are sent to a model. The last 12 exchanges are held in page memory until cleared or reloaded.

## Local verification

The pinned Grafana 13.4.1 image supplies React 19.2.8. Build with the matching React DOM lockfile and test rendering after any Grafana update. Run `node --test tests/evidence.test.mjs` in `plugin/` with Node 24.5 or newer. Verify the Overview and Ask Katvero pages in a browser with a fresh local installation.

The login page offers the reviewed Katvero source archive at /source.zip. Only files pinned in source-index.json are included. A mismatch stops preparation. Never add local configuration or secrets to the index. For the derived OpenBao build see build-bao.sh. This source preview contains no third-party service binaries.
