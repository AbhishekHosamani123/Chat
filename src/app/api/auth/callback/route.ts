import { NextResponse, type NextRequest } from "next/server";
import { appUrl, authConfig } from "@/lib/server/config";
import { exchangeCode } from "@/lib/server/oidc";
import { unseal } from "@/lib/server/seal";
import { createSession, emailAllowed } from "@/lib/server/session";

export async function GET(req: NextRequest) {
  const fail = (msg: string) => {
    const r = NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}`, appUrl()));
    r.cookies.delete("atil_oidc");
    return r;
  };
  if (authConfig().mode !== "oidc") return fail("SSO is not enabled.");
  const saved = await unseal<{ state: string; nonce: string; verifier: string; next: string }>(
    req.cookies.get("atil_oidc")?.value,
    "oidc",
  );
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!saved || !code || !state || state !== saved.state) return fail("Sign-in expired or was tampered with. Please try again.");
  try {
    const who = await exchangeCode(code, saved.verifier, `${appUrl()}/api/auth/callback`, saved.nonce);
    const domains = authConfig().allowedDomains;
    if (domains.length > 0 && !emailAllowed(who.email, domains)) return fail("This account is not an ATIL employee account.");
    await createSession(who);
    const r = NextResponse.redirect(new URL(saved.next || "/", appUrl()));
    r.cookies.delete("atil_oidc");
    return r;
  } catch (e) {
    return fail((e as Error).message);
  }
}
