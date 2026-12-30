# Grafana catalog review

Katvero is a self-hosted Grafana app for investigating inventory, telemetry and incident evidence. Requested listing is Public (free). The license for original Katvero contributions is AGPL-3.0-only. Third-party notices accompany the archive. No private signing key or production URL is required for initial review.

## Test instructions

1. Use a fresh isolated Linux AMD64 or ARM64 Docker environment. Follow README.md to run the tests and prepare the bundles. Run `python3 catalog.py ../katvero-signalbrief-app-1.0.0.zip` to reproduce the unsigned catalog ZIP. It adds the example screenshot, documentation, license and notices to the same runtime files.
2. Build the Compose images and start the stack. The stack provisions Grafana and its companion services. For a controlled test of the catalog ZIP, compare the two Linux executables and module.js against delivery/v1/bundle/plugin.zip. The lab allows the unsigned development build. Do not enable unsigned plugins in production.
3. Open the loopback address from README.md. Create a disposable local administrator and a synthetic customer. No shared password or external connection is required. Verify the setup screen, inventory and built-in Loki and VictoriaMetrics checks. A new installation starts without device telemetry. Leave mail, remote credentials, discovery and intervention disabled.
4. To reproduce the illustrative Office view, run npm ci and node build.mjs inside plugin/dev/office, then serve plugin/private-preview/tmp/office on loopback and open /?mock=1. This is a development fixture. The production build disables mock data.
5. Stop the disposable stack. Do not attach test volumes or any customer information to a submission.

## Submission review

Upload the source and plugin ZIP files separately. No full public Git history is required for file upload. Declare the actual affiliation and commercial integrations of the submitting organization. No paid service is needed for this local test. The final signature class is assigned by Grafana Labs. Wait for permission to sign after first review. Do not use a private root URL signature for the catalog.

[Grafana submission workflow](https://grafana.com/developers/plugin-tools/publish-a-plugin/publish-a-plugin)
