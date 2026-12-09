import { NextResponse, type NextRequest } from "next/server";
import { verifyToken } from "@/lib/server/seal";

/**
 * Next.js 16 renamed middleware.ts to proxy.ts, but proxy.ts always uses the Node.js runtime,
 * which the Cloudflare adapter (OpenNext) only supports experimentally — it fails at runtime
 * with "Dynamic require of functions-config-manifest.json". middleware.ts still works in
 * Next.js 16 and runs on the Edge runtime, which Cloudflare Workers support fully.
 * This file only uses Web APIs and jose, so it is Edge-safe.
 *
 * Runs before every page and API route:
 *  1. Employee authentication gate — closed by default, open in AUTH_MODE=anonymous.
 *  2. Strict Content-Security-Policy with a per-request script nonce.
 *  3. Baseline security headers.
 */

const PUBLIC_PATHS = ["/login", "/api/auth/"];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p));
}

function csp(nonce: string) {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Inline style attributes are needed for animation libraries; scripts stay nonce-locked.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    // The browser only talks to this origin; AI and MCP calls go through the backend.
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    dev ? "" : "upgrade-insecure-requests",
  ]
    .filter(Boolean)
    .join("; ");
}

function withHeaders(res: NextResponse, policy: string) {
  res.headers.set("Content-Security-Policy", policy);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "same-origin");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
  if (process.env.NODE_ENV === "production") {
    res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  }
  return res;
}

/**
 * The live-preview sandbox runs model-written HTML/React. It is only ever framed with
 * sandbox="allow-scripts" (no allow-same-origin), so it has an opaque origin and cannot reach the
 * app's cookies or storage. It needs its own relaxed CSP to load CDN libraries. There is no
 * frame-ancestors / X-Frame-Options: a sandboxed frame's opaque origin never matches 'self', and
 * the page holds no data (it only renders code its framer sends it). Keep in sync with public/_headers (production static assets).
 */
export const SANDBOX_CSP =
  "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; script-src * data: blob: 'unsafe-inline' 'unsafe-eval'; style-src * data: blob: 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; form-action 'none'; base-uri 'none'";

/**
 * MAINTENANCE MODE: the site is taken offline. Every page and API route answers with a
 * 503 "under construction" page. To bring the app back, set MAINTENANCE_MODE=true in the
 * environment (it is off by default).
 */
const MAINTENANCE_MODE = process.env.MAINTENANCE_MODE === "true";

const MAINTENANCE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>ATIL AI · Under construction</title>
<style>
  *{box-sizing:border-box;margin:0}
  html,body{height:100%}
  body{display:flex;align-items:center;justify-content:center;padding:24px;
    background:#F5F1E8;color:#111;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  main{max-width:520px;text-align:center}
  .dot{width:14px;height:14px;border-radius:50%;background:#FF5400;margin:0 auto 28px;
    animation:p 1.6s ease-in-out infinite}
  @keyframes p{50%{transform:scale(1.5);opacity:.5}}
  h1{font-size:clamp(28px,6vw,42px);line-height:1.1;letter-spacing:-.02em;margin-bottom:16px}
  p{font-size:17px;line-height:1.55;color:#4a4740}
  .tag{display:inline-block;margin-top:28px;padding:8px 16px;border:1px solid #111;border-radius:999px;
    font-size:13px;letter-spacing:.04em;text-transform:uppercase}
  @media (prefers-color-scheme:dark){body{background:#141310;color:#F5F1E8}p{color:#b8b3a7}.tag{border-color:#F5F1E8}}
</style>
</head>
<body>
<main>
  <div class="dot"></div>
  <h1>We're building something new</h1>
  <p>ATIL AI is under construction right now. We'll be back soon. Thank you for your patience.</p>
  <span class="tag">ATIL · Under construction</span>
</main>
</body>
</html>`;

function maintenanceResponse() {
  return new NextResponse(MAINTENANCE_HTML, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "86400",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}

export async function middleware(request: NextRequest) {
  if (MAINTENANCE_MODE) return maintenanceResponse();
  const { pathname, search } = request.nextUrl;
  if (pathname === "/sandbox.html") {
    const res = NextResponse.next();
    res.headers.set("Content-Security-Policy", SANDBOX_CSP);
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set("Referrer-Policy", "no-referrer");
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
  const nonce = btoa(crypto.randomUUID());
  const policy = csp(nonce);

  // AUTH_MODE=anonymous: the app is open, no session is required. Login stays available
  // as an option, but nothing redirects to /login and API routes never 401 for guests.
  const anonymous = process.env.AUTH_MODE === "anonymous";

  if (!anonymous && !isPublic(pathname)) {
    let ok = false;
    try {
      ok = !!(await verifyToken(request.cookies.get("atil_session")?.value));
    } catch {
      ok = false; // SESSION_SECRET missing → nobody gets in.
    }
    if (!ok) {
      if (pathname.startsWith("/api/")) {
        return withHeaders(NextResponse.json({ error: "Not signed in." }, { status: 401 }), policy);
      }
      const url = new URL("/login", request.url);
      if (pathname !== "/") url.searchParams.set("next", pathname + search);
      return withHeaders(NextResponse.redirect(url), policy);
    }
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  if (pathname.startsWith("/api/")) res.headers.set("Cache-Control", "no-store");
  return withHeaders(res, policy);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|brand/|fonts/).*)"],
};
