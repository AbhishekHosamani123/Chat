// Runs after `opennextjs-cloudflare build`, before deploy / upload / preview.
//
// 1. Strip local .env values from the bundle.
//    OpenNext copies every value from the local .env, .env.local, .env.production, … files into
//    .open-next/cloudflare/next-env.mjs, which gets bundled into the Worker. That would ship
//    development secrets (SESSION_SECRET, AUTH_USERS hashes, …) inside production code and
//    silently use them whenever a Cloudflare secret is missing. We empty that file, so the Worker
//    reads its configuration ONLY from its own variables and secrets.
//
// 2. Inline server manifests that Next.js 16.5 loads with a raw require().
//    NextNodeServer.getMiddlewareConfig() does require(join(distDir, "server",
//    FUNCTIONS_CONFIG_MANIFEST)). Cloudflare Workers cannot resolve dynamic requires, so every
//    request failed with: Dynamic require of "/.next/server/functions-config-manifest.json" is
//    not supported. OpenNext's own manifest patch does not cover this call (same family as
//    opennextjs-cloudflare issues #1232 / #1380). We replace each such require with the JSON.
//    Remove this step once OpenNext handles it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const OUT = ".open-next";
if (!existsSync(OUT)) {
  console.error(`${OUT} not found — run "opennextjs-cloudflare build" first.`);
  process.exit(1);
}

// 1 ─ env values
const envFile = path.join(OUT, "cloudflare", "next-env.mjs");
if (existsSync(envFile)) {
  const before = readFileSync(envFile, "utf8");
  const keys = new Set([...before.matchAll(/"([A-Z_][A-Z0-9_]*)":/g)].map((m) => m[1]));
  writeFileSync(envFile, ["production", "development", "test"].map((m) => `export const ${m} = {};\n`).join(""));
  console.log(keys.size ? `cf-postbuild: removed ${keys.size} local .env value(s) from the bundle (${[...keys].join(", ")})` : "cf-postbuild: no local .env values embedded");
}

// 2 ─ manifests
const serverDir = path.join(OUT, "server-functions", "default");
const handler = path.join(serverDir, "handler.mjs");
const manifestDir = path.join(serverDir, ".next", "server");
let code = readFileSync(handler, "utf8");
const constants = Object.fromEntries([...code.matchAll(/\b([A-Z_]+_MANIFEST)="([a-z0-9-]+\.json)"/g)].map((m) => [m[1], m[2]]));
let inlined = 0;
code = code.replace(/require\(\(0,(_path\w*)\.join\)\(this\.distDir,"server",(\w+)\.([A-Z_]+)\)\)/g, (whole, _p, _c, name) => {
  const file = constants[name];
  const full = file && path.join(manifestDir, file);
  if (!full || !existsSync(full)) return whole;
  inlined++;
  return `(${JSON.stringify(JSON.parse(readFileSync(full, "utf8")))})`;
});
writeFileSync(handler, code);
console.log(`cf-postbuild: inlined ${inlined} dynamically-required manifest(s)`);
if (inlined === 0) {
  console.warn("cf-postbuild: no raw manifest require found — OpenNext may have fixed it; this step can be removed.");
}
