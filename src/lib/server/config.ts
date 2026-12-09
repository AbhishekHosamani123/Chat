import "server-only";

/**
 * Server configuration, read from environment variables.
 * See README.md and .env.example for every variable.
 * Nothing here is ever sent to the browser.
 */

export type AuthMode = "oidc" | "password" | "passcode" | "dev" | "anonymous";

function list(v: string | undefined): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export const isProduction = process.env.NODE_ENV === "production";

export function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

export function authConfig() {
  const raw = (process.env.AUTH_MODE ?? "").toLowerCase();
  let mode: AuthMode | null =
    raw === "oidc" || raw === "password" || raw === "passcode" || raw === "dev" || raw === "anonymous" ? raw : null;
  // "dev" sign-in is refused in production builds no matter what the env says.
  if (mode === "dev" && isProduction) mode = null;
  return {
    mode,
    allowedDomains: list(process.env.ALLOWED_EMAIL_DOMAINS),
    oidc: {
      issuer: process.env.OIDC_ISSUER ?? "",
      clientId: process.env.OIDC_CLIENT_ID ?? "",
      clientSecret: process.env.OIDC_CLIENT_SECRET ?? "",
      scopes: process.env.OIDC_SCOPES ?? "openid email profile",
      providerName: process.env.OIDC_PROVIDER_NAME ?? "Company SSO",
    },
    passcode: process.env.EMPLOYEE_ACCESS_CODE ?? "",
  };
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

export const LIMITS = {
  maxFileBytes: Number(process.env.MAX_UPLOAD_MB ?? 15) * 1024 * 1024,
  maxImageBytes: 10 * 1024 * 1024,
  maxExtractChars: 200_000,
  // Web research (several searches + page reads) needs more rounds than ScaleSKUs lookups.
  maxToolRounds: 12,
  /** Deep Research mode. */
  maxResearchRounds: 30,
};
