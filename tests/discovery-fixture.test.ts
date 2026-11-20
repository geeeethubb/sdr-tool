/**
 * First batch end to end in fixture mode (SEARCH_PROVIDER=fixture equivalents): real retrieval, extraction,
 * taxonomy and territory modules (R1) + the labeled fixture corpus. Asserts the corpus expectations for
 * discovery: matches, overlap (one facility, two reasons), outside / unverified / self-match / alias / brand-only
 * exclusions, retry without duplicates, and an explained zero-result search.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { FixtureFetcher, FixtureGeocoder, FixtureSearchProvider } from "@/lib/research/fixtureProvider";
import { FIXTURE_EXPECTATIONS, FIXTURE_LABEL, type DiscoverySlot } from "@/lib/research/fixtures/corpus";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import { executeCompanyResearch, getBriefView } from "@/lib/research/company";
import { executeDiscovery, getSavedSearchView, matchReasonsForFacility } from "@/lib/research/discovery";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import type { CompanyResearchInput, DiscoveryInput } from "@/lib/types";
import type { CompanyResearchResult, DiscoveryResult, ResearchContext } from "@/lib/research/context";
import type { SavedSearchView } from "@/lib/api-types";

const NOW = new Date("2026-11-18T18:00:00.000Z");

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

function fixtureCtx(runId: string, opts: { geocoder?: boolean } = {}): ResearchContext {
  return {
    runId,
    research: new SearchFetchResearch(new FixtureSearchProvider(), new FixtureFetcher(() => NOW), FIXTURE_LABEL),
    geocoder: opts.geocoder ? new FixtureGeocoder() : null,
    territory: DEFAULT_TERRITORY,
    now: NOW,
    log: () => {},
  };
}

interface BatchOutcome {
  company: Record<number, { runId: string; res: CompanyResearchResult }>;
  discovery: Record<number, { runId: string; res: DiscoveryResult; view: SavedSearchView }>;
}

async function runBatch(db: DB, opts: { geocoder?: boolean } = {}): Promise<BatchOutcome> {
  const out: BatchOutcome = { company: {}, discovery: {} };
  for (const def of FIRST_BATCH.filter((d) => d.kind === "company_research")) {
    const runId = createRun(db, { kind: "company_research", label: def.label, input: def.input });
    out.company[def.slot] = { runId, res: await executeCompanyResearch(db, def.input as CompanyResearchInput, fixtureCtx(runId, opts)) };
  }
  for (const def of FIRST_BATCH.filter((d) => d.kind === "discovery")) {
    const runId = createRun(db, { kind: "discovery", label: def.label, input: def.input });
    const input: DiscoveryInput = { ...(def.input as DiscoveryInput), referenceBriefId: out.company[def.dependsOnSlot!].res.briefId! };
    const res = await executeDiscovery(db, input, fixtureCtx(runId, opts));
    out.discovery[def.slot] = { runId, res, view: getSavedSearchView(db, res.savedSearchId!)! };
  }
  return out;
}

const names = (v: SavedSearchView) => v.results.map((r) => r.facility.name);
const has = (v: SavedSearchView, name: string) => names(v).some((n) => n.startsWith(name));

describe("first batch in fixture mode (fixture corpus only)", () => {
  let db: DB;
  let b: BatchOutcome;

  beforeAll(async () => {
    db = tmpDb();
    b = await runBatch(db);
  });

  it("company research succeeds nationwide and labels the sites outside the territory", () => {
    const expectCity: Record<number, string> = { 1: "Reno", 2: "Newark", 3: "Fairfield" };
    for (const slot of [1, 2, 3]) {
      const { res } = b.company[slot];
      expect(res.status, `slot ${slot}`).toBe("succeeded");
      expect(res.mode).toBe("fixture");
      expect(res.queries.length).toBeGreaterThanOrEqual(5);
      expect(res.queries.length).toBeLessThanOrEqual(8);
      expect(res.sufficientForDiscovery).toBe(true);
      // Read pages are recorded as "fetched" (a search hit that was read), README seed URLs as "seed".
      expect(res.sources.every((s) => ["result", "fetched", "seed", "saved"].includes(s.role))).toBe(true);
      expect(res.sources.some((s) => s.role === "fetched" && s.query)).toBe(true);
      expect(res.sources.some((s) => s.role === "seed")).toBe(true); // README seed URLs are recorded even when unreadable
      const brief = getBriefView(db, res.briefId!)!;
      expect(brief.provenance).toBe("fixture");
      expect(brief.status).toBe("ready");
      expect(brief.city).toBe(expectCity[slot]);
      expect(brief.territoryStatus).toBe("outside");
      expect(brief.content.site.territoryLabel).toMatch(/^Outside East Bay waterfront \(.+\) — named lookup$/);
      expect(res.statusReason).toContain(`Selected by batch lead: ${expectCity[slot]}`);
    }
    const marys = getBriefView(db, b.company[1].res.briefId!)!;
    expect(marys.content.site.address).toBe("9480 N Virginia St., Reno, NV 89506");
    expect(marys.content.companies.parent.name).toBe("Dare Foods");
    expect(marys.content.whoKnowsTheWork.bestRoute?.summary).toBe("Direct business line (289) 925-8633 · Dan Robinson · fixture · dated Aug 7, 2025");
    expect(marys.content.whoKnowsTheWork.emailFallback).toBe("drobinson@darefoods.com");
    const wp = getBriefView(db, b.company[2].res.briefId!)!;
    expect(wp.content.site.facilityType).toBe("unconfirmed");
    expect(wp.content.whoKnowsTheWork.bestRoute?.summary).toMatch(/^Corporate office \(516\) 518-4781/);
    // Network-wide kitting is never "confirmed at Newark".
    expect(wp.content.worthDiscussing.tags.find((t) => t.value === "kitting")?.status).toBe("hypothesis");
    const ts = getBriefView(db, b.company[3].res.briefId!)!;
    expect(ts.content.site.address).toBe("2475 Courage Drive, Fairfield, CA 94533");
    expect(ts.content.companies.operator.name).toBe("Courage Production");
    // Toll-free main number without a site label: a company line (U1 §2.6).
    expect(ts.content.whoKnowsTheWork.bestRoute?.summary).toMatch(/^Company line \(800\) 400-6454/);
  });

  it("each discovery uses its own brief's operating evidence in its criteria and queries", () => {
    const expectTerm: Record<number, RegExp> = { 4: /cracker/, 5: /kitting/, 6: /deli meat|sausage/ };
    for (const slot of [4, 5, 6] as const) {
      const { res, view } = b.discovery[slot];
      const brief = b.company[slot - 3].res.briefId;
      expect(res.status, `slot ${slot}`).toBe("succeeded");
      expect(res.mode).toBe("fixture");
      expect(res.criteria?.derivedFrom.briefId).toBe(brief);
      expect(res.criteria?.derivedFrom.facts.length).toBeGreaterThan(0);
      expect(res.queries.length).toBeGreaterThan(0);
      expect(res.queries.length).toBeLessThanOrEqual(10);
      expect(res.queries.every((q) => /, CA$|Alameda Point|Jack London|West Berkeley/.test(q))).toBe(true);
      expect(res.queries.some((q) => expectTerm[slot].test(q)), `slot ${slot}: ${res.queries.join(" ; ")}`).toBe(true);
      expect(view.referenceBriefId).toBe(brief);
      expect(view.queryText).toContain(" · from brief: ");
      expect(view.provenance).toBe("fixture");
      expect(view.isDemo).toBe(true);
      expect(view.territory?.id).toBe(DEFAULT_TERRITORY.id);
      expect(view.searchedSummary).toMatch(/^Searched \d+ web quer/);
      expect(res.sources.some((s) => s.role === "fetched")).toBe(true);
    }
  });

  it("matches and exclusions follow the fixture corpus expectations", () => {
    for (const e of FIXTURE_EXPECTATIONS) {
      for (const slot of e.mustMatch) expect(has(b.discovery[slot].view, e.name), `${e.key} must match slot ${slot}`).toBe(true);
      for (const slot of e.mustNotMatch as DiscoverySlot[]) expect(has(b.discovery[slot].view, e.name), `${e.key} must not match slot ${slot}`).toBe(false);
    }
    // Explicitly: outside (Inland), city-only HQ (Lakeshore), self-match (Mary's distributor), alias (WP Logistics), brand-only (Eastshore).
    const all = [4, 5, 6].flatMap((s) => names(b.discovery[s].view)).join(" | ");
    for (const n of ["Inland Crackers", "Lakeshore", "East Bay distributor", "Mary's Gone Crackers sales", "WP Logistics", "Eastshore Granola", "Westside Kombucha"]) {
      expect(all).not.toContain(n);
    }
    expect(b.discovery[4].view.searchedSummary).toMatch(/outside the territory/);
    expect(b.discovery[4].view.searchedSummary).toMatch(/self-match/);
    expect(b.discovery[5].view.searchedSummary).toMatch(/self-match/);
    expect(b.discovery[5].view.searchedSummary).toMatch(/brand page/);
    // A brand page without a site address never becomes a facility.
    expect(db.prepare(`SELECT 1 FROM facilities WHERE name LIKE '%Eastshore%'`).get()).toBeUndefined();
    expect(db.prepare(`SELECT 1 FROM facilities WHERE name LIKE '%Lakeshore%'`).get()).toBeUndefined();
    expect(db.prepare(`SELECT 1 FROM facilities WHERE name LIKE '%Inland%'`).get()).toBeUndefined();
  });

  it("results carry a sourced reason, the shared workflow, unconfirmed work and a contact route", () => {
    const bay = b.discovery[4].view.results.find((r) => r.facility.name.startsWith("Bayline"))!;
    expect(bay.matchKind).toBe("company_peer");
    expect(bay.sharedWorkflow).toBe("Bagged dry product into shipping cases");
    expect(bay.matchReason).toContain("bayline-snack-works.fixture.example, dated Sep 15, 2026");
    expect(bay.matchReason).toContain("Like Mary's Gone Crackers (Reno cracker plant)");
    expect(bay.facility.territoryStatus).toBe("inside");
    expect(bay.facility.provenance).toBe("fixture");
    expect(bay.facility.isDemo).toBe(true);
    // The row prints the best phone in bold; the next action under it does not repeat the number.
    expect(bay.facility.bestPhone?.display).toBe("(510) 555-0101");
    expect(bay.nextAction).toBe("Site switchboard · Ask for the plant manager · fixture · dated Sep 15, 2026");
    // The stored next action is the routing instruction with the kind of date (callprep.nextActionLine); the number is
    // shown beside it from the structured route, never inside the text.
    expect(db.prepare(`SELECT next_action FROM search_results WHERE id = ?`).get(bay.id)).toEqual({
      next_action: "Site switchboard · Ask for the plant manager · fixture · dated Sep 15, 2026",
    });
    expect(bay.evidence.some((e) => e.field === "address")).toBe(true);
    expect(bay.evidence.some((e) => e.field === "product" || e.field === "work_step")).toBe(true);
    expect(bay.unconfirmed.every((u) => u.endsWith("?"))).toBe(true);
    // Call sheet: address and what happens there, each with its exact quote and the fixture source (test data).
    expect(bay.addressClaim?.text).toBe("1200 Embarcadero Fixture Way, Oakland, CA 94607");
    expect(bay.addressClaim?.quote).toContain("1200 Embarcadero Fixture Way");
    expect(bay.addressClaim?.source).toMatchObject({ url: "https://bayline-snack-works.fixture.example/about", provenance: "fixture", provider: "fixture" });
    expect(bay.whatHappens?.source?.url).toBe("https://bayline-snack-works.fixture.example/about");
    expect(bay.whatHappens?.quote).toBeTruthy();
    expect(bay.askFor).toBe("Plant manager");
    // One question per site (questions.chooseQuestion, B4): about a confirmed step, naming the site's first confirmed
    // product (pretzels here), the same in every search, Calls and the facility page.
    expect(bay.openingQuestion).toBe("Once the pretzels are packed, how do they get into shipping cases?");

    const estuary = b.discovery[5].view.results.find((r) => r.facility.name.startsWith("Estuary Kitting"))!;
    expect(estuary.sharedWorkflow).toBe("Recurring variety-pack assembly");
    expect(estuary.unconfirmed).toContain("Manual kitting?");
    expect(estuary.nextAction).toMatch(/ · Ask for the fulfillment manager( · |$)/);
    // World Pantry's kitting is stated network-wide: the reason must not say it runs at the Newark site.
    expect(estuary.matchReason).toContain("Like World Pantry, it runs");
    expect(estuary.matchReason).not.toMatch(/Newark/);
  });

  it("one facility matching two briefs keeps one record and two separate reasons", () => {
    const wpView = getSavedSearchView(db, b.discovery[5].view.id)!;
    const tsView = getSavedSearchView(db, b.discovery[6].view.id)!;
    const wp = wpView.results.find((r) => r.facility.name.startsWith("Harbor Provisions"))!;
    const ts = tsView.results.find((r) => r.facility.name.startsWith("Harbor Provisions"))!;
    expect(wp.facility.id).toBe(ts.facility.id);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM facilities WHERE name LIKE 'Harbor Provisions%'`).get() as { n: number }).n).toBe(1);
    expect(wp.matchReason).not.toBe(ts.matchReason);
    expect(wp.matchKind).toBe("workflow_comparison");
    expect(wp.sharedWorkflow).toBe("Recurring variety-pack assembly");
    expect(ts.matchKind).toBe("company_peer");
    expect(ts.sharedWorkflow).toBe("Sealed deli packs into cases");
    expect(wp.alsoIn.map((a) => a.searchId)).toContain(b.discovery[6].view.id);
    expect(ts.alsoIn.map((a) => a.searchId)).toContain(b.discovery[5].view.id);
    const reasons = matchReasonsForFacility(db, wp.facility.id);
    expect(reasons.map((r) => r.searchId).sort()).toEqual([b.discovery[5].view.id, b.discovery[6].view.id].sort());
    expect(reasons.find((r) => r.searchId === b.discovery[6].view.id)?.referenceBriefId).toBe(b.company[3].res.briefId);
  });

  it("retrying a discovery replaces its results in the same saved search without duplicates", async () => {
    const def = FIRST_BATCH.find((d) => d.slot === 5)!;
    const before = b.discovery[5];
    const counts = () => ({
      facilities: (db.prepare(`SELECT COUNT(*) AS n FROM facilities`).get() as { n: number }).n,
      searches: (db.prepare(`SELECT COUNT(*) AS n FROM saved_searches`).get() as { n: number }).n,
      results: (db.prepare(`SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`).get(before.view.id) as { n: number }).n,
      sources: (db.prepare(`SELECT COUNT(*) AS n FROM sources`).get() as { n: number }).n,
      evidence: (db.prepare(`SELECT COUNT(*) AS n FROM evidence`).get() as { n: number }).n,
      routes: (db.prepare(`SELECT COUNT(*) AS n FROM contact_routes`).get() as { n: number }).n,
    });
    const c0 = counts();
    const res = await executeDiscovery(
      db,
      { ...(def.input as DiscoveryInput), referenceBriefId: b.company[2].res.briefId! },
      fixtureCtx(before.runId),
    );
    expect(res.savedSearchId).toBe(before.view.id);
    expect(res.resultCount).toBe(before.res.resultCount);
    expect(counts()).toEqual(c0);
    const after = getSavedSearchView(db, res.savedSearchId!)!;
    expect(after.results.map((r) => r.facility.id).sort()).toEqual(before.view.results.map((r) => r.facility.id).sort());
  });

  it("retrying company research updates the same brief", async () => {
    const def = FIRST_BATCH.find((d) => d.slot === 1)!;
    const { runId, res } = b.company[1];
    const again = await executeCompanyResearch(db, def.input as CompanyResearchInput, fixtureCtx(runId));
    expect(again.briefId).toBe(res.briefId);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM briefs WHERE run_id = ?`).get(runId) as { n: number }).n).toBe(1);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM facilities WHERE city = 'Reno'`).get() as { n: number }).n).toBe(1);
  });

  it("a search with no comparable facility returns zero and says what was searched", async () => {
    const input: DiscoveryInput = { query: "East Bay detergent plants filling jugs for palletizing", kind: "plain" };
    const runId = createRun(db, { kind: "discovery", label: "Discover: detergent", input });
    const res = await executeDiscovery(db, input, fixtureCtx(runId));
    expect(res.status).toBe("succeeded");
    expect(res.resultCount).toBe(0);
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results).toEqual([]);
    expect(v.territoryName).toBe("East Bay waterfront");
    expect(v.searchedSummary).toMatch(/^Searched \d+ web quer/);
    expect(v.searchedSummary).toContain("No facility inside East Bay waterfront showed comparable site evidence — 0 matches.");
    expect(res.statusReason).toBe("0 matches in East Bay waterfront.");
  });
});

describe("fixture batch with the saved corpus loaded (geocoded territory)", () => {
  it("saved records and fixture finds share one list, each labeled with its provenance", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const b = await runBatch(db, { geocoder: true });
    const marys = b.discovery[4].view;
    expect(has(marys, "Bayline Snack Works")).toBe(true);
    expect(has(marys, "Firebrand Artisan Breads")).toBe(true);
    expect(has(marys, "TCHO Chocolate")).toBe(true);
    expect(has(marys, "Peerless")).toBe(false);
    const prov = Object.fromEntries(marys.results.map((r) => [r.facility.name.split(" — ")[0], r.provenance]));
    expect(prov["Bayline Snack Works (Fixture)"]).toBe("fixture");
    expect(prov["Firebrand Artisan Breads"]).toBe("saved");
    const bay = marys.results.find((r) => r.facility.name.startsWith("Bayline"))!;
    const row = db.prepare(`SELECT territory_method, lat FROM facilities WHERE id = ?`).get(bay.facility.id) as { territory_method: string; lat: number };
    expect(row.territory_method).toBe("geocode");
    expect(row.lat).toBeCloseTo(37.7935, 3);
    // The live/fixture brief keeps the saved evidence, labeled with its original date.
    const brief = getBriefView(db, b.company[1].res.briefId!)!;
    expect(brief.provenance).toBe("fixture");
    expect(brief.evidence.some((e) => e.provenance === "saved")).toBe(true);
    expect(brief.evidence.some((e) => e.provenance === "fixture")).toBe(true);
    expect(brief.content.companies.operator.name).toBe("Rosseau Inc.");
    // World Pantry: the saved Newark lead site is selected; True Story: the saved Courage plant.
    expect(getBriefView(db, b.company[2].res.briefId!)!.city).toBe("Newark");
    const ts = getBriefView(db, b.company[3].res.briefId!)!;
    expect(ts.content.site.facilityType).toBe("production_plant");
    expect(ts.content.formic.publicDeployments.length).toBeGreaterThan(0);
    for (const e of FIXTURE_EXPECTATIONS) {
      for (const slot of e.mustMatch) expect(has(b.discovery[slot].view, e.name), `${e.key} must match slot ${slot}`).toBe(true);
      for (const slot of e.mustNotMatch as DiscoverySlot[]) expect(has(b.discovery[slot].view, e.name), `${e.key} must not match ${slot}`).toBe(false);
    }
    // Saved records never match the World Pantry / True Story searches.
    for (const slot of [5, 6]) {
      expect(b.discovery[slot].view.results.every((r) => r.provenance === "fixture")).toBe(true);
    }
  });
});
