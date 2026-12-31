# Katvero 2.0.0-rc.1 · Release review

[Quick start](README.md#start-here) · [Operator acceptance](release/ACCEPTANCE.md) · [Grafana integration](GRAFANA.md) · [Security boundaries](SECURITY.md)

The candidate is for an isolated evaluation with synthetic data. It is distributed as source here. The GitHub branch does not contain the prebuilt offline bundle, a model, customer data or signing credentials.

## Product review

| Area | Available in RC1 | Still open |
|---|---|---|
| 1. Readiness | Separate Compose services, reproducible source manifest and local acceptance procedure | Independent acceptance, signed releases and deployment qualification |
| 2. First use | Offline launcher, administrator enrollment, customer picker, collector configuration download | Dedicated Grafana organization provisioning and certificate preparation still need an administrator. Discovery reconciles observations and registered endpoints only. |
| 3. Ask Katvero | Scoped telemetry counts, local inference, archived evidence replay and explicit cloud consent per request | Arbitrary historical comparisons, full log investigation and capacity forecasts |
| 4. Automation | Five isolated exercises and a separate Nginx readiness action with two distinct logins | General remote device changes and unattended remediation are unavailable |
| 5. Navigation | Context-aware operator navigation, incident queue and action catalog | Further simplification and integrated user administration |
| 6. Overview | Last-day briefing, active cases, delivery state, setup checklist and target health | Complete overnight change digest and long-term performance views |
| 7. Operations | Rule coverage, encrypted cold backup, restore checks, CI definition | Independent recovery custody, tenant escalation, maintenance windows, ticketing, SLA reports and mobile acceptance |
| 8. Delivery | Native ARM64 lab, offline archives and rollback exercise | Full architecture matrix, signatures and production upgrade rehearsal |
| 9. Positioning | Self-hosted monitoring and AI-assisted incident review | Independent usability study and guided public demo |

## What the lab proved

- A clean ARM64 Compose installation accepted an administrator and two synthetic customers. A duplicate firing webhook produced one case. A recovery webhook updated the signal separately. Stale writes and access from the wrong customer scope failed.
- The local model received counts from the same signal and target. A previous closure is context, not evidence that a remedy succeeded. With simultaneous models the service sometimes returned fallback advice. No external email was sent.
- The separate managed Nginx exercise used synthetic actors. Self-approval failed. A successful change returned HTTP 200. Manual restoration and a forced failed check returned the initial HTTP 503.
- A cold restore to an empty project recovered 22 persistent volumes. Eight SQLite integrity checks passed. Login, customers and case history survived.
- The offline scan of 19 ARM64 images found zero high or critical findings with the Trivy database dated 2026-12-30. The scope excludes external AI runtimes, unpacked plugin binaries and lower severities. Recheck every rebuild.

## License and historical evidence

Katvero source uses [AGPL-3.0-only](LICENSE). See [third-party notices](THIRD_PARTY.md). The local login page offers the reviewed source bundle. Regenerate the manifest and corresponding source archive after changes. Keep the applicable notices, source and build instructions with binary distributions.

The 1.0.x tests covered OpenBao TLS, Raft, AppRole, KV v2, failed compare-and-set, authorization, restart and integrity. Earlier AMD64 results used emulation. Those results do not qualify RC1. Never attach existing Vault volumes to this lab. In-place migration, multi-node operation and Transit remain outside the tested scope.

## Follow-up on main · unreleased

| Persona | Task to repeat | What to verify |
|---|---|---|
| Product owner | Open Overview in the operator workspace, then choose a customer card | Site, device and linked target counts match Infrastructure. Only an online collector satisfies the collector step. A recorded organization ID alone does not prove access isolation. |
| Operator | Review the daily briefing, select a mapped case in that customer and open Target logs or Ask about this target | The scope shows the case target. While typing a resolution, a new incident must not inherit the draft. A concurrent review requires a fresh decision. |
| Operator | Ask “Compare log errors with the previous period” | Both windows share a boundary. Missing log samples show a dash. AI commentary uses the current window only. The table compares observed counts, without extrapolation. |
| Administrator | Run the base stack check in the deployment directory | See the [acceptance guide](release/ACCEPTANCE.md). Failure must produce a nonzero exit code and no credentials. |

The briefing calculates mean minutes from the recorded signal timestamp to the latest closure for cases currently closed in the past 24 hours. It excludes lab-only cases from this statistic. The latest 250 records can be incomplete. This is a review metric, not an SLA guarantee.

A fresh emulated AMD64 evaluation of the RC1 baseline covered enrollment, two synthetic customers, duplicate intake, recovery, evidence and closure. The offline scan of 19 AMD64 images reported no high or critical findings in the cached database. These results apply to that build only. Repeat for each release digest on native hardware with current vulnerability data.

The source tree uses plugin build 2.0.0-rc.1.1 to distinguish the UI from the original RC1 package. Compose tags remain at the RC1 baseline. Rebuild from a single commit and record image digests before evaluation. No new signed release has been published.

In a customer workspace, Topology follows configured datacenter, rack, device and service bindings. Open a target and continue to Ask Katvero without widening the scope. Use All customer targets to reset the selection. Network traffic is not inferred from bindings.
