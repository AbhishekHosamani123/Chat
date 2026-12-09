import { beforeEach, describe, expect, it } from "vitest";
import { AtilDB, setDb, db } from "@/lib/client/db";
import { loadSecret, maskHint, removeSecret, saveSecret, secretInfo, wipeVault } from "@/lib/client/vault";
import { readKeyHeader } from "@/lib/server/http";

let n = 0;
beforeEach(() => {
  setDb(new AtilDB(`test-keys-${n++}`));
});

describe("BYOK key vault (Web Crypto)", () => {
  const KEY = "sk_test_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456";

  it("round-trips a key through AES-GCM encryption", async () => {
    await saveSecret("ai", KEY);
    expect(await loadSecret("ai")).toBe(KEY);
  });

  it("never stores the plaintext key", async () => {
    await saveSecret("ai", KEY);
    const rec = await db().vault.get("ai");
    expect(rec?.ciphertext).toBeInstanceOf(ArrayBuffer);
    const bytes = new TextDecoder().decode(new Uint8Array(rec!.ciphertext!));
    expect(bytes).not.toContain(KEY);
    expect(JSON.stringify({ ...rec, ciphertext: undefined })).not.toContain(KEY);
    expect(rec?.hint).toBe(maskHint(KEY));
    expect(rec?.hint).not.toContain(KEY.slice(4, -4));
  });

  it("uses a non-extractable master key", async () => {
    await saveSecret("ai", KEY);
    const master = await db().vault.get("master-key");
    expect(master?.key?.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", master!.key!)).rejects.toThrow();
  });

  it("uses a fresh IV for every save", async () => {
    await saveSecret("ai", KEY);
    const a = (await db().vault.get("ai"))!.iv!;
    await saveSecret("ai", KEY);
    const b = (await db().vault.get("ai"))!.iv!;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });

  it("removes and replaces keys", async () => {
    await saveSecret("ai", KEY);
    await saveSecret("ai", "sk_test_replacement_key_000000");
    expect(await loadSecret("ai")).toBe("sk_test_replacement_key_000000");
    await removeSecret("ai");
    expect(await loadSecret("ai")).toBeNull();
    expect(await secretInfo("ai")).toBeNull();
  });

  it("returns null (not garbage) if the master key was reset", async () => {
    await saveSecret("vision", KEY);
    await db().vault.delete("master-key");
    expect(await loadSecret("vision")).toBeNull();
  });

  it("rejects empty or malformed keys", async () => {
    await expect(saveSecret("ai", "   ")).rejects.toThrow();
    await expect(saveSecret("ai", "has spaces inside")).rejects.toThrow();
  });

  it("wipeVault removes everything", async () => {
    await saveSecret("ai", KEY);
    await wipeVault();
    expect(await db().vault.count()).toBe(0);
  });
});

describe("server key header handling", () => {
  it("accepts a well-formed key header and rejects bad ones", () => {
    const mk = (v?: string) => new Request("https://x/api", { headers: v === undefined ? {} : { "x-ai-key": v } });
    expect(readKeyHeader(mk("sk_abc123"), "x-ai-key")).toBe("sk_abc123");
    expect(readKeyHeader(mk(), "x-ai-key")).toBeNull();
    expect(readKeyHeader(mk("a b"), "x-ai-key")).toBeNull();
    expect(readKeyHeader(mk("x".repeat(600)), "x-ai-key")).toBeNull();
  });
});
