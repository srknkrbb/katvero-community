# Security and release status

Isolated review only. Use synthetic data and a disposable environment. Local bootstrap stores recovery material in lab volumes. Require independent custody and review unsigned Grafana plugin allowances before any deployment. Never share volumes, logs or recovery files. Please report vulnerabilities privately using the Security tab of this repository. Avoid public issues for sensitive findings.

## RC1 evaluation boundary

The base package binds the UI to loopback. Automatic repair is off. Keep the optional managed Nginx overlay isolated. Distinct test logins demonstrate separation of duties for that action only. The other five exercises use a single operator on disposable replicas. Never add production credentials or hosts.

Treat the encrypted recovery archive as highly sensitive. It includes the local vault and its bootstrap recovery material. Maintain the decryption identity separately and restrict access to both. Never commit archives, enrollment codes, generated credentials or provider files. Verify publisher provenance independently of SHA256SUMS. The lab allows an unsigned plugin. See [the release review](REVIEW.md) for scan scope and limitations.

## Earlier release evidence

The upstream OpenBao 2.7.4 binary linked go-jose/v3 3.0.5. The Katvero build updates CAP to 0.16.0 and adapts the Okta SDK imports and serialization call to go-jose/v4 4.1.9. It rejects v3 in the linked module list. See [upstream advisory](https://github.com/go-jose/go-jose/security/advisories/GHSA-mgcc-cww5-fp2q). Track upstream releases and retire the local adaptation when possible.

The 1.0.0 ARM64 and emulated AMD64 lab scans covered 14 service images per architecture. They found no critical or high severity issues at scan time. Each architecture had 106 medium and 9 low findings, including duplicates across images. Scanning each unpacked plugin backend separately identified four medium OpenTelemetry findings. Rebuild and rescan dependencies before operational use. JWT and Okta SSO require separate verification.

The 1.0.2 preview separates the app and the Katvero API. See GRAFANA.md for authentication, deployment isolation and residual transport risks. Earlier scan totals do not cover this new build.

### 1.0.2 outbound request policy

The app creates a new request for a constant internal endpoint. The transport checks the exact URL, Host and method before sending. Incoming headers cannot override the destination. Redirects are rejected. Only an authenticated administrator may supply a bounded POST body. Keep the dedicated API network isolated. The internal HTTP hop does not provide encryption.
