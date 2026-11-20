/**
 * Route handler helpers. Every API route uses `handle()` so errors map to consistent JSON.
 *
 *   export const GET = handle(async (req) => { const db = appDb(); return json(view); });
 */
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import type { ApiError } from "./api-types";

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ctx = { params: Promise<any> };

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Extra hostnames allowed in the Host header (comma-separated), for someone who deliberately exposes the pilot. */
function allowedHostnames(): Set<string> {
  const extra = (process.env.SDR_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...LOCAL_HOSTNAMES, ...extra]);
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
    if (!allowedHostnames().has(hostname)) return errorJson(403, "This workbench only answers on localhost.", "forbidden");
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

/** Wrap a route handler: rejects non-local/cross-site requests, maps HttpError/ZodError to JSON, hides internal errors. */
export function handle<C extends Ctx = Ctx>(fn: (req: Request, ctx: C) => Promise<Response> | Response) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const blocked = guardRequest(req);
      if (blocked) return blocked;
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof HttpError) return errorJson(e.status, e.message, e.code, e.details);
      if (e instanceof ZodError) return errorJson(400, "Invalid request", "validation", e.issues);
      console.error("[api]", req.method, new URL(req.url).pathname, e);
      return errorJson(500, "Something went wrong on the server. Your saved work is intact.", "internal");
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
 * (e.g. to fast-forward to a callback's due time). Never enabled in normal use.
 */
export function requestNow(req: Request): Date {
  if (process.env.SDR_ALLOW_CLOCK_OVERRIDE === "1") {
    const h = req.headers.get("x-sdr-now");
    if (h) {
      const d = new Date(h);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return new Date();
}
