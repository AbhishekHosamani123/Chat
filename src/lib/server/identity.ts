import "server-only";

/**
 * The app is fully open: there is no login, no session, and every visitor is the
 * same local guest. All chat history and API keys live in the visitor's browser
 * (IndexedDB), so the server never needs to know who a user is.
 * This module replaces the old employee-session auth.
 */

/** `email` is empty for username/password accounts; `role` is shown under the name. */
export type Employee = { sub: string; email: string; name: string; role?: string };

export const GUEST_SUB = "guest:local";

export function guestEmployee(): Employee {
  return { sub: GUEST_SUB, email: "", name: "Guest", role: "Anonymous" };
}

/** Stable identifier for audit logs. */
export const whoIs = (e: Employee) => e.email || e.sub;

/** Route handlers call this to get the current user; it is always the local guest. */
export async function requireEmployee(): Promise<Employee> {
  return guestEmployee();
}

/** Cookie attributes for the app's (non-session) cookies, e.g. MCP OAuth tokens. */
export function cookieBase() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };
}
