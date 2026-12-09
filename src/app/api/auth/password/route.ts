import { NextResponse } from "next/server";
import { z } from "zod";
import { authConfig } from "@/lib/server/config";
import { clientIp } from "@/lib/server/http";
import { checkLogin } from "@/lib/server/passwords";
import { rateLimit } from "@/lib/server/rate-limit";
import { createSession } from "@/lib/server/session";

const Body = z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(200) });

/** Team sign-in with a username and password (AUTH_MODE=password). */
export async function POST(req: Request) {
  if (authConfig().mode !== "password") return NextResponse.json({ error: "Password sign-in is not enabled." }, { status: 400 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter your username and password." }, { status: 400 });
  const username = parsed.data.username.toLowerCase();
  // Per-IP and per-account limits slow down password guessing.
  if (!rateLimit(`pw-ip:${clientIp(req)}`, 20, 15 * 60_000) || !rateLimit(`pw-user:${username}`, 8, 15 * 60_000)) {
    return NextResponse.json({ error: "Too many attempts. Try again in 15 minutes." }, { status: 429 });
  }
  const user = await checkLogin(username, parsed.data.password);
  if (!user) return NextResponse.json({ error: "Username or password is incorrect." }, { status: 401 });
  await createSession({ sub: `user:${user.username}`, email: "", name: user.name, role: user.role || "ScaleSKUs Team" });
  console.info(JSON.stringify({ at: new Date().toISOString(), kind: "auth.login", user: user.username }));
  return NextResponse.json({ ok: true });
}
