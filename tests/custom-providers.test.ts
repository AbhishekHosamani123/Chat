import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/identity", () => ({ requireEmployee: async () => ({ sub: "u-prov", name: "Test User", role: "Analyst" }) }));
vi.mock("@/lib/server/mcp/token-store", () => ({ readTokens: async () => null }));

import { normalizeBaseUrl, readBaseUrl, validateBaseUrl } from "@/lib/server/ai/endpoint";
import { listModels } from "@/lib/server/ai/provider";
import { resolveVisionKey } from "@/lib/server/ai/vision";
import { POST as chat } from "@/app/api/chat/route";
import { GET as models } from "@/app/api/models/route";

afterEach(() => vi.unstubAllGlobals());

const KEY = "sk-custom-test-key-000000";

describe("custom provider base URL validation", () => {
  it("normalises what people paste", () => {
    expect(normalizeBaseUrl(" https://api.openai.com/v1/ ")).toBe("https://api.openai.com/v1");
    expect(normalizeBaseUrl("https://api.groq.com/openai/v1/chat/completions")).toBe("https://api.groq.com/openai/v1");
    expect(normalizeBaseUrl("https://openrouter.ai/api/v1/models")).toBe("https://openrouter.ai/api/v1");
  });

  it("accepts public https endpoints", () => {
    expect(validateBaseUrl("https://api.openai.com/v1", {}, true)).toBe("https://api.openai.com/v1");
    expect(validateBaseUrl("https://generativelanguage.googleapis.com/v1beta/openai/", {}, true)).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
  });

  it("refuses http, private and internal hosts, and query strings", () => {
    expect(() => validateBaseUrl("http://api.openai.com/v1", {}, true)).toThrow(/https/);
    for (const u of ["https://127.0.0.1/v1", "https://10.0.0.5/v1", "https://169.254.169.254/latest", "https://localhost/v1", "https://192.168.1.10/v1"]) {
      expect(() => validateBaseUrl(u, {}, true), u).toThrow();
    }
    expect(() => validateBaseUrl("https://api.openai.com/v1?x=1", {}, true)).toThrow(/\?/);
    expect(() => validateBaseUrl("not a url", {}, true)).toThrow();
  });

  it("allows http://localhost only outside production (Ollama, LM Studio)", () => {
    expect(validateBaseUrl("http://localhost:11434/v1", {}, false)).toBe("http://localhost:11434/v1");
    expect(() => validateBaseUrl("http://localhost:11434/v1", {}, true)).toThrow();
  });

  it("honours the admin switch and host allowlist", () => {
    expect(() => validateBaseUrl("https://api.openai.com/v1", { CUSTOM_PROVIDERS: "off" }, true)).toThrow(/turned off/);
    const env = { CUSTOM_PROVIDER_HOSTS: "api.openai.com, openrouter.ai" };
    expect(validateBaseUrl("https://openrouter.ai/api/v1", env, true)).toBe("https://openrouter.ai/api/v1");
    expect(() => validateBaseUrl("https://api.x.ai/v1", env, true)).toThrow(/not on the list/);
  });

  it("readBaseUrl: no header = default provider; a bad header = 400", async () => {
    expect(readBaseUrl(new Request("https://chat.test/api/chat"))).toBeUndefined();
    expect(readBaseUrl(new Request("https://chat.test/api/chat", { headers: { "x-ai-base-url": "https://coarena.ai/api/v1/" } }))).toBeUndefined();
    expect(readBaseUrl(new Request("https://chat.test/api/chat", { headers: { "x-ai-base-url": "https://api.openai.com/v1" } }))).toBe("https://api.openai.com/v1");
    try {
      readBaseUrl(new Request("https://chat.test/api/chat", { headers: { "x-ai-base-url": "https://10.1.2.3/v1" } }));
      expect.unreachable();
    } catch (e) {
      const res = e as Response;
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("bad_base_url");
    }
  });
});

describe("custom provider requests", () => {
  it("lists models from the custom endpoint (OpenAI and Gemini shapes)", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      urls.push(String(input));
      return Response.json({
        data: [
          { id: "gpt-6", object: "model" },
          { id: "text-embedding-3-large", object: "model" },
          { id: "models/gemini-3-flash", object: "model", display_name: "Gemini 3 Flash" },
        ],
      });
    });
    const list = await listModels(KEY, undefined, "https://api.openai.com/v1");
    expect(urls[0]).toBe("https://api.openai.com/v1/models");
    expect(list.map((m) => m.id)).toEqual(["gpt-6", "gemini-3-flash"]);
    expect(list[1].name).toBe("Gemini 3 Flash");
    expect(list[0].tools).toBe(true);
  });

  it("/api/models fetches from the provider in x-ai-base-url with that provider's key", async () => {
    let seen: { url: string; auth: string | null } | null = null;
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(input), auth: new Headers(init?.headers).get("authorization") };
      return Response.json({ data: [{ id: "llama-4-70b" }] });
    });
    const res = await models(new Request("https://chat.test/api/models", { headers: { "x-ai-key": KEY, "x-ai-base-url": "https://api.groq.com/openai/v1/" } }));
    expect(res.status).toBe(200);
    expect(seen).toEqual({ url: "https://api.groq.com/openai/v1/models", auth: `Bearer ${KEY}` });
    expect((await res.json()).models.map((m: { id: string }) => m.id)).toEqual(["llama-4-70b"]);
  });

  it("/api/models refuses an internal base URL without calling it", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const res = await models(new Request("https://chat.test/api/models", { headers: { "x-ai-key": KEY, "x-ai-base-url": "https://169.254.169.254/v1" } }));
    expect(res.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it("chat streams from the custom provider, sending max_tokens and the custom model", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "hello from groq" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    });
    const res = await chat(
      new Request("https://chat.test/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-ai-key": KEY, "x-ai-base-url": "https://api.groq.com/openai/v1" },
        body: JSON.stringify({ model: "meta-llama/llama-4-maverick-17b-128e-instruct", messages: [{ role: "user", content: "hi" }], useTools: false, useWeb: false }),
      }),
    );
    const text = await res.text();
    expect(text).toContain("hello from groq");
    expect(calls[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(calls[0].body.model).toBe("meta-llama/llama-4-maverick-17b-128e-instruct");
    expect(calls[0].body.max_completion_tokens).toBeUndefined();
  });

  it("never sends a custom provider's key to a vision model on another host", () => {
    const r = new Request("https://chat.test/api/chat", { headers: { "x-ai-key": KEY } });
    expect(resolveVisionKey(r, "https://coarena.ai/api/v1", "https://api.openai.com/v1")).toBeNull();
    expect(resolveVisionKey(r, "https://api.openai.com/v1", "https://api.openai.com/v1")).toBe(KEY);
  });
});
