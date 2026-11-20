/**
 * Data acceptance (spec §6.2) on SAVED-SHAPED input: a workspace as the pre-review build stored it
 * (tests/helpers/acceptance-legacy.ts — the shipped saved corpus plus what the old live research and discovery wrote:
 * page-title organizations and facilities, every taxonomy hit as published evidence, footer and directory numbers as
 * facility switchboards, old match kinds, reasons, next actions and brief content; no review columns, no rules
 * version, a stale corpus hash). The tests then run the real startup path, ensureWorkspace(): corpus reload →
 * credibility revalidation over every stored record.
 *
 * Each spec §3 fixture row is asserted with its positive control; counts are checked on distinct canonical
 * facilities everywhere; nothing stored is rewritten (ids, names, quotes, sources, the old match text kept in
 * original_json).
 *
 * TEST DATA ONLY: a temp database (never ./data), no provider, no network, no real calls.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { briefDatedTexts, expectCountsAgree, expectDatedText, expectKindsAgree, observedPages, row, rows, tempWorkspace, type TempWorkspace } from "./helpers/acceptance";
import { buildLegacyWorkspace, type LegacyIds } from "./helpers/acceptance-legacy";
import { expectCallsStartUnion, expectNoPresuppositions } from "./helpers/pilot";
import type { DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { getSetting } from "@/lib/repo";
import { facilityCard, routeViews } from "@/lib/read";
import { getSavedSearchView } from "@/lib/research/discovery";
import { getBriefView } from "@/lib/research/briefStore";
import { getFacilityDetail } from "@/lib/calls/facility";
import { addMembers, createCampaign } from "@/lib/campaigns";
import { getQueue } from "@/lib/calls/queue";
import { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING } from "@/lib/review/revalidate";
import { SAVED_CORPUS_HASH_KEY, SAVED_RECORDS_SEARCH_ID, savedCorpusHash, SAVED_CORPUS } from "@/lib/saved/load";
import { groupResults } from "@/components/research/searchFilters";
import type { SearchResultView } from "@/lib/api-types";

const NOW = new Date("2026-11-19T18:00:00.000Z");

let ws: TempWorkspace;
let db: DB;
let L: LegacyIds;
let before: { facilities: unknown[]; evidence: unknown[]; sources: unknown[]; results: unknown[]; contacts: unknown[]; routes: unknown[] };

const resultRow = (searchId: string, facilityId: string): SearchResultView =>
  getSavedSearchView(db, searchId)!.results.find((r) => r.facility.id === facilityId)!;
const fac = (id: string) => row<Record<string, string | null>>(db, `SELECT * FROM facilities WHERE id = ?`, id);
const acceptance = (id: string) => row<{ acceptance: string; acceptance_reason: string }>(db, `SELECT acceptance, acceptance_reason FROM evidence WHERE id = ?`, id);

beforeAll(async () => {
  ws = tempWorkspace("sdr-acceptance-saved");
  db = ws.db;
  L = buildLegacyWorkspace(db, await observedPages());
  before = {
    facilities: rows(db, `SELECT id, name, operator_org_id, address_line, city, zip, provenance FROM facilities ORDER BY id`),
    evidence: rows(db, `SELECT id, subject_type, subject_id, field, value, quote, status, source_id FROM evidence ORDER BY id`),
    sources: rows(db, `SELECT id, url, title, published_at FROM sources ORDER BY id`),
    results: rows(db, `SELECT id, saved_search_id, facility_id, rank FROM search_results ORDER BY id`),
    contacts: rows(db, `SELECT id, full_name, title, status FROM contacts ORDER BY id`),
    routes: rows(db, `SELECT id, facility_id, phone_id, email, status, label FROM contact_routes ORDER BY id`),
  };
  // Nothing has been reviewed yet: the old build's state.
  expect(rows(db, `SELECT 1 FROM facilities WHERE review_status != 'eligible' OR identity_basis IS NOT NULL`)).toEqual([]);
  expect(getSetting(db, RULES_VERSION_SETTING, null)).toBeNull();
  // The real startup path.
  ensureWorkspace(db);
});

afterAll(() => ws?.cleanup());

describe("the startup path reviewed the saved workspace without rewriting it", () => {
  it("reloads the changed corpus, records the rules version, and keeps every id, name, quote, source and result row", () => {
    expect(getSetting(db, SAVED_CORPUS_HASH_KEY, null)).toBe(savedCorpusHash(SAVED_CORPUS));
    expect(getSetting(db, RULES_VERSION_SETTING, null)).toBe(CREDIBILITY_RULES_VERSION);
    expect(rows(db, `SELECT id, name, operator_org_id, address_line, city, zip, provenance FROM facilities WHERE id IN (${before.facilities.map(() => "?").join(",")}) ORDER BY id`, ...before.facilities.map((f) => (f as { id: string }).id))).toEqual(before.facilities);
    expect(rows(db, `SELECT id, subject_type, subject_id, field, value, quote, status, source_id FROM evidence WHERE id IN (${before.evidence.map(() => "?").join(",")}) ORDER BY id`, ...before.evidence.map((e) => (e as { id: string }).id))).toEqual(before.evidence);
    expect(rows(db, `SELECT id, saved_search_id, facility_id, rank FROM search_results ORDER BY id`)).toEqual(before.results);
    expect(rows(db, `SELECT id, full_name, title, status FROM contacts ORDER BY id`)).toEqual(before.contacts);
    expect(rows(db, `SELECT id, facility_id, phone_id, email, status, label FROM contact_routes ORDER BY id`)).toEqual(before.routes);
    for (const s of before.sources as { id: string; url: string; title: string; published_at: string | null }[])
      expect(row(db, `SELECT id, url, title, published_at FROM sources WHERE id = ?`, s.id)).toEqual(s);
    // The old match text is kept beside the corrected one.
    const orig = rows<{ original_json: string | null }>(db, `SELECT original_json FROM search_results WHERE saved_search_id = ? AND facility_id = ?`, L.searches.snack, L.fac.firebrand)[0];
    expect(JSON.parse(orig.original_json!)).toMatchObject({ match_kind: "company_peer", next_action: "Facility switchboard (510) 868-0142 · published Nov 18, 2026" });
  });
});

describe("1 · a directory page and a port map page saved as facilities", () => {
  it("are held under Needs review with their source and reason; the page-title names are kept, never applied as business names", () => {
    expect(fac(L.fac.best30)).toMatchObject({
      name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site",
      display_name: null,
      review_status: "needs_review",
      identity_basis: "unresolved",
      suggested_name: "Fortune Cookie Factory",
    });
    expect(fac(L.fac.best30).review_reasons_json).toMatch(/directory_or_map_page.*yellowpages\.com/);
    expect(fac(L.fac.portMap)).toMatchObject({ review_status: "needs_review", identity_basis: "unresolved" });
    expect(fac(L.fac.portMap).review_reasons_json).toMatch(/is a map page, not one business/);
    const detail = getFacilityDetail(db, L.fac.best30, NOW);
    expect(detail.review).toMatchObject({ status: "needs_review", suggestedName: "Fortune Cookie Factory" });
    expect(detail.evidence.find((e) => e.field === "address")?.source?.url).toBe("https://www.yellowpages.com/oakland-ca/wholesale-bakeries");
  });

  it("their old switchboard numbers become labeled company lines; rows ask who is at the address; excluded from totals", () => {
    expect(routeViews(db, L.fac.best30).find((r) => r.id === L.routes.best30)).toMatchObject({
      routeType: "company_line",
      routeTypeOriginal: "facility_switchboard",
      routeTypeReason: expect.stringMatching(/yellowpages\.com/),
      callable: true,
    });
    const r = resultRow(L.searches.snack, L.fac.best30);
    expect(r.reviewStatus).toBe("needs_review");
    expect(r.matchReason).toMatch(/^Needs review — Identity unresolved/);
    expect(r.openingQuestion).toBe("Is this Fortune Cookie Factory at 221 7th St in Oakland?");
    expect(r.nextAction).toMatch(/^Verify who operates 221 7th St, Oakland, CA 94607 before calling/);
    const p = resultRow(L.searches.protein, L.fac.portMap);
    expect(p.reviewStatus).toBe("needs_review");
    expect(p.matchReason).toMatch(/^Needs review — Identity unresolved: "Interactive Properties Map"/);
    expect(groupResults(getSavedSearchView(db, L.searches.snack)!.results).eligible.map((x) => x.facility.id)).not.toContain(L.fac.best30);
  });

  it("are held from bulk add and from the new-prospect queue; an existing campaign membership is kept", () => {
    const cmp = createCampaign(db, { name: "Acceptance (saved) — held pages" }, NOW);
    const res = addMembers(db, cmp.id, { facilityIds: [L.fac.best30, L.fac.portMap, L.fac.ashby], fromSearchId: L.searches.snack }, NOW);
    expect(res).toMatchObject({ added: 1, alreadyPresent: 0, mapped: [] });
    expect(res.held?.map((h) => h.facilityId).sort()).toEqual([L.fac.best30, L.fac.portMap].sort());
    db.prepare(`INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_at) VALUES ('cm_acc_saved', ?, ?, 5, 'active', ?)`).run(cmp.id, L.fac.best30, NOW.toISOString());
    const q = getQueue(db, cmp.id, NOW);
    expect(q.items.map((i) => i.facilityId)).toEqual([L.fac.ashby]);
    expect(q.excluded.needsReview).toEqual([expect.objectContaining({ facilityId: L.fac.best30, reason: expect.stringMatching(/directory or list page/) })]);
    expect(rows(db, `SELECT facility_id FROM campaign_members WHERE campaign_id = ? AND status = 'active' ORDER BY position`, cmp.id)).toHaveLength(2);
  });

  it("positive control: the single-business listing resolves to that business (its weak match waits for a rep)", () => {
    expect(fac(L.fac.somersault)).toMatchObject({ review_status: "eligible", identity_basis: "single_listing", display_name: null });
    expect(facilityCard(db, L.fac.somersault)).toMatchObject({ name: "Somersault Snack Company — Berkeley site", reviewStatus: "eligible" });
    // Toll-free with no site named: a company line, still callable.
    expect(routeViews(db, L.fac.somersault).find((r) => r.id === L.routes.somersault)).toMatchObject({ routeType: "company_line", callable: true });
    expect(resultRow(L.searches.snack, L.fac.somersault)).toMatchObject({ reviewStatus: "needs_review", reviewReasons: [expect.objectContaining({ code: "weak_evidence_only" })] });
  });

  it("a tagline-titled record resolves to the name the page prints (display name only; the stored name is kept)", () => {
    expect(fac(L.fac.hodo)).toMatchObject({ name: "The Tofu Everyone Raves About — Oakland site", display_name: "Hodo — Oakland site", identity_basis: "page_text", review_status: "eligible" });
  });
});

describe("2 · the saved record and the live page label at the same address", () => {
  it("are linked as one site (canonical: the curated record) with both evidence trails; ids, names and evidence remain", () => {
    expect(rows(db, `SELECT facility_id, canonical_facility_id, relation, origin FROM facility_links WHERE relation = 'same_site'`)).toEqual([
      { facility_id: L.fac.connect, canonical_facility_id: L.fac.tcho, relation: "same_site", origin: "auto" },
    ]);
    expect(fac(L.fac.connect)).toMatchObject({ name: "Connect — Berkeley site", display_name: "TCHO Chocolate — Berkeley site", review_status: "linked", identity_basis: "domain_org" });
    expect(fac(L.fac.tcho)).toMatchObject({ review_status: "eligible", identity_basis: "curated" });
    const urls = getFacilityDetail(db, L.fac.tcho, NOW).evidence.filter((e) => e.field === "address").map((e) => e.source?.url);
    expect(urls).toEqual(expect.arrayContaining(["https://tcho.com/pages/our-factory", "https://tcho.com/pages/connect"]));
    const cmp = createCampaign(db, { name: "Acceptance (saved) — same site" }, NOW);
    expect(addMembers(db, cmp.id, { facilityIds: [L.fac.connect, L.fac.tcho] }, NOW)).toMatchObject({ added: 1, mapped: [{ fromFacilityId: L.fac.connect, toFacilityId: L.fac.tcho }] });
  });

  it("an ambiguous record at the same base address (unknown operator, no domain) is held with one note per site", () => {
    expect(fac(L.fac.westbrae)).toMatchObject({ review_status: "needs_review", identity_basis: "named_with_address" });
    const dup = rows<{ canonical_facility_id: string; relation: string }>(db, `SELECT canonical_facility_id, relation FROM facility_links WHERE facility_id = ?`, L.fac.westbrae);
    expect(dup.map((d) => d.relation)).toEqual(["possible_duplicate", "possible_duplicate"]);
    expect(dup.map((d) => d.canonical_facility_id).sort()).toEqual([L.fac.ashby, L.fac.tcho].sort());
    expect(JSON.parse(fac(L.fac.westbrae).review_reasons_json!)).toHaveLength(2);
    const r = resultRow(L.searches.snack, L.fac.westbrae);
    expect(r.reviewStatus).toBe("needs_review");
    expect(r.matchReason).toMatch(/^Needs review — Possible duplicate of /);
  });

  it("positive control: the co-located business with its own operator and domain stays distinct and eligible", () => {
    expect(fac(L.fac.ashby)).toMatchObject({ review_status: "eligible", identity_basis: "own_site" });
    expect(rows(db, `SELECT 1 FROM facility_links WHERE facility_id = ?`, L.fac.ashby)).toEqual([]);
    expect(resultRow(L.searches.snack, L.fac.ashby)).toMatchObject({ reviewStatus: "eligible", matchKind: "company_peer" });
  });
});

describe("3 · the old fulfillment search's chocolate 'peers'", () => {
  it("are removed by validation with the reason; the old kind and reason are kept in original_json; counts agree", () => {
    const v = getSavedSearchView(db, L.searches.fulfillment)!;
    const tcho = v.results.find((r) => r.facility.id === L.fac.tcho)!;
    expect(tcho.reviewStatus).toBe("unsupported");
    expect(tcho.reviewReasons?.map((x) => x.code)).toEqual(expect.arrayContaining(["criterion_dropped"]));
    expect(tcho.matchReason).toMatch(/^Removed by validation: “chocolate” is no longer a search criterion/);
    expect(tcho.sharedWorkflow).toBeNull();
    const orig = row<{ original_json: string }>(db, `SELECT original_json FROM search_results WHERE saved_search_id = ? AND facility_id = ?`, L.searches.fulfillment, L.fac.tcho);
    expect(JSON.parse(orig.original_json)).toMatchObject({ match_kind: "company_peer", match_reason: expect.stringMatching(/consumer packaged goods and gift sets/) });
    expect(groupResults(v.results).eligible.some((r) => r.facility.id === L.fac.tcho || r.facility.id === L.fac.connect)).toBe(false);
    expect(expectCountsAgree(db, L.searches.fulfillment)).toEqual({ eligible: 1, callable: 1, review: 0, removed: 1 });
    expectKindsAgree(db, L.searches.fulfillment);
  });

  it("positive control: the site with documented kitting is a workflow comparison with the shared step", () => {
    const e = resultRow(L.searches.fulfillment, L.fac.estuary);
    expect(e).toMatchObject({ reviewStatus: "eligible", matchKind: "workflow_comparison" });
    expect(e.matchReason).toMatch(/it runs kitting/);
    expect(e.sharedWorkflow).toBeTruthy();
  });

  it("in the snack search the producer is a product comparison, and the kind filter and explanation agree", () => {
    const t = resultRow(L.searches.snack, L.fac.tcho);
    expect(t).toMatchObject({ reviewStatus: "eligible", matchKind: "product_comparison", sharedWorkflow: null });
    expect(expectCountsAgree(db, L.searches.snack)).toEqual({ eligible: 3, callable: 3, review: 3, removed: 0 });
    expectKindsAgree(db, L.searches.snack);
  });

  it("the old protein matches that rested on a product name, a nutrient claim or another product family are removed", () => {
    const v = getSavedSearchView(db, L.searches.protein)!;
    const status = (id: string) => v.results.find((r) => r.facility.id === id)!.reviewStatus;
    expect(status(L.fac.hodo)).toBe("unsupported");
    expect(status(L.fac.mclaughlin)).toBe("unsupported");
    expect(status(L.fac.firebrand)).toBe("unsupported");
    expect(status(L.fac.harbor)).toBe("eligible");
    // Stored criteria are never rewritten (history)…
    const stored = JSON.parse(row<{ criteria_json: string }>(db, `SELECT criteria_json FROM saved_searches WHERE id = ?`, L.searches.protein).criteria_json);
    expect(stored.workSteps).toEqual(expect.arrayContaining(["baking", "roasting"]));
    // …the review drops them, and Match criteria on the API view agrees with the "Removed by validation" rows.
    expect(v.criteria.workSteps).not.toEqual(expect.arrayContaining(["baking"]));
    expect(v.criteria.workSteps).not.toContain("roasting");
    expect(v.criteria.derivedFrom.facts.join(" ")).not.toMatch(/baking|roasting/);
    expect(v.criteriaDropped?.map((d) => d.text)).toEqual(expect.arrayContaining(["baking", "roasting"]));
    expect(resultRow(L.searches.protein, L.fac.mclaughlin).reviewReasons?.map((x) => x.code)).toEqual(expect.arrayContaining(["criterion_dropped"]));
    expect(expectCountsAgree(db, L.searches.protein)).toEqual({ eligible: 1, callable: 1, review: 1, removed: 3 });
    expectKindsAgree(db, L.searches.protein);
  });
});

describe("4 · the old cracker brief's FAQ and navigation claims", () => {
  it("are rejected or weak with their reasons; the evidence rows themselves are kept", () => {
    expect(acceptance(L.evidence.seafood)).toEqual({ acceptance: "rejected", acceptance_reason: "Allergen or ingredient list" });
    expect(acceptance(L.evidence.navSnacksFaq)).toMatchObject({ acceptance: "weak", acceptance_reason: expect.stringMatching(/^Menu link/) });
    expect(acceptance(L.evidence.navSnacksShop)).toMatchObject({ acceptance: "weak" });
    expect(acceptance(L.evidence.magazineSnacks)).toMatchObject({ acceptance: "rejected", acceptance_reason: "Publication or magazine title" });
    expect(acceptance(L.evidence.fdaCpg)).toMatchObject({ acceptance: "rejected" });
    expect(acceptance(L.evidence.bucketPails)).toMatchObject({ acceptance: "rejected" });
    expect(acceptance(L.evidence.perkSnacks)).toMatchObject({ acceptance: "rejected", acceptance_reason: "Job-posting perk or requirement" });
    expect(acceptance(L.evidence.wpChocolate)).toMatchObject({ acceptance: "rejected", acceptance_reason: expect.stringMatching(/Example of goods handled for clients/) });
  });

  it("the rebuilt brief never states them; the site-level cracker evidence is kept; unresolved steps are questions", () => {
    const b = getBriefView(db, L.briefs.marys)!;
    const text = JSON.stringify(b.content);
    expect(text).not.toMatch(/seafood|shellfish|\bpails\b|Pails at this site/i);
    expect(b.content.site.whatHappensHere).toMatchObject({ text: "Production plant — crackers", status: "published" });
    expect(b.content.site.whatHappensHere!.evidenceIds).toContain(L.evidence.marysSiteCrackers);
    expect(acceptance(L.evidence.marysSiteCrackers).acceptance).toBe("accepted");
    expect(b.content.worthDiscussing.tags.find((t) => t.value === "snacks")?.status ?? "hypothesis").not.toBe("published");
    for (const q of b.content.worthDiscussing.openQuestions) expect(q).toMatch(/^(?:Is|Are|How|What|Who|Which|Does)\b.*\?$/);
    expect(b.content.worthDiscussing.openQuestions).toContain("Is case packing done at this site — and if so, by hand or on a machine?");
    // The previous content is in the audit log.
    expect(rows(db, `SELECT 1 FROM audit_log WHERE entity_type = 'brief' AND entity_id = ? AND action = 'credibility_rebuild'`, L.briefs.marys)).toHaveLength(1);
    // The snack search no longer uses the rejected terms (the stored criteria are unchanged).
    const r = resultRow(L.searches.snack, L.fac.firebrand);
    expect(r.matchReason).not.toMatch(/seafood|consumer packaged goods/);
  });

  it("Match criteria on the saved search's API view never shows the rejected or weak facts and terms", () => {
    const v = getSavedSearchView(db, L.searches.snack)!;
    expect(v.criteria.productTerms).not.toContain("seafood");
    expect(v.criteria.workSteps).not.toContain("pails");
    expect(v.criteria.description).not.toMatch(/seafood/);
    expect(v.queryText).not.toMatch(/seafood/);
    // The rejected FAQ ("produces seafood") is listed as no longer used; "snacks" now rests on an accepted trade-press
    // line, so it is described from that source, never from the weak menu link on the Contact page.
    const facts = v.criteria.derivedFrom.facts;
    expect(facts.join(" | ")).not.toMatch(/seafood/);
    expect(facts).not.toContain("Produces snacks (published, company-wide, Contact)");
    expect(facts.find((f) => f.startsWith("Produces snacks"))).toBe("Produces snacks (published, company-wide, bakingbusiness.com)");
    expect(facts.find((f) => f.startsWith("Produces crackers"))).toMatch(/^Produces crackers \(published/);
    expect(v.criteriaDropped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: "Produces seafood (published, company-wide, FAQ)", kind: "fact", reason: expect.stringMatching(/^No longer used — the reference's evidence was rejected/) }),
        expect.objectContaining({ text: "seafood", kind: "product" }),
      ]),
    );
    // The fulfillment search: "chocolate" is gone from the criteria, as its removed rows say.
    const f = getSavedSearchView(db, L.searches.fulfillment)!;
    expect(f.criteria.productTerms).not.toContain("chocolate");
    expect(f.criteria.derivedFrom.facts.join(" ")).not.toMatch(/chocolate/);
    // The stored criteria keep every original term.
    expect(JSON.parse(row<{ criteria_json: string }>(db, `SELECT criteria_json FROM saved_searches WHERE id = ?`, L.searches.snack).criteria_json).productTerms).toContain("seafood");
  });

  it("'Also in' never lists a saved search that removed the facility by validation", () => {
    // TCHO was removed from the fulfillment search: its snack row does not say it is also in that search.
    const t = resultRow(L.searches.snack, L.fac.tcho);
    expect(t.alsoIn.map((a) => a.searchId)).not.toContain(L.searches.fulfillment);
    for (const s of Object.values(L.searches)) {
      for (const r of getSavedSearchView(db, s)!.results)
        for (const a of r.alsoIn) {
          const other = getSavedSearchView(db, a.searchId)!.results.find((x) => x.facility.id === r.facility.id)!;
          expect(other.reviewStatus, `${r.facility.name} in ${a.searchName}`).not.toBe("unsupported");
          expect(a.reviewStatus).toBe(other.reviewStatus === "linked" ? a.reviewStatus : other.reviewStatus);
        }
    }
  });
});

describe("5 · World Pantry and Firebrand", () => {
  it("Newark, the Union City returns address and the policy-page / job-posting addresses stay distinct records with their roles", () => {
    expect(fac(L.fac.wpNewark)).toMatchObject({ address_line: null, review_status: "needs_review" });
    expect(fac(L.fac.wpNewark).review_reasons_json).toMatch(/site_unverified/);
    expect(fac(L.fac.wpUnionCity)).toMatchObject({ address_line: "2917 Whipple Road", city: "Union City", review_status: "eligible" });
    expect(fac(L.fac.kansasCity).review_reasons_json).toMatch(/returns_or_policy_address/);
    expect(fac(L.fac.campHill).review_reasons_json).toMatch(/job_posting_address.*jobs\.jobvite\.com/);
    expect(rows(db, `SELECT 1 FROM facility_links WHERE facility_id IN (?, ?) OR canonical_facility_id IN (?, ?)`, L.fac.wpNewark, L.fac.wpUnionCity, L.fac.wpNewark, L.fac.wpUnionCity)).toEqual([]);
  });

  it("evidence on the Newark record never reads 'This site' for the Union City returns address or a network-wide claim", () => {
    const evs = getFacilityDetail(db, L.fac.wpNewark, NOW).evidence;
    const unionCity = evs.filter((e) => e.field === "address" && /Union City/.test(`${e.value ?? ""}`));
    expect(unionCity.length).toBeGreaterThan(0);
    for (const e of unionCity) expect(e.scope, e.claim).toBe("unverified");
    const networkWide = evs.filter((e) => /network-wide/i.test(e.claim));
    expect(networkWide.length).toBeGreaterThan(0);
    for (const e of networkWide) expect(e.scope, e.claim).not.toBe("site");
    // Positive control: the Union City record's own address evidence is this site.
    const own = getFacilityDetail(db, L.fac.wpUnionCity, NOW).evidence.filter((e) => e.field === "address");
    expect(own.some((e) => e.scope === "site")).toBe(true);
  });

  it("the old brief's packaging opener is replaced by asking who operates the location; the corporate route stays callable", () => {
    const b = getBriefView(db, L.briefs.wp)!.content;
    expect(b.talkTrack.siteVerified).toBe(false);
    expect(b.talkTrack.switchboardOpener).toMatch(/Does your team operate a site there/);
    expect(b.talkTrack.switchboardOpener).not.toMatch(/oversees packaging/);
    expect(b.nextStep).toMatch(/ask who operates the Newark/);
    expect(b.peers).toEqual([]);
    expect(b.whoKnowsTheWork.bestRoute).toMatchObject({ routeType: "corporate_office" });
    expect(routeViews(db, L.fac.wpNewark).find((r) => r.routeType === "corporate_office")).toMatchObject({ callable: true });
  });

  it("the footer number is re-typed to a labeled, callable company line (original type kept); 2022 equipment is historical", () => {
    expect(routeViews(db, L.fac.firebrand).find((r) => r.id === L.routes.firebrandFooter)).toMatchObject({
      routeType: "company_line",
      routeTypeOriginal: "facility_switchboard",
      label: "Company number (site footer)",
      callable: true,
      basis: "published",
    });
    const r = resultRow(L.searches.snack, L.fac.firebrand);
    expect(r).toMatchObject({ reviewStatus: "eligible", matchKind: "company_peer" });
    expect(r.bestRoute).toMatchObject({ routeType: "company_line", label: "Company line" });
    expect(r.matchReason).toMatch(/documented in 2022/);
    expect(r.nextAction).toMatch(/^Company line · Ask for the Alameda Point bakery, then the production or packing manager · page date unknown, retrieved Nov 18, 2026/);
    expect(r.nextAction).not.toMatch(/Facility switchboard|published Nov/);
    const eq = getFacilityDetail(db, L.fac.firebrand, NOW).evidence.filter((e) => e.field === "work_step");
    expect(eq.length).toBeGreaterThan(0);
    for (const e of eq.filter((x) => x.source?.publishedAt?.startsWith("2022"))) expect(e.scope).toBe("historical");
    // The brief's Similar facilities line keeps that date: Firebrand's baking rests only on the 2022 city record.
    const peers = getBriefView(db, L.briefs.marys)!.content.peers;
    expect(peers.find((p) => p.facilityId === L.fac.firebrand)?.reason).toMatch(/also baking \(documented in 2022\)$/);
    // Positive control: a peer whose baking is current evidence reads without a date.
    expect(peers.find((p) => p.facilityId === L.fac.ashby)?.reason).toMatch(/also baking$/);
  });

  it("every dated line in the rebuilt briefs and the saved list says what kind of date it is and carries its year", () => {
    for (const b of Object.values(L.briefs)) expectDatedText(briefDatedTexts(getBriefView(db, b)!.content));
    const savedList = getSavedSearchView(db, SAVED_RECORDS_SEARCH_ID)!;
    expectDatedText(savedList.results.flatMap((r) => [r.matchReason, r.nextAction ?? ""]));
    // The saved public-records list follows the same review (the TCHO record is eligible; nothing held).
    expect(expectCountsAgree(db, savedList.id)).toEqual({ eligible: 5, callable: 5, review: 0, removed: 0 });
  });

  it("positive controls: a site line printed with the address on the operator's own page stays a facility switchboard", () => {
    expect(routeViews(db, L.fac.ashby).find((r) => r.id === L.routes.ashby)).toMatchObject({ routeType: "facility_switchboard", routeTypeOriginal: null });
    expect(routeViews(db, L.fac.peerless).find((r) => r.label === "Office phone")).toMatchObject({ routeType: "facility_switchboard", callable: true });
    expect(routeViews(db, L.fac.courage).find((r) => r.phone)).toMatchObject({ routeType: "company_line", callable: true });
  });
});

describe("6 · contacts", () => {
  it("a malformed name is held with a suggestion and never recommended; a place name is rejected; names are never rewritten", () => {
    expect(row(db, `SELECT full_name, name_status, suggested_name FROM contacts WHERE id = ?`, L.contacts.beforeMadhu)).toEqual({
      full_name: "Before Madhu Bangalore",
      name_status: "needs_review",
      suggested_name: "Madhu Bangalore",
    });
    expect(row(db, `SELECT full_name, name_status FROM contacts WHERE id = ?`, L.contacts.campHill)).toEqual({ full_name: "Camp Hill", name_status: "rejected" });
    expect(row(db, `SELECT name_status FROM contacts WHERE id = ?`, L.contacts.nate)).toEqual({ name_status: "ok" });
    const contacts = getBriefView(db, L.briefs.marys)!.content.whoKnowsTheWork.contacts;
    const held = contacts.find((c) => c.contactId === L.contacts.beforeMadhu);
    if (held) expect(held).toMatchObject({ status: "hypothesis", label: expect.stringMatching(/^Name needs review: /) });
    expect(contacts.filter((c) => c.status === "published").map((c) => c.label).join(" | ")).not.toMatch(/Before Madhu|Camp Hill/);
    for (const c of contacts.filter((x) => /role to ask for/.test(x.label))) expect(c.status).toBe("hypothesis");
    expect(rows(db, `SELECT name_status FROM contacts WHERE full_name = 'Shaun'`)).toEqual([{ name_status: "first_name_only" }]);
  });
});

describe("counts and selection on the saved workspace", () => {
  it("every saved search's counts agree; selecting the eligible snack rows twice adds them once", () => {
    for (const s of Object.values(L.searches)) expectCountsAgree(db, s);
    expect(getBriefView(db, L.briefs.marys)!.derivedSearches).toEqual([expect.objectContaining({ id: L.searches.snack, eligibleCount: 3, reviewCount: 3 })]);
    const cmp = createCampaign(db, { name: "Acceptance (saved) — selection" }, NOW);
    const eligible = groupResults(getSavedSearchView(db, L.searches.snack)!.results).eligible.map((r) => r.facility.id);
    expect(eligible.sort()).toEqual([L.fac.firebrand, L.fac.tcho, L.fac.ashby].sort());
    expect(addMembers(db, cmp.id, { facilityIds: eligible, fromSearchId: L.searches.snack }, NOW)).toMatchObject({ added: 3, alreadyPresent: 0, held: [], mapped: [] });
    expect(addMembers(db, cmp.id, { facilityIds: eligible, fromSearchId: L.searches.snack }, NOW)).toMatchObject({ added: 0, alreadyPresent: 3 });
    const all = getSavedSearchView(db, L.searches.snack)!.results.map((r) => r.facility.id);
    const res = addMembers(db, cmp.id, { facilityIds: all, fromSearchId: L.searches.snack }, NOW);
    expect(res.mapped).toEqual([{ fromFacilityId: L.fac.connect, toFacilityId: L.fac.tcho }]);
    expect(res.held?.map((h) => h.facilityId).sort()).toEqual([L.fac.best30, L.fac.westbrae].sort());
    // The facility of a weak-evidence match is itself eligible, so a deliberate add of it is accepted (see report).
    expect(res.added).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Pilot pass (QA7): presupposition invariant and Calls start counts   */
/* ------------------------------------------------------------------ */

describe("pilot · questions and Calls start counts on the stored content", () => {
  it("no brief talk track, call prep, match-row question, queue opener or facility question names an unconfirmed step", () => {
    expectNoPresuppositions(db, NOW);
  });

  it("Calls start counts distinct canonical facilities: distinctEligible is the union of the per-search eligible sets", () => {
    expectCallsStartUnion(db, NOW);
  });
});
