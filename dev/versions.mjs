import { readFileSync } from "node:fs";
const compose = readFileSync("dev/e2e/compose.yaml", "utf8");
const images = new Map(
  [...compose.matchAll(/image: ([^: ]+):([\w.-]+)@sha256:([a-f0-9]{64})/g)].map(
    ([, name, tag, digest]) => [
      name,
      tag === "server" ? digest.slice(0, 12) : tag,
    ],
  ),
);
export const baseline = JSON.stringify({
  grafana: images.get("grafana/grafana"),
  logs: images.get("grafana/loki"),
  metrics: images.get("victoriametrics/victoria-metrics"),
  local: images.get("ghcr.io/ggml-org/llama.cpp"),
  plugin: JSON.parse(readFileSync("src/plugin.json", "utf8")).info.version,
});
