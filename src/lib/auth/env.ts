/**
 * Sign-in configuration read from the environment (DESIGN.md §3). Runs on the server only; it returns booleans and
 * modes, never a secret.
 *
 * No `server-only` marker and no node:crypto here on purpose: the root layout imports `passwordConfigured()` to show
 * the header's "Sign out" item, and the browser test harness (tests/browser-harness.ts) bundles that layout for the
 * browser, where `process` does not exist (so everything below reads as "not configured").
 *
 *   open            no SDR_PASSWORD and not on Vercel: the local pilot, open exactly as before
 *   password        SDR_PASSWORD set: every page and API needs the signed session cookie
 *   setup_required  on Vercel without SDR_PASSWORD: fail closed (pages show /setup, APIs answer 503)
 */
export type AuthMode = "open" | "password" | "setup_required";

type Env = Record<string, string | undefined>;

function readEnv(env?: Env): Env {
  if (env) return env;
  return typeof process !== "undefined" && process.env ? (process.env as Env) : {};
}

/** The shared password, or null when unset or empty. */
export function sdrPassword(env?: Env): string | null {
  const v = readEnv(env).SDR_PASSWORD;
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** True when a sign-in password is configured. */
export function passwordConfigured(env?: Env): boolean {
  return sdrPassword(env) !== null;
}

/**
 * True on a Vercel deployment (Vercel sets VERCEL=1). Any non-empty value counts, like the rest of src (hosting,
 * storage, runs, clock override), so the gate fails closed whenever VERCEL is set at all; empty means not set.
 */
export function onVercel(env?: Env): boolean {
  return (readEnv(env).VERCEL ?? "") !== "";
}

export function authMode(env?: Env): AuthMode {
  if (passwordConfigured(env)) return "password";
  return onVercel(env) ? "setup_required" : "open";
}

/** Paths under these prefixes are never gated: sign-in itself, and Vercel Cron (which checks CRON_SECRET itself). */
export const AUTH_EXEMPT_API_PREFIXES = ["/api/auth/", "/api/cron/"] as const;

export function isAuthExemptApiPath(pathname: string): boolean {
  return AUTH_EXEMPT_API_PREFIXES.some((p) => pathname.startsWith(p));
}

export const UNAUTHORIZED_MESSAGE = "Sign in to continue.";
export const SETUP_REQUIRED_MESSAGE =
  "This workbench is locked until a sign-in password is set: add SDR_PASSWORD in Project → Settings → Environment Variables, then redeploy.";
