/**
 * Pilot pass BP6 (docs/pilot/IMPLEMENTATION_PLAN.md decision 4): GET /api/calls/start — what empty Calls offers.
 * Counts are distinct canonical facilities; across searches the union, never a sum; out-of-territory facilities and
 * other territories' searches never count; the view is read-only. TEST DATA ONLY: temp databases, invented names.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";
import { getCallsStart } from "@/lib/calls/start";
import { listCampaigns } from "@/lib/campaigns";
import { NOW, seedCampaign, seedFacility, tmpDb } from "./calls-fixtures";

const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/db").DB }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));

import * as startRoute from "@/app/api/calls/start/route";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
  h.db = db;
});
afterEach(() => cleanup());

const TS = "2026-11-18T18:00:00.000Z";

function search(id: string, o: { name: string; kind?: string; provenance?: string; demo?: boolean; executedAt?: string; status?: string; snapshotTerritoryId?: string }): string {
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, territory_snapshot_json, status, provenance, is_demo, result_count, executed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, '{}', ?, ?, ?, ?, 0, ?, ?, ?)`,
  ).run(
    id,
    o.name,
    o.name,
    o.kind ?? "reference_brief",
    o.snapshotTerritoryId ? JSON.stringify({ id: o.snapshotTerritoryId, name: "Elsewhere", state: "CA", zones: [], searchPlaces: [] }) : null,
    o.status ?? "succeeded",
    o.provenance ?? "live",
    o.demo ? 1 : 0,
    o.executedAt ?? TS,
    TS,
    TS,
  );
  return id;
}

let rank = 0;
function result(searchId: string, facilityId: string, status = "eligible"): void {
  db.prepare(
    `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, review_status, review_reasons_json, provenance, created_at)
     VALUES (?, ?, ?, ?, 'company_peer', 'Makes crackers here.', ?, ?, 'fixture', ?)`,
  ).run(`sr_${++rank}`, searchId, facilityId, rank, status, status === "needs_review" ? JSON.stringify([{ code: "weak_evidence_only", text: "Weak." }]) : "[]", TS);
}

function link(facilityId: string, canonicalId: string): void {
  db.prepare(
    `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, created_at, updated_at) VALUES (?, ?, ?, 'same_site', 'rep', ?, ?)`,
  ).run(`fl_${facilityId}`, facilityId, canonicalId, TS, TS);
  db.prepare(`UPDATE facilities SET review_status = 'linked' WHERE id = ?`).run(facilityId);
}

function callback(facilityId: string, dueAt: string): void {
  db.prepare(
    `INSERT INTO follow_ups (id, facility_id, kind, due_at, due_timezone, due_local, owner, action, status, created_at, updated_at)
     VALUES (?, ?, 'callback', ?, 'America/Los_Angeles', '2026-11-18T09:00', 'Rep', 'Call back', 'open', ?, ?)`,
  ).run(`fu_${facilityId}_${dueAt}`, facilityId, dueAt, TS, TS);
}

function tableCounts(): Record<string, number> {
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[]).map((t) => t.name);
  return Object.fromEntries(tables.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n]));
}

function workspace() {
  const fac = (name: string, territory: "inside" | "outside" = "inside") => seedFacility(db, { name, phone: `510-555-${String(1000 + rank++).slice(-4)}`, territory }).facilityId;
  const a = fac("Alpha Test Snacks");
  const b = fac("Bravo Test Bakery");
  const c = fac("Charlie Test Crackers");
  const d = fac("Delta Test Foods");
  const d2 = fac("Delta Test Foods — plant entrance");
  const h = fac("Hotel Test Deli");
  const o = fac("Oscar Test Plant (out of territory)", "outside");
  const e = fac("Echo Test Foods");
  link(d2, d);
  const live = search("ss_live", { name: "Test Harbor snack & bakery plants", executedAt: "2026-11-18T18:00:00.000Z" });
  result(live, a);
  result(live, b);
  result(live, h, "needs_review");
  const saved = search("ss_saved", { name: "Saved test public records", kind: "saved_records", provenance: "saved", demo: true, executedAt: "2026-11-01T00:00:00.000Z" });
  result(saved, b);
  result(saved, c);
  result(saved, d);
  result(saved, d2); // the same site as d: counted once
  result(saved, o); // outside the territory: never counted
  const held = search("ss_held", { name: "Test protein processors" });
  result(held, h, "needs_review");
  const zero = search("ss_zero", { name: "Test fulfillment & co-packing" });
  const other = search("ss_other", { name: "Another territory's plants", snapshotTerritoryId: "some-other-territory" });
  result(other, e);
  return { a, b, c, d, d2, h, o, e, live, saved, held, zero, other };
}

describe("getCallsStart (BP6)", () => {
  it("ranks in-scope sources, counts the union of canonical facilities and never counts outside or other territories", () => {
    const w = workspace();
    seedCampaign(db, "Already calling", [w.a]);
    const v = getCallsStart(db, NOW);
    expect(v.territory?.name).toBeTruthy();
    expect(v.sources.map((s) => s.searchId)).toEqual([w.live, w.saved, w.held, w.zero]);
    const [live, saved, held, zero] = v.sources;
    expect(live).toMatchObject({ name: "Test Harbor snack & bakery plants", kind: "discovery", provenance: "live", isDemo: false, eligibleCount: 2, reviewCount: 1, notInCampaignCount: 1, overlapCount: 0 });
    expect(saved).toMatchObject({ kind: "saved_records", provenance: "saved", isDemo: true, eligibleCount: 3, overlapCount: 1 });
    expect(saved.facilityIds.sort()).toEqual([w.b, w.c, w.d].sort());
    expect(saved.facilityIds).not.toContain(w.d2);
    expect(saved.facilityIds).not.toContain(w.o);
    expect(held).toMatchObject({ eligibleCount: 0, reviewCount: 1 });
    expect(zero).toMatchObject({ eligibleCount: 0, reviewCount: 0, status: "succeeded" });
    // Union, not sum: 2 + 3 sources share Bravo → 4 distinct.
    expect(v.distinctEligible).toBe(4);
    expect(v.distinctNotInCampaign).toBe(3);
    expect(v.state).toBe("eligible_research");
    expect(v.campaigns).toEqual({ active: 1, withMembers: 1, withCallable: 1 });
    expect(v.dueCallbacks).toBe(0);
    expect(v.dueByCampaign).toEqual([]);
    expect(v.generatedAt).toBe(NOW.toISOString());
  });

  it("due callbacks by campaign, count desc, summing to the total; a site in two campaigns counts once", () => {
    const w = workspace();
    const one = seedCampaign(db, "Bravo list", [w.a, w.c]);
    const two = seedCampaign(db, "Alpha list", [w.d2]); // the linked record: its callback is the canonical site's
    seedCampaign(db, "Overlap", [w.a]);
    callback(w.a, "2026-11-18T17:00:00.000Z");
    callback(w.c, "2026-11-18T17:30:00.000Z");
    callback(w.d, "2026-11-18T16:00:00.000Z");
    callback(w.b, "2026-11-18T16:00:00.000Z"); // not in any campaign: not counted
    callback(w.c, "2026-11-19T17:00:00.000Z"); // not due yet
    const v = getCallsStart(db, NOW);
    expect(v.state).toBe("callbacks_due");
    expect(v.dueCallbacks).toBe(3);
    expect(v.dueByCampaign).toEqual([
      { id: one, name: "Bravo list", count: 2 },
      { id: two, name: "Alpha list", count: 1 },
    ]);
    expect(v.dueByCampaign.reduce((n, c) => n + c.count, 0)).toBe(v.dueCallbacks);
    // The Campaigns list reads the same rule per campaign.
    const due = Object.fromEntries(listCampaigns(db, NOW).map((c) => [c.name, c.dueCallbackCount]));
    expect(due).toEqual({ "Bravo list": 2, "Alpha list": 1, Overlap: 1 });
  });

  it("states: no research, no eligible", () => {
    expect(getCallsStart(db, NOW)).toMatchObject({ state: "no_research", sources: [], distinctEligible: 0 });
    search("ss_zero", { name: "Empty search" });
    expect(getCallsStart(db, NOW)).toMatchObject({ state: "no_eligible", distinctEligible: 0 });
    expect(getCallsStart(db, NOW).sources.map((s) => s.searchId)).toEqual(["ss_zero"]);
  });

  it("is read-only: every table's row count is unchanged after the call and the route", async () => {
    const w = workspace();
    seedCampaign(db, "Bravo list", [w.a]);
    callback(w.a, "2026-11-18T17:00:00.000Z");
    const before = tableCounts();
    const direct = getCallsStart(db, NOW);
    const res = await startRoute.GET(new Request("http://localhost/api/calls/start"), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sources.map((x: { searchId: string }) => x.searchId)).toEqual(direct.sources.map((x) => x.searchId));
    expect(tableCounts()).toEqual(before);
    expect(startRoute.dynamic).toBe("force-dynamic");
  });
});
