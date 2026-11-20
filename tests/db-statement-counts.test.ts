/**
 * Statement counts of the main read paths on the libsql wrapper (docs/vercel/DESIGN.md §1), to estimate Turso remote
 * latency (each statement is a network round trip; a prepare adds a describe). Fixture database: the fixture-mode
 * first batch (three company briefs, three discovery searches, offline fixture corpus — no network) plus a campaign.
 * Always runs on the wrapper (whatever SDR_DB_DRIVER says); prints the table with SDR_DB_MEASURE=1:
 *   $env:SDR_DB_MEASURE=1; npx vitest run tests/db-statement-counts.test.ts
 * Temp files only (never ./data).
 */
import { afterAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dbStats, openDb, resetDbStats, type DB } from "@/lib/db";
import type { DbStats } from "@/lib/db/libsqlCompat";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { loadSavedCorpus, SAVED_CORPUS } from "@/lib/saved/load";
import { revalidateIfOutdated } from "@/lib/review/revalidate";
import { createRun } from "@/lib/batch/runs";
import { resumeBatch } from "@/lib/batch/runner";
import { batchView, workspaceView } from "@/lib/batch/views";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { executeCompanyResearch, listBriefs } from "@/lib/research/company";
import { getBriefView } from "@/lib/research/briefStore";
import { executeDiscovery, getSavedSearchView, listSavedSearches } from "@/lib/research/discovery";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { FixtureFetcher, FixtureSearchProvider } from "@/lib/research/fixtureProvider";
import { FIXTURE_LABEL } from "@/lib/research/fixtures/corpus";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import { getQueue } from "@/lib/calls/queue";
import { listCampaigns } from "@/lib/campaigns";
import { getFacilityDetail } from "@/lib/calls/facility";
import type { CompanyResearchInput, DiscoveryInput } from "@/lib/types";
import type { ResearchContext } from "@/lib/research/context";
import { seedCampaign } from "./calls-fixtures";

const NOW = new Date("2026-11-18T18:00:00.000Z");
const MS_PER_ROUND_TRIP = 2;
const files: string[] = [];
const opened: DB[] = [];

afterAll(() => {
  for (const db of opened) {
    try {
      db.close();
    } catch {
      /* closed */
    }
  }
  for (const f of files)
    for (const x of [f, `${f}-wal`, `${f}-shm`]) {
      try {
        fs.rmSync(x, { force: true });
      } catch (e) {
        // libsql keeps the file open after close() on Windows; these are this test's own temp files.
        if ((e as NodeJS.ErrnoException).code !== "EPERM" && (e as NodeJS.ErrnoException).code !== "EBUSY") throw e;
      }
    }
});

function tmpFile(): string {
  const f = path.join(os.tmpdir(), `sdr-counts-${crypto.randomUUID()}.sqlite`);
  files.push(f);
  return f;
}

function withDriver<T>(driver: "libsql" | "better-sqlite3", fn: () => T): T {
  const prev = process.env.SDR_DB_DRIVER;
  process.env.SDR_DB_DRIVER = driver === "libsql" ? "libsql" : "";
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.SDR_DB_DRIVER;
    else process.env.SDR_DB_DRIVER = prev;
  }
}

function open(driver: "libsql" | "better-sqlite3", file: string): DB {
  const db = withDriver(driver, () => openDb(file));
  opened.push(db);
  return db;
}

interface Row {
  path: string;
  stats: DbStats;
  ms: number;
}
const rows: Row[] = [];

function measure<T>(db: DB, label: string, fn: () => T): T {
  resetDbStats(db);
  const t0 = performance.now();
  const out = fn();
  const ms = performance.now() - t0;
  const stats = dbStats(db)!;
  rows.push({ path: label, stats, ms });
  return out;
}

function fixtureCtx(runId: string): ResearchContext {
  return {
    runId,
    research: new SearchFetchResearch(new FixtureSearchProvider(), new FixtureFetcher(() => NOW), FIXTURE_LABEL),
    geocoder: null,
    territory: DEFAULT_TERRITORY,
    now: NOW,
    log: () => {},
  };
}

function report(): string {
  const lines = [
    "| Path | prepares | executions | exec (BEGIN/COMMIT/…) | statements (exec+executions) | est. remote ms @2 ms/statement | round trips incl. describe | est. ms @2 ms/RT | local ms |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows) {
    const statements = r.stats.executed + r.stats.exec;
    const rts = statements + r.stats.prepared;
    lines.push(
      `| ${r.path} | ${r.stats.prepared} | ${r.stats.executed} | ${r.stats.exec} | ${statements} | ${statements * MS_PER_ROUND_TRIP} | ${rts} | ${rts * MS_PER_ROUND_TRIP} | ${r.ms.toFixed(1)} |`,
    );
  }
  return lines.join("\n");
}

describe("statement counts of the main paths (libsql wrapper)", () => {
  it("first start, a later cold start, and the read paths on a fixture workspace", async () => {
    const file = tmpFile();
    // First start on an empty database: open (pragmas + migrations), then the workspace bootstrap.
    const t0 = performance.now();
    const db = open("libsql", file);
    rows.push({ path: "first start: open + migrations", stats: dbStats(db)!, ms: performance.now() - t0 });
    measure(db, "first start: ensureWorkspace (territory, batch, corpus load, credibility review)", () => ensureWorkspace(db));

    // Fixture research (offline fixture corpus), then a campaign with the matches.
    const briefs: Record<number, string> = {};
    const searches: string[] = [];
    for (const def of FIRST_BATCH.filter((d) => d.kind === "company_research")) {
      const runId = createRun(db, { kind: "company_research", label: def.label, input: def.input });
      const res = await executeCompanyResearch(db, def.input as CompanyResearchInput, fixtureCtx(runId));
      briefs[def.slot] = res.briefId!;
    }
    for (const def of FIRST_BATCH.filter((d) => d.kind === "discovery")) {
      const runId = createRun(db, { kind: "discovery", label: def.label, input: def.input });
      const input: DiscoveryInput = { ...(def.input as DiscoveryInput), referenceBriefId: briefs[def.dependsOnSlot!] };
      const res = await executeDiscovery(db, input, fixtureCtx(runId));
      if (res.savedSearchId) searches.push(res.savedSearchId);
    }
    const facilityIds = (db.prepare(`SELECT DISTINCT facility_id FROM search_results ORDER BY facility_id LIMIT 12`).all() as { facility_id: string }[]).map(
      (r) => r.facility_id,
    );
    const campaignId = seedCampaign(db, "Measured campaign", facilityIds, NOW.toISOString());

    // A later cold start on the same database (what every new instance pays before its first response).
    const t1 = performance.now();
    const warm = open("libsql", file);
    rows.push({ path: "later cold start: open + migrations check", stats: dbStats(warm)!, ms: performance.now() - t1 });
    measure(warm, "later cold start: ensureWorkspace (nothing to do)", () => ensureWorkspace(warm));

    const biggest = (db.prepare(`SELECT saved_search_id AS id, COUNT(*) AS n FROM search_results GROUP BY saved_search_id ORDER BY n DESC LIMIT 1`).get() as {
      id: string;
      n: number;
    }).id;
    measure(db, "page / (redirect check)", () => db.prepare(`SELECT launched_at FROM batches WHERE kind = 'first_batch'`).get());
    measure(db, "Research home: GET /api/workspace (resumeBatch + workspaceView)", () => {
      resumeBatch(db, NOW);
      return workspaceView(db, NOW);
    });
    measure(db, "Research home: GET /api/briefs (listBriefs)", () => listBriefs(db));
    measure(db, "Research home: GET /api/searches (listSavedSearches)", () => listSavedSearches(db));
    measure(db, "Research home: GET /api/batch poll (resumeBatch + batchView)", () => {
      resumeBatch(db, NOW);
      return batchView(db);
    });
    measure(db, `Saved search: GET /api/searches/[id] (${(db.prepare(`SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`).get(biggest) as { n: number }).n} results)`, () =>
      getSavedSearchView(db, biggest),
    );
    measure(db, "Facility brief: GET /api/briefs/[id] (getBriefView)", () => getBriefView(db, briefs[1], NOW));
    measure(db, "Calls queue: GET /api/queue (all campaigns)", () => getQueue(db, null, NOW));
    measure(db, "Calls queue: GET /api/queue?campaignId=", () => getQueue(db, campaignId, NOW));
    measure(db, "Campaigns list: GET /api/campaigns (listCampaigns)", () => listCampaigns(db, NOW));
    measure(db, "Facility detail: GET /api/facilities/[id]", () => getFacilityDetail(db, facilityIds[0], NOW));

    if (process.env.SDR_DB_MEASURE) console.log(`\n${report()}\n`);
    expect(searches.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.stats.prepared + r.stats.executed + r.stats.exec, r.path).toBeGreaterThan(0);
    const later = rows.find((r) => r.path.startsWith("later cold start: ensureWorkspace"))!;
    const first = rows.find((r) => r.path.startsWith("first start: ensureWorkspace"))!;
    expect(later.stats.executed).toBeLessThan(first.stats.executed);
  }, 120_000);

  it("first-start bootstrap, step by step (each write step is one transaction)", () => {
    const db = open("libsql", tmpFile());
    const steps: Row[] = [];
    const step = (label: string, fn: () => unknown) => {
      resetDbStats(db);
      const t0 = performance.now();
      fn();
      steps.push({ path: label, stats: dbStats(db)!, ms: performance.now() - t0 });
    };
    // The same steps as ensureWorkspace, separately: territory + first batch (one tx), corpus load (one tx), review (one tx).
    step("territory + first batch (ensureWorkspace's first transaction, run alone)", () => ensureWorkspace(db));
    const total = steps[0];
    const db2 = open("libsql", tmpFile());
    resetDbStats(db2);
    const t0 = performance.now();
    const loaded = loadSavedCorpus(db2, SAVED_CORPUS);
    steps.push({ path: "corpus load transaction (loadSavedCorpus)", stats: dbStats(db2)!, ms: performance.now() - t0 });
    resetDbStats(db2);
    const t1 = performance.now();
    revalidateIfOutdated(db2, NOW, !loaded.skipped);
    steps.push({ path: "startup credibility review transaction (revalidateIfOutdated, full pass)", stats: dbStats(db2)!, ms: performance.now() - t1 });
    steps[0] = { ...total, path: "whole first-start ensureWorkspace (for reference)" };
    if (process.env.SDR_DB_MEASURE) {
      console.log(
        `\n${steps.map((s) => `${s.path}: prepares ${s.stats.prepared}, executions ${s.stats.executed}, exec ${s.stats.exec}, local ${s.ms.toFixed(1)} ms`).join("\n")}\n`,
      );
    }
    expect(steps[1].stats.executed).toBeGreaterThan(0);
    expect(steps[2].stats.executed).toBeGreaterThan(0);
  }, 120_000);

  it("first-start bootstrap time: better-sqlite3 vs libsql local (median of 3)", () => {
    const timing: Record<string, number[]> = { "better-sqlite3": [], libsql: [] };
    for (let i = 0; i < 3; i++) {
      for (const driver of ["better-sqlite3", "libsql"] as const) {
        const file = tmpFile();
        const t0 = performance.now();
        const db = open(driver, file);
        ensureWorkspace(db);
        timing[driver].push(performance.now() - t0);
      }
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[1];
    if (process.env.SDR_DB_MEASURE) {
      console.log(
        `\nfirst start (open + migrations + ensureWorkspace), median of 3: better-sqlite3 ${median(timing["better-sqlite3"]).toFixed(1)} ms · libsql local ${median(timing.libsql).toFixed(1)} ms\n` +
          `  runs: better-sqlite3 ${timing["better-sqlite3"].map((x) => x.toFixed(1)).join(", ")} · libsql ${timing.libsql.map((x) => x.toFixed(1)).join(", ")}\n`,
      );
    }
    expect(median(timing.libsql)).toBeGreaterThan(0);
  }, 120_000);
});
