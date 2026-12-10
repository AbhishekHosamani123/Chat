import "server-only";
import type { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { seal, unseal } from "../seal";
import { cookieBase } from "../identity";

/**
 * Per-user Google OAuth tokens, stored ONLY in an encrypted (A256GCM JWE) httpOnly cookie
 * bound to `employee.sub`. Never stored in a server database and never exposed to client JS.
 * Split across up to 4 cookies to stay comfortably under the 4 KB per-cookie browser limit.
 */

export const GOOGLE_COOKIE = "atil_google";
const CHUNK = 3500;
const MAX_CHUNKS = 4;
const MAX_AGE = 60 * 60 * 24 * 30;

export type GoogleTokens = {
  owner: string;
  access_token: string;
  refresh_token?: string;
  expires_at?: number; // epoch seconds
  scope?: string;
  email?: string;
  name?: string;
  connected_at: number;
  last_ok?: number;
};

function names() {
  return Array.from({ length: MAX_CHUNKS }, (_, i) => `${GOOGLE_COOKIE}.${i}`);
}

export async function readGoogleTokens(owner: string): Promise<GoogleTokens | null> {
  const jar = await cookies();
  const value = names()
    .map((n) => jar.get(n)?.value ?? "")
    .join("");
  const t = await unseal<GoogleTokens & Record<string, unknown>>(value || undefined, "google");
  if (!t || t.owner !== owner || !t.access_token) return null;
  return t;
}

export async function writeGoogleTokens(t: GoogleTokens, res?: NextResponse) {
  const sealed = await seal(t as unknown as Record<string, unknown>, MAX_AGE, "google");
  const parts = sealed.match(new RegExp(`.{1,${CHUNK}}`, "g")) ?? [];
  if (parts.length > MAX_CHUNKS) throw new Error("Google token payload is too large to store in cookies.");
  const jar = res ? res.cookies : await cookies();
  names().forEach((n, i) => {
    if (parts[i]) jar.set(n, parts[i], { ...cookieBase(), maxAge: MAX_AGE });
    else jar.delete(n);
  });
}

export async function clearGoogleTokens(res?: NextResponse) {
  const jar = res ? res.cookies : await cookies();
  names().forEach((n) => jar.delete(n));
}

export function hasGoogleTokenCookie(req: NextRequest) {
  return !!req.cookies.get(`${GOOGLE_COOKIE}.0`);
}
