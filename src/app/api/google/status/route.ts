import { NextResponse } from "next/server";
import { googleConfig } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { googleHasWriteScope } from "@/lib/server/google/client";
import { readGoogleTokens } from "@/lib/server/google/token-store";
import { requireEmployee } from "@/lib/server/identity";

export const GET = handle(async () => {
  const employee = await requireEmployee();
  const c = googleConfig();
  const t = c.enabled ? await readGoogleTokens(employee.sub) : null;
  return NextResponse.json({
    configured: c.enabled,
    readOnlyEnv: c.readOnly,
    connected: !!t,
    canWrite: !!t && googleHasWriteScope(t),
    email: t?.email ?? null,
    name: t?.name ?? null,
    scope: t?.scope ?? c.scope,
    connectedAt: t?.connected_at ?? null,
    lastOk: t?.last_ok ?? null,
    expiresAt: t?.expires_at ?? null,
  });
});
