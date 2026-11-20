/**
 * Scheduled resume of research runs: GET /api/cron/runs (docs/vercel/DESIGN.md §2).
 *
 * Vercel Cron calls the route every minute (vercel.json) on the production deployment with
 * `Authorization: Bearer <CRON_SECRET>`. Each call does what a Research page poll does — resumeBatch: reconcile site
 * choices and blocked dependents, re-start orphaned ad-hoc runs, re-queue stale batch runs and continue the batch
 * runner — so runs whose invocation ended (maxDuration, an instance stopped) continue without anyone having the page
 * open. Overlapping or duplicate cron calls are safe: every claim is an atomic conditional UPDATE (runs.ts), so a run
 * is executed by exactly one caller. The response carries counts only.
 */
import crypto from "node:crypto";
import type { DB } from "../db";
import { resumeBatch } from "./runner";
import type { Env } from "./platform";

export type CronAuth =
  | { ok: true }
  | { ok: false; status: 401; code: "unauthorized"; error: string }
  | { ok: false; status: 503; code: "setup_required"; error: string };

export const CRON_SETUP_MESSAGE =
  "Scheduled run resumes are not set up: CRON_SECRET is missing. Add it in the Vercel project (Settings → Environment Variables), then redeploy.";
export const CRON_UNAUTHORIZED_MESSAGE = "This endpoint is for the scheduled job only.";

/**
 * Check the cron request's Authorization header against CRON_SECRET: unset (or blank) → 503 setup_required; missing,
 * malformed or wrong → 401 unauthorized. The comparison is constant-time (SHA-256 of both sides, timingSafeEqual), so
 * neither the secret's content nor its length leaks through timing. Never logs or returns the secret.
 */
export function checkCronAuth(authorization: string | null | undefined, env: Env = process.env): CronAuth {
  const secret = (env.CRON_SECRET ?? "").trim();
  if (!secret) return { ok: false, status: 503, code: "setup_required", error: CRON_SETUP_MESSAGE };
  const m = /^Bearer\s+(.+)$/i.exec((authorization ?? "").trim());
  const token = m ? m[1].trim() : "";
  // Always compare (also for a missing token), so a missing header takes as long as a wrong one.
  const same = constantTimeEqual(token, secret);
  if (!m || !same) return { ok: false, status: 401, code: "unauthorized", error: CRON_UNAUTHORIZED_MESSAGE };
  return { ok: true };
}

function constantTimeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a, "utf8").digest();
  const hb = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(ha, hb);
}

export interface CronRunsSummary {
  ok: true;
  /** Batch runs put back in the queue (stale `running`, or never-queued slots of a launched batch). */
  requeued: number;
  /** Ad-hoc runs (re)started by this call. */
  started: number;
  /** Whether this call started the first-batch runner (false when nothing was queued or a runner is already here). */
  batchRunnerStarted: boolean;
  /** Runs still queued / running after this call (any instance). */
  queued: number;
  running: number;
}

/** Resume what a page poll would resume, and report counts. Runs it starts are kept alive with after() on Vercel. */
export function cronResume(db: DB, now: Date = new Date()): CronRunsSummary {
  const res = resumeBatch(db, now);
  const counts = db.prepare(`SELECT status, COUNT(*) AS n FROM runs WHERE status IN ('queued', 'running') GROUP BY status`).all() as {
    status: string;
    n: number;
  }[];
  const count = (s: string) => Number(counts.find((c) => c.status === s)?.n ?? 0);
  const summary: CronRunsSummary = {
    ok: true,
    requeued: res.requeued.length,
    started: res.adHoc.length,
    batchRunnerStarted: res.runnerStarted,
    queued: count("queued"),
    running: count("running"),
  };
  if (summary.requeued || summary.started || summary.batchRunnerStarted) {
    console.log(
      `[cron] resumed runs: requeued ${summary.requeued}, started ${summary.started}, batch runner ${summary.batchRunnerStarted ? "started" : "not started"}`,
    );
  }
  return summary;
}
