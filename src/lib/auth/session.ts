/**
 * Shared-password sign-in: password check and the signed session cookie (DESIGN.md §3). Server code only (node:crypto,
 * secrets from process.env); used by src/proxy.ts, src/lib/http.ts handle(), the /api/auth routes and the login page.
 *
 * No `server-only` marker: src/lib/http.ts imports this module, and http.ts is imported by ~10 lib modules whose unit
 * tests run without a server-only shim. Nothing here is reachable from a client component, and no secret is ever
 * returned: only booleans, the signed cookie value, and cookie attributes.
 *
 * Cookie `sdr_session` = `<exp>.<sig>`:
 *   exp  expiry, whole seconds since the epoch (30 days after sign-in)
 *   sig  base64url(HMAC-SHA256(signing key, "sdr_session.v1." + exp)), 43 characters
 * Signing key = HMAC-SHA256 keyed with SDR_SESSION_SECRET (when set) over the password, or, without a secret, an HMAC
 * keyed with SDR_PASSWORD itself. Either way the key depends on the password, so changing SDR_PASSWORD signs everyone
 * out (and so does changing SDR_SESSION_SECRET). With no password configured there is no key and nothing verifies.
 * A blank or whitespace-only SDR_PASSWORD / SDR_SESSION_SECRET counts as unset; any other value is used exactly as
 * given (src/lib/auth/env.ts).
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { sdrPassword, sdrSessionSecret } from "./env";

type Env = Record<string, string | undefined>;

export const SESSION_COOKIE = "sdr_session";
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
/** Server-side pause before answering a wrong password (slows guessing; the same for every failure). */
export const LOGIN_FAILURE_DELAY_MS = 500;
/** Where to go after sign-in when `next` is missing or unsafe. */
export const DEFAULT_NEXT = "/";

const SIG_CONTEXT = "sdr_session.v1.";
const KEY_CONTEXT = "sdr_session.key.v1";
const COOKIE_RE = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/;
/** Allow a little clock skew between instances before treating an expiry as impossibly far ahead. */
const MAX_FUTURE_SKEW_S = 300;

/** The cookie-signing key for the current configuration, or null when no password is configured. */
export function sessionKey(env?: Env): Buffer | null {
  const password = sdrPassword(env);
  if (password === null) return null;
  const secret = sdrSessionSecret(env);
  if (secret !== null) {
    return createHmac("sha256", secret).update(`${KEY_CONTEXT}.secret\0`).update(password, "utf8").digest();
  }
  return createHmac("sha256", password).update(`${KEY_CONTEXT}.password`).digest();
}

function signature(key: Buffer, exp: string): Buffer {
  return createHmac("sha256", key).update(SIG_CONTEXT + exp).digest();
}

/** A fresh signed cookie value that expires SESSION_MAX_AGE_S after `nowMs`. */
export function signSession(key: Buffer, nowMs: number = Date.now()): string {
  const exp = String(Math.floor(nowMs / 1000) + SESSION_MAX_AGE_S);
  return `${exp}.${signature(key, exp).toString("base64url")}`;
}

/**
 * True only for a well-formed, correctly signed, unexpired value. The signature is compared in constant time over
 * two 32-byte digests; a malformed value is rejected before any comparison.
 */
export function verifySession(value: unknown, key: Buffer | null, nowMs: number = Date.now()): boolean {
  if (!key || typeof value !== "string" || value.length > 64) return false;
  const m = COOKIE_RE.exec(value);
  if (!m) return false;
  const [, exp, sig] = m;
  const given = Buffer.from(sig, "base64url");
  const expected = signature(key, exp);
  if (given.length !== expected.length) return false;
  const signed = timingSafeEqual(given, expected);
  const nowS = Math.floor(nowMs / 1000);
  const expS = Number(exp);
  return signed && expS > nowS && expS <= nowS + SESSION_MAX_AGE_S + MAX_FUTURE_SKEW_S;
}

/**
 * Constant-time password check: both sides are hashed to 32-byte SHA-256 digests first, so the comparison never
 * depends on (or leaks) the lengths. Non-string input never matches.
 */
export function passwordMatches(input: unknown, password: string | null): boolean {
  if (password === null || typeof input !== "string") return false;
  const a = createHash("sha256").update(input, "utf8").digest();
  const b = createHash("sha256").update(password, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** Read one cookie from a raw Cookie header (first occurrence wins, as browsers send the most specific first). */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    const raw = part.slice(i + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/** True when the Cookie header carries a valid session for the current configuration. */
export function hasValidSession(cookieHeader: string | null | undefined, env?: Env, nowMs: number = Date.now()): boolean {
  return verifySession(readCookie(cookieHeader, SESSION_COOKIE), sessionKey(env), nowMs);
}

/**
 * Sanitise a post-sign-in destination: only a same-site relative path survives. It must start with exactly one "/"
 * (not "//" or "/\", which browsers read as another host), contain no backslash, control character or whitespace
 * that browsers strip, and resolve to this origin. Anything else (absolute URLs, "javascript:", "//evil.com") becomes
 * DEFAULT_NEXT. /login and /setup are not destinations (they would only bounce back).
 */
export function sanitizeNext(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return DEFAULT_NEXT;
  if (raw[0] !== "/" || raw[1] === "/" || raw[1] === "\\") return DEFAULT_NEXT;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return DEFAULT_NEXT;
  const base = "http://sdr.invalid";
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return DEFAULT_NEXT;
  }
  if (u.origin !== base) return DEFAULT_NEXT;
  if (/^\/(login|setup)(\/|$)/.test(u.pathname)) return DEFAULT_NEXT;
  return raw;
}

/** True when the request arrived over https (directly or behind a proxy that says so) or runs on Vercel. */
export function wantsSecureCookie(req: Request, vercel: boolean): boolean {
  if (vercel) return true;
  try {
    if (new URL(req.url).protocol === "https:") return true;
  } catch {
    /* relative or odd URL: fall through */
  }
  const fwd = req.headers.get("x-forwarded-proto");
  return !!fwd && fwd.split(",")[0].trim().toLowerCase() === "https";
}

export interface SessionCookieAttrs {
  name: string;
  value: string;
  httpOnly: true;
  sameSite: "lax";
  path: "/";
  secure: boolean;
  maxAge: number;
  expires: Date;
}

/** Attributes for the cookie set after a successful sign-in. */
export function sessionCookie(value: string, secure: boolean, nowMs: number = Date.now()): SessionCookieAttrs {
  return {
    name: SESSION_COOKIE,
    value,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: SESSION_MAX_AGE_S,
    expires: new Date(nowMs + SESSION_MAX_AGE_S * 1000),
  };
}

/** Attributes that clear the cookie (sign-out). */
export function clearedSessionCookie(secure: boolean): SessionCookieAttrs {
  return { name: SESSION_COOKIE, value: "", httpOnly: true, sameSite: "lax", path: "/", secure, maxAge: 0, expires: new Date(0) };
}
