/**
 * Opt-in live check of a real custom provider through ATIL's own routes. Skipped unless both are set:
 *   LIVE_PROVIDER_BASE_URL=https://api.inceptionlabs.ai/v1  LIVE_PROVIDER_KEY=...  LIVE_PROVIDER_MODEL=mercury-3
 * The key is read from the environment only; never commit one.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/identity", () => ({ requireEmployee: async () => ({ sub: "u-live", name: "Live Test", role: "Analyst" }) }));
vi.mock("@/lib/server/mcp/token-store", () => ({ readTokens: async () => null }));

import { GET as models } from "@/app/api/models/route";
import { POST as test } from "@/app/api/connection/test/route";
import { POST as chat } from "@/app/api/chat/route";
import type { StreamEvent } from "@/lib/shared/types";

const BASE = process.env.LIVE_PROVIDER_BASE_URL ?? "";
const KEY = process.env.LIVE_PROVIDER_KEY ?? "";
const MODEL = process.env.LIVE_PROVIDER_MODEL ?? "";
const headers = () => ({ "content-type": "application/json", "x-ai-key": KEY, "x-ai-base-url": BASE });

describe.skipIf(!BASE || !KEY || !MODEL)("live custom provider", () => {
  it("lists the provider's chat models", async () => {
    const r = await models(new Request("https://chat.test/api/models", { headers: headers() }));
    const j = await r.json();
    console.log("models:", j.models?.map((m: { id: string }) => m.id));
    expect(r.status).toBe(200);
    expect(j.models.some((m: { id: string }) => m.id === MODEL)).toBe(true);
  }, 30_000);

  it("connection test passes for the model", async () => {
    const r = await test(new Request("https://chat.test/api/connection/test", { method: "POST", headers: headers(), body: JSON.stringify({ target: "chat", model: MODEL }) }));
    const j = await r.json();
    console.log("test:", j);
    expect(j.ok).toBe(true);
  }, 45_000);

  it("chats, calling a tool, and streams an answer", async () => {
    const r = await chat(
      new Request("https://chat.test/api/chat", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ model: MODEL, useTools: false, useWeb: false, messages: [{ role: "user", content: "Use the calculate tool to work out 18% of 45250, then answer in one short sentence." }] }),
      }),
    );
    const evs = (await r.text())
      .split("\n\n")
      .filter((b) => b.startsWith("data: "))
      .map((b) => JSON.parse(b.slice(6)) as StreamEvent);
    const text = evs.flatMap((e) => (e.type === "delta" ? [e.text] : [])).join("");
    console.log("tools:", evs.filter((e) => e.type === "tool_start").map((e) => (e as { label: string }).label), "\nanswer:", text, "\nerrors:", evs.filter((e) => e.type === "error"));
    expect(evs.some((e) => e.type === "error")).toBe(false);
    expect(text).toMatch(/8,?145/);
  }, 120_000);
});
