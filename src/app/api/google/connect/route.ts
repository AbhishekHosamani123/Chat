import { NextResponse, type NextRequest } from "next/server";
import { appUrl, googleConfig } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { beginGoogleAuth } from "@/lib/server/google/oauth";
import { seal } from "@/lib/server/seal";
import { cookieBase, requireEmployee, whoIs } from "@/lib/server/identity";
import { auditEvent } from "@/lib/server/mcp/audit";

/** Starts Google Drive & Sheets OAuth 2.0 + PKCE sign-in. Browser navigates here. */
export const GET = handle(async (req: NextRequest) => {
  const employee = await requireEmployee();
  const c = googleConfig();
  if (!c.enabled) {
    return NextResponse.redirect(
      new URL("/settings/google?error=" + encodeURIComponent("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured on the server."), appUrl()),
    );
  }
  try {
    const readOnly = c.readOnly || req.nextUrl.searchParams.get("mode") === "readonly";
    const state = crypto.randomUUID();
    const { url, codeVerifier } = await beginGoogleAuth(state, { readOnly });
    const res = NextResponse.redirect(url);
    res.cookies.set("atil_google_oauth", await seal({ state, codeVerifier, owner: employee.sub }, 600, "google-oauth"), {
      ...cookieBase(),
      maxAge: 600,
    });
    auditEvent("google.connect_started", whoIs(employee), readOnly ? "readonly" : "readwrite");
    return res;
  } catch (e) {
    return NextResponse.redirect(
      new URL("/settings/google?error=" + encodeURIComponent(`Could not start Google sign-in: ${(e as Error).message}`), appUrl()),
    );
  }
});
