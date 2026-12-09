import { NextResponse, type NextRequest } from "next/server";
import { appUrl, authConfig } from "@/lib/server/config";
import { buildAuthorizeUrl, pkcePair, randomToken } from "@/lib/server/oidc";
import { seal } from "@/lib/server/seal";
import { cookieBase, safeNext } from "@/lib/server/session";

export async function GET(req: NextRequest) {
  if (authConfig().mode !== "oidc") return NextResponse.json({ error: "SSO is not enabled." }, { status: 400 });
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const state = randomToken();
  const nonce = randomToken();
  const { verifier, challenge } = await pkcePair();
  const redirectUri = `${appUrl()}/api/auth/callback`;
  try {
    const url = await buildAuthorizeUrl(redirectUri, state, nonce, challenge);
    const res = NextResponse.redirect(url);
    res.cookies.set("atil_oidc", await seal({ state, nonce, verifier, next }, 600, "oidc"), { ...cookieBase(), maxAge: 600 });
    return res;
  } catch (e) {
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent((e as Error).message)}`, appUrl()));
  }
}
