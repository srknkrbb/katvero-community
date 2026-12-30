import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
const { agents } = JSON.parse(readFileSync("tr.json", "utf8"));
if (
  new Set(agents.map((a) => a.id)).size !== agents.length ||
  agents.some(
    (a) =>
      !a.name ||
      !a.metricLabel ||
      !/^[a-z0-9_-]+$/.test(a.id) ||
      !["matches", "inventory", "metrics", "not_installed"].includes(a.source),
  )
)
  throw Error("Invalid office configuration");
const out = "../../private-preview/tmp/office";
mkdirSync(out, { recursive: true });
const js = (
  await build({
    entryPoints: ["scene.tsx"],
    bundle: true,
    define: { OFFICE_LIVE: String(process.argv.includes("--live")) },
    write: false,
    format: "iife",
    globalName: "KVOffice",
    loader: { ".glb": "dataurl" },
    minify: true,
    target: "es2020",
    legalComments: "inline",
  })
).outputFiles[0].text;
writeFileSync(out + "/office.js", js);
writeFileSync(
  out + "/index.html",
  '<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Katvero</title><body style="background:#060e20;margin:0"><main></main><script src="office.js"></script><script>KVOffice.mount(document.querySelector("main"),()=>Promise.reject())</script></body></html>',
);
