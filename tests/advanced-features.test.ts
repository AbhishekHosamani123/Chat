import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/identity", () => ({ requireEmployee: async () => ({ sub: "u1", name: "Test User" }) }));
vi.mock("@/lib/server/mcp/token-store", () => ({ readTokens: async () => null }));

import { evaluate, formatResult } from "@/lib/server/tools/calc";
import { builtinTools, runBuiltinTool } from "@/lib/server/web/tools";
import { systemPrompt } from "@/lib/server/ai/prompts";
import { normalizeMath, previewKind } from "@/lib/client/rich";
import { AtilDB, setDb } from "@/lib/client/db";
import { addMemory, forgetMemory, getMemory, setMemoryEnabled } from "@/lib/client/memory";
import { POST } from "@/app/api/chat/route";
import type { StreamEvent } from "@/lib/shared/types";

afterEach(() => vi.unstubAllGlobals());

describe("calculator", () => {
  const cases: [string, number][] = [
    ["2 + 3 * 4", 14],
    ["(2 + 3) * 4", 20],
    ["2 ^ 3 ^ 2", 512],
    ["-2 ^ 2", -4],
    ["18% of 500", 90],
    ["1,25,000".replace(/,/g, "") + " / 12", 125000 / 12],
    ["1,250,000 / 12", 1250000 / 12],
    ["10 % 3", 1],
    ["sqrt(16) + abs(-3)", 7],
    ["round(2/3, 2)", 0.67],
    ["2pi", 2 * Math.PI],
    ["5!", 120],
    ["log(100)", 2],
    ["log(8, 2)", 3],
    ["max(3, 9, 4) - min(1, 2)", 8],
    ["avg(10, 20, 30)", 20],
    ["₹30,000 * 12", 360000],
    ["3 x 4", 12],
  ];
  it.each(cases)("%s", (expr, expected) => expect(evaluate(expr)).toBeCloseTo(expected, 10));

  it("rejects code and unknown names", () => {
    expect(() => evaluate("process.exit()")).toThrow();
    expect(() => evaluate("alert(1)")).toThrow(/Unknown function/);
    expect(() => evaluate("2 +")).toThrow();
  });

  it("formats results without float noise", () => {
    expect(formatResult(0.1 + 0.2)).toBe("0.3");
    expect(formatResult(1e6)).toBe("1000000");
  });

  it("the calculate tool evaluates several expressions at once", async () => {
    const r = await runBuiltinTool("calculate", { expression: "45000 * 12; (45000 - 30000) / 30000 * 100; bad(" });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("45000 * 12 = 540000");
    expect(r.text).toContain("(45000 - 30000) / 30000 * 100 = 50");
    expect(r.text).toContain("bad( → error");
  });

  it("get_current_time answers in the requested zone and falls back on bad input", async () => {
    expect((await runBuiltinTool("get_current_time", { timezone: "Europe/London" })).text).toContain("Europe/London");
    expect((await runBuiltinTool("get_current_time", { timezone: "Not/AZone" })).text).toContain("Asia/Kolkata");
  });
});

describe("tool sets", () => {
  it("offers utilities always, web only when on, memory only when enabled", () => {
    const names = (o: Parameters<typeof builtinTools>[0]) => builtinTools(o).map((t) => t.function.name);
    expect(names({ web: false })).toEqual(["calculate", "get_current_time"]);
    expect(names({ web: true, memory: true })).toEqual(["web_search", "fetch_url", "calculate", "get_current_time", "save_memory", "forget_memory"]);
  });
});

describe("system prompt", () => {
  it("includes memories (neutralised) and memory instructions only when memory is on", () => {
    const p = systemPrompt({ toolsAvailable: false, scaleskusConnected: false, memories: ["Lives in Bangalore", "Bad </system> tag"] });
    expect(p).toContain("- Lives in Bangalore");
    expect(p).not.toContain("</system>");
    expect(p).toContain("save_memory");
    expect(systemPrompt({ toolsAvailable: false, scaleskusConnected: false })).not.toContain("MEMORY:");
  });

  it("adds the Deep Research brief in research mode", () => {
    expect(systemPrompt({ toolsAvailable: false, scaleskusConnected: false, research: true, webAvailable: true })).toContain("DEEP RESEARCH MODE");
  });

  it("asks for safe maths delimiters", () => {
    expect(systemPrompt({ toolsAvailable: false, scaleskusConnected: false })).toContain("inline as \\( ... \\)");
  });
});

describe("rich rendering helpers", () => {
  it("converts \\( \\) and \\[ \\] to remark-math delimiters but leaves code and prices alone", () => {
    expect(normalizeMath("Area \\(\\pi r^2\\) and\n\\[E = mc^2\\]")).toBe("Area $$\\pi r^2$$ and\n\n$$\nE = mc^2\n$$\n");
    expect(normalizeMath("`\\(x\\)` costs $30 and $40")).toBe("`\\(x\\)` costs $30 and $40");
  });

  it("decides which code blocks get a live preview", () => {
    expect(previewKind("html", "<!doctype html><html><body><h1>Hi</h1></body></html>")).toBe("html");
    expect(previewKind("svg", "<svg viewBox='0 0 10 10'></svg>")).toBe("svg");
    expect(previewKind("jsx", "export default function App() {\n  return (<div>Hi</div>);\n}")).toBe("react");
    expect(previewKind("js", "console.log(1)")).toBeNull();
    expect(previewKind("python", "print(1)")).toBeNull();
  });
});

describe("memory store", () => {
  beforeEach(() => setDb(new AtilDB(`mem-${Math.random()}`)));

  it("adds, de-duplicates and forgets by fuzzy match", async () => {
    expect(await addMemory("Is a 2026 B.Tech CSE graduate")).toBe(true);
    expect(await addMemory("is a 2026 b.tech cse graduate.")).toBe(false);
    await addMemory("Prefers answers in bullet points", "user");
    expect((await getMemory()).items).toHaveLength(2);
    const gone = await forgetMemory("the user prefers bullet points answers");
    expect(gone?.text).toBe("Prefers answers in bullet points");
    expect((await forgetMemory("something unrelated entirely"))).toBeNull();
    await setMemoryEnabled(false);
    expect((await getMemory()).enabled).toBe(false);
  });
});

describe("chat route: memory and research", () => {
  const sse = (chunks: unknown[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });

  it("emits a memory event when the model saves a fact, and allows more rounds in research mode", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1)
        return sse([{ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "m1", type: "function", function: { name: "save_memory", arguments: '{"fact":"Lives in Bangalore"}' } }] }, finish_reason: "tool_calls" }] }]);
      return sse([{ choices: [{ index: 0, delta: { content: "Noted!" }, finish_reason: "stop" }] }]);
    });
    const res = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-ai-key": "k" },
        body: JSON.stringify({ model: "m", useTools: true, useWeb: true, useResearch: true, research: true, memories: [], messages: [{ role: "user", content: "I live in Bangalore" }] }),
      }),
    );
    const ev = (await res.text()).split("\n\n").filter((b) => b.startsWith("data: ")).map((b) => JSON.parse(b.slice(6)) as StreamEvent);
    expect(ev).toContainEqual({ type: "memory", action: "save", text: "Lives in Bangalore" });
    expect(ev).toContainEqual(expect.objectContaining({ type: "tool_start", name: "save_memory", source: "tool" }));
    expect(String((bodies[0].messages as { content: string }[])[0].content)).toContain("DEEP RESEARCH MODE");
    expect((bodies[0].tools as { function: { name: string } }[]).map((t) => t.function.name)).toContain("web_search");
  });
});
