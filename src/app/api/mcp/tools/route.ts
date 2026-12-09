import { NextResponse } from "next/server";
import { handle } from "@/lib/server/http";
import { listPermittedTools, McpNotConnected, openSession } from "@/lib/server/mcp/client";
import { requireEmployee } from "@/lib/server/identity";

/** Tool discovery: the tools this employee may use (read-only) and those ATIL policy blocks. */
export const GET = handle(async () => {
  const employee = await requireEmployee();
  let s;
  try {
    s = await openSession(employee);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof McpNotConnected ? 409 : 502 });
  }
  try {
    const { allowed, blocked } = await listPermittedTools(s);
    return NextResponse.json({
      tools: allowed.map((t) => ({ name: t.name, title: t.annotations?.title ?? null, description: (t.description ?? "").slice(0, 400), inputSchema: t.inputSchema ?? null })),
      blocked,
    });
  } finally {
    await s.close();
  }
});
