import { NextResponse } from "next/server";
import { z } from "zod";
import { handle } from "@/lib/server/http";
import { executeTool, listPermittedTools, McpNotConnected, openSession } from "@/lib/server/mcp/client";
import { requireEmployee } from "@/lib/server/identity";
import { rateLimit } from "@/lib/server/rate-limit";

const Body = z.object({ name: z.string().min(1).max(64), arguments: z.record(z.string(), z.unknown()).optional() });

/** Executes one permitted (read-only) ScaleSKUs tool directly. Used by Settings → MCP "Try a tool". */
export const POST = handle(async (req: Request) => {
  const employee = await requireEmployee();
  if (!rateLimit(`mcp-exec:${employee.sub}`, 30, 60_000)) return NextResponse.json({ error: "Too many tool calls. Slow down." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  let s;
  try {
    s = await openSession(employee);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof McpNotConnected ? 409 : 502 });
  }
  try {
    const { allowed } = await listPermittedTools(s);
    const r = await executeTool(s, employee, allowed, parsed.data.name, parsed.data.arguments ?? {});
    return NextResponse.json(r, { status: r.ok ? 200 : 422 });
  } finally {
    await s.close();
  }
});
