import "server-only";
import { appUrl, googleConfig } from "../config";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

export const googleRedirectUri = () => `${appUrl()}/api/google/callback`;

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

async function sha256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

export async function beginGoogleAuth(state: string, opts?: { readOnly?: boolean }) {
  const c = googleConfig();
  if (!c.enabled) throw new Error("Google Drive & Sheets is not configured on the server.");
  const ro = c.readOnly || !!opts?.readOnly;
  const scope = ro
    ? "openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets.readonly"
    : c.scope;
  const codeVerifier = randomVerifier();
  const codeChallenge = await sha256Challenge(codeVerifier);
  const u = new URL(AUTH_URL);
  u.searchParams.set("client_id", c.clientId);
  u.searchParams.set("redirect_uri", googleRedirectUri());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", scope);
  u.searchParams.set("state", state);
  u.searchParams.set("code_challenge", codeChallenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  return { url: u.toString(), codeVerifier, scope };
}

export type GoogleTokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
};

export async function exchangeGoogleCode(code: string, codeVerifier: string): Promise<GoogleTokenResponse> {
  const c = googleConfig();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: c.clientId,
      client_secret: c.clientSecret,
      code,
      code_verifier: codeVerifier,
      redirect_uri: googleRedirectUri(),
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(c.timeoutMs),
  });
  const j = (await res.json().catch(() => ({}))) as GoogleTokenResponse & { error?: string; error_description?: string };
  if (!res.ok || !j.access_token) {
    throw new Error(j.error_description || j.error || `Google token exchange failed (${res.status}).`);
  }
  return j;
}

export async function refreshGoogleToken(refreshToken: string): Promise<GoogleTokenResponse> {
  const c = googleConfig();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: c.clientId,
      client_secret: c.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(c.timeoutMs),
  });
  const j = (await res.json().catch(() => ({}))) as GoogleTokenResponse & { error?: string; error_description?: string };
  if (!res.ok || !j.access_token) {
    throw new Error(j.error_description || j.error || `Google token refresh failed (${res.status}).`);
  }
  return j;
}

export async function fetchGoogleUser(accessToken: string): Promise<{ email?: string; name?: string }> {
  try {
    const res = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return {};
    const j = (await res.json()) as { email?: string; name?: string };
    return { email: j.email, name: j.name };
  } catch {
    return {};
  }
}

export async function revokeGoogleToken(token: string) {
  try {
    await fetch(REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    /* best effort */
  }
}
