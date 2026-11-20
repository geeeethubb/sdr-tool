/**
 * Discovery over the Claude web research contract (no network: a fake WebResearchProvider returns scripted
 * outcomes or throws ProviderErrors exactly as ClaudeWebResearch does).
 *
 *  - a cited search with a qualifying East Bay page → one match with sourced call-sheet lines;
 *  - a genuine empty result (searches ran, nothing qualified) → succeeded, "0 matches", summary names the searches;
 *  - no search / transient errors → failed (Retry), never "0 matches"; setup errors → pending (Setup needed);
 *  - an interrupted job keeps its partial results, and a retry replaces them without duplicates;
 *  - CRM exclusions (do-not-contact, existing customers) and one facility across two searches.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import { upsertSource } from "@/lib/repo";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { executeDiscovery, getSavedSearchView, matchReasonsForFacility } from "@/lib/research/discovery";
import {
  ProviderError,
  type FetchedPage,
  type ResearchSearchRecord,
  type SearchHit,
  type WebResearchJob,
  type WebResearchOutcome,
  type WebResearchProvider,
} from "@/lib/research/types";
import type { ResearchContext } from "@/lib/research/context";
import type { DiscoveryInput } from "@/lib/types";

const NOW = new Date("2026-11-19T17:00:00.000Z");
const FETCHED_AT = "2026-11-19T17:02:00.000Z";
const PAGE_AGE = "2026-03-01T00:00:00.000Z";

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

/* ------------------------------------------------------------------ */
/* Fake Claude web research                                            */
/* ------------------------------------------------------------------ */

type Script = (job: WebResearchJob, call: number) => WebResearchOutcome;

class FakeClaude implements WebResearchProvider {
  readonly name = "claude" as const;
  readonly label = "Claude web search · claude-opus-5-5 (test)";
  readonly jobs: WebResearchJob[] = [];
  constructor(private readonly script: Script) {}
  async research(job: WebResearchJob): Promise<WebResearchOutcome> {
    this.jobs.push(job);
    return this.script(job, this.jobs.length);
  }
}

function thrower(e: ProviderError): FakeClaude {
  return new FakeClaude(() => {
    throw e;
  });
}

interface Page {
  url: string;
  title: string;
  text: string;
}

function doc(p: Page, origin: FetchedPage["origin"] = "fetched"): FetchedPage {
  return { url: p.url, finalUrl: p.url, title: p.title, text: p.text, contentType: "text/plain", fetchedAt: FETCHED_AT, publishedAt: null, origin };
}

function hit(p: Page, query: string, rank: number, snippet = ""): SearchHit {
  return { url: p.url, title: p.title, snippet, extraSnippets: [], pageAge: PAGE_AGE, age: "March 1, 2026", rank, query };
}

/** An outcome where the first `n` planned queries ran successfully and every page is a result of each. */
function outcomeFor(
  job: WebResearchJob,
  pages: Page[],
  over: Partial<WebResearchOutcome> & { searchCount?: number; failedSearches?: ResearchSearchRecord[] } = {},
): WebResearchOutcome {
  const { searchCount = 2, failedSearches = [], ...rest } = over;
  const queries = job.queries.slice(0, searchCount);
  return {
    provider: "claude",
    model: "claude-opus-5-5",
    searches: [...queries.map((q) => ({ query: q, ok: true, errorCode: null, resultCount: pages.length })), ...failedSearches],
    fetches: pages.map((p) => ({ url: p.url, ok: true, errorCode: null })),
    hits: queries.flatMap((q) => pages.map((p, i) => hit(p, q, i + 1))),
    documents: pages.map((p) => doc(p)),
    claims: [],
    toolErrors: failedSearches.map((s) => ({ tool: "web_search" as const, code: s.errorCode ?? "unavailable" })),
    interruption: null,
    stopReason: "end_turn",
    requests: 1,
    usage: { inputTokens: 1000, outputTokens: 200, webSearchRequests: queries.length, webFetchRequests: pages.length },
    ...rest,
  };
}

function ctxFor(runId: string, research: WebResearchProvider | null): ResearchContext {
  return { runId, research, geocoder: null, territory: DEFAULT_TERRITORY, now: NOW, log: () => {} };
}

const count = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;

/* ------------------------------------------------------------------ */
/* Pages                                                               */
/* ------------------------------------------------------------------ */

const HARBOR_CRISP: Page = {
  url: "https://harborcrisp.example/contact",
  title: "Contact Us | Harbor Crisp Bakery",
  text: [
    "Harbor Crisp Bakery",
    "Our production bakery bakes crackers for grocery stores.",
    "Crackers are bagged and packed into shipping cases.",
    "Wholesale and packaging questions go to the plant manager.",
    "Bakery: 500 Water Street, Oakland, CA 94607",
    "Main line: (510) 555-0190",
  ].join("\n"),
};

const BAY_ROAST: Page = {
  url: "https://bayroast.example/contact",
  title: "Contact Us – Bay Roast Crackers",
  text: [
    "Bay Roast Crackers",
    "Our production bakery bakes crackers for cafes.",
    "Crackers are bagged and packed into shipping cases.",
    "Bakery: 1500 Kirkham Street, Oakland, CA 94607",
    "Main line: (510) 555-0180",
  ].join("\n"),
};

/** Outside the territory (Fresno), and a brand page without a site address: nothing qualifies. */
const FRESNO_PLANT: Page = {
  url: "https://valleycrisp.example/plant",
  title: "Our Plant | Valley Crisp Crackers",
  text: [
    "Valley Crisp Crackers",
    "Our production bakery bakes crackers for grocery stores.",
    "Crackers are bagged and packed into shipping cases.",
    "Plant: 55 Test Road, Fresno, CA 93706",
  ].join("\n"),
};
const BRAND_ONLY: Page = {
  url: "https://crunchbrand.example/",
  title: "Crunch Brand Crackers",
  text: ["Crunch Brand Crackers", "We make crackers that are bagged and packed into shipping cases.", "Order online today."].join("\n"),
};

/** One site that bakes and bags crackers AND assembles variety packs (matches two different searches). */
const SHORELINE: Page = {
  url: "https://shorelinecopack.example/",
  title: "Shoreline Snack Co-Pack",
  text: [
    "Shoreline Snack Co-Pack",
    "Our production bakery bakes crackers for grocery stores.",
    "Crackers are bagged and packed into shipping cases.",
    "Every month our team builds recurring variety packs for subscription programs, with kitting and bundling on dedicated benches.",
    "Plant: 800 Ferry Street, Oakland, CA 94607",
    "Main line: (510) 555-0160",
  ].join("\n"),
};

const CRACKERS: DiscoveryInput = { query: "East Bay cracker bakeries bagging into cases", kind: "plain" };
const KITTING: DiscoveryInput = { query: "East Bay co-packers kitting variety packs", kind: "plain" };

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("discovery with Claude web research", () => {
  it("a reference company's brief facts go into the task; its own domains and alias pages never match", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const input: DiscoveryInput = { query: "World Pantry", kind: "reference_company" };
    const runId = createRun(db, { kind: "discovery", label: "Discover", input });
    const OWN: Page = {
      url: "https://www.worldpantry.com/fulfillment",
      title: "Fulfillment | World Pantry",
      text: ["World Pantry", "Our fulfillment center runs kitting for variety packs and order fulfillment for CPG brands.", "Warehouse: 250 Brush Street, Oakland, CA 94607"].join("\n"),
    };
    const ALIAS: Page = {
      url: "https://logistics-hub.example/oakland",
      title: "Oakland Warehouse | WP Logistics",
      text: ["Oakland warehouse", "Our fulfillment center runs kitting for variety packs and order fulfillment for CPG brands.", "Warehouse: 260 Brush Street, Oakland, CA 94607"].join("\n"),
    };
    const ESTUARY: Page = {
      url: "https://estuarypack.example/contact",
      title: "Contact Us – Estuary Pack & Ship",
      text: [
        "Estuary Pack & Ship",
        "Our fulfillment center runs kitting for variety packs and order fulfillment for CPG brands.",
        "Fulfillment center: 1200 Clement Ave, Alameda, CA 94501",
        "Main line: (510) 555-0170",
      ].join("\n"),
    };
    const fake = new FakeClaude((job) => outcomeFor(job, [OWN, ALIAS, ESTUARY]));
    const res = await executeDiscovery(db, input, ctxFor(runId, fake));
    const job = fake.jobs[0];
    expect(job.excludeDomains).toContain("worldpantry.com");
    expect(job.task).toContain("similar to World Pantry");
    expect(job.task).toMatch(/kitting/);
    expect(res.status).toBe("succeeded");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results.map((r) => r.facility.name)).toEqual(["Estuary Pack & Ship — Alameda site"]);
    expect(v.searchedSummary).toContain("2 self-matches (reference company or alias)");
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities WHERE address_line LIKE '%Brush Street%'`)).toBe(0);
    expect(v.results[0].matchReason).not.toMatch(/Newark/);
    expect(v.results[0].askFor).toBe("Fulfillment operations lead");
  });

  it("sends one bounded, localized discovery job with the planned searches", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const fake = new FakeClaude((job) => outcomeFor(job, [HARBOR_CRISP]));
    await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
    expect(fake.jobs.length).toBe(1);
    const job = fake.jobs[0];
    expect(job.kind).toBe("discovery");
    expect(job.maxSearches).toBe(10);
    expect(job.maxFetches).toBe(14);
    expect(job.seedUrls).toEqual([]);
    expect(job.location).toEqual({ city: "Oakland", region: "California", country: "US", timezone: "America/Los_Angeles" });
    expect(job.queries.length).toBeGreaterThan(0);
    expect(job.queries.length).toBeLessThanOrEqual(10);
    expect(job.queries[0]).toMatch(/Oakland, CA$/);
    expect(job.task).toContain("East Bay waterfront");
    expect(job.task).toContain("94607");
    expect(job.task).toContain("Jack London Square");
    expect(job.task).toMatch(/physical street address/);
    expect(typeof job.selectPages).toBe("function");
  });

  it("a cited search with a qualifying East Bay page gives one match with sourced call-sheet lines", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const fake = new FakeClaude((job) =>
      outcomeFor(job, [HARBOR_CRISP], {
        // One more search failed inside the 200 response (web_search_tool_result_error): not counted as run.
        failedSearches: [{ query: "cracker bakery Alameda, CA", ok: false, errorCode: "unavailable", resultCount: 0 }],
        hits: job.queries.slice(0, 2).map((q) => hit(HARBOR_CRISP, q, 1, "Crackers are bagged and packed into shipping cases.")),
      }),
    );
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
    expect(res.status).toBe("succeeded");
    expect(res.mode).toBe("live");
    expect(res.resultCount).toBe(1);
    expect(res.statusReason).toBeNull();
    // Executed searches (including the one that failed in-band), not just the plan.
    expect(res.queries).toEqual([...fake.jobs[0].queries.slice(0, 2), "cracker bakery Alameda, CA"]);
    expect(res.sources.some((s) => s.role === "fetched")).toBe(true);

    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.status).toBe("succeeded");
    expect(v.provenance).toBe("live");
    expect(v.isDemo).toBe(false);
    expect(v.searchedSummary).toMatch(/^Searched 2 web queries in Oakland, CA for /);
    expect(v.searchedSummary).toContain("1 other search failed and is not counted.");
    expect(v.searchedSummary).toContain("Read 1 page.");
    expect(v.searchedSummary).toMatch(/1 match\.$/);

    const r = v.results[0];
    expect(r.facility.name).toBe("Harbor Crisp Bakery — Oakland site");
    expect(r.facility.territoryStatus).toBe("inside");
    expect(r.provenance).toBe("live");
    expect(r.matchReason).toContain("(harborcrisp.example, dated Mar 1, 2026)");
    // Address with the exact quote and the clickable source, keeping when it was retrieved.
    expect(r.addressClaim).toMatchObject({ text: "500 Water Street, Oakland, CA 94607", status: "published" });
    expect(HARBOR_CRISP.text).toContain(r.addressClaim!.quote!);
    expect(r.addressClaim!.source).toMatchObject({ url: HARBOR_CRISP.url, provider: "claude", provenance: "live", retrievedAt: FETCHED_AT, publishedAt: PAGE_AGE });
    // What happens there, from one verified statement on the operator's page.
    expect(r.whatHappens?.text).toMatch(/bagging|case packing|crackers/i);
    expect(HARBOR_CRISP.text).toContain(r.whatHappens!.quote!);
    expect(r.whatHappens!.source?.url).toBe(HARBOR_CRISP.url);
    expect(r.askFor).toBe("Plant manager");
    expect(r.openingQuestion).toBe("Once the crackers are packed, how do they get into shipping cases?");
    // The bold phone is not repeated in the next action; it names the published switchboard.
    expect(r.facility.bestPhone?.display).toBe("(510) 555-0190");
    expect(r.nextAction).toBe("Site switchboard · Ask for the plant manager · dated Mar 1, 2026");
  });

  it("states the searches Claude actually ran and reads cited passages as verbatim documents", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const refined = ["Oakland cracker manufacturer bagging line", "Alameda bakery co-packer"];
    const fake = new FakeClaude(() => ({
      ...outcomeFor({ queries: refined } as WebResearchJob, [HARBOR_CRISP]),
      fetches: [{ url: "https://blocked.example/plant", ok: false, errorCode: "url_not_accessible" }],
      // Only the passages Claude cited from this result (not fetched): still verbatim text from the source.
      documents: [doc(HARBOR_CRISP, "cited")],
    }));
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
    expect(res.status).toBe("succeeded");
    expect(res.queries).toEqual(refined);
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.searchedSummary).toMatch(/^Searched 2 web queries in Oakland, CA; Alameda, CA \(e\.g\. “Oakland cracker manufacturer bagging line”, “Alameda bakery co-packer”\)\./);
    expect(v.searchedSummary).toContain("Read cited passages from 1 source (1 unreadable).");
    expect(v.results.map((r) => r.facility.name)).toEqual(["Harbor Crisp Bakery — Oakland site"]);
  });

  it("a genuine empty result (searches ran, nothing qualified) succeeds with 0 matches and names the searches", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const fake = new FakeClaude((job) => outcomeFor(job, [FRESNO_PLANT, BRAND_ONLY], { searchCount: 3 }));
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
    expect(res.status).toBe("succeeded");
    expect(res.resultCount).toBe(0);
    expect(res.statusReason).toBe("0 matches in East Bay waterfront.");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results).toEqual([]);
    expect(v.searchedSummary).toMatch(/^Searched 3 web queries in Oakland, CA/);
    expect(v.searchedSummary).toContain(`for ${fake.jobs[0].queries[0].replace(/ Oakland, CA$/, "")}`);
    expect(v.searchedSummary).toContain("Read 2 pages.");
    expect(v.searchedSummary).toContain("1 outside the territory");
    expect(v.searchedSummary).toContain("1 brand page without a site address");
    expect(v.searchedSummary).toContain("No facility inside East Bay waterfront showed comparable site evidence — 0 matches.");
    // Brand pages and outside sites never become facilities.
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities`)).toBe(0);
  });

  it("no search executed (thrown no_search) is a Retry, never '0 matches'", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const msg = "Claude finished without running a web search, so there is no live evidence to save — retry";
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, thrower(new ProviderError(msg, "no_search"))));
    expect(res.status).toBe("failed");
    expect(res.mode).toBe("saved");
    expect(res.error).toBe(msg);
    expect(res.queries).toEqual([]);
    expect(res.statusReason).toBe(`${msg}. No saved record matched yet.`);
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.status).toBe("failed");
    expect(v.searchedSummary).toMatch(/^Live web search failed: Claude finished without running a web search/);
    expect(`${res.statusReason} ${v.searchedSummary}`).not.toMatch(/0 matches/);
  });

  it("an outcome without a successful search saves nothing from it and is a Retry", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const fake = new FakeClaude((job) => ({
      ...outcomeFor(job, [HARBOR_CRISP], { searchCount: 0 }),
      searches: [{ query: job.queries[0], ok: false, errorCode: "unavailable", resultCount: 0 }],
    }));
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
    expect(res.status).toBe("failed");
    expect(res.resultCount).toBe(0);
    expect(res.statusReason).not.toMatch(/0 matches/);
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities`)).toBe(0);
  });

  it("tool errors and rate limits thrown before any result are a Retry (failed)", async () => {
    for (const e of [
      new ProviderError("Claude's web search was rate-limited — retry in a minute", "rate_limit"),
      new ProviderError("Claude's web searches failed (max_uses_exceeded) — retry", "bad_response"),
      new ProviderError("Claude is temporarily unavailable (529) — retry shortly", "network", 529),
    ]) {
      const db = tmpDb();
      const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
      const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, thrower(e)));
      expect(res.status, e.kind).toBe("failed");
      expect(res.error).toBe(e.message);
      expect(res.statusReason).toContain(e.message);
      expect(getSavedSearchView(db, res.savedSearchId!)!.status).toBe("failed");
      expect(res.statusReason).not.toMatch(/0 matches/);
    }
  });

  it("setup errors are Setup needed (pending) and saved records are still searched and saved", async () => {
    for (const e of [
      new ProviderError("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local", "auth", 401),
      new ProviderError("Web search is turned off for this Anthropic organization — an admin can enable it in the Claude Console (Settings → Capabilities)", "permission", 400),
    ]) {
      const db = tmpDb();
      ensureWorkspace(db);
      const input: DiscoveryInput = { query: "East Bay chocolate makers wrapping bars", kind: "plain" };
      const runId = createRun(db, { kind: "discovery", label: "Discover: chocolate", input });
      const res = await executeDiscovery(db, input, ctxFor(runId, thrower(e)));
      expect(res.status, e.kind).toBe("pending");
      expect(res.mode).toBe("saved");
      expect(res.error).toBe(e.message);
      expect(res.statusReason).toBe(`${e.message}. Saved records searched: 1 match.`);
      const v = getSavedSearchView(db, res.savedSearchId!)!;
      expect(v.status).toBe("pending");
      expect(v.provenance).toBe("saved");
      expect(v.searchedSummary).toMatch(/^Live web search needs setup: /);
      const tcho = v.results.find((r) => /TCHO/.test(r.facility.name))!;
      expect(tcho.provenance).toBe("saved");
      // Saved research stays readable with its original source and date.
      expect(tcho.addressClaim?.source?.url).toBe("https://tcho.com/pages/our-factory");
      expect(tcho.addressClaim?.quote).toContain("3100 San Pablo Avenue");
      expect(tcho.whatHappens?.source).not.toBeNull();
      expect(tcho.openingQuestion).toMatch(/\?$/);
    }
  });

  it("an interrupted job keeps its partial results (Retry); a retry replaces them in the same saved search", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const msg = "Claude rate limit reached — retry in a minute — partial results saved after 1 search";
    const partial = new FakeClaude((job) =>
      outcomeFor(job, [HARBOR_CRISP], { searchCount: 1, interruption: new ProviderError(msg, "rate_limit", 429), stopReason: null }),
    );
    const first = await executeDiscovery(db, CRACKERS, ctxFor(runId, partial));
    expect(first.status).toBe("failed");
    expect(first.mode).toBe("live");
    expect(first.statusReason).toBe(msg);
    expect(first.error).toBe(msg);
    expect(first.resultCount).toBe(1);
    const v1 = getSavedSearchView(db, first.savedSearchId!)!;
    expect(v1.status).toBe("failed");
    expect(v1.provenance).toBe("live");
    expect(v1.results.map((r) => r.facility.name)).toEqual(["Harbor Crisp Bakery — Oakland site"]);
    expect(v1.searchedSummary).toMatch(/^Live web search stopped early: /);
    expect(v1.searchedSummary).toContain("Searched 1 web query in Oakland, CA");
    expect(v1.searchedSummary).toContain("1 match so far (partial results).");
    const harborId = v1.results[0].facility.id;

    // Retry (same run): the finished job replaces the partial results; nothing is duplicated.
    const full = new FakeClaude((job) => outcomeFor(job, [HARBOR_CRISP, BAY_ROAST]));
    const second = await executeDiscovery(db, CRACKERS, ctxFor(runId, full));
    expect(second.status).toBe("succeeded");
    expect(second.savedSearchId).toBe(first.savedSearchId);
    expect(second.resultCount).toBe(2);
    expect(count(db, `SELECT COUNT(*) AS n FROM saved_searches WHERE run_id = ?`, runId)).toBe(1);
    expect(count(db, `SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`, first.savedSearchId)).toBe(2);
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities`)).toBe(2);
    const v2 = getSavedSearchView(db, second.savedSearchId!)!;
    expect(v2.status).toBe("succeeded");
    expect(v2.results.find((r) => r.facility.name.startsWith("Harbor"))!.facility.id).toBe(harborId);

    // A later retry that fails outright keeps the facilities found so far (stored records) and still says Retry.
    const evidenceBefore = count(db, `SELECT COUNT(*) AS n FROM evidence`);
    const third = await executeDiscovery(db, CRACKERS, ctxFor(runId, thrower(new ProviderError("Timed out waiting for Claude — retry", "timeout"))));
    expect(third.status).toBe("failed");
    expect(third.savedSearchId).toBe(first.savedSearchId);
    expect(third.resultCount).toBe(2);
    expect(third.statusReason).toBe("Timed out waiting for Claude — retry. Saved records searched: 2 matches.");
    expect(count(db, `SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`, first.savedSearchId)).toBe(2);
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities`)).toBe(2);
    expect(count(db, `SELECT COUNT(*) AS n FROM evidence`)).toBe(evidenceBefore);
  });

  it("an interruption that is a setup problem is Setup needed (pending), never Retry, and keeps the partial results", async () => {
    for (const stop of [
      new ProviderError("Anthropic billing problem — add credit or check the plan in the Claude Console", "permission", 402),
      new ProviderError("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local", "auth", 401),
    ]) {
      const db = tmpDb();
      const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
      const fake = new FakeClaude((job) => outcomeFor(job, [HARBOR_CRISP], { searchCount: 1, interruption: stop, stopReason: null }));
      const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
      expect(res.status, stop.kind).toBe("pending");
      expect(res.mode).toBe("live");
      expect(res.statusReason).toBe(stop.message);
      expect(res.error).toBe(stop.message);
      expect(res.resultCount).toBe(1);
      const v = getSavedSearchView(db, res.savedSearchId!)!;
      expect(v.status).toBe("pending");
      expect(v.provenance).toBe("live");
      expect(v.results.map((r) => r.facility.name)).toEqual(["Harbor Crisp Bakery — Oakland site"]);
      expect(v.searchedSummary).toMatch(/^Live web search needs setup: /);
      expect(v.searchedSummary).not.toMatch(/retry|0 matches/i);
    }
  });

  it("nothing qualified while searches or page reads were rate-limited / unavailable inside the 200: Retry with what was gathered, never '0 matches'", async () => {
    for (const [toolErrors, failedSearches, reason] of [
      [[{ tool: "web_search", code: "too_many_requests" }], [{ query: "cracker bakery Alameda, CA", ok: false, errorCode: "too_many_requests", resultCount: 0 }], /^1 web search was rate-limited — retry/],
      [[{ tool: "web_fetch", code: "unavailable" }, { tool: "web_fetch", code: "unavailable" }], [], /^2 page reads were temporarily unavailable — retry/],
    ] as const) {
      const db = tmpDb();
      const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
      const fake = new FakeClaude((job) =>
        outcomeFor(job, [FRESNO_PLANT, BRAND_ONLY], { failedSearches: [...failedSearches], toolErrors: toolErrors.map((e) => ({ ...e })) }),
      );
      const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
      expect(res.status).toBe("failed");
      expect(res.mode).toBe("live");
      expect(res.resultCount).toBe(0);
      expect(res.statusReason).toMatch(reason);
      expect(res.error).toBe(res.statusReason);
      const v = getSavedSearchView(db, res.savedSearchId!)!;
      expect(v.status).toBe("failed");
      expect(v.searchedSummary).toMatch(/^Live web search incomplete: /);
      expect(v.searchedSummary).toContain("Searched 2 web queries in Oakland, CA");
      expect(v.searchedSummary).toContain("No qualifying facility found yet.");
      expect(`${res.statusReason} ${v.searchedSummary}`).not.toMatch(/0 matches/);

      // Retry (same run): the finished search replaces it in the same saved search.
      const full = await executeDiscovery(db, CRACKERS, ctxFor(runId, new FakeClaude((job) => outcomeFor(job, [HARBOR_CRISP]))));
      expect(full.status).toBe("succeeded");
      expect(full.savedSearchId).toBe(res.savedSearchId);
      expect(full.resultCount).toBe(1);
    }
  });

  it("errors a retry cannot clear (no matches allowed, page not accessible) still end in a final '0 matches'", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const fake = new FakeClaude((job) =>
      outcomeFor(job, [FRESNO_PLANT, BRAND_ONLY], {
        failedSearches: [{ query: "cracker bakery Alameda, CA", ok: false, errorCode: "max_uses_exceeded", resultCount: 0 }],
        toolErrors: [
          { tool: "web_search", code: "max_uses_exceeded" },
          { tool: "web_fetch", code: "url_not_accessible" },
        ],
      }),
    );
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
    expect(res.status).toBe("succeeded");
    expect(res.statusReason).toBe("0 matches in East Bay waterfront.");
  });

  it("each cited line carries the date its own quote was retrieved, even when the page was stored earlier", async () => {
    const db = tmpDb();
    const SAVED_DATE = "2026-01-05T00:00:00.000Z";
    upsertSource(db, { url: HARBOR_CRISP.url, title: HARBOR_CRISP.title, provider: "saved", provenance: "saved", retrievedAt: SAVED_DATE });
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, new FakeClaude((job) => outcomeFor(job, [HARBOR_CRISP]))));
    const r = getSavedSearchView(db, res.savedSearchId!)!.results[0];
    // The source row keeps its first retrieval date; the claim says when its quote was read.
    expect(r.addressClaim!.source!.retrievedAt).toBe(SAVED_DATE);
    expect((r.addressClaim as { retrievedAt?: string | null }).retrievedAt).toBe(FETCHED_AT);
    expect((r.whatHappens as { retrievedAt?: string | null }).retrievedAt).toBe(FETCHED_AT);
    const addressEv = r.evidence.find((e) => e.field === "address")!;
    expect(addressEv).toMatchObject({ retrievedAt: FETCHED_AT, provenance: "live" });
    expect(addressEv.source!.retrievedAt).toBe(SAVED_DATE);
  });

  it("do-not-contact accounts are not presented as new matches; existing customers keep their owner", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const fake = new FakeClaude((job) => outcomeFor(job, [HARBOR_CRISP, BAY_ROAST]));
    expect((await executeDiscovery(db, CRACKERS, ctxFor(runId, fake))).resultCount).toBe(2);

    db.prepare(`UPDATE organizations SET dnc = 1, dnc_reason = 'Asked not to be called' WHERE name = 'Harbor Crisp Bakery'`).run();
    db.prepare(`UPDATE organizations SET crm_status = 'customer', account_owner = 'Jordan Rep' WHERE name = 'Bay Roast Crackers'`).run();
    const again = await executeDiscovery(db, CRACKERS, ctxFor(runId, fake));
    expect(again.status).toBe("succeeded");
    expect(again.resultCount).toBe(1);
    const v = getSavedSearchView(db, again.savedSearchId!)!;
    expect(v.results.map((r) => r.facility.name)).toEqual(["Bay Roast Crackers — Oakland site"]);
    expect(v.results[0].matchKind).toBe("existing_customer");
    expect(v.results[0].matchReason).toContain("Existing Formic customer — account owner Jordan Rep");
    expect(v.searchedSummary).toContain("1 facility of a do-not-contact account");
    expect(v.searchedSummary).toMatch(/1 match \(1 existing Formic customer\)\.$/);

    // With only the do-not-contact site found, the finished search reports 0 new matches.
    const dncOnly = new FakeClaude((job) => outcomeFor(job, [HARBOR_CRISP]));
    db.prepare(`UPDATE organizations SET crm_status = 'unknown', account_owner = NULL, dnc = 1 WHERE name = 'Bay Roast Crackers'`).run();
    const third = await executeDiscovery(db, CRACKERS, ctxFor(runId, dncOnly));
    expect(third.status).toBe("succeeded");
    expect(third.resultCount).toBe(0);
    expect(getSavedSearchView(db, third.savedSearchId!)!.searchedSummary).toContain("2 facilities of do-not-contact accounts");
  });

  it("a facility found from two seeds keeps one record and two separate reasons", async () => {
    const db = tmpDb();
    const fake = new FakeClaude((job) => outcomeFor(job, [SHORELINE]));
    const runA = createRun(db, { kind: "discovery", label: "Discover: crackers", input: CRACKERS });
    const a = await executeDiscovery(db, CRACKERS, ctxFor(runA, fake));
    const runB = createRun(db, { kind: "discovery", label: "Discover: kitting", input: KITTING });
    const b = await executeDiscovery(db, KITTING, ctxFor(runB, fake));
    expect(a.resultCount).toBe(1);
    expect(b.resultCount).toBe(1);
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities`)).toBe(1);
    const va = getSavedSearchView(db, a.savedSearchId!)!;
    const vb = getSavedSearchView(db, b.savedSearchId!)!;
    expect(va.results[0].facility.id).toBe(vb.results[0].facility.id);
    expect(va.results[0].matchReason).not.toBe(vb.results[0].matchReason);
    expect(va.results[0].sharedWorkflow).toBe("Bagged dry product into shipping cases");
    expect(vb.results[0].sharedWorkflow).toBe("Recurring variety-pack assembly");
    // One question per site in every search, Calls and the facility page (docs/pilot/IMPLEMENTATION_PLAN.md decision 6,
    // questions.chooseQuestion): a question about a confirmed step, the same in both searches.
    expect(va.results[0].openingQuestion).toBe("Once the crackers are packed, how do they get into shipping cases?");
    expect(vb.results[0].openingQuestion).toBe(va.results[0].openingQuestion);
    expect(va.results[0].alsoIn.map((x) => x.searchId)).toEqual([b.savedSearchId]);
    const reasons = matchReasonsForFacility(db, va.results[0].facility.id);
    expect(reasons.map((r) => r.searchId).sort()).toEqual([a.savedSearchId, b.savedSearchId].sort());
  });

  it("no research provider: saved records searched, live search pending on ANTHROPIC_API_KEY", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const res = await executeDiscovery(db, CRACKERS, ctxFor(runId, null));
    expect(res.status).toBe("pending");
    expect(res.mode).toBe("saved");
    expect(res.statusReason).toBe("Live web search pending — ANTHROPIC_API_KEY not configured. No saved records inside East Bay waterfront to search yet.");
    expect(res.statusReason).not.toMatch(/brave|0 matches/i);
  });
});
