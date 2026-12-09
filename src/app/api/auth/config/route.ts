import { NextResponse } from "next/server";
import { authConfig } from "@/lib/server/config";

export async function GET() {
  const c = authConfig();
  let secretOk = true;
  if ((process.env.SESSION_SECRET ?? "").length < 32) secretOk = false;
  return NextResponse.json({
    mode: secretOk ? c.mode : null,
    providerName: c.oidc.providerName,
    problem: !secretOk
      ? "SESSION_SECRET is not configured on the server."
      : !c.mode
        ? "No sign-in method is configured. Set AUTH_MODE in the server environment."
        : null,
  });
}
