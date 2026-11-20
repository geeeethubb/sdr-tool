/**
 * Pilot pass BP5 (docs/pilot/IMPLEMENTATION_PLAN.md decision 8, C21): Edit this search. The search page offers a
 * prefill (editDraft); submitting POST /api/discover with editedFromSearchId always creates a NEW run and saved search
 * (never a retry), and the original search, its results, counts and run are untouched. GETs never write.
 * Runs execute in-process with the labeled fixture provider. TEST DATA ONLY: a temp database; never ./data.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/server", () => ({ appDb: () => holder.db }));

import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { awaitRunsIdle } from "@/lib/batch/runs";
import { resetProviderCache } from "@/lib/research/providers";
import type { ApiError, SavedSearchSummary, SavedSearchView, StartedRun } from "@/lib/api-types";
import * as discoverRoute from "@/app/api/discover/route";
import * as searchesRoute from "@/app/api/searches/route";
import * as searchRoute from "@/app/api/searches/[id]/route";

let db: DB;
const prevProvider = process.env.SEARCH_PROVIDER;

beforeAll(() => {
  db = openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
  ensureWorkspace(db);
  holder.db = db;
  process.env.SEARCH_PROVIDER = "fixture";
  resetProviderCache();
});

afterAll(async () => {
  await awaitRunsIdle(db);
  db.close();
  if (prevProvider === undefined) delete process.env.SEARCH_PROVIDER;
  else process.env.SEARCH_PROVIDER = prevProvider;
  resetProviderCache();
});

const req = (method: string, p: string, body?: unknown) =>
  new Request(`http://localhost${p}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const noCtx = { params: Promise.resolve({}) };

function tableCounts(): Record<string, number> {
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[]).map((t) => t.name);
  return Object.fromEntries(tables.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n]));
}

async function discover(body: Record<string, unknown>): Promise<{ runId: string; searchId: string }> {
  const res = await discoverRoute.POST(req("POST", "/api/discover", body), noCtx);
  expect(res.status).toBe(202);
  const started = (await res.json()) as StartedRun;
  await awaitRunsIdle(db);
  const run = db.prepare(`SELECT saved_search_id FROM runs WHERE id = ?`).get(started.runId) as { saved_search_id: string | null };
  expect(run.saved_search_id).toBeTruthy();
  return { runId: started.runId, searchId: run.saved_search_id! };
}

async function view(id: string): Promise<SavedSearchView> {
  const res = await searchRoute.GET(req("GET", `/api/searches/${id}`), ctx(id));
  expect(res.status).toBe(200);
  return (await res.json()) as SavedSearchView;
}

describe("Edit this search (BP5)", () => {
  it("prefills from the run input, and an edit creates a new run and search while the original stays as it was", async () => {
    const original = await discover({ query: "Test harbor snack makers packing bags into cases", kind: "plain", name: "Original test search" });
    const before = tableCounts();
    const v = await view(original.searchId);
    expect(tableCounts()).toEqual(before); // GET never writes
    expect(v.editDraft).toMatchObject({ query: "Test harbor snack makers packing bags into cases", kind: "plain", referenceBriefId: null, name: "Original test search" });
    expect(v.editDraft?.territoryName).toBe(v.territoryName);
    expect(v.editDraft?.territoryId).toBeTruthy();

    const origRow = db.prepare(`SELECT * FROM saved_searches WHERE id = ?`).get(original.searchId);
    const origResults = db.prepare(`SELECT * FROM search_results WHERE saved_search_id = ? ORDER BY id`).all(original.searchId);
    const origRun = db.prepare(`SELECT id, status, input_json, saved_search_id, attempt_count FROM runs WHERE id = ?`).get(original.runId);

    const edited = await discover({ query: "Test harbor bakeries packing loaves", kind: "plain", name: "Edited test search", editedFromSearchId: original.searchId });
    expect(edited.runId).not.toBe(original.runId);
    expect(edited.searchId).not.toBe(original.searchId);
    const input = JSON.parse((db.prepare(`SELECT input_json FROM runs WHERE id = ?`).get(edited.runId) as { input_json: string }).input_json);
    expect(input).toMatchObject({ query: "Test harbor bakeries packing loaves", editedFromSearchId: original.searchId });

    // The original search, its results, counts and run are untouched.
    expect(db.prepare(`SELECT * FROM saved_searches WHERE id = ?`).get(original.searchId)).toEqual(origRow);
    expect(db.prepare(`SELECT * FROM search_results WHERE saved_search_id = ? ORDER BY id`).all(original.searchId)).toEqual(origResults);
    expect(db.prepare(`SELECT id, status, input_json, saved_search_id, attempt_count FROM runs WHERE id = ?`).get(original.runId)).toEqual(origRun);

    // Lineage on the list and on the new search.
    const list = (await (await searchesRoute.GET(req("GET", "/api/searches"), noCtx)).json()) as SavedSearchSummary[];
    expect(list.find((s) => s.id === edited.searchId)).toMatchObject({ editedFromSearchId: original.searchId, editedFromName: "Original test search" });
    expect(list.find((s) => s.id === original.searchId)).toMatchObject({ editedFromSearchId: null, editedFromName: null });
    expect((await view(edited.searchId)).editedFromName).toBe("Original test search");
  });

  it("400 when editedFromSearchId names no saved search; nothing is created", async () => {
    const before = tableCounts();
    const res = await discoverRoute.POST(req("POST", "/api/discover", { query: "Test harbor snack makers", kind: "plain", editedFromSearchId: "ss_missing" }), noCtx);
    expect(res.status).toBe(400);
    expect(((await res.json()) as ApiError).code).toBe("validation");
    expect(tableCounts()).toEqual(before);
  });

  it("without a run input the draft uses the stored query without its ' · from brief:' tail; saved records have no draft", async () => {
    const ts = "2026-11-18T18:00:00.000Z";
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, created_at, updated_at)
       VALUES ('ss_legacy', 'Legacy test search', 'snack plants packing bags · from brief: Produces crackers, Process: baking', 'reference_brief', '{}', 'succeeded', 'saved', 0, ?, ?)`,
    ).run(ts, ts);
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, created_at, updated_at)
       VALUES ('ss_records', 'Saved test records', 'Saved test records', 'saved_records', '{}', 'succeeded', 'saved', 0, ?, ?)`,
    ).run(ts, ts);
    expect((await view("ss_legacy")).editDraft).toMatchObject({ query: "snack plants packing bags", kind: "reference_brief", name: "Legacy test search" });
    expect((await view("ss_records")).editDraft).toBeNull();
  });
});
