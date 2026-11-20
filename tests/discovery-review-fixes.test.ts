/**
 * Review fixes for discovery (R2b): business names from real page titles ("Contact Us | Brand"), self-match on any
 * title segment, match reasons that never pin a company-wide step on the reference site, no repeated phone number
 * in a result's next action, and no saved search from a run stopped by its time limit.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { businessNameFromTitle } from "@/lib/research/researchUtil";
import { executeDiscovery, getSavedSearchView, withoutShownPhone } from "@/lib/research/discovery";
import type { FetchedPage, PageFetcher, SearchHit, SearchProvider, WebResearchJob, WebResearchOutcome, WebResearchProvider } from "@/lib/research/types";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import type { ResearchContext } from "@/lib/research/context";
import type { DiscoveryInput } from "@/lib/types";

const NOW = new Date("2026-11-18T18:00:00.000Z");

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

interface Page {
  url: string;
  title: string;
  text: string;
}

class Provider implements SearchProvider {
  readonly name = "fixture" as const;
  constructor(private pages: Page[]) {}
  async search(query: string): Promise<SearchHit[]> {
    return this.pages.map((p, i) => ({ url: p.url, title: p.title, snippet: p.text.split("\n")[1] ?? "", extraSnippets: [], pageAge: "2026-03-01T00:00:00.000Z", age: null, rank: i + 1, query }));
  }
}

class Fetcher implements PageFetcher {
  readonly name = "fixture" as const;
  readonly fetched: string[] = [];
  constructor(
    private pages: Page[],
    private onFetch?: () => void,
  ) {}
  async fetch(url: string): Promise<FetchedPage> {
    this.fetched.push(url);
    this.onFetch?.();
    const p = this.pages.find((x) => x.url === url)!;
    return { url, finalUrl: url, title: p.title, text: p.text, contentType: "text/html", fetchedAt: NOW.toISOString(), publishedAt: null };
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

function ctxFor(runId: string, pages: Page[] | null, opts: { signal?: AbortSignal; onFetch?: () => void } = {}): ResearchContext & { fetcher: Fetcher | null } {
  const fetcher = pages ? new Fetcher(pages, opts.onFetch) : null;
  return {
    runId,
    research: pages && fetcher ? new LiveLike(new Provider(pages), fetcher) : null,
    fetcher,
    geocoder: null,
    territory: DEFAULT_TERRITORY,
    now: NOW,
    log: () => {},
    signal: opts.signal,
  };
}

describe("businessNameFromTitle", () => {
  it("skips generic page labels and prefers the segment the page's own domain names", () => {
    expect(businessNameFromTitle("Contact Us – McLaughlin Coffee Roasting Company", "mclaughlincoffee.com")).toBe("McLaughlin Coffee Roasting Company");
    expect(businessNameFromTitle("Contact - Peerless Coffee", "peerlesscoffee.com")).toBe("Peerless Coffee");
    expect(businessNameFromTitle("Our Story - Peerless Coffee", "peerlesscoffee.com")).toBe("Peerless Coffee");
    expect(businessNameFromTitle("Our Factory — TCHO Chocolate", "tcho.com")).toBe("TCHO Chocolate");
    expect(businessNameFromTitle("Home - Firebrand Artisan Breads", "firebrandbread.com")).toBe("Firebrand Artisan Breads");
    expect(businessNameFromTitle("Production Capabilities - Courage Production, LLC", "courageproduction.com")).toBe("Courage Production, LLC");
    expect(businessNameFromTitle("Contact Courage - Courage Production, LLC", "courageproduction.com")).toBe("Courage Production, LLC");
    expect(businessNameFromTitle("About Us – Acme Snacks", "news.example")).toBe("Acme Snacks");
  });

  it("keeps the business on a hosting platform's page and falls back to the domain label", () => {
    expect(businessNameFromTitle("Harbor Crisp Bakery | Oakland cracker bakery", "harborcrisp.example")).toBe("Harbor Crisp Bakery");
    expect(businessNameFromTitle("Peerless Coffee - Yelp", "yelp.com")).toBe("Peerless Coffee");
    expect(businessNameFromTitle("Vero Foods - True Story, Fork in the Road, Courage Production, Heritage Foods | LinkedIn", "linkedin.com")).toBe("Vero Foods");
    expect(businessNameFromTitle("Contact Us", "acmesnacks.com")).toBe("acmesnacks");
    expect(businessNameFromTitle(null, "acmesnacks.com")).toBe("acmesnacks");
  });
});

describe("live discovery names each business from its own page", () => {
  const input: DiscoveryInput = { query: "East Bay cracker bakeries bagging into cases", kind: "plain" };
  const PAGES: Page[] = [
    {
      url: "https://harborcrisp.example/contact",
      title: "Contact Us | Harbor Crisp Bakery",
      text: [
        "Harbor Crisp Bakery",
        "Our production bakery bakes crackers for grocery stores.",
        "Crackers are bagged and packed into shipping cases.",
        "Bakery: 500 Water Street, Oakland, CA 94607",
        "Main line: (510) 555-0190",
      ].join("\n"),
    },
    {
      url: "https://bayroast.example/contact",
      title: "Contact Us – Bay Roast Crackers",
      text: [
        "Bay Roast Crackers",
        "Our production bakery bakes crackers for cafes.",
        "Crackers are bagged and packed into shipping cases.",
        "Bakery: 1500 Kirkham Street, Oakland, CA 94607",
        "Main line: (510) 555-0180",
      ].join("\n"),
    },
  ];

  it("two 'Contact Us' pages become two businesses with their own names, never one 'Contact Us' org", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const res = await executeDiscovery(db, input, ctxFor(runId, PAGES));
    expect(res.status).toBe("succeeded");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results.map((r) => r.facility.name).sort()).toEqual(["Bay Roast Crackers — Oakland site", "Harbor Crisp Bakery — Oakland site"]);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM organizations WHERE name LIKE 'Contact%'`).get()).toEqual({ n: 0 });
    const ops = db.prepare(`SELECT DISTINCT operator_org_id AS o FROM facilities`).all() as { o: string }[];
    expect(ops.length).toBe(2);
    const harbor = v.results.find((r) => r.facility.name.startsWith("Harbor"))!;
    expect(db.prepare(`SELECT website FROM facilities WHERE id = ?`).get(harbor.facility.id)).toEqual({ website: "https://harborcrisp.example/" });
    // The bold phone is not repeated in the next action under it.
    expect(harbor.facility.bestPhone?.display).toBe("(510) 555-0190");
    expect(harbor.nextAction).not.toContain("555-0190");
    // The one stored format (decision 6, callprep.nextActionLine): routing instruction, then the route's date clause.
    expect(harbor.nextAction).toMatch(/^Site switchboard · Ask for .+ · dated /);
  });

  it("a run stopped by its time limit reads no more pages and saves no search", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const controller = new AbortController();
    const ctx = ctxFor(runId, PAGES, { signal: controller.signal, onFetch: () => controller.abort() });
    await expect(executeDiscovery(db, input, ctx)).rejects.toThrow(/timing out/);
    expect(ctx.fetcher!.fetched.length).toBe(1);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM saved_searches WHERE run_id = ?`).get(runId)).toEqual({ n: 0 });
  });

  it("an aborted offline run saves no search either", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const controller = new AbortController();
    controller.abort();
    await expect(executeDiscovery(db, input, ctxFor(runId, null, { signal: controller.signal }))).rejects.toThrow(/timing out/);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM saved_searches WHERE run_id = ?`).get(runId)).toEqual({ n: 0 });
  });
});

describe("World Pantry reference: self-matches and company-wide steps", () => {
  const input: DiscoveryInput = { query: "World Pantry", kind: "reference_company" };
  const PAGES: Page[] = [
    {
      url: "https://logistics-hub.example/oakland",
      title: "Oakland Warehouse | WP Logistics",
      text: [
        "Oakland warehouse",
        "Our fulfillment center runs kitting for variety packs and order fulfillment for CPG brands.",
        "Warehouse: 250 Brush Street, Oakland, CA 94607",
      ].join("\n"),
    },
    {
      url: "https://estuarypack.example/contact",
      title: "Contact Us – Estuary Pack & Ship",
      text: [
        "Estuary Pack & Ship",
        "Our fulfillment center runs kitting for variety packs and order fulfillment for CPG brands.",
        "Fulfillment center: 1200 Clement Ave, Alameda, CA 94501",
        "Main line: (510) 555-0170",
      ].join("\n"),
    },
  ];

  it("excludes a page whose title names an alias, and never says the shared step runs at the Newark site", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const res = await executeDiscovery(db, input, ctxFor(runId, PAGES));
    expect(res.status).toBe("succeeded");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results.map((r) => r.facility.name)).toEqual(["Estuary Pack & Ship — Alameda site"]);
    expect(v.searchedSummary).toMatch(/self-match/);
    expect(db.prepare(`SELECT 1 FROM facilities WHERE name LIKE '%Oakland Warehouse%'`).get()).toBeUndefined();
    // Every World Pantry operating fact is stated company-wide: the reason names the company, not "(Newark site)".
    expect(v.criteria.derivedFrom.facts.every((f) => f.includes("company-wide"))).toBe(true);
    const reason = v.results[0].matchReason;
    expect(reason).toContain("Like World Pantry, it runs kitting");
    expect(reason).not.toMatch(/Newark/);
  });
});

describe("withoutShownPhone", () => {
  it("drops only the number already shown on the row", () => {
    expect(withoutShownPhone("Facility switchboard (510) 555-0102 · fixture Aug 1, 2026 — ask for the fulfillment manager", "(510) 555-0102")).toBe(
      "Facility switchboard · fixture Aug 1, 2026 — ask for the fulfillment manager",
    );
    expect(withoutShownPhone("Facility switchboard: (510) 868-0142 · ask for production / packing manager", "(510) 868-0142")).toBe(
      "Facility switchboard · ask for production / packing manager",
    );
    expect(withoutShownPhone("Corporate office (844) 877-8246 · published Sep 30, 2021", "(510) 555-0000")).toBe(
      "Corporate office (844) 877-8246 · published Sep 30, 2021",
    );
    expect(withoutShownPhone("Find a phone route — tcho.com contact page", null)).toBe("Find a phone route — tcho.com contact page");
    expect(withoutShownPhone(null, "(510) 555-0102")).toBeNull();
  });
});
