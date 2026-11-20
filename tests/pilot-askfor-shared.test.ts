/**
 * Pilot review finding 14 (docs/pilot/IMPLEMENTATION_PLAN.md decision 6, BP1, BC4/BP4): the stored next action and the
 * call prep name the same person or role to ask for on the same route. Both come from calls/prep.callRouteFor (the
 * queue's rule: the route's own contact, else the brief's first target role, else the site's best-ranked contact,
 * else the facility type's role). A coffee roastery like the pilot's case (invented names): a company line with no
 * contact on it, one named non-executive contact whose title carries a research note, no role-only contact.
 * TEST DATA ONLY: temp databases, invented businesses; never ./data.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { buildCallPrep } from "@/lib/calls/prep";
import { getSavedSearchView, nextActionFor } from "@/lib/research/discovery";
import { nextActionText, revalidateSearchResults, routeNextAction } from "@/lib/review/content";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { bestRoutes, contactStatus, getFacilityRow, routeViews } from "@/lib/read";
import { NOW, seedContact, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;
const prevSdr = process.env.SDR_NAME;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
  process.env.SDR_NAME = "Avery Test";
});
afterEach(() => {
  cleanup();
  if (prevSdr === undefined) delete process.env.SDR_NAME;
  else process.env.SDR_NAME = prevSdr;
});

let seq = 0;
/** A roastery whose only route is a company line with no contact on it, plus one named "other" contact. */
function roastery(): { facilityId: string; routeId: string } {
  const n = ++seq;
  const s = seedFacility(db, {
    name: `Test Roast Co ${n} — Emeryville roastery`,
    city: "Emeryville",
    phone: `510-555-03${String(10 + n).slice(-2)}`,
    routeType: "company_line",
    tags: [["process", "roasting"]],
  });
  seedContact(db, s.facilityId, { fullName: "Shaun", title: "Wholesale tours and cuppings contact (first name only on site)", roleCategory: "other" });
  return { facilityId: s.facilityId, routeId: s.routeId! };
}

function addBrief(facilityId: string, targetRoles: string[]): void {
  const ts = NOW.toISOString();
  db.prepare(
    `INSERT INTO briefs (id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
     VALUES (?, ?, 'Test Roast Co', 'ready', 'fixture', ?, ?, ?, ?)`,
  ).run(`brief_${facilityId}`, facilityId, ts, JSON.stringify({ whoKnowsTheWork: { targetRoles, contacts: [], bestRoute: null, emailFallback: null } }), ts, ts);
}

/** The stored next action for the facility, from every writer: the review pass, a discovery run and the saved-list loader. */
function writers(facilityId: string): string[] {
  const f = getFacilityRow(db, facilityId)!;
  const { best } = bestRoutes(routeViews(db, facilityId), (cid) => contactStatus(db, cid));
  // The loader passes the record's role-only contact as `role`; it may not name anyone else than the call prep.
  return [nextActionText(db, f, false), nextActionFor(db, f), routeNextAction(db, f, best!, { role: "Packaging lead" })];
}

describe("stored next action and call prep: one ask-for (finding 14)", () => {
  it("a named non-executive contact and no contact on the route: both name the same contact, without the research note", () => {
    const { facilityId } = roastery();
    const prep = buildCallPrep(db, facilityId, { now: NOW })!;
    expect(prep.askFor).toEqual({ text: "Shaun, Wholesale tours and cuppings contact", kind: "contact" });
    expect(prep.routeLine).toBe("Company line · Ask for Shaun, Wholesale tours and cuppings contact");
    expect(prep.routingInstruction).toBe("Company line · Ask for the Emeryville roastery, then Shaun, Wholesale tours and cuppings contact");
    for (const text of writers(facilityId)) {
      expect(text.startsWith(`${prep.routingInstruction} · `), text).toBe(true);
      expect(text).not.toMatch(/packaging manager|packaging lead|first name only/);
    }
  });

  it("a brief's target role wins on both, as the queue's rule says", () => {
    const { facilityId } = roastery();
    addBrief(facilityId, ["Plant manager", "Packaging lead"]);
    const prep = buildCallPrep(db, facilityId, { now: NOW })!;
    expect(prep.askFor).toEqual({ text: "the plant manager", kind: "role" });
    for (const text of writers(facilityId)) expect(text.startsWith(`${prep.routingInstruction} · `), text).toBe(true);
  });

  it("a named packaging contact ranks above a role-only plant-operations contact on both", () => {
    const { facilityId } = roastery();
    seedContact(db, facilityId, { targetRole: "Production supervisor", roleCategory: "plant_ops" });
    seedContact(db, facilityId, { fullName: "Dana Test", title: "Packaging Lead", roleCategory: "packaging" });
    const prep = buildCallPrep(db, facilityId, { now: NOW })!;
    expect(prep.askFor).toEqual({ text: "Dana Test, Packaging Lead", kind: "contact" });
    for (const text of writers(facilityId)) expect(text.startsWith(`${prep.routingInstruction} · `), text).toBe(true);
  });

  it("the saved public-records list: a phone route's next action is rewritten to the call prep's; a site without one keeps the loader's text", () => {
    const { facilityId } = roastery();
    const noRoute = seedFacility(db, { name: "Test Roast Co Annex — Oakland site", city: "Oakland" }).facilityId;
    const ts = NOW.toISOString();
    const searchId = "ss_saved_records_test";
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
       VALUES (?, 'Saved public records', 'Public records', 'saved_records', '{}', 'succeeded', 'saved', 2, ?, ?, ?)`,
    ).run(searchId, ts, ts, ts);
    const stale = "Company line · Ask for the Emeryville roastery, then the packaging manager · page date unknown, retrieved Nov 18, 2026";
    const insert = db.prepare(
      `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, evidence_ids_json, unconfirmed_json,
         next_action, review_status, review_reasons_json, provenance, created_at)
       VALUES (?, ?, ?, ?, 'company_peer', 'Saved public record', NULL, '[]', '[]', ?, 'eligible', '[]', 'saved', ?)`,
    );
    insert.run("sr_saved_1", searchId, facilityId, 1, stale, ts);
    insert.run("sr_saved_2", searchId, noRoute, 2, "Research a contact route for this site.", ts);

    revalidateSearchResults(db, { savedSearchIds: [searchId], now: NOW });
    const stored = (id: string) => (db.prepare(`SELECT next_action FROM search_results WHERE id = ?`).get(id) as { next_action: string }).next_action;
    const prep = buildCallPrep(db, facilityId, { now: NOW })!;
    expect(stored("sr_saved_1").startsWith(`${prep.routingInstruction} · `)).toBe(true);
    expect(stored("sr_saved_2")).toBe("Research a contact route for this site.");
    // The previous text is kept in original_json; a second pass changes nothing.
    expect((db.prepare(`SELECT original_json FROM search_results WHERE id = 'sr_saved_1'`).get() as { original_json: string }).original_json).toContain(stale);
    expect(revalidateSearchResults(db, { savedSearchIds: [searchId], now: NOW })).toBe(0);

    // The match row: the route line beside the number and the next action under "Contact route" name the same contact.
    const row = getSavedSearchView(db, searchId)!.results.find((r) => r.facility.id === facilityId)!;
    expect(row.routeLine).toBe(prep.routeLine);
    expect(row.nextAction).toContain("Shaun, Wholesale tours and cuppings contact");
    expect(row.nextAction).not.toMatch(/packaging manager/);
  });

  it("a brief rebuilt in the same pass: the stored next action follows its first target role, and a second pass changes nothing", () => {
    const { facilityId } = roastery();
    const orgId = (db.prepare(`SELECT operator_org_id AS id FROM facilities WHERE id = ?`).get(facilityId) as { id: string }).id;
    // A brief saved by an older build: no target roles yet. The search-results pass runs before the brief rebuild.
    db.prepare(
      `INSERT INTO briefs (id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_stale', ?, ?, 'Test Roast Co', 'ready', 'fixture', '2026-11-18', '{}', ?, ?)`,
    ).run(orgId, facilityId, NOW.toISOString(), NOW.toISOString());
    const ts = NOW.toISOString();
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
       VALUES ('ss_saved_stale', 'Saved public records', 'Public records', 'saved_records', '{}', 'succeeded', 'saved', 1, ?, ?, ?)`,
    ).run(ts, ts, ts);
    db.prepare(
      `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, evidence_ids_json, unconfirmed_json, next_action, review_status,
         review_reasons_json, provenance, created_at)
       VALUES ('sr_stale', 'ss_saved_stale', ?, 1, 'company_peer', 'Saved public record', '[]', '[]', NULL, 'eligible', '[]', 'saved', ?)`,
    ).run(facilityId, ts);

    revalidateWorkspace(db, NOW);
    const prep = buildCallPrep(db, facilityId, { now: NOW })!;
    expect(prep.askFor?.kind).toBe("role");
    const stored = (db.prepare(`SELECT next_action FROM search_results WHERE id = 'sr_stale'`).get() as { next_action: string }).next_action;
    expect(stored.startsWith(`${prep.routingInstruction} · `), stored).toBe(true);
    expect(revalidateWorkspace(db, NOW).total).toBe(0);
  });
});
