/**
 * Run lifecycle + first-batch runner (R2a), with the research orchestrators, providers and geocoder mocked so the
 * tests do not depend on other modules' progress. Temp database files only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({
  company: null as null | ((db: any, input: any, ctx: any) => Promise<any>),
  discovery: null as null | ((db: any, input: any, ctx: any) => Promise<any>),
  research: null as null | { name: "claude" | "fixture"; label: string; research: (job: any, opts?: any) => Promise<any> },
}));

vi.mock("../src/lib/research/company", () => ({
  executeCompanyResearch: (db: unknown, input: unknown, ctx: unknown) => h.company!(db, input, ctx),
}));
vi.mock("../src/lib/research/discovery", () => ({
  executeDiscovery: (db: unknown, input: unknown, ctx: unknown) => h.discovery!(db, input, ctx),
}));
vi.mock("../src/lib/research/providers", () => ({
  SEARCH_NOT_CONFIGURED_REASON: "Live research needs ANTHROPIC_API_KEY (Claude web search)",
  getResearchProvider: () => h.research,
  getProviderStatus: () => ({
    search: h.research
      ? { provider: "fixture", configured: true, label: "Fixture", model: null }
      : { provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: null },
    apollo: { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: { provider: "none", configured: false },
    sdrName: "Nick",
    callbackNumber: null,
  }),
}));
vi.mock("../src/lib/research/geocode", () => ({ getGeocoder: () => null }));
vi.mock("../src/lib/research/territory", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/research/territory")>();
  const notImplemented = (e: unknown) => /not implemented/i.test(String(e instanceof Error ? e.message : e));
  return {
    ...real,
    getActiveTerritory: (db: import("../src/lib/db").DB) => {
      try {
        return real.getActiveTerritory(db);
      } catch (e) {
        if (!notImplemented(e)) throw e;
        return real.DEFAULT_TERRITORY;
      }
    },
    checkTerritory: (addr: any, cfg: any) => {
      try {
        return real.checkTerritory(addr, cfg);
      } catch (e) {
        if (!notImplemented(e)) throw e;
        return { status: "unverified", method: "none", zoneId: null, zoneName: null, evidence: "test fallback" };
      }
    },
  };
});

import { openDb, type DB } from "../src/lib/db";
import { ensureWorkspace, firstBatchRunId } from "../src/lib/batch/bootstrap";
import {
  createRun,
  executeRun,
  getRunDetail,
  getRunView,
  isLeaseStale,
  markRunBriefReady,
  NO_PROVIDER_REASON,
  processBootId,
  retryRun,
  RunStateError,
  startRun,
  awaitRunsIdle,
  getRunRow,
  softDeadlineAt,
  trackSetupProblems,
} from "../src/lib/batch/runs";
import { awaitBatchIdle, launchBatch, resumeBatch } from "../src/lib/batch/runner";
import { batchView, workspaceView } from "../src/lib/batch/views";
import { getActiveTerritory } from "../src/lib/research/territory";
import { setSetting, upsertSource } from "../src/lib/repo";
import { ProviderError } from "../src/lib/research/types";
import { SAVED_CORPUS } from "../src/lib/saved/load";
import type { CompanyResearchInput, DiscoveryInput, RunMode, RunStatus } from "../src/lib/types";
import type { CompanyResearchResult, DiscoveryResult, ResearchContext } from "../src/lib/research/context";

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

const FAKE_RESEARCH = {
  name: "fixture" as const,
  label: "Fixture",
  research: async () => {
    throw new Error("no web research in unit tests");
  },
};

const dbs: { db: DB; file: string }[] = [];
function tempDb(): DB {
  const file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  const db = openDb(file);
  dbs.push({ db, file });
  return db;
}

afterEach(async () => {
  for (const { db, file } of dbs.splice(0)) {
    await awaitBatchIdle(db);
    db.close();
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  }
});

interface CompanyBehavior {
  status?: CompanyResearchResult["status"] | "weird";
  sufficient?: boolean;
  throws?: unknown;
  delayMs?: number;
  briefProvenance?: "live" | "saved" | "fixture";
  mode?: RunMode;
  reason?: string | null;
  noBrief?: boolean;
  /** Return this existing brief instead of creating one (e.g. a failed retry keeping an earlier brief). */
  briefId?: string;
}
interface DiscoveryBehavior {
  status?: DiscoveryResult["status"];
  throws?: unknown;
  delayMs?: number;
  count?: number;
  provenance?: "live" | "saved" | "fixture";
  mode?: RunMode;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function insertBrief(db: DB, runId: string | null, provenance: "live" | "saved" | "fixture" = "live"): string {
  const id = `brief_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
     VALUES (?, ?, NULL, NULL, 'q', 'ready', ?, ?, '{}', ?, ?)`,
  ).run(id, runId, provenance, now, now, now);
  return id;
}

function insertSearch(db: DB, runId: string | null, briefId: string | null, count: number, provenance = "live"): string {
  const id = `search_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO saved_searches (id, run_id, name, query_text, input_kind, reference_brief_id, reference_org_id, criteria_json, territory_id,
       territory_snapshot_json, status, provenance, is_demo, result_count, searched_summary, executed_at, created_at, updated_at)
     VALUES (?, ?, 'n', 'q', 'reference_brief', ?, NULL, '{}', NULL, NULL, 'succeeded', ?, 0, ?, NULL, ?, ?, ?)`,
  ).run(id, runId, briefId, provenance, count, now, now, now);
  return id;
}

class Harness {
  events: string[] = [];
  companyCalls: { input: CompanyResearchInput; ctx: ResearchContext; briefId: string | null }[] = [];
  discoveryCalls: { input: DiscoveryInput; ctx: ResearchContext }[] = [];
  company: Record<string, CompanyBehavior> = {};
  discovery: Record<string, DiscoveryBehavior> = {};

  constructor() {
    h.company = async (db: DB, input: CompanyResearchInput, ctx: ResearchContext): Promise<CompanyResearchResult> => {
      const b = this.company[input.query] ?? {};
      this.events.push(`company:start:${input.query}`);
      await sleep(b.delayMs ?? 5);
      this.events.push(`company:end:${input.query}`);
      if (b.throws) {
        this.companyCalls.push({ input, ctx, briefId: null });
        throw b.throws;
      }
      const briefId = b.briefId ?? (b.noBrief ? null : insertBrief(db, ctx.runId, b.briefProvenance ?? "live"));
      this.companyCalls.push({ input, ctx, briefId });
      const src = upsertSource(db, {
        url: `https://example.test/${encodeURIComponent(input.query)}`,
        title: input.query,
        provider: "fixture",
        provenance: "fixture",
        retrievedAt: new Date().toISOString(),
      });
      return {
        status: (b.status ?? "succeeded") as CompanyResearchResult["status"],
        mode: b.mode ?? "fixture",
        briefId,
        queries: [`${input.query} plant`, `${input.query} address`],
        statusReason: b.reason ?? null,
        sources: [
          { sourceId: src, role: "result", query: `${input.query} plant`, rank: 1 },
          { sourceId: "src_does_not_exist", role: "result", query: "x", rank: 2 },
        ],
        sufficientForDiscovery: b.sufficient ?? true,
      };
    };
    h.discovery = async (db: DB, input: DiscoveryInput, ctx: ResearchContext): Promise<DiscoveryResult> => {
      const b = this.discovery[input.name ?? input.query] ?? {};
      this.events.push(`discovery:start:${input.name}`);
      this.discoveryCalls.push({ input, ctx });
      await sleep(b.delayMs ?? 5);
      this.events.push(`discovery:end:${input.name}`);
      if (b.throws) throw b.throws;
      const searchId = insertSearch(db, ctx.runId, input.referenceBriefId ?? null, b.count ?? 2, b.provenance ?? "live");
      return {
        status: b.status ?? "succeeded",
        mode: b.mode ?? "fixture",
        savedSearchId: searchId,
        queries: [`${input.name} east bay`],
        criteria: {
          productTerms: ["x"],
          workSteps: ["y"],
          facilityTypes: [],
          description: "d",
          excludeOrgIds: [],
          excludeNames: [],
          excludeDomains: [],
          derivedFrom: { briefId: input.referenceBriefId ?? null, facts: ["fact"] },
        },
        resultCount: b.count ?? 2,
        statusReason: null,
        sources: [],
      };
    };
  }

  companyCount(query: string): number {
    return this.companyCalls.filter((c) => c.input.query === query).length;
  }
}

const MARYS = "Mary's Gone Crackers";
const WP = "World Pantry";
const TS = "True Story Foods";
const SNACK = "East Bay snack & bakery plants";
const FULFILL = "East Bay fulfillment & co-packing";
const PROTEIN = "East Bay protein & chilled processors";

let H: Harness;
beforeEach(() => {
  H = new Harness();
  h.research = FAKE_RESEARCH;
});

function run(db: DB, slot: number) {
  return getRunView(db, firstBatchRunId(slot))!;
}

function snapshot(db: DB, slots: number[]) {
  return slots.map((s) => {
    const r = getRunRow(db, firstBatchRunId(s))!;
    return { slot: s, status: r.status, attempts: r.attempt_count, updatedAt: r.updated_at, brief: r.output_brief_id, search: r.saved_search_id };
  });
}

async function launchAndWait(db: DB) {
  const v = launchBatch(db);
  await awaitBatchIdle(db);
  return v;
}

/* ------------------------------------------------------------------ */
/* Launch and phase ordering                                           */
/* ------------------------------------------------------------------ */

describe("launchBatch", () => {
  it("runs the three company briefs first, then each East Bay search with its own slot's brief", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company[MARYS] = { delayMs: 40 };
    H.company[WP] = { delayMs: 5 };
    H.company[TS] = { delayMs: 20 };

    const launched = launchBatch(db, new Date("2026-11-18T17:00:00.000Z"));
    expect(launched.status).toBe("running");
    expect(launched.launchedAt).toBe("2026-11-18T17:00:00.000Z");
    expect(launched.runs.map((r) => r.status)).toEqual(["queued", "queued", "queued", "queued", "queued", "queued"]);
    expect(launched.runs[3].statusReason).toBe("Starts after the Mary’s Gone Crackers brief");
    expect(launched.runs[4].statusReason).toBe("Starts after the World Pantry brief");
    expect(launched.runs[5].statusReason).toBe("Starts after the True Story Foods brief");
    await awaitBatchIdle(db);

    // Phase ordering: every company brief settled before any discovery started.
    const lastCompanyEnd = Math.max(...H.events.map((e, i) => (e.startsWith("company:end") ? i : -1)));
    const firstDiscoveryStart = H.events.findIndex((e) => e.startsWith("discovery:start"));
    expect(firstDiscoveryStart).toBeGreaterThan(lastCompanyEnd);
    // Phase 1 ran concurrently: all three started before the slowest finished.
    const firstCompanyEnd = H.events.findIndex((e) => e.startsWith("company:end"));
    expect(H.events.slice(0, firstCompanyEnd).filter((e) => e.startsWith("company:start"))).toHaveLength(3);

    const view = batchView(db);
    expect(view.status).toBe("completed");
    expect(view.finishedAt).toBeTruthy();
    expect(view.runs.map((r) => r.status)).toEqual(["succeeded", "succeeded", "succeeded", "succeeded", "succeeded", "succeeded"]);
    expect(view.runs.map((r) => r.attemptCount)).toEqual([1, 1, 1, 1, 1, 1]);

    // Each discovery used its own slot's brief.
    for (const [disc, comp] of [
      [4, 1],
      [5, 2],
      [6, 3],
    ] as const) {
      const d = run(db, disc);
      const c = run(db, comp);
      expect(c.outputBriefId).toBeTruthy();
      expect(d.referenceBriefId).toBe(c.outputBriefId);
      const call = H.discoveryCalls.find((x) => x.ctx.runId === d.id)!;
      expect(call.input.referenceBriefId).toBe(c.outputBriefId);
      expect(call.input.referenceRunId).toBe(c.id);
      expect(d.savedSearchId).toBeTruthy();
      expect(d.resultCount).toBe(2);
      expect(d.criteria?.derivedFrom.briefId).toBe(c.outputBriefId);
      expect(d.queries.length).toBeGreaterThan(0);
      expect(d.mode).toBe("fixture");
      expect(d.provider).toBe("fixture");
    }

    // Research context built for each run (fixture research is passed through as-is).
    const ctx = H.companyCalls[0].ctx;
    expect(ctx.research).toBe(FAKE_RESEARCH);
    expect(ctx.geocoder).toBeNull();
    expect(ctx.territory.id).toBeTruthy();
    expect(H.companyCalls.map((c) => c.ctx.runId).sort()).toEqual([1, 2, 3].map(firstBatchRunId).sort());
    // Company inputs are the batch definitions (README leads as hints).
    expect(H.companyCalls.find((c) => c.input.query === MARYS)!.input.hints?.expectedCity).toBe("Reno");
  });

  it("persists queries, attempts and sources (unknown source ids are ignored)", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    await launchAndWait(db);
    const d = getRunDetail(db, firstBatchRunId(1))!;
    expect(d.queries).toEqual([`${MARYS} plant`, `${MARYS} address`]);
    expect(d.attempts).toHaveLength(1);
    expect(d.attempts[0]).toMatchObject({ attemptNo: 1, status: "succeeded", provider: "fixture", error: null });
    expect(d.attempts[0].finishedAt).toBeTruthy();
    expect(d.sources).toHaveLength(1);
    expect(d.sources[0]).toMatchObject({ role: "result", rank: 1, query: `${MARYS} plant`, url: `https://example.test/${encodeURIComponent(MARYS)}` });
    expect(getRunDetail(db, "run_nope")).toBeNull();
  });

  it("is a no-op the second time (no duplicate runs or executions), including back-to-back calls", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    launchBatch(db);
    launchBatch(db); // concurrent second request
    await awaitBatchIdle(db);
    expect(H.companyCalls).toHaveLength(3);
    expect(H.discoveryCalls).toHaveLength(3);
    const before = snapshot(db, [1, 2, 3, 4, 5, 6]);
    const batchBefore = batchView(db);

    const again = launchBatch(db);
    await awaitBatchIdle(db);
    expect(again.status).toBe("completed");
    expect(again.launchedAt).toBe(batchBefore.launchedAt);
    expect(H.companyCalls).toHaveLength(3);
    expect(H.discoveryCalls).toHaveLength(3);
    expect(snapshot(db, [1, 2, 3, 4, 5, 6])).toEqual(before);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM runs`).get() as { n: number }).n).toBe(6);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM run_attempts`).get() as { n: number }).n).toBe(6);
  });

  it("blocks a discovery whose brief failed or lacks verified operating facts, and continues the others", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company[MARYS] = { throws: new Error("boom") };
    H.company[WP] = { sufficient: false, status: "partial" };
    await launchAndWait(db);

    const marys = run(db, 1);
    expect(marys).toMatchObject({ status: "failed", lastError: "boom", statusReason: "Research failed: boom", canRetry: true, outputBriefId: null });
    expect(run(db, 2)).toMatchObject({ status: "partial", canRetry: true });
    expect(run(db, 3).status).toBe("succeeded");

    expect(run(db, 4)).toMatchObject({ status: "blocked", statusReason: "Waiting on the Mary’s Gone Crackers brief", canRetry: true, savedSearchId: null });
    expect(run(db, 5)).toMatchObject({ status: "blocked", statusReason: "The World Pantry brief has no verified operating facts yet" });
    expect(run(db, 6)).toMatchObject({ status: "succeeded", referenceBriefId: run(db, 3).outputBriefId });
    expect(H.discoveryCalls.map((c) => c.input.name)).toEqual([PROTEIN]);
    expect(batchView(db).status).toBe("attention");

    const attempts = getRunDetail(db, firstBatchRunId(4))!.attempts;
    expect(attempts).toEqual([expect.objectContaining({ attemptNo: 1, status: "blocked" })]);
  });
});

/* ------------------------------------------------------------------ */
/* Retry                                                               */
/* ------------------------------------------------------------------ */

describe("retryRun", () => {
  it("retries one failed run only; successful runs are untouched", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.discovery[FULFILL] = { throws: new ProviderError("Claude rate limit reached — retry in a minute", "rate_limit", 429) };
    await launchAndWait(db);
    const failed = run(db, 5);
    expect(failed).toMatchObject({
      status: "failed",
      statusReason: "Claude rate limit reached — retry in a minute",
      lastError: "Claude rate limit reached — retry in a minute",
      canRetry: true,
    });
    const others = snapshot(db, [1, 2, 3, 4, 6]);
    const companyCalls = H.companyCalls.length;

    H.discovery[FULFILL] = { count: 0 };
    const retried = retryRun(db, firstBatchRunId(5));
    expect(["queued", "running"]).toContain(retried.status);
    expect(retried.canRetry).toBe(false);
    expect(batchView(db).status).toBe("running");
    await awaitBatchIdle(db);

    expect(run(db, 5)).toMatchObject({ status: "succeeded", attemptCount: 2, resultCount: 0, lastError: null, statusReason: null });
    expect(snapshot(db, [1, 2, 3, 4, 6])).toEqual(others);
    expect(H.companyCalls.length).toBe(companyCalls);
    expect(H.discoveryCalls.filter((c) => c.input.name === FULFILL)).toHaveLength(2);
    expect(H.discoveryCalls.filter((c) => c.input.name !== FULFILL)).toHaveLength(2);
    expect(batchView(db).status).toBe("completed");
    const attempts = getRunDetail(db, firstBatchRunId(5))!.attempts;
    expect(attempts.map((a) => [a.attemptNo, a.status])).toEqual([
      [1, "failed"],
      [2, "succeeded"],
    ]);

    // Retrying a successful run changes nothing.
    const s1 = snapshot(db, [1]);
    const untouched = retryRun(db, firstBatchRunId(1));
    await awaitBatchIdle(db);
    expect(untouched.status).toBe("succeeded");
    expect(snapshot(db, [1])).toEqual(s1);
    expect(H.companyCalls.length).toBe(companyCalls);
  });

  it("re-queues the blocked discovery automatically once its brief succeeds on retry", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company[MARYS] = { throws: new Error("network down") };
    H.company[WP] = { sufficient: false, status: "partial" };
    await launchAndWait(db);
    expect(run(db, 4).status).toBe("blocked");
    expect(run(db, 5).status).toBe("blocked");
    const untouched = snapshot(db, [2, 3, 5, 6]);

    H.company[MARYS] = {};
    retryRun(db, firstBatchRunId(1));
    await awaitBatchIdle(db);

    expect(run(db, 1)).toMatchObject({ status: "succeeded", attemptCount: 2 });
    const slot4 = run(db, 4);
    expect(slot4).toMatchObject({ status: "succeeded", attemptCount: 2, referenceBriefId: run(db, 1).outputBriefId });
    expect(snapshot(db, [2, 3, 5, 6])).toEqual(untouched); // WP brief still insufficient; True Story untouched
    expect(batchView(db).status).toBe("attention");

    H.company[WP] = { sufficient: true };
    retryRun(db, firstBatchRunId(2));
    await awaitBatchIdle(db);
    expect(run(db, 5)).toMatchObject({ status: "succeeded", referenceBriefId: run(db, 2).outputBriefId });
    expect(run(db, 6).attemptCount).toBe(1);
    expect(batchView(db).status).toBe("completed");
  });

  it("keeps a previously attached saved brief when the retry throws; a thrown setup problem is Setup needed (pending)", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const runId = createRun(db, { kind: "company_research", label: "Acme — company brief", input: { query: "Acme" } });
    const saved = insertBrief(db, runId, "saved");
    db.prepare(`UPDATE runs SET status = 'pending', mode = 'saved', output_brief_id = ?, status_reason = ? WHERE id = ?`).run(saved, NO_PROVIDER_REASON, runId);
    expect(getRunView(db, runId)).toMatchObject({ hasSavedOutput: true, canRetry: true });

    const rejected = "Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local";
    H.company.Acme = { throws: new ProviderError(rejected, "auth", 401) };
    retryRun(db, runId);
    await awaitRunsIdle(db);
    expect(getRunView(db, runId)).toMatchObject({
      status: "pending",
      outputBriefId: saved,
      mode: "saved",
      hasSavedOutput: true,
      canRetry: true,
      lastError: rejected,
      statusReason: rejected,
    });

    // A transient error is Retry (failed); the saved brief stays attached.
    H.company.Acme = { throws: new ProviderError("Couldn't reach the Anthropic API — check the connection, then retry", "network") };
    retryRun(db, runId);
    await awaitRunsIdle(db);
    expect(getRunView(db, runId)).toMatchObject({
      status: "failed",
      outputBriefId: saved,
      statusReason: "Couldn't reach the Anthropic API — check the connection, then retry",
    });
    // A bare provider error gets plain wording; nothing mentions another vendor.
    H.company.Acme = { throws: new ProviderError("", "timeout") };
    retryRun(db, runId);
    await awaitRunsIdle(db);
    expect(getRunView(db, runId)).toMatchObject({ status: "failed", statusReason: "Timed out waiting for Claude — retry" });
    expect(JSON.stringify(getRunDetail(db, runId))).not.toMatch(/brave/i);
  });

  it("throws not_found for an unknown run and leaves defined runs alone", () => {
    const db = tempDb();
    ensureWorkspace(db);
    expect(() => retryRun(db, "run_missing")).toThrow(RunStateError);
    try {
      retryRun(db, "run_missing");
    } catch (e) {
      expect((e as RunStateError).code).toBe("not_found");
    }
    const v = retryRun(db, firstBatchRunId(1));
    expect(v.status).toBe("defined");
    expect(H.companyCalls).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Resume                                                              */
/* ------------------------------------------------------------------ */

describe("resumeBatch", () => {
  function crashedState(db: DB) {
    ensureWorkspace(db);
    const at = "2026-11-18T16:00:00.000Z";
    db.prepare(`UPDATE batches SET launched_at = ?, status = 'running'`).run(at);
    for (const slot of [1, 2]) {
      const id = firstBatchRunId(slot);
      const brief = insertBrief(db, id);
      db.prepare(
        `UPDATE runs SET status = 'succeeded', attempt_count = 1, output_brief_id = ?, mode = 'fixture', provider = 'fixture', started_at = ?, finished_at = ? WHERE id = ?`,
      ).run(brief, at, at, id);
      db.prepare(`INSERT INTO run_attempts (id, run_id, attempt_no, status, provider, started_at, finished_at) VALUES (?, ?, 1, 'succeeded', 'fixture', ?, ?)`).run(
        `ratt_${slot}`,
        id,
        at,
        at,
      );
      setSetting(db, `run_sufficiency:${id}`, { briefId: brief, sufficientForDiscovery: true, status: "succeeded", at });
    }
    const s3 = firstBatchRunId(3);
    db.prepare(`UPDATE runs SET status = 'running', attempt_count = 1, started_at = ?, lease_until = '2000-01-01T00:00:00.000Z' WHERE id = ?`).run(at, s3);
    db.prepare(`INSERT INTO run_attempts (id, run_id, attempt_no, status, started_at) VALUES ('ratt_3', ?, 1, 'running', ?)`).run(s3, at);
    db.prepare(`UPDATE runs SET status = 'queued' WHERE slot IN (4, 5, 6)`).run();
  }

  it("re-queues a run left running by a crash and continues in phase order without re-running finished work", async () => {
    const db = tempDb();
    crashedState(db);
    const done = snapshot(db, [1, 2]);

    const res = resumeBatch(db, new Date("2026-11-18T17:00:00.000Z"));
    expect(res.requeued).toEqual([firstBatchRunId(3)]);
    expect(res.runnerStarted).toBe(true);
    // A second request while the runner is active does not start another runner.
    expect(resumeBatch(db).runnerStarted).toBe(false);
    await awaitBatchIdle(db);

    expect(H.companyCalls.map((c) => c.input.query)).toEqual([TS]);
    expect(H.discoveryCalls.map((c) => c.input.name).sort()).toEqual([FULFILL, PROTEIN, SNACK].sort());
    const tsStart = H.events.indexOf(`company:end:${TS}`);
    expect(H.events.findIndex((e) => e.startsWith("discovery:start"))).toBeGreaterThan(tsStart);
    expect(snapshot(db, [1, 2])).toEqual(done);
    expect(run(db, 3)).toMatchObject({ status: "succeeded", attemptCount: 2 });
    const attempts = getRunDetail(db, firstBatchRunId(3))!.attempts;
    expect(attempts[0]).toMatchObject({ attemptNo: 1, status: "failed", error: "Interrupted: the app stopped during this run." });
    expect(attempts[1]).toMatchObject({ attemptNo: 2, status: "succeeded" });
    expect(run(db, 4).referenceBriefId).toBe(run(db, 1).outputBriefId);
    expect(batchView(db).status).toBe("completed");
    expect((db.prepare(`SELECT COUNT(*) AS n FROM runs`).get() as { n: number }).n).toBe(6);

    // Nothing left to resume.
    const again = resumeBatch(db);
    expect(again).toEqual({ requeued: [], adHoc: [], runnerStarted: false });
    await awaitBatchIdle(db);
    expect(H.companyCalls).toHaveLength(1);
    expect(H.discoveryCalls).toHaveLength(3);
  });

  it("does not touch a fresh (never launched) batch", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    expect(resumeBatch(db)).toEqual({ requeued: [], adHoc: [], runnerStarted: false });
    expect(batchView(db).status).toBe("defined");
    expect(batchView(db).runs.every((r) => r.status === "defined")).toBe(true);
  });

  it("respects a live lease held by another process, and reclaims one orphaned in this process", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = firstBatchRunId(1);
    const future = new Date(Date.now() + 5 * 60_000).toISOString();
    db.prepare(`UPDATE runs SET status = 'running', lease_until = ? WHERE id = ?`).run(future, id);
    setSetting(db, `run_lease_owner:${id}`, { pid: process.ppid, bootId: "another-process", at: future });
    expect(isLeaseStale(db, getRunRow(db, id)!)).toBe(false);
    const v = await executeRun(db, id);
    expect(v.status).toBe("running");
    expect(H.companyCalls).toHaveLength(0);

    setSetting(db, `run_lease_owner:${id}`, { pid: process.pid, bootId: processBootId(), at: future });
    expect(isLeaseStale(db, getRunRow(db, id)!)).toBe(true);
    const done = await executeRun(db, id);
    expect(done.status).toBe("succeeded");
    expect(H.companyCalls).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* No provider, relaunch                                               */
/* ------------------------------------------------------------------ */

describe("without live research (no ANTHROPIC_API_KEY)", () => {
  it("leaves live work pending with saved output, then re-runs it once a provider is configured", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    h.research = null;
    for (const q of [MARYS, WP, TS]) H.company[q] = { status: "pending", mode: "saved", briefProvenance: "saved", reason: null };
    for (const n of [SNACK, FULFILL, PROTEIN]) H.discovery[n] = { status: "partial", mode: "saved", provenance: "saved", count: 1 };
    await launchAndWait(db);

    expect(H.companyCalls.every((c) => c.ctx.research === null)).toBe(true);
    expect(NO_PROVIDER_REASON).toContain("ANTHROPIC_API_KEY");
    for (const s of [1, 2, 3]) {
      expect(run(db, s)).toMatchObject({ status: "pending", statusReason: NO_PROVIDER_REASON, provider: "none", mode: "saved", hasSavedOutput: true, canRetry: true });
    }
    for (const s of [4, 5, 6]) {
      expect(run(db, s)).toMatchObject({ status: "partial", provider: "none", hasSavedOutput: true, resultCount: 1 });
    }
    expect(batchView(db).status).toBe("attention");
    expect(workspaceView(db).providers.search.configured).toBe(false);

    // Launching again without a provider changes nothing.
    const before = snapshot(db, [1, 2, 3, 4, 5, 6]);
    launchBatch(db);
    await awaitBatchIdle(db);
    expect(snapshot(db, [1, 2, 3, 4, 5, 6])).toEqual(before);
    expect(H.companyCalls).toHaveLength(3);

    // Provider configured: "Run pending research" re-runs pending briefs, then the saved-only searches.
    h.research = FAKE_RESEARCH;
    for (const q of [MARYS, WP, TS]) H.company[q] = {};
    for (const n of [SNACK, FULFILL, PROTEIN]) H.discovery[n] = {};
    H.events = [];
    const relaunched = launchBatch(db);
    expect(relaunched.status).toBe("running");
    await awaitBatchIdle(db);
    expect(H.companyCalls).toHaveLength(6);
    expect(H.discoveryCalls).toHaveLength(6);
    const lastCompanyEnd = Math.max(...H.events.map((e, i) => (e.startsWith("company:end") ? i : -1)));
    expect(H.events.findIndex((e) => e.startsWith("discovery:start"))).toBeGreaterThan(lastCompanyEnd);
    for (const s of [1, 2, 3, 4, 5, 6]) expect(run(db, s)).toMatchObject({ status: "succeeded", attemptCount: 2, provider: "fixture" });
    expect(batchView(db).status).toBe("completed");
  });
});

/* ------------------------------------------------------------------ */
/* Ad hoc runs, needs_selection, odd results                           */
/* ------------------------------------------------------------------ */

describe("ad hoc runs", () => {
  it("creates a queued run outside the batch and executes it once even when started twice", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = createRun(db, { kind: "company_research", label: "Acme — company brief", input: { query: "Acme" } });
    expect(getRunView(db, id)).toMatchObject({ status: "queued", batchId: null, slot: null, attemptCount: 0, canRetry: false });
    startRun(db, id);
    startRun(db, id);
    expect(getRunView(db, id)!.status).toBe("running");
    await awaitRunsIdle(db);
    expect(H.companyCount("Acme")).toBe(1);
    expect(getRunView(db, id)).toMatchObject({ status: "succeeded", attemptCount: 1 });
    expect(batchView(db).status).toBe("defined"); // the first batch is untouched
  });

  it("runs an ad hoc discovery seeded by another run's brief (referenceRunId)", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const companyId = createRun(db, { kind: "company_research", label: "Acme", input: { query: "Acme" } });
    await executeRun(db, companyId);
    const discId = createRun(db, {
      kind: "discovery",
      label: "Like Acme",
      input: { query: "plants like Acme", kind: "reference_company", name: "Like Acme", referenceRunId: companyId },
    });
    await executeRun(db, discId);
    expect(getRunView(db, discId)).toMatchObject({ status: "succeeded", referenceBriefId: getRunView(db, companyId)!.outputBriefId });
  });

  it("blocks discovery while its brief needs a site choice, and resumes it when the brief is ready", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company[MARYS] = { status: "needs_selection", sufficient: false };
    await launchAndWait(db);
    expect(run(db, 1)).toMatchObject({ status: "needs_selection", statusReason: "Several sites match. Pick one in the brief.", canRetry: true });
    expect(run(db, 4)).toMatchObject({ status: "blocked", statusReason: "Waiting on a site choice in the Mary’s Gone Crackers brief" });

    const briefId = run(db, 1).outputBriefId!;
    const v = markRunBriefReady(db, firstBatchRunId(1), { briefId, sufficientForDiscovery: true });
    expect(v?.status).toBe("succeeded");
    await awaitBatchIdle(db);
    expect(run(db, 4)).toMatchObject({ status: "succeeded", referenceBriefId: briefId, attemptCount: 2 });
    expect(batchView(db).status).toBe("completed");
  });

  it("notices a site picked through the brief and unblocks the dependent search on the next read", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company[MARYS] = { status: "needs_selection", sufficient: false };
    await launchAndWait(db);
    expect(run(db, 4).status).toBe("blocked");
    const briefId = run(db, 1).outputBriefId!;
    const fac = (db.prepare(`SELECT id FROM facilities LIMIT 1`).get() as { id: string }).id;
    db.prepare(`UPDATE briefs SET facility_id = ?, status = 'ready' WHERE id = ?`).run(fac, briefId); // as select-site would
    resumeBatch(db);
    await awaitBatchIdle(db);
    expect(run(db, 1)).toMatchObject({ status: "succeeded", outputBriefId: briefId });
    expect(run(db, 4)).toMatchObject({ status: "succeeded", referenceBriefId: briefId });
  });

  it("unblocks the dependent search after the brief owner's select-site marks the run succeeded", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company[MARYS] = { status: "needs_selection", sufficient: false };
    await launchAndWait(db);
    expect(run(db, 4).status).toBe("blocked");
    const briefId = run(db, 1).outputBriefId!;
    const fac = (db.prepare(`SELECT id FROM facilities LIMIT 1`).get() as { id: string }).id;
    await sleep(5);
    const later = new Date().toISOString();
    // Exactly what selectBriefSite does: update the brief, then flip the run itself.
    db.prepare(`UPDATE briefs SET facility_id = ?, status = 'ready', updated_at = ? WHERE id = ?`).run(fac, later, briefId);
    db.prepare(`UPDATE runs SET status = 'succeeded', status_reason = 'Site selected by Nick.', updated_at = ? WHERE id = ?`).run(later, firstBatchRunId(1));
    resumeBatch(db);
    await awaitBatchIdle(db);
    expect(run(db, 4)).toMatchObject({ status: "succeeded", referenceBriefId: briefId, attemptCount: 2 });
    expect(batchView(db).status).toBe("completed");
  });

  it("does not loop a discovery the matcher itself blocked", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.discovery[SNACK] = { status: "blocked" };
    await launchAndWait(db);
    expect(run(db, 4).status).toBe("blocked");
    const calls = H.discoveryCalls.length;
    for (let i = 0; i < 3; i++) {
      resumeBatch(db);
      await awaitBatchIdle(db);
    }
    expect(H.discoveryCalls.length).toBe(calls);
    expect(run(db, 4).attemptCount).toBe(1);
  });

  it("keeps a brief's sufficiency when a later attempt fails but keeps the same brief", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const companyId = createRun(db, { kind: "company_research", label: "Acme", input: { query: "Acme" } });
    await executeRun(db, companyId);
    const briefId = getRunView(db, companyId)!.outputBriefId!;
    db.prepare(`UPDATE runs SET status = 'partial' WHERE id = ?`).run(companyId);
    H.company.Acme = { status: "failed", briefId, sufficient: false };
    retryRun(db, companyId);
    await awaitRunsIdle(db);
    expect(getRunView(db, companyId)).toMatchObject({ status: "failed", outputBriefId: briefId });
    const discId = createRun(db, {
      kind: "discovery",
      label: "Like Acme",
      input: { query: "plants like Acme", kind: "reference_company", name: "Like Acme", referenceRunId: companyId },
    });
    await executeRun(db, discId);
    expect(getRunView(db, discId)).toMatchObject({ status: "succeeded", referenceBriefId: briefId });
  });

  it("treats a sufficiency report as stale once the brief changes", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company[WP] = { sufficient: false, status: "partial" };
    await launchAndWait(db);
    expect(run(db, 5)).toMatchObject({ status: "blocked", statusReason: "The World Pantry brief has no verified operating facts yet" });
    // A blocked run is not re-run on its own…
    resumeBatch(db);
    await awaitBatchIdle(db);
    expect(run(db, 5).attemptCount).toBe(1);
    // …but once the brief is updated (e.g. more evidence attached), the next read re-queues it.
    await sleep(5);
    db.prepare(`UPDATE briefs SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), run(db, 2).outputBriefId);
    resumeBatch(db);
    await awaitBatchIdle(db);
    expect(run(db, 5)).toMatchObject({ status: "succeeded", attemptCount: 2 });
  });

  it("re-queues a blocked ad hoc discovery linked by referenceRunId when its brief arrives", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    H.company.Acme = { throws: new Error("down") };
    const companyId = createRun(db, { kind: "company_research", label: "Acme", input: { query: "Acme" } });
    await executeRun(db, companyId);
    const discId = createRun(db, {
      kind: "discovery",
      label: "Like Acme",
      input: { query: "plants like Acme", kind: "reference_company", name: "Like Acme", referenceRunId: companyId },
    });
    await executeRun(db, discId);
    expect(getRunView(db, discId)).toMatchObject({ status: "blocked", statusReason: "Waiting on the Acme brief" });
    H.company.Acme = {};
    retryRun(db, companyId);
    await awaitBatchIdle(db);
    expect(getRunView(db, discId)).toMatchObject({ status: "succeeded", referenceBriefId: getRunView(db, companyId)!.outputBriefId });
  });

  it("marks a run failed when research returns an unexpected status", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = createRun(db, { kind: "company_research", label: "Weird", input: { query: "Weird" } });
    H.company.Weird = { status: "weird" };
    const v = await executeRun(db, id);
    expect(v).toMatchObject({ status: "failed", canRetry: true });
    expect(v.statusReason).toContain("unexpected status");
  });

  it("stops a run that exceeds the time limit and aborts its research signal", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const prev = process.env.SDR_RUN_TIMEOUT_MS;
    process.env.SDR_RUN_TIMEOUT_MS = "40";
    try {
      const id = createRun(db, { kind: "company_research", label: "Slow", input: { query: "Slow" } });
      H.company.Slow = { delayMs: 400 };
      const v = await executeRun(db, id);
      expect(v).toMatchObject({ status: "failed", canRetry: true, lastError: "Timed out after 40 ms" });
      expect(v.statusReason).toBe("Research took longer than 1 second and was stopped. Retry this run.");
      expect(H.companyCalls).toHaveLength(0); // the slow call had not returned yet
      await sleep(450);
      // The late result is discarded: the run stays failed and nothing is attached.
      expect(getRunView(db, id)).toMatchObject({ status: "failed", outputBriefId: null });
    } finally {
      if (prev === undefined) delete process.env.SDR_RUN_TIMEOUT_MS;
      else process.env.SDR_RUN_TIMEOUT_MS = prev;
    }
  });

  it("passes an abort signal to research", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = createRun(db, { kind: "company_research", label: "Acme", input: { query: "Acme" } });
    await executeRun(db, id);
    const signal = H.companyCalls[0].ctx.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
  });

  it("gives research a soft deadline before the hard time limit, so partial results can still be saved", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const prev = process.env.SDR_RUN_TIMEOUT_MS;
    process.env.SDR_RUN_TIMEOUT_MS = String(10 * 60_000);
    try {
      const id = createRun(db, { kind: "company_research", label: "Acme", input: { query: "Acme" } });
      const before = Date.now();
      await executeRun(db, id);
      const after = Date.now();
      const deadlineAt = H.companyCalls[0].ctx.deadlineAt;
      expect(typeof deadlineAt).toBe("number");
      // 20% of 10 minutes (2 minutes) before the hard limit, on the real clock.
      expect(deadlineAt!).toBeGreaterThanOrEqual(before + 8 * 60_000);
      expect(deadlineAt!).toBeLessThanOrEqual(after + 8 * 60_000);
    } finally {
      if (prev === undefined) delete process.env.SDR_RUN_TIMEOUT_MS;
      else process.env.SDR_RUN_TIMEOUT_MS = prev;
    }
    // The margin is 20% of the limit, at most 3 minutes.
    expect(softDeadlineAt(1_000, 15 * 60_000)).toBe(1_000 + 12 * 60_000);
    expect(softDeadlineAt(0, 60 * 60_000)).toBe(57 * 60_000);
    expect(softDeadlineAt(0, 10_000)).toBe(8_000);
  });

  it("forwards the run's soft deadline to live (Claude) research even when the caller leaves it out", async () => {
    const seen: (number | undefined)[] = [];
    const claude = {
      name: "claude" as const,
      label: "Claude web search · test",
      research: vi.fn(async (_job: unknown, opts?: { deadlineAt?: number }) => {
        seen.push(opts?.deadlineAt);
        throw new ProviderError("Claude rate limit reached — retry in a minute", "rate_limit");
      }),
    };
    const db = tempDb();
    const wrapped = trackSetupProblems(db, claude, () => new Date(), 12_345);
    await expect(wrapped.research({} as never, { log: () => {} })).rejects.toThrow(/rate limit/);
    await expect(wrapped.research({} as never, { deadlineAt: 999 })).rejects.toThrow(/rate limit/);
    await expect(trackSetupProblems(db, claude).research({} as never, undefined)).rejects.toThrow(/rate limit/);
    expect(seen).toEqual([12_345, 999, undefined]); // the caller's own value wins

    // Through executeRun: the orchestrator's research call carries ctx.deadlineAt.
    h.research = claude;
    seen.length = 0;
    ensureWorkspace(db);
    const id = createRun(db, { kind: "company_research", label: "Acme", input: { query: "Acme" } });
    h.company = async (_db: unknown, _input: unknown, ctx: ResearchContext) => {
      await ctx.research!.research({} as never, { signal: ctx.signal, log: ctx.log }).catch(() => undefined);
      throw new Error("stop here");
    };
    await executeRun(db, id);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeGreaterThan(Date.now());
  });

  it("restarts ad hoc runs orphaned by a restart", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = createRun(db, { kind: "company_research", label: "Orphan", input: { query: "Orphan" } });
    db.prepare(`UPDATE runs SET status = 'running', attempt_count = 1, lease_until = '2000-01-01T00:00:00.000Z' WHERE id = ?`).run(id);
    const res = resumeBatch(db);
    expect(res.adHoc).toEqual([id]);
    await awaitBatchIdle(db);
    expect(getRunView(db, id)).toMatchObject({ status: "succeeded", attemptCount: 2 });
  });
});

/* ------------------------------------------------------------------ */
/* Workspace view                                                      */
/* ------------------------------------------------------------------ */

describe("workspaceView", () => {
  it("reports a fresh workspace until launch, with counts from stored records", async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const w = workspaceView(db, new Date("2026-11-18T17:00:00.000Z"));
    expect(w.freshWorkspace).toBe(true);
    expect(w.batch.runs).toHaveLength(6);
    expect(w.providers.sdrName).toBe("Nick");
    expect(w.counts.facilities).toBe(SAVED_CORPUS.facilities.length);
    // Every saved facility with a published phone is callable (Union City returns center has none), except a site held
    // for review: the credibility review at bootstrap puts a record with no street address under Needs review, and
    // needs-review records never count as callable.
    const withPhones = SAVED_CORPUS.facilities.filter((f) => f.phones.length > 0).length;
    const heldWithPhones = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT f.id) AS n FROM facilities f JOIN contact_routes r ON r.facility_id = f.id AND r.phone_id IS NOT NULL
           WHERE f.review_status != 'eligible'`,
        )
        .get() as { n: number }
    ).n;
    expect(heldWithPhones).toBe(1);
    expect(w.counts.callableFacilities).toBe(withPhones - heldWithPhones);
    expect(w.counts).toMatchObject({ campaigns: 0, openFollowUps: 0, dueFollowUps: 0, callAttempts: 0 });
    // Pilot pass BP10: the active territory, from data, so screens bind their copy to it.
    const active = getActiveTerritory(db);
    expect(w.territory).toEqual({ id: active.id, name: active.name, zoneCount: active.zones.length });
    expect(w.territory?.zoneCount).toBeGreaterThan(0);

    await launchAndWait(db);
    expect(workspaceView(db).freshWorkspace).toBe(false);
  });

  it("counts open and due follow-ups against the given time", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const fac = (db.prepare(`SELECT id FROM facilities LIMIT 1`).get() as { id: string }).id;
    const ins = db.prepare(
      `INSERT INTO follow_ups (id, facility_id, kind, due_at, due_timezone, due_local, action, status, created_at, updated_at)
       VALUES (?, ?, 'callback', ?, 'America/Los_Angeles', '2026-11-19T10:00', 'Call back', ?, ?, ?)`,
    );
    const now = "2026-11-18T17:00:00.000Z";
    ins.run("fu1", fac, "2026-11-18T16:00:00.000Z", "open", now, now);
    ins.run("fu2", fac, "2026-11-19T18:00:00.000Z", "open", now, now);
    ins.run("fu3", fac, "2026-11-17T18:00:00.000Z", "done", now, now);
    const w = workspaceView(db, new Date(now));
    expect(w.counts.openFollowUps).toBe(2);
    expect(w.counts.dueFollowUps).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Misc helpers                                                        */
/* ------------------------------------------------------------------ */

describe("run views", () => {
  it("canRetry follows the status", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const id = firstBatchRunId(1);
    const expectations: [RunStatus, boolean][] = [
      ["defined", false],
      ["queued", false],
      ["running", false],
      ["succeeded", false],
      ["partial", true],
      ["pending", true],
      ["blocked", true],
      ["failed", true],
      ["needs_selection", true],
    ];
    for (const [status, can] of expectations) {
      db.prepare(`UPDATE runs SET status = ? WHERE id = ?`).run(status, id);
      expect(getRunView(db, id)!.canRetry, status).toBe(can);
    }
  });
});
