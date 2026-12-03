/**
 * GET /api/runs (src/app/api/runs/route.ts → ownRunsView in src/lib/batch/views.ts): the rep's own "Research a
 * company" runs that Research home cannot show as a brief row yet, so a run left while it was going is findable on
 * return (pilot report: "Creative Werks" researched by name, then nothing on /research). Listed: ad-hoc
 * company_research runs (batch_id NULL) with no brief yet, or queued / running / pending / failed — most recently
 * active first (updated_at: an older run the rep just retried is listed, at the top), at most 10, active in the last 14
 * days, the most recently active run per company asked only. Never listed: batch runs, ad-hoc discovery
 * runs, a run whose brief is settled (ready, or waiting on a site choice). The route is read-only and sits behind the
 * sign-in gate like every other API route. TEST DATA ONLY: a temp database; never ./data.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/server", () => ({ appDb: () => holder.db }));

import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun, getBatchRow } from "@/lib/batch/runs";
import { OWN_RUNS_LIMIT, ownRunsView } from "@/lib/batch/views";
import { gateDecision, isPublicPath } from "@/lib/auth/gate";
import type { OwnRunsView } from "@/lib/api-types";
import type { CompanyResearchInput, RunStatus } from "@/lib/types";
import * as runsRoute from "@/app/api/runs/route";

const NOW = new Date("2026-12-03T17:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();

let db: DB;

beforeAll(() => {
  db = openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
  ensureWorkspace(db);
  holder.db = db;
});

afterAll(() => {
  db.close();
});

beforeEach(() => {
  db.prepare(`DELETE FROM briefs`).run();
  db.prepare(`DELETE FROM runs WHERE batch_id IS NULL`).run();
});

/**
 * An ad-hoc run as POST /api/research makes it, then moved to `status` at `minutesAgo` (its last activity, updated_at).
 * `createdMinutesAgo`: when it was first asked, when that was earlier (a run retried since).
 */
function adhoc(
  company: string,
  status: RunStatus,
  minutesAgo: number,
  over: {
    input?: CompanyResearchInput;
    label?: string;
    reason?: string | null;
    error?: string | null;
    kind?: "company_research" | "discovery";
    createdMinutesAgo?: number;
  } = {},
): string {
  const kind = over.kind ?? "company_research";
  const id = createRun(db, {
    kind,
    label: over.label ?? `Research: ${company}`,
    input: over.input ?? (kind === "discovery" ? ({ query: company, kind: "plain" } as never) : { query: company }),
  });
  db.prepare(`UPDATE runs SET status = ?, status_reason = ?, last_error = ?, created_at = ?, updated_at = ?, started_at = ? WHERE id = ?`).run(
    status,
    over.reason ?? null,
    over.error ?? null,
    at(over.createdMinutesAgo ?? minutesAgo),
    at(minutesAgo),
    status === "queued" ? null : at(minutesAgo),
    id,
  );
  return id;
}

/** A brief for a run, with its status (ready, needs_site_selection …), linked both ways as research persists it. */
function briefFor(runId: string, status: "ready" | "needs_site_selection" | "draft" | "saved_only"): string {
  const id = `brf_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO briefs (id, run_id, query, status, provenance, as_of, content_json, created_at, updated_at)
     VALUES (?, ?, 'q', ?, 'fixture', '2026-12-03', '{}', ?, ?)`,
  ).run(id, runId, status, NOW.toISOString(), NOW.toISOString());
  db.prepare(`UPDATE runs SET output_brief_id = ? WHERE id = ?`).run(id, runId);
  return id;
}

const ids = (v: OwnRunsView) => v.map((r) => r.id);

describe("ownRunsView: the rep's own runs without a settled brief", () => {
  it("lists an ad-hoc running run as a RunView (the run's own input, label and status)", () => {
    const input: CompanyResearchInput = {
      query: "Creative Werks (Fixture)",
      hints: { locationSource: "rep", expectedStreet: "1350 Munger Rd", expectedCity: "Bartlett", expectedState: "IL", expectedZip: "60103" },
    };
    const id = adhoc("Creative Werks (Fixture)", "running", 3, { input, label: "Research: Creative Werks (Fixture) — 1350 Munger Rd, Bartlett, IL 60103" });
    const view = ownRunsView(db, NOW);
    expect(ids(view)).toEqual([id]);
    expect(view[0]).toMatchObject({ id, batchId: null, kind: "company_research", status: "running", input, outputBriefId: null, canRetry: false });
  });

  it("never lists a batch run, even one that is running, nor an ad-hoc discovery run", () => {
    const batch = getBatchRow(db)!;
    const batchRun = db.prepare(`SELECT id FROM runs WHERE batch_id = ? AND kind = 'company_research' ORDER BY slot LIMIT 1`).get(batch.id) as { id: string };
    db.prepare(`UPDATE runs SET status = 'running', created_at = ? WHERE id = ?`).run(at(1), batchRun.id);
    try {
      adhoc("Local plants (Fixture)", "running", 2, { kind: "discovery" });
      const own = adhoc("Creative Werks (Fixture)", "queued", 4);
      expect(ids(ownRunsView(db, NOW))).toEqual([own]);
    } finally {
      db.prepare(`UPDATE runs SET status = 'defined' WHERE id = ?`).run(batchRun.id);
    }
  });

  it("a run whose brief is ready (or waits on a site choice) is left to the brief rows; one still going stays listed", () => {
    const ready = adhoc("Bay Bakery (Fixture)", "succeeded", 5);
    briefFor(ready, "ready");
    const picking = adhoc("Creative Werks (Fixture)", "needs_selection", 6);
    briefFor(picking, "needs_site_selection");
    const rerun = adhoc("Delta Foods (Fixture)", "running", 7);
    briefFor(rerun, "ready");
    expect(ids(ownRunsView(db, NOW))).toEqual([rerun]);
  });

  it("lists runs with no brief yet and runs stopped short: queued, running, pending, failed (with its reason and Retry)", () => {
    const failed = adhoc("Alpha Co (Fixture)", "failed", 1, { error: "Claude web search failed: 529 overloaded (Fixture)" });
    const pending = adhoc("Beta Co (Fixture)", "pending", 2, { reason: "Live research: Setup needed (Fixture)" });
    briefFor(pending, "saved_only"); // pending keeps it listed even with the saved brief
    const running = adhoc("Gamma Co (Fixture)", "running", 3);
    const queued = adhoc("Delta Co (Fixture)", "queued", 4);
    const view = ownRunsView(db, NOW);
    // Newest first.
    expect(ids(view)).toEqual([failed, pending, running, queued]);
    expect(view[0]).toMatchObject({ status: "failed", lastError: "Claude web search failed: 529 overloaded (Fixture)", canRetry: true });
    expect(view[1]).toMatchObject({ status: "pending", statusReason: "Live research: Setup needed (Fixture)" });
  });

  it("only runs active in the last 14 days (a run still going is listed whatever its age), at most 10", () => {
    const old = adhoc("Old Failed Co (Fixture)", "failed", 15 * 24 * 60);
    const oldRunning = adhoc("Old Running Co (Fixture)", "running", 20 * 24 * 60);
    const recent = adhoc("Recent Co (Fixture)", "failed", 13 * 24 * 60);
    const view = ids(ownRunsView(db, NOW));
    expect(view).not.toContain(old);
    expect(view).toEqual([recent, oldRunning]);

    for (let i = 0; i < OWN_RUNS_LIMIT + 3; i++) adhoc(`Many Co ${i} (Fixture)`, "failed", 10 + i);
    const many = ownRunsView(db, NOW);
    expect(many).toHaveLength(OWN_RUNS_LIMIT);
    expect(many[0].input.query).toBe("Many Co 0 (Fixture)");
  });

  it("a run retried since it was first asked counts by its latest activity: listed past 14 days, and at the top", () => {
    const day = 24 * 60;
    const fresh = adhoc("Fresh Co (Fixture)", "failed", 30);
    // First asked 20 days ago, retried today and failed again: the rep just acted on it.
    const retriedOld = adhoc("Creative Werks (Fixture)", "failed", 2, { createdMinutesAgo: 20 * day, error: "Overloaded again (Fixture)" });
    // First asked 10 days ago, retried an hour ago and now waiting on setup.
    const retriedRecent = adhoc("Bay Bakery (Fixture)", "pending", 60, { createdMinutesAgo: 10 * day });
    // First asked 3 days ago (after both of the above) and untouched since.
    const untouched = adhoc("Delta Co (Fixture)", "failed", 3 * day);
    expect(ids(ownRunsView(db, NOW))).toEqual([retriedOld, fresh, retriedRecent, untouched]);
    // First asked long ago and last active long ago: still outside the window.
    const stale = adhoc("Stale Co (Fixture)", "failed", 15 * day, { createdMinutesAgo: 30 * day });
    expect(ids(ownRunsView(db, NOW))).not.toContain(stale);
  });

  it("the newest run per company asked counts: an attempt a later run replaced is not listed again", () => {
    adhoc("Creative Werks (Fixture)", "failed", 60, { error: "Timed out (Fixture)" });
    const later = adhoc("creative werks (fixture)", "needs_selection", 10);
    briefFor(later, "needs_site_selection");
    expect(ids(ownRunsView(db, NOW))).toEqual([]);
    // A different plant asked for is a different request.
    const bartlett = adhoc("Creative Werks (Fixture)", "failed", 5, { label: "Research: Creative Werks (Fixture) — Bartlett, IL" });
    expect(ids(ownRunsView(db, NOW))).toEqual([bartlett]);
  });
});

describe("GET /api/runs", () => {
  it("answers the list as JSON (read-only: no run is started or changed)", async () => {
    const running = adhoc("Creative Werks (Fixture)", "running", 2);
    const before = db.prepare(`SELECT id, status, updated_at FROM runs ORDER BY id`).all();
    const res = await runsRoute.GET(new Request("http://localhost/api/runs"), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as OwnRunsView;
    expect(ids(body)).toEqual([running]);
    expect(db.prepare(`SELECT id, status, updated_at FROM runs ORDER BY id`).all()).toEqual(before);
  });

  it("exports only route handlers and config (a Next.js route file may export nothing else)", () => {
    expect(Object.keys(runsRoute).sort()).toEqual(["GET", "dynamic", "runtime"]);
  });

  it("sits behind the sign-in gate like every other API route", () => {
    expect(isPublicPath("/api/runs")).toBe(false);
    const d = gateDecision({ pathname: "/api/runs", cookieHeader: null, env: { SDR_PASSWORD: "test-password-not-real" }, nowMs: NOW.getTime() });
    expect(d).toMatchObject({ action: "json", status: 401, body: { code: "unauthorized" } });
  });

  it("is in docs/ARCHITECTURE.md's route table, right before the /api/runs/[id] rows", () => {
    const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "ARCHITECTURE.md"), "utf8");
    const rows = doc.split(/\r?\n/).filter((l) => l.startsWith("| "));
    const at = rows.findIndex((l) => l.startsWith("| GET `/api/runs` |"));
    expect(at).toBeGreaterThan(-1);
    expect(rows[at]).toContain("`OwnRunsView`");
    expect(rows[at + 1]).toMatch(/^\| GET `\/api\/runs\/\[id\]` \|/);
  });
});
