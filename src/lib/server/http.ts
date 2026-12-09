import "server-only";
import { NextResponse } from "next/server";

/** Wraps a route handler: thrown Responses pass through, other errors become safe JSON 500s. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof Response) return e;
      // Never echo request data; log only the message.
      console.error(JSON.stringify({ at: new Date().toISOString(), kind: "route.error", message: String((e as Error)?.message ?? e).slice(0, 300) }));
      return NextResponse.json({ error: (e as Error)?.message?.slice(0, 300) || "Unexpected server error." }, { status: 500 });
    }
  };
}

export function badRequest(msg: string) {
  return NextResponse.json({ error: msg }, { status: 400 });
}

/** Reads the employee's AI key from the request header. It is used for this request only. */
export function readKeyHeader(req: Request, header: string): string | null {
  const v = req.headers.get(header)?.trim();
  if (!v || v.length > 512 || /\s/.test(v)) return null;
  return v;
}

export function requireHttps(req: Request) {
  if (process.env.NODE_ENV !== "production") return;
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  if (proto !== "https") throw NextResponse.json({ error: "HTTPS is required to send credentials." }, { status: 400 });
}

/** Client IP for rate limiting. Cloudflare sets cf-connecting-ip; other proxies x-forwarded-for. */
export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/**
 * Rate-limit key. Signed-in employees are keyed by their stable `sub`; anonymous guests
 * (AUTH_MODE=anonymous, `sub` = guest:local) have no account, so key them by IP instead —
 * otherwise every anonymous user on the site would share one bucket.
 */
export function rateKey(prefix: string, employee: { sub: string }, req: Request): string {
  return employee.sub === "guest:local" ? `${prefix}:ip:${clientIp(req)}` : `${prefix}:${employee.sub}`;
}
