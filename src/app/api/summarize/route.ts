import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, readKeyHeader, rateKey, requireHttps } from "@/lib/server/http";
import { complete, ProviderError } from "@/lib/server/ai/provider";
import { neutralize } from "@/lib/server/ai/prompts";
import { requireEmployee } from "@/lib/server/identity";
import { readBaseUrl } from "@/lib/server/ai/endpoint";
import { rateLimit } from "@/lib/server/rate-limit";

const Body = z.object({
  kind: z.enum(["title", "summary"]),
  model: z.string().min(1).max(200),
  /** The cheapest effort the model supports (titles and summaries need no reasoning). */
  reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max"]).optional(),
  previousSummary: z.string().max(20_000).optional(),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(60_000) })).min(1).max(80),
});

/**
 * Titles and rolling summaries for context-window management.
 * Stateless: the result goes back to the browser, which stores it locally.
 */
export const POST = handle(async (req: Request) => {
  const employee = await requireEmployee();
  requireHttps(req);
  if (!rateLimit(rateKey("sum", employee, req), 30, 60_000)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const key = readKeyHeader(req, "x-ai-key");
  if (!key) return NextResponse.json({ error: "No API key." }, { status: 400 });
  const baseUrl = readBaseUrl(req);
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const transcript = b.data.messages
    .map((m) => `${m.role.toUpperCase()}: ${neutralize(m.content.slice(0, b.data.kind === "title" ? 1500 : 12_000))}`)
    .join("\n\n");
  const prompt =
    b.data.kind === "title"
      ? `Write a short title (max 6 words, no quotes, no trailing punctuation) for this conversation:\n\n${transcript}`
      : `Update the running summary of a conversation between an employee and an AI assistant. Keep every fact, figure, decision, name, file name and open question that later turns may need. Use compact bullet points, max 400 words.\n\nCurrent summary:\n${b.data.previousSummary || "(none)"}\n\nNew messages to fold in:\n${transcript}`;
  try {
    const r = await complete({
      apiKey: key,
      baseUrl,
      model: b.data.model,
      messages: [{ role: "user", content: prompt }],
      maxTokens: b.data.kind === "title" ? 40 : 1200,
      reasoningEffort: b.data.reasoningEffort,
    });
    let text = r.content.trim();
    if (b.data.kind === "title") text = text.replace(/^["'#\s]+|["'.\s]+$/g, "").slice(0, 80);
    return NextResponse.json({ text });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof ProviderError ? e.status : 502 });
  }
});
