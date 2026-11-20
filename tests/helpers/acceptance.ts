/**
 * Shared harness for the data acceptance suite (spec §6.2; tests/acceptance-data*.test.ts).
 *
 * TEST DATA ONLY. Every database is a temp file under os.tmpdir(), never ./data. Two input shapes:
 *
 *  - newly generated: the real first batch (src/lib/batch/definitions.ts) runs through executeRun → company research /
 *    discovery → identity before upsert → the scoped revalidation hook, with the real ClaudeWebResearch provider talking
 *    to the in-process mock Anthropic API (scripts/lib/mock-anthropic.mjs, scenario "observed": the page SHAPES a live
 *    batch turned into the credibility defects, plus positive controls). The provider is selected through the same
 *    environment the app reads (ANTHROPIC_API_KEY=test-key, ANTHROPIC_BASE_URL=<mock on 127.0.0.1>); no network.
 *  - saved (legacy) shaped: rows inserted the way the pre-review write paths stored them (page-title organizations and
 *    facilities, every taxonomy hit as published site evidence, footer numbers as facility switchboards, search results
 *    with the old match kinds, review columns at their migration defaults, no rules version), then the bootstrap path.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace, firstBatchRunId } from "@/lib/batch/bootstrap";
import { createRun, executeRun, getRunView } from "@/lib/batch/runs";
import { resetProviderCache } from "@/lib/research/providers";
import { facilityCards, searchCounts, type SearchCounts } from "@/lib/read";
import { executeDiscovery, getSavedSearchView, listSavedSearches } from "@/lib/research/discovery";
import { getBriefView } from "@/lib/research/briefStore";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import type { DiscoveryResult, ResearchContext } from "@/lib/research/context";
import type { WebResearchJob, WebResearchOutcome, WebResearchProvider } from "@/lib/research/types";
import type { BriefContent, DiscoveryInput } from "@/lib/types";
import type { RunView, SavedSearchView } from "@/lib/api-types";
import { expect } from "vitest";
import { applyFilters, filterOptions, groupResults } from "@/components/research/searchFilters";

/* ------------------------------------------------------------------ */
/* Disposable databases                                                */
/* ------------------------------------------------------------------ */

export interface TempWorkspace {
  db: DB;
  file: string;
  /** Close the connection and open the same file again (a server restart). */
  reopen(): DB;
  cleanup(): void;
}

export function tempWorkspace(prefix = "sdr-acceptance"): TempWorkspace {
  const file = path.join(os.tmpdir(), `${prefix}-${crypto.randomUUID()}.sqlite`);
  // Never the workspace database: acceptance runs only on files in the OS temp directory.
  if (!path.resolve(file).startsWith(path.resolve(os.tmpdir()))) throw new Error("acceptance databases must live in the OS temp directory");
  const ws: TempWorkspace = {
    db: openDb(file),
    file,
    reopen() {
      try {
        ws.db.close();
      } catch {
        /* already closed */
      }
      ws.db = openDb(file);
      return ws.db;
    },
    cleanup() {
      try {
        ws.db.close();
      } catch {
        /* closed */
      }
      for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    },
  };
  return ws;
}

/* ------------------------------------------------------------------ */
/* Mock Anthropic API (scripts/lib/mock-anthropic.mjs)                 */
/* ------------------------------------------------------------------ */

export interface MockAnthropic {
  url: string;
  setScenario(o: { scenario: string; scope?: string; only?: string }): unknown;
  requests(): { jobKey?: string; status: number | null; searches?: { query: string }[]; fetches?: { url: string }[] }[];
  close(): Promise<void>;
}

const MOCK_MODULE = path.resolve(__dirname, "../../scripts/lib/mock-anthropic.mjs");
const OBSERVED_MODULE = path.resolve(__dirname, "../../scripts/lib/mock-anthropic-observed.mjs");

export async function startMock(scenario = "observed"): Promise<MockAnthropic> {
  const mod = (await import(pathToFileURL(MOCK_MODULE).href)) as { startMockAnthropic(o: { scenario?: string; log?: (m: string) => void }): Promise<MockAnthropic> };
  return mod.startMockAnthropic({ scenario, log: () => {} });
}

export interface ObservedPage {
  url: string;
  title: string;
  organization: string;
  publishedAt: string | null;
  text: string;
}

/** The observed-defect page shapes, so saved-shaped rows quote exactly what the live provider returns. */
export async function observedPages(): Promise<{ urls: Record<string, string>; byUrl: Map<string, ObservedPage> }> {
  const mod = (await import(pathToFileURL(OBSERVED_MODULE).href)) as { OBSERVED_URLS: Record<string, string>; OBSERVED_PAGE_BY_URL: Map<string, ObservedPage> };
  return { urls: mod.OBSERVED_URLS, byUrl: mod.OBSERVED_PAGE_BY_URL };
}

const PROVIDER_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_MODEL", "SEARCH_PROVIDER", "GEOCODER", "APOLLO_API_KEY"] as const;

/**
 * Point the app's provider selection at the mock: a placeholder test key (never a real credential), the mock's local
 * URL, no geocoder and no Apollo (no network). Returns a restore function.
 */
export function useMockProvider(mockUrl: string): () => void {
  const saved = Object.fromEntries(PROVIDER_ENV.map((k) => [k, process.env[k]]));
  for (const k of PROVIDER_ENV) delete process.env[k];
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.ANTHROPIC_BASE_URL = mockUrl;
  resetProviderCache();
  return () => {
    for (const k of PROVIDER_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetProviderCache();
  };
}

/** Bootstrap the workspace and run the six first-batch runs in dependency order through executeRun. */
export async function runFirstBatch(db: DB, now: Date): Promise<Record<number, RunView>> {
  ensureWorkspace(db);
  const out: Record<number, RunView> = {};
  for (const slot of [1, 2, 3, 4, 5, 6]) out[slot] = await executeRun(db, firstBatchRunId(slot), { now });
  return out;
}

/* ------------------------------------------------------------------ */
/* Scripted Claude web research (extra discovery runs)                 */
/* ------------------------------------------------------------------ */

export interface ScriptPage {
  url: string;
  title: string;
  text: string;
}

/**
 * A WebResearchProvider that answers like ClaudeWebResearch: every planned query ran, every page was a cited search
 * result and was fetched (origin "fetched", text as web fetch returns it). Used for extra discovery runs the observed
 * mock plans do not cover; the pipeline after the provider (extraction, identity, upsert, revalidation) is the real one.
 */
export class ScriptedClaude implements WebResearchProvider {
  readonly name = "claude" as const;
  readonly label = "Claude web search · claude-opus-5-5 (test)";
  readonly jobs: WebResearchJob[] = [];
  constructor(private readonly pages: ScriptPage[]) {}
  async research(job: WebResearchJob): Promise<WebResearchOutcome> {
    this.jobs.push(job);
    const queries = job.queries.slice(0, 2);
    const at = "2026-11-19T17:02:00.000Z";
    return {
      provider: "claude",
      model: "claude-opus-5-5",
      searches: queries.map((q) => ({ query: q, ok: true, errorCode: null, resultCount: this.pages.length })),
      fetches: this.pages.map((p) => ({ url: p.url, ok: true, errorCode: null })),
      hits: queries.flatMap((q) =>
        this.pages.map((p, i) => ({ url: p.url, title: p.title, snippet: "", extraSnippets: [], pageAge: "2026-03-01T00:00:00.000Z", age: "March 1, 2026", rank: i + 1, query: q })),
      ),
      documents: this.pages.map((p) => ({ url: p.url, finalUrl: p.url, title: p.title, text: p.text, contentType: "text/plain", fetchedAt: at, publishedAt: null, origin: "fetched" as const })),
      claims: [],
      toolErrors: [],
      interruption: null,
      stopReason: "end_turn",
      requests: 1,
      usage: { inputTokens: 1000, outputTokens: 200, webSearchRequests: queries.length, webFetchRequests: this.pages.length },
    };
  }
}

/** Run one discovery through the real pipeline with a scripted provider (createRun → executeDiscovery). */
export async function scriptedDiscovery(db: DB, input: DiscoveryInput, pages: ScriptPage[], now: Date): Promise<DiscoveryResult> {
  const runId = createRun(db, { kind: "discovery", label: input.name ?? input.query, input });
  const ctx: ResearchContext = { runId, research: new ScriptedClaude(pages), geocoder: null, territory: DEFAULT_TERRITORY, now, log: () => {} };
  return executeDiscovery(db, input, ctx);
}

/* ------------------------------------------------------------------ */
/* Counts that must agree everywhere                                   */
/* ------------------------------------------------------------------ */

export interface CountsEverywhere {
  read: SearchCounts;
  summary: { eligible: number | null; review: number | null; removed: number | null; callable: number | null };
  run: { eligible: number | null; review: number | null } | null;
  derived: { eligible: number | null; review: number | null } | null;
  /** Distinct canonical facilities derived independently from the view's rows. */
  view: { eligible: number; review: number; removed: number; callable: number };
}

/**
 * Distinct canonical facility counts recomputed from what the Matches view shows: a linked row whose canonical
 * facility is also listed folds into it; an eligible row counts only inside the territory and without DNC.
 */
export function viewCounts(view: SavedSearchView): CountsEverywhere["view"] {
  const listed = new Set(view.results.map((r) => r.facility.id));
  const eligible = new Set<string>();
  const review = new Set<string>();
  const removed = new Set<string>();
  const callable = new Set<string>();
  for (const r of view.results) {
    const canon = r.facility.linkedTo?.facilityId ?? null;
    if (canon && listed.has(canon)) continue;
    const key = canon ?? r.facility.id;
    const st = r.reviewStatus ?? "eligible";
    if (st === "unsupported") removed.add(key);
    else if (st === "needs_review") review.add(key);
    else if (st === "eligible" && r.facility.territoryStatus === "inside" && !r.facility.dnc) {
      eligible.add(key);
      if (r.facility.callable) callable.add(key);
    }
  }
  return {
    eligible: eligible.size,
    review: [...review].filter((k) => !eligible.has(k)).length,
    removed: [...removed].filter((k) => !eligible.has(k) && !review.has(k)).length,
    callable: callable.size,
  };
}

export function countsEverywhere(db: DB, savedSearchId: string): CountsEverywhere {
  const read = searchCounts(db, [savedSearchId]).get(savedSearchId)!;
  const s = listSavedSearches(db).find((x) => x.id === savedSearchId);
  const runRow = db.prepare(`SELECT id FROM runs WHERE saved_search_id = ? ORDER BY updated_at DESC LIMIT 1`).get(savedSearchId) as { id: string } | undefined;
  const run = runRow ? getRunView(db, runRow.id) : null;
  const ref = db.prepare(`SELECT reference_brief_id AS id FROM saved_searches WHERE id = ?`).get(savedSearchId) as { id: string | null } | undefined;
  const brief = ref?.id ? getBriefView(db, ref.id) : null;
  const d = brief?.derivedSearches?.find((x) => x.id === savedSearchId) ?? null;
  return {
    read,
    summary: { eligible: s?.eligibleCount ?? null, review: s?.reviewCount ?? null, removed: s?.removedCount ?? null, callable: s?.callableCount ?? null },
    run: run ? { eligible: run.eligibleCount ?? null, review: run.reviewCount ?? null } : null,
    derived: d ? { eligible: d.eligibleCount ?? null, review: d.reviewCount ?? null } : null,
    view: viewCounts(getSavedSearchView(db, savedSearchId)!),
  };
}

/**
 * Every surface reports the same distinct-facility counts: read.searchCounts, the saved-search summary
 * (SavedSearchSummary), the run (RunView), the reference brief's derived search (BriefView.derivedSearches), and the
 * counts recomputed from the Matches rows. Returns the counts.
 */
export function expectCountsAgree(db: DB, savedSearchId: string): SearchCounts {
  const c = countsEverywhere(db, savedSearchId);
  const { eligible, review, removed, callable } = c.read;
  expect(c.summary, "SavedSearchSummary").toEqual({ eligible, review, removed, callable });
  expect(c.view, "rows of the Matches view").toEqual({ eligible, review, removed, callable });
  if (c.run) expect(c.run, "RunView").toEqual({ eligible, review });
  if (c.derived) expect(c.derived, "BriefView.derivedSearches").toEqual({ eligible, review });
  return c.read;
}

const KIND_WORDS: Record<string, RegExp> = {
  company_peer: /same family/,
  workflow_comparison: /\bit runs\b/,
  product_comparison: /comparable product .*no shared work step is documented/,
};

/**
 * The Matches screen agrees with itself: the eligible group has exactly `eligible` rows, the match-kind filter chips
 * count those rows, filtering by a kind returns that many rows, each eligible row's explanation states its kind
 * (a product comparison never claims a shared workflow), and every held or removed row carries its reason.
 */
export function expectKindsAgree(db: DB, savedSearchId: string): void {
  const view = getSavedSearchView(db, savedSearchId)!;
  const counts = searchCounts(db, [savedSearchId]).get(savedSearchId)!;
  const groups = groupResults(view.results);
  expect(groups.eligible.length, "eligible rows on the screen").toBe(counts.eligible);
  const kinds = filterOptions(groups.eligible).kinds;
  expect(kinds.reduce((n, k) => n + k.count, 0), "match-kind chips").toBe(groups.eligible.length);
  for (const k of kinds) expect(applyFilters(groups.eligible, { kinds: [k.value], route: [], processes: [], text: "" }).length, `filter ${k.value}`).toBe(k.count);
  for (const r of groups.eligible) {
    const words = KIND_WORDS[r.matchKind];
    if (words) expect(r.matchReason, `${r.facility.name} (${r.matchKind})`).toMatch(words);
    if (r.matchKind === "product_comparison") expect(r.sharedWorkflow).toBeNull();
    expect(r.matchReason).not.toMatch(/^(?:Needs review|Removed by validation)/);
  }
  for (const r of groups.review) {
    expect(r.reviewReasons?.length, `${r.facility.name} is held with a reason`).toBeGreaterThan(0);
    expect(r.matchReason, `${r.facility.name} explanation`).toMatch(/^Needs review — /);
  }
  for (const r of groups.removed) {
    expect(r.reviewReasons?.length, `${r.facility.name} is removed with a reason`).toBeGreaterThan(0);
    expect(r.matchReason, `${r.facility.name} explanation`).toMatch(/^Removed by validation: /);
  }
  // No reason is listed twice on one row.
  for (const r of view.results) {
    const texts = (r.reviewReasons ?? []).map((x) => x.text.toLowerCase().replace(/^the facility is also held for review: /, ""));
    expect(new Set(texts).size, `${r.facility.name} reasons are not repeated`).toBe(texts.length);
  }
  // No numeric lead score reaches a view the UI renders.
  expect(JSON.stringify(view)).not.toMatch(/"(?:score|leadScore|routeScore|matchScore)"/);
  // Every date a row states carries its kind and its year.
  expectDatedText(view.results.flatMap((r) => [r.matchReason, r.nextAction, r.shortReason].filter((t): t is string => !!t)));
}

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?";

/** The dated lines of a brief a rep reads: route, next step, strongest evidence, site line, work steps, peers. */
export function briefDatedTexts(c: BriefContent): string[] {
  return [
    c.whoKnowsTheWork.bestRoute?.summary,
    c.nextStep,
    c.strongestEvidence?.text,
    c.site.whatHappensHere?.text,
    ...c.worthDiscussing.workSteps.map((w) => w.text),
    ...c.peers.map((p) => p.reason),
  ].filter((t): t is string => !!t);
}

/**
 * Dates in rep-facing text say what kind of date they are (the source's own date, a retrieval date, a rep or call
 * confirmation) and always carry the year: "dated Sep 15, 2026", "documented in 2022", "retrieved Nov 18, 2026",
 * "confirmed by rep Nov 19, 2026", "page date unknown". A retrieval date is never called "published".
 */
export function expectDatedText(texts: string[]): void {
  const dated = new RegExp(`${MONTH} \\d{1,2}\\b(?:, (\\d{4}))?`, "g");
  for (const t of texts) {
    let m: RegExpExecArray | null;
    while ((m = dated.exec(t))) {
      expect(m[1], `"${m[0]}" carries its year in: ${t}`).toBeTruthy();
      const before = t.slice(Math.max(0, m.index - 32), m.index);
      expect(before, `"${m[0]}" says what kind of date it is in: ${t}`).toMatch(/(?:dated|retrieved|confirmed by rep|confirmed on a call|from CRM import) $/i);
    }
    expect(t, t).not.toMatch(new RegExp(`published ${MONTH} \\d`, "i"));
    for (const y of t.matchAll(/\bin (\d{4})\b/g)) expect(t.slice(Math.max(0, (y.index ?? 0) - 14), y.index), t).toMatch(/documented|records?|filing|since|as of/i);
  }
}

/** Facility ids of a search's rows by shown status (linked rows folded into their canonical facility). */
export function rowsByStatus(db: DB, savedSearchId: string): Record<"eligible" | "needs_review" | "unsupported" | "linked", string[]> {
  const v = getSavedSearchView(db, savedSearchId)!;
  const out = { eligible: [] as string[], needs_review: [] as string[], unsupported: [] as string[], linked: [] as string[] };
  for (const r of v.results) out[(r.reviewStatus ?? "eligible") as keyof typeof out].push(r.facility.id);
  return out;
}

export function cardsOf(db: DB, ids: string[]) {
  return facilityCards(db, ids);
}

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

export function facilityIdLike(db: DB, pattern: string): string | null {
  return (db.prepare(`SELECT id FROM facilities WHERE name LIKE ? ORDER BY created_at, id LIMIT 1`).get(pattern) as { id: string } | undefined)?.id ?? null;
}

export function facilityIdsLike(db: DB, pattern: string): string[] {
  return (db.prepare(`SELECT id FROM facilities WHERE name LIKE ? ORDER BY created_at, id`).all(pattern) as { id: string }[]).map((r) => r.id);
}

export function row<T = Record<string, unknown>>(db: DB, sql: string, ...args: unknown[]): T {
  return db.prepare(sql).get(...args) as T;
}

export function rows<T = Record<string, unknown>>(db: DB, sql: string, ...args: unknown[]): T[] {
  return db.prepare(sql).all(...args) as T[];
}

/** Everything the review must never change (ids, names, quotes, sources, campaign/call data). */
export function protectedSnapshot(db: DB) {
  return {
    facilities: rows(db, `SELECT id, dedupe_key, name, operator_org_id, address_line, city, zip, lead_status, crm_status, territory_status, provenance FROM facilities ORDER BY id`),
    orgs: rows(db, `SELECT id, name, domain, dnc, dnc_reason, crm_status FROM organizations ORDER BY id`),
    evidence: rows(db, `SELECT id, subject_type, subject_id, field, value, quote, status, source_id, provenance FROM evidence ORDER BY id`),
    sources: rows(db, `SELECT * FROM sources ORDER BY id`),
    contacts: rows(db, `SELECT id, full_name, title, status, provenance, facility_id, org_id FROM contacts ORDER BY id`),
    routes: rows(db, `SELECT id, facility_id, contact_id, phone_id, email, status, retired_reason, provenance FROM contact_routes ORDER BY id`),
    // updated_at is left out: a corpus reload touches it without changing the number.
    phones: rows(db, `SELECT id, e164, display, extension, kind, facility_id, org_id, status, disconnected_at, disconnected_activity_id, provenance, evidence_id, source_date FROM phone_numbers ORDER BY id`),
    members: rows(db, `SELECT * FROM campaign_members ORDER BY id`),
    campaigns: rows(db, `SELECT * FROM campaigns ORDER BY id`),
    calls: rows(db, `SELECT * FROM call_activities ORDER BY id`),
    followUps: rows(db, `SELECT * FROM follow_ups ORDER BY id`),
    referrals: rows(db, `SELECT * FROM referrals ORDER BY id`),
    handoffs: rows(db, `SELECT * FROM handoffs ORDER BY id`),
    resultIds: rows(db, `SELECT id, saved_search_id, facility_id FROM search_results ORDER BY id`),
    decisions: rows(db, `SELECT * FROM review_decisions ORDER BY id`),
  };
}
