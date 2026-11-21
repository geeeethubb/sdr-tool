/**
 * The sign-in gate's decision for one request (DESIGN.md §3), kept pure so it can be tested table-driven without
 * Next. src/proxy.ts turns the decision into a response; src/lib/http.ts handle() re-checks API requests.
 *
 * Optimistic and cookie-only: no database access. Public paths (static assets, /login, /setup, /api/auth/*,
 * /api/cron/*) always pass; they mirror the proxy matcher, which skips them before this runs.
 */
import { authMode, isAuthExemptApiPath, setupRequiredMessage, UNAUTHORIZED_MESSAGE } from "./env";
import { hasValidSession, sanitizeNext } from "./session";

type Env = Record<string, string | undefined>;

export type GateDecision =
  | { action: "next" }
  | { action: "redirect"; location: string }
  | { action: "json"; status: 401 | 503; body: { error: string; code: "unauthorized" | "setup_required" } };

/** Root-level files served from public/ or src/app (icon.svg). Anything else at the root is a page. */
const PUBLIC_FILES = /^\/(icon\.svg|logo[^/]*\.svg|favicon\.ico|robots\.txt)$/;

/** Paths the gate never applies to. Keep in step with `config.matcher` in src/proxy.ts (tests check both). */
export function isPublicPath(pathname: string): boolean {
  if (pathname.startsWith("/_next/static/") || pathname === "/_next/image" || pathname.startsWith("/_next/image/")) return true;
  if (PUBLIC_FILES.test(pathname)) return true;
  if (/^\/(login|setup)(\/|$)/.test(pathname)) return true;
  return isAuthExemptApiPath(pathname);
}

export function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

/** Where an unauthenticated page request goes: /login with the original path + query as a sanitised `next`. */
export function loginLocation(pathname: string, search: string): string {
  return `/login?next=${encodeURIComponent(sanitizeNext(`${pathname}${search}`))}`;
}

export function gateDecision(input: { pathname: string; search?: string; cookieHeader?: string | null; env?: Env; nowMs?: number }): GateDecision {
  const { pathname, search = "", cookieHeader = null, env, nowMs } = input;
  if (isPublicPath(pathname)) return { action: "next" };
  const mode = authMode(env);
  if (mode === "open") return { action: "next" };
  const api = isApiPath(pathname);
  if (mode === "setup_required") {
    return api
      ? { action: "json", status: 503, body: { error: setupRequiredMessage(env), code: "setup_required" } }
      : { action: "redirect", location: "/setup" };
  }
  if (hasValidSession(cookieHeader, env, nowMs)) return { action: "next" };
  return api
    ? { action: "json", status: 401, body: { error: UNAUTHORIZED_MESSAGE, code: "unauthorized" } }
    : { action: "redirect", location: loginLocation(pathname, search) };
}
