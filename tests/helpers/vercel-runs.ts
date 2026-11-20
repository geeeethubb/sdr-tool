/**
 * Shared fixtures for the Vercel run tests (tests/vercel-runs*.test.ts, tests/vercel-cron.test.ts): temp database
 * files only (never ./data), rows written directly so each test sets up exactly the run states it needs.
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DB } from "../../src/lib/db";
import { claimRunRow, getRunRow } from "../../src/lib/batch/runs";
import { firstBatchRunId } from "../../src/lib/batch/bootstrap";
import { setSetting } from "../../src/lib/repo";

export const LONG_AGO = "2000-01-01T00:00:00.000Z";

export function tempDbFile(label = "vercel"): string {
  return path.join(os.tmpdir(), `sdr-test-${label}-${crypto.randomUUID()}.sqlite`);
}

export function removeDbFiles(file: string): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) fs.rmSync(f, { force: true });
}

/** A pid that belonged to a process which has exited (pid liveness says "gone"). */
let deadPidCache: number | null = null;
export function deadPid(): number {
  if (deadPidCache == null) {
    const r = spawnSync(process.execPath, ["-e", ""], { stdio: "ignore" });
    if (!r.pid) throw new Error("could not spawn a short-lived process");
    deadPidCache = r.pid;
  }
  return deadPidCache;
}

export function insertBrief(db: DB, runId: string | null, provenance: "live" | "saved" | "fixture" = "live"): string {
  const id = `brief_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
     VALUES (?, ?, NULL, NULL, 'q', 'ready', ?, ?, '{}', ?, ?)`,
  ).run(id, runId, provenance, now, now, now);
  return id;
}

export function insertSearch(db: DB, runId: string | null, briefId: string | null, count = 2): string {
  const id = `search_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO saved_searches (id, run_id, name, query_text, input_kind, reference_brief_id, reference_org_id, criteria_json, territory_id,
       territory_snapshot_json, status, provenance, is_demo, result_count, searched_summary, executed_at, created_at, updated_at)
     VALUES (?, ?, 'n', 'q', 'reference_brief', ?, NULL, '{}', NULL, NULL, 'succeeded', 'live', 0, ?, NULL, ?, ?, ?)`,
  ).run(id, runId, briefId, count, now, now, now);
  return id;
}

/** Mark the first batch launched with every slot queued (as launchBatch would, without starting a runner). */
export function queueFirstBatch(db: DB, at = new Date().toISOString()): void {
  db.prepare(`UPDATE batches SET launched_at = ?, status = 'running', finished_at = NULL, updated_at = ? WHERE kind = 'first_batch'`).run(at, at);
  db.prepare(`UPDATE runs SET status = 'queued', updated_at = ? WHERE batch_id IS NOT NULL AND status = 'defined'`).run(at);
}

/** Another instance holds this run: running, a valid lease, an owner whose pid does not exist on this machine. */
export function holdElsewhere(db: DB, runId: string, leaseMsFromNow = 2 * 60_000): void {
  const row = getRunRow(db, runId)!;
  const at = new Date().toISOString();
  db.transaction(() => claimRunRow(db, row, at)).immediate();
  db.prepare(`UPDATE runs SET lease_until = ? WHERE id = ?`).run(new Date(Date.now() + leaseMsFromNow).toISOString(), runId);
  setSetting(db, `run_lease_owner:${runId}`, { pid: deadPid(), bootId: "boot_other_instance", at });
}

/**
 * Simulate an instance that claimed the run (a new attempt) and was then stopped before it finished: the run stays
 * `running` with an open attempt and a lease that has run out.
 */
export function interruptedClaim(db: DB, runId: string): void {
  const row = getRunRow(db, runId)!;
  const at = new Date().toISOString();
  const claimed = db.transaction(() => claimRunRow(db, row, at)).immediate();
  if (!claimed) throw new Error(`could not claim ${runId} (status ${row.status})`);
  db.prepare(`UPDATE runs SET lease_until = ? WHERE id = ?`).run(LONG_AGO, runId);
  setSetting(db, `run_lease_owner:${runId}`, { pid: deadPid(), bootId: "boot_stopped_instance", at });
}

/** Mark a batch company slot succeeded with a brief that can seed discovery (as another instance would have). */
export function finishCompanySlotElsewhere(db: DB, slot: number): string {
  const id = firstBatchRunId(slot);
  const brief = insertBrief(db, id);
  const at = new Date().toISOString();
  db.prepare(
    `UPDATE runs SET status = 'succeeded', output_brief_id = ?, provider = 'fixture', mode = 'fixture', lease_until = NULL, finished_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(brief, at, at, id);
  db.prepare(`UPDATE run_attempts SET status = 'succeeded', finished_at = ? WHERE run_id = ? AND finished_at IS NULL`).run(at, id);
  const updatedAt = (db.prepare(`SELECT updated_at FROM briefs WHERE id = ?`).get(brief) as { updated_at: string }).updated_at;
  setSetting(db, `run_sufficiency:${id}`, { briefId: brief, sufficientForDiscovery: true, briefUpdatedAt: updatedAt, status: "succeeded", at });
  return brief;
}

export function attemptsOf(db: DB, runId: string): { attempt_no: number; status: string; error: string | null; finished_at: string | null }[] {
  return db.prepare(`SELECT attempt_no, status, error, finished_at FROM run_attempts WHERE run_id = ? ORDER BY attempt_no`).all(runId) as {
    attempt_no: number;
    status: string;
    error: string | null;
    finished_at: string | null;
  }[];
}
