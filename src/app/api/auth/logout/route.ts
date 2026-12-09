import { NextResponse } from "next/server";
import { destroySession } from "@/lib/server/session";
import { clearTokens } from "@/lib/server/mcp/token-store";

export async function POST() {
  await destroySession();
  const res = NextResponse.json({ ok: true });
  await clearTokens(res);
  return res;
}
