import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { auditEvent } from "@/lib/server/mcp/audit";
import { finishAuthorization } from "@/lib/server/mcp/oauth";
import { writeTokens } from "@/lib/server/mcp/token-store";
import { unseal } from "@/lib/server/seal";
import { requireEmployee, whoIs } from "@/lib/server/identity";

export const GET = handle(async (req: NextRequest) => {
  const employee = await requireEmployee();
  const back = (q: string) => {
    const r = NextResponse.redirect(new URL(`/settings/mcp?${q}`, appUrl()));
    r.cookies.delete("atil_mcp_oauth");
    return r;
  };
  const saved = await unseal<{ state: string; codeVerifier: string; clientId: string; owner: string }>(
    req.cookies.get("atil_mcp_oauth")?.value,
    "mcp-oauth",
  );
  const err = req.nextUrl.searchParams.get("error");
  if (err) return back("error=" + encodeURIComponent(`ScaleSKUs sign-in was not completed (${err.slice(0, 80)}).`));
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!saved || saved.owner !== employee.sub || !code || state !== saved.state) {
    return back("error=" + encodeURIComponent("ScaleSKUs sign-in expired or did not match. Please try again."));
  }
  try {
    const t = await finishAuthorization(code, saved.codeVerifier, saved.clientId);
    const res = back("connected=1");
    await writeTokens(
      {
        owner: employee.sub,
        access_token: t.access_token,
        refresh_token: t.refresh_token,
        expires_at: t.expires_in ? Math.floor(Date.now() / 1000) + t.expires_in : undefined,
        client_id: saved.clientId,
        connected_at: Date.now(),
      },
      res,
    );
    auditEvent("mcp.connected", whoIs(employee));
    return res;
  } catch (e) {
    return back("error=" + encodeURIComponent(`ScaleSKUs token exchange failed: ${(e as Error).message.slice(0, 160)}`));
  }
});
