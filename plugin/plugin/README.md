# Katvero

Katvero helps operators investigate a device alert alongside its metrics, logs and recorded evidence. It runs in a dedicated self-managed Katvero installation. The app depends on a local inventory, monitoring services and a management backend provided by that installation.

## Requirements

This review build targets Linux on AMD64 or ARM64. It has been tested with Grafana 13.4.1 in the Katvero lab. Installing the ZIP alone does not supply the required services or configure a shared Grafana instance.

## Getting started

1. Use an isolated, provisioned Katvero installation. Complete the initial administrator setup before granting others access.
2. Create a customer in the setup wizard and confirm the local VictoriaMetrics and Loki connections. External connections can remain disabled.
3. Open the inventory, select a device and review its available evidence. Data appears after collection. Empty panels can indicate that a source has not yet produced observations.
4. Open the metrics, logs and alerts views to compare evidence for the same period. Review any proposed action before making a change.

## Access and data

Katvero uses Grafana authentication and organization roles. Administrative setup requires an authorized administrator. Restrict access to the deployment and its persistent volumes. Use the configured secrets service for integration credentials. Do not include credentials, customer addresses or raw event messages in support requests.

## Support

During review, report the app and Grafana versions, a sanitized reproduction procedure and the affected view through the designated Katvero review contact. This candidate is for controlled evaluation only.
