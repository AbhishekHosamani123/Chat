import { afterEach, describe, expect, it, vi } from "vitest";
import { retryDelay, streamCompletion, type OaiMessage, type StreamChunk } from "@/lib/server/ai/provider";
import { compactToolResults, COMPACT_TOOL_CHARS } from "@/lib/server/ai/compact";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ok = () =>
  new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "hi" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
const limited = (headers: Record<string, string> = {}) => new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429, headers });

async function collect(gen: AsyncGenerator<StreamChunk>) {
  const out: StreamChunk[] = [];
  for await (const c of gen) out.push(c);
  return out;
}

describe("rate-limit retries", () => {
  it("waits and retries a 429, reporting each wait, then streams the answer", async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal("fetch", async () => (++calls <= 2 ? limited({ "retry-after": "1" }) : ok()));
    const waits: number[] = [];
    const p = collect(streamCompletion({ apiKey: "k", model: "m", messages: [{ role: "user", content: "x" }], onRetry: (s) => waits.push(s) }));
    await vi.runAllTimersAsync();
    const out = await p;
    expect(calls).toBe(3);
    expect(waits).toEqual([1, 1]);
    expect(out.find((c) => c.kind === "text")).toEqual({ kind: "text", text: "hi" });
  });

  it("gives up after the retry budget with a clear rate-limit error", async () => {
    vi.stubGlobal("fetch", async () => limited());
    await expect(collect(streamCompletion({ apiKey: "k", model: "m", messages: [{ role: "user", content: "x" }], maxRetries: 0 }))).rejects.toMatchObject({
      code: "rate_limited",
      retryable: true,
    });
  });

  it("does not wait on long Retry-After (quota exhausted) or on non-retryable errors", () => {
    expect(retryDelay(limited({ "retry-after": "3600" }), 0)).toBeNull();
    expect(retryDelay(new Response("", { status: 401 }), 0)).toBeNull();
    expect(retryDelay(limited({ "retry-after": "2" }), 0)).toBe(2000);
    const d = retryDelay(new Response("", { status: 503 }), 1)!;
    expect(d).toBeGreaterThanOrEqual(8000);
    expect(d).toBeLessThan(9000);
  });
});

describe("tool result compaction", () => {
  it("shortens results the model already read, keeps the latest round in full", () => {
    const big = (n: string) => `<tool_result tool="fetch_url" status="ok">\n${n.repeat(20_000)}\n</tool_result>`;
    const messages: OaiMessage[] = [
      { role: "system", content: "s" },
      { role: "user", content: "u" },
      { role: "assistant", content: null, tool_calls: [{ id: "a", type: "function", function: { name: "fetch_url", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "a", content: big("a") },
      { role: "assistant", content: null, tool_calls: [{ id: "b", type: "function", function: { name: "fetch_url", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "b", content: big("b") },
    ];
    compactToolResults(messages);
    const old = messages[3] as { content: string };
    const latest = messages[5] as { content: string };
    expect(old.content.length).toBeLessThan(COMPACT_TOOL_CHARS + 300);
    expect(old.content).toContain("shortened");
    expect(old.content.endsWith("</tool_result>")).toBe(true);
    expect(latest.content.length).toBeGreaterThan(20_000);
  });
});
