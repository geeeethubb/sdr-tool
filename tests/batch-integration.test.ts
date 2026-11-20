/**
 * First batch through the REAL research modules (retrieval + company research + discovery), via the normal entry
 * points (ensureWorkspace -> launchBatch -> resumeBatch / retryRun). Two modes:
 *   - SEARCH_PROVIDER=fixture: the labeled offline fixture corpus (no network).
 *   - no provider: live runs stay pending, saved research is attached, discovery searches saved records only.
 *
 * Skipped while any src/lib/research module is still a contract stub ("/** STUB" header), so it starts running as
 * soon as every module has landed. Never touches ./data; never calls live services (keys are removed for the run).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import { openDb, type DB } from "../src/lib/db";
import { ensureWorkspace, firstBatchRunId } from "../src/lib/batch/bootstrap";
import { getRunDetail, getRunView, retryRun } from "../src/lib/batch/runs";
import { awaitBatchIdle, launchBatch, resumeBatch } from "../src/lib/batch/runner";
import { batchView, workspaceView } from "../src/lib/batch/views";
import { orgIdentity } from "../src/lib/repo";
import type { RunView } from "../src/lib/api-types";
import { readText } from "./helpers/sourceText";

const researchDir = path.join(__dirname, "..", "src", "lib", "research");
const stubs = fs
  .readdirSync(researchDir)
  .filter((f) => f.endsWith(".ts"))
  .filter((f) => readText(path.join(researchDir, f)).trimStart().startsWith("/** STUB"));
if (stubs.length) console.warn(`[batch-integration] skipped: research modules still stubs: ${stubs.join(", ")}`);
const ready = stubs.length === 0;

const ENV_KEYS = ["SEARCH_PROVIDER", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "APOLLO_API_KEY", "GEOCODER"] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
beforeAll(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  delete process.env.ANTHROPIC_API_KEY; // never hit live services from tests
  delete process.env.ANTHROPIC_MODEL;
  delete process.env.APOLLO_API_KEY;
  process.env.GEOCODER = "none";
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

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

const COUNTED = ["runs", "run_attempts", "run_sources", "sources", "organizations", "facilities", "contacts", "contact_routes", "phone_numbers", "briefs", "saved_searches", "search_results"];
function counts(db: DB): Record<string, number> {
  return Object.fromEntries(COUNTED.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));
}

const runOf = (db: DB, slot: number): RunView => getRunView(db, firstBatchRunId(slot))!;

describe.skipIf(!ready)("first batch with SEARCH_PROVIDER=fixture", () => {
  beforeAll(() => {
    process.env.SEARCH_PROVIDER = "fixture";
  });

  it("researches the three companies, then runs each East Bay search from its own brief", { timeout: 120_000 }, async () => {
    const db = tempDb();
    ensureWorkspace(db);
    expect(workspaceView(db).freshWorkspace).toBe(true);
    launchBatch(db);
    await awaitBatchIdle(db);

    const batch = batchView(db);
    expect(batch.runs).toHaveLength(6);
    expect(["completed", "attention"]).toContain(batch.status);
    expect(batch.runs.every((r) => r.status !== "queued" && r.status !== "running")).toBe(true);

    for (const slot of [1, 2, 3]) {
      const r = runOf(db, slot);
      expect(["succeeded", "partial", "needs_selection"], `slot ${slot}: ${r.statusReason ?? r.lastError}`).toContain(r.status);
      expect(r.outputBriefId).toBeTruthy();
      expect(r.mode).toBe("fixture");
      expect(r.provider).toBe("fixture");
      expect(r.queries.length).toBeGreaterThan(0);
      expect(getRunDetail(db, r.id)!.sources.length).toBeGreaterThan(0);
    }

    for (const [slot, depSlot] of [
      [4, 1],
      [5, 2],
      [6, 3],
    ] as const) {
      const r = runOf(db, slot);
      const dep = runOf(db, depSlot);
      expect(["succeeded", "partial", "blocked"], `slot ${slot}: ${r.statusReason ?? r.lastError}`).toContain(r.status);
      if (r.status === "blocked") {
        expect(r.statusReason).toBeTruthy();
        continue;
      }
      expect(r.referenceBriefId).toBe(dep.outputBriefId);
      expect(r.criteria?.derivedFrom.briefId).toBe(dep.outputBriefId);
      expect(r.savedSearchId).toBeTruthy();
      expect(typeof r.resultCount).toBe("number");
      const search = db.prepare(`SELECT * FROM saved_searches WHERE id = ?`).get(r.savedSearchId) as {
        run_id: string;
        reference_brief_id: string;
        result_count: number;
        query_text: string;
      };
      expect(search.run_id).toBe(r.id);
      expect(search.reference_brief_id).toBe(dep.outputBriefId);
      expect(search.query_text).toBeTruthy();
      const results = db.prepare(`SELECT facility_id FROM search_results WHERE saved_search_id = ?`).all(r.savedSearchId) as { facility_id: string }[];
      expect(results).toHaveLength(search.result_count);
      const briefOrg = (db.prepare(`SELECT org_id FROM briefs WHERE id = ?`).get(dep.outputBriefId) as { org_id: string | null }).org_id;
      const self = briefOrg ? orgIdentity(db, briefOrg) : null;
      for (const { facility_id } of results) {
        const f = db.prepare(`SELECT territory_status, operator_org_id, brand_org_id FROM facilities WHERE id = ?`).get(facility_id) as {
          territory_status: string;
          operator_org_id: string | null;
          brand_org_id: string | null;
        };
        expect(f.territory_status).toBe("inside");
        if (briefOrg && self) {
          // Reference companies and their aliases never appear as their own discoveries.
          expect([f.operator_org_id, f.brand_org_id]).not.toContain(briefOrg);
          for (const orgId of [f.operator_org_id, f.brand_org_id]) {
            if (!orgId) continue;
            const names = orgIdentity(db, orgId).normalized;
            expect(names.some((n) => self.normalized.includes(n))).toBe(false);
          }
        }
      }
    }
    expect(workspaceView(db).freshWorkspace).toBe(false);
  });

  it("does not duplicate anything on a second launch, a resume, or a single-run retry", { timeout: 120_000 }, async () => {
    const db = tempDb();
    ensureWorkspace(db);
    launchBatch(db);
    await awaitBatchIdle(db);
    const before = counts(db);
    const runsBefore = batchView(db).runs;

    launchBatch(db);
    resumeBatch(db);
    ensureWorkspace(db);
    await awaitBatchIdle(db);
    expect(counts(db)).toEqual(before);
    expect(batchView(db).runs.map((r) => [r.status, r.attemptCount])).toEqual(runsBefore.map((r) => [r.status, r.attemptCount]));

    // Retry one discovery run: only that run gets a new attempt.
    const target = firstBatchRunId(5);
    db.prepare(`UPDATE runs SET status = 'failed', last_error = 'simulated' WHERE id = ?`).run(target);
    retryRun(db, target);
    await awaitBatchIdle(db);
    const after = batchView(db).runs;
    after.forEach((r, i) => {
      if (r.id === target) expect(r.attemptCount).toBe(runsBefore[i].attemptCount + 1);
      else expect([r.status, r.attemptCount, r.outputBriefId, r.savedSearchId]).toEqual([
        runsBefore[i].status,
        runsBefore[i].attemptCount,
        runsBefore[i].outputBriefId,
        runsBefore[i].savedSearchId,
      ]);
    });
    const c = counts(db);
    expect(c.runs).toBe(before.runs);
    expect(c.facilities).toBe(before.facilities);
    expect(c.run_attempts).toBe(before.run_attempts + 1);
  });
});

describe.skipIf(!ready)("first batch with no research provider (no ANTHROPIC_API_KEY)", () => {
  beforeAll(() => {
    process.env.SEARCH_PROVIDER = "none";
  });

  it("leaves live work pending, shows saved briefs, and searches saved records only", { timeout: 120_000 }, async () => {
    const db = tempDb();
    ensureWorkspace(db);
    const w = workspaceView(db);
    expect(w.providers.search.configured).toBe(false);
    launchBatch(db);
    await awaitBatchIdle(db);

    for (const slot of [1, 2, 3]) {
      const r = runOf(db, slot);
      expect(r.status, `slot ${slot}`).toBe("pending");
      expect(r.statusReason).toContain("ANTHROPIC_API_KEY");
      expect(r.provider).toBe("none");
      expect(r.hasSavedOutput).toBe(true);
      const brief = db.prepare(`SELECT provenance, as_of FROM briefs WHERE id = ?`).get(r.outputBriefId) as { provenance: string; as_of: string };
      expect(brief.provenance).toBe("saved");
      expect(brief.as_of).toBeTruthy();
    }
    for (const slot of [4, 5, 6]) {
      const r = runOf(db, slot);
      expect(["partial", "pending", "blocked"], `slot ${slot}: ${r.statusReason}`).toContain(r.status);
      expect(r.provider).toBe("none");
      if (r.status === "partial") {
        expect(r.savedSearchId).toBeTruthy();
        expect(r.hasSavedOutput).toBe(true);
      }
    }
    expect(batchView(db).status).toBe("attention");

    // Launching again without a provider changes nothing.
    const before = counts(db);
    launchBatch(db);
    await awaitBatchIdle(db);
    expect(counts(db)).toEqual(before);
  });
});
