import "server-only";
import { AI } from "../config";
import { readSse } from "./sse";
import { EFFORT_ORDER as EFFORTS } from "@/lib/shared/types";

/**
 * Chat client for any OpenAI-compatible Chat Completions API (default: Coarena).
 *   auth   Authorization: Bearer <employee's own key>
 *   chat   POST {AI_BASE_URL}/chat/completions  (stream: true → SSE chunks, terminated by [DONE])
 *   models GET  {AI_BASE_URL}/models  — Coarena adds capabilities (vision, tools, efforts,
 *          max_images) and pricing (USD per token) to each model.
 *   params max_completion_tokens, temperature, tools, tool_choice, reasoning_effort,
 *          stream_options.include_usage
 * The key is passed per call and never stored or logged.
 */

export type OaiToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type OaiMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: OaiToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type OaiTool = { type: "function"; function: { name: string; description?: string; parameters: Record<string, unknown> } };

export class ProviderError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public retryable: boolean,
  ) {
    super(message);
  }
}

export async function providerError(res: Response): Promise<ProviderError> {
  let detail = "";
  try {
    const j = (await res.json()) as { error?: { message?: string; code?: string; type?: string } };
    detail = j.error?.message ?? "";
    if (j.error?.code === "context_length_exceeded") {
      return new ProviderError("This conversation is too long for the model. Start a new chat or remove large attachments.", 400, "context_length_exceeded", false);
    }
  } catch {
    /* ignore */
  }
  // Never include headers or the key in errors.
  const safe = detail.replace(/\b(?:sk|coa)[-_][A-Za-z0-9_-]{8,}/g, "[redacted]").slice(0, 240);
  switch (res.status) {
    case 401:
      return new ProviderError("Your AI API key was rejected. Check it in Settings → AI Provider.", 401, "invalid_key", false);
    case 403:
      return new ProviderError(`Your AI API key is not allowed to do this${safe ? `: ${safe}` : ""}.`, 403, "forbidden", false);
    case 402:
      return new ProviderError("Your AI provider account has no active billing or credits.", 402, "billing", false);
    case 404:
      return new ProviderError(`Model not found${safe ? `: ${safe}` : ""}. Choose another model in Settings.`, 404, "model_not_found", false);
    case 429:
      return new ProviderError("Your AI provider's rate limit was reached on this API key, even after waiting and retrying for about a minute.", 429, "rate_limited", true);
    default:
      return new ProviderError(`AI provider error (${res.status})${safe ? `: ${safe}` : ""}`, res.status, "provider_error", res.status >= 500);
  }
}

type RawModel = {
  id: string;
  name?: string;
  display_name?: string;
  type?: string;
  lifecycle?: string;
  deprecated_at?: string | null;
  context_length?: number;
  max_input_tokens?: number;
  max_completion_tokens?: number;
  max_output_length?: number;
  supported_endpoints?: string[];
  supported_features?: string[];
  input_modalities?: string[];
  pricing?: { prompt?: string; completion?: string };
  capabilities?: { vision?: boolean; tools?: boolean; image_base64?: boolean; max_images?: number; efforts?: string[] };
};

export type ModelInfo = Awaited<ReturnType<typeof listModels>>[number];

/** Model ids that are not chat models (OpenAI-style lists include embeddings, speech, images …). */
const NON_CHAT = /(^|[-_/.])(embed|embedding|embeddings|whisper|tts|dall-e|davinci-002|babbage|moderation|transcribe|realtime|audio|image|imagen|veo|sora|rerank|guard)([-_/.]|$)/i;

export async function listModels(apiKey: string, signal?: AbortSignal, baseUrl: string = AI.baseUrl) {
  // Anthropic's model list wants its own auth headers (its chat endpoint takes the Bearer key).
  const anthropic = /^https:\/\/api\.anthropic\.com\//i.test(`${baseUrl}/`);
  const res = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}`, ...(anthropic ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01" } : {}) },
    signal: signal ?? AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) throw await providerError(res);
  const j = (await res.json().catch(() => ({}))) as { data?: RawModel[]; models?: RawModel[] };
  const list = Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : Array.isArray(j) ? (j as RawModel[]) : [];
  return list
    .filter((m) => m && typeof m.id === "string")
    .map((m) => ({ ...m, id: m.id.replace(/^models\//, "") })) // Google lists "models/gemini-…"
    .filter((m) => !m.supported_endpoints || m.supported_endpoints.some((e) => /chat/i.test(e)))
    .filter((m) => m.lifecycle !== "retired" && m.type !== "embedding" && !(m.type && /embed|image|audio|rerank/i.test(m.type)) && !(!m.supported_endpoints && NON_CHAT.test(m.id)))
    .map((m) => {
      const caps = m.capabilities ?? {};
      const perMillion = (v?: string) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Math.round(Number(v) * 1e6 * 1000) / 1000 : null);
      return {
        id: m.id,
        name: m.display_name ?? m.name ?? m.id,
        contextLength: m.context_length ?? m.max_input_tokens ?? null,
        maxOutput: m.max_completion_tokens ?? m.max_output_length ?? null,
        chat: !m.supported_endpoints || m.supported_endpoints.some((e) => e.includes("chat")),
        // Unknown when the provider does not say; most current chat models can call tools.
        tools: caps.tools ?? (m.supported_features ? m.supported_features.includes("tools") : true),
        vision: (caps.vision && caps.image_base64 !== false) || (m.input_modalities ?? []).includes("image"),
        maxImages: caps.max_images ?? null,
        efforts: (caps.efforts ?? []).filter((e) => EFFORTS.includes(e as never)),
        /** USD per 1M tokens (input / output), when the provider publishes it. */
        price: { input: perMillion(m.pricing?.prompt), output: perMillion(m.pricing?.completion) },
        deprecated: !!m.deprecated_at || m.lifecycle === "deprecated",
      };
    });
}

export type CompletionOpts = {
  apiKey: string;
  /** OpenAI-compatible base URL; default AI_BASE_URL. Validate with readBaseUrl() first. */
  baseUrl?: string;
  model: string;
  messages: OaiMessage[];
  tools?: OaiTool[];
  toolChoice?: "auto" | "none";
  reasoningEffort?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Retries on rate limit / overload before streaming starts (default RETRY_DELAYS_MS.length; 0 = none). */
  maxRetries?: number;
  /** Called before each retry wait. */
  onRetry?: (waitSeconds: number, attempt: number, status: number) => void;
};

function body(o: CompletionOpts, stream: boolean) {
  const b: Record<string, unknown> = { model: o.model, messages: o.messages, stream };
  if (stream) b.stream_options = { include_usage: true };
  if (o.tools?.length) {
    b.tools = o.tools;
    b.tool_choice = o.toolChoice ?? "auto";
  }
  if (o.reasoningEffort) b.reasoning_effort = o.reasoningEffort;
  if (typeof o.temperature === "number") {
    // Inception's Mercury models only accept 0.5–1.0; others take the usual 0–2.
    b.temperature = /mercury/i.test(o.model) ? Math.min(1, Math.max(0.5, o.temperature)) : Math.min(2, Math.max(0, o.temperature));
  }
  if (o.maxTokens) {
    // The newer name is required by OpenAI reasoning models and Coarena; most other providers only know max_tokens.
    const base = o.baseUrl ?? AI.baseUrl;
    if (base === AI.baseUrl || /api\.openai\.com/i.test(base)) b.max_completion_tokens = o.maxTokens;
    else b.max_tokens = o.maxTokens;
  }
  return JSON.stringify(b);
}

export async function complete(o: CompletionOpts): Promise<{ content: string; usage?: { prompt_tokens?: number; completion_tokens?: number } }> {
  const res = await fetch(`${o.baseUrl ?? AI.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${o.apiKey}`, "Content-Type": "application/json" },
    body: body(o, false),
    signal: o.signal ?? AbortSignal.timeout(60_000),
    cache: "no-store",
  });
  if (!res.ok) throw await providerError(res);
  const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  return { content: j.choices?.[0]?.message?.content ?? "", usage: j.usage };
}

export type StreamChunk =
  | { kind: "text"; text: string }
  | { kind: "tool_calls"; calls: OaiToolCall[] }
  | { kind: "usage"; prompt?: number; completion?: number }
  | { kind: "finish"; reason: string };

type Delta = {
  choices?: Array<{
    delta?: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; type?: string; function?: { name?: string; arguments?: string } }> };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
};

/** Streams one completion. Tool-call fragments are assembled and emitted once at the end. */
export const STREAM_IDLE_MS = 90_000;

/** Backoff for 429 / overload responses: up to ~1 minute in total before giving up. */
export const RETRY_DELAYS_MS = [3_000, 8_000, 15_000, 30_000];
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529]);
const MAX_RETRY_AFTER_MS = 30_000;

/** How long to wait before retrying this response, or null when it should not be retried. */
export function retryDelay(res: Response, attempt: number): number | null {
  if (res.ok || !RETRY_STATUS.has(res.status)) return null;
  const ra = res.headers.get("retry-after");
  if (ra) {
    const secs = Number(ra);
    const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(ra) - Date.now();
    // A long Retry-After means a daily/monthly quota, not a burst: fail fast so another key is used.
    if (Number.isFinite(ms)) return ms > MAX_RETRY_AFTER_MS ? null : Math.max(500, ms);
  }
  const base = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
  return base + Math.floor(Math.random() * 1000);
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });
}

export async function* streamCompletion(o: CompletionOpts): AsyncGenerator<StreamChunk> {
  // Abort if the provider goes silent (no headers / no chunk) for STREAM_IDLE_MS.
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(new ProviderError("The AI provider stopped responding. Please retry.", 504, "timeout", true)), STREAM_IDLE_MS);
  const bump = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new ProviderError("The AI provider stopped responding. Please retry.", 504, "timeout", true)), STREAM_IDLE_MS);
  };
  const signal = o.signal ? AbortSignal.any([o.signal, idle.signal]) : idle.signal;
  try {
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetch(`${o.baseUrl ?? AI.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${o.apiKey}`, "Content-Type": "application/json", Accept: "text/event-stream" },
          body: body(o, true),
          signal,
          cache: "no-store",
        });
      } catch (e) {
        if (idle.signal.aborted && !o.signal?.aborted) throw idle.signal.reason;
        throw e;
      }
      // Rate limits and overloads are usually momentary (a burst of tool rounds). Nothing has been
      // streamed yet, so wait and retry the same request instead of failing the whole answer.
      const delay = attempt < (o.maxRetries ?? RETRY_DELAYS_MS.length) ? retryDelay(res, attempt) : null;
      if (delay === null) break;
      void res.body?.cancel().catch(() => {});
      o.onRetry?.(Math.ceil(delay / 1000), attempt + 1, res.status);
      clearTimeout(timer); // waiting is not the provider going silent
      await sleep(delay, o.signal);
      bump();
    }
    if (!res.ok || !res.body) throw await providerError(res);
    yield* parseStream(res.body, signal, bump, () => (idle.signal.aborted && !o.signal?.aborted ? (idle.signal.reason as Error) : null));
  } finally {
    clearTimeout(timer);
  }
}

async function* parseStream(body: ReadableStream<Uint8Array>, signal: AbortSignal, bump: () => void, idleError: () => Error | null): AsyncGenerator<StreamChunk> {
  const calls = new Map<number, OaiToolCall>();
  let finish = "stop";
  try {
    for await (const raw of readSse(body, signal)) {
      bump();
      yield* handleChunk(raw as Delta, calls, (r) => (finish = r));
    }
  } catch (e) {
    throw idleError() ?? e;
  }
  const err = idleError();
  if (err) throw err;
  if (calls.size) {
    yield {
      kind: "tool_calls",
      calls: [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([i, c]) => ({ ...c, id: c.id || `call_${i}` })),
    };
  }
  yield { kind: "finish", reason: finish };
}

function* handleChunk(chunk: Delta, calls: Map<number, OaiToolCall>, setFinish: (r: string) => void): Generator<StreamChunk> {
  {
    if (chunk.usage) yield { kind: "usage", prompt: chunk.usage.prompt_tokens, completion: chunk.usage.completion_tokens };
    for (const c of chunk.choices ?? []) {
      const d = c.delta;
      if (d?.content) yield { kind: "text", text: d.content };
      for (const tc of d?.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.function.name += tc.function.name;
        if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
        calls.set(tc.index, cur);
      }
      if (c.finish_reason) setFinish(c.finish_reason);
    }
  }
}
