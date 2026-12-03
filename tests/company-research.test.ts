/**
 * Named-company research (R2b) with an in-test research provider (inline search results and pages run through the
 * fixture search/fetch flow, reported as live Claude research), the real extraction / taxonomy / territory modules,
 * and temp databases. No network.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { createRun } from "@/lib/batch/runs";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { BriefSelectionError, executeCompanyResearch, getBriefView, selectBriefSite, briefSummariesForFacility } from "@/lib/research/company";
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
import type { ResearchContext } from "@/lib/research/context";
import type { CompanyResearchInput } from "@/lib/types";
import { FIRST_BATCH } from "@/lib/batch/definitions";

const NOW = new Date("2026-11-18T18:00:00.000Z");

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

interface InlinePage {
  url: string;
  title: string;
  text: string;
  publishedAt?: string | null;
}

class InlineProvider implements SearchProvider {
  readonly name = "fixture" as const;
  readonly queries: string[] = [];
  constructor(
    private pages: InlinePage[],
    private fail?: ProviderError,
  ) {}
  async search(query: string): Promise<SearchHit[]> {
    this.queries.push(query);
    if (this.fail) throw this.fail;
    return this.pages.map((p, i) => ({
      url: p.url,
      title: p.title,
      snippet: p.text.split("\n")[1] ?? "",
      extraSnippets: [],
      pageAge: p.publishedAt ?? null,
      age: null,
      rank: i + 1,
      query,
    }));
  }
}

class InlineFetcher implements PageFetcher {
  readonly name = "fixture" as const;
  readonly fetched: string[] = [];
  constructor(private pages: InlinePage[], private empty: string[] = []) {}
  async fetch(url: string): Promise<FetchedPage> {
    this.fetched.push(url);
    if (this.empty.includes(url)) {
      return { url, finalUrl: url, title: null, text: "", contentType: "application/pdf", fetchedAt: NOW.toISOString(), publishedAt: null };
    }
    const p = this.pages.find((x) => x.url === url);
    if (!p) throw new ProviderError(`HTTP 404 for ${url}`, "bad_response", 404);
    return { url, finalUrl: url, title: p.title, text: p.text, contentType: "text/html", fetchedAt: NOW.toISOString(), publishedAt: p.publishedAt ?? null };
  }
}

const ACME_PAGES: InlinePage[] = [
  {
    url: "https://acmesnacks.example/contact",
    title: "Contact | Acme Snacks",
    publishedAt: "2026-05-01T00:00:00.000Z",
    text: [
      "Acme Snacks",
      "Our production plant bakes crackers and pretzels for grocery stores.",
      "Finished crackers are bagged and packed into shipping cases.",
      "Plant: 100 Industrial Way, Sacramento, CA 95811",
      "Main office: (916) 555-0110",
      "Fax: (916) 555-0111",
    ].join("\n"),
  },
  {
    url: "https://acmesnacks.example/team",
    title: "Team | Acme Snacks",
    text: ["Acme Snacks leadership", "Jane Doe, Plant Manager", "Direct: (916) 555-0112"].join("\n"),
  },
  {
    url: "https://acmesnacks.example/about",
    title: "About | Acme Snacks",
    text: ["About Acme Snacks", "Acme Snacks runs custom kitting for variety packs across its network of warehouses."].join("\n"),
  },
  {
    url: "https://acmesnacks.example/reno",
    title: "Reno distribution center | Acme Snacks",
    text: ["Acme Snacks distribution center", "Our distribution center ships cases to retailers across the West.", "200 Logistics Drive, Reno, NV 89502"].join("\n"),
  },
  {
    url: "https://bay-grocer.example/stores",
    title: "Store locator | Bay Grocer",
    text: ["Bay Grocer stores", "Find Acme Snacks crackers at our Market Street store.", "50 Market Street, San Francisco, CA 94105"].join("\n"),
  },
];
const SEED_PDF = "https://filings.example/acme-expansion.pdf";

/** The fixture search/fetch flow over inline pages, reported as live Claude research (live provenance). */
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

function live(provider: SearchProvider, fetcher: PageFetcher): WebResearchProvider {
  return new LiveResearch(provider, fetcher);
}

function ctx(runId: string, research: WebResearchProvider | null, logs: string[] = []): ResearchContext {
  return { runId, research, geocoder: null, territory: DEFAULT_TERRITORY, now: NOW, log: (m) => logs.push(m) };
}

function count(db: DB, sql: string, ...params: unknown[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n;
}

async function researchAcme(db: DB, input: CompanyResearchInput = { query: "Acme Snacks", hints: { seedUrls: [SEED_PDF] } }) {
  const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input });
  const provider = new InlineProvider(ACME_PAGES);
  const fetcher = new InlineFetcher(ACME_PAGES, [SEED_PDF]);
  const logs: string[] = [];
  const res = await executeCompanyResearch(db, input, ctx(runId, live(provider, fetcher), logs));
  return { runId, res, provider, fetcher, logs };
}

describe("executeCompanyResearch — live research with inline pages", () => {
  it("builds the queries, records every source and asks Nick to pick between two sites", async () => {
    const db = tmpDb();
    const { res, provider, fetcher, logs } = await researchAcme(db);
    expect(res.mode).toBe("live");
    expect(res.queries).toEqual([
      '"Acme Snacks"',
      "Acme Snacks manufacturing facility",
      "Acme Snacks locations plants address",
      'Acme Snacks co-packer OR "manufactured by"',
      "Acme Snacks packaging OR operations manager",
    ]);
    expect(provider.queries).toEqual(res.queries);
    expect(fetcher.fetched[0]).toBe(SEED_PDF); // seed URLs are read first
    expect(res.sources.find((s) => s.role === "seed")).toBeTruthy();
    expect(logs.some((l) => l.includes("No readable text"))).toBe(true);
    expect(count(db, `SELECT COUNT(*) AS n FROM sources WHERE provider = 'claude' AND provenance = 'live'`)).toBeGreaterThanOrEqual(ACME_PAGES.length);
    // The unreadable seed PDF is recorded as a seed source; the run says how many pages could not be read.
    const seed = db.prepare(`SELECT provider, provenance FROM sources WHERE url = ?`).get(SEED_PDF) as { provider: string; provenance: string };
    expect(seed).toEqual({ provider: "claude", provenance: "live" });
    expect(res.statusReason).toContain("1 page could not be read");

    expect(res.status).toBe("needs_selection");
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.status).toBe("needs_site_selection");
    expect(brief.provenance).toBe("live");
    expect(brief.candidates.map((c) => c.city).sort()).toEqual(["Reno", "Sacramento"]);
    expect(brief.content.headline).toBe("Acme Snacks: 2 possible sites — select the plant to brief");
    expect(res.statusReason).toContain("2 sites match");
  });

  it("only attributes addresses to the company from its own pages (a store locator does not create a plant)", async () => {
    const db = tmpDb();
    await researchAcme(db);
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities WHERE city = 'San Francisco'`)).toBe(0);
    const plant = db.prepare(`SELECT * FROM facilities WHERE city = 'Sacramento'`).get() as Record<string, unknown>;
    expect(plant.name).toBe("Acme Snacks — Sacramento site");
    expect(plant.facility_type).toBe("production_plant");
    expect(plant.provenance).toBe("live");
    expect(plant.territory_status).toBe("outside");
    expect(plant.first_researched_at).toBe(NOW.toISOString());
  });

  it("scopes tags: same-page facts are published at the site; company-wide claims stay hypotheses at sites", async () => {
    const db = tmpDb();
    await researchAcme(db);
    const plantId = (db.prepare(`SELECT id FROM facilities WHERE city = 'Sacramento'`).get() as { id: string }).id;
    const tags = db.prepare(`SELECT kind, value, status FROM facility_tags WHERE facility_id = ?`).all(plantId) as { kind: string; value: string; status: string }[];
    expect(tags.find((t) => t.value === "crackers")?.status).toBe("published");
    expect(tags.find((t) => t.value === "case packing")?.status).toBe("published");
    expect(tags.find((t) => t.value === "kitting")?.status).toBe("hypothesis");
    const orgKitting = db
      .prepare(`SELECT status, quote FROM evidence WHERE subject_type = 'organization' AND field = 'work_step' AND value = 'kitting'`)
      .get() as { status: string; quote: string };
    expect(orgKitting.status).toBe("published");
    expect(orgKitting.quote).toContain("custom kitting");
    const ev = db.prepare(`SELECT * FROM evidence WHERE subject_id = ? AND field = 'address'`).get(plantId) as Record<string, unknown>;
    expect(ev.status).toBe("published");
    expect(ev.observed_at).toBe("2026-05-01T00:00:00.000Z"); // the page's own date, not the fetch time
    expect(String(ev.quote)).toContain("100 Industrial Way");
  });

  it("phones become routes (never faxes); a person gets a route only from a number printed next to them", async () => {
    const db = tmpDb();
    await researchAcme(db);
    expect(count(db, `SELECT COUNT(*) AS n FROM contact_routes r JOIN phone_numbers p ON p.id = r.phone_id WHERE p.e164 = '+19165550111'`)).toBe(0);
    const main = db
      .prepare(`SELECT r.route_type, r.contact_id FROM contact_routes r JOIN phone_numbers p ON p.id = r.phone_id WHERE p.e164 = '+19165550110'`)
      .get() as { route_type: string; contact_id: string | null };
    expect(main.route_type).toBe("facility_switchboard");
    expect(main.contact_id).toBeNull();
    const jane = db.prepare(`SELECT id, facility_id, title, provenance FROM contacts WHERE full_name = 'Jane Doe'`).get() as {
      id: string;
      facility_id: string | null;
      title: string;
    };
    expect(jane.title).toMatch(/Plant Manager/i);
    // The team page names no site: Jane is an organization-level contact until a site is chosen.
    expect(jane.facility_id).toBeNull();
    expect(count(db, `SELECT COUNT(*) AS n FROM contact_routes WHERE contact_id = ?`, jane.id)).toBe(0);
  });

  it("selecting a site completes the brief, records the choice on the run and marks a needs_selection run succeeded", async () => {
    const db = tmpDb();
    const { runId, res } = await researchAcme(db);
    db.prepare(`UPDATE runs SET status = 'needs_selection' WHERE id = ?`).run(runId);
    const plantId = (db.prepare(`SELECT id FROM facilities WHERE city = 'Sacramento'`).get() as { id: string }).id;

    expect(() => selectBriefSite(db, res.briefId!, "fac_not_a_candidate")).toThrow(BriefSelectionError);
    try {
      selectBriefSite(db, "brief_missing", plantId);
    } catch (e) {
      expect((e as BriefSelectionError).status).toBe(404);
    }

    const view = selectBriefSite(db, res.briefId!, plantId);
    expect(view.status).toBe("ready");
    expect(view.facilityId).toBe(plantId);
    expect(view.content.headline).toBe("Sacramento, CA cracker plant operated by Acme Snacks");
    expect(view.content.whoKnowsTheWork.bestRoute?.summary).toBe("Facility switchboard (916) 555-0110 · dated May 1, 2026");
    expect(view.content.worthDiscussing.workSteps.some((w) => /Kitting\? — stated company-wide/.test(w.text))).toBe(true);
    expect(view.content.keyUnknown).toBeTruthy();
    const run = db.prepare(`SELECT status, input_json FROM runs WHERE id = ?`).get(runId) as { status: string; input_json: string };
    expect(run.status).toBe("succeeded");
    expect(JSON.parse(run.input_json).selectedFacilityId).toBe(plantId);
    expect(briefSummariesForFacility(db, plantId).map((b) => b.id)).toContain(res.briefId);

    // A retry with the stored choice researches the same plant and updates the same brief.
    const input = JSON.parse(run.input_json) as CompanyResearchInput;
    const again = await executeCompanyResearch(db, input, ctx(runId, live(new InlineProvider(ACME_PAGES), new InlineFetcher(ACME_PAGES, [SEED_PDF]))));
    expect(again.status).toBe("succeeded");
    expect(again.briefId).toBe(res.briefId);
    expect(count(db, `SELECT COUNT(*) AS n FROM briefs`)).toBe(1);
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities`)).toBe(2);
  });

  it("selecting a site holds the write lock only for the few writes that save it (Turso ends long write transactions)", async () => {
    const db = tmpDb();
    const { runId, res } = await researchAcme(db);
    db.prepare(`UPDATE runs SET status = 'needs_selection' WHERE id = ?`).run(runId);
    const plantId = (db.prepare(`SELECT id FROM facilities WHERE city = 'Sacramento'`).get() as { id: string }).id;

    // Track our own transaction depth and the statements each top-level transaction prepares.
    let depth = 0;
    const topLevel: { origin: string; statements: number }[] = [];
    let reviewNested = false;
    const origTx = db.transaction.bind(db);
    const origPrepare = db.prepare.bind(db);
    (db as unknown as { transaction: unknown }).transaction = (fn: (...a: unknown[]) => unknown) =>
      origTx(function (this: unknown, ...a: unknown[]) {
        const stack = new Error().stack ?? "";
        // The review's own passes nest inside the review's transaction; inside any other transaction is the bug.
        if (/revalidateWorkspace/.test(stack) && depth > 0 && topLevel[topLevel.length - 1].origin !== "review") reviewNested = true;
        if (depth === 0) topLevel.push({ origin: /revalidateWorkspace/.test(stack) ? "review" : "other", statements: 0 });
        depth++;
        try {
          return fn.apply(this, a);
        } finally {
          depth--;
        }
      });
    (db as unknown as { prepare: unknown }).prepare = (sql: string) => {
      if (depth > 0) topLevel[topLevel.length - 1].statements++;
      return origPrepare(sql);
    };

    const view = selectBriefSite(db, res.briefId!, plantId);
    expect(view.status).toBe("ready");
    expect(view.facilityId).toBe(plantId);
    // The credibility review runs after the choice is committed, never nested inside its write transaction.
    expect(reviewNested).toBe(false);
    expect(topLevel.some((t) => t.origin === "review")).toBe(true);
    // Every other write transaction is short: no brief build or review inside it.
    const longest = Math.max(...topLevel.filter((t) => t.origin === "other").map((t) => t.statements));
    expect(longest).toBeLessThan(25);
    const run = db.prepare(`SELECT status, input_json FROM runs WHERE id = ?`).get(runId) as { status: string; input_json: string };
    expect(run.status).toBe("succeeded");
    expect(JSON.parse(run.input_json).selectedFacilityId).toBe(plantId);
  });

  it("a site choice is still saved when marking the run ready fails afterwards (the batch pass repairs the run)", async () => {
    const db = tmpDb();
    const { runId, res } = await researchAcme(db);
    db.prepare(`UPDATE runs SET status = 'needs_selection' WHERE id = ?`).run(runId);
    const plantId = (db.prepare(`SELECT id FROM facilities WHERE city = 'Sacramento'`).get() as { id: string }).id;
    db.exec(
      `CREATE TRIGGER fail_run_ready BEFORE UPDATE OF status ON runs WHEN NEW.status = 'succeeded'
       BEGIN SELECT RAISE(ABORT, 'simulated failure after the choice was saved'); END;`,
    );
    const errors: unknown[][] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => void errors.push(a);
    try {
      const view = selectBriefSite(db, res.briefId!, plantId);
      expect(view.status).toBe("ready");
      expect(view.facilityId).toBe(plantId);
    } finally {
      console.error = orig;
    }
    expect(errors.some((a) => String(a[0]).includes("[select-site]"))).toBe(true);
    const run = db.prepare(`SELECT status, input_json FROM runs WHERE id = ?`).get(runId) as { status: string; input_json: string };
    expect(run.status).toBe("needs_selection");
    expect(JSON.parse(run.input_json).selectedFacilityId).toBe(plantId);
  });

  it("a candidate site that is no longer saved is a 400, not a server error", async () => {
    const db = tmpDb();
    const { res } = await researchAcme(db);
    const brief = db.prepare(`SELECT candidates_json FROM briefs WHERE id = ?`).get(res.briefId!) as { candidates_json: string };
    const ids = JSON.parse(brief.candidates_json) as string[];
    db.prepare(`UPDATE briefs SET candidates_json = ? WHERE id = ?`).run(JSON.stringify([...ids, "fac_gone"]), res.briefId!);
    let err: unknown = null;
    try {
      selectBriefSite(db, res.briefId!, "fac_gone");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(BriefSelectionError);
    expect((err as BriefSelectionError).status).toBe(400);
  });

  it("the batch lead's expected city selects the site without asking", async () => {
    const db = tmpDb();
    const { res } = await researchAcme(db, { query: "Acme Snacks", hints: { expectedCity: "Reno", expectedState: "NV" } });
    expect(res.status).toBe("succeeded");
    expect(res.statusReason).toContain("Selected by batch lead: Reno, NV");
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.city).toBe("Reno");
    expect(brief.content.site.facilityType).toBe("distribution_center");
    expect(brief.content.whoKnowsTheWork.targetRoles[0]).toBe("Fulfillment/warehouse operations lead");
  });

  it("a domain query resolves the company by its website", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "company_research", label: "Research: acmesnacks.example", input: { query: "acmesnacks.example" } });
    const res = await executeCompanyResearch(db, { query: "acmesnacks.example" }, ctx(runId, live(new InlineProvider(ACME_PAGES), new InlineFetcher(ACME_PAGES))));
    expect(res.briefId).toBeTruthy();
    const org = db.prepare(`SELECT id, domain FROM organizations WHERE domain = 'acmesnacks.example'`).get() as { id: string };
    expect(org).toBeTruthy();
    expect(count(db, `SELECT COUNT(*) AS n FROM facilities WHERE operator_org_id = ?`, org.id)).toBeGreaterThanOrEqual(1);
  });

  it("no facility address found: a draft brief and a partial run", async () => {
    const db = tmpDb();
    const pages = [ACME_PAGES[2]];
    const runId = createRun(db, { kind: "company_research", label: "Research", input: { query: "Acme Snacks" } });
    const res = await executeCompanyResearch(db, { query: "Acme Snacks" }, ctx(runId, live(new InlineProvider(pages), new InlineFetcher(pages))));
    expect(res.status).toBe("partial");
    expect(res.statusReason).toContain("No operating facility address found");
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.status).toBe("draft");
    expect(brief.facilityId).toBeNull();
    expect(res.sufficientForDiscovery).toBe(true); // company-level kitting is published evidence
  });
});

describe("provider failures keep saved work", () => {
  it("setup problems are Setup needed (pending); transient failures are Retry (failed); messages are the provider's own", async () => {
    const db = tmpDb();
    const offline = "Web search is turned off for this Anthropic organization — an admin can enable it in the Claude Console (Settings → Capabilities)";
    const cases: [ProviderError, "pending" | "failed", string][] = [
      [new ProviderError("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local", "auth", 401), "pending", "Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local"],
      [new ProviderError(offline, "permission", 400), "pending", offline],
      [new ProviderError("Claude rate limit reached — retry in a minute", "rate_limit", 429), "failed", "Claude rate limit reached — retry in a minute"],
      [new ProviderError("Couldn't reach the Anthropic API — check the connection, then retry", "network"), "failed", "Couldn't reach the Anthropic API — check the connection, then retry"],
      [new ProviderError("", "rate_limit", 429), "failed", "Claude rate limit reached — retry in a minute"], // bare error: plain wording
    ];
    for (const [err, status, msg] of cases) {
      const runId = createRun(db, { kind: "company_research", label: "Research", input: { query: "Acme Snacks" } });
      const res = await executeCompanyResearch(db, { query: "Acme Snacks" }, ctx(runId, live(new InlineProvider([], err), new InlineFetcher([]))));
      expect(res.status).toBe(status);
      expect(res.error).toBe(msg);
      expect(res.statusReason).toBe(`${msg}. No saved research for this company yet.`);
      expect(res.briefId).toBeNull();
      expect(JSON.stringify(res)).not.toMatch(/brave/i);
    }
  });

  it("a failed live run keeps the saved brief attached, labeled with its original date", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const def = FIRST_BATCH.find((d) => d.slot === 1)!;
    const runId = createRun(db, { kind: "company_research", label: def.label, input: def.input });
    const res = await executeCompanyResearch(
      db,
      def.input as CompanyResearchInput,
      ctx(runId, live(new InlineProvider([], new ProviderError("Claude rate limit reached — retry in a minute", "rate_limit", 429)), new InlineFetcher([]))),
    );
    expect(res.status).toBe("failed");
    expect(res.mode).toBe("saved");
    expect(res.statusReason).toMatch(/^Claude rate limit reached — retry in a minute\. Showing saved research from Nov 18, 2026\./);
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.provenance).toBe("saved");
    expect(brief.city).toBe("Reno");
    expect(res.sufficientForDiscovery).toBe(true);
  });

  it("without a research provider the saved brief is shown and live research waits for ANTHROPIC_API_KEY", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const def = FIRST_BATCH.find((d) => d.slot === 1)!;
    const runId = createRun(db, { kind: "company_research", label: def.label, input: def.input });
    const res = await executeCompanyResearch(db, def.input as CompanyResearchInput, ctx(runId, null));
    expect(res).toMatchObject({ status: "pending", mode: "saved", queries: [] });
    expect(res.error).toBeUndefined();
    expect(res.statusReason).toMatch(/^Live research needs ANTHROPIC_API_KEY \(Claude web search\)\. Showing saved research from Nov 18, 2026\./);
    expect(getBriefView(db, res.briefId!)!.provenance).toBe("saved");
  });
});
