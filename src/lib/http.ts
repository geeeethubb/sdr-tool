/**
 * Route handler helpers. Every API route uses `handle()` so errors map to consistent JSON.
 *
 *   export const GET = handle(async (req) => { const db = appDb(); return json(view); });
 */
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import type { ApiError } from "./api-types";
import { authMode, isAuthExemptApiPath, SETUP_REQUIRED_MESSAGE, UNAUTHORIZED_MESSAGE } from "./auth/env";
import { hasValidSession } from "./auth/session";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = "Record") => new HttpError(404, `${what} not found`, "not_found");
export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, "validation", details);
export const conflict = (msg: string) => new HttpError(409, msg, "conflict");

export function json<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function errorJson(status: number, error: string, code?: string, details?: unknown): NextResponse {
  const body: ApiError = { error, code, details };
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * The 500 text for an unexpected error. It must not promise anything about what was saved: the handler does not know
 * what the failed request did (a rep read the old "Your saved work is intact." as "this research was saved").
 */
export const INTERNAL_ERROR_MESSAGE = "Something went wrong on the server, so this may not have finished. Reload the page to see the current state.";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ctx = { params: Promise<any> };

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Vercel's system variables naming this deployment's hosts (hostnames without a scheme, per Vercel's docs). */
const VERCEL_HOST_VARS = ["VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"] as const;

/** Hostname from a Vercel host variable; tolerates a stray scheme, port or path. "" when unusable. */
function hostnameOf(value: string | undefined): string {
  const v = (value ?? "").trim().toLowerCase();
  if (!v) return "";
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(v) ? v : `http://${v}`).hostname;
  } catch {
    return "";
  }
}

/**
 * Hostnames allowed in the Host header: localhost, the extra names in SDR_ALLOWED_HOSTS (comma-separated, for
 * someone who deliberately exposes the pilot or adds a custom domain) and, on Vercel, the deployment's own hosts.
 */
export function allowedHostnames(): Set<string> {
  const extra = (process.env.SDR_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const vercel = VERCEL_HOST_VARS.map((k) => hostnameOf(process.env[k])).filter(Boolean);
  return new Set([...LOCAL_HOSTNAMES, ...extra, ...vercel]);
}

/**
 * Single-user local pilot: answer only requests addressed to this machine (defeats DNS rebinding) and refuse
 * cross-site writes (CSRF via text/plain or multipart "simple" requests). Requests without Host/Origin headers
 * (server-side tests, scripts) pass.
 */
export function guardRequest(req: Request): Response | null {
  const host = req.headers.get("host");
  if (host) {
    let hostname = "";
    try {
      hostname = new URL(`http://${host}`).hostname.toLowerCase();
    } catch {
      hostname = "";
    }
    if (!allowedHostnames().has(hostname)) return errorJson(403, "This workbench only answers on its configured hosts.", "forbidden");
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    const site = req.headers.get("sec-fetch-site");
    const origin = req.headers.get("origin");
    let originHost = "";
    if (origin) {
      try {
        originHost = new URL(origin).host; // "null" (opaque origin) throws -> treated as cross-site
      } catch {
        originHost = "";
      }
    }
    if ((site && site !== "same-origin" && site !== "none") || (origin && originHost !== host)) {
      return errorJson(403, "Cross-site request blocked.", "forbidden");
    }
  }
  return null;
}

/**
 * Sign-in re-check for an API request (defence in depth behind src/proxy.ts; DESIGN.md §3). Null when the request may
 * proceed: no password configured locally, a path under /api/auth/ or /api/cron/ (those routes check for themselves),
 * or a valid `sdr_session` cookie. Otherwise 401 `unauthorized`, or 503 `setup_required` on Vercel without a password.
 */
export function authFailure(req: Request): Response | null {
  const mode = authMode();
  if (mode === "open") return null;
  let pathname = "";
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    pathname = "";
  }
  if (isAuthExemptApiPath(pathname)) return null;
  if (mode === "setup_required") return errorJson(503, SETUP_REQUIRED_MESSAGE, "setup_required");
  if (hasValidSession(req.headers.get("cookie"))) return null;
  return errorJson(401, UNAUTHORIZED_MESSAGE, "unauthorized");
}

/**
 * Wrap a route handler: rejects non-local/cross-site requests and (when a password is configured) requests without a
 * valid session, maps HttpError/ZodError to JSON, hides internal errors.
 */
export function handle<C extends Ctx = Ctx>(fn: (req: Request, ctx: C) => Promise<Response> | Response) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const blocked = guardRequest(req) ?? authFailure(req);
      if (blocked) return blocked;
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof HttpError) return errorJson(e.status, e.message, e.code, e.details);
      if (e instanceof ZodError) return errorJson(400, "Invalid request", "validation", e.issues);
      console.error("[api]", req.method, new URL(req.url).pathname, e);
      return errorJson(500, INTERNAL_ERROR_MESSAGE, "internal");
    }
  };
}

/** Parse and validate a JSON body. */
export async function readJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest("Request body must be JSON");
  }
  return schema.parse(body);
}

/**
 * Current time for a request. Tests may set `x-sdr-now: <ISO>` when SDR_ALLOW_CLOCK_OVERRIDE=1
 * (e.g. to fast-forward to a callback's due time). Never enabled in normal use, and ignored on Vercel (VERCEL set):
 * a deployed app must never let a request header move its clock.
 */
export function requestNow(req: Request): Date {
  if (process.env.SDR_ALLOW_CLOCK_OVERRIDE === "1" && !process.env.VERCEL) {
    const h = req.headers.get("x-sdr-now");
    if (h) {
      const d = new Date(h);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return new Date();
}
