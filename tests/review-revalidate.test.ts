/**
 * The credibility revalidation orchestrator (src/lib/review/revalidate.ts; IMPLEMENTATION_PLAN decision 3):
 * pass order, one transaction, repeatability (a second run is a no-op), the rules-version setting, the bootstrap hook,
 * scope widening, data that is never touched, and the read models filled from the review state (decision 4 counts).
 * TEST DATA ONLY: the saved corpus shipped with the app plus invented *.example businesses; every database is a temp
 * file, never ./data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/review/content", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/review/content")>();
  return {
    ...actual,
    revalidateEvidence: vi.fn(actual.revalidateEvidence),
    revalidateContactsAndRoutes: vi.fn(actual.revalidateContactsAndRoutes),
    revalidateSearchResults: vi.fn(actual.revalidateSearchResults),
    rebuildBriefs: vi.fn(actual.rebuildBriefs),
  };
});
vi.mock("@/lib/review/identity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/review/identity")>();
  return { ...actual, runIdentityPass: vi.fn(actual.runIdentityPass) };
});
vi.mock("@/lib/review/duplicates", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/review/duplicates")>();
  return { ...actual, runDuplicatesPass: vi.fn(actual.runDuplicatesPass) };
});

import type { DB } from "@/lib/db";
import * as content from "@/lib/review/content";
import * as identity from "@/lib/review/identity";
import * as duplicates from "@/lib/review/duplicates";
import {
  CREDIBILITY_RULES_VERSION,
  RULES_VERSION_SETTING,
  needsRevalidation,
  revalidateAfterWrite,
  revalidateIfOutdated,
  revalidateWorkspace,
  storedRulesVersion,
} from "@/lib/review/revalidate";
import { recordReviewDecision } from "@/lib/review/decisions";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { loadSavedCorpus, SAVED_CORPUS } from "@/lib/saved/load";
import { getSetting, setSetting, upsertContact, upsertRoute } from "@/lib/repo";
import { evidenceByIds, facilityCard, routeViews, searchCounts } from "@/lib/read";
import { createRun, getRunView } from "@/lib/batch/runs";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { addEvidence, setFacilityTag, upsertSource } from "@/lib/repo";
import { getSavedSearchView, listSavedSearches, matchReasonsForFacility } from "@/lib/research/discovery";
import { getFacilityDetail } from "@/lib/calls/facility";
import { getBriefView } from "@/lib/research/briefStore";
import { facilityRow, reviewDb, seedSite } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");

const PASSES = () => [
  ["evidence", content.revalidateEvidence],
  ["identity", identity.runIdentityPass],
  ["duplicates", duplicates.runDuplicatesPass],
  ["contactsAndRoutes", content.revalidateContactsAndRoutes],
  ["searchResults", content.revalidateSearchResults],
  ["briefs", content.rebuildBriefs],
] as const;

function lastCall(fn: unknown): number {
  const order = vi.mocked(fn as (...a: unknown[]) => unknown).mock.invocationCallOrder;
  return order[order.length - 1] ?? -1;
}

let seq = 0;
/** A saved-records list (no reference comparison): its rows follow the facilities' identity and duplicate state. */
function savedList(db: DB, name: string, facilityIds: string[]): string {
  const id = `ss_test_${++seq}`;
  const ts = "2026-11-18T18:00:00.000Z";
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
     VALUES (?, ?, ?, 'saved_records', ?, 'succeeded', 'fixture', ?, ?, ?, ?)`,
  ).run(
    id,
    name,
    name,
    JSON.stringify({ productTerms: [], workSteps: [], facilityTypes: [], description: "", excludeOrgIds: [], excludeNames: [], excludeDomains: [], derivedFrom: { briefId: null, facts: [] } }),
    facilityIds.length,
    ts,
    ts,
    ts,
  );
  facilityIds.forEach((fid, i) =>
    db
      .prepare(
        `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
         VALUES (?, ?, ?, ?, 'workflow_comparison', ?, 'fixture', ?)`,
      )
      .run(`sr_test_${seq}_${i}`, id, fid, i + 1, `Listed in ${name}. A second sentence the row does not need.`, ts),
  );
  return id;
}

/** Invented sites in the shapes the audit observed (directory title, map page, same site under a page label, controls). */
function seedShapes(db: DB) {
  const directory = seedSite(db, {
    name: "Best 30 Wholesale Bakeries in Testville, CA with Reviews — Oakland site",
    org: { name: "Best 30 Wholesale Bakeries in Testville, CA with Reviews" },
    address: "221 Test 7th St",
    zip: "94607",
    source: { url: "https://www.yellowpages.com/testville-ca/wholesale-bakeries", title: "Best 30 Wholesale Bakeries in Testville, CA with Reviews" },
    addressQuote: "Fortune Test Factory 221 Test 7th St Oakland, CA 94607",
    quotes: [{ field: "product", value: "crackers", quote: "Fortune Test Factory" }],
    phone: { raw: "510-555-0130", routeType: "company_line", label: "Listed number" },
  });
  const listing = seedSite(db, {
    name: "Somerset Test Snacks — Berkeley site",
    org: { name: "Somerset Test Snacks" },
    address: "900 Test Gilman St",
    city: "Berkeley",
    zip: "94710",
    source: { url: "https://www.yellowpages.com/berkeley-ca/mip/somerset-test-snacks-184181", title: "Somerset Test Snacks - Berkeley, CA 94710" },
    addressQuote: "Somerset Test Snacks 900 Test Gilman St Berkeley, CA 94710",
    phone: { raw: "510-555-0131", routeType: "company_line", label: "Listed number" },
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
    phone: { raw: "510-555-0132", routeType: "facility_switchboard", label: "Factory front desk" },
  });
  const pageLabel = seedSite(db, {
    name: "Connect — Berkeley site",
    org: { name: "Connect" },
    address: "3100 Test Pablo Avenue",
    city: "Berkeley",
    zip: "94702",
    source: { url: "https://cocoaworks.example/pages/connect", title: "Connect" },
  });
  return { directory, listing, curated, pageLabel };
}

describe("revalidateWorkspace (orchestrator)", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    ({ db, cleanup } = reviewDb());
  });
  afterEach(() => cleanup());

  it("runs evidence → identity → duplicates → contacts & routes → search results → briefs, then records the rules version", () => {
    seedShapes(db);
    expect(storedRulesVersion(db)).toBe(0);
    expect(needsRevalidation(db)).toBe(true);
    const r = revalidateWorkspace(db, NOW);
    const order = PASSES().map(([, fn]) => lastCall(fn));
    expect(order.every((n) => n > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(r.version).toBe(1);
    expect(getSetting(db, RULES_VERSION_SETTING, null)).toBe(CREDIBILITY_RULES_VERSION);
    expect(needsRevalidation(db)).toBe(false);
    expect(r.total).toBe(r.evidence + r.identity + r.duplicates + r.contactsAndRoutes + r.searchResults + r.briefs + r.version);
    expect(r.identity + r.duplicates).toBeGreaterThan(0);
  });

  it("is repeatable: the second run changes nothing (fixture shapes and the shipped saved corpus)", () => {
    loadSavedCorpus(db, SAVED_CORPUS);
    const { directory, listing, curated, pageLabel } = seedShapes(db);
    const list = savedList(db, "Test list", [directory.facilityId, listing.facilityId, curated.facilityId, pageLabel.facilityId]);
    const first = revalidateWorkspace(db, NOW);
    expect(first.total).toBeGreaterThan(0);
    const second = revalidateWorkspace(db, NOW);
    expect(second).toMatchObject({ evidence: 0, identity: 0, duplicates: 0, contactsAndRoutes: 0, searchResults: 0, briefs: 0, version: 0, total: 0 });
    // Scoped runs after a full one are no-ops too.
    expect(revalidateWorkspace(db, NOW, { facilityIds: [pageLabel.facilityId], savedSearchIds: [list] }).total).toBe(0);
  });

  it("applies identity and duplicates to stored records and fills the read models (distinct canonical counts, no scores)", () => {
    const { directory, listing, curated, pageLabel } = seedShapes(db);
    const list = savedList(db, "Test list", [directory.facilityId, listing.facilityId, curated.facilityId, pageLabel.facilityId]);
    revalidateWorkspace(db, NOW);

    // Directory page: held, never renamed, suggested name offered (not applied).
    expect(facilityRow(db, directory.facilityId)).toMatchObject({
      review_status: "needs_review",
      identity_basis: "unresolved",
      display_name: null,
      name: "Best 30 Wholesale Bakeries in Testville, CA with Reviews — Oakland site",
    });
    // Positive control: a single-business listing on the same platform stays eligible.
    expect(facilityRow(db, listing.facilityId)).toMatchObject({ review_status: "eligible", identity_basis: "single_listing" });
    // Same site under a page label: linked to the curated record (nothing merged), name resolved through the domain.
    expect(facilityRow(db, pageLabel.facilityId)).toMatchObject({ review_status: "linked", identity_basis: "domain_org", name: "Connect — Berkeley site" });

    const card = facilityCard(db, pageLabel.facilityId)!;
    expect(card.name).toBe("Cocoa Works Chocolate — Berkeley site");
    expect(card.originalName).toBe("Connect — Berkeley site");
    expect(card.linkedTo).toEqual({ facilityId: curated.facilityId, name: "Cocoa Works Chocolate — Berkeley" });
    expect(card.reviewStatus).toBe("linked");
    expect(card.identityBasis).toBe("domain_org");
    const held = facilityCard(db, directory.facilityId)!;
    expect(held.reviewStatus).toBe("needs_review");
    expect(held.reviewReasons?.[0]).toMatchObject({ code: "directory_or_map_page" });
    expect(held.originalName).toBeNull();
    expect(facilityCard(db, curated.facilityId)).toMatchObject({ reviewStatus: "eligible", reviewReasons: [], linkedTo: null, identityBasis: "curated" });

    // Counts: distinct canonical facilities. Cocoa + its linked record count once; the directory page is review.
    expect(searchCounts(db, [list]).get(list)).toEqual({ eligible: 2, callable: 2, review: 1, removed: 0 });
    const summary = listSavedSearches(db).find((s) => s.id === list)!;
    expect(summary).toMatchObject({ eligibleCount: 2, reviewCount: 1, removedCount: 0, callableCount: 2 });

    const view = getSavedSearchView(db, list)!;
    const row = (fid: string) => view.results.find((r) => r.facility.id === fid)!;
    expect(row(directory.facilityId).reviewStatus).toBe("needs_review");
    // The row's opener confirms who is at the address (suggested name asked about, not asserted), never a packing question.
    expect(facilityRow(db, directory.facilityId).suggested_name).toBe("Fortune Test Factory");
    expect(row(directory.facilityId).openingQuestion).toBe("Is this Fortune Test Factory at 221 Test 7th St in Oakland?");
    expect(row(pageLabel.facilityId).reviewStatus).toBe("linked");
    expect(row(curated.facilityId).reviewStatus).toBe("eligible");
    expect(row(curated.facilityId).shortReason).toBe("Listed in Test list.");
    expect(row(curated.facilityId).bestRoute).toMatchObject({ routeType: "facility_switchboard", phoneDisplay: "(510) 555-0132", basis: "published" });
    // Never a numeric lead score in a view the UI renders.
    expect(JSON.stringify(view)).not.toMatch(/"(?:score|leadScore|routeScore)"/);
  });

  it("a linked record whose canonical site is not in the same search stands for that site (counted once, carried status)", () => {
    const { curated, pageLabel } = seedShapes(db);
    const onlyLinked = savedList(db, "Only the page-label record", [pageLabel.facilityId]);
    revalidateWorkspace(db, NOW);
    expect(searchCounts(db, [onlyLinked]).get(onlyLinked)).toEqual({ eligible: 1, callable: 1, review: 0, removed: 0 });
    const view = getSavedSearchView(db, onlyLinked)!;
    expect(view.results[0].reviewStatus).toBe("eligible");
    expect(view.results[0].facility.linkedTo?.facilityId).toBe(curated.facilityId);
    // The canonical facility shows the linked record's match context and both evidence trails.
    expect(matchReasonsForFacility(db, curated.facilityId).map((m) => m.searchId)).toEqual([onlyLinked]);
    expect(matchReasonsForFacility(db, curated.facilityId)[0].reviewReasons ?? []).toEqual([]);
    const detail = getFacilityDetail(db, curated.facilityId, NOW);
    const addressEvidence = detail.evidence.filter((e) => e.field === "address").map((e) => e.source?.url);
    expect(addressEvidence).toEqual(expect.arrayContaining(["https://cocoaworks.example/pages/our-factory", "https://cocoaworks.example/pages/connect"]));
    expect(detail.review).toMatchObject({ status: "eligible", identityBasis: "curated" });
    expect(detail.review?.links).toEqual([
      { facilityId: pageLabel.facilityId, name: "Cocoa Works Chocolate — Berkeley site", relation: "same_site", origin: "auto", isCanonical: false },
    ]);
  });

  it("widens a scoped run to linked partners, the searches listing them and the briefs seeding those searches", () => {
    const { curated, pageLabel } = seedShapes(db);
    const list = savedList(db, "Cocoa list", [curated.facilityId]);
    revalidateWorkspace(db, NOW);
    vi.clearAllMocks();
    revalidateWorkspace(db, NOW, { facilityIds: [pageLabel.facilityId] });
    const evScope = vi.mocked(content.revalidateEvidence).mock.calls[0][1];
    expect(evScope.facilityIds).toEqual([pageLabel.facilityId]);
    const srScope = vi.mocked(content.revalidateSearchResults).mock.calls[0][1];
    expect(new Set(srScope.facilityIds)).toEqual(new Set([pageLabel.facilityId, curated.facilityId]));
    expect(srScope.savedSearchIds).toEqual([list]);
    // A full run passes no limits.
    vi.clearAllMocks();
    revalidateWorkspace(db, NOW);
    expect(vi.mocked(content.revalidateSearchResults).mock.calls[0][1]).toMatchObject({ facilityIds: null, savedSearchIds: null, briefIds: null });
  });

  it("is one transaction: a failing pass leaves every review column and the version untouched", () => {
    const { directory } = seedShapes(db);
    vi.mocked(content.revalidateSearchResults).mockImplementationOnce(() => {
      throw new Error("boom");
    });
    expect(() => revalidateWorkspace(db, NOW)).toThrow("boom");
    expect(facilityRow(db, directory.facilityId)).toMatchObject({ review_status: "eligible", identity_basis: null });
    expect(storedRulesVersion(db)).toBe(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM facility_links`).get()).toEqual({ n: 0 });
    // The write hook never fails the operation that triggered it.
    vi.mocked(content.revalidateSearchResults).mockImplementationOnce(() => {
      throw new Error("boom again");
    });
    const log = vi.fn();
    expect(revalidateAfterWrite(db, NOW, { facilityIds: [directory.facilityId] }, log)).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("boom again"));
    expect(revalidateAfterWrite(db, NOW, { facilityIds: [directory.facilityId] }, log)).not.toBeNull();
    expect(facilityRow(db, directory.facilityId).review_status).toBe("needs_review");
  });

  it("never touches ids, names, quotes, sources, evidence status, contacts, route status, DNC, CRM, lead status, campaigns, calls or imports", () => {
    loadSavedCorpus(db, SAVED_CORPUS);
    const { directory, curated, pageLabel } = seedShapes(db);
    db.prepare(`UPDATE organizations SET dnc = 1, dnc_reason = 'Asked not to be called' WHERE name = 'Connect'`).run();
    db.prepare(`UPDATE facilities SET lead_status = 'engaged', crm_status = 'prospect' WHERE id = ?`).run(directory.facilityId);
    const ts = "2026-11-18T19:00:00.000Z";
    db.prepare(`INSERT INTO campaigns (id, name, status, created_at, updated_at) VALUES ('cmp_t', 'Test campaign', 'active', ?, ?)`).run(ts, ts);
    for (const [i, fid] of [directory.facilityId, pageLabel.facilityId, curated.facilityId].entries())
      db.prepare(`INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_at) VALUES (?, 'cmp_t', ?, ?, 'active', ?)`).run(`cm_t${i}`, fid, i + 1, ts);
    db.prepare(
      `INSERT INTO call_activities (id, idempotency_key, facility_id, outcome, reached_person, notes, occurred_at, created_at)
       VALUES ('act_t', 'k1', ?, 'voicemail', 0, 'Left a message', ?, ?)`,
    ).run(directory.facilityId, ts, ts);
    db.prepare(
      `INSERT INTO follow_ups (id, activity_id, facility_id, kind, due_at, due_timezone, due_local, action, created_at, updated_at)
       VALUES ('fu_t', 'act_t', ?, 'callback', '2026-11-20T18:00:00.000Z', 'America/Los_Angeles', '2026-11-20T10:00', 'Call back', ?, ?)`,
    ).run(directory.facilityId, ts, ts);
    const snapshot = () => ({
      facilities: db.prepare(`SELECT id, dedupe_key, name, operator_org_id, address_line, city, zip, lead_status, crm_status, territory_status, provenance FROM facilities ORDER BY id`).all(),
      orgs: db.prepare(`SELECT id, name, domain, dnc, dnc_reason, crm_status FROM organizations ORDER BY id`).all(),
      evidence: db.prepare(`SELECT id, subject_type, subject_id, field, value, quote, status, source_id, provenance FROM evidence ORDER BY id`).all(),
      sources: db.prepare(`SELECT * FROM sources ORDER BY id`).all(),
      contacts: db.prepare(`SELECT id, full_name, title, status, provenance FROM contacts ORDER BY id`).all(),
      routes: db.prepare(`SELECT id, facility_id, contact_id, phone_id, status, retired_reason, provenance FROM contact_routes ORDER BY id`).all(),
      phones: db.prepare(`SELECT * FROM phone_numbers ORDER BY id`).all(),
      members: db.prepare(`SELECT * FROM campaign_members ORDER BY id`).all(),
      calls: db.prepare(`SELECT * FROM call_activities ORDER BY id`).all(),
      followUps: db.prepare(`SELECT * FROM follow_ups ORDER BY id`).all(),
      results: db.prepare(`SELECT id, saved_search_id, facility_id, rank, evidence_ids_json FROM search_results ORDER BY id`).all(),
      imports: db.prepare(`SELECT * FROM import_rows ORDER BY id`).all(),
    });
    const before = snapshot();
    revalidateWorkspace(db, NOW);
    expect(snapshot()).toEqual(before);
    // Flagged sites stay in the campaign (held from bulk adds and new-prospect calling, never removed).
    expect(db.prepare(`SELECT COUNT(*) AS n FROM campaign_members WHERE campaign_id = 'cmp_t' AND status = 'active'`).get()).toEqual({ n: 3 });
  });

  it("never downgrades rep- or call-confirmed sites: a rep-entered route keeps a directory-titled record eligible", () => {
    const { directory } = seedShapes(db);
    revalidateWorkspace(db, NOW);
    expect(facilityRow(db, directory.facilityId).review_status).toBe("needs_review");
    const contactId = upsertContact(db, { facilityId: directory.facilityId, fullName: "Dana Test", title: "Plant manager", roleCategory: "plant_ops", provenance: "manual" });
    upsertRoute(db, { facilityId: directory.facilityId, contactId, email: "dana@test.example", routeType: "email", provenance: "manual" });
    revalidateWorkspace(db, NOW, { facilityIds: [directory.facilityId] });
    expect(facilityRow(db, directory.facilityId)).toMatchObject({ review_status: "eligible", identity_basis: "rep_confirmed" });
    // The page title is still the stored name; nothing was renamed.
    expect(facilityRow(db, directory.facilityId).name).toBe("Best 30 Wholesale Bakeries in Testville, CA with Reviews — Oakland site");
  });

  it("rep decisions run through the same passes and survive a full re-run", () => {
    const { directory } = seedShapes(db);
    revalidateWorkspace(db, NOW);
    recordReviewDecision(db, { subjectType: "facility", subjectKey: directory.facilityId, decision: "rename", value: { name: "Fortune Test Factory" } }, NOW);
    expect(facilityRow(db, directory.facilityId)).toMatchObject({
      review_status: "eligible",
      identity_basis: "rep_confirmed",
      display_name: "Fortune Test Factory — Oakland site",
      name: "Best 30 Wholesale Bakeries in Testville, CA with Reviews — Oakland site",
    });
    expect(revalidateWorkspace(db, NOW).total).toBe(0);
    expect(facilityRow(db, directory.facilityId).display_name).toBe("Fortune Test Factory — Oakland site");
  });
});

describe("version and bootstrap hook", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    ({ db, cleanup } = reviewDb());
  });
  afterEach(() => cleanup());

  it("revalidateIfOutdated runs only when the stored version is older (or when forced)", () => {
    seedShapes(db);
    expect(revalidateIfOutdated(db, NOW)).not.toBeNull();
    expect(revalidateIfOutdated(db, NOW)).toBeNull();
    setSetting(db, RULES_VERSION_SETTING, CREDIBILITY_RULES_VERSION - 1);
    expect(needsRevalidation(db)).toBe(true);
    const again = revalidateIfOutdated(db, NOW)!;
    expect(again.version).toBe(1);
    expect(again.total).toBe(1); // only the version: the review columns were already current
    expect(revalidateIfOutdated(db, NOW, true)).toMatchObject({ total: 0 });
  });

  it("a scoped run (a decision, a research write) never records the version: the next bootstrap still reviews everything", () => {
    const { directory } = seedShapes(db);
    const scoped = revalidateWorkspace(db, NOW, { facilityIds: [directory.facilityId] });
    expect(scoped.version).toBe(0);
    expect(storedRulesVersion(db)).toBe(0);
    expect(needsRevalidation(db)).toBe(true);
    expect(revalidateIfOutdated(db, NOW)).toMatchObject({ version: 1 });
    expect(needsRevalidation(db)).toBe(false);
  });

  it("ensureWorkspace reviews the saved corpus once, records the version, and re-runs only when the version is older", () => {
    ensureWorkspace(db);
    expect(storedRulesVersion(db)).toBe(CREDIBILITY_RULES_VERSION);
    const calls = () => vi.mocked(content.revalidateEvidence).mock.calls.length;
    expect(calls()).toBe(1);
    // Saved records are reviewed at startup: a saved site without a street address is held as unverified.
    const held = db.prepare(`SELECT name FROM facilities WHERE review_status = 'needs_review'`).all() as { name: string }[];
    for (const h of held) expect(facilityRow(db, (db.prepare(`SELECT id FROM facilities WHERE name = ?`).get(h.name) as { id: string }).id).address_line).toBeNull();
    ensureWorkspace(db);
    expect(calls()).toBe(1);
    setSetting(db, RULES_VERSION_SETTING, 0);
    ensureWorkspace(db);
    expect(calls()).toBe(2);
    expect(storedRulesVersion(db)).toBe(CREDIBILITY_RULES_VERSION);
  });
});

describe("read models carry the stored review state", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("evidence acceptance and scope, route type correction and basis, contact name review, territory zone, run counts", () => {
    const { curated, directory, pageLabel } = seedShapes(db);
    const ts = "2026-11-18T18:00:00.000Z";
    db.prepare(`INSERT INTO territories (id, name, config_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`).run(
      DEFAULT_TERRITORY.id,
      DEFAULT_TERRITORY.name,
      JSON.stringify(DEFAULT_TERRITORY),
      ts,
      ts,
    );
    db.prepare(`UPDATE facilities SET territory_id = ?, territory_zone = 'oakland-alameda-estuary' WHERE id = ?`).run(DEFAULT_TERRITORY.id, directory.facilityId);
    expect(facilityCard(db, directory.facilityId)?.territoryZone).toBe("Oakland–Alameda estuary");
    db.prepare(`UPDATE facilities SET territory_status = 'outside' WHERE id = ?`).run(pageLabel.facilityId);
    expect(facilityCard(db, pageLabel.facilityId)?.territoryZone).toBeNull();

    // Evidence: acceptance as stored; scope = company for a company-level row, historical for an old operating record.
    const old = upsertSource(db, { url: "https://records.example/2022-permit", title: "2022 permit", provider: "saved", provenance: "saved", publishedAt: "2022-09-20", retrievedAt: ts });
    const step = addEvidence(db, {
      subjectType: "facility",
      subjectId: curated.facilityId,
      field: "work_step",
      claim: "Flow wrapper listed",
      value: "flow wrapping",
      status: "published",
      quote: "Flow wrapper, bread slicer",
      sourceId: old,
      observedAt: "2022-09-20",
      provenance: "saved",
    });
    const menu = addEvidence(db, {
      subjectType: "facility",
      subjectId: curated.facilityId,
      field: "product",
      claim: "Snacks",
      value: "snacks",
      status: "published",
      quote: "- [Snack Generator](https://cocoaworks.example/snacks)",
      sourceId: old,
      observedAt: "2022-09-20",
      provenance: "saved",
    });
    db.prepare(`UPDATE evidence SET acceptance = 'weak', acceptance_reason = 'Navigation link on the company site', scope_override = 'company' WHERE id = ?`).run(menu);
    const [stepView, menuView] = evidenceByIds(db, [step, menu]);
    expect(stepView).toMatchObject({ scope: "historical", acceptance: null });
    expect(menuView).toMatchObject({ scope: "company", acceptance: "weak", acceptanceReason: "Navigation link on the company site" });

    // Routes: the correction keeps the original type visible; the origin is separate from the type.
    db.prepare(`UPDATE contact_routes SET route_type = 'company_line', route_type_original = 'facility_switchboard', route_type_reason = 'Footer number; site not stated' WHERE facility_id = ?`).run(curated.facilityId);
    const [route] = routeViews(db, curated.facilityId);
    expect(route).toMatchObject({ routeType: "company_line", routeTypeOriginal: "facility_switchboard", routeTypeReason: "Footer number; site not stated", basis: "published", callable: true });

    // Contacts: the stored name review wins; without one, role-only / first-name-only are derived and labeled.
    const named = upsertContact(db, { facilityId: curated.facilityId, fullName: "Before Dana Test", title: "Automation engineer", roleCategory: "engineering", provenance: "live" });
    db.prepare(`UPDATE contacts SET name_status = 'needs_review', suggested_name = 'Dana Test', name_review_reason = 'Starts with a closed-class word' WHERE id = ?`).run(named);
    const roleOnly = upsertContact(db, { facilityId: curated.facilityId, fullName: null, targetRole: "Packaging lead", roleCategory: "plant_ops", provenance: "live" });
    const detail = getFacilityDetail(db, curated.facilityId, NOW);
    expect(detail.contacts.find((c) => c.id === named)).toMatchObject({ fullName: "Before Dana Test", nameStatus: "needs_review", suggestedName: "Dana Test", nameReviewReason: "Starts with a closed-class word" });
    expect(detail.contacts.find((c) => c.id === roleOnly)).toMatchObject({ nameStatus: "role_only", suggestedName: null });

    // Runs: distinct eligible / review counts of the run's saved search.
    const list = savedList(db, "Run list", [curated.facilityId, directory.facilityId]);
    revalidateWorkspace(db, NOW);
    const runId = createRun(db, { kind: "discovery", label: "Test discovery", input: { query: "test", kind: "plain" } });
    db.prepare(`UPDATE runs SET saved_search_id = ?, status = 'succeeded' WHERE id = ?`).run(list, runId);
    expect(getRunView(db, runId)).toMatchObject({ eligibleCount: 1, reviewCount: 1 });
    const noSearch = createRun(db, { kind: "discovery", label: "Pending discovery", input: { query: "test", kind: "plain" } });
    expect(getRunView(db, noSearch)).toMatchObject({ eligibleCount: null, reviewCount: null });

    // Briefs: a derived search carries the same distinct counts as the run and the matches header (raw resultCount kept).
    const at = NOW.toISOString();
    db.prepare(`INSERT INTO briefs (id, query, status, provenance, as_of, content_json, created_at, updated_at) VALUES ('brief_ref', 'Reference Co', 'ready', 'saved', ?, '{}', ?, ?)`).run(at, at, at);
    db.prepare(`UPDATE saved_searches SET reference_brief_id = 'brief_ref' WHERE id = ?`).run(list);
    expect(getBriefView(db, "brief_ref")!.derivedSearches).toEqual([expect.objectContaining({ id: list, resultCount: 2, eligibleCount: 1, reviewCount: 1 })]);
  });
});

describe("match-row opener uses accepted evidence only", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("a product supported only by rejected evidence never reaches the question", () => {
    const site = seedSite(db, {
      name: "Shoreline Test Crackers — Oakland site",
      org: { name: "Shoreline Test Crackers", domain: "shoreline-test.example" },
      address: "55 Test Embarcadero",
      website: "https://shoreline-test.example/",
      source: { url: "https://shoreline-test.example/about", title: "About — Shoreline Test Crackers" },
      addressQuote: "Shoreline Test Crackers bakes crackers at 55 Test Embarcadero, Oakland",
    });
    const ev = (field: string, value: string, quote: string) =>
      addEvidence(db, { subjectType: "facility", subjectId: site.facilityId, field, claim: `${field}: ${value}`, value, status: "published", quote, observedAt: "2026-11-18", provenance: "live", runId: "run_test" });
    const seafood = ev("product", "seafood", "May contain milk, egg, wheat, soy, fish, shellfish and sesame.");
    const crackers = ev("product", "crackers", "We bake crackers on two lines at this plant.");
    const packing = ev("work_step", "case packing", "Finished crackers are case packed by hand.");
    setFacilityTag(db, site.facilityId, "product", "seafood", "published", seafood);
    setFacilityTag(db, site.facilityId, "product", "crackers", "published", crackers);
    setFacilityTag(db, site.facilityId, "work_step", "case packing", "published", packing);
    db.prepare(`UPDATE evidence SET acceptance = 'rejected', acceptance_reason = 'Allergen list' WHERE id = ?`).run(seafood);
    db.prepare(`UPDATE evidence SET acceptance = 'accepted' WHERE id IN (?, ?)`).run(crackers, packing);
    const list = savedList(db, "Opener list", [site.facilityId]);
    const q = getSavedSearchView(db, list)!.results[0].openingQuestion ?? "";
    expect(q).toMatch(/crackers/);
    expect(q).not.toMatch(/seafood/);
  });
});
