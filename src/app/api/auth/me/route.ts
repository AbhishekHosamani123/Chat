import { NextResponse } from "next/server";
import { getEmployee, guestEmployee } from "@/lib/server/session";
import { authConfig } from "@/lib/server/config";

export async function GET() {
  const e = await getEmployee();
  if (!e) {
    // AUTH_MODE=anonymous: report the guest identity so the client never redirects to /login.
    if (authConfig().mode === "anonymous") {
      const g = guestEmployee();
      return NextResponse.json({ email: g.email, name: g.name, role: g.role ?? null });
    }
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  return NextResponse.json({ email: e.email, name: e.name, role: e.role ?? null });
}
