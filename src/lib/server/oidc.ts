import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { authConfig } from "./config";

/**
 * Minimal OpenID Connect (authorization code + PKCE) client for company SSO
 * (Google Workspace, Microsoft Entra ID, Okta, Auth0, Keycloak — any standard OIDC IdP).
 */

type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
};

let cached: { issuer: string; doc: Discovery; at: number } | null = null;

export async function discover(): Promise<Discovery> {
  const { oidc } = authConfig();
  if (!oidc.issuer || !oidc.clientId) throw new Error("OIDC_ISSUER and OIDC_CLIENT_ID must be configured.");
  if (cached && cached.issuer === oidc.issuer && Date.now() - cached.at < 3600_000) return cached.doc;
  const url = `${oidc.issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`OIDC discovery failed (${res.status}).`);
  const doc = (await res.json()) as Discovery;
  cached = { issuer: oidc.issuer, doc, at: Date.now() };
  return doc;
}

function b64url(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64url");
}

export function randomToken(n = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

export async function pkcePair() {
  const verifier = randomToken(48);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}

export async function buildAuthorizeUrl(redirectUri: string, state: string, nonce: string, challenge: string) {
  const { oidc } = authConfig();
  const d = await discover();
  const u = new URL(d.authorization_endpoint);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", oidc.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("scope", oidc.scopes);
  u.searchParams.set("state", state);
  u.searchParams.set("nonce", nonce);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  return u.toString();
}

export async function exchangeCode(code: string, verifier: string, redirectUri: string, expectedNonce: string) {
  const { oidc } = authConfig();
  const d = await discover();
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    client_id: oidc.clientId,
  });
  if (oidc.clientSecret) body.set("client_secret", oidc.clientSecret);
  const res = await fetch(d.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Token exchange failed (${res.status}).`);
  const tokens = (await res.json()) as { id_token?: string };
  if (!tokens.id_token) throw new Error("The identity provider returned no id_token.");
  const jwks = createRemoteJWKSet(new URL(d.jwks_uri));
  const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: d.issuer, audience: oidc.clientId });
  if (payload.nonce !== expectedNonce) throw new Error("OIDC nonce mismatch.");
  const email = String(payload.email ?? payload.preferred_username ?? "").toLowerCase();
  if (!email) throw new Error("The identity provider did not return an email address.");
  if (payload.email_verified === false) throw new Error("Your email address is not verified with the identity provider.");
  return { sub: String(payload.sub), email, name: String(payload.name ?? email) };
}
