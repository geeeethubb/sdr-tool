/**
 * Sign-in gate (Next 16 Proxy, Node runtime; DESIGN.md §3). Optimistic, cookie-only check of the signed
 * `sdr_session` cookie; src/lib/http.ts handle() re-verifies every API request behind it.
 *
 *   no SDR_PASSWORD, not on Vercel   everything open, exactly as before
 *   SDR_PASSWORD set                 no valid session: /api/* -> 401 {error, code:"unauthorized"},
 *                                    pages -> 307 /login?next=<same-site path + query>
 *   on Vercel without SDR_PASSWORD   fail closed: /api/* -> 503 {error, code:"setup_required"}, pages -> /setup
 *
 * The matcher skips static assets (_next/static, _next/image, icon.svg, logo*.svg, favicon.ico, robots.txt), /login,
 * /setup, /api/auth/* and /api/cron/* (Vercel Cron checks CRON_SECRET in its own route). The same list is applied
 * again in code (isPublicPath), so the decision never depends on the matcher alone.
 */
import { NextResponse, type NextRequest } from "next/server";
import { gateDecision } from "@/lib/auth/gate";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const decision = gateDecision({ pathname, search, cookieHeader: request.headers.get("cookie") });
  if (decision.action === "next") return NextResponse.next();
  if (decision.action === "redirect") return NextResponse.redirect(new URL(decision.location, request.url), 307);
  return NextResponse.json(decision.body, { status: decision.status, headers: { "Cache-Control": "no-store" } });
}

export const config = {
  matcher: ["/((?!_next/static/|_next/image(?:/|$)|icon\\.svg$|logo[^/]*\\.svg$|favicon\\.ico$|robots\\.txt$|login(?:/|$)|setup(?:/|$)|api/auth/|api/cron/).*)"],
};
