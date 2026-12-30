FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS helper
ARG TARGETARCH
COPY identity.go /src/identity.go
RUN CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -trimpath -buildvcs=false -o /identity-client /src/identity.go
FROM python:3.12-alpine@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc AS base
RUN apk upgrade --no-cache
LABEL org.opencontainers.image.version="2.0.0-rc.1"
RUN mkdir /buffer /registry /health && chown 472:472 /buffer /registry /health
USER 472:472
WORKDIR /app
COPY common.py buffered.py .
FROM base AS edge
COPY --from=helper /identity-client /app/identity-client
COPY agent.py .
ENTRYPOINT ["python","-Bu","agent.py"]
FROM base AS intake
COPY intake.py .
ENTRYPOINT ["python","-Bu","intake.py"]
