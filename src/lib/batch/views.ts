/**
 * Read models for the first batch and the workspace header. Counts always come from stored records.
 */
import type { DB } from "../db";
import type { BatchView, WorkspaceView } from "../api-types";
import { facilityCards } from "../read";
import { providerStatusFor } from "./setupStatus";
import { batchRunRows, getBatchRow, runViewFromRow } from "./runs";
import { getActiveTerritory } from "../research/territory";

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
