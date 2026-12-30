FROM python:3.12-alpine@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc AS base
USER 472:472
WORKDIR /app
COPY common.py .
FROM base AS edge
COPY agent.py .
ENTRYPOINT ["python","-Bu","agent.py"]
FROM base AS intake
COPY intake.py .
ENTRYPOINT ["python","-Bu","intake.py"]
