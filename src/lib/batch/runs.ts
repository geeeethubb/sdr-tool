/**
 * Run lifecycle shared by the first batch and ad-hoc research/discovery.
 *
 * Lifecycle: defined (batch slot, never launched) | queued -> running -> succeeded | partial | pending | blocked |
 * failed | needs_selection. Every attempt gets a `run_attempts` row; the run row keeps the latest status and the
 * outputs it produced.
 *
 * Execution safety
 * - In-process guard: one Promise per (database, run) in a globalThis map, so concurrent requests share one execution.
 * - DB lease: a running run holds `lease_until = now + 10 min`, renewed every minute while it executes (a failed
 *   renewal is tried again on the next tick; only a closed database stops the renewals). The owner
 *   (pid + per-process boot id) is stored in settings `run_lease_owner:<runId>`; a running run whose lease expired, or
 *   whose owner process is gone, is stale and may be re-claimed (resume after a crash/restart).
 * - Leases always use the real clock; the `now` passed in (tests, `x-sdr-now`) only stamps started/finished times and
 *   the research context.
 * - Claims are atomic in the database: a conditional UPDATE that matches only the row as it was read (status, attempt,
 *   lease), checked with `changes === 1`, so two processes or instances never execute the same attempt.
 *
 * On Vercel (VERCEL set; docs/vercel/DESIGN.md §2, platform.ts): pids are per instance, so a lease is stale only when
 * `lease_until` passed (3 min, renewed every 30 s) or this instance claimed it and no longer runs it; a run's budget is
 * at most 700 s (SDR_RUN_TIMEOUT_MS still wins); runs started by a request are kept alive with next/server `after()`;
 * queued runs nobody started are picked up after 90 s (cron or page poll); and a run interrupted
 * MAX_INTERRUPTED_ATTEMPTS times in a row ends `failed` instead of being resumed forever. The in-process maps below stay
 * as per-instance optimisations only.
 *
 * Outputs are never lost: a thrown error marks the run failed but keeps any previously attached brief/search
 * (`COALESCE(new, old)`), so saved research stays visible and retry is offered.
 *
 * Discovery sufficiency: a company run's `sufficientForDiscovery` is stored in settings
 * `run_sufficiency:<runId>` = { briefId, sufficientForDiscovery, status, at }. A dependent discovery run is blocked
 * when the dependency has no brief yet, is still running, needs a site choice, or reported its current brief
 * insufficient. When the dependency later produces a usable brief, blocked dependents are re-queued automatically.
 *
 * Research provider: `getResearchProvider()` — Claude web search when ANTHROPIC_API_KEY is set, the labeled fixture
 * corpus with SEARCH_PROVIDER=fixture, else null (runs stay pending: Setup needed). Setup problems a live job hits
 * (rejected key, denied access, web search off, unknown model) are recorded in settings `research_last_setup_error`
 * (see setupStatus.ts) and end the run `pending`; transient failures end it `failed` (Retry).
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { RunDetail, RunView } from "../api-types";
import type { CompanyResearchInput, DiscoveryCriteria, DiscoveryInput, RunKind, RunMode, RunStatus } from "../types";
import { audit, getSetting, setSetting } from "../repo";
import { searchCounts, sourceView, type SourceRow } from "../read";
import { newId, nowIso } from "../util/ids";
import { truncate } from "../util/text";
import { FIRST_BATCH } from "./definitions";
import { getResearchProvider, SEARCH_NOT_CONFIGURED_REASON } from "../research/providers";
import { getGeocoder } from "../research/geocode";
import { getActiveTerritory } from "../research/territory";
import { executeCompanyResearch } from "../research/company";
import { executeDiscovery } from "../research/discovery";
import type { CompanyResearchResult, DiscoveryResult, ResearchContext, RunSourceRef } from "../research/context";
import { ProviderError, isSetupError, type ProviderErrorKind, type WebResearchProvider } from "../research/types";
import { clearSetupError, recordSetupError } from "./setupStatus";
import { fitsInInvocation, keepAlive, onVercel, type Env } from "./platform";
import { hostingFromEnv, rejectedKeyMessage } from "../hosting";

/* ------------------------------------------------------------------ */
/* Constants and row types                                             */
/* ------------------------------------------------------------------ */

export const RETRYABLE_STATUSES: readonly RunStatus[] = ["failed", "pending", "blocked", "partial", "needs_selection"];
export const ACTIVE_STATUSES: readonly RunStatus[] = ["queued", "running"];
const FINISHED_STATUSES: readonly RunStatus[] = ["succeeded", "partial", "pending", "blocked", "failed", "needs_selection"];

export const LEASE_MS = 10 * 60_000;
export const LEASE_RENEW_MS = 60_000;
/** On Vercel: short leases, renewed often, so a run whose invocation ended is resumed within minutes. */
export const VERCEL_LEASE_MS = 3 * 60_000;
export const VERCEL_LEASE_RENEW_MS = 30_000;

export function leaseMs(env: Env = process.env): number {
  return onVercel(env) ? VERCEL_LEASE_MS : LEASE_MS;
}

export function leaseRenewMs(env: Env = process.env): number {
  return onVercel(env) ? VERCEL_LEASE_RENEW_MS : LEASE_RENEW_MS;
}

/** Hard limit for one execution (override with SDR_RUN_TIMEOUT_MS). The research context's signal is aborted. */
export const DEFAULT_RUN_TIMEOUT_MS = 15 * 60_000;
/**
 * Default hard limit on Vercel: inside the 800 s function limit (maxDuration) with time left to save the results.
 * SDR_RUN_TIMEOUT_MS still overrides it there; a value above about 740 s leaves a run no time to save before the
 * platform ends the invocation.
 */
export const VERCEL_RUN_TIMEOUT_MS = 700_000;

export function runTimeoutMs(env: Env = process.env): number {
  const v = Number(env.SDR_RUN_TIMEOUT_MS);
  if (Number.isFinite(v) && v > 0) return v;
  return onVercel(env) ? VERCEL_RUN_TIMEOUT_MS : DEFAULT_RUN_TIMEOUT_MS;
}

/**
 * Soft deadline for the research provider (ResearchContext.deadlineAt): 20% of the hard limit, at most 3 minutes,
 * before it. The provider starts no request it cannot finish by then and cuts an in-flight one there, so the partial
 * results reach the database instead of being discarded by the hard stop.
 */
export function softDeadlineAt(startedAtMs: number, limitMs: number): number {
  return startedAtMs + limitMs - Math.min(3 * 60_000, Math.floor(limitMs * 0.2));
}
/** Ad-hoc runs left `queued` this long without an executor are treated as orphaned (process died before start). */
const ORPHANED_QUEUED_MS = 30_000;
/** On Vercel: also covers runs deliberately left queued for a fresh invocation (cron runs every minute). */
export const VERCEL_ORPHANED_QUEUED_MS = 90_000;

export function orphanedQueuedMs(env: Env = process.env): number {
  return onVercel(env) ? VERCEL_ORPHANED_QUEUED_MS : ORPHANED_QUEUED_MS;
}

/**
 * On Vercel: a run whose last attempts were all interrupted (its invocation ended before the run could finish) is
 * resumed automatically until this many interrupted attempts in a row, then ends `failed` with GAVE_UP_REASON instead
 * of looping forever. A manual retry starts a new streak: the given-up attempt is closed with GAVE_UP_ATTEMPT_ERROR, not
 * INTERRUPTED_ERROR, so interruptedStreak stops counting there.
 */
export const MAX_INTERRUPTED_ATTEMPTS = 3;
export const GAVE_UP_REASON = `Research was interrupted ${MAX_INTERRUPTED_ATTEMPTS} times in a row before it could finish, so it was not restarted again. Retry this run.`;
const GAVE_UP_ERROR = `Gave up after ${MAX_INTERRUPTED_ATTEMPTS} interrupted attempts in a row`;

/** Status reason when live research cannot run (no ANTHROPIC_API_KEY): Setup needed. */
export const NO_PROVIDER_REASON = SEARCH_NOT_CONFIGURED_REASON;
export const RESUMED_REASON = "Resumed after the app restarted";
export const INTERRUPTED_ERROR = "Interrupted: the app stopped during this run.";
/** Error of the attempt a give-up closed. Differs from INTERRUPTED_ERROR on purpose: it ends the interruption streak. */
export const GAVE_UP_ATTEMPT_ERROR = `${INTERRUPTED_ERROR} ${GAVE_UP_ERROR}, so it was not restarted again.`;

export interface RunRow {
  id: string;
  batch_id: string | null;
  slot: number | null;
  kind: RunKind;
  label: string;
  input_json: string;
  depends_on_run_id: string | null;
  status: RunStatus;
  status_reason: string | null;
  mode: RunMode | null;
  provider: string | null;
  queries_json: string | null;
  criteria_json: string | null;
  reference_brief_id: string | null;
  output_brief_id: string | null;
  saved_search_id: string | null;
  attempt_count: number;
  last_error: string | null;
  lease_until: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BatchRow {
  id: string;
  kind: string;
  name: string;
  status: "defined" | "running" | "completed" | "attention";
  launched_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RunSufficiency {
  briefId: string;
  /** null = not reported (e.g. a site picked later): discovery runs and the matcher decides. */
  sufficientForDiscovery: boolean | null;
  /** The brief's updated_at when this was recorded; a brief changed since then makes the record unknown. */
  briefUpdatedAt: string | null;
  status: RunStatus;
  at: string;
}

interface LeaseOwner {
  pid: number;
  bootId: string;
  at: string;
}

/** Thrown by retryRun and friends; routes map `not_found` -> 404. */
export class RunStateError extends Error {
  constructor(
    public code: "not_found" | "not_retryable",
    message: string,
  ) {
    super(message);
    this.name = "RunStateError";
  }
}

export function isActiveStatus(s: RunStatus): boolean {
  return ACTIVE_STATUSES.includes(s);
}

/* ------------------------------------------------------------------ */
/* In-process state (survives Next.js dev hot reloads)                 */
/* ------------------------------------------------------------------ */

type G = typeof globalThis & {
  __sdrRunTasks?: Map<string, Promise<RunView | null>>;
  __sdrRunExecuting?: Set<string>;
  __sdrBootId?: string;
};

function runTasks(): Map<string, Promise<RunView | null>> {
  const g = globalThis as G;
  if (!g.__sdrRunTasks) g.__sdrRunTasks = new Map();
  return g.__sdrRunTasks;
}

function executing(): Set<string> {
  const g = globalThis as G;
  if (!g.__sdrRunExecuting) g.__sdrRunExecuting = new Set();
  return g.__sdrRunExecuting;
}

/** Random id of this server process (distinguishes a restarted process that reuses a pid). */
export function processBootId(): string {
  const g = globalThis as G;
  if (!g.__sdrBootId) g.__sdrBootId = newId("boot");
  return g.__sdrBootId;
}

function taskKey(db: DB, runId: string): string {
  return `${db.name}::${runId}`;
}

/** The in-process task executing (or about to execute) this run, if any. */
export function runTask(db: DB, runId: string): Promise<RunView | null> | undefined {
  return runTasks().get(taskKey(db, runId));
}

/** True while this process is executing the run (via startRun or a direct executeRun call). */
export function isRunInProcess(db: DB, runId: string): boolean {
  const k = taskKey(db, runId);
  return runTasks().has(k) || executing().has(k);
}

/** True while executeRun is inside its execution phase in this process. */
export function isRunExecutingHere(db: DB, runId: string): boolean {
  return executing().has(taskKey(db, runId));
}

/** Resolves when no run task of this database (or of any database) is in flight in this process. */
export async function awaitRunsIdle(db?: DB): Promise<void> {
  const prefix = db ? `${db.name}::` : "";
  for (let i = 0; i < 10_000; i++) {
    const pending = [...runTasks().entries()].filter(([k]) => k.startsWith(prefix)).map(([, p]) => p);
    if (!pending.length) return;
    await Promise.allSettled(pending);
  }
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export function getRunRow(db: DB, runId: string): RunRow | null {
  return (db.prepare(`SELECT * FROM runs WHERE id = ?`).get(runId) as RunRow | undefined) ?? null;
}

export function getBatchRow(db: DB, kind = "first_batch"): BatchRow | null {
  return (db.prepare(`SELECT * FROM batches WHERE kind = ?`).get(kind) as BatchRow | undefined) ?? null;
}

export function batchRunRows(db: DB, batchId: string): RunRow[] {
  return db.prepare(`SELECT * FROM runs WHERE batch_id = ? ORDER BY slot, created_at`).all(batchId) as RunRow[];
}

function parseInput(r: RunRow): CompanyResearchInput | DiscoveryInput {
  const fallback = r.kind === "discovery" ? ({ query: "", kind: "plain" } as DiscoveryInput) : ({ query: "" } as CompanyResearchInput);
  return parseJson<CompanyResearchInput | DiscoveryInput>(r.input_json, fallback);
}

function parseStrings(json: string | null): string[] {
  const v = parseJson<unknown>(json, []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function runViewFromRow(db: DB, r: RunRow): RunView {
  const brief = r.output_brief_id
    ? (db.prepare(`SELECT provenance FROM briefs WHERE id = ?`).get(r.output_brief_id) as { provenance: string } | undefined)
    : undefined;
  const search = r.saved_search_id
    ? (db.prepare(`SELECT provenance, result_count FROM saved_searches WHERE id = ?`).get(r.saved_search_id) as
        | { provenance: string; result_count: number }
        | undefined)
    : undefined;
  // Distinct eligible / needs-review facilities after credibility review (decision 4); null without a saved search.
  const counts = search && r.saved_search_id ? searchCounts(db, [r.saved_search_id]).get(r.saved_search_id) : undefined;
  return {
    id: r.id,
    batchId: r.batch_id,
    slot: r.slot,
    kind: r.kind,
    label: r.label,
    input: parseInput(r),
    dependsOnRunId: r.depends_on_run_id,
    status: r.status,
    statusReason: r.status_reason,
    mode: r.mode,
    provider: r.provider,
    queries: parseStrings(r.queries_json),
    criteria: parseJson<DiscoveryCriteria | null>(r.criteria_json, null),
    referenceBriefId: r.reference_brief_id,
    outputBriefId: r.output_brief_id,
    savedSearchId: r.saved_search_id,
    resultCount: search ? Number(search.result_count) : null,
    attemptCount: Number(r.attempt_count ?? 0),
    lastError: r.last_error,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    updatedAt: r.updated_at,
    hasSavedOutput: brief?.provenance === "saved" || search?.provenance === "saved",
    canRetry: RETRYABLE_STATUSES.includes(r.status),
    eligibleCount: counts ? counts.eligible : null,
    reviewCount: counts ? counts.review : null,
  };
}

export function getRunView(db: DB, runId: string): RunView | null {
  const r = getRunRow(db, runId);
  return r ? runViewFromRow(db, r) : null;
}

export function getRunDetail(db: DB, runId: string): RunDetail | null {
  const view = getRunView(db, runId);
  if (!view) return null;
  const attempts = (
    db.prepare(`SELECT * FROM run_attempts WHERE run_id = ? ORDER BY attempt_no`).all(runId) as {
      attempt_no: number;
      status: RunStatus;
      provider: string | null;
      queries_json: string | null;
      error: string | null;
      started_at: string;
      finished_at: string | null;
    }[]
  ).map((a) => ({
    attemptNo: Number(a.attempt_no),
    status: a.status,
    provider: a.provider,
    queries: parseStrings(a.queries_json),
    error: a.error,
    startedAt: a.started_at,
    finishedAt: a.finished_at,
  }));
  const sources = (
    db
      .prepare(
        `SELECT s.*, rs.role AS rs_role, rs.query AS rs_query, rs.rank AS rs_rank
         FROM run_sources rs JOIN sources s ON s.id = rs.source_id
         WHERE rs.run_id = ?
         ORDER BY CASE rs.role WHEN 'seed' THEN 0 WHEN 'fetched' THEN 1 WHEN 'result' THEN 2 ELSE 3 END,
                  COALESCE(rs.query, ''), COALESCE(rs.rank, 1e9), s.url`,
      )
      .all(runId) as (SourceRow & { rs_role: string; rs_query: string | null; rs_rank: number | null })[]
  ).map((r) => ({
    ...sourceView(r),
    role: r.rs_role,
    query: r.rs_query,
    rank: r.rs_rank == null ? null : Number(r.rs_rank),
  }));
  return { ...view, attempts, sources };
}

export function getRunSufficiency(db: DB, runId: string): RunSufficiency | null {
  return getSetting<RunSufficiency | null>(db, sufficiencyKey(runId), null);
}

function briefUpdatedAt(db: DB, briefId: string | null): string | null {
  if (!briefId) return null;
  return (db.prepare(`SELECT updated_at FROM briefs WHERE id = ?`).get(briefId) as { updated_at: string } | undefined)?.updated_at ?? null;
}

/**
 * Whether the dependency's CURRENT brief can seed discovery: true / false as reported for exactly this brief version,
 * or null when unknown (no report, a different brief, or the brief changed since — e.g. Nick picked a site).
 */
export function effectiveSufficiency(db: DB, dep: Pick<RunRow, "id" | "output_brief_id">): boolean | null {
  if (!dep.output_brief_id) return null;
  const rec = getRunSufficiency(db, dep.id);
  if (!rec || rec.briefId !== dep.output_brief_id) return null;
  if ((rec.briefUpdatedAt ?? null) !== briefUpdatedAt(db, dep.output_brief_id)) return null;
  return rec.sufficientForDiscovery ?? null;
}

function recordSufficiency(db: DB, runId: string, briefId: string, sufficient: boolean | null, status: RunStatus, at: string): void {
  setSetting(db, sufficiencyKey(runId), {
    briefId,
    sufficientForDiscovery: sufficient,
    briefUpdatedAt: briefUpdatedAt(db, briefId),
    status,
    at,
  } satisfies RunSufficiency);
}

function sufficiencyKey(runId: string): string {
  return `run_sufficiency:${runId}`;
}

function ownerKey(runId: string): string {
  return `run_lease_owner:${runId}`;
}

/** Display name of the company behind a research run ("Mary’s Gone Crackers"), used in blocked reasons. */
export function referenceNameFor(dep: Pick<RunRow, "batch_id" | "slot" | "input_json" | "label"> | null | undefined): string {
  if (!dep) return "reference";
  if (dep.batch_id && dep.slot != null) {
    const def = FIRST_BATCH.find((d) => d.slot === dep.slot);
    if (def) return def.referenceName;
  }
  const q = parseJson<{ query?: unknown }>(dep.input_json, {}).query;
  if (typeof q === "string" && q.trim()) return q.trim();
  return dep.label.split(" — ")[0] || dep.label;
}

/* ------------------------------------------------------------------ */
/* Leases                                                              */
/* ------------------------------------------------------------------ */

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * A running run is stale (safe to re-claim) when this process is not executing it and either its lease expired or
 * the process that claimed it is gone (or is this process, which has no task for it).
 *
 * On Vercel the owner's pid says nothing (every instance has its own pid space; a pid that is "gone" here may be
 * running fine on another instance), so only the lease and this instance's own claims decide there.
 */
export function isLeaseStale(db: DB, r: Pick<RunRow, "id" | "status" | "lease_until">, realNow: number = Date.now()): boolean {
  if (r.status !== "running") return false;
  if (isRunInProcess(db, r.id)) return false;
  const until = r.lease_until ? Date.parse(r.lease_until) : NaN;
  if (!(until > realNow)) return true;
  const owner = getSetting<LeaseOwner | null>(db, ownerKey(r.id), null);
  if (!owner) return false; // unknown owner holding a valid lease: respect it
  if (owner.bootId === processBootId()) return true; // claimed by this process, which no longer runs it
  if (onVercel()) return false; // another instance holds a valid lease
  return !pidAlive(owner.pid);
}

/** Close attempt rows left open by an interrupted execution. */
export function closeOpenAttempts(db: DB, runId: string, at: string, error = INTERRUPTED_ERROR): void {
  db.prepare(`UPDATE run_attempts SET status = 'failed', error = COALESCE(error, ?), finished_at = ? WHERE run_id = ? AND finished_at IS NULL`).run(
    error,
    at,
    runId,
  );
}

/**
 * Extend this attempt's lease. Returns false when the attempt no longer owns the run (another process or instance
 * re-claimed it after the lease ran out), null when this renewal failed.
 *
 * A failed renewal is tried again on the next tick. Only a closed database (tests, shutdown) stops the timer. With
 * Turso every statement is a network round trip and writers contend (SQLITE_BUSY, a long transaction aborted), so one
 * transient error must not end the renewals for the rest of the attempt: other instances judge staleness only by
 * `lease_until`, and the lost-lease check in the same timer would stop too, so the run would be executed twice.
 */
function renewLease(db: DB, runId: string, attemptNo: number, timer: { current: ReturnType<typeof setInterval> | null }): boolean | null {
  try {
    const res = db.prepare(`UPDATE runs SET lease_until = ? WHERE id = ? AND status = 'running' AND attempt_count = ?`).run(
      new Date(Date.now() + leaseMs()).toISOString(),
      runId,
      attemptNo,
    );
    return res.changes > 0;
  } catch (e) {
    if (db.open === false) {
      if (timer.current) clearInterval(timer.current); // database closed (tests / shutdown): nothing left to renew
      return null;
    }
    console.warn(
      `[run ${runId}] attempt ${attemptNo} could not renew its lease; trying again in ${Math.round(leaseRenewMs() / 1000)} s:`,
      renewalErrorText(e),
    );
    return null;
  }
}

/** Short text for a failed renewal: the error code and message, without URL paths / query strings or token values. */
function renewalErrorText(e: unknown): string {
  const code = e && typeof e === "object" ? (e as { code?: unknown }).code : undefined;
  const msg = truncate(
    errMessage(e)
      .replace(/\b((?:libsql|https?|wss?):\/\/[^\s/?#"'`]+)[^\s"'`]*/gi, "$1")
      .replace(/\b(Bearer)\s+[^\s"'`,;]+/gi, "$1 [redacted]")
      .replace(/\b(auth_?token|access_?token|token)(["']?\s*[:=]\s*["']?)[^\s"'`,;&]+/gi, "$1$2[redacted]")
      .replace(/\s+/g, " ")
      .trim(),
    200,
  );
  return typeof code === "string" && code && !msg.includes(code) ? `${code}: ${msg}` : msg;
}

/* ------------------------------------------------------------------ */
/* Atomic claims and the interruption cap                              */
/* ------------------------------------------------------------------ */

/**
 * Number of interrupted attempts in a row this run would have if its current attempt (a stale `running` one) counts as
 * interrupted too: 1 + the attempts just before it that ended with INTERRUPTED_ERROR. Any other ending (finished, or
 * GAVE_UP_ATTEMPT_ERROR from an earlier give-up) ends the streak.
 */
export function interruptedStreak(db: DB, r: Pick<RunRow, "id" | "attempt_count">): number {
  const earlier = db
    .prepare(`SELECT status, error FROM run_attempts WHERE run_id = ? AND attempt_no < ? ORDER BY attempt_no DESC LIMIT ?`)
    .all(r.id, Number(r.attempt_count ?? 0), MAX_INTERRUPTED_ATTEMPTS) as { status: RunStatus; error: string | null }[];
  let n = 1;
  for (const a of earlier) {
    if (a.status !== "failed" || a.error !== INTERRUPTED_ERROR) break;
    n++;
  }
  return n;
}

/** On Vercel only: whether a stale run has been interrupted too often to be resumed again. */
function shouldGiveUp(db: DB, r: Pick<RunRow, "id" | "attempt_count">): boolean {
  return onVercel() && interruptedStreak(db, r) >= MAX_INTERRUPTED_ATTEMPTS;
}

/**
 * End a stale run `failed` (GAVE_UP_REASON) instead of resuming it. Conditional on the row being exactly as read, so a
 * run another instance re-claimed or finished meanwhile is left alone. Call inside a transaction. True if changed.
 */
function giveUpStale(db: DB, r: Pick<RunRow, "id" | "attempt_count" | "lease_until">, at: string): boolean {
  const res = db
    .prepare(
      `UPDATE runs SET status = 'failed', status_reason = ?, last_error = ?, lease_until = NULL, finished_at = ?, updated_at = ?
       WHERE id = ? AND status = 'running' AND attempt_count = ? AND lease_until IS ?`,
    )
    .run(GAVE_UP_REASON, GAVE_UP_ERROR, at, at, r.id, r.attempt_count, r.lease_until);
  if (res.changes !== 1) return false;
  // Not INTERRUPTED_ERROR: this attempt ends the streak, so a manual retry gets a fresh allowance.
  closeOpenAttempts(db, r.id, at, GAVE_UP_ATTEMPT_ERROR);
  audit(db, "run", r.id, "gave_up", { interruptedAttempts: MAX_INTERRUPTED_ATTEMPTS });
  return true;
}

/**
 * Atomically claim a run for a new attempt, from a snapshot of its row that the caller judged claimable (queued /
 * defined, or running with a stale lease). The UPDATE matches only if status, attempt count and lease are still exactly
 * as in the snapshot, so of two claimers that read the same row only one gets `changes === 1`; the other gets null and
 * writes nothing. Call inside a transaction (claimRun does).
 */
export function claimRunRow(db: DB, row: RunRow, at: string): { row: RunRow; attemptNo: number } | null {
  const maxNo = (db.prepare(`SELECT COALESCE(MAX(attempt_no), 0) AS n FROM run_attempts WHERE run_id = ?`).get(row.id) as { n: number }).n;
  const attemptNo = Math.max(Number(row.attempt_count ?? 0), Number(maxNo)) + 1;
  const res = db
    .prepare(
      `UPDATE runs SET status = 'running', status_reason = NULL, attempt_count = ?, started_at = ?, finished_at = NULL,
         lease_until = ?, updated_at = ?
       WHERE id = ? AND status = ? AND attempt_count = ? AND lease_until IS ?`,
    )
    .run(attemptNo, at, new Date(Date.now() + leaseMs()).toISOString(), at, row.id, row.status, row.attempt_count, row.lease_until);
  if (res.changes !== 1) return null;
  if (row.status === "running") closeOpenAttempts(db, row.id, at);
  db.prepare(
    `INSERT INTO run_attempts (id, run_id, attempt_no, status, provider, queries_json, error, started_at, finished_at)
     VALUES (?, ?, ?, 'running', NULL, NULL, NULL, ?, NULL)`,
  ).run(newId("ratt"), row.id, attemptNo, at);
  setSetting(db, ownerKey(row.id), { pid: process.pid, bootId: processBootId(), at } satisfies LeaseOwner);
  return { row: getRunRow(db, row.id)!, attemptNo };
}

/* ------------------------------------------------------------------ */
/* Create / start / retry                                              */
/* ------------------------------------------------------------------ */

export interface CreateRunInput {
  kind: RunKind;
  label: string;
  input: CompanyResearchInput | DiscoveryInput;
  batchId?: string | null;
  slot?: number | null;
  dependsOnRunId?: string | null;
}

/** Insert a run in status "queued" (ad hoc) and return its id. */
export function createRun(db: DB, r: CreateRunInput): string {
  const id = newId("run");
  const now = nowIso();
  db.prepare(
    `INSERT INTO runs (id, batch_id, slot, kind, label, input_json, depends_on_run_id, status, attempt_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)`,
  ).run(id, r.batchId ?? null, r.slot ?? null, r.kind, r.label, JSON.stringify(r.input), r.dependsOnRunId ?? null, now, now);
  return id;
}

/**
 * Execute the run in this process unless it is already being executed here; returns the shared task.
 * Never rejects (errors are logged and the run is left failed).
 */
export function runInProcess(db: DB, runId: string, opts?: { now?: Date }): Promise<RunView | null> {
  const key = taskKey(db, runId);
  const tasks = runTasks();
  const existing = tasks.get(key);
  if (existing) return existing;
  const p: Promise<RunView | null> = executeRun(db, runId, opts)
    .catch((e: unknown) => {
      console.error(`[run ${runId}] execution error`, e);
      try {
        return getRunView(db, runId);
      } catch {
        return null;
      }
    })
    .finally(() => {
      if (tasks.get(key) === p) tasks.delete(key);
    });
  tasks.set(key, p);
  return p;
}

/**
 * Start executing a run in the background (in-process, lease-protected so it never runs twice concurrently).
 * Returns immediately; status is persisted as the run progresses. On Vercel the task is registered with next/server
 * `after()` so the invocation stays alive until it settles (platform.ts keepAlive; a no-op outside a request).
 */
export function startRun(db: DB, runId: string): void {
  const p = runInProcess(db, runId);
  keepAlive(p);
}

/** Retry one failed/pending/blocked run without touching successful ones. */
export function retryRun(db: DB, runId: string): RunView {
  const row = getRunRow(db, runId);
  if (!row) throw new RunStateError("not_found", "Run not found");
  if (RETRYABLE_STATUSES.includes(row.status)) {
    const changed = db
      .transaction(() => {
        const now = nowIso();
        const res = db
          .prepare(`UPDATE runs SET status = 'queued', status_reason = NULL, lease_until = NULL, updated_at = ? WHERE id = ? AND status = ?`)
          .run(now, runId, row.status);
        if (res.changes === 0) return false;
        audit(db, "run", runId, "retry", { from: row.status });
        if (row.batch_id) refreshBatchStatus(db, row.batch_id, new Date(now));
        return true;
      })
      .immediate();
    if (changed) startRun(db, runId);
  } else if (row.status === "running" && isLeaseStale(db, row)) {
    // The process that ran it is gone: re-claim it now.
    startRun(db, runId);
  }
  // succeeded / defined / queued / running: untouched.
  return getRunView(db, runId)!;
}

/**
 * Re-start ad-hoc runs (batch_id NULL) orphaned by a process exit: `running` with a stale lease, or `queued` with no
 * executor for a while. Batch runs are resumed by the batch runner (runner.ts). Returns the run ids started.
 */
export function resumeOrphanedRuns(db: DB, realNow: number = Date.now()): string[] {
  const rows = db.prepare(`SELECT * FROM runs WHERE batch_id IS NULL AND status IN ('queued', 'running')`).all() as RunRow[];
  const started: string[] = [];
  for (const r of rows) {
    if (isRunInProcess(db, r.id)) continue;
    if (r.status === "running" && isLeaseStale(db, r, realNow)) {
      // Not re-queued: another process / instance resumed or finished it first, or (Vercel) it was given up.
      if (!requeueStale(db, r, new Date(realNow).toISOString())) continue;
      startRun(db, r.id);
    } else if (r.status === "queued" && realNow - Date.parse(r.updated_at) > orphanedQueuedMs()) {
      startRun(db, r.id);
    } else continue;
    // The claim is synchronous: report only runs this process actually claimed (another instance may have won).
    if (isRunExecutingHere(db, r.id)) started.push(r.id);
  }
  return started;
}

/**
 * Put a stale running run back in the queue (closing its interrupted attempt). Returns true if re-queued.
 *
 * With a full row snapshot (attempt_count and lease_until present) the update is conditional on the row still being
 * exactly as read, so a run whose owner renewed its lease meanwhile, or that another instance already re-claimed, is
 * left alone. On Vercel a run interrupted MAX_INTERRUPTED_ATTEMPTS times in a row is ended `failed` instead (false).
 */
export function requeueStale(
  db: DB,
  r: Pick<RunRow, "id"> & Partial<Pick<RunRow, "attempt_count" | "lease_until">>,
  at: string,
): boolean {
  let gaveUp = false;
  const requeued = db
    .transaction(() => {
      const snapshot = r.attempt_count !== undefined && r.lease_until !== undefined;
      if (snapshot && shouldGiveUp(db, { id: r.id, attempt_count: r.attempt_count! })) {
        gaveUp = giveUpStale(db, { id: r.id, attempt_count: r.attempt_count!, lease_until: r.lease_until! }, at);
        return false;
      }
      const res = snapshot
        ? db
            .prepare(
              `UPDATE runs SET status = 'queued', status_reason = ?, lease_until = NULL, updated_at = ?
               WHERE id = ? AND status = 'running' AND attempt_count = ? AND lease_until IS ?`,
            )
            .run(RESUMED_REASON, at, r.id, r.attempt_count!, r.lease_until!)
        : db
            .prepare(
              `UPDATE runs SET status = 'queued', status_reason = ?, lease_until = NULL, updated_at = ? WHERE id = ? AND status = 'running'`,
            )
            .run(RESUMED_REASON, at, r.id);
      if (res.changes === 0) return false;
      closeOpenAttempts(db, r.id, at);
      audit(db, "run", r.id, "resumed", { reason: "stale lease" });
      return true;
    })
    .immediate();
  if (gaveUp) afterRunSafely(db, r.id);
  return requeued;
}

/**
 * For the brief owner (company.ts): Nick picked a site for a brief that needed one. Records the brief and its
 * sufficiency on the run, moves `needs_selection` to `succeeded` (or the given status) and re-queues discovery runs
 * that were blocked waiting on it. Active runs are left alone.
 */
export function markRunBriefReady(
  db: DB,
  runId: string,
  o: { briefId: string; sufficientForDiscovery: boolean | null; status?: "succeeded" | "partial"; statusReason?: string | null; now?: Date },
): RunView | null {
  const row = getRunRow(db, runId);
  if (!row) return null;
  if (isActiveStatus(row.status)) return runViewFromRow(db, row);
  const now = (o.now ?? new Date()).toISOString();
  db.transaction(() => {
    const nextStatus = row.status === "needs_selection" ? (o.status ?? "succeeded") : row.status;
    // Conditional on the status read above: a run re-queued or claimed meanwhile (another request, the cron) is left alone.
    const res = db
      .prepare(
        `UPDATE runs SET status = ?, status_reason = CASE WHEN ? THEN ? ELSE status_reason END, output_brief_id = ?, updated_at = ?
         WHERE id = ? AND status = ?`,
      )
      .run(nextStatus, row.status === "needs_selection" ? 1 : 0, o.statusReason ?? null, o.briefId, now, runId, row.status);
    if (res.changes === 0) return;
    recordSufficiency(db, runId, o.briefId, o.sufficientForDiscovery, nextStatus, now);
    audit(db, "run", runId, "brief_ready", { briefId: o.briefId, status: nextStatus });
  }).immediate();
  // Re-queueing dependents is bookkeeping after the run is already ready: never fail the rep's site choice over it
  // (the batch pass re-queues them later), as executeRun does.
  afterRunSafely(db, runId);
  return getRunView(db, runId);
}

/**
 * Fallback for site selection made outside this module: a `needs_selection` company run whose brief (the attached
 * one, or a newer brief of the same run) now has a selected facility and is ready is marked ready, which re-queues
 * the discovery runs blocked on it. Sufficiency is left to the matcher. Returns the run ids updated.
 */
export function reconcileSiteSelections(db: DB): string[] {
  const rows = db
    .prepare(
      `SELECT r.id AS run_id,
              (SELECT b.id FROM briefs b
                WHERE (b.id = r.output_brief_id OR b.run_id = r.id)
                  AND b.facility_id IS NOT NULL AND b.status IN ('ready', 'saved_only')
                ORDER BY b.updated_at DESC LIMIT 1) AS brief_id
       FROM runs r WHERE r.status = 'needs_selection' AND r.kind = 'company_research'`,
    )
    .all() as { run_id: string; brief_id: string | null }[];
  const updated: string[] = [];
  for (const r of rows) {
    if (!r.brief_id) continue;
    markRunBriefReady(db, r.run_id, { briefId: r.brief_id, sufficientForDiscovery: null });
    updated.push(r.run_id);
  }
  return updated;
}

/**
 * Re-queue blocked discovery runs whose reference run has changed since they were blocked and now has a usable
 * brief (e.g. a site was picked in the brief, or the run was updated outside this module). Runs blocked by the
 * matcher itself are not looped: only a dependency change after the blocked attempt finished triggers a re-run.
 */
export function reconcileBlockedDependents(db: DB): string[] {
  const rows = db
    .prepare(
      `SELECT d.id AS id, d.finished_at AS finished_at,
              COALESCE(d.depends_on_run_id, CASE WHEN json_valid(d.input_json) THEN json_extract(d.input_json, '$.referenceRunId') END) AS dep_id
       FROM runs d WHERE d.kind = 'discovery' AND d.status = 'blocked'`,
    )
    .all() as { id: string; finished_at: string | null; dep_id: string | null }[];
  const requeued: string[] = [];
  for (const d of rows) {
    if (!d.dep_id || isRunInProcess(db, d.id)) continue;
    const dep = getRunRow(db, d.dep_id);
    if (!dep || !dep.output_brief_id || dep.status === "defined" || dep.status === "needs_selection" || isActiveStatus(dep.status)) continue;
    if (effectiveSufficiency(db, dep) === false) continue;
    const changed = [dep.updated_at, briefUpdatedAt(db, dep.output_brief_id)].some((t) => !!t && (!d.finished_at || t > d.finished_at));
    if (!changed) continue;
    const res = db
      .prepare(`UPDATE runs SET status = 'queued', status_reason = NULL, lease_until = NULL, updated_at = ? WHERE id = ? AND status = 'blocked'`)
      .run(nowIso(), d.id);
    if (res.changes) {
      audit(db, "run", d.id, "requeued", { dependsOn: dep.id, reason: "reference brief changed" });
      requeued.push(d.id);
    }
  }
  for (const id of requeued) startRun(db, id);
  return requeued;
}

/* ------------------------------------------------------------------ */
/* Execution                                                           */
/* ------------------------------------------------------------------ */

interface Outcome {
  status: RunStatus;
  statusReason: string | null;
  error: string | null;
  /** undefined/null = keep what the run already has. */
  mode?: RunMode | null;
  queries?: string[] | null;
  criteria?: DiscoveryCriteria | null;
  outputBriefId?: string | null;
  savedSearchId?: string | null;
  referenceBriefId?: string | null;
  sources?: RunSourceRef[];
  sufficiency?: { briefId: string; sufficientForDiscovery: boolean };
}

/** Claim a run for execution: queued/defined, or running with a stale lease. Returns null when not claimable. */
function claimRun(db: DB, runId: string, now: Date): { row: RunRow; attemptNo: number } | null {
  let gaveUp = false;
  const claimed = db
    .transaction(() => {
      const row = getRunRow(db, runId);
      if (!row) return null;
      const stale = row.status === "running" && isLeaseStale(db, row);
      const claimable = row.status === "queued" || row.status === "defined" || stale;
      if (!claimable) return null;
      const at = now.toISOString();
      if (stale && shouldGiveUp(db, row)) {
        gaveUp = giveUpStale(db, row, at);
        return null;
      }
      return claimRunRow(db, row, at);
    })
    .immediate();
  if (gaveUp) afterRunSafely(db, runId);
  return claimed;
}

/** Execute a run to completion (awaitable; used by startRun, the batch runner and tests). */
export async function executeRun(db: DB, runId: string, opts?: { now?: Date }): Promise<RunView> {
  const clock = () => opts?.now ?? new Date();
  const claimed = claimRun(db, runId, clock());
  if (!claimed) {
    const v = getRunView(db, runId);
    if (!v) throw new RunStateError("not_found", `Run ${runId} not found`);
    return v; // already running elsewhere, or finished: nothing to do
  }
  const { row, attemptNo } = claimed;
  const key = taskKey(db, runId);
  executing().add(key);
  const claimedAtMs = Date.now();
  const controller = new AbortController();

  const timer: { current: ReturnType<typeof setInterval> | null } = { current: null };
  timer.current = setInterval(() => {
    const owned = renewLease(db, runId, attemptNo, timer);
    // On Vercel another instance re-claims a run whose lease ran out (e.g. this instance was paused): stop researching
    // for an attempt whose results would be discarded as superseded.
    if (owned === false && onVercel() && !controller.signal.aborted) {
      console.warn(`[run ${runId}] attempt ${attemptNo} lost its lease to another instance; stopping it`);
      controller.abort();
    }
  }, leaseRenewMs());
  timer.current.unref?.();

  let providerName = "none";
  let outcome: Outcome;
  let deadline: ReturnType<typeof setTimeout> | null = null;
  try {
    const research = getResearchProvider();
    providerName = research?.name ?? "none";
    const limitMs = runTimeoutMs();
    // Real clock, like the hard limit below: research stops a little before it and returns partial results, leaving
    // time to extract, geocode and save them.
    const deadlineAt = softDeadlineAt(Date.now(), limitMs);
    const ctx: ResearchContext = {
      runId,
      research: research ? trackSetupProblems(db, research, clock, deadlineAt) : null,
      geocoder: getGeocoder(),
      territory: getActiveTerritory(db),
      now: clock(),
      log: (m: string) => console.log(`[run ${runId}]`, m),
      signal: controller.signal,
      deadlineAt,
    };
    const work: Promise<Outcome> =
      row.kind === "company_research"
        ? executeCompanyResearch(db, parseInput(row) as CompanyResearchInput, ctx).then(companyOutcome)
        : row.kind === "discovery"
          ? discoveryOutcome(db, row, ctx)
          : Promise.resolve<Outcome>({
              status: "failed",
              statusReason: `Unknown run kind "${String(row.kind)}"`,
              error: `Unknown run kind "${String(row.kind)}"`,
            });
    work.catch(() => undefined); // a rejection after the deadline must not go unhandled
    const timedOut = new Promise<Outcome>((resolve) => {
      deadline = setTimeout(() => {
        controller.abort();
        resolve({
          status: "failed",
          statusReason: `Research took longer than ${durationLabel(limitMs)} and was stopped. Retry this run.`,
          error: `Timed out after ${limitMs} ms`,
        });
      }, limitMs);
      (deadline as { unref?: () => void }).unref?.();
    });
    outcome = await Promise.race([work, timedOut]);
  } catch (e) {
    outcome = errorOutcome(e);
  } finally {
    if (deadline) clearTimeout(deadline);
    if (timer.current) clearInterval(timer.current);
  }

  try {
    finishRun(db, runId, attemptNo, providerName, outcome, clock());
  } catch (e) {
    console.error(`[run ${runId}] could not save results`, e);
    try {
      const at = clock().toISOString();
      db.prepare(
        `UPDATE runs SET status = 'failed', status_reason = ?, last_error = ?, lease_until = NULL, finished_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running' AND attempt_count = ?`,
      ).run("Could not save the run results. Retry this run.", truncate(errMessage(e), 1000), at, at, runId, attemptNo);
      db.prepare(`UPDATE run_attempts SET status = 'failed', error = ?, finished_at = ? WHERE run_id = ? AND attempt_no = ?`).run(
        truncate(errMessage(e), 1000),
        at,
        runId,
        attemptNo,
      );
    } catch {
      /* database unavailable; the stale lease lets a later resume retry it */
    }
  } finally {
    executing().delete(key);
  }

  // On Vercel this invocation has been busy at least since the claim: dependents re-queued now start here only if a
  // whole run still fits before maxDuration; otherwise they stay queued for the next resume (cron or page poll), which
  // starts them in a fresh invocation.
  afterRunSafely(db, runId, { startDependents: !onVercel() || fitsInInvocation(claimedAtMs, runTimeoutMs()) });
  const v = getRunView(db, runId);
  if (!v) throw new RunStateError("not_found", `Run ${runId} not found`);
  return v;
}

/**
 * Live (Claude) research reports setup problems — rejected key, denied access, web search off, unknown model — so
 * Settings and the Research tab can show **Setup needed** with the actionable message (settings
 * `research_last_setup_error`). A live job that completes without one clears the record. The run's soft deadline
 * (`deadlineAt`) reaches the provider even when the caller's options leave it out; the caller's own value wins.
 * Fixture research is passed through untouched. Bookkeeping failures never affect the research itself.
 */
export function trackSetupProblems(
  db: DB,
  research: WebResearchProvider,
  clock: () => Date = () => new Date(),
  deadlineAt?: number,
): WebResearchProvider {
  if (research.name !== "claude") return research;
  const note = (f: () => void) => {
    try {
      f();
    } catch (e) {
      console.warn("[runs] could not update the research setup status", e);
    }
  };
  return {
    name: research.name,
    label: research.label,
    async research(job, opts) {
      const forwarded = opts?.deadlineAt === undefined && deadlineAt !== undefined ? { ...opts, deadlineAt } : opts;
      try {
        const outcome = await research.research(job, forwarded);
        const stop = outcome.interruption ? asProviderError(outcome.interruption) : null;
        if (stop && isSetupError(stop)) note(() => recordSetupError(db, providerErrorText(stop), clock()));
        else note(() => clearSetupError(db));
        return outcome;
      } catch (e) {
        const pe = asProviderError(e);
        if (pe && isSetupError(pe)) note(() => recordSetupError(db, providerErrorText(pe), clock()));
        throw e;
      }
    },
  };
}

async function discoveryOutcome(db: DB, row: RunRow, ctx: ResearchContext): Promise<Outcome> {
  const input = parseInput(row) as DiscoveryInput;
  let referenceBriefId = input.referenceBriefId ?? null;
  const depId = row.depends_on_run_id ?? input.referenceRunId ?? null;
  if (!referenceBriefId && depId) {
    const dep = getRunRow(db, depId);
    if (!dep) return blocked("The reference company research run no longer exists");
    const name = referenceNameFor(dep);
    if (dep.status === "defined" || isActiveStatus(dep.status)) return blocked(`Waiting on the ${name} brief`);
    if (dep.status === "needs_selection") return blocked(`Waiting on a site choice in the ${name} brief`);
    if (!dep.output_brief_id) return blocked(`Waiting on the ${name} brief`);
    if (effectiveSufficiency(db, dep) === false) return blocked(`The ${name} brief has no verified operating facts yet`);
    referenceBriefId = dep.output_brief_id;
  }
  const res: DiscoveryResult = await executeDiscovery(
    db,
    { ...input, ...(referenceBriefId ? { referenceBriefId } : {}), ...(depId ? { referenceRunId: depId } : {}) },
    ctx,
  );
  const status = knownStatus(res?.status, ["succeeded", "partial", "pending", "blocked", "failed"]);
  if (!status) return unexpectedResult(res?.status);
  return {
    status,
    statusReason: res.statusReason ?? defaultReason(status, res.error),
    error: status === "failed" ? (res.error ?? res.statusReason ?? "Discovery failed") : null,
    mode: res.mode ?? null,
    queries: Array.isArray(res.queries) ? res.queries : null,
    criteria: res.criteria ?? null,
    savedSearchId: res.savedSearchId ?? null,
    referenceBriefId: referenceBriefId ?? res.criteria?.derivedFrom?.briefId ?? null,
    sources: Array.isArray(res.sources) ? res.sources : [],
  };
}

function companyOutcome(res: CompanyResearchResult): Outcome {
  const status = knownStatus(res?.status, ["succeeded", "partial", "needs_selection", "pending", "failed"]);
  if (!status) return unexpectedResult(res?.status);
  return {
    status,
    statusReason: res.statusReason ?? defaultReason(status, res.error),
    // A setup problem (pending) also reports its error, so the attempt history shows what to fix.
    error: status === "failed" ? (res.error ?? res.statusReason ?? "Research failed") : (res.error ?? null),
    mode: res.mode ?? null,
    queries: Array.isArray(res.queries) ? res.queries : null,
    outputBriefId: res.briefId ?? null,
    sources: Array.isArray(res.sources) ? res.sources : [],
    sufficiency: res.briefId ? { briefId: res.briefId, sufficientForDiscovery: !!res.sufficientForDiscovery } : undefined,
  };
}

function knownStatus<S extends RunStatus>(s: unknown, allowed: S[]): S | null {
  return typeof s === "string" && (allowed as string[]).includes(s) ? (s as S) : null;
}

function unexpectedResult(status: unknown): Outcome {
  const msg = `Research returned an unexpected status (${String(status)})`;
  return { status: "failed", statusReason: msg, error: msg };
}

function blocked(reason: string): Outcome {
  return { status: "blocked", statusReason: reason, error: null };
}

function defaultReason(status: RunStatus, error?: string): string | null {
  switch (status) {
    case "pending":
      return NO_PROVIDER_REASON;
    case "failed":
      return error ? `Research failed: ${truncate(error, 300)}` : "Research failed. Retry this run.";
    case "needs_selection":
      return "Several sites match. Pick one in the brief.";
    case "blocked":
      return "Waiting on the reference brief";
    default:
      return null;
  }
}

function durationLabel(ms: number): string {
  if (ms >= 60_000) {
    const m = Math.round(ms / 60_000);
    return `${m} minute${m === 1 ? "" : "s"}`;
  }
  const sec = Math.max(1, Math.round(ms / 1000));
  return `${sec} second${sec === 1 ? "" : "s"}`;
}

function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  return String(e);
}

/** ProviderError, also when it crossed a module boundary (duck-typed on name + kind). */
function asProviderError(e: unknown): ProviderError | null {
  if (e instanceof ProviderError) return e;
  if (e && typeof e === "object" && (e as { name?: unknown }).name === "ProviderError" && typeof (e as { kind?: unknown }).kind === "string") {
    return e as ProviderError;
  }
  return null;
}

/** Plain wording per error kind, used only when a provider error carries no message of its own. */
const KIND_MESSAGE: Record<ProviderErrorKind, string> = {
  not_configured: NO_PROVIDER_REASON,
  get auth() {
    return rejectedKeyMessage(hostingFromEnv(process.env)); // ".env.local" locally, the Vercel project's settings on Vercel
  },
  permission: "This Anthropic API key can't run Claude web search — check the key's workspace, ANTHROPIC_MODEL and the organization's web search setting",
  rate_limit: "Claude rate limit reached — retry in a minute",
  network: "Couldn't reach the Anthropic API — check the connection, then retry",
  timeout: "Timed out waiting for Claude — retry",
  bad_response: "Unexpected response from Claude — retry",
  blocked: "The research request was blocked — retry later",
  no_search: "No web search ran, so there is no live evidence to save — retry",
  refused: "Claude declined this research request — retry",
};

/**
 * User-facing text for a provider error. Messages from the Claude provider are already actionable (they name the
 * setting to fix, or say to retry), so they are used as-is; a bare error gets plain wording for its kind.
 */
export function providerErrorText(e: Pick<ProviderError, "kind" | "message">): string {
  const msg = typeof e.message === "string" ? e.message.replace(/\s+/g, " ").trim() : "";
  return truncate(msg || KIND_MESSAGE[e.kind] || "Research failed — retry", 500);
}

/** Plain-language reason for a thrown error (provider errors carry their own advice). */
export function describeError(e: unknown): string {
  const pe = asProviderError(e);
  if (pe) return providerErrorText(pe);
  return `Research failed: ${truncate(errMessage(e), 300)}`;
}

/** A thrown setup problem (missing/rejected key, denied access) is Setup needed (pending); anything else is Retry. */
function errorOutcome(e: unknown): Outcome {
  const pe = asProviderError(e);
  const status: RunStatus = pe && isSetupError(pe) ? "pending" : "failed";
  return { status, statusReason: describeError(e), error: truncate(errMessage(e), 1000) };
}

function finishRun(db: DB, runId: string, attemptNo: number, providerName: string, o: Outcome, now: Date): void {
  const at = now.toISOString();
  db.transaction(() => {
    const res = db
      .prepare(
        `UPDATE runs SET
           status = ?,
           status_reason = ?,
           mode = COALESCE(?, mode),
           provider = ?,
           queries_json = COALESCE(?, queries_json),
           criteria_json = COALESCE(?, criteria_json),
           output_brief_id = COALESCE(?, output_brief_id),
           saved_search_id = COALESCE(?, saved_search_id),
           reference_brief_id = COALESCE(?, reference_brief_id),
           last_error = ?,
           finished_at = ?,
           lease_until = NULL,
           updated_at = ?
         WHERE id = ? AND status = 'running' AND attempt_count = ?`,
      )
      // Positional only (docs/vercel/DESIGN.md §1): one value per ?, in statement order.
      .run(
        o.status, // status
        o.statusReason, // status_reason
        o.mode ?? null, // mode
        providerName, // provider
        o.queries ? JSON.stringify(o.queries) : null, // queries_json
        o.criteria ? JSON.stringify(o.criteria) : null, // criteria_json
        o.outputBriefId ?? null, // output_brief_id
        o.savedSearchId ?? null, // saved_search_id
        o.referenceBriefId ?? null, // reference_brief_id
        o.error ?? null, // last_error
        at, // finished_at
        at, // updated_at
        runId, // WHERE id
        attemptNo, // AND attempt_count
      );
    const current = res.changes > 0;
    db.prepare(
      `UPDATE run_attempts SET status = ?, provider = ?, queries_json = ?, error = ?, finished_at = ? WHERE run_id = ? AND attempt_no = ?`,
    ).run(
      o.status,
      providerName,
      o.queries ? JSON.stringify(o.queries) : null,
      o.error ?? (current ? null : "Superseded by a newer attempt"),
      at,
      runId,
      attemptNo,
    );
    if (!current) return; // a newer attempt owns the run now; keep its state
    const insertSource = db.prepare(
      `INSERT OR IGNORE INTO run_sources (run_id, source_id, role, query, rank)
       SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM sources WHERE id = ?)`,
    );
    for (const s of o.sources ?? []) {
      if (!s || typeof s.sourceId !== "string") continue;
      insertSource.run(runId, s.sourceId, s.role ?? "result", s.query ?? null, s.rank ?? null, s.sourceId);
    }
    // A failed attempt's report says nothing reliable about the brief it kept attached: keep the earlier record.
    if (o.sufficiency && o.status !== "failed") {
      recordSufficiency(db, runId, o.sufficiency.briefId, o.sufficiency.sufficientForDiscovery, o.status, at);
    }
    audit(db, "run", runId, "finished", { attemptNo, status: o.status, provider: providerName });
  }).immediate();
}

/**
 * After a run finishes: re-queue blocked dependents of a company run, then refresh the batch status.
 * `startDependents: false` (Vercel, late in an invocation) re-queues them without starting them here.
 */
function afterRun(db: DB, runId: string, o: { startDependents?: boolean } = {}): void {
  const r = getRunRow(db, runId);
  if (!r) return;
  if (r.kind === "company_research") requeueDependents(db, r, o.startDependents ?? true);
  if (r.batch_id) refreshBatchStatus(db, r.batch_id);
}

function afterRunSafely(db: DB, runId: string, o: { startDependents?: boolean } = {}): void {
  try {
    afterRun(db, runId, o);
  } catch (e) {
    console.error(`[run ${runId}] post-run bookkeeping failed`, e);
  }
}

/**
 * When a company run has a usable brief, re-queue discovery runs that depend on it and were blocked — or that only
 * searched saved records because no provider was configured, now that this run used a live provider.
 * Succeeded dependents are never re-run.
 */
function requeueDependents(db: DB, dep: RunRow, startNow = true): string[] {
  if (!dep.output_brief_id || dep.status === "defined" || dep.status === "needs_selection" || isActiveStatus(dep.status)) return [];
  if (!FINISHED_STATUSES.includes(dep.status)) return [];
  if (effectiveSufficiency(db, dep) === false) return [];
  // A run left pending (no key, or a setup problem) did not research live: its dependents gain nothing from a re-run.
  const usedLiveProvider = !!dep.provider && dep.provider !== "none" && dep.status !== "pending";
  const dependents = db
    .prepare(
      `SELECT * FROM runs WHERE kind = 'discovery' AND id <> ?
         AND (depends_on_run_id = ? OR (depends_on_run_id IS NULL AND json_valid(input_json) AND json_extract(input_json, '$.referenceRunId') = ?))`,
    )
    .all(dep.id, dep.id, dep.id) as RunRow[];
  const requeued: string[] = [];
  const now = nowIso();
  db.transaction(() => {
    for (const d of dependents) {
      const stalledOnProvider = usedLiveProvider && (d.status === "pending" || d.status === "partial") && (d.provider ?? "none") === "none";
      if (d.status !== "blocked" && !stalledOnProvider) continue;
      const res = db
        .prepare(`UPDATE runs SET status = 'queued', status_reason = NULL, lease_until = NULL, updated_at = ? WHERE id = ? AND status = ?`)
        .run(now, d.id, d.status);
      if (res.changes) {
        audit(db, "run", d.id, "requeued", { dependsOn: dep.id, from: d.status });
        requeued.push(d.id);
      }
    }
  }).immediate();
  if (startNow) for (const id of requeued) startRun(db, id);
  return requeued;
}

/**
 * Batch status from its runs: `running` while any run is defined/queued/running; then `completed` when every run
 * succeeded (or partial), else `attention` (failed / pending / blocked / needs_selection).
 */
export function refreshBatchStatus(db: DB, batchId: string, now: Date = new Date()): BatchRow["status"] | null {
  const b = db.prepare(`SELECT * FROM batches WHERE id = ?`).get(batchId) as BatchRow | undefined;
  if (!b || !b.launched_at) return b?.status ?? null;
  const statuses = (db.prepare(`SELECT status FROM runs WHERE batch_id = ?`).all(batchId) as { status: RunStatus }[]).map((r) => r.status);
  const at = now.toISOString();
  if (statuses.some((s) => s === "defined" || isActiveStatus(s))) {
    if (b.status !== "running" || b.finished_at) {
      db.prepare(`UPDATE batches SET status = 'running', finished_at = NULL, updated_at = ? WHERE id = ?`).run(at, batchId);
    }
    return "running";
  }
  const final: BatchRow["status"] = statuses.every((s) => s === "succeeded" || s === "partial") ? "completed" : "attention";
  if (b.status !== final || !b.finished_at) {
    db.prepare(`UPDATE batches SET status = ?, finished_at = ?, updated_at = ? WHERE id = ?`).run(final, at, at, batchId);
  }
  return final;
}
