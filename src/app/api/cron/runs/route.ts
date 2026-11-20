/**
 * GET /api/cron/runs -> CronRunsSummary. Called by Vercel Cron every minute (vercel.json), docs/vercel/DESIGN.md §2.
 *
 * Requires `Authorization: Bearer <CRON_SECRET>` (constant-time compare): missing or wrong → 401
 * {error, code:"unauthorized"}; CRON_SECRET unset → 503 {error, code:"setup_required"}. Then resumes stale / orphaned
 * research runs and the first-batch runner, and returns counts only (never a secret).
 *
 * Not behind the sign-in session: the proxy matcher excludes /api/cron/* and handle() skips its session check for
 * paths under /api/cron/ (the AUTH contract); handle()'s host and cross-site checks still apply. Overlapping cron calls
 * are safe because run claims are atomic in the database (src/lib/batch/runs.ts).
 */
import { appDb } from "@/lib/server";
import { errorJson, handle, json, requestNow } from "@/lib/http";
import { checkCronAuth, cronResume, type CronRunsSummary } from "@/lib/batch/cron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: runs started here are kept alive with after() for up to this many seconds (Pro maximum).
export const maxDuration = 800;

export const GET = handle(async (req) => {
  const auth = checkCronAuth(req.headers.get("authorization"));
  if (!auth.ok) return errorJson(auth.status, auth.error, auth.code);
  const db = appDb();
  return json<CronRunsSummary>(cronResume(db, requestNow(req)));
});
