import "server-only";

/**
 * Team accounts for AUTH_MODE=password.
 *
 * Users come from the AUTH_USERS environment variable (a Cloudflare secret in
 * production, .env.local in development) — never from a file in the repo.
 * Only PBKDF2-SHA256 hashes are stored; generate them with `npm run users:hash`.
 *
 * Web Crypto is used (not node:crypto) so this runs identically on Node and on
 * Cloudflare Workers. Workers cap PBKDF2 at 100,000 iterations.
 */

export type TeamUser = { username: string; name: string; role: string; hash: string };

export const PBKDF2_ITERATIONS = 100_000;
const enc = new TextEncoder();

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Format: pbkdf2:sha256:<iterations>:<salt b64>:<hash b64>  (":" because .env loaders expand "$") */
export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2:sha256:${iterations}:${b64(salt)}:${b64(await derive(password, salt, iterations))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, algo, iter, salt, hash] = stored.split(":");
  const iterations = Number(iter);
  if (scheme !== "pbkdf2" || algo !== "sha256" || !Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) return false;
  let expected: Uint8Array;
  let actual: Uint8Array;
  try {
    expected = unb64(hash);
    actual = await derive(password, unb64(salt), iterations);
  } catch {
    return false;
  }
  if (expected.length !== actual.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

// A real hash of a random string, verified against when the username is unknown so
// both paths take the same time (no username enumeration by timing).
const DUMMY = "pbkdf2:sha256:100000:AAAAAAAAAAAAAAAAAAAAAA==:7hS1n2r3QJ9x0rS4m4m6r0Yw0q7cXbS1n2r3QJ9x0rQ=";

let cache: { raw: string; users: TeamUser[] } | null = null;

export function teamUsers(): TeamUser[] {
  const raw = process.env.AUTH_USERS ?? "";
  if (cache?.raw === raw) return cache.users;
  let users: TeamUser[] = [];
  try {
    const parsed = JSON.parse(raw || "[]") as Array<Partial<TeamUser>>;
    users = parsed
      .filter((u) => typeof u.username === "string" && typeof u.hash === "string" && u.username && u.hash)
      .map((u) => ({ username: u.username!.trim().toLowerCase(), name: (u.name ?? u.username!).trim(), role: (u.role ?? "").trim(), hash: u.hash! }));
  } catch {
    console.error(JSON.stringify({ kind: "auth.config", message: "AUTH_USERS is not valid JSON" }));
  }
  cache = { raw, users };
  return users;
}

/** Returns the user when the username/password pair is valid, else null. */
export async function checkLogin(username: string, password: string): Promise<TeamUser | null> {
  const u = teamUsers().find((x) => x.username === username.trim().toLowerCase());
  const ok = await verifyPassword(password, u?.hash ?? DUMMY);
  return u && ok ? u : null;
}
