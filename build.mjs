import { baseline } from "./dev/versions.mjs";
import {
  readFileSync,
  writeFileSync,
  cpSync,
  copyFileSync,
  existsSync,
} from "node:fs";
if (process.argv.includes("--observation-lab")) {
  const dir = "private-preview/tmp/grafana-observation";
  const bundle = dir + "/module.js";
  finishBundle(bundle);
  const code = readFileSync(bundle, "utf8");
  if (/__(SB_SIMULATION_CATALOG|SB_TASK_CATALOG|KV_RELEASE|KV_BASELINE)__/.test(code))
    throw new Error("Unresolved observation bundle marker");
  const { createHash } = await import("node:crypto");
  const plugin = JSON.parse(readFileSync("src/plugin.json", "utf8"));
  plugin.info.version += ".obs.h" + createHash("sha256").update(code).digest("hex").slice(0, 12);
  cpSync("src/img", dir + "/img", { recursive: true });
  writeFileSync(dir + "/plugin.json", JSON.stringify(plugin, null, 2));
  process.exit(0);
}
for (const name of ["img", "plugin.json"])
  cpSync("src/" + name, "dist/" + name, { recursive: true });
for (const name of ["README.md", "CHANGELOG.md", "LICENSE"])
  if (existsSync(name)) copyFileSync(name, "dist/" + name);
cpSync("native/enrich.py", "dist/native/enrich.py");
for (const name of [
  "priority/learn.py",
  "priority/dashboard.json",
  "relay/Dockerfile",
  "relay/.dockerignore",
  "relay/start.sh",
  "relay/prepare.py",
  "relay/install.py",
])
  cpSync(name, "dist/" + name);
cpSync(
  "../../scripts/grafana_alert_reader.py",
  "dist/priority/grafana_alert_reader.py",
);
cpSync(
  "../../scripts/grafana_alert_reader.py",
  "dist/inventory/grafana_alert_reader.py",
);
for (const name of [
  "assets.py",
  "vault.py",
  "details.py",
  "evidence.py",
  "recovery.py",
  "dashboard.json",
])
  cpSync("inventory/" + name, "dist/inventory/" + name);

finishBundle("dist/module.js");
for (const name of [
  "catalog.json",
  "simulate.py",
  "tasks.json",
  "batch.py",
  "preview.yml",
  "example.json",
  "requirements.txt",
])
  cpSync("simulation/" + name, "dist/simulation/" + name);

function finishBundle(bundle) {
  const catalog = readFileSync("simulation/catalog.json", "utf8");
  const release = JSON.parse(readFileSync("src/plugin.json","utf8")).info.version;
  if (release !== JSON.parse(readFileSync("package.json","utf8")).version)
    throw new Error("Katvero version mismatch");
  const compiled = readFileSync(bundle, "utf8");
  const marker = /['"]__SB_SIMULATION_CATALOG__['"]/;
  if (!marker.test(compiled))
    throw new Error("Simulation catalog marker missing");
  writeFileSync(
    bundle,
    compiled
      .replace(/['"]__KV_RELEASE__['"]/, () => JSON.stringify(release))
      .replace(/['"]__KV_BASELINE__['"]/, () => JSON.stringify(baseline))
      .replace(marker, () => JSON.stringify(catalog))
      .replace(/['"]__SB_TASK_CATALOG__['"]/, () =>
        JSON.stringify(readFileSync("simulation/tasks.json", "utf8")),
      ),
  );
}
