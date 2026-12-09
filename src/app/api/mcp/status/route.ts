import { NextResponse } from "next/server";
import { scaleskusConfig } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { readTokens } from "@/lib/server/mcp/token-store";
import { requireEmployee } from "@/lib/server/identity";

export const GET = handle(async () => {
  const employee = await requireEmployee();
  const c = scaleskusConfig();
  const t = c.enabled ? await readTokens(employee.sub) : null;
  return NextResponse.json({
    configured: c.enabled,
    endpoint: c.enabled ? c.mcpUrl : null,
    scope: c.scope,
    connected: !!t,
    connectedAt: t?.connected_at ?? null,
    lastOk: t?.last_ok ?? null,
    server: t?.server_name ? { name: t.server_name, version: t.server_version } : null,
    expiresAt: t?.expires_at ?? null,
  });
});
