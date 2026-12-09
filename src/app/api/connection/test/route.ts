import { NextResponse } from "next/server";
import { z } from "zod";
import { AI } from "@/lib/server/config";
import { handle, readKeyHeader, rateKey, requireHttps } from "@/lib/server/http";
import { complete, listModels, ProviderError } from "@/lib/server/ai/provider";
import { analyzeImages, resolveVisionKey, visionBaseAllowed } from "@/lib/server/ai/vision";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireEmployee } from "@/lib/server/identity";
import { readBaseUrl } from "@/lib/server/ai/endpoint";

const Body = z.object({
  target: z.enum(["chat", "vision"]).default("chat"),
  /** Lowest effort the model supports, so the test does not spend tokens on reasoning. */
  reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max"]).optional(),
  model: z.string().max(200).optional(),
  baseUrl: z.string().max(300).optional(),
});

// 1×1 transparent PNG used to verify the vision model actually accepts images.
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** Tests the employee's own credentials with a real (tiny) request. Nothing is stored. */
export const POST = handle(async (req: Request) => {
  const employee = await requireEmployee();
  requireHttps(req);
  if (!rateLimit(rateKey("conntest", employee, req), 10, 60_000)) return NextResponse.json({ ok: false, error: "Too many tests. Wait a minute." }, { status: 429 });
  const b = Body.parse(await req.json().catch(() => ({})));
  const t0 = Date.now();
  try {
    if (b.target === "vision") {
      if (!b.baseUrl || !b.model) return NextResponse.json({ ok: false, error: "Enter the vision base URL and model." }, { status: 400 });
      if (!visionBaseAllowed(b.baseUrl)) return NextResponse.json({ ok: false, error: "That host is not on VISION_ALLOWED_HOSTS." }, { status: 400 });
      // Own vision key, or the main AI key when the vision model is on the same provider.
      const vkey = resolveVisionKey(req, b.baseUrl, readBaseUrl(req) ?? AI.baseUrl);
      if (!vkey) return NextResponse.json({ ok: false, error: "Add a vision API key (needed when the vision model is on a different provider)." }, { status: 400 });
      await analyzeImages({ apiKey: vkey, baseUrl: b.baseUrl, model: b.model, question: "Reply OK.", images: [{ name: "test.png", dataUrl: PIXEL }], signal: AbortSignal.timeout(45_000) });
      return NextResponse.json({ ok: true, latencyMs: Date.now() - t0, model: b.model });
    }
    const key = readKeyHeader(req, "x-ai-key");
    if (!key) return NextResponse.json({ ok: false, error: "No API key was provided." }, { status: 400 });
    const aiBase = readBaseUrl(req);
    const model = b.model || (aiBase ? "" : AI.defaultModel);
    // Some providers have no model list; then a successful completion is the test.
    const models = await listModels(key, undefined, aiBase).catch((e) => {
      if (e instanceof ProviderError && (e.status === 401 || e.status === 402 || e.status === 403)) throw e;
      return null;
    });
    if (!model) return NextResponse.json({ ok: true, keyValid: true, latencyMs: Date.now() - t0, model: "", modelCount: models?.length ?? 0 });
    // A custom provider may serve models it does not list, so a hand-typed id gets a real request.
    const found = models?.find((m) => m.id === model) ?? (models && !aiBase ? undefined : { contextLength: null, tools: true });
    if (!found) {
      return NextResponse.json({ ok: false, keyValid: true, error: `Your key works, but model "${model}" is not available to it.`, models: (models ?? []).map((m) => m.id) }, { status: 404 });
    }
    await complete({ apiKey: key, baseUrl: aiBase, model, messages: [{ role: "user", content: "Reply with the single word OK." }], maxTokens: 64, reasoningEffort: b.reasoningEffort, signal: AbortSignal.timeout(30_000) });
    return NextResponse.json({ ok: true, keyValid: true, latencyMs: Date.now() - t0, model, contextLength: found.contextLength, tools: found.tools });
  } catch (e) {
    const status = e instanceof ProviderError ? e.status : 502;
    return NextResponse.json(
      { ok: false, keyValid: e instanceof ProviderError ? e.status !== 401 : undefined, code: e instanceof ProviderError ? e.code : undefined, error: (e as Error).message },
      { status },
    );
  }
});
