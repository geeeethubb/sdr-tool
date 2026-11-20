/**
 * POST /api/review-decisions and src/lib/review/decisions.ts: Host / CSRF guard, validation, persistence (latest
 * decision for a subject wins), the revalidation that applies the decision, and how decisions surface in the read models.
 * TEST DATA ONLY: invented *.example businesses; every database is a temp file, never ./data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";

const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/db").DB }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));

import * as route from "@/app/api/review-decisions/route";
import { recordReviewDecision, decisionsForFacility } from "@/lib/review/decisions";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { upsertContact } from "@/lib/repo";
import { facilityCard, searchCounts } from "@/lib/read";
import { getSavedSearchView } from "@/lib/research/discovery";
import { getFacilityDetail } from "@/lib/calls/facility";
import { facilityRow, links, reviewDb, seedSite } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const ctx = { params: Promise.resolve({}) };

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/review-decisions", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function savedList(db: DB, id: string, facilityIds: string[]): string {
  const ts = "2026-11-18T18:00:00.000Z";
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
     VALUES (?, 'Test list', 'Test list', 'saved_records', '{}', 'succeeded', 'fixture', ?, ?, ?, ?)`,
  ).run(id, facilityIds.length, ts, ts, ts);
  facilityIds.forEach((fid, i) =>
    db
      .prepare(
        `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
         VALUES (?, ?, ?, ?, 'workflow_comparison', 'Listed in the test list.', 'fixture', ?)`,
      )
      .run(`${id}_r${i}`, id, fid, i + 1, ts),
  );
  return id;
}

function seed(db: DB) {
  const directory = seedSite(db, {
    name: "Top 10 Test Bakeries Near Me — Oakland site",
    org: { name: "Top 10 Test Bakeries Near Me" },
    address: "221 Test 7th St",
    source: { url: "https://www.yelp.com/search?find_desc=bakeries&find_loc=Oakland", title: "Top 10 Test Bakeries Near Me" },
    addressQuote: "Fortune Test Factory 221 Test 7th St Oakland, CA 94607",
    phone: { raw: "510-555-0140", routeType: "company_line", label: "Listed number" },
  });
  const curated = seedSite(db, {
    name: "Cocoa Works Chocolate — Berkeley",
    org: { name: "Cocoa Works Chocolate", domain: "cocoaworks.example" },
    address: "3100 Test Pablo Avenue, Suite 170",
    city: "Berkeley",
    zip: "94702",
    provenance: "saved",
    savedEvidence: true,
    source: { url: "https://cocoaworks.example/pages/our-factory", title: "Our Factory — Cocoa Works Chocolate" },
    phone: { raw: "510-555-0141", routeType: "facility_switchboard", label: "Factory front desk" },
  });
  const pageLabel = seedSite(db, {
    name: "Connect — Berkeley site",
    org: { name: "Connect" },
    address: "3100 Test Pablo Avenue",
    city: "Berkeley",
    zip: "94702",
    source: { url: "https://cocoaworks.example/pages/connect", title: "Connect" },
  });
  const list = savedList(db, "ss_dec", [directory.facilityId, curated.facilityId, pageLabel.facilityId]);
  revalidateWorkspace(db, NOW);
  return { directory, curated, pageLabel, list };
}

const decisionRows = (db: DB) =>
  db.prepare(`SELECT subject_type, subject_key, decision, value_json, note FROM review_decisions ORDER BY subject_type, subject_key, decision`).all();

describe("POST /api/review-decisions", () => {
  let cleanup: () => void;
  beforeEach(() => ({ db: h.db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("refuses cross-site writes and other hosts before touching the database", async () => {
    const { directory } = seed(h.db);
    const body = { subjectType: "facility", subjectKey: directory.facilityId, decision: "confirm" };
    const cross = await route.POST(post(body, { host: "localhost:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" }), ctx);
    expect(cross.status).toBe(403);
    const rebinding = await route.POST(post(body, { host: "attacker.example" }), ctx);
    expect(rebinding.status).toBe(403);
    expect(decisionRows(h.db)).toEqual([]);
    const same = await route.POST(post(body, { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }), ctx);
    expect(same.status).toBe(200);
    expect(await same.json()).toEqual({ ok: true, facilityId: directory.facilityId });
  });

  it("validates the request: JSON body, subject type, decision per subject, key shape, rename name", async () => {
    const { directory, curated, list } = seed(h.db);
    const bad = async (body: unknown) => {
      const res = await route.POST(post(body), ctx);
      return { status: res.status, body: (await res.json()) as { code?: string } };
    };
    expect(await bad("not json")).toMatchObject({ status: 400, body: { code: "validation" } });
    expect((await bad({ subjectType: "campaign", subjectKey: directory.facilityId, decision: "confirm" })).status).toBe(400);
    expect((await bad({ subjectType: "facility", subjectKey: directory.facilityId, decision: "unlink" })).status).toBe(400);
    expect((await bad({ subjectType: "facility_link", subjectKey: directory.facilityId, decision: "link" })).status).toBe(400);
    expect((await bad({ subjectType: "facility_link", subjectKey: `${curated.facilityId}|${curated.facilityId}`, decision: "link" })).status).toBe(400);
    expect((await bad({ subjectType: "search_result", subjectKey: list, decision: "confirm" })).status).toBe(400);
    expect((await bad({ subjectType: "facility", subjectKey: directory.facilityId, decision: "rename" })).status).toBe(400);
    expect((await bad({ subjectType: "facility", subjectKey: directory.facilityId, decision: "rename", value: { name: "   " } })).status).toBe(400);
    expect((await bad({ subjectType: "facility", subjectKey: "fac_missing", decision: "confirm" })).status).toBe(404);
    expect((await bad({ subjectType: "search_result", subjectKey: `${list}|fac_missing`, decision: "reject" })).status).toBe(404);
    expect(decisionRows(h.db)).toEqual([]);
  });

  it("stores the decision, applies it through the revalidation pass and survives reloads", async () => {
    const { directory, list } = seed(h.db);
    expect(facilityRow(h.db, directory.facilityId).review_status).toBe("needs_review");
    expect(searchCounts(h.db, [list]).get(list)).toMatchObject({ eligible: 1, review: 1 });
    const res = await route.POST(
      post({ subjectType: "facility", subjectKey: directory.facilityId, decision: "rename", value: { name: "  Fortune   Test Factory " }, note: "Called the number" }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(decisionRows(h.db)).toEqual([
      { subject_type: "facility", subject_key: directory.facilityId, decision: "rename", value_json: JSON.stringify({ name: "Fortune Test Factory" }), note: "Called the number" },
    ]);
    // The rename is a display name; the stored page-derived name is kept.
    expect(facilityRow(h.db, directory.facilityId)).toMatchObject({
      review_status: "eligible",
      identity_basis: "rep_confirmed",
      display_name: "Fortune Test Factory — Oakland site",
      name: "Top 10 Test Bakeries Near Me — Oakland site",
    });
    const card = facilityCard(h.db, directory.facilityId)!;
    expect(card).toMatchObject({ name: "Fortune Test Factory — Oakland site", originalName: "Top 10 Test Bakeries Near Me — Oakland site", reviewStatus: "eligible" });
    expect(searchCounts(h.db, [list]).get(list)).toMatchObject({ eligible: 2, review: 0 });
    expect(h.db.prepare(`SELECT action FROM audit_log WHERE entity_type = 'review_facility' AND entity_id = ?`).all(directory.facilityId)).toEqual([{ action: "review_rename" }]);
    // A full re-run (as at the next startup) keeps the rep's decision.
    revalidateWorkspace(h.db, NOW);
    expect(facilityRow(h.db, directory.facilityId).display_name).toBe("Fortune Test Factory — Oakland site");
    const detail = getFacilityDetail(h.db, directory.facilityId, NOW);
    expect(detail.review).toMatchObject({ status: "eligible", identityBasis: "rep_confirmed", originalName: "Top 10 Test Bakeries Near Me — Oakland site" });
    expect(detail.review?.decisions).toEqual([{ decision: "rename", decidedAt: expect.any(String), note: "Called the number" }]);
  });
});

describe("recordReviewDecision", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("the latest decision for a subject wins: reject replaces confirm and rename, confirm replaces reject", () => {
    const { directory, list } = seed(db);
    recordReviewDecision(db, { subjectType: "facility", subjectKey: directory.facilityId, decision: "confirm" }, NOW);
    expect(facilityRow(db, directory.facilityId).review_status).toBe("eligible");
    recordReviewDecision(db, { subjectType: "facility", subjectKey: directory.facilityId, decision: "reject", note: "Directory listing" }, new Date("2026-11-19T19:00:00.000Z"));
    expect(decisionRows(db)).toEqual([{ subject_type: "facility", subject_key: directory.facilityId, decision: "reject", value_json: null, note: "Directory listing" }]);
    expect(facilityRow(db, directory.facilityId).review_status).toBe("needs_review");
    expect(String(facilityRow(db, directory.facilityId).review_reasons_json)).toMatch(/rep_rejected/);
    // A rejected site leaves "Needs review" for "Removed by validation" in every search it appears in.
    expect(searchCounts(db, [list]).get(list)).toMatchObject({ eligible: 1, review: 0, removed: 1 });
    expect(getSavedSearchView(db, list)!.results.find((r) => r.facility.id === directory.facilityId)?.reviewStatus).toBe("unsupported");
    recordReviewDecision(db, { subjectType: "facility", subjectKey: directory.facilityId, decision: "confirm" }, new Date("2026-11-19T20:00:00.000Z"));
    expect(decisionRows(db)).toEqual([{ subject_type: "facility", subject_key: directory.facilityId, decision: "confirm", value_json: null, note: null }]);
    expect(facilityRow(db, directory.facilityId).review_status).toBe("eligible");
    // Repeating a decision updates the one row (UNIQUE subject + decision).
    recordReviewDecision(db, { subjectType: "facility", subjectKey: directory.facilityId, decision: "confirm", note: "again" }, new Date("2026-11-19T21:00:00.000Z"));
    expect(db.prepare(`SELECT COUNT(*) AS n FROM review_decisions`).get()).toEqual({ n: 1 });
  });

  it("'Not the same site' (unlink) and 'link' decide the duplicate pair in either key order", () => {
    const { curated, pageLabel, list } = seed(db);
    expect(facilityRow(db, pageLabel.facilityId).review_status).toBe("linked");
    expect(searchCounts(db, [list]).get(list)).toMatchObject({ eligible: 1 });
    recordReviewDecision(db, { subjectType: "facility_link", subjectKey: `${curated.facilityId}|${pageLabel.facilityId}`, decision: "unlink" }, NOW);
    expect(links(db)).toEqual([expect.objectContaining({ relation: "distinct", origin: "rep" })]);
    expect(facilityRow(db, pageLabel.facilityId).review_status).toBe("eligible");
    expect(searchCounts(db, [list]).get(list)).toMatchObject({ eligible: 2 });
    recordReviewDecision(db, { subjectType: "facility_link", subjectKey: `${pageLabel.facilityId}|${curated.facilityId}`, decision: "link" }, new Date("2026-11-19T19:00:00.000Z"));
    expect(db.prepare(`SELECT decision FROM review_decisions WHERE subject_type = 'facility_link'`).all()).toEqual([{ decision: "link" }]);
    expect(links(db)).toEqual([{ facility_id: pageLabel.facilityId, canonical_facility_id: curated.facilityId, relation: "same_site", origin: "rep" }]);
    expect(searchCounts(db, [list]).get(list)).toMatchObject({ eligible: 1 });
    expect(decisionsForFacility(db, curated.facilityId).map((d) => d.decision)).toEqual(["link"]);
  });

  it("a search-result decision is keyed by search and facility, so it survives a retry that re-inserts the row", () => {
    const { directory, list } = seed(db);
    recordReviewDecision(db, { subjectType: "search_result", subjectKey: `${list}|${directory.facilityId}`, decision: "reject" }, NOW);
    expect(decisionRows(db)).toEqual([{ subject_type: "search_result", subject_key: `${list}|${directory.facilityId}`, decision: "reject", value_json: null, note: null }]);
    expect(getSavedSearchView(db, list)!.results.find((r) => r.facility.id === directory.facilityId)?.reviewStatus).toBe("unsupported");
    // Retry: the row comes back with a new id; the decision still applies.
    db.prepare(`DELETE FROM search_results WHERE saved_search_id = ? AND facility_id = ?`).run(list, directory.facilityId);
    db.prepare(
      `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
       VALUES ('sr_retry', ?, ?, 9, 'workflow_comparison', 'Listed in the test list.', 'fixture', ?)`,
    ).run(list, directory.facilityId, NOW.toISOString());
    revalidateWorkspace(db, NOW, { savedSearchIds: [list] });
    expect(getSavedSearchView(db, list)!.results.find((r) => r.id === "sr_retry")?.reviewStatus).toBe("unsupported");
  });

  it("a contact decision is stored for the contacts pass and never rewrites the stored name", () => {
    const { curated } = seed(db);
    const contactId = upsertContact(db, { facilityId: curated.facilityId, fullName: "Before Dana Test", title: "Automation engineer", roleCategory: "engineering", provenance: "live" });
    recordReviewDecision(db, { subjectType: "contact", subjectKey: contactId, decision: "rename", value: { name: "Dana Test" } }, NOW);
    expect(decisionRows(db)).toEqual([{ subject_type: "contact", subject_key: contactId, decision: "rename", value_json: JSON.stringify({ name: "Dana Test" }), note: null }]);
    expect(db.prepare(`SELECT full_name FROM contacts WHERE id = ?`).get(contactId)).toEqual({ full_name: "Before Dana Test" });
  });
});
