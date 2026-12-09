import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/identity", () => ({ requireEmployee: async () => ({ sub: "u1", name: "Test User", role: "Analyst" }) }));
vi.mock("@/lib/server/mcp/token-store", () => ({ readTokens: async () => null }));

import { POST } from "@/app/api/chat/route";
import type { StreamEvent } from "@/lib/shared/types";

afterEach(() => vi.unstubAllGlobals());

const sse = (chunks: unknown[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
const toolCall = (calls: { id: string; name: string; args: unknown }[]) =>
  sse([
    {
      choices: [
        {
          index: 0,
          delta: { tool_calls: calls.map((c, i) => ({ index: i, id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) },
          finish_reason: "tool_calls",
        },
      ],
    },
  ]);

async function events(res: Response): Promise<StreamEvent[]> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6)) as StreamEvent);
}

describe("chat route with built-in web tools", () => {
  it("searches and reads the web without ScaleSKUs connected, then answers from the results", async () => {
    const modelBodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/chat/completions")) {
        modelBodies.push(JSON.parse(String(init?.body)));
        const n = modelBodies.length;
        if (n === 1)
          return toolCall([
            { id: "s1", name: "web_search", args: { query: "fresher data analyst jobs Bangalore", recency: "w", country: "in" } },
            { id: "s2", name: "web_search", args: { query: "site:linkedin.com/jobs junior analyst Bengaluru" } },
          ]);
        if (n === 2) return toolCall([{ id: "f1", name: "fetch_url", args: { url: "https://in.linkedin.com/jobs/view/123" } }]);
        return sse([{ choices: [{ index: 0, delta: { content: "| Job | Company |\n|---|---|\n| Junior Data Analyst | Acme |" }, finish_reason: "stop" }] }]);
      }
      if (url.includes("bing.com/search"))
        return new Response(`<li class="b_algo"><h2><a href="https://in.linkedin.com/jobs/view/123">Junior Data Analyst - Acme</a></h2><p>Bengaluru · ₹35,000/month</p></li>`, {
          headers: { "content-type": "text/html" },
        });
      if (url.startsWith("https://in.linkedin.com/jobs/view/123"))
        return new Response(
          `<html><head><title>Junior Data Analyst - Acme</title><script type="application/ld+json">{"@type":"JobPosting","title":"Junior Data Analyst","hiringOrganization":{"name":"Acme"},"baseSalary":{"currency":"INR","value":{"minValue":35000,"unitText":"MONTH"}}}</script></head><body><main><p>${"SQL, Excel, Python. ".repeat(60)}</p></main></body></html>`,
          { headers: { "content-type": "text/html" } },
        );
      return new Response("not found", { status: 404 });
    });

    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ai-key": "k_test" },
      body: JSON.stringify({
        model: "deepseek-v4-1-flash-1017",
        useTools: true,
        useWeb: true,
        messages: [
          {
            role: "user",
            content: "According to my resume find the best suitable job for me in Bangalore as a fresher with salary above 30000 per month. Find actual jobs from the internet.",
            attachments: [{ id: "a1", kind: "document", name: "resume.pdf", mime: "application/pdf", text: "B.Tech CSE 2026. Skills: SQL, Python, Excel, Power BI." }],
          },
        ],
      }),
    });
    const ev = await events(await POST(req));

    // Tools were offered even though ScaleSKUs is not connected (the original bug).
    const offered = (modelBodies[0].tools as { function: { name: string } }[]).map((t) => t.function.name);
    expect(offered).toEqual(expect.arrayContaining(["web_search", "fetch_url"]));
    expect(String((modelBodies[0].messages as { content: string }[])[0].content)).toContain("LIVE INTERNET ACCESS");
    expect(String((modelBodies[0].messages as { content: string }[])[1].content)).toContain("B.Tech CSE 2026");

    // Both searches ran (in parallel) and the page was read; the UI got labelled web chips.
    const starts = ev.filter((e) => e.type === "tool_start") as Extract<StreamEvent, { type: "tool_start" }>[];
    expect(starts.map((s) => s.label)).toEqual([
      "Searching the web: “fresher data analyst jobs Bangalore”",
      "Searching the web: “site:linkedin.com/jobs junior analyst Bengaluru”",
      "Reading in.linkedin.com",
    ]);
    expect(starts.every((s) => s.source === "web")).toBe(true);
    expect(ev.filter((e) => e.type === "tool_end").every((e) => (e as { ok: boolean }).ok)).toBe(true);

    // The model saw real tool results, wrapped as untrusted data, in call order.
    const second = modelBodies[1].messages as { role: string; content: string; tool_call_id?: string }[];
    const toolMsgs = second.filter((m) => m.role === "tool");
    expect(toolMsgs.map((m) => m.tool_call_id)).toEqual(["s1", "s2"]);
    expect(toolMsgs[0].content).toContain('<tool_result tool="web_search" status="ok">');
    expect(toolMsgs[0].content).toContain("https://in.linkedin.com/jobs/view/123");
    const third = modelBodies[2].messages as { role: string; content: string }[];
    expect(third.at(-1)!.content).toContain("Salary: INR 35000 per month");

    expect(ev.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join("")).toContain("Junior Data Analyst | Acme");
    expect(ev.at(-1)).toEqual({ type: "done", finishReason: "stop" });
  });

  it("web search is a setting: off = no web tools and a hint to turn it on; on = used by itself on job questions", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return sse([{ choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] }]);
    });
    const ask = (content: string) =>
      POST(
        new Request("http://localhost/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json", "x-ai-key": "k_test" },
          body: JSON.stringify({ model: "m", useTools: true, useWeb, messages: [{ role: "user", content }] }),
        }),
      ).then(events);
    let useWeb: boolean | undefined = true;
    await ask("Find the new jobs in Bangalore and give me the direct link to apply");
    await ask("hi");
    useWeb = undefined; // default: off
    await ask("Find the new jobs in Bangalore and give me the direct link to apply");
    const names = (b: Record<string, unknown>) => ((b.tools ?? []) as { function: { name: string } }[]).map((t) => t.function.name);
    const system = (b: Record<string, unknown>) => (b.messages as { role: string; content: string }[])[0].content;
    expect(names(bodies[0])).toContain("web_search");
    expect(names(bodies[1])).toContain("web_search");
    expect(system(bodies[0])).toContain("THIS REQUEST NEEDS LIVE INFORMATION");
    expect(system(bodies[1])).not.toContain("THIS REQUEST NEEDS LIVE INFORMATION");
    expect(names(bodies[2])).not.toContain("web_search");
    expect(system(bodies[2])).toContain("Settings → General");
  });

  it("does not offer web tools when the administrator turned web search off", async () => {
    process.env.WEB_SEARCH = "off";
    try {
      let body: Record<string, unknown> = {};
      vi.stubGlobal("fetch", async (_u: string, init?: RequestInit) => {
        body = JSON.parse(String(init?.body));
        return sse([{ choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] }]);
      });
      await events(
        await POST(
          new Request("http://localhost/api/chat", {
            method: "POST",
            headers: { "content-type": "application/json", "x-ai-key": "k_test" },
            body: JSON.stringify({ model: "m", useTools: true, useWeb: true, messages: [{ role: "user", content: "latest news" }] }),
          }),
        ),
      );
      const names = ((body.tools ?? []) as { function: { name: string } }[]).map((t) => t.function.name);
      expect(names).toEqual(["calculate", "get_current_time"]);
    } finally {
      delete process.env.WEB_SEARCH;
    }
  });
});
