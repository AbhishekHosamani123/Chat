import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual, createHash } from "node:crypto";
import { z } from "zod";
import { authConfig } from "@/lib/server/config";
import { createSession, emailAllowed } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { clientIp } from "@/lib/server/http";

const Body = z.object({ email: z.string().email().max(200), code: z.string().min(1).max(200) });

function same(a: string, b: string) {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export async function POST(req: NextRequest) {
  const c = authConfig();
  if (c.mode !== "passcode" || !c.passcode) return NextResponse.json({ error: "Passcode sign-in is not enabled." }, { status: 400 });
  const ip = clientIp(req);
  if (!rateLimit(`passcode:${ip}`, 10, 15 * 60_000)) {
    return NextResponse.json({ error: "Too many attempts. Try again in 15 minutes." }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid work email and access code." }, { status: 400 });
  const email = parsed.data.email.toLowerCase();
  if (!emailAllowed(email, c.allowedDomains) || !same(parsed.data.code, c.passcode)) {
    return NextResponse.json({ error: "Email or access code is not valid." }, { status: 401 });
  }
  await createSession({ sub: `passcode:${email}`, email, name: email.split("@")[0] });
  return NextResponse.json({ ok: true });
}
