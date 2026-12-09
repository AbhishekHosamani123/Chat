import { NextResponse } from "next/server";
import { handle } from "@/lib/server/http";
import { listPermittedTools, McpNotConnected, openSession } from "@/lib/server/mcp/client";
import { writeTokens } from "@/lib/server/mcp/token-store";
import { requireEmployee } from "@/lib/server/identity";

/** Live connection test: initialize + tools/list against ScaleSKUs as this employee. */
export const POST = handle(async () => {
  const employee = await requireEmployee();
  const started = Date.now();
  let s;
  try {
    s = await openSession(employee);
  } catch (e) {
    const status = e instanceof McpNotConnected ? 409 : 502;
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status });
  }
  try {
    const { allowed, blocked } = await listPermittedTools(s);
    const v = s.client.getServerVersion();
    await writeTokens({ ...s.tokens, last_ok: Date.now(), server_name: v?.name, server_version: v?.version });
    return NextResponse.json({
      ok: true,
      latencyMs: Date.now() - started,
      server: v ? { name: v.name, version: v.version } : null,
      permittedCount: allowed.length,
      blockedCount: blocked.length,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  } finally {
    await s.close();
  }
});
