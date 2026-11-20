/**
 * GET /api/cron/runs (docs/vercel/DESIGN.md §2): CRON_SECRET bearer auth (401 / 503 / 200), no dependency on the
 * sign-in session, a counts-only summary, overlapping calls never running a run twice; plus `maxDuration = 800` on
 * every route that starts or resumes runs.
 *
 * Research orchestrators and providers are mocked (no network); the route's database is a temp file. The secret is an
 * obvious placeholder.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({
  db: null as unknown,
  appDbCalls: 0,
  executions: new Map<string, number>(),
}));

vi.mock("@/lib/server", () => ({
  appDb: () => {
    h.appDbCalls++;
    return h.db;
  },
}));
vi.mock("@/lib/research/company", () => ({
  executeCompanyResearch: async (db: any, _input: any, ctx: any) => {
    h.executions.set(ctx.runId, (h.executions.get(ctx.runId) ?? 0) + 1);
    await new Promise((r) => setTimeout(r, 10));
    const { insertBrief } = await import("./helpers/vercel-runs");
    const briefId = insertBrief(db, ctx.runId);
    return { status: "succeeded", mode: "fixture", briefId, queries: ["q"], statusReason: null, sources: [], sufficientForDiscovery: true };
  },
}));
vi.mock("@/lib/research/discovery", () => ({
  executeDiscovery: async (db: any, input: any, ctx: any) => {
    h.executions.set(ctx.runId, (h.executions.get(ctx.runId) ?? 0) + 1);
    await new Promise((r) => setTimeout(r, 10));
    const { insertSearch } = await import("./helpers/vercel-runs");
    const searchId = insertSearch(db, ctx.runId, input.referenceBriefId ?? null);
    return { status: "succeeded", mode: "fixture", savedSearchId: searchId, queries: ["q"], criteria: null, resultCount: 2, statusReason: null, sources: [] };
  },
}));
vi.mock("@/lib/research/providers", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/research/providers")>();
  return {
    ...real,
    getResearchProvider: () => ({
      name: "fixture" as const,
      label: "Fixture",
      research: async () => {
        throw new Error("no web research in unit tests");
      },
    }),
  };
});
vi.mock("@/lib/research/geocode", () => ({ getGeocoder: () => null }));

import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace, firstBatchRunId } from "@/lib/batch/bootstrap";
import { createRun, getRunRow, INTERRUPTED_ERROR } from "@/lib/batch/runs";
import { awaitBatchIdle } from "@/lib/batch/runner";
import { checkCronAuth, CRON_SETUP_MESSAGE } from "@/lib/batch/cron";
import type { ApiError } from "@/lib/api-types";
import * as cronRoute from "@/app/api/cron/runs/route";
import { attemptsOf, interruptedClaim, LONG_AGO, queueFirstBatch, removeDbFiles, tempDbFile } from "./helpers/vercel-runs";

const SECRET = "test-cron-secret-placeholder-0000";
const noCtx = { params: Promise.resolve({}) };

function cronReq(authorization?: string, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/cron/runs", {
    method: "GET",
    headers: { ...(authorization !== undefined ? { authorization } : {}), ...headers },
  });
}

let file: string;
let db: DB;

beforeAll(() => {
  file = tempDbFile("cron");
  db = openDb(file);
  ensureWorkspace(db);
  h.db = db;
});

afterAll(async () => {
  await awaitBatchIdle(db);
  db.close();
  removeDbFiles(file);
});

beforeEach(() => {
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("SDR_PASSWORD", "");
  vi.stubEnv("CRON_SECRET", SECRET);
  h.appDbCalls = 0;
  h.executions.clear();
});

afterEach(async () => {
  await awaitBatchIdle(db);
  vi.unstubAllEnvs();
});

describe("cron auth", () => {
  it("503 setup_required when CRON_SECRET is unset or blank; the database is not touched", async () => {
    for (const value of ["", "   "]) {
      vi.stubEnv("CRON_SECRET", value);
      const res = await cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx);
      expect(res.status).toBe(503);
      const body = (await res.json()) as ApiError;
      expect(body).toMatchObject({ code: "setup_required", error: CRON_SETUP_MESSAGE });
      expect(JSON.stringify(body)).not.toContain(SECRET);
    }
    expect(h.appDbCalls).toBe(0);
  });

  it("401 unauthorized for a missing, malformed or wrong secret; the secret never appears in the response", async () => {
    const bad = [
      undefined,
      "",
      "Bearer",
      "Bearer ",
      SECRET,
      `Basic ${SECRET}`,
      `Bearer ${SECRET}x`,
      `Bearer ${SECRET.slice(0, -1)}`,
      `Bearer ${SECRET.toUpperCase()}`,
      `Bearer wrong-secret`,
    ];
    for (const auth of bad) {
      const res = await cronRoute.GET(cronReq(auth), noCtx);
      expect(res.status, String(auth)).toBe(401);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ code: "unauthorized" });
      expect(typeof (JSON.parse(text) as ApiError).error).toBe("string");
      expect(text).not.toContain(SECRET);
    }
    expect(h.appDbCalls).toBe(0);
  });

  it("200 with the right bearer token, counts only, not cached", async () => {
    const res = await cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    const body = JSON.parse(text);
    expect(Object.keys(body).sort()).toEqual(["batchRunnerStarted", "ok", "queued", "requeued", "running", "started"]);
    expect(body.ok).toBe(true);
    for (const k of ["queued", "requeued", "running", "started"]) expect(typeof body[k]).toBe("number");
    expect(typeof body.batchRunnerStarted).toBe("boolean");
  });

  it("checkCronAuth is a pure check (constant-time compare of the whole token)", () => {
    expect(checkCronAuth(`Bearer ${SECRET}`, { CRON_SECRET: SECRET })).toEqual({ ok: true });
    expect(checkCronAuth(`bearer   ${SECRET}  `, { CRON_SECRET: SECRET })).toEqual({ ok: true });
    expect(checkCronAuth(`Bearer ${SECRET}`, { CRON_SECRET: `${SECRET}-other` })).toMatchObject({ ok: false, status: 401 });
    expect(checkCronAuth(null, { CRON_SECRET: SECRET })).toMatchObject({ ok: false, status: 401, code: "unauthorized" });
    expect(checkCronAuth(`Bearer ${SECRET}`, {})).toMatchObject({ ok: false, status: 503, code: "setup_required" });
  });

  it("does not depend on the sign-in session (password configured, on Vercel, no cookie)", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("SDR_PASSWORD", "placeholder-password-for-tests");
    const res = await cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx);
    expect(res.status).toBe(200);
    const wrong = await cronRoute.GET(cronReq("Bearer nope"), noCtx);
    expect(wrong.status).toBe(401);
  });

  it("still answers only on the configured hosts", async () => {
    const res = await cronRoute.GET(cronReq(`Bearer ${SECRET}`, { host: "evil.example" }), noCtx);
    expect(res.status).toBe(403);
  });
});

describe("cron resume", () => {
  /** Interrupted work of every kind: a stale batch company run, queued discovery slots, stale + orphaned ad-hoc runs. */
  function interruptedWorkspace() {
    // Settle anything a previous test left, then queue the whole first batch again from scratch.
    db.prepare(`UPDATE runs SET status = 'succeeded', lease_until = NULL WHERE status IN ('queued', 'running')`).run();
    db.prepare(`UPDATE runs SET status = 'defined', attempt_count = 0, output_brief_id = NULL WHERE batch_id IS NOT NULL`).run();
    db.prepare(`DELETE FROM run_attempts WHERE run_id IN (SELECT id FROM runs WHERE batch_id IS NOT NULL)`).run();
    db.prepare(`UPDATE batches SET launched_at = NULL, status = 'defined'`).run();
    queueFirstBatch(db);
    const s1 = firstBatchRunId(1);
    interruptedClaim(db, s1);
    const staleAdHoc = createRun(db, { kind: "company_research", label: "Research: Stale Co", input: { query: "Stale Co" } });
    interruptedClaim(db, staleAdHoc);
    const orphan = createRun(db, { kind: "company_research", label: "Research: Orphan Co", input: { query: "Orphan Co" } });
    db.prepare(`UPDATE runs SET updated_at = ? WHERE id = ?`).run(LONG_AGO, orphan);
    const batchIds = [1, 2, 3, 4, 5, 6].map(firstBatchRunId);
    return { s1, staleAdHoc, orphan, batchIds, all: [...batchIds, staleAdHoc, orphan] };
  }

  it("resumes stale and orphaned runs and the batch runner, and reports counts", async () => {
    vi.stubEnv("VERCEL", "1");
    const w = interruptedWorkspace();
    const res = await cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, requeued: 1, started: 2, batchRunnerStarted: true });
    await awaitBatchIdle(db);
    for (const id of w.all) {
      expect(getRunRow(db, id)!.status, id).toBe("succeeded");
      expect(h.executions.get(id), id).toBe(1);
    }
    expect(attemptsOf(db, w.s1).map((a) => [a.status, a.error])).toEqual([
      ["failed", INTERRUPTED_ERROR],
      ["succeeded", null],
    ]);
    // Nothing left: the next minute's call starts nothing.
    const again = await (await cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx)).json();
    expect(again).toEqual({ ok: true, requeued: 0, started: 0, batchRunnerStarted: false, queued: 0, running: 0 });
  });

  it("two overlapping cron calls never run the same run twice", async () => {
    vi.stubEnv("VERCEL", "1");
    const w = interruptedWorkspace();
    const [a, b] = await Promise.all([cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx), cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const [sa, sb] = [await a.json(), await b.json()];
    // Each piece of work was resumed by exactly one of the two calls.
    expect(sa.requeued + sb.requeued).toBe(1);
    expect(sa.started + sb.started).toBe(2);
    expect(Number(sa.batchRunnerStarted) + Number(sb.batchRunnerStarted)).toBe(1);
    // A third call while they run starts nothing new.
    const c = await (await cronRoute.GET(cronReq(`Bearer ${SECRET}`), noCtx)).json();
    expect(c).toMatchObject({ requeued: 0, started: 0, batchRunnerStarted: false });
    await awaitBatchIdle(db);
    for (const id of w.all) {
      expect(h.executions.get(id), id).toBe(1);
      expect(getRunRow(db, id)!.status, id).toBe("succeeded");
      expect(attemptsOf(db, id).filter((x) => x.status !== "failed" || x.error !== INTERRUPTED_ERROR), id).toHaveLength(1);
    }
    const superseded = db.prepare(`SELECT COUNT(*) AS n FROM run_attempts WHERE error = 'Superseded by a newer attempt'`).get() as { n: number };
    expect(superseded.n).toBe(0);
  });
});
