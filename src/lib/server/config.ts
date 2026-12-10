import "server-only";

/**
 * Server configuration, read from environment variables.
 * See README.md and .env.example for every variable.
 * Nothing here is ever sent to the browser.
 * There is no authentication config: the app is open, all data lives in the browser.
 */

export const isProduction = process.env.NODE_ENV === "production";

export function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

export function sessionSecret(): Uint8Array {
  const s = process.env.SESSION_SECRET ?? "";
  if (s.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 random characters.");
  }
  return new TextEncoder().encode(s);
}

/**
 * The AI provider for chat (OpenAI-compatible Chat Completions). Default: Coarena
 * (verified 2026-12-04: GET /v1/models with per-model capabilities, streaming, tool calls,
 * reasoning_effort none|minimal|low|medium|high|xhigh|max depending on the model).
 * Each employee brings their own key (BYOK); there is no company key.
 * Getters, so values are read per request (Cloudflare Workers populate env at request time).
 */
export const AI = {
  get baseUrl() {
    return (process.env.AI_BASE_URL ?? "https://coarena.ai/api/v1").replace(/\/+$/, "");
  },
  get defaultModel() {
    return process.env.AI_DEFAULT_MODEL ?? "deepseek-v4-1-flash-1017";
  },
  get providerName() {
    return process.env.AI_PROVIDER_NAME ?? "Coarena";
  },
  /** Where employees create their own key (shown in Settings). */
  get keysUrl() {
    return process.env.AI_KEYS_URL ?? "https://coarena.ai/account/api";
  },
};

export function scaleskusConfig() {
  const base = (process.env.SCALESKUS_BASE_URL ?? "").replace(/\/+$/, "");
  return {
    enabled: base.length > 0,
    baseUrl: base,
    mcpUrl: base ? `${base}/mcp` : "",
    // Read-only by design: never request mcp:actions.
    scope: process.env.SCALESKUS_SCOPES ?? "mcp:read",
    clientId: process.env.SCALESKUS_OAUTH_CLIENT_ID ?? "",
    timeoutMs: Number(process.env.SCALESKUS_TIMEOUT_MS ?? 30000),
  };
}

export function googleConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  const readOnly = (process.env.GOOGLE_READ_ONLY ?? "").toLowerCase() === "true";
  const defaultScopes = readOnly
    ? "openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets.readonly"
    : "openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file";
  return {
    enabled: clientId.length > 0 && clientSecret.length > 0,
    clientId,
    clientSecret,
    readOnly,
    scope: (process.env.GOOGLE_SCOPES ?? defaultScopes).trim(),
    timeoutMs: Number(process.env.GOOGLE_TIMEOUT_MS ?? 30_000),
  };
}

export const LIMITS = {
  maxFileBytes: Number(process.env.MAX_UPLOAD_MB ?? 15) * 1024 * 1024,
  maxImageBytes: 10 * 1024 * 1024,
  maxExtractChars: 200_000,
  // Web research (several searches + page reads) needs more rounds than ScaleSKUs lookups.
  maxToolRounds: 12,
  /** Deep Research mode. */
  maxResearchRounds: 30,
};
