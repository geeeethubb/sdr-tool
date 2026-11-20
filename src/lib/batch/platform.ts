/**
 * Where background research runs execute, and the limits that follow from it (docs/vercel/DESIGN.md §2).
 *
 * Locally (no VERCEL) the app is one long-lived Node process: runs execute in the background of that process, with
 * the defaults in runs.ts (15 min budget, 10 min leases with pid liveness) — unchanged.
 *
 * On Vercel (VERCEL set) every request is a function invocation of at most `maxDuration` (800 s on Pro, exported by
 * every route that starts or resumes runs). A run started by a request is kept alive after the response with
 * next/server `after()` (Vercel's waitUntil); a run whose invocation ended anyway is resumed by the cron route
 * (GET /api/cron/runs, every minute) or the next page poll, through database leases and atomic claims — never through
 * the per-instance maps, which other instances cannot see.
 */
import { after } from "next/server";

/** Environment variables as read here (process.env, or a plain object in tests). */
export type Env = Record<string, string | undefined>;

/** True on Vercel (system variable VERCEL, set at build and run time). */
export function onVercel(env: Env = process.env): boolean {
  return !!env.VERCEL;
}

/** The `maxDuration` every run-starting route exports (seconds; Vercel Pro's maximum with Fluid compute). */
export const VERCEL_MAX_DURATION_S = 800;
/** Time kept free after a run's hard limit for saving its results before the invocation ends. */
export const VERCEL_SAVE_MARGIN_MS = 60_000;

/**
 * Keep the platform working on `p` after the response is sent. On Vercel this registers the promise with next/server
 * `after()`, which extends the invocation (up to maxDuration) until it settles. `after()` throws outside a request
 * scope (tests, scripts, a timer callback): nothing to extend there, so the error is ignored.
 *
 * Locally nothing is registered: the process outlives the request anyway, and `next start` waits for every pending
 * `after()` promise when it shuts down (Ctrl+C would hang until research finished). Local behaviour stays as before.
 * The promise must never reject (runInProcess and the batch runner catch their own errors).
 */
export function keepAlive(p: Promise<unknown>, env: Env = process.env): boolean {
  if (!onVercel(env)) return false;
  try {
    after(p);
    return true;
  } catch {
    return false; // outside a request scope
  }
}

/**
 * On Vercel: whether a full run (its hard limit plus the save margin) still fits in an invocation that has been busy
 * since `startedAtMs`. Work that does not fit is left queued for the next resume (cron or page poll), which starts it
 * in a fresh invocation instead of letting the platform cut it off half-way.
 */
export function fitsInInvocation(startedAtMs: number, runLimitMs: number, nowMs: number = Date.now()): boolean {
  return nowMs - startedAtMs + runLimitMs + VERCEL_SAVE_MARGIN_MS <= VERCEL_MAX_DURATION_S * 1000;
}
