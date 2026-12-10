import { NextResponse } from "next/server";
import { handle } from "@/lib/server/http";
import { auditEvent } from "@/lib/server/mcp/audit";
import { revokeGoogleToken } from "@/lib/server/google/oauth";
import { clearGoogleTokens, readGoogleTokens } from "@/lib/server/google/token-store";
import { requireEmployee, whoIs } from "@/lib/server/identity";

export const POST = handle(async () => {
  const employee = await requireEmployee();
  const t = await readGoogleTokens(employee.sub);
  if (t) {
    await revokeGoogleToken(t.refresh_token ?? t.access_token);
    if (t.refresh_token) await revokeGoogleToken(t.access_token);
  }
  const res = NextResponse.json({ ok: true });
  await clearGoogleTokens(res);
  auditEvent("google.disconnected", whoIs(employee));
  return res;
});
