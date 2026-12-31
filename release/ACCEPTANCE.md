# Katvero 2.0.0-rc.1 acceptance

Use disposable identities and an isolated Docker host. Never use production credentials, SMTP or devices. Start one candidate at a time.

|Persona|Exercise|Acceptance condition|
|---|---|---|
|New administrator|Run sh start.sh in the verified native bundle. Create the first account.|Login loads without installing compilers on the host.|
|MSP operator|Add two customers, bind a private test service in one and switch customers.|Only the selected customer has that target and its cases.|
|Security reviewer|Check a non-admin session, a different customer and a stale plan.|No cross-customer result or unauthorized write.|
|Operator|Deliver the same synthetic webhook twice and a matching recovery.|One case with independent recovery status. No SMTP configured.|
|Operator|Assign a case, then close it with an outcome. Try submitting the old review again.|The timeline preserves identity and rejects the stale change.|
|On-call engineer|Load the optional local model, wait for health and send another occurrence.|New evidence contains prior closed case count. Check the recommendation against source observations.|
|Reviewer|Review archived evidence again.|No transition or additional notification.|
|Automation approver|Use only the isolated managed-web overlay with two different authorized identities.|Self-approval fails, HTTP 503 becomes 200, rollback restores 503.|
|Recovery administrator|Save a cold snapshot and restore into an unused project.|Check every database, both customers, login and the closed case before allowing delivery.|

Record independent tester, architecture, release checksum, dates, observed failures and disposition. Release requires independent sign-off, plugin signature, verified distribution provenance, a clean run on each supported target and explicit acceptance of network and recovery boundaries. Automated lab tests alone do not meet this requirement.

## Read-only base profile check

From the directory containing compose.yaml, use Python 3 to run `python3 release/doctor.py` or `python3 release/doctor.py --json`. Use the same local Docker context and COMPOSE_PROJECT_NAME as the installation. In the offline package this tool is covered by SHA256SUMS.

Exit 0 requires the two initialization jobs to have exited successfully, each remaining base service to be running, declared health checks to pass, a single loopback gateway binding and Grafana to report a healthy database. The check uses the gateway's configured Host header. Optional ingress profiles can trigger a port warning. Review the intended exposure without disabling the check. Exit 1 requires attention. Inspect the affected service locally and redact logs before sharing. The check never starts, stops or repairs services. It cannot prove telemetry freshness, mail delivery, restore viability or model quality.
