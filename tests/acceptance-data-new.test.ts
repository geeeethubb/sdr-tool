/**
 * Data acceptance (spec §6.2) on NEWLY GENERATED input: the first batch runs through the real pipeline — executeRun →
 * company research / discovery → identity before upsert → the scoped revalidation hook — with the real Claude
 * provider (ClaudeWebResearch over the official SDK) talking to the in-process mock Anthropic API in its "observed"
 * scenario: the page shapes a live batch turned into the credibility defects of spec §3, plus positive controls.
 * Two extra discoveries use a scripted provider with the same contract (an ambiguous co-located record, and a
 * documented kitting site for the service search).
 *
 * Each fixture row of spec §3 is asserted with its positive control, and every count is checked on distinct canonical
 * facilities across read.searchCounts, SavedSearchSummary, RunView, BriefView.derivedSearches and the Matches rows,
 * plus what add-to-campaign and the call queue do with the same records.
 *
 * TEST DATA ONLY: temp databases (never ./data), a placeholder API key, a local mock (no network), no real calls.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  briefDatedTexts,
  expectCountsAgree,
  expectDatedText,
  expectKindsAgree,
  facilityIdLike,
  observedPages,
  row,
  rows,
  runFirstBatch,
  scriptedDiscovery,
  startMock,
  tempWorkspace,
  useMockProvider,
  type MockAnthropic,
  type TempWorkspace,
} from "./helpers/acceptance";
import { expectCallsStartUnion, expectNoPresuppositions } from "./helpers/pilot";
import type { DB } from "@/lib/db";
import type { RunView, SearchResultView } from "@/lib/api-types";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { facilityCard, routeViews, searchCounts } from "@/lib/read";
import { getSavedSearchView, matchReasonsForFacility } from "@/lib/research/discovery";
import { getBriefView } from "@/lib/research/briefStore";
import { getFacilityDetail } from "@/lib/calls/facility";
import { addMembers, createCampaign } from "@/lib/campaigns";
import { getQueue } from "@/lib/calls/queue";
import { saveCall } from "@/lib/calls/save";
import { judgeEvidence } from "@/lib/review/evidence";
import { CREDIBILITY_RULES_VERSION } from "@/lib/review/version";
import { groupResults } from "@/components/research/searchFilters";
import type { DiscoveryInput } from "@/lib/types";

const NOW = new Date("2026-11-19T18:00:00.000Z");

let mock: MockAnthropic;
let restoreEnv: () => void;
let ws: TempWorkspace;
let db: DB;
let runs: Record<number, RunView>;
let U: Record<string, string>;
const search = { snack: "", fulfillment: "", protein: "" };
const brief = { marys: "", wp: "", ts: "" };
const fac = {} as Record<"best30" | "port" | "connect" | "tcho" | "ashby" | "somersault" | "bayline" | "firebrand" | "harbor" | "wpNewark" | "wpUnionCity" | "marysReno", string>;

const row4 = (searchId: string, facilityId: string): SearchResultView | undefined =>
  getSavedSearchView(db, searchId)!.results.find((r) => r.facility.id === facilityId);

beforeAll(async () => {
  mock = await startMock("observed");
  restoreEnv = useMockProvider(mock.url);
  ws = tempWorkspace("sdr-acceptance-new");
  db = ws.db;
  U = (await observedPages()).urls;
  runs = await runFirstBatch(db, NOW);
  search.snack = runs[4].savedSearchId!;
  search.fulfillment = runs[5].savedSearchId!;
  search.protein = runs[6].savedSearchId!;
  brief.marys = runs[1].outputBriefId!;
  brief.wp = runs[2].outputBriefId!;
  brief.ts = runs[3].outputBriefId!;
  const must = (like: string) => {
    const id = facilityIdLike(db, like);
    if (!id) throw new Error(`no facility ${like}`);
    return id;
  };
  Object.assign(fac, {
    best30: must("Best 30 Wholesale Bakeries%"),
    port: must("Interactive Properties Map%"),
    connect: must("Connect — %"),
    tcho: must("TCHO Chocolate%"),
    ashby: must("Ashby Cracker Works%"),
    somersault: must("Somersault Snack Company%"),
    bayline: must("Bayline Snack Works%"),
    firebrand: must("Firebrand%"),
    harbor: must("Harbor Provisions%"),
    wpNewark: must("World Pantry — Newark%"),
    wpUnionCity: must("WorldPantry.com returns center%"),
    marysReno: must("Mary's Gone Crackers%"),
  });
});

afterAll(async () => {
  restoreEnv?.();
  ws?.cleanup();
  await mock?.close();
});

describe("the observed batch ran through the live-provider path", () => {
  it("every run succeeded with the Claude provider against the local mock, and the workspace is versioned", () => {
    for (const slot of [1, 2, 3, 4, 5, 6]) {
      expect(runs[slot].status, `run ${slot}: ${runs[slot].statusReason}`).toBe("succeeded");
      expect(runs[slot].provider).toBe("claude");
      expect(runs[slot].mode).toBe("live");
    }
    expect(mock.requests().filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(6);
    expect(row<{ value_json: string }>(db, `SELECT value_json FROM settings WHERE key = 'credibility_rules_version'`).value_json).toBe(String(CREDIBILITY_RULES_VERSION));
    // The scoped revalidation hook ran after each persistence: every stored row carries a review verdict.
    expect(rows(db, `SELECT id FROM facilities WHERE review_rules_version IS NULL`)).toEqual([]);
    expect(rows(db, `SELECT id FROM evidence WHERE field IN ('product','work_step','pack_format','process','facility_type') AND acceptance IS NULL`)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Row 1 · directory and map pages                                     */
/* ------------------------------------------------------------------ */

describe("1 · a directory page and a port map page are not facilities", () => {
  it("are held under Needs review with their source and reason; the page title never becomes an organization", () => {
    const best = row<Record<string, string | null>>(db, `SELECT * FROM facilities WHERE id = ?`, fac.best30);
    expect(best).toMatchObject({
      name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site",
      display_name: null,
      review_status: "needs_review",
      identity_basis: "unresolved",
      operator_org_id: null,
      // The business printed on the list is offered for review, never applied (and never the list's own heading).
      suggested_name: "Fortune Cookie Factory",
    });
    const reasons = JSON.parse(best.review_reasons_json!) as { code: string; text: string }[];
    expect(reasons[0]).toMatchObject({ code: "directory_or_map_page" });
    expect(reasons[0].text).toContain("yellowpages.com");
    const port = row<Record<string, string | null>>(db, `SELECT * FROM facilities WHERE id = ?`, fac.port);
    expect(port).toMatchObject({ review_status: "needs_review", identity_basis: "unresolved", operator_org_id: null });
    expect(port.review_reasons_json).toMatch(/is a map page, not one business/);
    // Source preserved: the address evidence still cites the list / map page.
    const src = (fid: string) => rows<{ url: string }>(db, `SELECT s.url FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.subject_id = ? AND e.field = 'address'`, fid).map((r) => r.url);
    expect(src(fac.best30)).toEqual([U.ypWholesaleBakeries]);
    expect(src(fac.port)).toEqual([U.portMap]);
    expect(rows(db, `SELECT id FROM organizations WHERE name LIKE 'Best 30%' OR name LIKE 'Interactive Properties Map%'`)).toEqual([]);
  });

  it("are excluded from eligible and callable totals; their rows ask who is at the address, never a packing question", () => {
    const snack = searchCounts(db, [search.snack]).get(search.snack)!;
    const r = row4(search.snack, fac.best30)!;
    expect(r.reviewStatus).toBe("needs_review");
    expect(r.matchReason).toMatch(/^Needs review — Identity unresolved: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews" \(yellowpages\.com\)/);
    expect(r.openingQuestion).toBe("Is this Fortune Cookie Factory at 221 7th St in Oakland?");
    expect(r.nextAction).toMatch(/^Verify who operates 221 7th St, Oakland, CA 94607 before calling/);
    // The listed number is a directory number: a company line, never a facility switchboard.
    expect(routeViews(db, fac.best30).find((x) => x.phone)).toMatchObject({ routeType: "company_line", basis: "published" });
    expect(facilityCard(db, fac.best30)).toMatchObject({ reviewStatus: "needs_review" });
    const p = row4(search.protein, fac.port)!;
    expect(p.reviewStatus).toBe("needs_review");
    expect(p.openingQuestion).toMatch(/^Who operates the site at 530 Water Street in Oakland/);
    expect(p.matchReason).not.toMatch(/^Interactive Properties Map (?:handles|makes)/);
    // Counted under review only.
    expect(snack.review).toBeGreaterThanOrEqual(1);
    const groups = groupResults(getSavedSearchView(db, search.snack)!.results);
    expect(groups.eligible.map((x) => x.facility.id)).not.toContain(fac.best30);
    expect(groups.review.map((x) => x.facility.id)).toContain(fac.best30);
  });

  it("are held from bulk add-to-campaign and skipped as new prospects in the call queue (a due callback still surfaces)", () => {
    const cmp = createCampaign(db, { name: "Acceptance — held pages" }, NOW);
    const res = addMembers(db, cmp.id, { facilityIds: [fac.best30, fac.port, fac.bayline], fromSearchId: search.snack }, NOW);
    expect(res).toMatchObject({ added: 1, alreadyPresent: 0, mapped: [] });
    expect(res.held?.map((h) => h.facilityId).sort()).toEqual([fac.best30, fac.port].sort());
    expect(res.held?.find((h) => h.facilityId === fac.best30)?.reason).toMatch(/directory or list page/);
    // A membership from before the review (legacy data) stays, but the queue holds it out of new prospects.
    db.prepare(`INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_at) VALUES ('cm_acc_legacy', ?, ?, 9, 'active', ?)`).run(cmp.id, fac.best30, NOW.toISOString());
    const q = getQueue(db, cmp.id, NOW);
    expect(q.items.map((i) => i.facilityId)).not.toContain(fac.best30);
    expect(q.items.map((i) => i.facilityId)).toContain(fac.bayline);
    expect(q.excluded.needsReview?.map((x) => x.facilityId)).toContain(fac.best30);
    // A callback the rep scheduled surfaces even while the site is under review (no real call is made; a voicemail
    // reaches nobody, so the site stays unconfirmed).
    const route = routeViews(db, fac.best30).find((x) => x.callable)!;
    saveCall(
      db,
      {
        idempotencyKey: "acc-new-callback",
        facilityId: fac.best30,
        campaignId: cmp.id,
        routeId: route.id,
        outcome: "voicemail",
        notes: "Test note: left a voicemail, will call back (test data).",
        followUp: { kind: "callback", dueLocal: "2026-11-19T09:00", timezone: "America/Los_Angeles", action: "Confirm who operates the address", contact: "none" },
      },
      new Date("2026-11-19T16:00:00.000Z"),
    );
    expect(row(db, `SELECT review_status FROM facilities WHERE id = ?`, fac.best30)).toEqual({ review_status: "needs_review" });
    const due = getQueue(db, cmp.id, NOW);
    expect(due.items.find((i) => i.facilityId === fac.best30)?.bucket).toBeDefined();
    expect(due.excluded.needsReview?.map((x) => x.facilityId)).not.toContain(fac.best30);
  });

  it("a third-party article titled '<Business> … | <Publisher>' is not the publisher's site: held, the business suggested", async () => {
    const res = await scriptedDiscovery(
      db,
      { query: "Berkeley chocolate makers on Gilman Street", kind: "plain", name: "Gilman chocolate (acceptance)" },
      [
        {
          url: "https://east-bay-news.fixture.example/2026/dellwood-chocolate-studio",
          title: "Dellwood Chocolate Studio (Fixture) opens on Gilman | East Bay News (Fixture)",
          text: [
            "# Dellwood Chocolate Studio (Fixture) opens on Gilman",
            "FIXTURE TEST DATA — fictional business used for offline tests.",
            "Dellwood Chocolate Studio (Fixture) makes chocolate bars at its new studio at 820 Test Gilman St, Berkeley, CA 94710.",
          ].join("\n"),
        },
      ],
      NOW,
    );
    expect(res.status, res.statusReason ?? "").toBe("succeeded");
    const stored = rows<{ id: string; name: string }>(db, `SELECT id, name FROM facilities WHERE address_line = '820 Test Gilman St'`);
    expect(stored).toHaveLength(1);
    const { id, name } = stored[0];
    if (name.startsWith("Dellwood")) {
      // Named after the business the page prints with the address: a third-party page naming it (I9).
      expect(row(db, `SELECT review_status, identity_basis FROM facilities WHERE id = ?`, id)).toEqual({ review_status: "eligible", identity_basis: "named_with_address" });
      return;
    }
    // Discovery named the site after the title segment matching the page's domain — the publisher (see the report):
    // the review never lets that name stand; it holds the site and offers the business the page prints.
    expect(name).toBe("East Bay News (Fixture) — Berkeley site");
    // Identity ran before upsert: the publisher never became the site's operator organization or website.
    expect(row(db, `SELECT operator_org_id, website FROM facilities WHERE id = ?`, id)).toEqual({ operator_org_id: null, website: null });
    expect(rows(db, `SELECT id FROM organizations WHERE name LIKE 'East Bay News%'`)).toEqual([]);
    expect(row(db, `SELECT review_status, identity_basis, suggested_name FROM facilities WHERE id = ?`, id)).toEqual({
      review_status: "needs_review",
      identity_basis: "unresolved",
      suggested_name: "Dellwood Chocolate Studio (Fixture)",
    });
    expect(String(row<{ r: string }>(db, `SELECT review_reasons_json AS r FROM facilities WHERE id = ?`, id).r)).toMatch(/publisher_page/);
    const r = getSavedSearchView(db, res.savedSearchId!)!.results.find((x) => x.facility.id === id)!;
    expect(r.reviewStatus).toBe("needs_review");
    expect(r.matchReason).toMatch(/^Needs review — Identity unresolved: "East Bay News \(Fixture\)" publishes this page/);
    expect(r.openingQuestion).toBe("Is this Dellwood Chocolate Studio (Fixture) at 820 Test Gilman St in Berkeley?");
    expect(expectCountsAgree(db, res.savedSearchId!).eligible).toBe(searchCounts(db, [res.savedSearchId!]).get(res.savedSearchId!)!.eligible);
    expectKindsAgree(db, res.savedSearchId!);
  });

  it("positive control: a valid directory listing for one named business resolves to that business", () => {
    expect(row(db, `SELECT name, display_name, review_status, identity_basis FROM facilities WHERE id = ?`, fac.somersault)).toEqual({
      name: "Somersault Snack Company — Berkeley site",
      display_name: null,
      review_status: "eligible",
      identity_basis: "single_listing",
    });
    expect(facilityCard(db, fac.somersault)).toMatchObject({ name: "Somersault Snack Company — Berkeley site", operatorName: "Somersault Snack Company", reviewStatus: "eligible" });
    // Its only product word is in its own name (weak under the lead's strict policy): the MATCH waits for a rep.
    const r = row4(search.snack, fac.somersault)!;
    expect(r.reviewStatus).toBe("needs_review");
    expect(r.reviewReasons?.[0]).toMatchObject({ code: "weak_evidence_only" });
  });
});

/* ------------------------------------------------------------------ */
/* Row 2 · the same site under a page label                            */
/* ------------------------------------------------------------------ */

describe("2 · a saved record and a live page label at the same address", () => {
  it("present one actionable facility with both evidence trails; nothing is merged or renamed", () => {
    expect(rows(db, `SELECT facility_id, canonical_facility_id, relation, origin FROM facility_links WHERE relation = 'same_site'`)).toEqual([
      { facility_id: fac.connect, canonical_facility_id: fac.tcho, relation: "same_site", origin: "auto" },
    ]);
    expect(row(db, `SELECT name, review_status, identity_basis FROM facilities WHERE id = ?`, fac.connect)).toEqual({
      name: "Connect — Berkeley site",
      review_status: "linked",
      identity_basis: "domain_org",
    });
    expect(facilityCard(db, fac.connect)).toMatchObject({ name: "TCHO Chocolate — Berkeley site", originalName: "Connect — Berkeley site", linkedTo: { facilityId: fac.tcho } });
    const detail = getFacilityDetail(db, fac.tcho, NOW);
    const addressSources = detail.evidence.filter((e) => e.field === "address").map((e) => e.source?.url);
    expect(addressSources).toEqual(expect.arrayContaining(["https://tcho.com/pages/our-factory", U.tchoConnect]));
    expect(detail.review?.links).toEqual([expect.objectContaining({ facilityId: fac.connect, relation: "same_site", isCanonical: false })]);
    expect(matchReasonsForFacility(db, fac.tcho).map((m) => m.searchId)).toContain(search.snack);
    // The snack search shows one TCHO row (Connect folds into it) and counts it once.
    const groups = groupResults(getSavedSearchView(db, search.snack)!.results);
    expect(groups.eligible.filter((x) => x.facility.id === fac.tcho || x.facility.id === fac.connect).map((x) => x.facility.id)).toEqual([fac.tcho]);
    expect(groups.linkedOn.get(fac.tcho)?.map((x) => x.facility.id)).toEqual([fac.connect]);
  });

  it("selecting both records adds one campaign member (mapped to the canonical site)", () => {
    const cmp = createCampaign(db, { name: "Acceptance — same site" }, NOW);
    const res = addMembers(db, cmp.id, { facilityIds: [fac.tcho, fac.connect], fromSearchId: search.snack }, NOW);
    expect(res).toMatchObject({ added: 1, alreadyPresent: 0, held: [], mapped: [{ fromFacilityId: fac.connect, toFacilityId: fac.tcho }] });
    expect(res.campaign.members.map((m) => m.facility.id)).toEqual([fac.tcho]);
  });

  it("positive control: a co-located business with its own operator and domain stays distinct and eligible", () => {
    expect(row(db, `SELECT address_line, review_status, identity_basis FROM facilities WHERE id = ?`, fac.ashby)).toEqual({
      address_line: "3100 San Pablo Avenue, Suite 120",
      review_status: "eligible",
      identity_basis: "own_site",
    });
    expect(rows(db, `SELECT 1 FROM facility_links WHERE facility_id = ? OR canonical_facility_id = ?`, fac.ashby, fac.ashby)).toEqual([]);
    expect(row4(search.snack, fac.ashby)).toMatchObject({ reviewStatus: "eligible", matchKind: "company_peer" });
  });

  it("an ambiguous record at the same address (unknown operator, no domain of its own) is held, never merged", async () => {
    const before = rows<{ id: string }>(db, `SELECT id FROM facilities WHERE address_line LIKE '3100 San Pablo%'`).map((r) => r.id);
    const res = await scriptedDiscovery(
      db,
      { query: "Berkeley chocolate makers on San Pablo Avenue", kind: "plain", name: "Berkeley chocolate (acceptance)" },
      [
        {
          url: "https://east-bay-news.fixture.example/2026/westbrae-test-kitchen",
          title: "Westbrae Test Kitchen (Fixture)",
          text: [
            "# Westbrae Test Kitchen (Fixture) opens on San Pablo Avenue",
            "FIXTURE TEST DATA — fictional business used for offline tests.",
            "Westbrae Test Kitchen (Fixture) makes chocolate truffles in small batches at 3100 San Pablo Avenue, Unit 3, Berkeley, CA 94702.",
          ].join("\n"),
        },
      ],
      NOW,
    );
    expect(res.status, res.statusReason ?? "").toBe("succeeded");
    const westbrae = facilityIdLike(db, "Westbrae Test Kitchen%")!;
    expect(westbrae, getSavedSearchView(db, res.savedSearchId!)?.searchedSummary ?? res.statusReason ?? "").toBeTruthy();
    expect(westbrae).toBeTruthy();
    expect(before.every((id) => !!row(db, `SELECT id FROM facilities WHERE id = ?`, id))).toBe(true);
    expect(row(db, `SELECT review_status FROM facilities WHERE id = ?`, westbrae)).toEqual({ review_status: "needs_review" });
    // One possible-duplicate note per site (the linked page-label record folds into its canonical site).
    const dup = rows<{ canonical_facility_id: string; relation: string }>(db, `SELECT canonical_facility_id, relation FROM facility_links WHERE facility_id = ? ORDER BY canonical_facility_id`, westbrae);
    expect(dup.every((l) => l.relation === "possible_duplicate")).toBe(true);
    expect(dup.map((l) => l.canonical_facility_id).sort()).toEqual([fac.ashby, fac.tcho].sort());
    // The established sites keep their status; the co-located control is not held because of the newcomer.
    expect(row(db, `SELECT review_status FROM facilities WHERE id = ?`, fac.tcho)).toEqual({ review_status: "eligible" });
    expect(row(db, `SELECT review_status FROM facilities WHERE id = ?`, fac.ashby)).toEqual({ review_status: "eligible" });
    const r = getSavedSearchView(db, res.savedSearchId!)!.results.find((x) => x.facility.id === westbrae)!;
    expect(r.reviewStatus).toBe("needs_review");
    expect(r.matchReason).toMatch(/^Needs review — Possible duplicate of /);
    expect(row(db, `SELECT identity_basis FROM facilities WHERE id = ?`, westbrae)).toEqual({ identity_basis: "named_with_address" });
    expectCountsAgree(db, res.savedSearchId!);
    expectKindsAgree(db, res.savedSearchId!);
  });

  it("a second business on a curated site's exact street line (no suite) is its own facility; nothing of it lands on the curated record", async () => {
    const peerless = facilityIdLike(db, "Peerless Coffee%")!;
    expect(peerless).toBeTruthy();
    const before = row<{ provenance: string; name: string; operator_org_id: string }>(db, `SELECT provenance, name, operator_org_id FROM facilities WHERE id = ?`, peerless);
    const res = await scriptedDiscovery(
      db,
      { query: "Oakland kombucha bottlers", kind: "plain", name: "Oakland kombucha (acceptance)" },
      [
        {
          url: "https://gammakombucha.fixture.example/visit",
          title: "Visit — Gamma Kombucha (Fixture)",
          text: [
            "# Visit Gamma Kombucha (Fixture)",
            "FIXTURE TEST DATA — fictional business used for offline tests.",
            "Gamma Kombucha (Fixture) brews kombucha and runs bottling at 260 Oak Street, Oakland, CA 94607.",
          ].join("\n"),
        },
      ],
      NOW,
    );
    expect(res.status, res.statusReason ?? "").toBe("succeeded");
    const gamma = facilityIdLike(db, "Gamma Kombucha%");
    expect(gamma, "the second tenant is stored as its own facility").toBeTruthy();
    expect(gamma).not.toBe(peerless);
    // The curated record gains nothing from the other business's page and keeps its name, operator and origin.
    expect(rows(db, `SELECT e.id FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.subject_type = 'facility' AND e.subject_id = ? AND s.domain LIKE '%gammakombucha%'`, peerless)).toEqual([]);
    expect(rows(db, `SELECT value FROM facility_tags WHERE facility_id = ? AND value IN ('kombucha', 'bottling')`, peerless)).toEqual([]);
    expect(row(db, `SELECT provenance, name, operator_org_id FROM facilities WHERE id = ?`, peerless)).toEqual(before);
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results.some((r) => r.facility.id === peerless && r.reviewStatus === "eligible")).toBe(false);
    // Their own domains differ: distinct co-located businesses, neither held because of the other.
    expect(rows(db, `SELECT relation FROM facility_links WHERE (facility_id = ? AND canonical_facility_id = ?) OR (facility_id = ? AND canonical_facility_id = ?)`, gamma, peerless, peerless, gamma)).toEqual([]);
    expect(row(db, `SELECT review_status FROM facilities WHERE id = ?`, peerless)).toEqual({ review_status: "eligible" });
    expectCountsAgree(db, res.savedSearchId!);
  });

  it("two own-domain businesses printed at one street line in one run stay two facilities", async () => {
    const page = (slug: string, name: string, line: string) => ({
      url: `https://${slug}.fixture.example/about`,
      title: `About — ${name}`,
      text: ["# About " + name, "FIXTURE TEST DATA — fictional business used for offline tests.", line].join("\n"),
    });
    const res = await scriptedDiscovery(
      db,
      { query: "Oakland snack makers packing bags", kind: "plain", name: "Oakland snack bagging (acceptance)" },
      [
        page("alphagranola", "Alpha Granola (Fixture)", "Alpha Granola (Fixture) makes granola snacks and packs them into bags at 1200 Test Harbor Way, Oakland, CA 94607."),
        page("betajerky", "Beta Jerky (Fixture)", "Beta Jerky (Fixture) makes jerky snacks and packs them into bags at 1200 Test Harbor Way, Oakland, CA 94607."),
      ],
      NOW,
    );
    expect(res.status, res.statusReason ?? "").toBe("succeeded");
    const alpha = facilityIdLike(db, "Alpha Granola%");
    const beta = facilityIdLike(db, "Beta Jerky%");
    expect(alpha).toBeTruthy();
    expect(beta).toBeTruthy();
    expect(alpha).not.toBe(beta);
    expect(rows(db, `SELECT e.id FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.subject_type = 'facility' AND e.subject_id = ? AND s.domain LIKE '%betajerky%'`, alpha)).toEqual([]);
    expect(row<{ review_reasons_json: string }>(db, `SELECT review_reasons_json FROM facilities WHERE id = ?`, alpha).review_reasons_json).not.toMatch(/operator_conflict/);
  });
});

/* ------------------------------------------------------------------ */
/* Row 3 · service search vs broad CPG overlap                         */
/* ------------------------------------------------------------------ */

describe("3 · a fulfillment / kitting search never returns a chocolate producer as a peer", () => {
  it("the reference's client example is not a criterion and the chocolate pages are not stored as matches", () => {
    const v = getSavedSearchView(db, search.fulfillment)!;
    expect(v.criteria.productTerms).not.toContain("chocolate");
    expect(v.criteria.derivedFrom.facts.join(" | ")).not.toMatch(/chocolate/i);
    expect(v.results.filter((r) => r.facility.id === fac.tcho || r.facility.id === fac.connect)).toEqual([]);
    expect(expectCountsAgree(db, search.fulfillment)).toEqual({ eligible: 0, callable: 0, review: 0, removed: 0 });
    expect(runs[5].statusReason).toMatch(/0 matches/);
    expect(v.searchedSummary).toMatch(/without comparable site evidence/);
  });

  it("in the snack search the same producer is a product comparison: kind, filter chip and explanation agree", () => {
    const r = row4(search.snack, fac.tcho)!;
    expect(r).toMatchObject({ reviewStatus: "eligible", matchKind: "product_comparison", sharedWorkflow: null });
    expect(r.matchReason).toMatch(/makes a comparable product \(chocolate and confectionery\); no shared work step is documented/);
    expectKindsAgree(db, search.snack);
  });

  it("positive control: a site with documented kitting is a workflow comparison or peer for the same reference", async () => {
    const def = FIRST_BATCH.find((d) => d.slot === 5)!.input as DiscoveryInput;
    const res = await scriptedDiscovery(
      db,
      { ...def, name: "Kitting sites (acceptance)", referenceBriefId: brief.wp },
      [
        {
          url: "https://estuary-kitting.fixture.example/about",
          title: "About — Estuary Kitting (Fixture)",
          text: [
            "Estuary Kitting (Fixture)",
            "FIXTURE TEST DATA — fictional business used for offline tests.",
            "Our fulfillment center runs kitting for variety packs and gift kits for consumer brands every week.",
            "Fulfillment center: 1250 Test Clement Ave, Alameda, CA 94501",
            "Main line: (510) 555-0170",
          ].join("\n"),
        },
        { url: U.tchoConnect, title: "Connect", text: (await observedPages()).byUrl.get(U.tchoConnect)!.text },
      ],
      NOW,
    );
    expect(res.status).toBe("succeeded");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    const estuary = v.results.find((r) => r.facility.name.startsWith("Estuary Kitting"))!;
    expect(estuary.reviewStatus).toBe("eligible");
    expect(["workflow_comparison", "company_peer"]).toContain(estuary.matchKind);
    expect(estuary.matchReason).toMatch(/kitting/);
    expect(v.results.some((r) => [fac.tcho, fac.connect].includes(r.facility.id) && r.reviewStatus !== "unsupported")).toBe(false);
    // The stored protein plant whose own page documents a kitting team is a workflow match too (also a positive).
    const harbor = v.results.find((r) => r.facility.id === fac.harbor)!;
    expect(harbor).toMatchObject({ reviewStatus: "eligible", matchKind: "workflow_comparison" });
    expect(harbor.sharedWorkflow).toBeTruthy();
    expect(expectCountsAgree(db, res.savedSearchId!)).toMatchObject({ eligible: 2, callable: 2, review: 0 });
    expectKindsAgree(db, res.savedSearchId!);
  });
});

/* ------------------------------------------------------------------ */
/* Row 4 · claims from an FAQ allergen line and a navigation menu      */
/* ------------------------------------------------------------------ */

describe("4 · the cracker brief states only affirmative site or company claims", () => {
  it("no seafood claim anywhere; snack menu links are weak and never stated as site facts", () => {
    const b = getBriefView(db, brief.marys)!;
    const snackCrit = getSavedSearchView(db, search.snack)!.criteria;
    expect(JSON.stringify(b.content)).not.toMatch(/seafood|shellfish/i);
    expect(snackCrit.productTerms).not.toContain("seafood");
    expect(snackCrit.derivedFrom.facts.join(" | ")).not.toMatch(/seafood|\(published, company-wide, (?:FAQ|Contact)\)/);
    const menu = rows<{ acceptance: string; acceptance_reason: string }>(db, `SELECT acceptance, acceptance_reason FROM evidence WHERE quote LIKE '- [Snack Generator]%'`);
    expect(menu.length).toBeGreaterThan(0);
    for (const m of menu) expect(m).toMatchObject({ acceptance: "weak", acceptance_reason: expect.stringMatching(/Menu link/) });
    expect(b.content.site.whatHappensHere?.text).not.toMatch(/snack/i);
    expect(b.content.worthDiscussing.tags.find((t) => t.value === "snacks")?.status ?? "hypothesis").toBe("hypothesis");
  });

  it("keeps the site-level cracker production evidence (positive control) and asks unresolved pack steps as questions", () => {
    const b = getBriefView(db, brief.marys)!;
    expect(b.content.site.whatHappensHere).toMatchObject({ text: "Production plant — crackers", status: "published" });
    const ids = b.content.site.whatHappensHere!.evidenceIds;
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(row(db, `SELECT acceptance FROM evidence WHERE id = ?`, id)).toEqual({ acceptance: "accepted" });
    for (const w of b.content.worthDiscussing.workSteps.filter((x) => x.status === "hypothesis")) expect(w.text).toMatch(/\?/);
    expectGrammaticalQuestions(b.content.worthDiscussing.openQuestions);
    expect(b.content.worthDiscussing.openQuestions).toContain("Is case packing done at this site — and if so, by hand or on a machine?");
    // A rule-level positive: an affirmative site excerpt is accepted.
    expect(
      judgeEvidence(
        { field: "product", value: "crackers", quote: "We bake crackers on two lines at this plant.", status: "published", provenance: "live", subjectType: "facility", sourceDomain: "crackers.example" },
        { ownDomains: ["crackers.example"] },
      ).acceptance,
    ).toBe("accepted");
  });
});

/* ------------------------------------------------------------------ */
/* Row 5 · addresses, roles, route types and dates                     */
/* ------------------------------------------------------------------ */

describe("5 · World Pantry and Firebrand: distinct addresses and roles, company routes, dated records", () => {
  it("the Newark ship point and the Union City returns address stay distinct; the opener asks who operates the site", () => {
    expect(row(db, `SELECT city, address_line, review_status FROM facilities WHERE id = ?`, fac.wpNewark)).toEqual({ city: "Newark", address_line: null, review_status: "needs_review" });
    expect(row(db, `SELECT city, address_line FROM facilities WHERE id = ?`, fac.wpUnionCity)).toEqual({ city: "Union City", address_line: "2917 Whipple Road" });
    expect(rows(db, `SELECT 1 FROM facility_links WHERE (facility_id = ? AND canonical_facility_id = ?) OR (facility_id = ? AND canonical_facility_id = ?)`, fac.wpNewark, fac.wpUnionCity, fac.wpUnionCity, fac.wpNewark)).toEqual([]);
    const b = getBriefView(db, brief.wp)!.content;
    expect(b.site.facilityId).toBe(fac.wpNewark);
    expect(b.talkTrack.siteVerified).toBe(false);
    expect(b.talkTrack.switchboardOpener).toMatch(/operate a site there/);
    expect(b.talkTrack.switchboardOpener).not.toMatch(/packag|packing/i);
    expect(b.talkTrack.question).toMatch(/operate/);
    expect(b.talkTrack.followUps.join(" ")).toMatch(/pack/); // the packing question waits until the site is known
    expect(b.nextStep).toMatch(/who operates the Newark/);
    // A valid company phone route stays callable and labeled (positive control).
    expect(b.whoKnowsTheWork.bestRoute).toMatchObject({ routeType: "corporate_office" });
    expect(b.whoKnowsTheWork.bestRoute?.summary).toMatch(/^Corporate office \(516\) 518-4781/);
    expect(routeViews(db, fac.wpNewark).find((r) => r.routeType === "corporate_office")).toMatchObject({ callable: true, basis: "published" });
  });

  it("the footer number is a callable company line, not a facility switchboard; 2022 equipment is historical", () => {
    const footer = routeViews(db, fac.firebrand).find((r) => r.label === "Company number (site footer)")!;
    expect(footer).toMatchObject({ routeType: "company_line", callable: true, basis: "published" });
    const r = row4(search.snack, fac.firebrand)!;
    expect(r).toMatchObject({ reviewStatus: "eligible", matchKind: "company_peer" });
    expect(r.bestRoute).toMatchObject({ routeType: "company_line", label: "Company line", phoneDisplay: "(510) 868-0142" });
    expect(r.matchReason).toMatch(/documented in 2022/);
    // Unknown page date said honestly; a retrieval date is never called the page's date.
    expect(r.nextAction).toMatch(/^Company line · Ask for the Alameda Point bakery, then the production or packing manager · page date unknown, retrieved Nov 18, 2026/);
    expect(JSON.stringify(getSavedSearchView(db, search.snack)!.results.filter((x) => x.facility.id === fac.firebrand))).not.toMatch(/Facility switchboard|published Nov 1[89], 2026/);
    const equipment = getFacilityDetail(db, fac.firebrand, NOW).evidence.find((e) => e.field === "work_step" && e.value === "flow wrapping")!;
    expect(equipment.scope).toBe("historical");
    expect(equipment.source?.publishedAt?.slice(0, 4)).toBe("2022");
    expect((equipment.retrievedAt ?? equipment.source?.retrievedAt ?? "").slice(0, 4)).toBe("2026");
  });

  it("every dated line in the three briefs says what kind of date it is and carries its year", () => {
    for (const b of [brief.marys, brief.wp, brief.ts]) expectDatedText(briefDatedTexts(getBriefView(db, b)!.content));
    // The unknown page date is said, never replaced by the retrieval date.
    expect(getBriefView(db, brief.wp)!.content.whoKnowsTheWork.bestRoute?.summary).toMatch(/page date unknown, retrieved Nov 18, 2026$/);
  });

  it("positive controls: numbers printed with this site's street address on the operator's own page stay site switchboards", () => {
    for (const [id, label] of [
      [fac.bayline, "Main office"],
      [fac.ashby, "Bakery office"],
      [fac.harbor, "Main line"],
    ] as const) {
      expect(routeViews(db, id).find((r) => r.label === label), label).toMatchObject({ routeType: "facility_switchboard", callable: true, basis: "published" });
    }
  });
});

/* ------------------------------------------------------------------ */
/* Row 6 · contacts and questions                                      */
/* ------------------------------------------------------------------ */

describe("6 · contacts and work-step questions", () => {
  it("never recommends a malformed name; role-only suggestions are labeled", () => {
    const named = rows<{ full_name: string; name_status: string }>(db, `SELECT full_name, name_status FROM contacts WHERE full_name IS NOT NULL`);
    for (const c of named) {
      if (/^(?:before|after|when|while|since|during|according)\b/i.test(c.full_name)) expect(c.name_status, c.full_name).not.toBe("ok");
    }
    expect(named.some((c) => c.full_name === "Madhu Bangalore")).toBe(true);
    for (const b of [brief.marys, brief.wp, brief.ts]) {
      const contacts = getBriefView(db, b)!.content.whoKnowsTheWork.contacts;
      for (const c of contacts) {
        expect(c.label).not.toMatch(/^(?:Before|After|When|Camp Hill)\b/);
        if (/role to ask for/.test(c.label)) expect(c.status).toBe("hypothesis");
      }
    }
    const roleOnly = rows<{ name_status: string; name_review_reason: string }>(db, `SELECT name_status, name_review_reason FROM contacts WHERE full_name IS NULL`);
    expect(roleOnly.length).toBeGreaterThan(0);
    for (const c of roleOnly) expect(c).toMatchObject({ name_status: "role_only", name_review_reason: expect.stringMatching(/^Role to ask for: .+ \(no name published\)$|^No name published$/) });
  });

  it("every brief and match-row question is a grammatical question about a work step or the site", () => {
    for (const b of [brief.marys, brief.wp, brief.ts]) expectGrammaticalQuestions(getBriefView(db, b)!.content.worthDiscussing.openQuestions);
    const openers = [search.snack, search.protein].flatMap((s) => getSavedSearchView(db, s)!.results.map((r) => r.openingQuestion).filter((q): q is string => !!q));
    expect(openers.length).toBeGreaterThan(3);
    expectGrammaticalQuestions(openers);
  });
});

/* ------------------------------------------------------------------ */
/* Counts and selection                                                */
/* ------------------------------------------------------------------ */

describe("counts agree on distinct canonical facilities, and add-to-campaign reports what it did", () => {
  it("snack, fulfillment and protein counts agree across every surface", () => {
    expect(expectCountsAgree(db, search.snack)).toEqual({ eligible: 4, callable: 4, review: 2, removed: 0 });
    expect(expectCountsAgree(db, search.fulfillment)).toEqual({ eligible: 0, callable: 0, review: 0, removed: 0 });
    expect(expectCountsAgree(db, search.protein)).toEqual({ eligible: 1, callable: 1, review: 1, removed: 0 });
    for (const s of [search.snack, search.protein]) expectKindsAgree(db, s);
    // The reference rows on Research read the same numbers from the brief.
    expect(getBriefView(db, brief.marys)!.derivedSearches).toEqual([expect.objectContaining({ id: search.snack, eligibleCount: 4, reviewCount: 2 })]);
  });

  it("selecting every eligible snack row adds them once; a second add reports them already present; held and linked rows are reported", () => {
    const cmp = createCampaign(db, { name: "Acceptance — snack selection" }, NOW);
    const eligible = groupResults(getSavedSearchView(db, search.snack)!.results).eligible.map((r) => r.facility.id);
    expect(eligible).toHaveLength(4);
    const first = addMembers(db, cmp.id, { facilityIds: eligible, fromSearchId: search.snack }, NOW);
    expect(first).toMatchObject({ added: 4, alreadyPresent: 0, held: [], mapped: [] });
    const second = addMembers(db, cmp.id, { facilityIds: eligible, fromSearchId: search.snack }, NOW);
    expect(second).toMatchObject({ added: 0, alreadyPresent: 4, held: [], mapped: [] });
    const extra = addMembers(db, cmp.id, { facilityIds: [fac.connect, fac.best30], fromSearchId: search.snack }, NOW);
    expect(extra).toMatchObject({ added: 0, alreadyPresent: 1, mapped: [{ fromFacilityId: fac.connect, toFacilityId: fac.tcho }] });
    expect(extra.held?.map((h) => h.facilityId)).toEqual([fac.best30]);
    expect(extra.campaign.memberCount).toBe(4);
    expect(extra.campaign.callableCount).toBe(4);
  });
});

/** Questions start with a question word, end with "?", and never use the broken templates the audit found. */
function expectGrammaticalQuestions(qs: string[]): void {
  for (const q of qs) {
    expect(q, q).toMatch(/\?$/);
    expect(q, q).toMatch(/^(?:Hi, |Is |Are |How |What |Who |Which |Does |Do |When |Where |Once |Can |Could |Would |Have )/);
    expect(q, q).not.toMatch(/^(?!(?:Is|Are|Does|Do|How|What|Who|Which) )[A-Z][\w -]* at this site\?$/); // "Bags at this site?"
    expect(q, q).not.toMatch(/\bIs [a-z ]*(?:packs|bags|cases|kits|cartons) done\b/); // "Is sealed retail packs done …"
    expect(q, q).not.toMatch(/seafood|shellfish|\bpails\b/i);
  }
}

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
