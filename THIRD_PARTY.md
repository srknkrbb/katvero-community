# Third-party rights

AGPL-3.0-only is scoped to original Katvero contributions. External programs, assets and notices retain their licenses. The release candidate ships source, not service binaries.

- The original dependencies.json and NOTICES.txt document the 1.0.0 baseline retained for the standalone service. The new Grafana app uses plugin/go.mod, plugin/package-lock.json and plugin/NOTICES.txt for its own dependency inventory. The catalog wrapper uses Webpack and Mage generated from Grafana create-plugin 10.2.2. Third-party generated scaffolding retains its upstream terms.
- Kenney Furniture Kit models are CC0. The original notice is in plugin/src/office/models/License.txt.
- [OpenBao](https://github.com/openbao/openbao/tree/d4c90227aed1b223f313500d5aaccef7c39fdc3f) uses MPL-2.0. The modified build recipe dated 2026-12-30 is in build-bao.sh. It also changes two Go files from [Okta v2.20.0](https://github.com/okta/okta-sdk-golang/tree/v2.20.0) under its own license. Preserve notices and provide corresponding sources and changes when distributing binaries.
- [Grafana and Loki](https://grafana.com/licensing/) include AGPL components. Ansible Core is GPL-3.0-or-later and VictoriaMetrics community is Apache-2.0. These run separately. The Dockerfile defines the actual build inputs. Nginx, Python, Alpine, Go, Node and their packages retain independent terms. A full per-image SBOM, license review and source provision are required before offering images. No trademark rights are granted.
