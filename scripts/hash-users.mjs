// Builds the AUTH_USERS value (PBKDF2 hashes only) from a local, git-ignored team file.
//
//   npm run users:hash                     -> reads team.local.json, prints AUTH_USERS=...
//   npm run users:hash -- --write          -> also updates AUTH_USERS in .env.local
//
// team.local.json: [{ "username": "jane", "name": "Jane", "role": "Account Manager", "password": "..." }]
// Never commit team.local.json. In production, paste the printed value (after "AUTH_USERS=")
// into the Cloudflare secret AUTH_USERS (Workers & Pages -> worker -> Settings -> Variables and Secrets).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const ITER = 100_000; // Cloudflare Workers allow at most 100k PBKDF2 iterations.
const file = process.argv.find((a) => a.endsWith(".json")) ?? "team.local.json";
const team = JSON.parse(readFileSync(file, "utf8"));
const b64 = (u) => Buffer.from(u).toString("base64");

async function hash(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, key, 256);
  return `pbkdf2:sha256:${ITER}:${b64(salt)}:${b64(new Uint8Array(bits))}`;
}

const seen = new Set();
const out = [];
for (const u of team) {
  const username = String(u.username ?? "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,64}$/.test(username)) throw new Error(`Invalid username: ${u.username}`);
  if (seen.has(username)) throw new Error(`Duplicate username: ${username}`);
  if (!u.password || String(u.password).length < 8) throw new Error(`Password for ${username} must be at least 8 characters.`);
  seen.add(username);
  out.push({ username, name: u.name ?? username, role: u.role ?? "", hash: await hash(String(u.password)) });
}
const line = `AUTH_USERS=${JSON.stringify(out)}`;

if (process.argv.includes("--write")) {
  const env = existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "";
  const next = /^AUTH_USERS=.*$/m.test(env) ? env.replace(/^AUTH_USERS=.*$/m, () => line) : `${env.trimEnd()}\n${line}\n`;
  writeFileSync(".env.local", next);
  console.log(`Wrote ${out.length} users to .env.local`);
} else {
  console.log(line);
}
console.error(`\n${out.length} users: ${out.map((u) => u.username).join(", ")}`);
