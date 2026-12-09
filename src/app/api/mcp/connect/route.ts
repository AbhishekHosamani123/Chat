import { NextResponse } from "next/server";
import { appUrl, scaleskusConfig } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { beginAuthorization } from "@/lib/server/mcp/oauth";
import { randomToken } from "@/lib/server/oidc";
import { seal } from "@/lib/server/seal";
import { cookieBase, requireEmployee, whoIs } from "@/lib/server/session";
import { auditEvent } from "@/lib/server/mcp/audit";

/** Starts the employee's ScaleSKUs OAuth sign-in (PKCE). Browser navigates here. */
export const GET = handle(async () => {
  const employee = await requireEmployee();
  if (!scaleskusConfig().enabled) {
    return NextResponse.redirect(new URL("/settings/mcp?error=" + encodeURIComponent("SCALESKUS_BASE_URL is not configured on the server."), appUrl()));
  }
  try {
    const state = randomToken();
    const { url, codeVerifier, clientId } = await beginAuthorization(state);
    const res = NextResponse.redirect(url);
    res.cookies.set("atil_mcp_oauth", await seal({ state, codeVerifier, clientId, owner: employee.sub }, 600, "mcp-oauth"), {
      ...cookieBase(),
      maxAge: 600,
    });
    auditEvent("mcp.connect_started", whoIs(employee));
    return res;
  } catch (e) {
    return NextResponse.redirect(new URL("/settings/mcp?error=" + encodeURIComponent(`Could not start ScaleSKUs sign-in: ${(e as Error).message}`), appUrl()));
  }
});
