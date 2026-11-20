/**
 * Discovery matcher (R2b): same rules for page candidates and stored facilities.
 * Pure functions + the real taxonomy (R1).
 */
import { describe, expect, it } from "vitest";
import type { DiscoveryCriteria, EvidenceStatus, FacilityType, TagKind } from "@/lib/types";
import {
  evaluateProfile,
  matchKindFor,
  matchReasonFor,
  prepareCriteria,
  sharedWorkflowFor,
  unconfirmedFor,
  type ProfileTag,
  type SiteProfile,
} from "@/lib/research/matching";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb } from "@/lib/db";
import { createRun } from "@/lib/batch/runs";
import { discoveryQueries, executeDiscovery, getSavedSearchView, searchPlacesOf } from "@/lib/research/discovery";
import {
  ProviderError,
  type FetchedPage,
  type PageFetcher,
  type SearchHit,
  type SearchProvider,
  type WebResearchJob,
  type WebResearchOutcome,
  type WebResearchProvider,
} from "@/lib/research/types";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import type { ResearchContext } from "@/lib/research/context";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import type { DiscoveryInput } from "@/lib/types";

function crit(over: Partial<DiscoveryCriteria>): DiscoveryCriteria {
  return {
    productTerms: [],
    workSteps: [],
    facilityTypes: [],
    description: "",
    excludeOrgIds: [],
    excludeNames: [],
    excludeDomains: [],
    derivedFrom: { briefId: null, facts: [] },
    ...over,
  };
}

function hintOf(slot: number) {
  const def = FIRST_BATCH.find((d) => d.slot === slot)!;
  return (def.input as DiscoveryInput).criteriaHint!;
}

/** Criteria shaped like the first-batch searches: brief facts + README hints. */
const MARYS = prepareCriteria(
  crit({
    productTerms: ["crackers", ...hintOf(4).productTerms!],
    workSteps: ["baking", ...hintOf(4).workSteps!],
    facilityTypes: hintOf(4).facilityTypes!,
  }),
  { name: "Mary's Gone Crackers", siteLabel: "Reno cracker plant", products: ["crackers"] },
);
const WORLD_PANTRY = prepareCriteria(
  crit({
    productTerms: hintOf(5).productTerms!,
    workSteps: ["kitting", "open-case picking", ...hintOf(5).workSteps!],
    facilityTypes: hintOf(5).facilityTypes!,
  }),
  { name: "World Pantry", siteLabel: "Newark site", products: [] },
);
const TRUE_STORY = prepareCriteria(
  crit({
    productTerms: ["deli meats", "sausages", "hot dogs", ...hintOf(6).productTerms!],
    workSteps: ["slicing", ...hintOf(6).workSteps!],
    facilityTypes: hintOf(6).facilityTypes!,
  }),
  { name: "True Story Foods", siteLabel: "Fairfield deli meat plant", products: ["deli meats", "sausages", "hot dogs"] },
);

function tag(kind: TagKind, value: string, status: EvidenceStatus = "published", quote: string | null = null): ProfileTag {
  return { kind, value, status, evidenceIds: [`ev_${kind}_${value}`], sourceDomain: "example.com", sourceDate: "2024-02-27", quote };
}

function site(name: string, tags: ProfileTag[], type: FacilityType = "production_plant", typeStatus: EvidenceStatus = "published"): SiteProfile {
  return { facilityId: null, name, facilityType: type, facilityTypeStatus: typeStatus, tags };
}

/* The saved East Bay records, as their verified tags read in src/lib/saved/corpus.json. */
const FIREBRAND = site("Firebrand Artisan Breads", [
  tag("product", "bread"),
  tag("product", "baked goods"),
  tag("process", "baking"),
  tag("work_step", "flow wrapping"),
  tag("work_step", "slicing"),
  tag("process", "mixing"),
  tag("work_step", "bagging", "hypothesis"),
  tag("work_step", "case packing", "hypothesis"),
]);
const TCHO = site("TCHO Chocolate", [
  tag("product", "chocolate"),
  tag("product", "confectionery"),
  tag("work_step", "wrapping"),
  tag("process", "molding"),
  tag("work_step", "case packing", "hypothesis"),
]);
const PEERLESS = site("Peerless Coffee & Tea", [tag("product", "coffee"), tag("process", "roasting"), tag("work_step", "bagging", "hypothesis")]);
const MCLAUGHLIN = site("McLaughlin Coffee Roasting Company", [tag("product", "coffee"), tag("process", "roasting"), tag("work_step", "bagging", "hypothesis")]);
const ALMANAC = site("Almanac Beer Co.", [
  tag("product", "beer"),
  tag("process", "brewing"),
  tag("process", "canning"),
  tag("pack_format", "cans"),
  tag("work_step", "case packing", "hypothesis"),
]);

describe("evaluateProfile — saved East Bay records against the first-batch criteria", () => {
  it("Mary's search: Firebrand (same family) and TCHO (comparable dry product) match; coffee roasters and the brewery do not", () => {
    const fire = evaluateProfile(FIREBRAND, MARYS);
    expect(fire.matched).toBe(true);
    expect(fire.sameFamily).toBe(true);
    expect(matchKindFor(fire, false)).toBe("company_peer");

    const tcho = evaluateProfile(TCHO, MARYS);
    expect(tcho.matched).toBe(true);
    expect(tcho.sameFamily).toBe(false); // chocolate is "confectionery", matched through the README's comparable products
    // Credibility review (U1 §2.4): a comparable product with no shared work step is a product comparison, not a
    // workflow comparison (TCHO's wrapping is not a step this search asks about).
    expect(matchKindFor(tcho, false)).toBe("product_comparison");

    for (const p of [PEERLESS, MCLAUGHLIN, ALMANAC]) expect(evaluateProfile(p, MARYS).matched, p.name).toBe(false);
  });

  it("World Pantry and True Story searches find no saved record (Firebrand's bread slicing is not a deli comparison)", () => {
    for (const p of [FIREBRAND, TCHO, PEERLESS, MCLAUGHLIN, ALMANAC]) {
      expect(evaluateProfile(p, WORLD_PANTRY).matched, `${p.name} vs World Pantry`).toBe(false);
      expect(evaluateProfile(p, TRUE_STORY).matched, `${p.name} vs True Story`).toBe(false);
    }
  });

  it("hypothesis tags never make a match", () => {
    const onlyGuesses = site("Guess Co", [tag("product", "crackers", "hypothesis"), tag("work_step", "case packing", "hypothesis")]);
    const ev = evaluateProfile(onlyGuesses, MARYS);
    expect(ev.matched).toBe(false);
    expect(ev.rejection).toBe("no_overlap");
  });

  it("a verified brand office never matches (discovery is about the physical facility)", () => {
    const office = site("Snack HQ", [tag("product", "crackers")], "brand_office", "published");
    const ev = evaluateProfile(office, MARYS);
    expect(ev.matched).toBe(false);
    expect(ev.rejection).toBe("office_only");
  });

  it("work steps are scoped by product family: a bakery's case packing is not a True Story comparison", () => {
    const bakery = site("Bay Bakery", [tag("product", "crackers"), tag("work_step", "case packing"), tag("work_step", "bagging")]);
    expect(evaluateProfile(bakery, TRUE_STORY).matched).toBe(false);
    expect(evaluateProfile(bakery, MARYS).matched).toBe(true);
    // A CPG-fulfillment search compares kitting across any family.
    const sausageKitting = site("Harbor", [tag("product", "sausages"), tag("work_step", "kitting"), tag("pack_format", "variety packs")]);
    const wp = evaluateProfile(sausageKitting, WORLD_PANTRY);
    expect(wp.matched).toBe(true);
    expect(matchKindFor(wp, false)).toBe("workflow_comparison");
  });

  it("a CPG / specialty-food mention alone does not make a World Pantry match (brands selling online prove little)", () => {
    const shop = site("Gourmet Shop", [tag("product", "specialty foods"), tag("product", "gift sets")]);
    expect(evaluateProfile(shop, WORLD_PANTRY).matched).toBe(false);
  });

  it("a site with no verified product is judged on its steps", () => {
    const copacker = site("Steps Only Co", [tag("work_step", "case packing")], "co_packer");
    expect(evaluateProfile(copacker, MARYS).matched).toBe(true);
    expect(evaluateProfile(copacker, TRUE_STORY).matched).toBe(true);
  });

  it("existing customers are labeled existing_customer", () => {
    const ev = evaluateProfile(FIREBRAND, MARYS);
    expect(matchKindFor(ev, true)).toBe("existing_customer");
  });
});

describe("shared workflow, unconfirmed work and reasons", () => {
  it("names the shared operation", () => {
    const wf = (p: SiteProfile, pc = MARYS) => sharedWorkflowFor(evaluateProfile(p, pc));
    expect(wf(site("K", [tag("work_step", "kitting"), tag("pack_format", "variety packs")]), WORLD_PANTRY)).toBe("Recurring variety-pack assembly");
    expect(wf(site("B", [tag("product", "pretzels"), tag("work_step", "bagging"), tag("work_step", "case packing")]))).toBe(
      "Bagged dry product into shipping cases",
    );
    // Only the steps the site and the search share name the workflow (U1 §2.4): Firebrand shares baking with the
    // snack search; its own flow wrapping is not "shared".
    expect(wf(FIREBRAND)).toBe("Baking on site");
    expect(wf(TCHO)).toBeNull();
    expect(wf(site("S", [tag("product", "sausages"), tag("pack_format", "sealed retail packs"), tag("work_step", "slicing")]), TRUE_STORY)).toBe(
      "Sealed deli packs into cases",
    );
    expect(wf(site("L", [tag("product", "deli meats"), tag("work_step", "slicing")]), TRUE_STORY)).toBe("Sliced product packed for retail");
    const canner = prepareCriteria(crit({ productTerms: ["beer"], workSteps: ["canning"] }), { name: null, siteLabel: null, products: [] });
    expect(sharedWorkflowFor(evaluateProfile(ALMANAC, canner))).toBe("Cans into cases");
  });

  it("keeps a question mark on unconfirmed manual work", () => {
    const ev = evaluateProfile(FIREBRAND, MARYS);
    const u = unconfirmedFor(FIREBRAND, ev, MARYS);
    expect(u).toContain("Bagging?");
    expect(u).toContain("Case packing?");
    expect(u).toContain("Manual case packing?");
    expect(u.every((x) => x.endsWith("?"))).toBe(true);
  });

  it("a published 'by hand' statement settles manual handling for that step", () => {
    const p = site("Hand Co", [
      tag("product", "crackers"),
      tag("work_step", "case packing", "published", "The bags are packed into shipping cases by hand at the end of the line."),
      tag("work_step", "bagging", "published", "Finished crackers are bagged on a vertical bagging line."),
    ]);
    const u = unconfirmedFor(p, evaluateProfile(p, MARYS), MARYS);
    expect(u).not.toContain("Manual case packing?");
    expect(u).toContain("Manual bagging?");
  });

  it("explains the match in plain sentences with the source domain and date", () => {
    const ev = evaluateProfile(FIREBRAND, MARYS);
    const reason = matchReasonFor({ profile: FIREBRAND, ev, pc: MARYS, isCustomer: false, owner: null });
    expect(reason).toMatch(/^Firebrand Artisan Breads makes bread and baked goods/);
    expect(reason).toContain("(example.com, dated Feb 27, 2024)");
    expect(reason).toContain("Like Mary's Gone Crackers (Reno cracker plant)");
    const cust = matchReasonFor({ profile: FIREBRAND, ev, pc: MARYS, isCustomer: true, owner: "Dana Rep" });
    expect(cust).toContain("Existing Formic customer — account owner Dana Rep");
  });
});

describe("discovery queries", () => {
  const places = searchPlacesOf(DEFAULT_TERRITORY);

  it("crosses the brief's operating terms with the territory's places (cap 10)", () => {
    const q = discoveryQueries(MARYS, places);
    expect(q.queries.length).toBeLessThanOrEqual(10);
    expect(q.queries).toContain("cracker bakery Oakland, CA");
    expect(q.phrases[0]).toBe("cracker bakery");

    const wp = discoveryQueries(WORLD_PANTRY, places);
    expect(wp.queries).toContain("co-packer kitting Alameda, CA");
    expect(wp.queries.some((x) => /consumer packaged/.test(x))).toBe(false);

    const ts = discoveryQueries(TRUE_STORY, places);
    expect(ts.phrases[0]).toBe("deli meat sausage processor");
    expect(ts.queries).toContain("deli meat sausage processor Emeryville, CA");
  });

  it("searches every phrase in the main places before neighborhoods", () => {
    const q = discoveryQueries(MARYS, ["Oakland, CA", "Alameda, CA", "Emeryville, CA", "Berkeley, CA", "Alameda Point"]);
    expect(q.queries.slice(0, q.phrases.length)).toEqual(q.phrases.map((p) => `${p} Oakland, CA`));
    expect(q.queries).not.toContain(`${q.phrases[0]} Alameda Point`);
  });
});

/* ------------------------------------------------------------------ */
/* executeDiscovery with inline pages                                  */
/* ------------------------------------------------------------------ */


const PAGES = [
  {
    url: "https://best-of-oakland.example/top-bakeries",
    title: "The 5 best cracker bakeries in Oakland",
    text: [
      "Our favorite cracker bakeries in Oakland, all baking crackers daily.",
      "Alpha Bakery, 10 Alpha St, Oakland, CA 94607",
      "Beta Bakery, 20 Beta St, Oakland, CA 94607",
      "Gamma Bakery, 30 Gamma St, Oakland, CA 94607",
      "Delta Bakery, 40 Delta St, Oakland, CA 94607",
    ].join("\n"),
  },
  {
    url: "https://harborcrisp.example/",
    title: "Harbor Crisp Bakery | Oakland cracker bakery",
    text: [
      "Harbor Crisp Bakery",
      "Our production bakery bakes crackers for grocery stores.",
      "Crackers are bagged and packed into shipping cases.",
      "Bakery: 500 Water Street, Oakland, CA 94607",
      "Main line: (510) 555-0190",
      "Fax: (510) 555-0191",
    ].join("\n"),
  },
];

class PagesProvider implements SearchProvider {
  readonly name = "fixture" as const;
  constructor(private fail?: ProviderError) {}
  async search(query: string): Promise<SearchHit[]> {
    if (this.fail) throw this.fail;
    return PAGES.map((p, i) => ({ url: p.url, title: p.title, snippet: p.text.split("\n")[1], extraSnippets: [], pageAge: "2026-03-01T00:00:00.000Z", age: null, rank: i + 1, query }));
  }
}
class PagesFetcher implements PageFetcher {
  readonly name = "fixture" as const;
  async fetch(url: string): Promise<FetchedPage> {
    const p = PAGES.find((x) => x.url === url)!;
    return { url, finalUrl: url, title: p.title, text: p.text, contentType: "text/html", fetchedAt: "2026-11-18T18:00:00.000Z", publishedAt: null };
  }
}

/** Runs the planned queries over inline pages but reports itself as the live (Claude) provider. */
class LiveLike implements WebResearchProvider {
  readonly name = "claude" as const;
  readonly label = "Claude web search · test";
  private readonly inner: SearchFetchResearch;
  constructor(search: SearchProvider, fetcher: PageFetcher) {
    this.inner = new SearchFetchResearch(search, fetcher, this.label);
  }
  async research(job: WebResearchJob, opts?: { signal?: AbortSignal; log?: (m: string) => void }): Promise<WebResearchOutcome> {
    return { ...(await this.inner.research(job, opts)), provider: "claude", model: "test-model" };
  }
}

describe("executeDiscovery — live pages", () => {
  const input = { query: "East Bay cracker bakeries bagging into cases", kind: "plain" as const };
  const ctxFor = (db: ReturnType<typeof openDb>, runId: string, provider: SearchProvider): ResearchContext => ({
    runId,
    research: new LiveLike(provider, new PagesFetcher()),
    geocoder: null,
    territory: DEFAULT_TERRITORY,
    now: new Date("2026-11-18T18:00:00.000Z"),
    log: () => {},
  });

  it("names a site from its own page, skips directory pages and stores the published route (never the fax)", async () => {
    const db = openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const res = await executeDiscovery(db, input, ctxFor(db, runId, new PagesProvider()));
    expect(res.status).toBe("succeeded");
    expect(res.mode).toBe("live");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results.map((r) => r.facility.name)).toEqual(["Harbor Crisp Bakery — Oakland site"]);
    const r = v.results[0];
    expect(r.provenance).toBe("live");
    expect(r.facility.territoryStatus).toBe("inside");
    expect(r.sharedWorkflow).toBe("Bagged dry product into shipping cases");
    expect(r.matchReason).toContain("(harborcrisp.example, dated Mar 1, 2026)");
    expect(r.matchReason).toContain("It matches the request");
    expect(r.facility.bestPhone?.display).toBe("(510) 555-0190");
    expect(r.nextAction).toMatch(/^Facility switchboard · dated Mar 1, 2026 — ask for the /);
    expect(v.searchedSummary).toContain("1 directory page listing several businesses");
    expect(db.prepare(`SELECT 1 FROM facilities WHERE name LIKE '%best cracker%'`).get()).toBeUndefined();
    expect(db.prepare(`SELECT 1 FROM contact_routes r JOIN phone_numbers p ON p.id = r.phone_id WHERE p.e164 = '+15105550191'`).get()).toBeUndefined();
    expect(db.prepare(`SELECT website FROM facilities WHERE id = ?`).get(r.facility.id)).toEqual({ website: "https://harborcrisp.example/" });
    // Call sheet: each factual line with its exact quote and clickable source (retrieval date kept).
    expect(r.addressClaim?.text).toBe("500 Water Street, Oakland, CA 94607");
    expect(r.addressClaim?.quote).toContain("500 Water Street");
    expect(r.addressClaim?.source?.url).toBe("https://harborcrisp.example/");
    expect(r.addressClaim?.source?.retrievedAt).toBe("2026-11-18T18:00:00.000Z");
    expect(r.whatHappens?.source?.url).toBe("https://harborcrisp.example/");
    expect(r.whatHappens?.text).toBe("Bagging and case packing on site");
    expect(PAGES[1].text).toContain(r.whatHappens!.quote!);
    expect(r.askFor).toBe("Packaging manager");
    expect(r.openingQuestion).toBe("Once the crackers are packed, how do they get into shipping cases?");
    expect(r.nextAction).not.toContain("555-0190");
  });

  it("a provider failure still searches saved records and reports the failure plainly", async () => {
    const db = openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const msg = "Claude rate limit reached — retry in a minute";
    const res = await executeDiscovery(db, input, ctxFor(db, runId, new PagesProvider(new ProviderError(msg, "rate_limit", 429))));
    expect(res.status).toBe("failed");
    expect(res.mode).toBe("saved");
    expect(res.error).toBe(msg);
    expect(res.queries).toEqual([]);
    expect(res.statusReason).toBe(`${msg}. No saved record matched yet.`);
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.status).toBe("failed");
    expect(v.searchedSummary).toMatch(/^Live web search failed: Claude rate limit reached/);
    // "0 matches" is reserved for a finished search and qualification pass.
    expect(`${res.statusReason} ${v.searchedSummary}`).not.toMatch(/0 matches/);
  });
});
