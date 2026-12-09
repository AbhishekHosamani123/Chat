"use client";
import { db } from "./db";

/**
 * Encrypted local storage for the employee's API keys (Web Crypto, AES-GCM 256).
 *
 * - A random, NON-EXTRACTABLE AES key is generated in the browser and stored as a CryptoKey
 *   object in IndexedDB. Its raw bytes can never be read by JavaScript.
 * - API keys are stored only as AES-GCM ciphertext with a fresh 96-bit IV per save.
 * - Plaintext keys never touch localStorage and are decrypted only for the request that needs them.
 *
 * Limits (see README → Security): this protects keys at rest (disk images, backups, casual
 * inspection, other browser profiles). It does NOT protect against malicious JavaScript running
 * on this origin (XSS, compromised dependency) or a compromised browser/OS, which could ask the
 * browser to decrypt. CSP, dependency control and XSS hygiene are the defence there.
 */

/**
 * "ai" / "ai:<uuid>" = the employee's chat provider keys (Coarena by default; as many as they like,
 * used in rotation when one hits a limit); "vision" = optional separate vision key;
 * "prov:<id>" = the key of a custom provider the user added (see providers.ts).
 */
export type SecretId = "ai" | "vision" | `ai:${string}` | `prov:${string}`;
const MASTER = "master-key";

async function masterKey(): Promise<CryptoKey> {
  const rec = await db().vault.get(MASTER);
  if (rec?.key) return rec.key;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await db().vault.put({ id: MASTER, key, updatedAt: Date.now() });
  return key;
}

export function maskHint(secret: string): string {
  const s = secret.trim();
  return s.length <= 8 ? "••••" : `${s.slice(0, 3)}…${s.slice(-4)}`;
}

export async function saveSecret(id: SecretId, plaintext: string): Promise<void> {
  const value = plaintext.trim();
  if (!value) throw new Error("Key is empty.");
  if (value.length > 512 || /\s/.test(value)) throw new Error("That does not look like a valid API key.");
  const key = await masterKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(value);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  data.fill(0);
  const prev = await db().vault.get(id);
  await db().vault.put({ id, iv, ciphertext, hint: maskHint(value), updatedAt: Date.now(), addedAt: prev?.addedAt ?? Date.now(), status: null });
}

/** Decrypts a key for immediate use. Callers should not keep the result around. */
export async function loadSecret(id: SecretId): Promise<string | null> {
  const rec = await db().vault.get(id);
  if (!rec?.ciphertext || !rec.iv) return null;
  const key = await masterKey();
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv as Uint8Array<ArrayBuffer> }, key, rec.ciphertext);
    const bytes = new Uint8Array(plain);
    const s = new TextDecoder().decode(bytes);
    bytes.fill(0);
    return s;
  } catch {
    return null; // master key was reset — the employee must re-enter the key
  }
}

export async function secretInfo(id: SecretId): Promise<{ hint: string; updatedAt: number } | null> {
  const rec = await db().vault.get(id);
  return rec?.ciphertext ? { hint: rec.hint ?? "••••", updatedAt: rec.updatedAt } : null;
}

export async function removeSecret(id: SecretId): Promise<void> {
  await db().vault.delete(id);
}

// ── Multiple AI keys with automatic failover ────────────────────────────────

export type AiKeyInfo = { id: SecretId; hint: string; addedAt: number; status: { code: string; message: string; at: number } | null; active: boolean };

const ACTIVE = "activeAiKey";
/** Provider errors after which the next key is tried. */
export const FAILOVER_CODES = new Set(["rate_limited", "billing", "invalid_key", "forbidden"]);
/** How long a key that hit a rate limit is tried last. Rejected / out-of-credit keys stay last until they work again. */
const COOLDOWN_MS = 2 * 60_000;

const isAiId = (id: string) => id === "ai" || id.startsWith("ai:");

/** All saved AI keys, in the order they were added, with the one in use marked. */
export async function listAiKeys(): Promise<AiKeyInfo[]> {
  const recs = (await db().vault.toArray()).filter((r) => isAiId(r.id) && r.ciphertext);
  const active = (await db().settings.get(ACTIVE))?.value as string | undefined;
  const sorted = recs.sort((a, b) => (a.addedAt ?? a.updatedAt) - (b.addedAt ?? b.updatedAt));
  const activeId = sorted.some((r) => r.id === active) ? active : sorted[0]?.id;
  return sorted.map((r) => ({ id: r.id as SecretId, hint: r.hint ?? "••••", addedAt: r.addedAt ?? r.updatedAt, status: r.status ?? null, active: r.id === activeId }));
}

/** Adds another AI key. Refuses an exact duplicate of a saved key. */
export async function addAiKey(plaintext: string): Promise<SecretId> {
  const value = plaintext.trim();
  const keys = await listAiKeys();
  for (const k of keys) {
    if ((await loadSecret(k.id)) === value) throw new Error(`That key is already saved (${k.hint}).`);
  }
  const id: SecretId = keys.some((k) => k.id === "ai") ? `ai:${crypto.randomUUID()}` : "ai";
  await saveSecret(id, value);
  return id;
}

/** Key ids in the order to try them: the key in use first, then the rest; keys with recent problems last. */
export async function aiKeyOrder(now = Date.now()): Promise<SecretId[]> {
  const keys = await listAiKeys();
  const i = Math.max(0, keys.findIndex((k) => k.active));
  const rotated = [...keys.slice(i), ...keys.slice(0, i)];
  const troubled = (k: AiKeyInfo) => !!k.status && (k.status.code !== "rate_limited" || now - k.status.at < COOLDOWN_MS);
  return [...rotated.filter((k) => !troubled(k)), ...rotated.filter(troubled)].map((k) => k.id);
}

/** The key to use for one-off requests (model list, titles, OCR). */
export async function loadActiveAiKey(): Promise<string | null> {
  for (const id of await aiKeyOrder()) {
    const k = await loadSecret(id);
    if (k) return k;
  }
  return null;
}

/** Records the outcome of using a key: success makes it the key in use; a failover error is remembered. */
export async function markAiKey(id: SecretId, result: { ok: true } | { ok: false; code: string; message: string }) {
  if (result.ok) {
    await db().vault.update(id, { status: null });
    await db().settings.put({ id: ACTIVE, value: id });
  } else {
    await db().vault.update(id, { status: { code: result.code, message: result.message.slice(0, 200), at: Date.now() } });
  }
}

/** Clears a key's remembered problem (e.g. after a successful test) without making it the key in use. */
export async function clearAiKeyStatus(id: SecretId) {
  await db().vault.update(id, { status: null });
}

export async function setActiveAiKey(id: SecretId) {
  await db().settings.put({ id: ACTIVE, value: id });
}

export async function wipeVault(): Promise<void> {
  await db().vault.clear();
}
