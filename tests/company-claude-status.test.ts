/**
 * Company research with Claude as the live research provider (A1): status mapping (Setup needed / Retry / done),
 * partial results on an interrupted job, idempotent retries, and the recorded setup problem shown in provider status.
 *
 * Claude is replaced by a fake WebResearchProvider that returns what the real provider returns (search records,
 * results with cited passages, fetched documents, tool errors inside a 200, interruptions) or throws ProviderErrors.
 * Runs go through the real run executor (getResearchProvider is the only mock). Temp databases; no network; the only
 * key value used is "test-key".
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const h = vi.hoisted(() => ({
  research: null as null | import("@/lib/research/types").WebResearchProvider,
  db: null as unknown,
}));
vi.mock("@/lib/research/providers", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/research/providers")>();
  return { ...real, getResearchProvider: () => h.research };
});
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));

import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { awaitRunsIdle, createRun, executeRun, getRunDetail, getRunView, retryRun, trackSetupProblems } from "@/lib/batch/runs";
import { workspaceView } from "@/lib/batch/views";
import { providerStatusFor, SETUP_ERROR_KEY } from "@/lib/batch/setupStatus";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { executeCompanyResearch, getBriefView } from "@/lib/research/company";
import { ProviderError, type WebResearchJob, type WebResearchOutcome, type WebResearchProvider } from "@/lib/research/types";
import type { ResearchContext } from "@/lib/research/context";
import type { CompanyResearchInput } from "@/lib/types";
import type { ProviderStatus } from "@/lib/api-types";
import * as providersRoute from "@/app/api/settings/providers/route";

const NOW = new Date("2026-11-19T17:00:00.000Z");
const FETCHED_AT = "2026-11-19T17:00:05.000Z";
const PAGE_DATE = "2026-05-01T00:00:00.000Z";
const NEWS_DATE = "2026-03-02T00:00:00.000Z";
const CONTACT = "https://acmesnacks.example/contact";
const CAREERS = "https://acmesnacks.example/careers";
const NEWS = "https://news.example/acme-snacks-expands";
const ACME: CompanyResearchInput = { query: "Acme Snacks" };
const MARYS = FIRST_BATCH.find((d) => d.slot === 1)!;

const CONTACT_TEXT = [
  "Acme Snacks",
  "Our production plant bakes crackers and pretzels for grocery stores.",
  "Finished crackers are bagged and packed into shipping cases.",
  "Plant: 100 Industrial Way, Sacramento, CA 95811",
  "Main office: (916) 555-0110",
].join("\n");
const ADDRESS_PASSAGE = "Plant: 100 Industrial Way, Sacramento, CA 95811";
const NEWS_PASSAGE = "Acme Snacks bakes crackers at its Sacramento plant.";

const REJECTED = "Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local";
const SEARCH_OFF = "Web search is turned off for this Anthropic organization — an admin can enable it in the Claude Console (Settings → Capabilities)";
const RATE_LIMIT = "Claude rate limit reached — retry in a minute";
const NO_SEARCH = "Claude finished without running a web search, so there is no live evidence to save — retry";
const INTERRUPTED = "Claude rate limit reached — retry in a minute — partial results saved after 2 searches";

/** What ClaudeWebResearch returns for a cited search + fetch of the Acme contact page (see claude.ts). */
function claudeOutcome(o: Partial<WebResearchOutcome> = {}): WebResearchOutcome {
  return {
    provider: "claude",
    model: "claude-opus-5-5",
    searches: [
      { query: '"Acme Snacks"', ok: true, errorCode: null, resultCount: 2 },
      { query: "Acme Snacks Sacramento plant address", ok: true, errorCode: null, resultCount: 1 },
      { query: "Acme Snacks co-packer", ok: false, errorCode: "unavailable", resultCount: 0 }, // tool error inside HTTP 200
    ],
    fetches: [
      { url: CONTACT, ok: true, errorCode: null },
      { url: CAREERS, ok: false, errorCode: "url_not_accessible" },
    ],
    hits: [
      { url: CONTACT, title: "Contact | Acme Snacks", snippet: ADDRESS_PASSAGE, extraSnippets: [], pageAge: PAGE_DATE, age: "May 1, 2026", rank: 1, query: '"Acme Snacks"' },
      { url: NEWS, title: "Acme Snacks expands", snippet: NEWS_PASSAGE, extraSnippets: [], pageAge: NEWS_DATE, age: "March 2, 2026", rank: 2, query: '"Acme Snacks"' },
      {
        url: CONTACT,
        title: "Contact | Acme Snacks",
        snippet: ADDRESS_PASSAGE,
        extraSnippets: [],
        pageAge: PAGE_DATE,
        age: "May 1, 2026",
        rank: 1,
        query: "Acme Snacks Sacramento plant address",
      },
    ],
    documents: [
      { url: CONTACT, finalUrl: CONTACT, title: "Contact | Acme Snacks", text: CONTACT_TEXT, contentType: "text/plain", fetchedAt: FETCHED_AT, publishedAt: PAGE_DATE, origin: "fetched" },
      { url: NEWS, finalUrl: NEWS, title: "Acme Snacks expands", text: NEWS_PASSAGE, contentType: "text/plain", fetchedAt: NOW.toISOString(), publishedAt: NEWS_DATE, origin: "cited" },
    ],
    claims: [{ text: "Acme Snacks bakes crackers in Sacramento.", citations: [{ url: NEWS, title: "Acme Snacks expands", citedText: NEWS_PASSAGE, kind: "web_search_result_location" }] }],
    toolErrors: [
      { tool: "web_search", code: "unavailable" },
      { tool: "web_fetch", code: "url_not_accessible" },
    ],
    interruption: null,
    stopReason: "end_turn",
    requests: 2,
    usage: { inputTokens: 1000, outputTokens: 200, webSearchRequests: 3, webFetchRequests: 2 },
    ...o,
  };
}

/** Stands in for ClaudeWebResearch: returns the scripted outcome or throws the scripted ProviderError. */
class FakeClaude implements WebResearchProvider {
  readonly name = "claude" as const;
  readonly label = "Claude web search · claude-opus-5-5";
  readonly jobs: WebResearchJob[] = [];
  constructor(private next: () => WebResearchOutcome | ProviderError) {}
  async research(job: WebResearchJob): Promise<WebResearchOutcome> {
    this.jobs.push(job);
    const r = this.next();
    if (r instanceof ProviderError) throw r;
    return r;
  }
}

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

function ctx(runId: string, research: WebResearchProvider | null): ResearchContext {
  return { runId, research, geocoder: null, territory: DEFAULT_TERRITORY, now: NOW, log: () => {} };
}

function n(db: DB, sql: string, ...p: unknown[]): number {
  return (db.prepare(sql).get(...p) as { n: number }).n;
}

const COUNTED = ["briefs", "facilities", "evidence", "sources", "run_sources", "organizations", "phone_numbers", "contact_routes", "facility_tags"];
function counts(db: DB): Record<string, number> {
  return Object.fromEntries(COUNTED.map((t) => [t, n(db, `SELECT COUNT(*) AS n FROM ${t}`)]));
}

const ENV_KEYS = ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "SEARCH_PROVIDER", "GEOCODER"] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
beforeAll(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.ANTHROPIC_API_KEY = "test-key"; // Claude configured; the provider itself is the fake above
  delete process.env.ANTHROPIC_MODEL;
  delete process.env.SEARCH_PROVIDER;
  process.env.GEOCODER = "none";
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});
beforeEach(() => {
  h.research = null;
  h.db = null;
});

async function providersRouteStatus(db: DB): Promise<ProviderStatus> {
  h.db = db;
  const res = await providersRoute.GET(new Request("http://localhost/api/settings/providers"), { params: Promise.resolve({}) });
  expect(res.status).toBe(200);
  const text = await res.text();
  expect(text).not.toContain("test-key");
  return JSON.parse(text) as ProviderStatus;
}

describe("Claude research succeeds with cited search results", () => {
  it("builds the brief from verbatim sources with dates, records executed queries and every source", async () => {
    const db = tmpDb();
    const fake = new FakeClaude(() => claudeOutcome());
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: { query: "Acme Snacks", hints: { seedUrls: [CONTACT] } } });
    const res = await executeCompanyResearch(db, { query: "Acme Snacks", hints: { seedUrls: [CONTACT] } }, ctx(runId, fake));

    // One research job, with the company task, planned queries, seeds and per-job limits.
    expect(fake.jobs).toHaveLength(1);
    const job = fake.jobs[0];
    expect(job).toMatchObject({ kind: "company", seedUrls: [CONTACT], excludeDomains: [], location: null, maxSearches: 8, maxFetches: 10 });
    expect(job.task).toContain("Research “Acme Snacks”");
    expect(job.task).toContain("what does this company actually do at its facilities?");
    expect(job.queries[0]).toBe('"Acme Snacks"');
    expect(job.selectPages?.([])).toEqual([CONTACT]); // fixture picker: seeds first

    expect(res).toMatchObject({ status: "succeeded", mode: "live" });
    expect(res.queries).toEqual(['"Acme Snacks"', "Acme Snacks Sacramento plant address", "Acme Snacks co-packer"]); // executed, not planned
    expect(res.statusReason).toBe("1 page could not be read."); // the careers page fetch failed inside a 200

    // Sources: Claude as provider, live provenance, the page's own date and the fetch time, cited passages as snippet.
    const contact = db.prepare(`SELECT * FROM sources WHERE url = ?`).get(CONTACT) as Record<string, unknown>;
    expect(contact).toMatchObject({ provider: "claude", provenance: "live", published_at: PAGE_DATE, retrieved_at: FETCHED_AT, snippet: ADDRESS_PASSAGE });
    const news = db.prepare(`SELECT * FROM sources WHERE url = ?`).get(NEWS) as Record<string, unknown>;
    expect(news).toMatchObject({ provider: "claude", provenance: "live", published_at: NEWS_DATE });
    const roles = new Map(res.sources.map((s) => [s.sourceId, s.role]));
    expect(roles.get(contact.id as string)).toBe("seed");
    expect(roles.get(news.id as string)).toBe("fetched");
    expect(n(db, `SELECT COUNT(*) AS n FROM sources WHERE url = ?`, CAREERS)).toBe(0); // unread non-seed page: not a source

    // Facts come from the verbatim document with exact quotes and the page's own date.
    const plant = db.prepare(`SELECT * FROM facilities WHERE city = 'Sacramento'`).get() as Record<string, unknown>;
    expect(plant).toMatchObject({ provenance: "live", facility_type: "production_plant", address_line: "100 Industrial Way" });
    const addr = db.prepare(`SELECT * FROM evidence WHERE subject_id = ? AND field = 'address'`).get(plant.id) as Record<string, unknown>;
    expect(addr).toMatchObject({ status: "published", provenance: "live", observed_at: PAGE_DATE, source_id: contact.id });
    expect(CONTACT_TEXT).toContain(String(addr.quote));
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.provenance).toBe("live");
    expect(brief.facilityId).toBe(plant.id);
    expect(brief.evidence.some((e) => e.source?.url === CONTACT)).toBe(true);
    expect(res.sufficientForDiscovery).toBe(true);
  });

  it("through the run executor: run queries, sources and provider are recorded; the setup problem record is cleared", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)`).run(
      SETUP_ERROR_KEY,
      JSON.stringify({ message: "old problem", at: NOW.toISOString(), config: null }),
      NOW.toISOString(),
    );
    h.research = new FakeClaude(() => claudeOutcome());
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME });
    const v = await executeRun(db, runId, { now: NOW });
    expect(v).toMatchObject({ status: "succeeded", provider: "claude", mode: "live", lastError: null });
    expect(v.queries).toEqual(['"Acme Snacks"', "Acme Snacks Sacramento plant address", "Acme Snacks co-packer"]);
    const detail = getRunDetail(db, runId)!;
    expect(detail.sources.find((s) => s.url === CONTACT)).toMatchObject({ role: "fetched", provider: "claude", provenance: "live" });
    expect(n(db, `SELECT COUNT(*) AS n FROM settings WHERE key = ? AND value_json = 'null'`, SETUP_ERROR_KEY)).toBe(1);
    expect(providerStatusFor(db).search.lastSetupError).toBeNull();
  });
});

describe("setup problems are Setup needed (pending)", () => {
  it("auth / permission errors: pending with the actionable message, saved brief attached, lastSetupError recorded", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const runId = createRun(db, { kind: "company_research", label: MARYS.label, input: MARYS.input });

    h.research = new FakeClaude(() => new ProviderError(REJECTED, "auth", 401));
    const v = await executeRun(db, runId, { now: NOW });
    expect(v).toMatchObject({ status: "pending", mode: "saved", provider: "claude", lastError: REJECTED, canRetry: true, hasSavedOutput: true });
    expect(v.statusReason!.startsWith(`${REJECTED}. Showing saved research from Nov 18, 2026.`)).toBe(true);
    expect(getBriefView(db, v.outputBriefId!)!.provenance).toBe("saved");
    expect(n(db, `SELECT COUNT(*) AS n FROM evidence WHERE provenance = 'live'`)).toBe(0);
    const recorded = { message: REJECTED, at: NOW.toISOString() };
    expect(providerStatusFor(db).search).toMatchObject({ provider: "claude", configured: true, lastSetupError: recorded });
    expect(workspaceView(db).providers.search.lastSetupError).toEqual(recorded);
    expect((await providersRouteStatus(db)).search.lastSetupError).toEqual(recorded);

    h.research = new FakeClaude(() => new ProviderError(SEARCH_OFF, "permission", 400));
    retryRun(db, runId);
    await awaitRunsIdle(db);
    const again = getRunView(db, runId)!;
    expect(again).toMatchObject({ status: "pending", lastError: SEARCH_OFF, outputBriefId: v.outputBriefId, attemptCount: 2 });
    expect(again.statusReason!.startsWith(`${SEARCH_OFF}. Showing saved research from Nov 18, 2026.`)).toBe(true);
    expect(providerStatusFor(db).search.lastSetupError?.message).toBe(SEARCH_OFF);
    expect(JSON.stringify(providerStatusFor(db))).not.toContain("test-key");

    // The record belongs to the key + model it happened with: a changed ANTHROPIC_MODEL (or key) hides it.
    process.env.ANTHROPIC_MODEL = "claude-sonnet-5-5";
    expect(providerStatusFor(db).search.lastSetupError).toBeNull();
    delete process.env.ANTHROPIC_MODEL;
    expect(providerStatusFor(db).search.lastSetupError?.message).toBe(SEARCH_OFF);
    // Without a key there is nothing to report but the missing key.
    delete process.env.ANTHROPIC_API_KEY;
    expect(providerStatusFor(db).search).toMatchObject({ provider: "none", missing: "ANTHROPIC_API_KEY", lastSetupError: null });
    process.env.ANTHROPIC_API_KEY = "test-key";

    // A live job that completes clears it.
    h.research = new FakeClaude(() => claudeOutcome());
    await executeRun(db, createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME }), { now: NOW });
    expect(providerStatusFor(db).search.lastSetupError).toBeNull();
  });

  it("a setup problem after a live brief exists keeps that brief (nothing is replaced by saved research)", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME });
    const first = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => claudeOutcome())));
    const res = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => new ProviderError(REJECTED, "auth", 401))));
    expect(res).toMatchObject({ status: "pending", mode: "live", briefId: first.briefId, error: REJECTED, queries: [] });
    expect(res.statusReason).toBe(`${REJECTED}. Showing the brief from Nov 19, 2026.`);
    expect(getBriefView(db, first.briefId!)!.provenance).toBe("live");
  });

  it("fixture research is never wrapped, so it neither records nor clears setup problems", () => {
    const db = tmpDb();
    const fixture: WebResearchProvider = { name: "fixture", label: "Fixture", research: async () => claudeOutcome({ provider: "fixture" }) };
    expect(trackSetupProblems(db, fixture)).toBe(fixture);
    expect(trackSetupProblems(db, new FakeClaude(() => claudeOutcome()))).not.toBeInstanceOf(FakeClaude);
  });
});

describe("transient failures are Retry (failed)", () => {
  it("rate limit: failed, saved brief kept with its original date, no setup problem recorded", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    h.research = new FakeClaude(() => new ProviderError(RATE_LIMIT, "rate_limit", 429));
    const runId = createRun(db, { kind: "company_research", label: MARYS.label, input: MARYS.input });
    const v = await executeRun(db, runId, { now: NOW });
    expect(v).toMatchObject({ status: "failed", mode: "saved", lastError: RATE_LIMIT, canRetry: true, hasSavedOutput: true });
    expect(v.statusReason!.startsWith(`${RATE_LIMIT}. Showing saved research from Nov 18, 2026.`)).toBe(true);
    const brief = getBriefView(db, v.outputBriefId!)!;
    expect(brief.provenance).toBe("saved");
    expect(brief.city).toBe("Reno");
    expect(providerStatusFor(db).search.lastSetupError).toBeNull();
  });

  it("a transient failure after a live brief exists keeps the live brief", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME });
    const first = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => claudeOutcome())));
    const res = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => new ProviderError(RATE_LIMIT, "rate_limit", 429))));
    expect(res).toMatchObject({ status: "failed", mode: "live", briefId: first.briefId, error: RATE_LIMIT });
    expect(res.statusReason).toBe(`${RATE_LIMIT}. Showing the brief from Nov 19, 2026.`);
  });

  it("no search ran (thrown no_search, or only failed searches): failed, and no live facts are saved", async () => {
    const db = tmpDb();
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME });
    const thrown = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => new ProviderError(NO_SEARCH, "no_search"))));
    expect(thrown).toMatchObject({ status: "failed", error: NO_SEARCH, briefId: null });

    const onlyFailed = claudeOutcome({ searches: [{ query: '"Acme Snacks"', ok: false, errorCode: "too_many_requests", resultCount: 0 }] });
    const guarded = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => onlyFailed)));
    expect(guarded.status).toBe("failed");
    expect(guarded.error).toMatch(/No web search ran/);
    for (const t of ["sources", "evidence", "facilities", "briefs"]) {
      expect(n(db, `SELECT COUNT(*) AS n FROM ${t} WHERE provenance = 'live'`), t).toBe(0);
    }
  });
});

describe("an interrupted job saves its partial results, then shows Retry", () => {
  it("persists the partial facts and fails the run; a retry adds no duplicate briefs, facilities, evidence or sources", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME });
    const partial = claudeOutcome({
      searches: claudeOutcome().searches.slice(0, 2),
      interruption: new ProviderError(INTERRUPTED, "rate_limit", 429),
      stopReason: null,
    });
    h.research = new FakeClaude(() => partial);
    const v = await executeRun(db, runId, { now: NOW });
    expect(v).toMatchObject({ status: "failed", statusReason: INTERRUPTED, lastError: INTERRUPTED, canRetry: true, mode: "live" });
    expect(v.outputBriefId).toBeTruthy();
    expect(v.queries).toEqual(['"Acme Snacks"', "Acme Snacks Sacramento plant address"]);
    const brief = getBriefView(db, v.outputBriefId!)!;
    expect(brief.provenance).toBe("live");
    expect(brief.city).toBe("Sacramento");
    const plantId = (db.prepare(`SELECT id FROM facilities WHERE city = 'Sacramento' AND provenance = 'live'`).get() as { id: string }).id;
    expect(n(db, `SELECT COUNT(*) AS n FROM evidence WHERE subject_id = ? AND field = 'address' AND provenance = 'live'`, plantId)).toBe(1);
    expect(getRunDetail(db, runId)!.sources.map((s) => s.url)).toEqual(expect.arrayContaining([CONTACT, NEWS]));
    const after1 = counts(db);

    // Retry: the same documents again (now complete) — upserts only.
    h.research = new FakeClaude(() => claudeOutcome());
    retryRun(db, runId);
    await awaitRunsIdle(db);
    const retried = getRunView(db, runId)!;
    expect(retried).toMatchObject({ status: "succeeded", attemptCount: 2, outputBriefId: v.outputBriefId, lastError: null });
    expect(counts(db)).toEqual(after1);
    expect(n(db, `SELECT COUNT(*) AS n FROM briefs WHERE run_id = ?`, runId)).toBe(1);

    // And once more, interrupted again: still nothing duplicated, the brief stays attached.
    await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => partial)));
    expect(counts(db)).toEqual(after1);
  });

  it("an interruption that is a setup problem is Setup needed (pending), keeps the partial brief, and is recorded for Settings", async () => {
    const db = tmpDb();
    ensureWorkspace(db);
    h.research = new FakeClaude(() => claudeOutcome({ interruption: new ProviderError(SEARCH_OFF, "permission", 400) }));
    const v = await executeRun(db, createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME }), { now: NOW });
    // The run and Settings agree: Setup needed, not Retry (a retry would fail on its first request).
    expect(v).toMatchObject({ status: "pending", statusReason: SEARCH_OFF, lastError: SEARCH_OFF, mode: "live" });
    expect(providerStatusFor(db).search.lastSetupError?.message).toBe(SEARCH_OFF);
    const brief = getBriefView(db, v.outputBriefId!)!;
    expect(brief.provenance).toBe("live");
    expect(brief.city).toBe("Sacramento");
  });

  it("billing / credit / rejected-key interruptions after some searches are pending; transient ones stay failed", async () => {
    const BILLING = "Anthropic billing problem — add credit or check the plan in the Claude Console";
    for (const [stop, status] of [
      [new ProviderError(BILLING, "permission", 402), "pending"],
      [new ProviderError(REJECTED, "auth", 401), "pending"],
      [new ProviderError(INTERRUPTED, "rate_limit", 429), "failed"],
      [new ProviderError("Claude is temporarily unavailable (529) — retry shortly", "network", 529), "failed"],
    ] as const) {
      const db = tmpDb();
      const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME });
      const partial = claudeOutcome({ searches: claudeOutcome().searches.slice(0, 2), interruption: stop, stopReason: null });
      const res = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(() => partial)));
      expect(res, stop.kind).toMatchObject({ status, mode: "live", statusReason: stop.message, error: stop.message });
      expect(res.briefId, stop.kind).toBeTruthy(); // partial live results stay attached either way
      expect(getBriefView(db, res.briefId!)!.provenance).toBe("live");
    }
  });
});
