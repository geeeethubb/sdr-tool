/**
 * Background research runs on Vercel (docs/vercel/DESIGN.md §2): the run budget, lease staleness without pid
 * liveness, atomic claims, the interruption cap, after() registration, and the batch runner's invocation budget.
 *
 * Research orchestrators and providers are mocked (no network), next/server `after` is replaced by a recorder, VERCEL
 * is stubbed per test (unset = local behaviour). Temp database files only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({
  company: null as null | ((db: any, input: any, ctx: any) => Promise<any>),
  discovery: null as null | ((db: any, input: any, ctx: any) => Promise<any>),
  afterCalls: [] as unknown[],
  afterThrows: false,
}));

vi.mock("next/server", async (importOriginal) => {
  const real = await importOriginal<typeof import("next/server")>();
  return {
    ...real,
    after: (task: unknown) => {
      if (h.afterThrows) throw new Error("`after` was called outside a request scope.");
      h.afterCalls.push(task);
    },
  };
});
vi.mock("../src/lib/research/company", () => ({
  executeCompanyResearch: (db: unknown, input: unknown, ctx: unknown) => h.company!(db, input, ctx),
}));
vi.mock("../src/lib/research/discovery", () => ({
  executeDiscovery: (db: unknown, input: unknown, ctx: unknown) => h.discovery!(db, input, ctx),
}));
vi.mock("../src/lib/research/providers", () => ({
  SEARCH_NOT_CONFIGURED_REASON: "Live research needs ANTHROPIC_API_KEY (Claude web search)",
  getResearchProvider: () => ({
    name: "fixture" as const,
    label: "Fixture",
    research: async () => {
      throw new Error("no web research in unit tests");
    },
  }),
  getProviderStatus: () => ({
    search: { provider: "fixture", configured: true, label: "Fixture", model: null },
    apollo: { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: { provider: "none", configured: false },
    sdrName: "Nick",
    callbackNumber: null,
  }),
}));
vi.mock("../src/lib/research/geocode", () => ({ getGeocoder: () => null }));

import { openDb, type DB } from "../src/lib/db";
import { ensureWorkspace, firstBatchRunId } from "../src/lib/batch/bootstrap";
import {
  claimRunRow,
  createRun,
  DEFAULT_RUN_TIMEOUT_MS,
  executeRun,
  GAVE_UP_ATTEMPT_ERROR,
  GAVE_UP_REASON,
  getRunRow,
  getRunView,
  interruptedStreak,
  INTERRUPTED_ERROR,
  isLeaseStale,
  leaseMs,
  leaseRenewMs,
  LEASE_MS,
  LEASE_RENEW_MS,
  MAX_INTERRUPTED_ATTEMPTS,
  orphanedQueuedMs,
  processBootId,
  requeueStale,
  RESUMED_REASON,
  resumeOrphanedRuns,
  retryRun,
  runTask,
  runTimeoutMs,
  softDeadlineAt,
  startRun,
  VERCEL_LEASE_MS,
  VERCEL_LEASE_RENEW_MS,
  VERCEL_ORPHANED_QUEUED_MS,
  VERCEL_RUN_TIMEOUT_MS,
} from "../src/lib/batch/runs";
import { awaitBatchIdle, launchBatch, resumeBatch } from "../src/lib/batch/runner";
import { batchView } from "../src/lib/batch/views";
import { fitsInInvocation, keepAlive, onVercel, VERCEL_MAX_DURATION_S } from "../src/lib/batch/platform";
import { setSetting } from "../src/lib/repo";
import type { CompanyResearchResult, DiscoveryResult, ResearchContext } from "../src/lib/research/context";
import {
  attemptsOf,
  deadPid,
  finishCompanySlotElsewhere,
  holdElsewhere,
  insertBrief,
  insertSearch,
  interruptedClaim,
  LONG_AGO,
  queueFirstBatch,
  removeDbFiles,
  tempDbFile,
} from "./helpers/vercel-runs";

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const open: { db: DB; file: string }[] = [];
function tempDb(file = tempDbFile()): DB {
  const db = openDb(file);
  open.push({ db, file });
  return db;
}

let companyCalls: { query: string; ctx: ResearchContext }[];
let discoveryCalls: { name: string; ctx: ResearchContext }[];
/** When set, company research waits for this before finishing (or for the run's abort signal). */
let companyGate: Promise<void> | null;

beforeEach(() => {
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("SDR_RUN_TIMEOUT_MS", "");
  h.afterCalls = [];
  h.afterThrows = false;
  companyCalls = [];
  discoveryCalls = [];
  companyGate = null;
  h.company = async (db: DB, input: { query: string }, ctx: ResearchContext): Promise<CompanyResearchResult> => {
    companyCalls.push({ query: input.query, ctx });
    if (companyGate) {
      await Promise.race([companyGate, new Promise<void>((r) => ctx.signal?.addEventListener("abort", () => r()))]);
      if (ctx.signal?.aborted) throw new Error("aborted");
    } else await sleep(5);
    const briefId = insertBrief(db, ctx.runId);
    return { status: "succeeded", mode: "fixture", briefId, queries: [input.query], statusReason: null, sources: [], sufficientForDiscovery: true };
  };
  h.discovery = async (db: DB, input: { query: string; name?: string; referenceBriefId?: string }, ctx: ResearchContext): Promise<DiscoveryResult> => {
    discoveryCalls.push({ name: input.name ?? input.query, ctx });
    await sleep(5);
    const searchId = insertSearch(db, ctx.runId, input.referenceBriefId ?? null);
    return {
      status: "succeeded",
      mode: "fixture",
      savedSearchId: searchId,
      queries: [input.query],
      criteria: null as unknown as DiscoveryResult["criteria"],
      resultCount: 2,
      statusReason: null,
      sources: [],
    };
  };
});

afterEach(async () => {
  vi.useRealTimers();
  const closed = open.splice(0);
  for (const { db } of closed) await awaitBatchIdle(db);
  for (const { db } of closed) db.close();
  for (const file of new Set(closed.map((c) => c.file))) removeDbFiles(file);
  vi.unstubAllEnvs();
});

function adHocCompany(db: DB, query = "Acme Foods"): string {
  return createRun(db, { kind: "company_research", label: `Research: ${query}`, input: { query } });
}

function setVercel(on: boolean): void {
  vi.stubEnv("VERCEL", on ? "1" : "");
}

/* ------------------------------------------------------------------ */
/* Run budget                                                          */
/* ------------------------------------------------------------------ */

describe("run budget", () => {
  it("runTimeoutMs is 15 minutes locally and at most 700 s on Vercel, unless SDR_RUN_TIMEOUT_MS overrides", () => {
    expect(runTimeoutMs({})).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(DEFAULT_RUN_TIMEOUT_MS).toBe(15 * 60_000);
    expect(runTimeoutMs({ VERCEL: "1" })).toBe(VERCEL_RUN_TIMEOUT_MS);
    expect(VERCEL_RUN_TIMEOUT_MS).toBeLessThanOrEqual(700_000);
    expect(runTimeoutMs({ VERCEL: "1", SDR_RUN_TIMEOUT_MS: "120000" })).toBe(120_000);
    expect(runTimeoutMs({ SDR_RUN_TIMEOUT_MS: "5000" })).toBe(5000);
    // Invalid / empty overrides fall back to the environment's default.
    expect(runTimeoutMs({ VERCEL: "1", SDR_RUN_TIMEOUT_MS: "abc" })).toBe(VERCEL_RUN_TIMEOUT_MS);
    expect(runTimeoutMs({ VERCEL: "1", SDR_RUN_TIMEOUT_MS: "" })).toBe(VERCEL_RUN_TIMEOUT_MS);
    expect(runTimeoutMs({ SDR_RUN_TIMEOUT_MS: "-1" })).toBe(DEFAULT_RUN_TIMEOUT_MS);
  });

  it("the Vercel soft deadline comes before the hard limit, inside 700 s, leaving time to save within maxDuration", () => {
    const limit = runTimeoutMs({ VERCEL: "1" });
    const soft = softDeadlineAt(0, limit);
    expect(soft).toBeLessThan(limit);
    expect(soft).toBeLessThanOrEqual(700_000);
    expect(soft).toBe(560_000);
    expect(limit + 60_000).toBeLessThanOrEqual(VERCEL_MAX_DURATION_S * 1000);
  });

  it("leases and the orphaned-queued delay are shorter on Vercel; local values are unchanged", () => {
    expect(leaseMs({})).toBe(LEASE_MS);
    expect(LEASE_MS).toBe(10 * 60_000);
    expect(leaseRenewMs({})).toBe(LEASE_RENEW_MS);
    expect(LEASE_RENEW_MS).toBe(60_000);
    expect(orphanedQueuedMs({})).toBe(30_000);
    expect(leaseMs({ VERCEL: "1" })).toBe(VERCEL_LEASE_MS);
    expect(VERCEL_LEASE_MS).toBe(3 * 60_000);
    expect(leaseRenewMs({ VERCEL: "1" })).toBe(VERCEL_LEASE_RENEW_MS);
    expect(VERCEL_LEASE_RENEW_MS).toBe(30_000);
    expect(orphanedQueuedMs({ VERCEL: "1" })).toBe(VERCEL_ORPHANED_QUEUED_MS);
    expect(VERCEL_ORPHANED_QUEUED_MS).toBe(90_000);
    expect(onVercel({})).toBe(false);
    expect(onVercel({ VERCEL: "" })).toBe(false);
    expect(onVercel({ VERCEL: "1" })).toBe(true);
  });

  it("fitsInInvocation: a whole run plus the save margin must fit before maxDuration", () => {
    expect(fitsInInvocation(0, 700_000, 0)).toBe(true);
    expect(fitsInInvocation(0, 700_000, 40_000)).toBe(true);
    expect(fitsInInvocation(0, 700_000, 40_001)).toBe(false);
    expect(fitsInInvocation(0, 740_001, 0)).toBe(false);
  });

  it("a run on Vercel gets a 700 s budget (soft deadline 560 s) and a 3-minute lease", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    let leaseUntil: string | null = null;
    const inner = h.company!;
    h.company = async (d: DB, input: any, ctx: ResearchContext) => {
      leaseUntil = getRunRow(d, ctx.runId)!.lease_until;
      return inner(d, input, ctx);
    };
    const t0 = Date.now();
    const v = await executeRun(db, id);
    const t1 = Date.now();
    expect(v.status).toBe("succeeded");
    const ctx = companyCalls[0].ctx;
    // Computed between t0 and t1: start + 560 s.
    expect(ctx.deadlineAt! - t0).toBeGreaterThanOrEqual(560_000);
    expect(ctx.deadlineAt! - t1).toBeLessThanOrEqual(560_000);
    const lease = Date.parse(leaseUntil!);
    expect(lease - t0).toBeGreaterThanOrEqual(VERCEL_LEASE_MS - 1_000);
    expect(lease - t1).toBeLessThanOrEqual(VERCEL_LEASE_MS);
  });

  it("locally a run keeps the 15-minute budget and the 10-minute lease", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    let leaseUntil: string | null = null;
    const inner = h.company!;
    h.company = async (d: DB, input: any, ctx: ResearchContext) => {
      leaseUntil = getRunRow(d, ctx.runId)!.lease_until;
      return inner(d, input, ctx);
    };
    const t0 = Date.now();
    await executeRun(db, id);
    expect(companyCalls[0].ctx.deadlineAt! - t0).toBeGreaterThanOrEqual(12 * 60_000 - 1_000);
    expect(Date.parse(leaseUntil!) - t0).toBeGreaterThanOrEqual(LEASE_MS - 1_000);
  });
});

/* ------------------------------------------------------------------ */
/* Lease staleness                                                     */
/* ------------------------------------------------------------------ */

describe("lease staleness", () => {
  function runningRow(db: DB, o: { leaseMsFromNow: number; owner?: { pid: number; bootId: string } | null }) {
    const id = adHocCompany(db);
    const until = new Date(Date.now() + o.leaseMsFromNow).toISOString();
    db.prepare(`UPDATE runs SET status = 'running', attempt_count = 1, lease_until = ? WHERE id = ?`).run(until, id);
    if (o.owner) setSetting(db, `run_lease_owner:${id}`, { ...o.owner, at: new Date().toISOString() });
    return getRunRow(db, id)!;
  }

  it("locally a valid lease whose owner process is gone is stale (pid liveness); on Vercel it is not", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const r = runningRow(db, { leaseMsFromNow: 120_000, owner: { pid: deadPid(), bootId: "boot_other" } });
    expect(isLeaseStale(db, r)).toBe(true);
    setVercel(true);
    expect(isLeaseStale(db, r)).toBe(false);
  });

  it("a valid lease held by a live process is respected in both modes", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const r = runningRow(db, { leaseMsFromNow: 120_000, owner: { pid: process.ppid, bootId: "boot_other" } });
    expect(isLeaseStale(db, r)).toBe(false);
    setVercel(true);
    expect(isLeaseStale(db, r)).toBe(false);
  });

  it("an expired lease is stale in both modes, whoever owns it", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const r = runningRow(db, { leaseMsFromNow: -1_000, owner: { pid: process.ppid, bootId: "boot_other" } });
    expect(isLeaseStale(db, r)).toBe(true);
    setVercel(true);
    expect(isLeaseStale(db, r)).toBe(true);
    const noLease = { ...r, lease_until: null };
    expect(isLeaseStale(db, noLease)).toBe(true);
  });

  it("a valid lease claimed by this instance that no longer runs it is stale in both modes", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const r = runningRow(db, { leaseMsFromNow: 120_000, owner: { pid: process.pid, bootId: processBootId() } });
    expect(isLeaseStale(db, r)).toBe(true);
    setVercel(true);
    expect(isLeaseStale(db, r)).toBe(true);
  });

  it("a run executing in this instance is never stale", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    let release!: () => void;
    companyGate = new Promise<void>((r) => (release = r));
    startRun(db, id);
    await sleep(20);
    const r = getRunRow(db, id)!;
    expect(r.status).toBe("running");
    expect(isLeaseStale(db, r, Date.parse(r.lease_until!) + 60_000)).toBe(false);
    release();
    await awaitBatchIdle(db);
    expect(getRunView(db, id)!.status).toBe("succeeded");
  });

  it("on Vercel a run another instance holds is not re-claimed until its lease runs out", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    holdElsewhere(db, id);
    expect((await executeRun(db, id)).status).toBe("running");
    expect(resumeOrphanedRuns(db)).toEqual([]);
    expect(companyCalls).toHaveLength(0);
    // The lease runs out (the other instance stopped renewing it): the next resume re-claims it.
    db.prepare(`UPDATE runs SET lease_until = ? WHERE id = ?`).run(LONG_AGO, id);
    expect(resumeOrphanedRuns(db)).toEqual([id]);
    await awaitBatchIdle(db);
    expect(companyCalls).toHaveLength(1);
    expect(getRunView(db, id)).toMatchObject({ status: "succeeded", attemptCount: 2 });
    expect(attemptsOf(db, id).map((a) => [a.attempt_no, a.status, a.error])).toEqual([
      [1, "failed", INTERRUPTED_ERROR],
      [2, "succeeded", null],
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Atomic claims                                                       */
/* ------------------------------------------------------------------ */

describe("atomic claims", () => {
  it("two claimers that read the same queued run: exactly one wins, the other writes nothing", () => {
    const file = tempDbFile();
    const a = tempDb(file);
    ensureWorkspace(a);
    const b = tempDb(file); // a second connection, as another instance would have
    const id = adHocCompany(a);
    const snapA = getRunRow(a, id)!;
    const snapB = getRunRow(b, id)!;
    const at = new Date().toISOString();
    const wonA = a.transaction(() => claimRunRow(a, snapA, at)).immediate();
    const wonB = b.transaction(() => claimRunRow(b, snapB, at)).immediate();
    expect(wonA).not.toBeNull();
    expect(wonA!.attemptNo).toBe(1);
    expect(wonB).toBeNull();
    expect(getRunRow(b, id)).toMatchObject({ status: "running", attempt_count: 1 });
    expect(attemptsOf(b, id)).toHaveLength(1);
  });

  it("two claimers that both judged a running run stale: exactly one re-claims it", () => {
    const file = tempDbFile();
    const a = tempDb(file);
    ensureWorkspace(a);
    const b = tempDb(file);
    const id = adHocCompany(a);
    interruptedClaim(a, id);
    const snapA = getRunRow(a, id)!;
    const snapB = getRunRow(b, id)!;
    expect(isLeaseStale(a, snapA)).toBe(true);
    const at = new Date().toISOString();
    const wins = [b.transaction(() => claimRunRow(b, snapB, at)).immediate(), a.transaction(() => claimRunRow(a, snapA, at)).immediate()];
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect(getRunRow(a, id)).toMatchObject({ status: "running", attempt_count: 2 });
    expect(attemptsOf(a, id).map((x) => [x.attempt_no, x.status])).toEqual([
      [1, "failed"],
      [2, "running"],
    ]);
  });

  it("a stale snapshot never re-queues a run whose owner renewed its lease meanwhile", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    interruptedClaim(db, id);
    const stale = getRunRow(db, id)!;
    // The owner was only slow: it renews the lease before this instance acts on its stale read.
    db.prepare(`UPDATE runs SET lease_until = ? WHERE id = ?`).run(new Date(Date.now() + 60_000).toISOString(), id);
    expect(requeueStale(db, stale, new Date().toISOString())).toBe(false);
    expect(getRunRow(db, id)).toMatchObject({ status: "running", attempt_count: 1 });
    expect(attemptsOf(db, id)[0].finished_at).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Interruption cap                                                    */
/* ------------------------------------------------------------------ */

describe("resume cap on Vercel", () => {
  it("a run interrupted MAX_INTERRUPTED_ATTEMPTS times in a row ends failed with a clear reason instead of looping", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    expect(MAX_INTERRUPTED_ATTEMPTS).toBe(3);
    for (let n = 1; n < MAX_INTERRUPTED_ATTEMPTS; n++) {
      interruptedClaim(db, id);
      expect(interruptedStreak(db, getRunRow(db, id)!)).toBe(n);
      expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(true);
      expect(getRunRow(db, id)!.status).toBe("queued");
    }
    interruptedClaim(db, id);
    expect(interruptedStreak(db, getRunRow(db, id)!)).toBe(MAX_INTERRUPTED_ATTEMPTS);
    expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(false);
    const row = getRunRow(db, id)!;
    expect(row).toMatchObject({ status: "failed", status_reason: GAVE_UP_REASON, lease_until: null, attempt_count: MAX_INTERRUPTED_ATTEMPTS });
    expect(row.finished_at).toBeTruthy();
    expect(row.last_error).toMatch(/interrupted attempts/);
    expect(GAVE_UP_REASON).toMatch(/Retry this run/);
    // The given-up attempt is marked as such (not as one more interruption), so it ends the streak.
    expect(attemptsOf(db, id).map((a) => [a.status, a.error])).toEqual([
      ...Array.from({ length: MAX_INTERRUPTED_ATTEMPTS - 1 }, () => ["failed", INTERRUPTED_ERROR]),
      ["failed", GAVE_UP_ATTEMPT_ERROR],
    ]);
    expect(GAVE_UP_ATTEMPT_ERROR).not.toBe(INTERRUPTED_ERROR);
    const audit =db.prepare(`SELECT action FROM audit_log WHERE entity_id = ? ORDER BY rowid`).all(id) as { action: string }[];
    expect(audit.map((a) => a.action)).toContain("gave_up");

    // Nothing resumes it again (cron / page poll), and research never ran.
    expect(resumeBatch(db).adHoc).toEqual([]);
    await awaitBatchIdle(db);
    expect(companyCalls).toHaveLength(0);
    expect(getRunView(db, id)).toMatchObject({ status: "failed", canRetry: true });

    // A manual retry runs it, and a later interruption starts a new streak.
    retryRun(db, id);
    await awaitBatchIdle(db);
    expect(getRunView(db, id)).toMatchObject({ status: "succeeded", attemptCount: MAX_INTERRUPTED_ATTEMPTS + 1 });
    db.prepare(`UPDATE runs SET status = 'queued' WHERE id = ?`).run(id);
    interruptedClaim(db, id);
    expect(interruptedStreak(db, getRunRow(db, id)!)).toBe(1);
  });

  it("the claim path gives up too: a stale run at the cap is not executed again", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    for (let n = 1; n < MAX_INTERRUPTED_ATTEMPTS; n++) {
      interruptedClaim(db, id);
      expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(true);
    }
    interruptedClaim(db, id);
    // A direct re-claim (retry of a stale running run, or the batch runner) instead of a re-queue.
    const v = await executeRun(db, id);
    expect(v).toMatchObject({ status: "failed", statusReason: GAVE_UP_REASON });
    expect(companyCalls).toHaveLength(0);
  });

  /** Interrupt the run (re-queue path) until it is given up: MAX_INTERRUPTED_ATTEMPTS interrupted attempts in a row. */
  function interruptUntilGivenUp(db: DB, id: string): void {
    for (let n = 1; n < MAX_INTERRUPTED_ATTEMPTS; n++) {
      interruptedClaim(db, id);
      expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(true);
    }
    interruptedClaim(db, id);
    expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(false);
    expect(getRunRow(db, id)).toMatchObject({ status: "failed", status_reason: GAVE_UP_REASON });
  }

  /** What retryRun writes before it starts the run (the start itself is then lost: the invocation ended). */
  function retryQueued(db: DB, id: string): void {
    expect(
      db.prepare(`UPDATE runs SET status = 'queued', status_reason = NULL, lease_until = NULL WHERE id = ? AND status = 'failed'`).run(id).changes,
    ).toBe(1);
  }

  it("after a give-up, a retried run gets a fresh allowance: its first interruption is resumed, the cap applies again", () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    interruptUntilGivenUp(db, id);

    retryQueued(db, id);
    interruptedClaim(db, id); // the retried attempt's invocation is lost once
    expect(interruptedStreak(db, getRunRow(db, id)!)).toBe(1);
    expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(true);
    expect(getRunRow(db, id)).toMatchObject({ status: "queued", status_reason: RESUMED_REASON });

    // The new streak still ends at the cap, with the same clear reason.
    interruptedClaim(db, id);
    expect(interruptedStreak(db, getRunRow(db, id)!)).toBe(2);
    expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(true);
    interruptedClaim(db, id);
    expect(interruptedStreak(db, getRunRow(db, id)!)).toBe(MAX_INTERRUPTED_ATTEMPTS);
    expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(false);
    expect(getRunRow(db, id)).toMatchObject({ status: "failed", status_reason: GAVE_UP_REASON, attempt_count: 2 * MAX_INTERRUPTED_ATTEMPTS });
    const streak = [
      ...Array.from({ length: MAX_INTERRUPTED_ATTEMPTS - 1 }, () => ["failed", INTERRUPTED_ERROR]),
      ["failed", GAVE_UP_ATTEMPT_ERROR],
    ];
    expect(attemptsOf(db, id).map((a) => [a.status, a.error])).toEqual([...streak, ...streak]);
  });

  it("after a give-up and a retry, the cron resume and the direct claim both resume an interrupted attempt", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    // Cron / page poll: re-queue and start.
    const a = adHocCompany(db, "Alpha Foods");
    interruptUntilGivenUp(db, a);
    retryQueued(db, a);
    interruptedClaim(db, a);
    expect(resumeBatch(db).adHoc).toEqual([a]);
    await awaitBatchIdle(db);
    expect(getRunView(db, a)).toMatchObject({ status: "succeeded", attemptCount: MAX_INTERRUPTED_ATTEMPTS + 2 });
    // Direct re-claim of the stale running run (batch runner, Retry on a stale run).
    const b = adHocCompany(db, "Beta Foods");
    interruptUntilGivenUp(db, b);
    retryQueued(db, b);
    interruptedClaim(db, b);
    expect(await executeRun(db, b)).toMatchObject({ status: "succeeded", attemptCount: MAX_INTERRUPTED_ATTEMPTS + 2 });
    expect(companyCalls.map((c) => c.query)).toEqual(["Alpha Foods", "Beta Foods"]);
  });

  it("a finished attempt breaks the streak", () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    interruptedClaim(db, id);
    requeueStale(db, getRunRow(db, id)!, new Date().toISOString());
    // Attempt 2 finishes (failed for another reason), then the run is retried and interrupted twice more.
    const r2 = getRunRow(db, id)!;
    db.transaction(() => claimRunRow(db, r2, new Date().toISOString())).immediate();
    db.prepare(`UPDATE run_attempts SET status = 'failed', error = 'Timed out after 700000 ms', finished_at = ? WHERE run_id = ? AND attempt_no = 2`).run(
      new Date().toISOString(),
      id,
    );
    db.prepare(`UPDATE runs SET status = 'queued', lease_until = NULL WHERE id = ?`).run(id);
    interruptedClaim(db, id);
    requeueStale(db, getRunRow(db, id)!, new Date().toISOString());
    interruptedClaim(db, id);
    expect(interruptedStreak(db, getRunRow(db, id)!)).toBe(2);
    expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(true);
  });

  it("locally there is no cap (a restart-interrupted run is always resumed, as before)", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    for (let n = 1; n <= MAX_INTERRUPTED_ATTEMPTS + 1; n++) {
      interruptedClaim(db, id);
      expect(requeueStale(db, getRunRow(db, id)!, new Date().toISOString())).toBe(true);
    }
    interruptedClaim(db, id);
    expect(resumeOrphanedRuns(db)).toEqual([id]);
    await awaitBatchIdle(db);
    expect(getRunView(db, id)).toMatchObject({ status: "succeeded", attemptCount: MAX_INTERRUPTED_ATTEMPTS + 3 });
  });
});

/* ------------------------------------------------------------------ */
/* after() registration                                                */
/* ------------------------------------------------------------------ */

/** Await every promise registered with after(), including ones registered while awaiting (dependents, re-queues). */
async function drainAfter(): Promise<void> {
  for (let seen = 0; seen < h.afterCalls.length; ) {
    const batch = h.afterCalls.slice(seen);
    seen = h.afterCalls.length;
    await Promise.all(batch as Promise<unknown>[]);
  }
}

describe("after() registration", () => {
  it("locally nothing is registered (next start would otherwise wait for research on shutdown)", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    startRun(db, id);
    launchBatch(db);
    await awaitBatchIdle(db);
    expect(h.afterCalls).toHaveLength(0);
    expect(getRunView(db, id)!.status).toBe("succeeded");
    expect(batchView(db).status).toBe("completed");
  });

  it("on Vercel startRun registers the run's task with after()", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    startRun(db, id);
    expect(h.afterCalls).toHaveLength(1);
    expect(h.afterCalls[0]).toBeInstanceOf(Promise);
    expect(h.afterCalls[0]).toBe(runTask(db, id));
    const v = (await h.afterCalls[0]) as { status: string };
    expect(v.status).toBe("succeeded");
  });

  it("on Vercel the batch runner is registered, and the registered promises cover the whole batch", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    launchBatch(db);
    expect(h.afterCalls.length).toBeGreaterThanOrEqual(1);
    await drainAfter();
    // Once everything registered has settled the batch is done: the invocation would have stayed alive long enough.
    expect(batchView(db).status).toBe("completed");
    expect(companyCalls).toHaveLength(3);
    expect(discoveryCalls).toHaveLength(3);
  });

  it("after() throwing outside a request scope breaks nothing (tests, scripts, timers)", async () => {
    setVercel(true);
    h.afterThrows = true;
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    expect(() => startRun(db, id)).not.toThrow();
    expect(() => launchBatch(db)).not.toThrow();
    expect(keepAlive(Promise.resolve())).toBe(false);
    await awaitBatchIdle(db);
    expect(getRunView(db, id)!.status).toBe("succeeded");
    expect(batchView(db).status).toBe("completed");
  });

  it("keepAlive reports whether it registered", () => {
    expect(keepAlive(Promise.resolve(), {})).toBe(false);
    expect(keepAlive(Promise.resolve(), { VERCEL: "1" })).toBe(true);
    expect(h.afterCalls).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* Batch runner on Vercel                                              */
/* ------------------------------------------------------------------ */

describe("batch runner on Vercel", () => {
  it("does not wait on a company run another instance holds, and keeps discovery queued until it settles", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    queueFirstBatch(db);
    holdElsewhere(db, firstBatchRunId(1));
    const t0 = Date.now();
    expect(resumeBatch(db).runnerStarted).toBe(true);
    await awaitBatchIdle(db);
    expect(Date.now() - t0).toBeLessThan(5_000); // no 1 s polling of the held run
    expect(companyCalls.map((c) => c.query).sort()).toEqual(["True Story Foods", "World Pantry"].sort());
    expect(discoveryCalls).toHaveLength(0);
    for (const slot of [4, 5, 6]) expect(getRunRow(db, firstBatchRunId(slot))!.status).toBe("queued");
    expect(getRunRow(db, firstBatchRunId(1))!.status).toBe("running");
    expect(batchView(db).status).toBe("running");

    // The other instance finishes slot 1; the next resume (cron / poll) runs discovery in phase order, once each.
    finishCompanySlotElsewhere(db, 1);
    expect(resumeBatch(db).runnerStarted).toBe(true);
    await awaitBatchIdle(db);
    expect(discoveryCalls).toHaveLength(3);
    expect(companyCalls).toHaveLength(2);
    expect(batchView(db).status).toBe("completed");
    for (const slot of [4, 5, 6]) expect(getRunRow(db, firstBatchRunId(slot))!.attempt_count).toBe(1);
  });

  it("starts the second phase only while a whole run still fits in the invocation; the next resume continues", async () => {
    setVercel(true);
    vi.stubEnv("SDR_RUN_TIMEOUT_MS", "740001"); // a run plus the save margin no longer fits after the first phase
    const db = tempDb();
    ensureWorkspace(db);
    launchBatch(db);
    await awaitBatchIdle(db);
    expect(companyCalls).toHaveLength(3);
    expect(discoveryCalls).toHaveLength(0);
    for (const slot of [4, 5, 6]) expect(getRunRow(db, firstBatchRunId(slot))!.status).toBe("queued");
    expect(batchView(db).status).toBe("running");

    // A fresh invocation: its runner's first phase is discovery.
    expect(resumeBatch(db).runnerStarted).toBe(true);
    await awaitBatchIdle(db);
    expect(discoveryCalls).toHaveLength(3);
    expect(batchView(db).status).toBe("completed");
  });

  it("locally the whole batch runs in one go, as before", async () => {
    vi.stubEnv("SDR_RUN_TIMEOUT_MS", "740001");
    const db = tempDb();
    ensureWorkspace(db);
    launchBatch(db);
    await awaitBatchIdle(db);
    expect(companyCalls).toHaveLength(3);
    expect(discoveryCalls).toHaveLength(3);
    expect(batchView(db).status).toBe("completed");
  });

  it("dependents re-queued late in an invocation wait for a fresh one; early ones start right away", async () => {
    setVercel(true);
    const db = tempDb();
    ensureWorkspace(db);
    const blockedDependent = (dep: string) => {
      const d = createRun(db, { kind: "discovery", label: "Discover: like it", input: { query: "like it", kind: "plain", referenceRunId: dep } });
      db.prepare(`UPDATE runs SET status = 'blocked', finished_at = ? WHERE id = ?`).run(new Date().toISOString(), d);
      return d;
    };

    // No room left for a whole run after this one: the dependent is re-queued but not started here.
    vi.stubEnv("SDR_RUN_TIMEOUT_MS", "740001");
    const a = adHocCompany(db, "Late Co");
    const d1 = blockedDependent(a);
    await executeRun(db, a);
    expect(getRunRow(db, d1)!.status).toBe("queued");
    expect(discoveryCalls).toHaveLength(0);
    expect(resumeOrphanedRuns(db, Date.now() + 60_000)).toEqual([]); // < 90 s: still the creator's to start
    expect(resumeOrphanedRuns(db, Date.now() + VERCEL_ORPHANED_QUEUED_MS + 1_000)).toEqual([d1]);
    await awaitBatchIdle(db);
    expect(getRunView(db, d1)!.status).toBe("succeeded");

    // Plenty of room (default 700 s budget, a quick run): the dependent starts in the same invocation.
    vi.stubEnv("SDR_RUN_TIMEOUT_MS", "");
    const b = adHocCompany(db, "Early Co");
    const d2 = blockedDependent(b);
    await executeRun(db, b);
    await awaitBatchIdle(db);
    expect(getRunView(db, d2)!.status).toBe("succeeded");
    expect(discoveryCalls).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ */
/* Lost lease                                                          */
/* ------------------------------------------------------------------ */

describe("lost lease", () => {
  async function takeoverScenario() {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const db = tempDb();
    ensureWorkspace(db);
    const id = adHocCompany(db);
    let release!: () => void;
    companyGate = new Promise<void>((r) => (release = r));
    const p = executeRun(db, id);
    await sleep(20);
    expect(getRunRow(db, id)!.status).toBe("running");
    // Another instance re-claimed the run (its lease had run out while this one was paused).
    db.prepare(`UPDATE runs SET attempt_count = attempt_count + 1, lease_until = ? WHERE id = ?`).run(new Date(Date.now() + 60_000).toISOString(), id);
    vi.advanceTimersByTime(leaseRenewMs() + 10);
    await sleep(20);
    const aborted = companyCalls[0].ctx.signal!.aborted;
    release();
    await p;
    return { db, id, aborted };
  }

  it("on Vercel an attempt that lost its lease stops researching; the new owner's state is kept", async () => {
    setVercel(true);
    const { db, id, aborted } = await takeoverScenario();
    expect(aborted).toBe(true);
    expect(getRunRow(db, id)).toMatchObject({ status: "running", attempt_count: 2 });
  });

  it("locally the attempt is not stopped (unchanged)", async () => {
    const { db, id, aborted } = await takeoverScenario();
    expect(aborted).toBe(false);
    expect(getRunRow(db, id)).toMatchObject({ status: "running", attempt_count: 2 });
  });
});

/* ------------------------------------------------------------------ */
/* Lease renewal errors                                                */
/* ------------------------------------------------------------------ */

describe("lease renewal errors", () => {
  const spies: { mockRestore: () => void }[] = [];
  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  /** Make the next `remaining` lease renewals throw, as a transient Turso network error or SQLITE_BUSY would. */
  function failingRenewals(db: DB): { remaining: number; thrown: number } {
    const state = { remaining: 0, thrown: 0 };
    const realPrepare = db.prepare.bind(db);
    const spy = vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
      if (state.remaining > 0 && sql.startsWith("UPDATE runs SET lease_until = ?")) {
        state.remaining--;
        state.thrown++;
        throw Object.assign(new Error("SQLITE_BUSY: database is locked"), { code: "SQLITE_BUSY" });
      }
      return realPrepare(sql);
    }) as any);
    spies.push(spy);
    return state;
  }

  function quietConsole(kind: "warn" | "error") {
    const spy = vi.spyOn(console, kind).mockImplementation(() => undefined);
    spies.push(spy);
    return spy;
  }

  /** Start a gated run with fake intervals; returns helpers to tick the renewal timer and finish the run. */
  async function gatedRun(db: DB) {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const id = adHocCompany(db);
    let release!: () => void;
    companyGate = new Promise<void>((r) => (release = r));
    const p = executeRun(db, id);
    p.catch(() => undefined);
    await sleep(20);
    expect(getRunRow(db, id)!.status).toBe("running");
    return {
      id,
      p,
      release,
      timers: vi.getTimerCount(),
      tick: () => vi.advanceTimersByTime(leaseRenewMs() + 10),
      leaseLeftMs: () => Date.parse(getRunRow(db, id)!.lease_until!) - Date.now(),
      aborted: () => companyCalls[0].ctx.signal!.aborted,
    };
  }

  it("on Vercel failed renewals are tried again on the next tick, and the lost-lease check keeps working", async () => {
    setVercel(true);
    const warn = quietConsole("warn");
    const db = tempDb();
    ensureWorkspace(db);
    const renewals = failingRenewals(db);
    const run = await gatedRun(db);

    // Three renewals in a row fail (Hrana network error, SQLITE_BUSY while another instance writes).
    renewals.remaining = 3;
    for (let i = 0; i < 3; i++) run.tick();
    expect(renewals.thrown).toBe(3);
    expect(vi.getTimerCount()).toBe(run.timers); // the renewal timer is still running
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[0].join(" ")).toMatch(/attempt 1 could not renew its lease; trying again in 30 s: SQLITE_BUSY/);

    // The lease is about to run out; the next renewal succeeds and extends it to a full lease again.
    db.prepare(`UPDATE runs SET lease_until = ? WHERE id = ?`).run(new Date(Date.now() + 5_000).toISOString(), run.id);
    run.tick();
    expect(run.leaseLeftMs()).toBeGreaterThan(VERCEL_LEASE_MS - 10_000);
    expect(run.aborted()).toBe(false);

    // One more failure, then another instance re-claims the run: the next renewal still notices and stops this attempt.
    renewals.remaining = 1;
    run.tick();
    db.prepare(`UPDATE runs SET attempt_count = attempt_count + 1, lease_until = ? WHERE id = ?`).run(
      new Date(Date.now() + 60_000).toISOString(),
      run.id,
    );
    expect(run.aborted()).toBe(false);
    run.tick();
    expect(run.aborted()).toBe(true);
    run.release();
    await run.p;
    // The new owner's state is kept; this attempt only closed its own attempt row.
    expect(getRunRow(db, run.id)).toMatchObject({ status: "running", attempt_count: 2 });
    expect(attemptsOf(db, run.id)[0]).toMatchObject({ attempt_no: 1, status: "failed" });
  });

  it("locally a failed renewal is tried again on the next tick too", async () => {
    const warn = quietConsole("warn");
    const db = tempDb();
    ensureWorkspace(db);
    const renewals = failingRenewals(db);
    const run = await gatedRun(db);
    renewals.remaining = 1;
    run.tick();
    expect(renewals.thrown).toBe(1);
    expect(vi.getTimerCount()).toBe(run.timers);
    expect(warn.mock.calls[0].join(" ")).toMatch(/trying again in 60 s/);
    db.prepare(`UPDATE runs SET lease_until = ? WHERE id = ?`).run(new Date(Date.now() + 5_000).toISOString(), run.id);
    run.tick();
    expect(run.leaseLeftMs()).toBeGreaterThan(LEASE_MS - 10_000);
    run.release();
    expect((await run.p).status).toBe("succeeded");
  });

  // Skipped on the local libsql driver: after close() the run's own finishRun calls db.transaction(), and the libsql
  // wrapper's transaction() / inTransaction on a closed connection panic in native code (process abort) where
  // better-sqlite3 throws a TypeError. See the RUNS (review fixes) request to DRIVER in docs/vercel/HANDOFF.md.
  it.skipIf(process.env.SDR_DB_DRIVER === "libsql")("a closed database stops the renewal timer instead of retrying every tick", async () => {
    setVercel(true);
    const warn = quietConsole("warn");
    quietConsole("error"); // the run cannot save its results into a closed database
    const file = tempDbFile();
    const db = openDb(file); // not in `open`: closed here, mid-run
    try {
      ensureWorkspace(db);
      const run = await gatedRun(db);
      db.close();
      run.tick();
      expect(vi.getTimerCount()).toBe(run.timers - 1);
      run.tick();
      expect(warn).not.toHaveBeenCalled();
      run.release();
      await expect(run.p).rejects.toThrow();
    } finally {
      if (db.open) db.close();
      removeDbFiles(file);
    }
  });

  it("the renewal warning carries no URL path, query string or bearer token", async () => {
    setVercel(true);
    const warn = quietConsole("warn");
    const db = tempDb();
    ensureWorkspace(db);
    const realPrepare = db.prepare.bind(db);
    let fail = false;
    spies.push(
      vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
        if (fail && sql.startsWith("UPDATE runs SET lease_until = ?")) {
          fail = false;
          throw new Error(
            "Hrana: fetch to libsql://example-db-org.turso.io/v2/pipeline?authToken=PLACEHOLDER_TOKEN failed (authToken=PLACEHOLDER_TOKEN); Authorization: Bearer PLACEHOLDER_TOKEN",
          );
        }
        return realPrepare(sql);
      }) as any),
    );
    const run = await gatedRun(db);
    fail = true;
    run.tick();
    const text = warn.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(text).toMatch(/could not renew its lease.*libsql:\/\/example-db-org\.turso\.io failed/);
    expect(text).not.toMatch(/PLACEHOLDER_TOKEN|\/v2\/pipeline|\?/);
    run.release();
    expect((await run.p).status).toBe("succeeded");
  });
});
