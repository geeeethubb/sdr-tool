/**
 * Review fixes for named research (R2b): a loosely "related" partner (teapigs, Mariani for World Pantry) stays in
 * the org set for identity, but its own products are never the reference company's facts; the saved World
 * Pantry brief keeps network-wide claims company-wide; a "product → cases" flow is published only when both
 * halves are; and a run stopped by its time limit saves nothing afterwards.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { addEvidence, setFacilityTag, upsertFacility, upsertOrganization } from "@/lib/repo";
import { getActiveTerritory } from "@/lib/research/territory";
import { resolveOrgSet } from "@/lib/research/orgset";
import { buildBriefContent } from "@/lib/research/brief";
import { executeCompanyResearch, getBriefView } from "@/lib/research/company";
import { executeDiscovery } from "@/lib/research/discovery";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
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
import type { CompanyResearchResult, ResearchContext } from "@/lib/research/context";
import type { CompanyResearchInput, DiscoveryInput } from "@/lib/types";

const NOW = new Date("2026-11-19T17:00:00.000Z");
const WP_DEF = FIRST_BATCH.find((d) => d.slot === 2)!;
const WP_DISCOVERY = FIRST_BATCH.find((d) => d.slot === 5)!;

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

function orgId(db: DB, name: string): string {
  const r = db.prepare(`SELECT id FROM organizations WHERE name = ?`).get(name) as { id: string } | undefined;
  if (!r) throw new Error(`no org ${name}`);
  return r.id;
}

/** The fixture search/fetch flow over inline pages, reported as live Claude research (live provenance). No network. */
class LiveResearch implements WebResearchProvider {
  readonly name = "claude" as const;
  readonly label = "Claude web search · test";
  private inner: SearchFetchResearch;
  constructor(search: SearchProvider, fetcher: PageFetcher) {
    this.inner = new SearchFetchResearch(search, fetcher, "Inline test pages");
  }
  async research(job: WebResearchJob, opts?: { signal?: AbortSignal; log?: (m: string) => void }): Promise<WebResearchOutcome> {
    return { ...(await this.inner.research(job, opts)), provider: "claude", model: "test-model" };
  }
}

function ctxFor(db: DB, runId: string, provider: SearchProvider | null, fetcher: PageFetcher | null, signal?: AbortSignal): ResearchContext {
  const research = provider && fetcher ? new LiveResearch(provider, fetcher) : null;
  return { runId, research, geocoder: null, territory: getActiveTerritory(db), now: NOW, log: () => {}, signal };
}

/** Short copies of the README's World Pantry seed pages (inline: no network). */
const SEED_PAGES: Record<string, { title: string; text: string }> = {
  "https://www.worldpantry.com/fulfillment.html": {
    title: "3PL Ecommerce Fulfillment Services for CPG Brands | World Pantry",
    text: [
      "Ecommerce Fulfillment Services for CPG Brands",
      "Flexibility - Support kitting for variety packs, custom kits and gifting",
      "Our warehouses are open-case operations where we can easily pick individual items to create custom products",
    ].join("\n"),
  },
  "https://teapigs.com/pages/wholesale-ordering-and-shipping-faqs": {
    title: "Wholesale Ordering and Shipping FAQs – teapigs.com",
    text: [
      "teapigs wholesale",
      "Stock our whole leaf tea temples, including caffeine free tea, in your cafe or shop.",
      "How to Create a WorldPantry Wholesale Account on the Teapigs Wholesale site",
      "Freight and handling are F.O.B. Newark, CA, Kansas City, MO, or Camp Hill, PA.",
      "Mixed or split cases are not allowed.",
    ].join("\n"),
  },
  "https://mariani.com/pages/satisfaction-guarantee": {
    title: "Satisfaction Guarantee – Mariani",
    text: [
      "Mariani dried fruit",
      "Shop our Snack Packs and dried fruit gift boxes.",
      "We've teamed up with WorldPantry.com®, a company dedicated to using the Internet to bring the best foods of the world to your table, and every product purchased from the Mariani website is backed by the WorldPantry.com® Satisfaction Guarantee:",
    ].join("\n"),
  },
};

/** The Mariani seed page as it might read live: with a street address for the partner's own plant. */
const MARIANI_URL = "https://mariani.com/pages/satisfaction-guarantee";
const MARIANI_PLANT_LINE = "Mariani Packing Co. manufacturing plant: 500 Crocker Drive, Vacaville, CA 95688. We pack dried fruit and snack packs here.";
const PAGES_WITH_PARTNER_PLANT: Record<string, { title: string; text: string }> = {
  ...SEED_PAGES,
  [MARIANI_URL]: { ...SEED_PAGES[MARIANI_URL], text: `${SEED_PAGES[MARIANI_URL].text}\n${MARIANI_PLANT_LINE}` },
};

class NoHitsProvider implements SearchProvider {
  readonly name = "fixture" as const;
  readonly queries: string[] = [];
  async search(query: string): Promise<SearchHit[]> {
    this.queries.push(query);
    return [];
  }
}

class SeedFetcher implements PageFetcher {
  readonly name = "fixture" as const;
  readonly fetched: string[] = [];
  constructor(
    private onFetch?: () => void,
    private pages: Record<string, { title: string; text: string }> = SEED_PAGES,
  ) {}
  async fetch(url: string): Promise<FetchedPage> {
    this.fetched.push(url);
    this.onFetch?.();
    const p = this.pages[url];
    if (!p) throw new ProviderError(`HTTP 404 for ${url}`, "bad_response", 404);
    return { url, finalUrl: url, title: p.title, text: p.text, contentType: "text/html", fetchedAt: NOW.toISOString(), publishedAt: null };
  }
}

const PARTNER_TERMS = /\b(tea|teas|coffee|snacks?|dried fruit)\b/i;

describe("org sets: loose partners are identity, not facts", () => {
  it("World Pantry's set includes teapigs and Mariani for identity but takes facts only from its own orgs", () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const wp = orgId(db, "World Pantry");
    const set = resolveOrgSet(db, wp, ["WP Logistics", "WorldPantry.com"]);
    expect(set.ids).toEqual(expect.arrayContaining([wp, orgId(db, "teapigs"), orgId(db, "Mariani")]));
    expect(set.factIds).toEqual([wp]);
  });

  it("structural links and research hints still count: Mary's operator/parent, True Story's parent and plant operator", () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const marys = resolveOrgSet(db, orgId(db, "Mary's Gone Crackers"));
    expect(marys.factIds).toEqual(expect.arrayContaining([orgId(db, "Rosseau Inc."), orgId(db, "Dare Foods")]));
    const tsHints = (FIRST_BATCH.find((d) => d.slot === 3)!.input as CompanyResearchInput).hints!.relatedNames!;
    const ts = resolveOrgSet(db, orgId(db, "True Story Foods"), tsHints);
    // Vero Foods via brand_of; Courage Production is only "related" to Vero but named by the research lead.
    expect(ts.factIds).toEqual(expect.arrayContaining([orgId(db, "Vero Foods"), orgId(db, "Courage Production")]));
  });
});

describe("World Pantry with partner statements on record", () => {
  it("offline: a partner's products and customer status never become World Pantry's brief, criteria or query", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const teapigs = orgId(db, "teapigs");
    const mariani = orgId(db, "Mariani");
    // What live research records for a teapigs / Mariani page (organization evidence of the partner).
    for (const [org, value, quote] of [
      [teapigs, "tea", "caffeine free tea"],
      [mariani, "snacks", "Snack Packs"],
    ] as const) {
      addEvidence(db, {
        subjectType: "organization",
        subjectId: org,
        field: "product",
        claim: `Product: ${value} — stated company-wide`,
        value,
        status: "published",
        quote,
        observedAt: NOW.toISOString(),
        provenance: "live",
      });
    }
    // A partner that is a Formic customer is not "this account".
    db.prepare(
      `INSERT INTO formic_references (id, dedupe_key, kind, title, org_id, basis, internal_only, created_at)
       VALUES ('ref_teapigs_cust', 'test:teapigs', 'internal_customer', 'teapigs — Formic customer', ?, 'crm_import', 1, ?)`,
    ).run(teapigs, NOW.toISOString());

    const r2 = createRun(db, { kind: "company_research", label: WP_DEF.label, input: WP_DEF.input });
    const c = await executeCompanyResearch(db, WP_DEF.input as CompanyResearchInput, ctxFor(db, r2, null, null));
    const brief = getBriefView(db, c.briefId!)!;
    expect(brief.content.site.whatHappensHere.text).not.toMatch(PARTNER_TERMS);
    expect(brief.content.formic.internalCustomers.some((x) => /This account is a Formic customer/.test(x.note))).toBe(false);
    // The documented Mariani connection is still offered as an introduction to investigate.
    expect(brief.content.formic.possibleIntroductions.some((x) => /Mariani/.test(x.title))).toBe(true);

    const r5 = createRun(db, { kind: "discovery", label: WP_DISCOVERY.label, input: WP_DISCOVERY.input });
    const d = await executeDiscovery(db, { ...(WP_DISCOVERY.input as DiscoveryInput), referenceBriefId: c.briefId! }, ctxFor(db, r5, null, null));
    expect(d.criteria!.productTerms.filter((p) => PARTNER_TERMS.test(p))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.filter((f) => PARTNER_TERMS.test(f))).toEqual([]);
  });

  it("live: partner pages keep their statements on the partner (no tags at Newark, no tea criteria or queries)", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const r2 = createRun(db, { kind: "company_research", label: WP_DEF.label, input: WP_DEF.input });
    const fetcher = new SeedFetcher();
    const c: CompanyResearchResult = await executeCompanyResearch(db, WP_DEF.input as CompanyResearchInput, ctxFor(db, r2, new NoHitsProvider(), fetcher));
    expect(fetcher.fetched).toEqual(Object.keys(SEED_PAGES));
    const brief = getBriefView(db, c.briefId!)!;
    expect(brief.city).toBe("Newark");

    // The partner statement is recorded — on the partner.
    const tea = db
      .prepare(`SELECT subject_id FROM evidence WHERE subject_type = 'organization' AND field = 'product' AND value = 'tea'`)
      .all() as { subject_id: string }[];
    expect(tea.map((t) => t.subject_id)).toEqual([orgId(db, "teapigs")]);
    // ...and never tagged at World Pantry's Newark site.
    const newarkTags = db.prepare(`SELECT kind, value FROM facility_tags WHERE facility_id = ?`).all(brief.facilityId) as { kind: string; value: string }[];
    expect(newarkTags.filter((t) => PARTNER_TERMS.test(t.value))).toEqual([]);
    expect(newarkTags.map((t) => t.value)).toContain("kitting"); // World Pantry's own network-wide claim stays
    expect(brief.content.site.whatHappensHere.text).not.toMatch(PARTNER_TERMS);
    expect(brief.content.worthDiscussing.workSteps.map((w) => w.text).join(" | ")).not.toMatch(/teapigs\.com|mariani\.com/);
    expect(brief.content.formic.possibleIntroductions.some((x) => /Mariani/.test(x.title))).toBe(true);

    const r5 = createRun(db, { kind: "discovery", label: WP_DISCOVERY.label, input: WP_DISCOVERY.input });
    const provider = new NoHitsProvider();
    const d = await executeDiscovery(db, { ...(WP_DISCOVERY.input as DiscoveryInput), referenceBriefId: c.briefId! }, ctxFor(db, r5, provider, new SeedFetcher()));
    expect(d.criteria!.productTerms.filter((p) => PARTNER_TERMS.test(p))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.join(" | ")).not.toMatch(/teapigs|Wholesale Ordering|Satisfaction Guarantee/);
    expect(provider.queries.filter((q) => PARTNER_TERMS.test(q))).toEqual([]);
    expect(provider.queries.some((q) => /kitting/.test(q))).toBe(true);
  });
});

describe("a partner's own plant is never a candidate site of the company", () => {
  const PARTNER_FACTS = /snacks?|dried fruit|Production plant/i;
  const facilityNames = (db: DB, ids: string[]) =>
    ids.map((id) => (db.prepare(`SELECT name FROM facilities WHERE id = ?`).get(id) as { name: string } | undefined)?.name ?? id);
  const briefRow = (db: DB, briefId: string) =>
    db.prepare(`SELECT facility_id, candidates_json, status FROM briefs WHERE id = ?`).get(briefId) as {
      facility_id: string | null;
      candidates_json: string | null;
      status: string;
    };

  it("batch: the Mariani plant on mariani.com stays Mariani's record; the brief, its candidates and discovery criteria stay World Pantry's", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const r2 = createRun(db, { kind: "company_research", label: WP_DEF.label, input: WP_DEF.input });
    const fetcher = new SeedFetcher(undefined, PAGES_WITH_PARTNER_PLANT);
    const c = await executeCompanyResearch(db, WP_DEF.input as CompanyResearchInput, ctxFor(db, r2, new NoHitsProvider(), fetcher));
    expect(fetcher.fetched).toContain(MARIANI_URL);

    // Recorded as the partner's own site (with its quote), never as World Pantry's.
    const plant = db.prepare(`SELECT id, operator_org_id FROM facilities WHERE address_line = '500 Crocker Drive'`).get() as { id: string; operator_org_id: string };
    expect(plant.operator_org_id).toBe(orgId(db, "Mariani"));

    const row = briefRow(db, c.briefId!);
    const candidates = JSON.parse(row.candidates_json ?? "[]") as string[];
    expect(candidates).not.toContain(plant.id);
    expect(facilityNames(db, candidates).join(" | ")).not.toMatch(/Mariani|teapigs/i);
    const brief = getBriefView(db, c.briefId!)!;
    expect(brief.city).toBe("Newark");
    expect(brief.candidates.map((x) => x.name).join(" | ")).not.toMatch(/Mariani|teapigs/i);
    expect(brief.content.site.whatHappensHere.text).not.toMatch(PARTNER_TERMS);

    const r5 = createRun(db, { kind: "discovery", label: WP_DISCOVERY.label, input: WP_DISCOVERY.input });
    const d = await executeDiscovery(db, { ...(WP_DISCOVERY.input as DiscoveryInput), referenceBriefId: c.briefId! }, ctxFor(db, r5, new NoHitsProvider(), new SeedFetcher()));
    expect(d.criteria!.productTerms.filter((p) => PARTNER_FACTS.test(p))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.filter((f) => PARTNER_FACTS.test(f))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.join(" | ")).not.toMatch(/Satisfaction Guarantee|mariani\.com/);
  });

  it("ad hoc (mariani.com seed, no city hint): only World Pantry's own sites are offered, and discovery from the brief takes none of Mariani's facts", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const input: CompanyResearchInput = { query: "World Pantry", hints: { seedUrls: [MARIANI_URL] } };
    const r2 = createRun(db, { kind: "company_research", label: "Research: World Pantry", input });
    const c = await executeCompanyResearch(db, input, ctxFor(db, r2, new NoHitsProvider(), new SeedFetcher(undefined, PAGES_WITH_PARTNER_PLANT)));
    expect(db.prepare(`SELECT COUNT(*) AS n FROM facilities WHERE address_line = '500 Crocker Drive'`).get()).toEqual({ n: 1 });
    const row = briefRow(db, c.briefId!);
    const names = facilityNames(db, row.facility_id ? [row.facility_id] : (JSON.parse(row.candidates_json ?? "[]") as string[]));
    expect(names.length).toBeGreaterThan(0);
    expect(names.join(" | ")).not.toMatch(/Mariani|Vacaville|teapigs/i);
    expect(names.every((n) => /World ?Pantry/i.test(n))).toBe(true);

    const dIn: DiscoveryInput = { query: "Facilities like World Pantry", kind: "reference_brief", referenceBriefId: c.briefId! };
    const r5 = createRun(db, { kind: "discovery", label: "Discover", input: dIn });
    const d = await executeDiscovery(db, dIn, ctxFor(db, r5, new NoHitsProvider(), new SeedFetcher()));
    expect(d.criteria).not.toBeNull(); // World Pantry's own verified facts are enough
    expect(d.criteria!.productTerms.filter((p) => PARTNER_FACTS.test(p))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.filter((f) => PARTNER_FACTS.test(f))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.join(" | ")).toMatch(/kitting/);
  });

  it("a city a partner page names (teapigs' F.O.B. Kansas City, MO) never becomes a lead site of the company", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const teapigsUrl = "https://teapigs.com/pages/wholesale-ordering-and-shipping-faqs";
    const input: CompanyResearchInput = { query: "World Pantry", hints: { expectedCity: "Kansas City", expectedState: "MO", seedUrls: [teapigsUrl] } };
    const r2 = createRun(db, { kind: "company_research", label: "Research: World Pantry", input });
    const c = await executeCompanyResearch(db, input, ctxFor(db, r2, new NoHitsProvider(), new SeedFetcher()));
    expect(db.prepare(`SELECT COUNT(*) AS n FROM facilities WHERE city = 'Kansas City' OR name LIKE 'teapigs%'`).get()).toEqual({ n: 0 });
    const row = briefRow(db, c.briefId!);
    const names = facilityNames(db, row.facility_id ? [row.facility_id] : (JSON.parse(row.candidates_json ?? "[]") as string[]));
    expect(names.join(" | ")).not.toMatch(/teapigs|Kansas City/i);
  });

  it("a brief saved earlier with a partner's plant among its candidates still gives discovery none of its facts", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const plant = upsertFacility(db, {
      name: "Mariani — Vacaville site",
      operatorOrgId: orgId(db, "Mariani"),
      addressLine: "500 Crocker Drive",
      city: "Vacaville",
      state: "CA",
      zip: "95688",
      facilityType: "production_plant",
      facilityTypeStatus: "published",
      provenance: "live",
    });
    setFacilityTag(db, plant, "product", "snacks", "published");
    const input: CompanyResearchInput = { query: "World Pantry" };
    const r2 = createRun(db, { kind: "company_research", label: "Research: World Pantry", input });
    const c = await executeCompanyResearch(db, input, ctxFor(db, r2, null, null));
    const row = briefRow(db, c.briefId!);
    expect(row.facility_id).toBeNull();
    const own = JSON.parse(row.candidates_json ?? "[]") as string[];
    expect(own).not.toContain(plant);
    // As written before candidates were limited to the company's own sites.
    db.prepare(`UPDATE briefs SET candidates_json = ? WHERE id = ?`).run(JSON.stringify([...own, plant]), c.briefId);
    const dIn: DiscoveryInput = { query: "Facilities like World Pantry", kind: "reference_brief", referenceBriefId: c.briefId! };
    const d = await executeDiscovery(db, dIn, ctxFor(db, createRun(db, { kind: "discovery", label: "Discover", input: dIn }), null, null));
    expect(d.criteria!.productTerms.filter((p) => PARTNER_FACTS.test(p))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.filter((f) => PARTNER_FACTS.test(f))).toEqual([]);
  });

  it("reference_company discovery without a brief takes no facts from a partner's plant", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const mariani = orgId(db, "Mariani");
    const plant = upsertFacility(db, {
      name: "Mariani — Vacaville site",
      operatorOrgId: mariani,
      addressLine: "500 Crocker Drive",
      city: "Vacaville",
      state: "CA",
      zip: "95688",
      facilityType: "production_plant",
      facilityTypeStatus: "published",
      provenance: "live",
    });
    setFacilityTag(db, plant, "product", "dried fruit", "published");
    setFacilityTag(db, plant, "product", "snacks", "published");
    const input: DiscoveryInput = { query: "World Pantry", kind: "reference_company" };
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const d = await executeDiscovery(db, input, ctxFor(db, runId, null, null));
    expect(d.criteria).not.toBeNull();
    expect(d.criteria!.productTerms.filter((p) => PARTNER_FACTS.test(p))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.filter((f) => PARTNER_FACTS.test(f))).toEqual([]);
    expect(d.criteria!.derivedFrom.facts.join(" | ")).toMatch(/kitting/);
  });
});

describe("saved World Pantry brief keeps network-wide claims company-wide", () => {
  it("open-case picking and shipping cases are not shown as confirmed at Newark", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const r2 = createRun(db, { kind: "company_research", label: WP_DEF.label, input: WP_DEF.input });
    const c = await executeCompanyResearch(db, WP_DEF.input as CompanyResearchInput, ctxFor(db, r2, null, null));
    expect(c.sufficientForDiscovery).toBe(true);
    const steps = getBriefView(db, c.briefId!)!.content.worthDiscussing.workSteps;
    // The source is named by its publisher, as the "Publisher · year" attribution beside the line names it (finding 15).
    expect(steps.find((w) => /^Open-case picking/.test(w.text))).toMatchObject({
      text: "Open-case picking? — stated company-wide (World Pantry); not confirmed at this site",
      status: "hypothesis",
    });
    // The teapigs FAQ's "no mixed cases" rule covers all three ship points: not a published Newark step.
    expect(steps.filter((w) => /^Shipping cases/.test(w.text)).every((w) => w.status === "hypothesis" && w.text.includes("?"))).toBe(true);

    const r5 = createRun(db, { kind: "discovery", label: WP_DISCOVERY.label, input: WP_DISCOVERY.input });
    const d = await executeDiscovery(db, { ...(WP_DISCOVERY.input as DiscoveryInput), referenceBriefId: c.briefId! }, ctxFor(db, r5, null, null));
    const facts = d.criteria!.derivedFrom.facts;
    expect(facts).toContain("Work step: open-case picking (published, company-wide, World Pantry)");
    expect(facts.every((f) => f.includes("company-wide"))).toBe(true);
  });
});

describe("product → cases flow status", () => {
  it("is published only when the product at the site is verified too", () => {
    const db = tmpDb();
    const org = upsertOrganization(db, { name: "Flowtest Foods", provenance: "manual" });
    const fac = upsertFacility(db, {
      name: "Flowtest Foods — Oakland plant",
      operatorOrgId: org,
      addressLine: "1 Test Way",
      city: "Oakland",
      state: "CA",
      zip: "94607",
      facilityType: "production_plant",
      facilityTypeStatus: "published",
      provenance: "manual",
    });
    setFacilityTag(db, fac, "product", "granola", "hypothesis");
    setFacilityTag(db, fac, "pack_format", "shipping cases", "published");
    const input: CompanyResearchInput = { query: "Flowtest Foods" };
    const first = buildBriefContent(db, { orgId: org, facilityId: fac, input, provenance: "manual" }).worthDiscussing.workSteps[0];
    expect(first).toMatchObject({ text: "Granola → shipping cases?", status: "hypothesis" });

    setFacilityTag(db, fac, "product", "granola", "published");
    const confirmed = buildBriefContent(db, { orgId: org, facilityId: fac, input, provenance: "manual" }).worthDiscussing.workSteps[0];
    expect(confirmed).toMatchObject({ text: "Granola → shipping cases", status: "published" });
  });
});

describe("a run stopped by its time limit saves nothing afterwards", () => {
  it("offline: an aborted company run does not save a saved-research brief", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const runId = createRun(db, { kind: "company_research", label: WP_DEF.label, input: WP_DEF.input });
    const controller = new AbortController();
    controller.abort();
    await expect(executeCompanyResearch(db, WP_DEF.input as CompanyResearchInput, ctxFor(db, runId, null, null, controller.signal))).rejects.toThrow(
      /timing out/,
    );
    expect(db.prepare(`SELECT COUNT(*) AS n FROM briefs WHERE run_id = ?`).get(runId)).toEqual({ n: 0 });
  });

  it("live: aborting mid-run stops reading pages and does not save the brief", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const runId = createRun(db, { kind: "company_research", label: WP_DEF.label, input: WP_DEF.input });
    const controller = new AbortController();
    const fetcher = new SeedFetcher(() => controller.abort()); // the deadline passes while the first page is read
    await expect(
      executeCompanyResearch(db, WP_DEF.input as CompanyResearchInput, ctxFor(db, runId, new NoHitsProvider(), fetcher, controller.signal)),
    ).rejects.toThrow(/timing out/);
    expect(fetcher.fetched.length).toBe(1);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM briefs WHERE run_id = ?`).get(runId)).toEqual({ n: 0 });
  });
});
