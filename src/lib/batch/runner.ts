/**
 * The first research batch runner.
 *
 * launchBatch (idempotent): the first call stamps `launched_at`, sets the batch `running` and queues all six slots
 * (discovery slots carry "Starts after the … brief"). The batch then runs in the background in two phases: company
 * research (slots 1–3) concurrently, and only after all three settle, discovery (slots 4–6), each seeded by its own
 * slot's brief. A later launch never duplicates runs: it is a no-op unless live research is available
 * (ANTHROPIC_API_KEY, or the fixture corpus), in which case it re-runs work that was left pending — no key, or a setup
 * problem since fixed (pending company runs, then pending / saved-only discovery runs) — the Research tab's
 * "Run pending research". Succeeded and failed runs are never touched by a launch (failed runs use retry).
 *
 * resumeBatch: on every workspace/batch read. Stale `running` runs (lease expired or owner process gone) are
 * re-queued, and if any batch run is queued with no runner in this process, the runner continues in phase order.
 * Succeeded runs are never re-run. Ad-hoc runs orphaned by a restart are restarted too.
 *
 * One batch runner per (database, batch) in this process (globalThis guard); runs themselves are additionally
 * protected by the per-run in-process guard and DB lease in runs.ts.
 *
 * On Vercel (docs/vercel/DESIGN.md §2) several instances may each start a runner: correctness comes from the atomic
 * run claims in runs.ts, not from the per-instance map. A runner there is kept alive with next/server `after()`, never
 * waits on a run another instance holds, and starts a phase only while a whole run still fits in the invocation; what
 * is left stays queued for GET /api/cron/runs (every minute) or the next page poll.
 */
import type { DB } from "../db";
import type { BatchView } from "../api-types";
import { audit } from "../repo";
import { getResearchProvider } from "../research/providers";
import { ensureWorkspace } from "./bootstrap";
import {
  awaitRunsIdle,
  batchRunRows,
  getBatchRow,
  getRunRow,
  isActiveStatus,
  isLeaseStale,
  isRunExecutingHere,
  reconcileBlockedDependents,
  reconcileSiteSelections,
  refreshBatchStatus,
  referenceNameFor,
  requeueStale,
  resumeOrphanedRuns,
  runInProcess,
  runTask,
  runTimeoutMs,
  type RunRow,
} from "./runs";
import { batchView } from "./views";
import { fitsInInvocation, keepAlive, onVercel } from "./platform";

type G = typeof globalThis & { __sdrBatchRunners?: Map<string, Promise<void>> };

function runners(): Map<string, Promise<void>> {
  const g = globalThis as G;
  if (!g.__sdrBatchRunners) g.__sdrBatchRunners = new Map();
  return g.__sdrBatchRunners;
}

function runnerKey(db: DB, batchId: string): string {
  return `${db.name}::${batchId}`;
}

export function isBatchRunnerActive(db: DB, batchId: string): boolean {
  return runners().has(runnerKey(db, batchId));
}

/** Resolves once the batch runner and every run task of this database have settled (tests, scripts). */
export async function awaitBatchIdle(db: DB): Promise<void> {
  const prefix = `${db.name}::`;
  for (let i = 0; i < 10_000; i++) {
    const active = [...runners().entries()].filter(([k]) => k.startsWith(prefix)).map(([, p]) => p);
    if (active.length) {
      await Promise.allSettled(active);
      continue;
    }
    await awaitRunsIdle(db);
    const again = [...runners().keys()].some((k) => k.startsWith(prefix));
    if (!again) return;
  }
}

/** Live research (Claude web search) or the fixture corpus is configured. */
function researchAvailable(): boolean {
  try {
    return !!getResearchProvider();
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Launch                                                              */
/* ------------------------------------------------------------------ */

/** Runs a (re)launch should queue. First launch: every defined slot. Later: only work left pending for live research. */
function launchCandidates(runs: RunRow[], firstLaunch: boolean, providerAvailable: boolean): RunRow[] {
  const defined = runs.filter((r) => r.status === "defined");
  if (firstLaunch || !providerAvailable) return defined;
  const phase1 = runs.filter((r) => r.kind === "company_research" && r.status === "pending");
  const phase1Ids = new Set(phase1.map((r) => r.id));
  const phase2 = runs.filter(
    (r) =>
      r.kind === "discovery" &&
      (r.status === "pending" ||
        (r.status === "partial" && (r.provider ?? "none") === "none") ||
        (r.status === "blocked" && !!r.depends_on_run_id && phase1Ids.has(r.depends_on_run_id))),
  );
  return [...defined, ...phase1, ...phase2];
}

/**
 * Launch the first batch (idempotent). Returns the batch view; `status` is "running" while work is in progress.
 */
export function launchBatch(db: DB, now: Date = new Date()): BatchView {
  if (!getBatchRow(db)) ensureWorkspace(db);
  const providerAvailable = researchAvailable();
  const at = now.toISOString();
  db
    .transaction(() => {
      const b = getBatchRow(db);
      if (!b) throw new Error("First batch is missing after workspace setup");
      const runs = batchRunRows(db, b.id);
      const firstLaunch = !b.launched_at;
      const toQueue = launchCandidates(runs, firstLaunch, providerAvailable);
      if (firstLaunch) {
        db.prepare(`UPDATE batches SET launched_at = ?, status = 'running', finished_at = NULL, updated_at = ? WHERE id = ?`).run(at, at, b.id);
      }
      const queuedIds = new Set(toQueue.map((r) => r.id));
      const byId = new Map(runs.map((r) => [r.id, r]));
      const queue = db.prepare(
        `UPDATE runs SET status = 'queued', status_reason = ?, lease_until = NULL, updated_at = ? WHERE id = ? AND status = ?`,
      );
      for (const r of toQueue) {
        const dep = r.depends_on_run_id ? byId.get(r.depends_on_run_id) : undefined;
        const waits = !!dep && (queuedIds.has(dep.id) || dep.status === "defined" || isActiveStatus(dep.status));
        queue.run(waits ? `Starts after the ${referenceNameFor(dep)} brief` : null, at, r.id, r.status);
      }
      if (toQueue.length) {
        refreshBatchStatus(db, b.id, now);
        audit(db, "batch", b.id, firstLaunch ? "launched" : "relaunched", { slots: toQueue.map((r) => r.slot) });
      }
    })
    .immediate();
  resumeBatch(db, now); // starts (or keeps) the background runner for the queued slots
  return batchView(db);
}

/* ------------------------------------------------------------------ */
/* Resume                                                              */
/* ------------------------------------------------------------------ */

export interface ResumeResult {
  /** Batch runs put back in the queue (stale `running`, or `defined` in a launched batch). */
  requeued: string[];
  /** Ad-hoc runs restarted. */
  adHoc: string[];
  runnerStarted: boolean;
}

/**
 * Continue an interrupted batch (safe on every request): stale `running` runs are re-queued and, if queued work has
 * no runner in this process, the runner continues in phase order. Succeeded runs are never re-run.
 */
export function resumeBatch(db: DB, now: Date = new Date()): ResumeResult {
  reconcileSiteSelections(db);
  reconcileBlockedDependents(db);
  const adHoc = resumeOrphanedRuns(db);
  const b = getBatchRow(db);
  if (!b || !b.launched_at) return { requeued: [], adHoc, runnerStarted: false };
  const requeued = requeueBatchStale(db, b.id, now);
  const runnerStarted = ensureRunner(db, b.id);
  if (!runnerStarted && !isBatchRunnerActive(db, b.id)) refreshBatchStatus(db, b.id, now);
  return { requeued, adHoc, runnerStarted };
}

/** Re-queue stale running runs (and never-queued slots) of a launched batch. */
function requeueBatchStale(db: DB, batchId: string, now: Date): string[] {
  const at = now.toISOString();
  const out: string[] = [];
  for (const r of batchRunRows(db, batchId)) {
    if (r.status === "running" && isLeaseStale(db, r)) {
      if (requeueStale(db, r, at)) out.push(r.id);
    } else if (r.status === "defined") {
      const res = db
        .prepare(`UPDATE runs SET status = 'queued', status_reason = NULL, updated_at = ? WHERE id = ? AND status = 'defined'`)
        .run(at, r.id);
      if (res.changes) out.push(r.id);
    }
  }
  return out;
}

/** Start the background runner when the batch has queued work and none is running here. Returns true if started. */
function ensureRunner(db: DB, batchId: string): boolean {
  if (isBatchRunnerActive(db, batchId)) return false;
  const b = getBatchRow(db);
  if (!b || b.id !== batchId || !b.launched_at) return false;
  const hasQueued = batchRunRows(db, batchId).some((r) => r.status === "queued");
  if (!hasQueued) return false;
  const key = runnerKey(db, batchId);
  const map = runners();
  const p: Promise<void> = runBatch(db, batchId)
    .catch((e: unknown) => {
      console.error(`[batch ${batchId}] runner error`, e);
    })
    .finally(() => {
      if (map.get(key) === p) map.delete(key);
    });
  map.set(key, p);
  // On Vercel: keep the invocation that started the runner alive until it settles (no-op locally / outside a request).
  keepAlive(p);
  return true;
}

/* ------------------------------------------------------------------ */
/* Phased execution                                                    */
/* ------------------------------------------------------------------ */

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function runBatch(db: DB, batchId: string): Promise<void> {
  // Yield once so the launching request returns before research starts.
  await sleep(0);
  // On Vercel one invocation lasts at most maxDuration, and two phases of runs do not fit in it: a phase starts only
  // while a whole run still fits (the runner's first phase always does). Otherwise its runs stay queued and the next
  // resume (cron every minute, or a page poll) continues the batch in a fresh invocation.
  const vercel = onVercel();
  const startedAtMs = Date.now();
  let startedPhase = false;
  const roomForPhase = (runs: RunRow[]): boolean => {
    if (!vercel || !runs.length) return true;
    if (startedPhase && !fitsInInvocation(startedAtMs, runTimeoutMs())) return false;
    startedPhase = true;
    return true;
  };
  for (let pass = 0; pass < 20; pass++) {
    requeueBatchStale(db, batchId, new Date());
    // Phase 1: company research (slots 1–3), concurrently. Wait for all of them to settle.
    const companies = batchRunRows(db, batchId).filter((r) => r.kind === "company_research" && isActiveStatus(r.status));
    if (!roomForPhase(companies)) break;
    await Promise.allSettled(companies.map((r) => driveRun(db, r.id)));
    // Vercel: a company run held by another instance is not waited for (driveRun returns); its owner's runner, or the
    // next resume, starts discovery once it settles, so phase order holds.
    if (vercel && batchRunRows(db, batchId).some((r) => r.kind === "company_research" && isActiveStatus(r.status))) break;
    // Phase 2: discovery (slots 4–6), each seeded by its own slot's brief.
    const discoveries = batchRunRows(db, batchId).filter((r) => r.kind === "discovery" && isActiveStatus(r.status));
    if (!roomForPhase(discoveries)) break;
    await Promise.allSettled(discoveries.map((r) => driveRun(db, r.id)));
    // Work queued meanwhile (a retry, a re-queued dependent) gets another pass in phase order.
    const active = batchRunRows(db, batchId).filter((r) => isActiveStatus(r.status));
    if (!active.length) break;
    // Vercel: only runs other instances hold are left; they finish (or go stale and get resumed) without this runner.
    if (vercel && active.every((r) => r.status === "running" && !runTask(db, r.id))) break;
  }
  refreshBatchStatus(db, batchId, new Date());
}

/** Execute a queued run here, or wait for the execution that owns it, until it is no longer active. */
async function driveRun(db: DB, runId: string): Promise<void> {
  for (let i = 0; i < 100_000; i++) {
    const r = getRunRow(db, runId);
    if (!r || !isActiveStatus(r.status)) return;
    const task = runTask(db, runId);
    if (task) {
      await task;
      continue;
    }
    if (r.status === "queued" || isLeaseStale(db, r)) {
      await runInProcess(db, runId);
      const after = getRunRow(db, runId);
      if (after?.status === "queued") {
        console.warn(`[batch] run ${runId} could not be started; leaving it queued`);
        return;
      }
      continue;
    }
    // Vercel: another instance holds a valid lease. Polling would keep this invocation alive for nothing; the owner
    // finishes it, or the lease runs out and a later resume re-claims it.
    if (onVercel() && !isRunExecutingHere(db, runId)) return;
    // Running in another process (valid lease) or via a direct executeRun call here: poll.
    await sleep(isRunExecutingHere(db, runId) ? 100 : 1000);
  }
}
