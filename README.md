# Katvero · Community 1.1.0-preview.7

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

The guided assistant queries the bundled Grafana data sources through the signed-in session. It uses VictoriaMetrics scrape availability, current firing alert series and counts from Loki streams labelled `job="katvero"`. Error matches are patterns, not confirmed incidents. Time windows are 15 minutes, 1 hour, 6 hours or 24 hours. Samples may cover only part of the selected period. Target selection filters returned series by instance. The default deployment uses query results alone. Admins can enable local Qwen3-4B with a compatible local GGUF file and llama.cpp on the private inference network. The model receives the current question and numeric counts only. Never include secrets in questions. No automatic remediation is available in chat. The last 12 exchanges are held in page memory until cleared or reloaded.

### Optional local inference

Set KATVERO_GGUF to the absolute path of a readable Qwen3-4B GGUF and KATVERO_MODEL_UID to its numeric uid:gid. Use the same Compose project and local overrides as the workspace.

```sh
docker compose -f compose.yaml -f compose.local-ai.yaml up -d assistant katvero-api
```

The tested host is ARM64. Allow 5 GiB for inference. There is one inference slot. When it is busy, offline or exceeds 26 seconds, the workspace still displays the measured results. Hypotheses need human verification. Log matches and failed scrapes on the same instance in the same time window do not establish causation. Browser-provided counts are advisory. No commands or model-generated queries are executed.

### Customer access

Organization 1 is the trusted operator workspace. Never enroll customers there. Create a dedicated Grafana organization per customer and provision each account exclusively as Viewer in its own organization. Disable automatic membership in organization 1 for these identities. Do not add data sources, dashboards with shared credentials or additional plugins to customer organizations. Grafana server administrators remain trusted operators. Review memberships and sources after all SSO changes.

From a trusted ephemeral administration container on the private bridge run `python3 delivery/v1/customer_org.py` with CUSTOMER_ORG set to the numeric organization ID. Mount the current Grafana admin password file at /run/secrets/admin and the read-only apiaccess volume at /run/katvero-auth. The script verifies the membership and empty data sources before configuring a distinct plugin key. Re-provision after rotating the bridge key. In Infrastructure select the customer, expand Manage customer & datacenters, enter that organization ID and save access. Clear the field to revoke access. Never recycle customer identifiers or instance labels.

The customer view shows only Infrastructure and Ask Katvero. The API checks organization credentials, Viewer role, current plan revision and exact instance ownership on each evidence request. Only fixed queries reach Loki and VictoriaMetrics. The model sees the question and aggregate counts, with no tools or access to the data sources. Customers have no write access to shared planning or catalog records. This uses a shared telemetry store and requires globally unique, trustworthy instance labels. Do not onboard overlapping labels from independent networks. Sessions recheck plan access on focus and every 15 seconds.

### Infrastructure

Select Customer → Datacenter → Rack → Device → VM → Service. Physical devices can also host services directly. Older racks appear under Unassigned until an admin names the datacenter. Services are comma-separated. Select a device, VM or service and link an observed Grafana instance. Each instance may be linked once across the register. Unlink before moving it. Use distinct instance labels across networks.

Ask about scope opens Ask Katvero with the selected path and linked descendants. All seven queries constrain the instance label. A missing mapping or stale plan blocks scoped analysis. Changing selection clears the conversation. Use entire workspace explicitly to reset. The selection lasts for this page session. In organization 1 this is an operator filter. Customer access requires the separate organization setup above. Inventory, discovery and other dashboards remain workspace-wide.

Admins can maintain a shared SQLite planning register with named customers, cabinets, U positions, generic front/rear diagrams and hosted VMs. Save each change before switching customers. This register does not change workspace access or connect networks. Do not store credentials here. Open Hardware catalog to register a front or rear panel. The optional public search link sends manufacturer, model and side to Google only when clicked. Obtain permission before use. Upload a cropped JPEG or PNG without identifiers, enter a public HTTPS source without query parameters or Original, credit the owner and record the license. Approval is an operator attestation. Images are re-encoded to JPEG in local SQLite. Limits are 480 KB input, 150 KB after encoding, 100 panels and 3.2 MB for the serialized catalog.

Use the catalog model selector in a device form or enter the exact manufacturer and model, hardware revision, type and height. Matching ignores case and repeated whitespace. Missing or ambiguous matches fall back to a labelled schematic. Removing a panel affects all plans without moving devices. The shared catalog is available only to workspace administrators.

## Local verification

The pinned Grafana 13.4.1 image supplies React 19.2.8. Build with the matching React DOM lockfile and test rendering after any Grafana update. Run `node --test tests/evidence.test.mjs` in `plugin/` with Node 24.5 or newer. Verify the Overview and Ask Katvero pages in a browser with a fresh local installation.

The login page offers the reviewed Katvero source archive at /source.zip. Only files pinned in source-index.json are included. A mismatch stops preparation. Never add local configuration or secrets to the index. For the derived OpenBao build see build-bao.sh. This source preview contains no third-party service binaries.
