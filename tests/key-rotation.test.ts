import { beforeEach, describe, expect, it } from "vitest";
import { AtilDB, setDb, db } from "@/lib/client/db";
import { addAiKey, aiKeyOrder, listAiKeys, loadActiveAiKey, loadSecret, markAiKey, removeSecret, setActiveAiKey } from "@/lib/client/vault";

let n = 0;
beforeEach(() => {
  setDb(new AtilDB(`test-rotation-${n++}`));
});

const A = "coa_test_key_aaaaaaaaaaaa";
const B = "coa_test_key_bbbbbbbbbbbb";
const C = "coa_test_key_cccccccccccc";

async function addThree() {
  const a = await addAiKey(A);
  await new Promise((r) => setTimeout(r, 2));
  const b = await addAiKey(B);
  await new Promise((r) => setTimeout(r, 2));
  const c = await addAiKey(C);
  return { a, b, c };
}

describe("multiple AI keys with failover", () => {
  it("stores any number of keys, encrypted, in the order added", async () => {
    const { a, b, c } = await addThree();
    const keys = await listAiKeys();
    expect(keys.map((k) => k.id)).toEqual([a, b, c]);
    expect(keys[0].active).toBe(true);
    expect(await loadSecret(b)).toBe(B);
    const rec = await db().vault.get(b);
    expect(new TextDecoder().decode(rec!.ciphertext!)).not.toContain(B);
  });

  it("refuses to add the same key twice", async () => {
    await addAiKey(A);
    await expect(addAiKey(` ${A} `)).rejects.toThrow(/already saved/);
  });

  it("moves a key that hit its limit to the back and makes the working key the one in use", async () => {
    const { a, b, c } = await addThree();
    await markAiKey(a, { ok: false, code: "rate_limited", message: "429" });
    expect(await aiKeyOrder()).toEqual([b, c, a]);
    await markAiKey(b, { ok: true });
    expect((await listAiKeys()).find((k) => k.active)?.id).toBe(b);
    expect(await loadActiveAiKey()).toBe(B);
    expect(await aiKeyOrder()).toEqual([b, c, a]);
  });

  it("retries a rate-limited key after the cooldown, but keeps rejected or empty keys last", async () => {
    const { a, b, c } = await addThree();
    await markAiKey(a, { ok: false, code: "rate_limited", message: "429" });
    await markAiKey(b, { ok: false, code: "billing", message: "402" });
    const later = Date.now() + 3 * 60_000;
    expect(await aiKeyOrder(later)).toEqual([a, c, b]);
  });

  it("falls back to the first key when the key in use is removed", async () => {
    const { a, b } = await addThree();
    await setActiveAiKey(b);
    await removeSecret(b);
    const keys = await listAiKeys();
    expect(keys.find((k) => k.active)?.id).toBe(a);
    expect(keys).toHaveLength(2);
  });
});
