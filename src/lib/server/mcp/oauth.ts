import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
  type OAuthServerInfo,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { appUrl, scaleskusConfig } from "../config";

/**
 * ScaleSKUs authorization (verified in the ScaleSKUs codebase, routes/mcp.php + resources/well-known/auth.md):
 * OAuth 2.1 authorization code + PKCE (S256), discovery via RFC 9728 / RFC 8414,
 * Dynamic Client Registration (RFC 7591, max 5/hour/IP) at /oauth/register.
 * Each employee signs in to THEIR OWN ScaleSKUs account on ScaleSKUs' consent screen, so
 * ScaleSKUs' own tenant boundaries (organization_id on the token) apply unchanged.
 */

export const redirectUri = () => `${appUrl()}/api/mcp/callback`;

let infoCache: { at: number; info: OAuthServerInfo } | null = null;

export async function serverInfo(): Promise<OAuthServerInfo> {
  const c = scaleskusConfig();
  if (!c.enabled) throw new Error("SCALESKUS_BASE_URL is not configured on the server.");
  if (infoCache && Date.now() - infoCache.at < 3600_000) return infoCache.info;
  const info = await discoverOAuthServerInfo(c.mcpUrl);
  if (!info.authorizationServerMetadata) throw new Error("ScaleSKUs OAuth metadata could not be discovered.");
  infoCache = { at: Date.now(), info };
  return info;
}

const CLIENT_FILE = path.join(process.cwd(), ".data", "scaleskus-oauth-client.json");
let clientIdMemo: string | null = null;

/** The public OAuth client id ATIL AI uses with ScaleSKUs (not a secret: PKCE, no client secret). */
export async function clientId(): Promise<string> {
  const c = scaleskusConfig();
  if (c.clientId) return c.clientId;
  if (clientIdMemo) return clientIdMemo;
  try {
    const saved = JSON.parse(await fs.readFile(CLIENT_FILE, "utf8")) as { base: string; client_id: string; redirect: string };
    if (saved.base === c.baseUrl && saved.redirect === redirectUri() && saved.client_id) {
      clientIdMemo = saved.client_id;
      return saved.client_id;
    }
  } catch {
    /* not registered yet */
  }
  const info = await serverInfo();
  const reg = await registerClient(info.authorizationServerUrl, {
    metadata: info.authorizationServerMetadata,
    clientMetadata: {
      client_name: "Rohit AI",
      redirect_uris: [redirectUri()],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: c.scope,
    },
  });
  clientIdMemo = reg.client_id;
  try {
    await fs.mkdir(path.dirname(CLIENT_FILE), { recursive: true });
    await fs.writeFile(CLIENT_FILE, JSON.stringify({ base: c.baseUrl, client_id: reg.client_id, redirect: redirectUri() }, null, 2));
  } catch {
    // Serverless hosts (Cloudflare Workers) have no persistent disk. The id is public (PKCE,
    // no secret), so log it once: set it as SCALESKUS_OAUTH_CLIENT_ID to stop re-registering.
    console.warn(JSON.stringify({ kind: "mcp.client_registered", client_id: reg.client_id, hint: "Set SCALESKUS_OAUTH_CLIENT_ID to this value" }));
  }
  return reg.client_id;
}

export async function beginAuthorization(state: string) {
  const c = scaleskusConfig();
  const info = await serverInfo();
  const id = await clientId();
  const { authorizationUrl, codeVerifier } = await startAuthorization(info.authorizationServerUrl, {
    metadata: info.authorizationServerMetadata,
    clientInformation: { client_id: id },
    redirectUrl: redirectUri(),
    scope: c.scope,
    state,
    resource: new URL(c.mcpUrl),
  });
  return { url: authorizationUrl.toString(), codeVerifier, clientId: id };
}

export async function finishAuthorization(code: string, codeVerifier: string, id: string) {
  const c = scaleskusConfig();
  const info = await serverInfo();
  return exchangeAuthorization(info.authorizationServerUrl, {
    metadata: info.authorizationServerMetadata,
    clientInformation: { client_id: id },
    authorizationCode: code,
    codeVerifier,
    redirectUri: redirectUri(),
    resource: new URL(c.mcpUrl),
  });
}

export async function refresh(refreshToken: string, id: string) {
  const c = scaleskusConfig();
  const info = await serverInfo();
  return refreshAuthorization(info.authorizationServerUrl, {
    metadata: info.authorizationServerMetadata,
    clientInformation: { client_id: id },
    refreshToken,
    resource: new URL(c.mcpUrl),
  });
}

export async function revoke(token: string, id: string) {
  const c = scaleskusConfig();
  try {
    await fetch(`${c.baseUrl}/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token, client_id: id }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    /* best effort */
  }
}
