/**
 * Sign-in configuration read from the environment (DESIGN.md §3). Runs on the server only; it returns booleans and
 * modes, never a secret.
 *
 * No `server-only` marker and no node:crypto here on purpose: the root layout imports `passwordConfigured()` to show
 * the header's "Sign out" item, and the browser test harness (tests/browser-harness.ts) bundles that layout for the
 * browser, where `process` does not exist (so everything below reads as "not configured").
 *
 *   open            no SDR_PASSWORD and no hosting signal: the local pilot, open exactly as before
 *   password        SDR_PASSWORD set: every page and API needs the signed session cookie
 *   setup_required  a hosting signal without SDR_PASSWORD: fail closed (pages show /setup, APIs answer 503)
 *
 * Secrets (SDR_PASSWORD, SDR_SESSION_SECRET): a value that is blank after trimming (empty, spaces, tabs, line breaks)
 * counts as unset, as CRON_SECRET does. Any other value is used exactly as the server receives it, never trimmed:
 * spaces at either end or inside a password are part of it. "As received" matters for .env.local: Next's .env loader
 * drops an unquoted value's edge spaces, reads `#` as a comment and expands `$NAME` before this code sees the value,
 * so the docs say to write it in double quotes without `$`, `\` or `"` (tests/auth-env-file.test.ts).
 *
 * Hosting signals (any non-empty value counts, even "0" or spaces, so the gate fails closed):
 *   VERCEL, VERCEL_ENV, VERCEL_URL, VERCEL_BRANCH_URL, VERCEL_PROJECT_PRODUCTION_URL
 *                        a Vercel deployment (the system variables the app reads), even if some are not exposed
 *   TURSO_DATABASE_URL   a shared remote database, wherever the server runs: never open without a password
 */
export type AuthMode = "open" | "password" | "setup_required";

type Env = Record<string, string | undefined>;

function readEnv(env?: Env): Env {
  if (env) return env;
  return typeof process !== "undefined" && process.env ? (process.env as Env) : {};
}

/** A secret's value as given, or null when unset or blank after trimming (the value itself is never trimmed). */
function secretValue(v: string | undefined): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

/** Any non-empty value (no trimming: a stray space still counts, so a hosting signal fails closed). */
function isSet(v: string | undefined): boolean {
  return typeof v === "string" && v !== "";
}

/** The shared password exactly as given, or null when unset, empty or whitespace-only. */
export function sdrPassword(env?: Env): string | null {
  return secretValue(readEnv(env).SDR_PASSWORD);
}

/** The cookie-signing secret exactly as given, or null when unset, empty or whitespace-only. */
export function sdrSessionSecret(env?: Env): string | null {
  return secretValue(readEnv(env).SDR_SESSION_SECRET);
}

/** True when a sign-in password is configured. */
export function passwordConfigured(env?: Env): boolean {
  return sdrPassword(env) !== null;
}

/**
 * Vercel's system variables that mark a deployment: the ones the app reads (here and in src/lib/http.ts's host
 * allowlist), which Vercel sets itself. Any one is enough.
 */
export const VERCEL_SIGNALS = ["VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"] as const;

/**
 * True on a Vercel deployment: any of VERCEL_SIGNALS is non-empty. Used by the gate, the setup text and
 * the sign-in routes (Secure cookie). The run platform (src/lib/batch/platform.ts), storage (src/lib/db) and the
 * provider setup wording (src/lib/hosting.ts) keep their own VERCEL-only checks: they pick limits and wording, not
 * who may get in.
 */
export function onVercel(env?: Env): boolean {
  const e = readEnv(env);
  return VERCEL_SIGNALS.some((k) => isSet(e[k]));
}

/** True when the app uses a shared remote database (TURSO_DATABASE_URL non-empty), on Vercel or on this computer. */
export function sharedDatabase(env?: Env): boolean {
  return isSet(readEnv(env).TURSO_DATABASE_URL);
}

/** True when the app must not run open: on Vercel, or on a shared Turso database. */
export function passwordRequired(env?: Env): boolean {
  return onVercel(env) || sharedDatabase(env);
}

export function authMode(env?: Env): AuthMode {
  if (passwordConfigured(env)) return "password";
  return passwordRequired(env) ? "setup_required" : "open";
}

/**
 * Where a missing password has to be added:
 *   "vercel"  a Vercel signal is present: the project's Environment Variables, then redeploy.
 *   "either"  no Vercel signal (in practice only TURSO_DATABASE_URL, the one other reason to require a password). The
 *             server cannot tell this computer (.env.local, then restart the app) from a Vercel deployment that does
 *             not expose Vercel's system variables, so the text names both places.
 */
export type SetupPlace = "vercel" | "either";

export function setupPlace(env?: Env): SetupPlace {
  return onVercel(env) ? "vercel" : "either";
}

/** Paths under these prefixes are never gated: sign-in itself, and Vercel Cron (which checks CRON_SECRET itself). */
export const AUTH_EXEMPT_API_PREFIXES = ["/api/auth/", "/api/cron/"] as const;

export function isAuthExemptApiPath(pathname: string): boolean {
  return AUTH_EXEMPT_API_PREFIXES.some((p) => pathname.startsWith(p));
}

export const UNAUTHORIZED_MESSAGE = "Sign in to continue.";

/** The 503 `setup_required` text on Vercel. */
export const SETUP_REQUIRED_MESSAGE_VERCEL =
  "This workbench is locked until a sign-in password is set: add SDR_PASSWORD in Project → Settings → Environment Variables, then redeploy.";

/**
 * The 503 `setup_required` text when only TURSO_DATABASE_URL requires a password: this computer or a Vercel deployment
 * without its system variables (see setupPlace), so both places.
 */
export const SETUP_REQUIRED_MESSAGE_TURSO =
  "This workbench uses a shared Turso database (TURSO_DATABASE_URL), so it is locked until a sign-in password is set: add SDR_PASSWORD (on this computer to .env.local, then restart the app; on Vercel in Project → Settings → Environment Variables, then redeploy).";

/** The 503 `setup_required` text for where this server runs. Names only, never a value. */
export function setupRequiredMessage(env?: Env): string {
  return setupPlace(env) === "vercel" ? SETUP_REQUIRED_MESSAGE_VERCEL : SETUP_REQUIRED_MESSAGE_TURSO;
}

/**
 * The same notice for callers that do not pass the environment (src/lib/http.ts authFailure, POST /api/auth/login):
 * correct in both places, whatever the reason. The proxy answers first for every gated API and uses
 * setupRequiredMessage().
 */
export const SETUP_REQUIRED_MESSAGE =
  "This workbench is locked until a sign-in password is set: add SDR_PASSWORD (on Vercel in Project → Settings → Environment Variables, then redeploy; on this computer to .env.local, then restart the app).";
