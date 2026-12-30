FROM python:3.12-alpine@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc AS runtime
RUN apk upgrade --no-cache
ENV PYTHONDONTWRITEBYTECODE=1
FROM runtime AS crypto
RUN pip install --no-cache-dir --only-binary=:all: cryptography==51.0.1 cffi==2.1.1 pycparser==3.12

FROM runtime AS init
COPY --chmod=0755 volumes.py bootstrap.py manage.py connectors.py images.json loki.yaml /app/
COPY --chmod=0755 bundle/plugin.zip bundle/digest /app/bundle/
LABEL org.opencontainers.image.title="katvero-init" org.opencontainers.image.version="2.0.0-rc.1"

FROM crypto AS cert-init
COPY --chmod=0755 discovery/provision.py discovery/secrets_store.py /app/
USER 472:472
LABEL org.opencontainers.image.title="katvero-cert-init" org.opencontainers.image.version="2.0.0-rc.1"

FROM scratch AS vault
ARG TARGETARCH
COPY --chmod=0755 bundle/bao-${TARGETARCH} /bin/bao
COPY bundle/bao-LICENSE /LICENSE
COPY bundle/okta-LICENSE /licenses/okta-LICENSE
ENV PATH=/bin
COPY discovery/vault.hcl /config.hcl
USER 472:472
ENTRYPOINT ["/bin/bao"]

FROM runtime AS vault-init
COPY --chmod=0755 discovery/provision.py discovery/secrets_store.py /app/
USER 472:472
LABEL org.opencontainers.image.title="katvero-vault-init" org.opencontainers.image.version="2.0.0-rc.1"

FROM crypto AS ansible
RUN pip install --no-cache-dir --only-binary=:all: ansible-core==2.20.12 Jinja2==3.1.6 MarkupSafe==3.0.4 packaging==26.4 PyYAML==6.0.5 resolvelib==1.2.1
ENV HOME=/tmp ANSIBLE_LOCAL_TEMP=/tmp/ansible-local ANSIBLE_REMOTE_TEMP=/tmp/ansible-remote
COPY --chmod=0755 discovery/monitor.yml discovery/profile.yml discovery/diagnose.yml discovery/runner.py /app/
COPY discovery/collections/ /opt/collections/
ENV ANSIBLE_COLLECTIONS_PATH=/opt/ansible
RUN --network=none cd /opt/collections && python -I install.py
USER 472:472
LABEL org.opencontainers.image.title="katvero-ansible" org.opencontainers.image.version="2.0.0-rc.1"

FROM nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS gateway
RUN apk upgrade --no-cache
COPY --chmod=0755 gateway.conf /etc/nginx/nginx.conf
COPY --chmod=0755 login.html /web/login.html
COPY --chmod=0644 bundle/source.zip /web/source.zip
USER 472:472
LABEL org.opencontainers.image.title="katvero-gateway" org.opencontainers.image.version="2.0.0-rc.1"

FROM runtime AS enrollment
COPY --chmod=0755 first_run.py /app/
USER 472:472
LABEL org.opencontainers.image.title="katvero-enrollment" org.opencontainers.image.version="2.0.0-rc.1"

FROM victoriametrics/victoria-metrics@sha256:96d3d5b7f49e031b9fab57f4972ac792486fa0efa562bcc3b3113dffb6e1ea14 AS metrics
USER 0
RUN apk upgrade --no-cache
USER 472:472
LABEL org.opencontainers.image.title="katvero-metrics" org.opencontainers.image.version="2.0.0-rc.1"

FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS loki-builder
ADD --checksum=sha256:f4aba5fa2867d60e77f08b0d9e7d65bfae79502bb85c8b56aa22206b2d3cc3d8 https://codeload.github.com/grafana/loki/tar.gz/refs/tags/v3.7.11 /loki.tgz
ADD --checksum=sha256:d6118fb0b4e314f520d73c7e3eed71f5442cdeeb49e6ef141b8826f95d5080d7 https://proxy.golang.org/golang.org/x/net/@v/v0.64.0.zip /net.zip
ADD --checksum=sha256:9e6c799df7d9d95a47ca1773ba0d141ca6068059c9169bc79c18fe0e5b5e27a1 https://proxy.golang.org/golang.org/x/crypto/@v/v0.60.0.zip /crypto.zip
WORKDIR /src
RUN tar xzf /loki.tgz --strip-components=1 && unzip -q /net.zip -d /deps && unzip -q /crypto.zip -d /deps && \
    mv vendor/golang.org/x/net /oldnet && mv vendor/golang.org/x/crypto /oldcrypto && \
    mv /deps/golang.org/x/net@v0.64.0 vendor/golang.org/x/net && mv /deps/golang.org/x/crypto@v0.60.0 vendor/golang.org/x/crypto && \
    sed -i 's|golang.org/x/net v0.62.0|golang.org/x/net v0.64.0|;s|golang.org/x/crypto v0.59.0|golang.org/x/crypto v0.60.0|' go.mod vendor/modules.txt
ARG TARGETARCH
RUN --network=none --mount=type=cache,target=/root/.cache/go-build GOARCH=$TARGETARCH CGO_ENABLED=0 go build -p 5 -tags netgo -mod=vendor -trimpath -ldflags="-s -w -X github.com/grafana/loki/v3/pkg/util/build.Version=3.7.11-katvero.1" -o /loki-bin ./cmd/loki

FROM scratch AS logs
COPY --from=loki-builder /loki-bin /usr/bin/loki
COPY --from=loki-builder /src/LICENSE /LICENSE
ENTRYPOINT ["/usr/bin/loki"]
COPY --chmod=0755 loki.yaml /etc/loki/katvero.yaml
USER 472:472
LABEL org.opencontainers.image.title="katvero-logs" org.opencontainers.image.version="2.0.0-rc.1"

FROM runtime AS setup
COPY --chmod=0755 control.py connectors.py /app/
COPY --chmod=0755 discovery/__init__.py discovery/catalog.py discovery/secrets_store.py /app/discovery/
USER 472:472
LABEL org.opencontainers.image.title="katvero-setup" org.opencontainers.image.version="2.0.0-rc.1"

FROM runtime AS collector
COPY --chmod=0755 collector.py connectors.py /app/
USER 472:472
LABEL org.opencontainers.image.title="katvero-collector" org.opencontainers.image.version="2.0.0-rc.1"

FROM runtime AS mailer
COPY --chmod=0755 connectors.py /app/
USER 472:472
LABEL org.opencontainers.image.title="katvero-mailer" org.opencontainers.image.version="2.0.0-rc.1"

FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS prom-source
ADD --checksum=sha256:dd423923f7b1ea63f24dd02742cd3d459a9b255b6bdb1b6d5085d141aef96476 https://codeload.github.com/grafana/grafana-prometheus-datasource/tar.gz/refs/tags/v13.3.2 /src.tgz
WORKDIR /src
RUN tar -xzf /src.tgz --strip-components=1
COPY prom-lock/ ./
FROM prom-source AS prom-go
ARG TARGETARCH
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build GOARCH=$TARGETARCH CGO_ENABLED=0 go build -p 4 -mod=readonly -trimpath -ldflags="-s -w" -o /out/gpx_grafana-prometheus-datasource_linux_${TARGETARCH} ./pkg
FROM --platform=$BUILDPLATFORM node:24.22.2-alpine@sha256:a34ab6d7f6f4813f4d0c5469d74685604b962fbdbf5793a7bc7b4998ecb867c8 AS prom-ui
WORKDIR /src
COPY --from=prom-source /src/ ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
RUN --network=none npm run build
FROM runtime AS loki-plugins
ARG TARGETARCH
ADD --checksum=sha256:b538bc68a54b23b8ab60c6e252962c3ffac255a45fa2d56c59abfedc58322f83 https://grafana.com/api/plugins/loki/versions/13.2.8/download?os=linux&arch=amd64 /amd64.zip
ADD --checksum=sha256:144a1116797a97939850e179726b4b657778eb4aa52e2bc496d40b6707fb0d06 https://grafana.com/api/plugins/loki/versions/13.2.8/download?os=linux&arch=arm64 /arm64.zip
RUN unzip -q /${TARGETARCH}.zip -d /out && chmod 755 /out/loki/gpx_*

FROM grafana/grafana:13.4.1@sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7 AS canvas-source
FROM grafana/grafana:13.4.1-slim@sha256:71d6021847b5a4699e9cc1559a90325e978189fff475cd5008d8e7be248dfe91 AS grafana
USER 0
RUN apk upgrade --no-cache
COPY --from=canvas-source /usr/share/grafana/data/plugins-bundled/canvas/ /usr/share/grafana/data/plugins-bundled/canvas/
COPY --from=loki-plugins /out/ /usr/share/grafana/data/plugins-bundled/
COPY --from=prom-ui /src/dist/ /usr/share/grafana/data/plugins-bundled/prometheus/
COPY --from=prom-go /out/ /usr/share/grafana/data/plugins-bundled/prometheus/
COPY --from=prom-source /src/LICENSE /usr/share/grafana/data/plugins-bundled/prometheus/LICENSE
COPY --chmod=0755 grafana-start.sh /katvero-start.sh
USER 472:472
LABEL org.opencontainers.image.title="katvero-grafana" org.opencontainers.image.version="2.0.0-rc.1"

FROM runtime AS receiver
COPY --chmod=0755 discovery/receiver.py /app/receiver.py
USER 472:472
LABEL org.opencontainers.image.title="katvero-receiver" org.opencontainers.image.version="2.0.0-rc.1"

FROM scratch AS api
LABEL org.opencontainers.image.version="2.0.0-rc.1"
ARG TARGETARCH
COPY --chmod=0555 bundle/api-${TARGETARCH} /katvero-api
COPY --chmod=0555 msp.json /run/katvero-msp.json
USER 472:472
ENTRYPOINT ["/katvero-api"]

FROM ansible AS rehearsal
USER root
RUN mkdir -p /lab && chown 472:472 /lab && chmod 0700 /lab
COPY discovery/rehearsal.py discovery/repair.yml /app/
USER 472:472
LABEL org.opencontainers.image.title="katvero-rehearsal" org.opencontainers.image.version="2.0.0-rc.1"

FROM nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS managed-web
RUN apk upgrade --no-cache && mkdir /managed && chown 472:472 /managed
COPY managed.conf /etc/nginx/nginx.conf
USER 472:472
