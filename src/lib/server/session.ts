import "server-only";
import { cookies } from "next/headers";
import { signToken, verifyToken } from "./seal";

export const SESSION_COOKIE = "atil_session";
const MAX_AGE = 60 * 60 * 12; // 12 hours

/** `email` is empty for username/password accounts; `role` is shown under the name. */
export type Employee = { sub: string; email: string; name: string; role?: string };

/** Stable identifier for audit logs. */
export const whoIs = (e: Employee) => e.email || e.sub;

export function cookieBase() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };
}

export async function createSession(e: Employee) {
  const token = await signToken({ sub: e.sub, email: e.email, name: e.name, role: e.role ?? "" }, MAX_AGE);
  (await cookies()).set(SESSION_COOKIE, token, { ...cookieBase(), maxAge: MAX_AGE });
}

export async function getEmployee(): Promise<Employee | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const p = await verifyToken<{ sub: string; email?: string; name?: string; role?: string }>(token);
  if (!p?.sub) return null;
  return { sub: p.sub, email: p.email ?? "", name: p.name || p.email || "Team member", role: p.role || undefined };
}

export async function destroySession() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** Throws a 401 Response if no employee is signed in. Use in route handlers. */
export async function requireEmployee(): Promise<Employee> {
  const e = await getEmployee();
  if (!e) throw new Response(JSON.stringify({ error: "Not signed in." }), { status: 401, headers: { "content-type": "application/json" } });
  return e;
}

export function emailAllowed(email: string, domains: string[]): boolean {
  if (domains.length === 0) return false;
  const at = email.lastIndexOf("@");
  if (at < 1) return false;
  return domains.includes(email.slice(at + 1).toLowerCase());
}

/** Only same-site relative paths are accepted as post-login destinations. */
export function safeNext(n: string | null | undefined): string {
  if (!n || !n.startsWith("/") || n.startsWith("//") || n.startsWith("/\\")) return "/";
  return n;
}
