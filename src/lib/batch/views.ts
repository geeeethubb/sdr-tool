/**
 * Read models for the first batch, the workspace header and the rep's own runs (GET /api/runs). Counts always come
 * from stored records.
 */
import type { DB } from "../db";
import type { BatchView, OwnRunsView, WorkspaceView } from "../api-types";
import type { RunStatus } from "../types";
import { facilityCards } from "../read";
import { providerStatusFor } from "./setupStatus";
import { batchRunRows, getBatchRow, runViewFromRow, type RunRow } from "./runs";
import { getActiveTerritory } from "../research/territory";

/** GET /api/runs lists at most this many of the rep's own runs … */
export const OWN_RUNS_LIMIT = 10;
/** … last active (updated) within this many days (a run still queued or running is listed whatever its age). */
export const OWN_RUNS_MAX_AGE_DAYS = 14;
/** How many recent ad-hoc runs are read to pick the newest one per company asked (before the open-run filter). */
const OWN_RUNS_SCAN = 200;
/** Statuses that keep an ad-hoc run listed even when it has a brief: still going, waiting on live research, failed. */
const OWN_RUN_OPEN: readonly RunStatus[] = ["queued", "running", "pending", "failed"];

/**
 * The rep's own "Research a company" runs (batch_id NULL) that Research home cannot show as a brief row yet, so a run
 * the rep left while it was going is still findable on return: runs with no brief yet, and runs that are queued,
 * running, pending (live research needs setup) or failed. Most recently active first (by updated_at, which a retry,
 * a claim and a finish all move), at most OWN_RUNS_LIMIT, active in the last OWN_RUNS_MAX_AGE_DAYS days — so an older
 * run the rep just retried stays listed, at the top. Only the most recently active run per company asked (its label,
 * "Research: Creative Werks — Bartlett, IL") counts, so an attempt a later run of the same company replaced is not
 * listed again. A run whose brief exists and is settled (ready, or waiting on a site choice) is left to the brief
 * rows. Read-only.
 */
export function ownRunsView(db: DB, now: Date = new Date()): OwnRunsView {
  const since = new Date(now.getTime() - OWN_RUNS_MAX_AGE_DAYS * 86_400_000).toISOString();
  const rows = db
    .prepare(
      `SELECT * FROM runs
        WHERE batch_id IS NULL AND kind = 'company_research' AND (updated_at >= ? OR status IN ('queued', 'running'))
        ORDER BY updated_at DESC, id DESC
        LIMIT ?`,
    )
    .all(since, OWN_RUNS_SCAN) as RunRow[];
  const seen = new Set<string>();
  const out: OwnRunsView = [];
  for (const r of rows) {
    const key = r.label.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.output_brief_id && !OWN_RUN_OPEN.includes(r.status)) continue;
    out.push(runViewFromRow(db, r));
    if (out.length >= OWN_RUNS_LIMIT) break;
  }
  return out;
}

/** The first batch with its runs ordered by slot 1..6. */
export function batchView(db: DB): BatchView {
  const b = getBatchRow(db);
  if (!b) throw new Error("The first research batch has not been set up (ensureWorkspace was not called).");
  return {
    id: b.id,
    name: b.name,
    status: b.status,
    launchedAt: b.launched_at,
    finishedAt: b.finished_at,
    runs: batchRunRows(db, b.id).map((r) => runViewFromRow(db, r)),
  };
}

/**
 * Facilities with a callable best route (same rule as facility cards: active route + active phone + not DNC), counting
 * only facilities whose identity is settled: needs-review and linked duplicates are never in callable totals.
 */
export function countCallableFacilities(db: DB): number {
  const ids = (db.prepare(`SELECT id FROM facilities WHERE COALESCE(review_status, 'eligible') = 'eligible'`).all() as { id: string }[]).map((r) => r.id);
  let n = 0;
  for (let i = 0; i < ids.length; i += 400) {
    for (const card of facilityCards(db, ids.slice(i, i + 400)).values()) if (card.callable) n++;
  }
  return n;
}

function count(db: DB, sql: string, ...params: unknown[]): number {
  const r = db.prepare(sql).get(...params) as { n: number } | undefined;
  return Number(r?.n ?? 0);
}

export function workspaceView(db: DB, now: Date = new Date()): WorkspaceView {
  const batch = batchView(db);
  return {
    providers: providerStatusFor(db), // configuration + the last setup problem a live run hit
    batch,
    counts: {
      facilities: count(db, `SELECT COUNT(*) AS n FROM facilities`),
      callableFacilities: countCallableFacilities(db),
      campaigns: count(db, `SELECT COUNT(*) AS n FROM campaigns WHERE status = 'active'`),
      openFollowUps: count(db, `SELECT COUNT(*) AS n FROM follow_ups WHERE status = 'open'`),
      dueFollowUps: count(db, `SELECT COUNT(*) AS n FROM follow_ups WHERE status = 'open' AND due_at <= ?`, now.toISOString()),
      callAttempts: count(db, `SELECT COUNT(*) AS n FROM call_activities`),
    },
    freshWorkspace: batch.launchedAt == null,
    // The active territory, so screens bind their copy to it (decision 5: the name comes from data, never a literal).
    territory: activeTerritory(db),
  };
}

function activeTerritory(db: DB): NonNullable<WorkspaceView["territory"]> {
  const t = getActiveTerritory(db);
  return { id: t.id, name: t.name, zoneCount: t.zones?.length ?? 0 };
}
