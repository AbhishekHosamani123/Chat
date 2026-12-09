import { NextResponse } from "next/server";
import { handle } from "@/lib/server/http";
import { auditEvent } from "@/lib/server/mcp/audit";
import { revoke } from "@/lib/server/mcp/oauth";
import { clearTokens, readTokens } from "@/lib/server/mcp/token-store";
import { requireEmployee, whoIs } from "@/lib/server/identity";

export const POST = handle(async () => {
  const employee = await requireEmployee();
  const t = await readTokens(employee.sub);
  if (t) {
    await revoke(t.refresh_token ?? t.access_token, t.client_id);
    if (t.refresh_token) await revoke(t.access_token, t.client_id);
  }
  const res = NextResponse.json({ ok: true });
  await clearTokens(res);
  auditEvent("mcp.disconnected", whoIs(employee));
  return res;
});
