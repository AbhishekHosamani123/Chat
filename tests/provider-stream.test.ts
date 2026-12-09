import { afterEach, describe, expect, it, vi } from "vitest";
import { streamCompletion, type StreamChunk } from "@/lib/server/ai/provider";

function sse(chunks: unknown[]) {
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(new Blob([text]).stream(), { status: 200, headers: { "content-type": "text/event-stream" } });
}

afterEach(() => vi.unstubAllGlobals());

async function collect(gen: AsyncGenerator<StreamChunk>) {
  const out: StreamChunk[] = [];
  for await (const c of gen) out.push(c);
  return out;
}

describe("OpenAI-compatible streaming client (Coarena)", () => {
  it("streams text deltas and usage, and sends the key only as a bearer header", async () => {
    const fetchMock = vi.fn(async () =>
      sse([
        { choices: [{ index: 0, delta: { content: "Hel" } }] },
        { choices: [{ index: 0, delta: { content: "lo" }, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } },
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await collect(streamCompletion({ apiKey: "k_test", model: "deepseek-v4-1-flash-1017", messages: [{ role: "user", content: "hi" }] }));
    expect(out.filter((c) => c.kind === "text").map((c) => (c as { text: string }).text).join("")).toBe("Hello");
    expect(out.at(-1)).toEqual({ kind: "finish", reason: "stop" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://coarena.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k_test");
    expect(String(init.body)).not.toContain("k_test");
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "deepseek-v4-1-flash-1017", stream: true });
  });

  it("assembles fragmented parallel tool calls", async () => {
    vi.stubGlobal("fetch", async () =>
      sse([
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "list_", arguments: "" } }] } }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: "profiles", arguments: "{}" } }, { index: 1, id: "call_b", function: { name: "get_campaign_performance", arguments: '{"profile_id":' } }] } }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 1, function: { arguments: '"prf_1"}' } }] }, finish_reason: "tool_calls" }] },
      ]),
    );
    const out = await collect(streamCompletion({ apiKey: "k", model: "deepseek-v4-1-flash-1017", messages: [{ role: "user", content: "x" }], tools: [] }));
    const tc = out.find((c) => c.kind === "tool_calls") as Extract<StreamChunk, { kind: "tool_calls" }>;
    expect(tc.calls).toEqual([
      { id: "call_a", type: "function", function: { name: "list_profiles", arguments: "{}" } },
      { id: "call_b", type: "function", function: { name: "get_campaign_performance", arguments: '{"profile_id":"prf_1"}' } },
    ]);
    expect(out.at(-1)).toEqual({ kind: "finish", reason: "tool_calls" });
  });

  it("maps a 401 to a friendly invalid-key error without leaking the key", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "bad key sk-ABCDEFGHIJKL" } }), { status: 401 }));
    await expect(collect(streamCompletion({ apiKey: "sk-ABCDEFGHIJKL", model: "m", messages: [] }))).rejects.toMatchObject({ code: "invalid_key", status: 401 });
  });

  it("passes temperature and reasoning_effort through, clamping only Mercury models to 0.5–1.0", async () => {
    const fetchMock = vi.fn(async () => sse([{ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }]));
    vi.stubGlobal("fetch", fetchMock);
    await collect(streamCompletion({ apiKey: "k", model: "gpt-6-luna", messages: [], temperature: 0.1, reasoningEffort: "none" }));
    await collect(streamCompletion({ apiKey: "k", model: "mercury-3", messages: [], temperature: 0.1 }));
    const body = (i: number) => JSON.parse(String((fetchMock.mock.calls[i] as unknown as [string, RequestInit])[1].body));
    expect(body(0)).toMatchObject({ temperature: 0.1, reasoning_effort: "none" });
    expect(body(1).temperature).toBe(0.5);
  });

  it("redacts Coarena keys from provider error messages", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "bad key coa_0123456789abcdef" } }), { status: 500 }));
    const err = await collect(streamCompletion({ apiKey: "coa_0123456789abcdef", model: "m", messages: [], maxRetries: 0 })).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain("coa_0123456789abcdef");
  });
});
