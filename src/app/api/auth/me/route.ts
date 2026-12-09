import { NextResponse } from "next/server";
import { getEmployee } from "@/lib/server/session";

export async function GET() {
  const e = await getEmployee();
  if (!e) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.json({ email: e.email, name: e.name, role: e.role ?? null });
}
