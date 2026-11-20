/**
 * Pilot pass BP1/BP3/BP8/BP11/BP12 (docs/pilot/IMPLEMENTATION_PLAN.md decision 6): ONE call prep, the same strings on
 * every path — the saved-search row, the facility record, the call queue and the brief. A bakery like the pilot's
 * reference case (invented names) has a stored research question that presupposes bagging and only hypothesis tags
 * for bagging and case packing: no path may ask it, and every path asks the same question.
 * TEST DATA ONLY: temp databases, invented businesses; never ./data.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { buildCallPrep } from "@/lib/calls/prep";
import { computeQueue } from "@/lib/calls/queue";
import { getFacilityDetail } from "@/lib/calls/facility";
import { getSavedSearchView, nextActionFor } from "@/lib/research/discovery";
import { getBriefView } from "@/lib/research/briefStore";
import { acceptedFacilityTags, nextActionText, rebuildBriefs } from "@/lib/review/content";
import { getFacilityRow } from "@/lib/read";
import { nextActionLine, routingInstruction } from "@/lib/callprep";
import { unsupportedPresuppositions } from "@/lib/questions";
import { addEvidence, setFacilityTag, upsertFacility, upsertOrganization, upsertSource } from "@/lib/repo";
import { NOW, addMember, seedBakeryMatch, seedCampaign, tmpDb } from "./calls-fixtures";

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

const confirmedOf = (facilityId: string) => acceptedFacilityTags(db, facilityId).map((t) => t.value);
/** "Company line · Ask for the …" — the routing words, never a phone number. */
const NO_PHONE = /\(\d{3}\)|\d{3}-\d{4}/;

describe("buildCallPrep (BP1)", () => {
  it("bakery-like site: supported fit with its document year, caveat, routing line and an opener from the configured rep", () => {
    const s = seedBakeryMatch(db);
    const prep = buildCallPrep(db, s.facilityId, { now: NOW })!;
    expect(prep.siteVerified).toBe(true);
    expect(prep.whyThisSite?.text).toBe("Baking and mixing documented here in 2022.");
    expect(prep.whyThisSite?.year).toBe(2022);
    expect(prep.whyThisSite?.caveat).toBe("Packing method unconfirmed");
    expect(prep.questionCaveat).toBe("Packing method unconfirmed");
    expect(prep.question).toBeTruthy();
    expect(unsupportedPresuppositions(prep.question!, confirmedOf(s.facilityId))).toEqual([]);
    expect(prep.question).not.toMatch(/bagged/i);
    expect(prep.askFor).toEqual({ text: "the production or packing manager", kind: "role" });
    expect(prep.routeLine).toBe("Company line · Ask for the production or packing manager");
    expect(prep.routingInstruction).toBe("Company line · Ask for the Alameda Point bakery, then the production or packing manager");
    expect(prep.opener).toBe("Hi, this is Avery Test with Formic. I'm trying to reach whoever oversees packing at the Alameda Point bakery. Are you the right person?");
    expect(prep.route).toMatchObject({ routeId: s.routeId, routeType: "company_line", datedAt: null, timeZone: "America/Los_Angeles", timeScope: "site" });
    expect(prep.route?.phoneDisplay).toMatch(/^\(510\) 555-07\d\d$/);
    expect(prep.caveats).toEqual(expect.arrayContaining(["Company line", "Historical evidence (2022)"]));
    expect(prep.restriction).toBeNull();
    expect(prep.verifyQuestion).toBeNull();
  });

  it("a confirmed packing step does not hide an unconfirmed one: the question keeps its packing caveat", () => {
    const s = seedBakeryMatch(db);
    // 2022 equipment documents flow wrapping at the site; bagging and case packing are still hypotheses.
    setFacilityTag(db, s.facilityId, "work_step", "flow wrapping", "published", s.evidence.baking);
    const prep = buildCallPrep(db, s.facilityId, { now: NOW })!;
    expect(prep.questionCaveat).toBe("Packing method unconfirmed");
    // Once every packing step on record is confirmed, the caveat goes away.
    setFacilityTag(db, s.facilityId, "work_step", "bagging", "call_confirmed");
    setFacilityTag(db, s.facilityId, "work_step", "case packing", "call_confirmed");
    db.prepare(`UPDATE search_results SET unconfirmed_json = '[]' WHERE id = ?`).run(s.resultId);
    expect(buildCallPrep(db, s.facilityId, { now: NOW })!.questionCaveat).toBeNull();
  });

  it("do not contact → no opener, no question, a dnc restriction", () => {
    const s = seedBakeryMatch(db);
    db.prepare(`UPDATE organizations SET dnc = 1 WHERE id = ?`).run(s.orgId);
    const prep = buildCallPrep(db, s.facilityId, { now: NOW })!;
    expect(prep.opener).toBeNull();
    expect(prep.question).toBeNull();
    expect(prep.restriction?.kind).toBe("dnc");
  });

  it("Formic customer → routed through the account owner", () => {
    const s = seedBakeryMatch(db);
    db.prepare(`UPDATE organizations SET crm_status = 'customer', account_owner = 'Jordan Owner' WHERE id = ?`).run(s.orgId);
    const prep = buildCallPrep(db, s.facilityId, { now: NOW })!;
    expect(prep.restriction).toEqual({ kind: "customer", text: expect.stringContaining("Jordan Owner") });
  });

  it("identity hold → verify first: the identity question in the opener, no packing question", () => {
    const s = seedBakeryMatch(db);
    db.prepare(`UPDATE facilities SET review_status = 'needs_review', identity_basis = 'unresolved', suggested_name = 'Crumb Test Co', review_reasons_json = ? WHERE id = ?`).run(
      JSON.stringify([{ code: "directory_or_map_page", text: "Identity unresolved: a directory page." }]),
      s.facilityId,
    );
    const prep = buildCallPrep(db, s.facilityId, { now: NOW })!;
    expect(prep.siteVerified).toBe(false);
    expect(prep.question).toBeNull();
    expect(prep.verifyQuestion).toMatch(/^Is this Crumb Test Co at .+ in Alameda\?$/);
    expect(prep.opener).toBe(`Hi, this is Avery Test with Formic. ${prep.verifyQuestion}`);
    expect(prep.caveats).toContain("Identity unresolved");
  });

  it("a route whose page is dated more than a year ago carries the route-age caveat; a facility that does not exist → null", () => {
    const s = seedBakeryMatch(db);
    db.prepare(`UPDATE sources SET published_at = '2021-09-30' WHERE id = (SELECT e.source_id FROM contact_routes r JOIN evidence e ON e.id = r.evidence_id WHERE r.id = ?)`).run(s.routeId);
    const prep = buildCallPrep(db, s.facilityId, { now: NOW })!;
    expect(prep.route?.datedAt).toBe("2021-09-30");
    expect(prep.caveats).toContain("Number dated 2021");
    expect(buildCallPrep(db, "fac_missing", { now: NOW })).toBeNull();
  });

  it("route dates name where the number came from, in the Calls dial block's words", () => {
    const s = seedBakeryMatch(db);
    expect(buildCallPrep(db, s.facilityId, { now: NOW })!.route?.dates).toMatch(/^Published · (Fixture · )?Page date unknown · Retrieved Nov 18, 2026$/i);
    // A rep-entered number reads as the rep's confirmation.
    db.prepare(`UPDATE contact_routes SET provenance = 'manual', source_date = '2026-11-11' WHERE id = ?`).run(s.routeId);
    expect(buildCallPrep(db, s.facilityId, { now: NOW })!.route?.dates).toBe("Rep-confirmed · Confirmed by rep Nov 11, 2026");
    // An imported number has no source page: its stored date is a source date, never a page date.
    db.prepare(`UPDATE contact_routes SET provenance = 'import' WHERE id = ?`).run(s.routeId);
    expect(buildCallPrep(db, s.facilityId, { now: NOW })!.route?.dates).toBe("From CRM import · Source date Nov 11, 2026");
  });
});

describe("one question everywhere (BP12)", () => {
  it("search row, facility record, call queue and brief ask the same supported question with the same opener and fit", () => {
    const s = seedBakeryMatch(db);
    const confirmed = confirmedOf(s.facilityId);
    const camp = seedCampaign(db, "Test bakeries", []);
    db.prepare(
      `INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_from_search_id, added_at) VALUES ('cm_p1', ?, ?, 1, 'active', ?, ?)`,
    ).run(camp, s.facilityId, s.searchId, NOW.toISOString());

    const row = getSavedSearchView(db, s.searchId)!.results.find((r) => r.facility.id === s.facilityId)!;
    const facility = getFacilityDetail(db, s.facilityId, NOW, { searchId: s.searchId });
    const plain = getFacilityDetail(db, s.facilityId, NOW);
    const item = computeQueue(db, { campaignId: camp, now: NOW }).items.find((i) => i.facilityId === s.facilityId)!;
    const prep = facility.callPrep!;

    // No path presupposes the unconfirmed bagging step.
    for (const q of [row.openingQuestion, item.opener, ...item.followUpQuestions, prep.opener, prep.question]) {
      expect(unsupportedPresuppositions(q ?? "", confirmed), q ?? "").toEqual([]);
      expect(q ?? "").not.toMatch(/bagged/i);
    }
    // Facility = Calls.
    expect(item.opener).toBe(prep.opener);
    expect(item.followUpQuestions[0]).toBe(prep.question);
    expect(item.callPrep).toEqual(prep);
    // Facility = search row.
    expect(row.openingQuestion).toBe(prep.question);
    expect(row.routeLine).toBe(prep.routeLine);
    expect(row.fit?.text).toBe(prep.whyThisSite?.text);
    expect(row.fit?.caveat).toBe("Packing method unconfirmed");
    expect(row.askForKind).toBe("role");
    expect(row.campaigns).toEqual([{ id: camp, name: "Test bakeries" }]);
    // The facility page without ?from takes the first eligible match: the same fit.
    expect(plain.callPrep?.whyThisSite?.text).toBe(prep.whyThisSite?.text);
    // MatchReasonView carries the same fit; the stored question is a research note, not a claim.
    expect(facility.matchReasons[0].fit?.text).toBe(prep.whyThisSite?.text);
    expect(facility.evidence.find((e) => e.id === s.questionEvidenceId)?.kind).toBe("research_note");
    expect(facility.evidence.find((e) => e.id === s.evidence.baking)?.kind).toBeUndefined();
  });

  it("one facility in two searches: the queue item takes the fit of the search its member was added from", () => {
    const a = seedBakeryMatch(db, { searchName: "Search A", createdAt: "2026-11-17T18:00:00.000Z" });
    // The same facility as a product-only match in a second search.
    db.prepare(`INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, created_at, updated_at)
      VALUES ('ss_b', 'Search B', 'bread', 'plain', '{}', 'succeeded', 'fixture', 1, ?, ?)`).run("2026-11-18T18:00:00.000Z", "2026-11-18T18:00:00.000Z");
    db.prepare(`INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, evidence_ids_json, unconfirmed_json, review_status, review_reasons_json, provenance, created_at)
      VALUES ('sr_b', 'ss_b', ?, 1, 'product_comparison', 'Makes bread.', ?, '[]', 'eligible', '[]', 'fixture', ?)`).run(a.facilityId, JSON.stringify([a.evidence.bread]), NOW.toISOString());

    const fromB = getFacilityDetail(db, a.facilityId, NOW, { searchId: "ss_b" }).callPrep!;
    expect(fromB.whyThisSite?.text).toBe("Bread documented here in 2022; no shared work step documented.");

    const campB = seedCampaign(db, "From B", []);
    db.prepare(`INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_from_search_id, added_at) VALUES ('cm_b', ?, ?, 1, 'active', 'ss_b', ?)`).run(
      campB,
      a.facilityId,
      NOW.toISOString(),
    );
    const itemB = computeQueue(db, { campaignId: campB, now: NOW }).items[0];
    expect(itemB.callPrep?.whyThisSite).toEqual(fromB.whyThisSite);

    // A member added without a search reads like the facility page opened with no `from` (the first eligible match).
    const campNone = seedCampaign(db, "No search", []);
    addMember(db, campNone, a.facilityId, 1);
    const itemNone = computeQueue(db, { campaignId: campNone, now: NOW }).items[0];
    expect(itemNone.callPrep?.whyThisSite).toEqual(getFacilityDetail(db, a.facilityId, NOW).callPrep?.whyThisSite);
    expect(itemNone.callPrep?.whyThisSite?.text).toBe("Baking and mixing documented here in 2022.");
  });

  it("every stored and row next action is the one routing format, with no phone number", () => {
    const s = seedBakeryMatch(db);
    const f = getFacilityRow(db, s.facilityId)!;
    const prep = buildCallPrep(db, s.facilityId, { now: NOW })!;
    const FORMAT = /^Company line · Ask for the Alameda Point bakery, then the production or packing manager · (fixture · )?page date unknown, retrieved Nov 18, 2026$/;
    // discovery.nextActionFor (what a run stores) and content.nextActionText (what the review pass stores) agree.
    const written = nextActionFor(db, f);
    expect(written).toBe(nextActionText(db, f, false));
    expect(written).toMatch(FORMAT);
    expect(written).not.toMatch(NO_PHONE);
    // The routing words are the call prep's call form, with the same ask-for.
    expect(written.startsWith(routingInstruction({ routeType: "company_line", askFor: prep.askFor, site: "Alameda Point bakery" }, "call"))).toBe(true);
    expect(written.startsWith(prep.routingInstruction!)).toBe(true);
    db.prepare(`UPDATE search_results SET next_action = ? WHERE id = ?`).run(written, s.resultId);
    const row = getSavedSearchView(db, s.searchId)!.results[0];
    expect(row.nextAction).toBe(written);
    expect(nextActionLine({ routeType: "company_line", askFor: prep.askFor, site: "Alameda Point bakery", dateClause: null })).toBe(prep.routingInstruction);
  });
});

describe("brief read model (BP8, BP11)", () => {
  function referenceBrief(): { briefId: string; facilityId: string; searchId: string } {
    const orgId = upsertOrganization(db, { name: "Granite Test Crackers", provenance: "fixture" });
    const facilityId = upsertFacility(db, {
      name: "Granite Test Crackers — Reno plant",
      operatorOrgId: orgId,
      addressLine: "1 Test Industrial Way",
      city: "Reno",
      state: "NV",
      zip: "89506",
      facilityType: "production_plant",
      facilityTypeStatus: "published",
      provenance: "fixture",
    });
    db.prepare(`UPDATE facilities SET territory_status = 'outside' WHERE id = ?`).run(facilityId);
    const packet = upsertSource(db, {
      url: "https://goed.test.gov/packet.pdf",
      title: "Test State board packet — Granite Test Crackers, Inc.",
      provider: "fixture",
      provenance: "fixture",
      retrievedAt: "2026-11-18T16:00:00.000Z",
      publishedAt: "2025-08-01",
    });
    addEvidence(db, {
      subjectType: "facility",
      subjectId: facilityId,
      field: "product",
      claim: "Makes crackers in Reno",
      value: "crackers",
      status: "published",
      quote: "Granite Test Crackers bakes crackers at its Reno plant.",
      sourceId: packet,
      observedAt: "2025-08-01",
      provenance: "fixture",
    });
    db.prepare(
      `INSERT INTO briefs (id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_ref', ?, ?, 'Granite Test Crackers', 'ready', 'fixture', '2026-11-18', ?, ?, ?)`,
    ).run(orgId, facilityId, JSON.stringify({ headline: "Reno cracker plant" }), NOW.toISOString(), NOW.toISOString());
    const snapshot = { id: "test-territory", name: "Test Harbor waterfront", state: "CA", zones: [], searchPlaces: [] };
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, reference_brief_id, reference_org_id, criteria_json, territory_snapshot_json, status, provenance, result_count, created_at, updated_at)
       VALUES ('ss_ref', 'Test Harbor snack plants', 'snack plants · from brief: Produces crackers', 'reference_brief', 'brief_ref', ?, ?, ?, 'succeeded', 'fixture', 0, ?, ?)`,
    ).run(
      orgId,
      JSON.stringify({ productTerms: ["crackers"], workSteps: ["baking"], facilityTypes: [], description: "", excludeOrgIds: [], excludeNames: [], excludeDomains: [], derivedFrom: { briefId: "brief_ref", facts: ["Produces crackers (published, Test State board packet)", "Process: baking (published, Test State board packet)"] } }),
      JSON.stringify(snapshot),
      NOW.toISOString(),
      NOW.toISOString(),
    );
    return { briefId: "brief_ref", facilityId, searchId: "ss_ref" };
  }

  it("an out-of-territory brief that seeds a search is a reference: snapshot territory, connection, call prep from the configured rep, publisher", () => {
    const r = referenceBrief();
    const v = getBriefView(db, r.briefId, NOW)!;
    expect(v.role).toBe("reference");
    expect(v.derivedSearches[0]).toMatchObject({ id: r.searchId, territoryName: "Test Harbor waterfront", editable: false, removedCount: 0, callableCount: 0 });
    expect(v.derivedSearches[0].connects).toMatch(/^snacks & bakery/);
    expect(v.callPrep?.opener).toBe("Hi, this is Avery Test with Formic. I'm trying to reach whoever oversees packing at the Reno plant. Are you the right person?");
    const ev = v.evidence.find((e) => e.source?.url === "https://goed.test.gov/packet.pdf")!;
    expect(ev.source?.publisher).toBe("Test State board packet");
  });

  it("an out-of-territory brief that seeds no search is not a reference; an in-territory one is a local target", () => {
    const r = referenceBrief();
    db.prepare(`DELETE FROM saved_searches WHERE id = ?`).run(r.searchId);
    expect(getBriefView(db, r.briefId, NOW)!.role).not.toBe("reference");
    db.prepare(`UPDATE facilities SET territory_status = 'inside' WHERE id = ?`).run(r.facilityId);
    expect(getBriefView(db, r.briefId, NOW)!.role).toBe("local_target");
  });

  it("the brief's call prep equals the facility's; its rebuilt stored question is the call-prep question", () => {
    const s = seedBakeryMatch(db);
    db.prepare(
      `INSERT INTO briefs (id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_bake', ?, ?, 'Hearthstone', 'ready', 'fixture', '2026-11-18', ?, ?, ?)`,
    ).run(
      s.orgId,
      s.facilityId,
      JSON.stringify({ talkTrack: { switchboardOpener: "Hi, this is Robin with Formic.", operatorOpener: "", followUps: [], voicemail: "", question: "How are bagged loaves grouped into wholesale orders?" } }),
      NOW.toISOString(),
      NOW.toISOString(),
    );
    const brief = getBriefView(db, "brief_bake", NOW)!;
    const facility = getFacilityDetail(db, s.facilityId, NOW).callPrep!;
    expect(brief.callPrep?.opener).toBe(facility.opener);
    expect(brief.callPrep?.question).toBe(facility.question);
    rebuildBriefs(db, { briefIds: ["brief_bake"], now: NOW });
    const rebuilt = getBriefView(db, "brief_bake", NOW)!;
    expect(rebuilt.content.talkTrack.question).toBe(facility.question);
  });

  it("call prep is set whenever the brief has a site: the content's site record counts when the row names none", () => {
    const s = seedBakeryMatch(db);
    db.prepare(
      `INSERT INTO briefs (id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_site', ?, NULL, 'Hearthstone', 'ready', 'fixture', '2026-11-18', ?, ?, ?)`,
    ).run(s.orgId, JSON.stringify({ headline: "Bakery", site: { facilityId: s.facilityId } }), NOW.toISOString(), NOW.toISOString());
    expect(getBriefView(db, "brief_site", NOW)!.callPrep).toEqual(buildCallPrep(db, s.facilityId, { now: NOW }));
    // No site at all → no call prep.
    db.prepare(`UPDATE briefs SET content_json = ? WHERE id = 'brief_site'`).run(JSON.stringify({ headline: "Bakery" }));
    expect(getBriefView(db, "brief_site", NOW)!.callPrep).toBeNull();
  });
});
