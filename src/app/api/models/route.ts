import { NextResponse } from "next/server";
import { AI } from "@/lib/server/config";
import { handle, readKeyHeader, requireHttps } from "@/lib/server/http";
import { listModels, ProviderError } from "@/lib/server/ai/provider";
import { requireEmployee } from "@/lib/server/identity";
import { customProvidersEnabled, readBaseUrl } from "@/lib/server/ai/endpoint";

/** Models from the provider's GET /v1/models (live, with the employee's key). */
export const GET = handle(async (req: Request) => {
  await requireEmployee();
  requireHttps(req);
  const base = { defaultModel: AI.defaultModel, provider: { name: AI.providerName, baseUrl: AI.baseUrl, keysUrl: AI.keysUrl }, customProviders: customProvidersEnabled() };
  const baseUrl = readBaseUrl(req); // a custom provider's models when x-ai-base-url is sent
  const key = readKeyHeader(req, "x-ai-key");
  if (!key) {
    return NextResponse.json({ ...base, source: "none", models: [], error: "Add your API key to load the model list." });
  }
  try {
    const models = (await listModels(key, undefined, baseUrl)).filter((m) => m.chat);
    return NextResponse.json({ ...base, source: "live", models });
  } catch (e) {
    const status = e instanceof ProviderError ? e.status : 502;
    const msg = e instanceof ProviderError ? e.message : baseUrl ? `Could not reach ${baseUrl}: ${String((e as Error)?.message ?? e).slice(0, 160)}` : (e as Error).message;
    return NextResponse.json({ ...base, source: "error", models: [], error: msg }, { status });
  }
});
