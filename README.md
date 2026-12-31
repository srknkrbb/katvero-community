# Katvero · Community 2.0.0-rc.1

[AGPL-3.0-only](LICENSE) · [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY.md)

Katvero helps on-call teams investigate service incidents across customers. Start with a daily briefing, inspect the evidence behind a recommendation and record what resolved the case. The stack runs on your own Docker host.

**Release candidate for isolated evaluation.** [Release status and limitations](REVIEW.md) · [Acceptance checklist](release/ACCEPTANCE.md) · [Grafana integration](GRAFANA.md)

```mermaid
flowchart LR
  C[Collector] --> M[VictoriaMetrics and Loki]
  M --> G[Grafana alerts]
  G --> I[Incident center]
  I --> A[Local AI review]
  A --> O[Operator decision]
  O --> H[Case history]
  O --> S[Optional Ansible lab]
  S --> V[Health check or rollback]
```

| Goal | Open |
|---|---|
| Start a new workspace | [Source checkout](#isolated-build) or [offline bundle](#start-here) |
| Connect a site | [Customer access](#customer-access) and [collector enrollment](#katvero-collector--200-rc1) |
| Investigate an alert | [Operator walkthrough](#operator-walkthrough) and [Ask Katvero](#ask-katvero) |
| Practice a recovery | [Cold recovery](#upgrade-and-cold-recovery) and [managed target](#two-person-managed-target-exercise) |

<details><summary>Earlier Agent Office example with synthetic data</summary>

![Agent Office example](office.jpg)

A new installation starts with an empty inventory.

</details>

## Start here

For a trusted offline bundle on a matching Docker host, verify the package provenance separately, then run `sh start.sh` from its directory. This checks the archive, loads the bundled images and starts the base stack on loopback. Keep port 18976 and the Compose subnets free. The optional local AI overlay needs a separately obtained pinned llama.cpp image and a local model. Allow one model to become healthy before evaluating latency. Reassess archived evidence reruns local inference without changing case state or resending email. No external AI, SMTP route, client identity or intervention worker is enabled by default. The bundle is an unsigned, single-architecture local candidate. Checksums detect corruption and do not authenticate a publisher.

The source checkout does not include prebuilt images. With the prerequisites below, run `sh release/source-up.sh`. To produce an offline bundle after building the core and optional images, run `bash release/package.sh /absolute/new-directory`. The client, intake, rehearsal and managed-web images must also be built locally first.

### Operator walkthrough

1. Open http://127.0.0.1:18976/ and create the administrator. Open Overview → Getting started. Add a customer, then use Datacenters & racks to link inventory. Organization provisioning and TLS trust still require administrator setup. The checklist verifies a mapping, not organization membership.
2. Collectors → Set up collector exports config.json separately from the one-time code. Use only trusted private DNS and certificates. Review fresh observations before enabling rules.
3. Open Incident center → Monitoring coverage. Compare linked targets to directly configured Grafana routes. Other contact points and policy routing are not inferred. Preview the rule and review the destination before enabling notifications.
4. Daily briefing summarizes the latest 250 scoped webhook cases. Active totals cover this sample. New counts cover the last 24 hours. Live alerts shows a separate metrics series. No series does not prove there are no alerts. A recovery message marks a recovered signal without closing the operator case.
5. Assign a case, inspect its archived counts, compare previous outcomes, review a playbook and close with a non-sensitive resolution note. Reopen as needed. Each action checks the revision and previous event. Latest 30 events per case are displayed. Local inference receives prior closed-case counts for the signal, never raw notes. Related cases are not proof of a shared cause. No automated device changes.

### Upgrade and cold recovery

Use Bash, Python 3, Docker Compose and age. Stop only your own test project and include all overlays via COMPOSE_FILE. For an offline bundle run commands in its directory. Replace PROJECT with the actual Compose project. Keep an age private identity separately from the encrypted backup. This archive includes the vault and its local recovery material. Secure it accordingly. External identity directories, model files, third-party endpoints and remote collector buffers must be protected separately.

```sh
docker compose -p PROJECT stop
bash release/recovery.sh save PROJECT /absolute/snapshot.age /absolute/recipients.txt
bash release/recovery.sh restore NEWPROJECT /absolute/snapshot.age /absolute/identity.txt
```

Only restore trusted archives into new empty projects on the matching release. Verify the restored data offline. Release old network reservations with docker compose down without volume removal before starting a replacement on the same ports and subnets. For an upgrade, preserve the old images and volumes. Test the new release against a recovered copy with external delivery disabled. Check login, customer ownership, rules, inbox and collector freshness. On failure stop the candidate and restart the previous project with the original images. Never start both with active delivery. Snapshots require downtime and are not continuous replication.

### Two-person managed target exercise

The managed overlay requires compose.remediation-lab.yaml plus compose.managed-lab.yaml. Set KATVERO_MANAGED_REF to the SHA256 hex of the exact scope digest followed by the case ID, both encoded as ASCII. Use dedicated fresh volumes. Only that case can change the readiness file of the isolated Nginx container. Two different authenticated operator logins are required for simulation and approval. The approving operator applies. No arbitrary destination, shell input or Docker socket is accepted. Restore all outstanding changes before changing release or binding. In the disposable test runner set the reference to 64 lowercase b characters and run delivery/v1/test_managed.py via stdin in the rehearsal image with the managed-web service up and the normal worker stopped. The exercise uses synthetic actor identities.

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

Customer viewers have read-only, scoped pages for infrastructure, telemetry and Ask Katvero. Operator case management requires the central administrator role. The API checks organization credentials, Viewer role, current plan revision and exact instance ownership on each evidence request. Only fixed queries reach Loki and VictoriaMetrics. The model sees the question and aggregate counts, with no tools or access to the data sources. Customers have no write access to shared planning or catalog records. This uses a shared telemetry store and requires globally unique, trustworthy instance labels. Use the certificate-bound Collector below for overlapping private addresses. Never bind an unqualified shared endpoint as a local target. Sessions recheck plan access on focus and every 15 seconds.

### Katvero Collector · 2.0.0-rc.1

**Managed enrollment**

1. Set up the central stack and mapped customer as described below. For a local Docker lab run `sh delivery/edge/lab-pki.sh ../local-collector-pki` with OpenSSL 3. Use a new private directory outside the repository. The script creates separate issuer, intake and client directories. Keep the root offline. The issuer needs an Ed25519 path-length-zero intermediate in issuer.pem and issuer.key plus a TLS certificate in server.pem and server.key. The client and intake trust bundles include the issuer and root. Grant only the service UID read access.
2. Point KATVERO_INTAKE_IDENTITY and KATVERO_ISSUER_IDENTITY at the corresponding absolute directories. Add `-f compose.issuer.yaml` after `-f compose.intake.yaml` on the central Compose command. Use a private endpoint with matching DNS SANs. The example certificates expect intake and issuer DNS names. KATVERO_ISSUER_BIND defaults to loopback on TCP 9444. Keep both ports restricted. The lab requires Docker aliases for these names or corresponding private DNS. Do not enable disposable test lifetimes.
3. In Infrastructure → Collectors choose Register collector, the customer, ID, allowed targets and One-time code. Download enrollment.code, move it privately to the client identity directory with ca.pem and config.json and remove the download. Treat this file as a credential. Reissuing an unused code invalidates the previous one. Only the digest is persisted centrally. The code expires in ten minutes. After enrollment remove the client copy. The generated private key stays on the client buffer volume. Do not transfer this volume to another customer.
4. Set config.json to `{"central":"https://intake:9443","issuer":"https://issuer:9444","targets":["192.168.1.10:8080"],"applicationLog":true}` with the registered endpoints. Start the collector as described below. It signs its request locally. The API issues a 30-day client certificate and accepts renewal during the last third of its lifetime using mutual TLS and the same key. A previous certificate can retrieve the replacement for five minutes while still valid. Ensure the issuer remains valid for longer than the requested lifetime. Expired certificates or a lost initial response after redemption require revocation and a new ID. CA and server certificate rotation remain operator tasks.
5. Expand Customer inventory and assign each target to an existing device or service in the mapped customer. Save an empty selection to unlink. Create new devices under Infrastructure. Select a linked scope and choose Ask about scope. Ask “How busy is the collector CPU and how many application errors occurred in the last 15 minutes?” CPU covers recent samples over 90 seconds, available memory is in MiB and application counts cover the selected window. These are Collector-wide observations. HTTP 4xx/5xx and error/critical events count as application errors. Missing streams do not establish zero errors. Select one Collector to see host values.

**Manual certificate enrollment**

Use **Infrastructure → Collectors** as an administrator of the central organization. Each customer needs a dedicated Grafana organization mapped in Infrastructure. Customer viewers cannot read the registry or register collectors.

1. Issue a server certificate with a DNS SAN for the intake hostname and a distinct client certificate per collector. Use a dedicated CA and keep its signing key offline. Keep ca.pem, cert.pem and key.pem outside the repository in separate identity directories readable only by the service UID (472). Never upload a private key to Grafana.
2. Set KATVERO_INTAKE_IDENTITY to the server directory. Run `docker compose -f compose.yaml -f compose.intake.yaml up -d --build` at the center. Keep the same overlays for subsequent upgrades. The default bind is loopback. For remote private sites bind KATVERO_INTAKE_BIND only to the authorized private interface and restrict TCP 9443 to the approved clients. Use one API and one intake replica with local persistent volumes.
3. Select **Register collector**, choose the customer, a unique lowercase ID and up to 64 authorized RFC1918 IPv4 endpoints with ports. Independently verify the SHA-256 fingerprint of the DER client certificate. Enter its 64 lowercase hex digits. Only an approved leaf certificate with a valid chain and the exact registered target set is accepted. Revoking stops subsequent requests and reserves the name and fingerprint. To replace a certificate, register a new ID and update the links. Keep registry and health volumes during upgrades. Preview 9 static config.json registrations must be re-entered in managed mode before switching senders. Use a maintenance window, as legacy senders do not buffer.
4. At the site set KATVERO_COLLECTOR_IDENTITY to the client directory and add config.json alongside the PEM files.

```json
{"central":"https://intake.example.invalid:9443","targets":["192.168.1.10:8080"],"applicationLog":true}
```

5. Set KATVERO_LOG_DIRECTORY to a dedicated read-only export folder and run `docker compose -f compose.collector.yaml -f compose.application.yaml up -d --build` in a unique Compose project per site. For metrics only omit the second overlay and set applicationLog to false. The outbound collector opens no inbound port. Never share queue volumes between identities.
6. Check the last accepted and measured timestamps. Under Infrastructure link the TCP instance to a service for Ask Katvero. The server constructs kvc:&lt;org&gt;:&lt;collector&gt;:&lt;ip&gt;:&lt;port&gt;. The system and application stream uses a separate kvc:&lt;org&gt;:&lt;collector&gt;:system identity. These measurements feed the fleet view and stores. Ask Katvero uses the linked TCP targets to derive the authorized Collector scope.

**Telemetry and retention**

- The Linux kernel visible through /proc supplies katvero_memory_available_bytes, katvero_memory_total_bytes, katvero_cpu_busy_ticks and katvero_cpu_total_ticks. Docker Desktop reports its Linux VM. These measurements describe the collector environment. TCP checks establish port reachability on the remote targets.
- Export one complete JSON object per line to application.jsonl, for example `{"event":"request","level":"info","status":200,"duration_ms":12}`. Accepted events are request, job, startup, shutdown and exception. Levels are debug, info, warning, error and critical. Only these fields and optional integer HTTP status and duration_ms survive. No message text or request data is copied. Invalid lines are counted. The reader starts at the beginning and reads up to 32 lines per cycle. Use append-only exports and retain files until consumed. Rotation can lose unread lines. Loki timestamps reflect collection time.
- The SQLite FIFO commits the file position and batch together. It holds 2,160 batches (about six hours at ten seconds) and expires data just before 24 hours. Oldest overflow is discarded and reported. Protect the storage volume with host disk encryption. Successful delivery requires both VictoriaMetrics and Loki. The receiver remembers the most recent accepted timestamp per certificate. Partial writes or a crash before checkpointing can cause retries. Keep clocks synchronized.
- The last reported queue depth is historical during outages. Offline means no accepted report for over 90 seconds. Missing log files, skipped lines and dropped batches are separate signals. No command execution, automatic remediation or application changes.

### Infrastructure

Select Customer → Datacenter → Rack → Device → VM → Service. Physical devices can also host services directly. Older racks appear under Unassigned until an admin names the datacenter. Services are comma-separated. Select a device, VM or service and link an observed Grafana instance. Each instance may be linked once across the register. Unlink before moving it. Use distinct instance labels across networks.

Ask about scope opens Ask Katvero with the selected path and linked descendants. All seven queries constrain the instance label. A missing mapping or stale plan blocks scoped analysis. Changing selection clears the conversation. Use entire workspace explicitly to reset. The selection lasts for this page session. In organization 1 this is an operator filter. Customer access requires the separate organization setup above. Inventory, discovery and other dashboards remain workspace-wide.

Admins can maintain a shared SQLite planning register with named customers, cabinets, U positions, generic front/rear diagrams and hosted VMs. Save each change before switching customers. This register does not change workspace access or connect networks. Do not store credentials here. Open Hardware catalog to register a front or rear panel. The optional public search link sends manufacturer, model and side to Google only when clicked. Obtain permission before use. Upload a cropped JPEG or PNG without identifiers, enter a public HTTPS source without query parameters or Original, credit the owner and record the license. Approval is an operator attestation. Images are re-encoded to JPEG in local SQLite. Limits are 480 KB input, 150 KB after encoding, 100 panels and 3.2 MB for the serialized catalog.

Use the catalog model selector in a device form or enter the exact manufacturer and model, hardware revision, type and height. Matching ignores case and repeated whitespace. Missing or ambiguous matches fall back to a labelled schematic. Removing a panel affects all plans without moving devices. The shared catalog is available only to workspace administrators.

## Local verification

The pinned Grafana 13.4.1 image supplies React 19.2.8. Build with the matching React DOM lockfile and test rendering after any Grafana update. Run `node --test tests/evidence.test.mjs` in `plugin/` with Node 24.5 or newer. Verify the Overview and Ask Katvero pages in a browser with a fresh local installation.

The login page offers the reviewed Katvero source archive at /source.zip. Only files pinned in source-index.json are included. A mismatch stops preparation. Never add local configuration or secrets to the index. For the derived OpenBao build see build-bao.sh. This source preview contains no third-party service binaries.

## Customer operations in 2.0.0-rc.1

As a workspace administrator, open **Infrastructure → Customers**, create or open a customer, and use the sidebar picker to switch. The selection is local to this browser tab. Grafana organization access is provisioned separately. A workspace administrator retains administrative access to all customers. Switching clears the current conversation and focus. Return to the workspace for global settings.

1. Register a collector under **Collectors** for a customer with a Grafana organization.
2. In **Networks**, add a canonical private IPv4 subnet and select its collector. Edit or remove the range here. Removing a range does not uninstall anything or delete inventory.
3. Under **Discovery**, run a check or schedule it every 15, 60 or 360 minutes. The API checks for due work once per minute. Discovery matches registered endpoints against the plan and checks the last 90 seconds of VictoriaMetrics up samples. No sample is distinct from down. This is passive inventory reconciliation. Unknown hosts are not probed. Link confirmed targets to inventory explicitly.
4. Use **Ask Katvero** or **Inventory** within the selected scope. Customer Alerts depends on matching ALERTS series. Grafana-managed rules may not publish these series. Use the workspace Alerts page for the authoritative Grafana rule list.

### Operations in 2.0.0-rc.1

Select a customer and a linked target as an operator administrator. Grafana objects live in the operator organization. Do not grant customers access to it. Changing a customer name or moving a target changes the scope. Review and pause old rules before reassignment. Grafana objects are not automatically deleted.

- **Monitoring profiles** suggests metrics, log sources and alerts for web, database, server, network, storage and generic services. Saving creates a Grafana dashboard for available target queries. Re-saving regenerates the managed panels. Collector CPU and memory describe the collector host. Device-specific signals still require their exporters.
- **Alert rules** saves a paused native Grafana rule per target, signal and mode. Preview the signal, edit the rule, choose an existing contact point or default routing and enable only after review. Alerting needs a working contact point. Anomaly mode uses absolute z-score with a one-hour reference window and two-minute gap. It requires 30 minute samples. For binary availability use a threshold below 1. NoData and Error are separate states.
- **Action catalog** runs a pinned local playbook in check mode. The same admin can approve local staging within 15 minutes for the exact revision, profile and playbook digest. SQLite holds the last actions. The staged file is local to the config volume. No device or exporter changes occur. No automatic remediation.
- **Collections** require a reviewed offline archive in delivery/v1/discovery/collections. Map each exact namespace-name-version.tar.gz to its verified SHA256 in lock.json, including dependencies. Rebuild the ansible image. The offline build rejects unexpected archives or checksum mismatches. Review licensing and test in isolation before promoting. Installing a collection does not authorize its execution.

### AI delivery and emergency cloud review

New rules default to the Katvero AI webhook. Provisioning uses a separate derived credential. The durable inbox deduplicates firing events by scope, fingerprint and start time. A local llama.cpp instance analyzes evidence before the configured central operator SMTP mailbox receives the recommendation. Without AI the message says fallback. Without SMTP the case stays pending. Uncertain SMTP submissions need manual review. Existing Grafana rules are not migrated. Choose the Grafana default only to bypass AI.

Set KATVERO_REVIEW_ORIGIN to an approved HTTPS origin for email links. Links open an authenticated review, never run a task on GET. Run Ansible check verifies fresh availability and recent error evidence on localhost. No AI text becomes executable code. No remote repairs are exposed.

Cloud is off by default. For a dedicated Grafana customer organization, a vault agent may render a read-only org-N.json for uid 472 in KATVERO_PROVIDER_DIR. Fields are Customer (exact name), Endpoint (HTTPS chat completions URL), Model and Key. Use compose.cloud.yaml only with restricted provider egress. Never commit these files. Emergency review in chat and the operator inbox asks for separate consent for each external request. The preview shows the destination, model, question or prior recommendation and aggregate counts. No raw logs, credentials or history are attached. The one-use grant expires after 120 seconds. Customer viewers can only use their own configured organization. Background notifications never switch to cloud.

## 2.0.0-rc.1 · Approved interventions in the local lab

The optional compose.remediation-lab.yaml overlay adds a networkless Ansible worker with a loopback HTTP fixture, private Unix socket and persistent SQLite journal. It is off in the base deployment. No monitored host or production configuration is modified. Include the overlay on the same Compose project as the API and local model.

```sh
docker compose -f compose.yaml -f compose.local-ai.yaml -f compose.remediation-lab.yaml up -d --build
```

1. As an authorized workspace administrator, select a customer, **Action catalog**, a linked target and an analyzed case. If necessary use **Refresh cases**. Only the latest 12 inbox entries for the target appear.
2. **Ask local AI to select** maps the case advice to an exercise or declines to match. The operator chooses a reviewed action. Free text never becomes a command.
3. Choose a standard run or inject an HTTP 503 during the post-check. **Simulate intervention** runs Ansible in check mode and verifies that the original state did not change.
4. Review the isolated impact, health criterion and playbook digest. Reject or explicitly approve, then apply separately. This is single-operator approval. The actor, case, plan revision, run and build must match. Each review step expires after 15 minutes.
5. Read the timeline. A failed health check restores the initial disabled setting and verifies the baseline response. Successful changes remain until manual restoration. A restored fault is intentionally unhealthy. The journal survives container replacement. Interrupted writes are recovered at startup. Failed recovery blocks further changes for the case until retried.

The five fixture actions restore the health route, metrics endpoint, access logging, upload size limit or JSON response type. The chosen exercise validates mechanics only. It does not diagnose or repair the original device. A deployment without this overlay keeps diagnostics and policy staging.

Run the disposable acceptance suite after building the rehearsal image.

```sh
docker run --rm --network none --read-only --user 472:472 --cap-drop ALL --tmpfs /tmp --tmpfs /lab:uid=472,gid=472,mode=0700 --tmpfs /pipe:uid=472,gid=472,mode=0700 -i katvero-preview/rehearsal:2.0.0-rc.1 python -IB - <delivery/v1/test_rehearsal.py
```

### Evaluating the latest source

See [the three-role walkthrough](REVIEW.md#follow-up-on-main--unreleased) for changes since the RC1 baseline. Start with a customer card in Overview. In Ask Katvero choose a period and select **Compare log errors with the previous period**. For installation diagnostics run `python3 release/doctor.py` from the Compose directory. See [base profile checks](release/ACCEPTANCE.md#read-only-base-profile-check) for limits.

The source tree uses plugin build 2.0.0-rc.1.1 to distinguish the UI from the original RC1 package. Compose tags remain at the RC1 baseline. Rebuild from a single commit and record image digests before evaluation. No new signed release has been published.
