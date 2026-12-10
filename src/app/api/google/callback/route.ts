import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { auditEvent } from "@/lib/server/mcp/audit";
import { exchangeGoogleCode, fetchGoogleUser } from "@/lib/server/google/oauth";
import { writeGoogleTokens } from "@/lib/server/google/token-store";
import { unseal } from "@/lib/server/seal";
import { requireEmployee, whoIs } from "@/lib/server/identity";

export const GET = handle(async (req: NextRequest) => {
  const employee = await requireEmployee();
  const back = (q: string) => {
    const r = NextResponse.redirect(new URL(`/settings/google?${q}`, appUrl()));
    r.cookies.delete("atil_google_oauth");
    return r;
  };
  const saved = await unseal<{ state: string; codeVerifier: string; owner: string }>(req.cookies.get("atil_google_oauth")?.value, "google-oauth");
  const err = req.nextUrl.searchParams.get("error");
  if (err) return back("error=" + encodeURIComponent(`Google sign-in was cancelled or failed (${err.slice(0, 80)}).`));
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!saved || saved.owner !== employee.sub || !code || state !== saved.state) {
    return back("error=" + encodeURIComponent("Google sign-in expired or did not match. Please try again."));
  }
  try {
    const t = await exchangeGoogleCode(code, saved.codeVerifier);
    const user = await fetchGoogleUser(t.access_token);
    const res = back("connected=1");
    await writeGoogleTokens(
      {
        owner: employee.sub,
        access_token: t.access_token,
        refresh_token: t.refresh_token,
        expires_at: t.expires_in ? Math.floor(Date.now() / 1000) + t.expires_in : undefined,
        scope: t.scope,
        email: user.email,
        name: user.name,
        connected_at: Date.now(),
      },
      res,
    );
    auditEvent("google.connected", whoIs(employee));
    return res;
  } catch (e) {
    return back("error=" + encodeURIComponent(`Google token exchange failed: ${(e as Error).message.slice(0, 160)}`));
  }
});
