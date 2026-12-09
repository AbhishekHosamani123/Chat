import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AtilDB, setDb, db } from "@/lib/client/db";
import { getPrefs, setPrefs } from "@/lib/client/settings";
import { addProvider, providerKeyId } from "@/lib/client/providers";
import { addAiKey, loadSecret } from "@/lib/client/vault";
import { send } from "@/lib/client/engine";

let n = 0;
beforeEach(() => setDb(new AtilDB(`test-custom-provider-${n++}`)));
afterEach(() => vi.unstubAllGlobals());

const KEY = "sk_custom_provider_test_000000";
const BASE = "https://api.inceptionlabs.ai/v1";

const sseAnswer = (text: string) =>
  new Response(`data: ${JSON.stringify({ type: "delta", text })}\n\ndata: ${JSON.stringify({ type: "done", finishReason: "stop" })}\n\n`, { headers: { "content-type": "text/event-stream" } });

describe("web search and Deep Research settings", () => {
  it("are off by default, and saved older 'on' values are reset to off once", async () => {
    expect(await getPrefs()).toMatchObject({ useWeb: false, useResearch: false });
    await db().settings.put({ id: "ai", value: { useWeb: true, prefsVersion: 2 } });
    expect(await getPrefs()).toMatchObject({ useWeb: false, useResearch: false, prefsVersion: 3 });
    await setPrefs({ useWeb: true, useResearch: true });
    expect(await getPrefs()).toMatchObject({ useWeb: true, useResearch: true });
  });
});

describe("custom provider selection (client)", () => {
  it("keeps a Mercury model chosen from a custom provider (it was reset to the default before)", async () => {
    await setPrefs({ providerId: "prov1", model: "mercury-3" });
    expect(await getPrefs()).toMatchObject({ providerId: "prov1", model: "mercury-3" });
  });

  it("still migrates a stale Mercury model saved for the default provider", async () => {
    await db().settings.put({ id: "ai", value: { model: "mercury-coder" } });
    const p = await getPrefs();
    expect(p.providerId).toBe("");
    expect(p.model).not.toMatch(/mercury/);
  });

  it("adding a provider stores its key encrypted and loads its models", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ models: [{ id: "mercury-3", name: "Mercury 3", contextLength: 128000, tools: true, vision: false, price: { input: 0.2, output: 0.75 } }] }));
    const p = await addProvider({ baseUrl: `${BASE}/`, key: KEY });
    expect(p.name).toBe("Inceptionlabs");
    expect(p.baseUrl).toBe(BASE);
    expect(p.models.map((m) => m.id)).toEqual(["mercury-3"]);
    expect(await loadSecret(providerKeyId(p.id))).toBe(KEY);
  });

  it("chat uses the selected provider's key and base URL, and labels the answer", async () => {
    await addAiKey("coa_default_key_00000000");
    vi.stubGlobal("fetch", async () => Response.json({ models: [{ id: "mercury-3", name: "Mercury 3", tools: true }] }));
    const p = await addProvider({ name: "Inception", baseUrl: BASE, key: KEY });
    await setPrefs({ providerId: p.id, model: "mercury-3", efforts: [], reasoningEffort: "" });

    const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (String(input) === "/api/chat") return sseAnswer("Hi from Mercury");
      return Response.json({ text: "Title" });
    });
    const cid = await send(null, "hello", []);
    // Wait for the streamed answer to be saved (the suite runs files in parallel, so timing varies).
    for (let i = 0; i < 200; i++) {
      const done = (await db().messages.where("conversationId").equals(cid).toArray()).some((m) => m.role === "assistant" && m.status === "complete");
      if (done) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const chatReq = seen.find((s) => s.url === "/api/chat")!;
    expect(chatReq.headers.get("x-ai-key")).toBe(KEY);
    expect(chatReq.headers.get("x-ai-base-url")).toBe(BASE);
    expect(chatReq.body.model).toBe("mercury-3");
    const answer = (await db().messages.where("conversationId").equals(cid).toArray()).find((m) => m.role === "assistant")!;
    expect(answer).toMatchObject({ content: "Hi from Mercury", model: "mercury-3", provider: "Inception", status: "complete" });
    // The title request goes to the same provider.
    const title = seen.find((s) => s.url === "/api/summarize");
    if (title) expect(title.headers.get("x-ai-base-url")).toBe(BASE);
  });
});
