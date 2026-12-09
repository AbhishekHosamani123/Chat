import "server-only";
import { NextResponse } from "next/server";
import { AI, isProduction } from "../config";
import { assertPublicUrl } from "../web/fetch-page";

/**
 * Custom AI providers ("bring your own endpoint"). The browser sends the provider's base URL in
 * the `x-ai-base-url` header together with that provider's key in `x-ai-key`; without the header
 * the default provider (AI_BASE_URL, Coarena) is used.
 *
 * Any OpenAI-compatible Chat Completions API works (OpenAI, OpenRouter, Groq, Together, DeepSeek,
 * Mistral, Google Gemini, xAI, self-hosted vLLM/LiteLLM …).
 *
 * Safety: the base URL must be https and a public host (no private / internal addresses), so the
 * server cannot be used to reach internal systems. http://localhost is allowed only in local
 * development (Ollama, LM Studio). Admins can switch the feature off (CUSTOM_PROVIDERS=off) or
 * restrict it to certain hosts (CUSTOM_PROVIDER_HOSTS=api.openai.com,openrouter.ai).
 */

export function customProvidersEnabled(env: Record<string, string | undefined> = process.env) {
  return (env.CUSTOM_PROVIDERS ?? "on").toLowerCase() !== "off";
}

/** Normalises what people paste: trims, drops a trailing slash and a pasted /chat/completions or /models. */
export function normalizeBaseUrl(raw: string): string {
  return raw
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(chat\/completions|completions|models)$/i, "")
    .replace(/\/+$/, "");
}

const LOCAL_DEV = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/** Validates a custom base URL. Throws an Error with a user-facing message when it is not allowed. */
export function validateBaseUrl(raw: string, env: Record<string, string | undefined> = process.env, production = isProduction): string {
  if (!customProvidersEnabled(env)) throw new Error("Custom AI providers are turned off by your administrator.");
  const base = normalizeBaseUrl(raw);
  if (base.length > 300) throw new Error("The base URL is too long.");
  if (!production && LOCAL_DEV.test(base)) return base;
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    throw new Error("Enter a valid base URL, e.g. https://api.openai.com/v1");
  }
  if (u.protocol !== "https:") throw new Error("The base URL must start with https://");
  if (u.search || u.hash) throw new Error("The base URL must not contain ? or #.");
  assertPublicUrl(base);
  const allow = (env.CUSTOM_PROVIDER_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (allow.length && !allow.includes(u.hostname.toLowerCase())) throw new Error(`${u.hostname} is not on the list of AI providers your administrator allows.`);
  return base;
}

/**
 * The base URL for this request: the validated `x-ai-base-url` header, or undefined for the default
 * provider. Throws a 400 JSON Response when the header is present but not allowed.
 */
export function readBaseUrl(req: Request): string | undefined {
  const raw = req.headers.get("x-ai-base-url")?.trim();
  if (!raw) return undefined;
  try {
    const base = validateBaseUrl(raw);
    return sameEndpoint(base, AI.baseUrl) ? undefined : base;
  } catch (e) {
    throw NextResponse.json({ error: (e as Error).message, code: "bad_base_url" }, { status: 400 });
  }
}

export function sameEndpoint(a: string, b: string) {
  return normalizeBaseUrl(a).toLowerCase() === normalizeBaseUrl(b).toLowerCase();
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}
