import { NextResponse } from "next/server";
import { authConfig } from "@/lib/server/config";
import { createSession } from "@/lib/server/session";

/** Local development sign-in. authConfig() refuses AUTH_MODE=dev in production builds. */
export async function POST() {
  if (authConfig().mode !== "dev") return NextResponse.json({ error: "Not available." }, { status: 404 });
  await createSession({ sub: "dev:local", email: "", name: "ScaleSKUs Team", role: "Local development" });
  return NextResponse.json({ ok: true });
}
