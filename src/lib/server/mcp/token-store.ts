import "server-only";
import type { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { seal, unseal } from "../seal";
import { cookieBase } from "../identity";

/**
 * Per-employee ScaleSKUs OAuth tokens, kept ONLY in an encrypted, httpOnly cookie
 * bound to the signed-in employee (owner = employee.sub). No server database,
 * nothing shared between employees, never exposed to page JavaScript or MCP tools.
 * The sealed value is split across a few cookies to stay under the 4 KB cookie limit.
 */

export const MCP_COOKIE = "atil_mcp";
const CHUNK = 3500;
const MAX_CHUNKS = 4;
const MAX_AGE = 60 * 60 * 24 * 30;

export type McpTokens = {
  owner: string;
  access_token: string;
  refresh_token?: string;
  expires_at?: number; // epoch seconds
  client_id: string;
  connected_at: number;
  last_ok?: number;
  server_name?: string;
  server_version?: string;
};

function names() {
  return Array.from({ length: MAX_CHUNKS }, (_, i) => `${MCP_COOKIE}.${i}`);
}

export async function readTokens(owner: string): Promise<McpTokens | null> {
  const jar = await cookies();
  const value = names()
    .map((n) => jar.get(n)?.value ?? "")
    .join("");
  const t = await unseal<McpTokens & Record<string, unknown>>(value || undefined, "mcp");
  if (!t || t.owner !== owner || !t.access_token) return null;
  return t;
}

export async function writeTokens(t: McpTokens, res?: NextResponse) {
  const sealed = await seal(t as unknown as Record<string, unknown>, MAX_AGE, "mcp");
  const parts = sealed.match(new RegExp(`.{1,${CHUNK}}`, "g")) ?? [];
  if (parts.length > MAX_CHUNKS) throw new Error("ScaleSKUs token is too large to store.");
  const jar = res ? res.cookies : await cookies();
  names().forEach((n, i) => {
    if (parts[i]) jar.set(n, parts[i], { ...cookieBase(), maxAge: MAX_AGE });
    else jar.delete(n);
  });
}

export async function clearTokens(res?: NextResponse) {
  const jar = res ? res.cookies : await cookies();
  names().forEach((n) => jar.delete(n));
}

export function hasTokenCookie(req: NextRequest) {
  return !!req.cookies.get(`${MCP_COOKIE}.0`);
}
