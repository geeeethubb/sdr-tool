/**
 * Batched reads used by the revalidation pass and list counts give exactly what the one-at-a-time reads give:
 * read.routeViewsBySite (= routeViews per facility: site groups, do-not-contact over the group, route order by
 * created_at then rowid across the group's records), read.siteGroupsOf (= siteGroupIds), calls/prep.siteContactsBySite
 * (= siteContacts), research/brief.routeSourceDatesById (= routeDateClause's own read), and the search-results pass's
 * stored next actions (= nextActionText / callRouteFor computed for one facility at a time).
 * TEST DATA ONLY: invented businesses on *.example domains; temp databases (never ./data).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";

vi.mock("server-only", () => ({}));

import { facilityDnc, getFacilityRow, routeViews, routeViewsBySite, siteGroupIds, siteGroupsOf } from "@/lib/read";
import { callRouteFor, siteContacts, siteContactsBySite } from "@/lib/calls/prep";
import { routeDateClause, routeSourceDatesById } from "@/lib/research/brief";
import { nextActionText } from "@/lib/review/content";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { reviewDb } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const T0 = "2026-11-18T18:00:00.000Z";
const T1 = "2026-11-18T19:00:00.000Z";
const T2 = "2026-11-18T20:00:00.000Z";

let db: DB;
let cleanup: () => void;
beforeEach(() => {
  ({ db, cleanup } = reviewDb());
});
afterEach(() => cleanup());

/** Ids chosen so that id order, insertion (rowid) order and created_at order all differ inside a site group. */
const F = {
  canon: "fac_m_canon",
  linkedA: "fac_a_linked",
  linkedB: "fac_b_linked",
  chained: "fac_c_chained",
  dupOnly: "fac_d_possible_dup",
  brandDnc: "fac_e_brand_dnc",
  parentDnc: "fac_f_parent_dnc",
  plain: "fac_g_plain",
  noRoutes: "fac_h_no_routes",
} as const;
const ALL = Object.values(F);

function org(id: string, name: string, dnc = 0) {
  db.prepare(
    `INSERT INTO organizations (id, name, normalized_name, domain, website, dnc, provenance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'live', ?, ?)`,
  ).run(id, name, name.toLowerCase(), `${id}.example`, `https://${id}.example/`, dnc, T0, T0);
}

function facility(id: string, n: number, orgs: { operator: string; brand?: string; parent?: string }, ts = T0) {
  db.prepare(
    `INSERT INTO facilities (id, dedupe_key, name, operator_org_id, brand_org_id, parent_org_id, address_line, city, state, zip, facility_type, facility_type_status,
       website, provenance, territory_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Oakland', 'CA', '94607', 'production_plant', 'published', ?, 'live', 'inside', ?, ?)`,
  ).run(id, `addr:${id}`, `Batch Test Foods ${n} — Oakland site`, orgs.operator, orgs.brand ?? null, orgs.parent ?? null, `${100 + n * 10} Test Street`, `https://${orgs.operator}.example/`, ts, ts);
}

let phoneSeq = 0;
function phone(facilityId: string, status: "active" | "disconnected" = "active"): string {
  phoneSeq++;
  const id = `ph_${phoneSeq}`;
  const digits = String(1000 + phoneSeq);
  db.prepare(
    `INSERT INTO phone_numbers (id, e164, display, extension, kind, facility_id, status, provenance, source_date, created_at, updated_at)
     VALUES (?, ?, ?, '', 'switchboard', ?, ?, 'live', '2026-11-18', ?, ?)`,
  ).run(id, `+1510555${digits}`, `(510) 555-${digits}`, facilityId, status, T0, T0);
  return id;
}

let evSeq = 0;
/** A source + evidence row for a route (published date optional), so its date words come from the page. */
function routeEvidence(facilityId: string, publishedAt: string | null, retrievedAt: string | null): string {
  evSeq++;
  const src = `src_${evSeq}`;
  db.prepare(`INSERT INTO sources (id, url, title, domain, provider, provenance, published_at, retrieved_at, created_at) VALUES (?, ?, ?, ?, 'fixture', 'live', ?, ?, ?)`).run(
    src,
    `https://page${evSeq}.example/contact`,
    `Contact — Page ${evSeq}`,
    `page${evSeq}.example`,
    publishedAt,
    retrievedAt ?? T0,
    T0,
  );
  const ev = `ev_${evSeq}`;
  db.prepare(
    `INSERT INTO evidence (id, dedupe_key, subject_type, subject_id, field, claim, value, status, quote, source_id, observed_at, provenance, created_at, retrieved_at)
     VALUES (?, ?, 'facility', ?, 'phone', 'Phone', 'phone', 'published', 'Call us', ?, ?, 'live', ?, ?)`,
  ).run(ev, `${ev}|phone`, facilityId, src, publishedAt ?? T0, T0, retrievedAt);
  return ev;
}

let routeSeq = 0;
function route(
  facilityId: string,
  o: { created?: string; phoneId?: string | null; status?: "active" | "retired"; type?: string; contactId?: string | null; provenance?: string; evidenceId?: string | null; email?: string },
): string {
  routeSeq++;
  const id = `rt_${String(routeSeq).padStart(2, "0")}`;
  db.prepare(
    `INSERT INTO contact_routes (id, dedupe_key, facility_id, contact_id, phone_id, email, route_type, label, status, provenance, evidence_id, source_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Front desk', ?, ?, ?, '2026-11-18', ?, ?)`,
  ).run(
    id,
    `${id}|key`,
    facilityId,
    o.contactId ?? null,
    o.phoneId === undefined ? phone(facilityId) : o.phoneId,
    o.email ?? null,
    o.type ?? "facility_switchboard",
    o.status ?? "active",
    o.provenance ?? "live",
    o.evidenceId ?? null,
    o.created ?? T0,
    o.created ?? T0,
  );
  return id;
}

let contactSeq = 0;
function contact(facilityId: string, o: { name?: string | null; role: string; category?: string; created?: string; status?: string }): string {
  contactSeq++;
  const id = `ct_${String(contactSeq).padStart(2, "0")}`;
  db.prepare(
    `INSERT INTO contacts (id, dedupe_key, facility_id, full_name, title, target_role, role_category, status, provenance, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?)`,
  ).run(id, `${id}|key`, facilityId, o.name ?? null, o.role, o.role, o.category ?? "packaging", o.status ?? "active", o.created ?? T0, o.created ?? T0);
  return id;
}

function link(facilityId: string, canonicalId: string, relation: string, created: string) {
  db.prepare(
    `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, created_at, updated_at) VALUES (?, ?, ?, ?, 'rep', ?, ?)`,
  ).run(`fl_${facilityId}_${canonicalId}`, facilityId, canonicalId, relation, created, created);
}

/**
 * Site group canon ← {linkedB (linked first), linkedA}; chained → linkedA (a chain is not followed); a self link on
 * canon and a possible_duplicate link (both ignored). DNC: linkedB's operator (so canon's whole site is DNC, linkedA's
 * own group is not), a brand and a parent. Routes and contacts interleaved across the group's records.
 */
function seedReadFixture() {
  org("org_ok", "Batch Test Foods");
  org("org_ok2", "Batch Test Bakers");
  org("org_dnc", "Batch Test Closed Co", 1);
  org("org_brand_dnc", "Batch Test Brand", 1);
  org("org_parent_dnc", "Batch Test Parent", 1);
  facility(F.canon, 1, { operator: "org_ok" });
  facility(F.linkedA, 2, { operator: "org_ok2" });
  facility(F.linkedB, 3, { operator: "org_dnc" });
  facility(F.chained, 4, { operator: "org_ok2" });
  facility(F.dupOnly, 5, { operator: "org_ok" });
  facility(F.brandDnc, 6, { operator: "org_ok", brand: "org_brand_dnc" });
  facility(F.parentDnc, 7, { operator: "org_ok2", parent: "org_parent_dnc" });
  facility(F.plain, 8, { operator: "org_ok" });
  facility(F.noRoutes, 9, { operator: "org_ok" });
  link(F.linkedB, F.canon, "same_site", T0);
  link(F.linkedA, F.canon, "same_site", T1);
  link(F.canon, F.canon, "same_site", T0);
  link(F.chained, F.linkedA, "same_site", T2);
  link(F.dupOnly, F.canon, "possible_duplicate", T0);

  // Routes: same created_at across records (rowid decides), later ones first by rowid, a retired one, a disconnected
  // phone, an email-only route.
  route(F.linkedA, { created: T1 });
  route(F.canon, { created: T1, evidenceId: routeEvidence(F.canon, "2025-02-27", T0) });
  route(F.linkedB, { created: T0, evidenceId: routeEvidence(F.linkedB, null, T1) });
  route(F.canon, { created: T0, status: "retired" });
  route(F.linkedA, { created: T0, phoneId: phone(F.linkedA, "disconnected") });
  route(F.chained, { created: T0 });
  route(F.dupOnly, { created: T0 });
  route(F.canon, { created: T2, phoneId: null, email: "orders@canon.example", type: "email" });
  route(F.brandDnc, { created: T0 });
  route(F.parentDnc, { created: T0, provenance: "manual" });
  route(F.plain, { created: T1, provenance: "import" });
  route(F.plain, { created: T0, evidenceId: routeEvidence(F.plain, "2024-05-01", null) });

  // Contacts interleaved so that rowid order differs from record-id order.
  contact(F.canon, { name: "Pat Batchtest", role: "Packaging manager" });
  contact(F.linkedB, { role: "Plant manager", category: "plant_ops" });
  contact(F.linkedA, { role: "Packaging manager" });
  contact(F.canon, { role: "Receptionist", category: "receptionist" });
  contact(F.linkedA, { name: "Lee Batchtest", role: "Operations lead", category: "other", status: "left_company" });
  contact(F.chained, { role: "Packaging lead" });
  contact(F.plain, { name: "Sam Batchtest", role: "Plant manager", category: "plant_ops" });
}

describe("batched reads give the one-at-a-time answers", () => {
  it("siteGroupsOf = siteGroupIds, routeViewsBySite = routeViews, siteContactsBySite = siteContacts", () => {
    seedReadFixture();
    const requested = [...ALL, F.canon, "fac_missing", ""];
    const groups = siteGroupsOf(db, requested);
    const routes = routeViewsBySite(db, requested);
    const contacts = siteContactsBySite(db, requested);
    for (const id of requested) {
      expect(groups.get(id), id).toEqual(siteGroupIds(db, id));
      expect(routes.get(id), id).toEqual(routeViews(db, id));
      expect(contacts.get(id), id).toEqual(siteContacts(db, id));
    }
    expect(groups.get(F.canon)).toEqual([F.canon, F.linkedB, F.linkedA]);
    expect(groups.get(F.linkedA)).toEqual([F.linkedA, F.chained]);

    // The batch against an independent reading of the old single-facility rule: the group's routes by created_at,
    // then rowid; callable only when no record of the group is DNC, the route is active and its phone active.
    for (const id of ALL) {
      const group = siteGroupIds(db, id);
      const dnc = group.some((g) => facilityDnc(db, g));
      const expected = db
        .prepare(
          `SELECT r.id, r.status, p.status AS p_status FROM contact_routes r LEFT JOIN phone_numbers p ON p.id = r.phone_id
           WHERE r.facility_id IN (${group.map(() => "?").join(",")}) ORDER BY r.created_at, r.rowid`,
        )
        .all(...group) as { id: string; status: string; p_status: string | null }[];
      const got = routes.get(id)!;
      expect(got.map((r) => r.id), id).toEqual(expected.map((r) => r.id));
      expect(got.map((r) => r.callable), id).toEqual(expected.map((r) => !dnc && r.status === "active" && r.p_status === "active"));
    }
    // The site's DNC follows its group: linkedB's operator is DNC, so canon's routes are not callable; linkedA's own
    // group (linkedA + chained) is callable; brand and parent DNC count.
    expect(routes.get(F.canon)!.some((r) => r.callable)).toBe(false);
    expect(routes.get(F.linkedA)!.some((r) => r.callable)).toBe(true);
    expect(routes.get(F.brandDnc)!.some((r) => r.callable)).toBe(false);
    expect(routes.get(F.parentDnc)!.some((r) => r.callable)).toBe(false);
    expect(routes.get(F.noRoutes)).toEqual([]);
    expect(routes.get("fac_missing")).toEqual([]);
    expect(routes.get("")).toEqual([]);
    // A site group's contacts come from every record of the group, in the single query's order.
    expect(contacts.get(F.canon)!.map((c) => c.facility_id)).toEqual(siteContacts(db, F.canon).map((c) => c.facility_id));
    expect(new Set(contacts.get(F.canon)!.map((c) => c.facility_id))).toEqual(new Set([F.canon, F.linkedA, F.linkedB]));
  });

  it("routeSourceDatesById gives routeDateClause the same date words as its own read", () => {
    seedReadFixture();
    const all = ALL.flatMap((id) => routeViews(db, id));
    const dates = routeSourceDatesById(db, [...all.map((r) => r.id), "rt_missing"]);
    expect(dates.get("rt_missing")).toBeNull();
    for (const r of all) expect(routeDateClause(db, r, dates.get(r.id)), r.id).toBe(routeDateClause(db, r));
    expect(new Set(all.map((r) => routeDateClause(db, r))).size).toBeGreaterThan(2);
  });

  it("a full pass stores each row's next action exactly as one facility at a time computes it; a second pass is a no-op", () => {
    seedReadFixture();
    // The read fixture's links are rep decisions here, so the duplicates pass keeps them.
    db.prepare(`DELETE FROM facility_links`).run();
    for (const [a, b] of [
      [F.linkedB, F.canon],
      [F.linkedA, F.canon],
      [F.chained, F.linkedA],
    ])
      db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, decided_at) VALUES (?, 'facility_link', ?, 'link', ?)`).run(`rd_${a}`, `${a}|${b}`, T0);
    // Briefs whose first target role the call prep asks for (one per site, one stale).
    for (const [i, fid] of [F.canon, F.linkedA, F.plain].entries()) {
      const f = getFacilityRow(db, fid)!;
      db.prepare(
        `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
         VALUES (?, NULL, ?, ?, 'Batch brief', 'draft', 'live', '2026-11-18', ?, ?, ?)`,
      ).run(`brief_batch_${i}`, f.operator_org_id, fid, JSON.stringify({ whoKnowsTheWork: { targetRoles: ["Line supervisor"] } }), T0, T0);
    }
    const ts = T0;
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
       VALUES ('ss_batch_saved', 'Saved list', 'Saved list', 'saved_records', '{}', 'succeeded', 'fixture', ?, ?, ?, ?)`,
    ).run(ALL.length, ts, ts, ts);
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
       VALUES ('ss_batch_disc', 'Discovery', 'packaging plants', 'discovery', ?, 'succeeded', 'live', ?, ?, ?, ?)`,
    ).run(JSON.stringify({ productTerms: ["crackers"], workSteps: ["case packing"], facilityTypes: [], description: "Test", excludeOrgIds: [], excludeNames: [], excludeDomains: [] }), ALL.length, ts, ts, ts);
    for (const sid of ["ss_batch_saved", "ss_batch_disc"])
      ALL.forEach((fid, k) =>
        db
          .prepare(
            `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, next_action, provenance, created_at)
             VALUES (?, ?, ?, ?, 'workflow_comparison', 'Listed.', 'Loader text', 'fixture', ?)`,
          )
          .run(`${sid}_r${k}`, sid, fid, k + 1, ts),
      );

    const first = revalidateWorkspace(db, NOW);
    expect(first.searchResults).toBeGreaterThan(0);
    const rows = db.prepare(`SELECT saved_search_id, facility_id, next_action FROM search_results ORDER BY saved_search_id, rank`).all() as {
      saved_search_id: string;
      facility_id: string;
      next_action: string | null;
    }[];
    let phoneLines = 0;
    for (const r of rows) {
      const f = getFacilityRow(db, r.facility_id)!;
      const held = (f as { review_status?: string }).review_status === "needs_review";
      // One facility at a time, with no batched input: the call prep's route, then the stored-line writer.
      const hasPhone = !!callRouteFor(db, r.facility_id)?.route?.phone;
      if (hasPhone) phoneLines++;
      const expected = r.saved_search_id === "ss_batch_saved" ? (hasPhone ? nextActionText(db, f, false) : "Loader text") : nextActionText(db, f, held);
      expect(r.next_action, `${r.saved_search_id} ${r.facility_id}`).toBe(expected);
    }
    expect(phoneLines).toBeGreaterThan(0);
    expect(phoneLines).toBeLessThan(rows.length);
    expect(revalidateWorkspace(db, NOW).total).toBe(0);
  });
});
