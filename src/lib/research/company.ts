/**
 * Named-company research (nationwide) and briefs (R2b) — question 1: what does the company actually do at its
 * facilities (operator, facility address, activities with evidence)? A site outside the territory is a benchmark.
 *
 * - No research provider (no ANTHROPIC_API_KEY): build the brief from stored saved research for the org set
 *   (provenance "saved", original date) and leave live research pending (Setup needed).
 * - Live (Claude web search + web fetch) / fixture: ONE research job gathers search results and verbatim documents
 *   (fetched pages, PDFs, cited passages). Facts are extracted from that verbatim text with exact quotes, attributed
 *   only when the page is on the company's domain or names the company, then candidate sites are built and one is
 *   selected (the rep's choice, the batch lead's city, or the only site). Saved evidence stays in the brief, labeled saved.
 * - Setup problem (rejected key, denied access, web search off, unknown model): status pending (Setup needed) with
 *   the provider's actionable message; saved work stays attached.
 * - Transient failure / no search ran: status failed (Retry); saved work stays attached and nothing is lost.
 * - Interrupted job (rate limit, overload, continuation limit after some searches): the partial results are saved
 *   first, then the run fails (Retry) — or stays pending (Setup needed) when a setup problem (billing, denied access,
 *   rejected key) stopped it. Every write is an idempotent upsert, so a retry adds no duplicates.
 * - Candidate sites come only from the company's own orgs (OrgSet.factIds): a loosely related partner never
 *   contributes a site, and so never contributes facts through one.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { BriefSummary, BriefView } from "../api-types";
import type { CompanyResearchInput, Provenance, RunMode, TerritoryCheck } from "../types";
import { addEvidence, findOrganization, upsertFacility, upsertOrganization, upsertRoute, upsertSource as upsertSourceRow } from "../repo";
import { getFacilityRow, type FacilityRow } from "../read";
import { markRunBriefReady, providerErrorText } from "../batch/runs";
import { nowIso } from "../util/ids";
import { normalizeOrgName, squish } from "../util/text";
import type { CompanyResearchResult, ResearchContext, RunSourceRef } from "./context";
import { ProviderError, isSetupError, type FetchedPage, type SearchHit, type WebResearchJob, type WebResearchOutcome } from "./types";
import { SEARCH_NOT_CONFIGURED_REASON } from "./providers";
import { companyTask } from "./prompts";
import { US_STATES, extractFacts } from "./extract";
import { quoteAround } from "./taxonomy";
import { applyTerritory } from "./territory";
import { buildBrief, collectOperatingFacts, hasOperatingEvidence } from "./brief";
import {
  briefRowForRun,
  briefSummariesForFacility as briefSummariesForFacilityImpl,
  getBriefRow,
  getBriefView as getBriefViewImpl,
  listBriefs as listBriefsImpl,
  runInputFor,
  saveBriefForRun,
  type BriefStatus,
} from "./briefStore";
import { factOrgIds, orgSetSearchNames, resolveOrgSet, resolveQueryOrg, type OrgSet } from "./orgset";
import { revalidateAfterWrite } from "../review/revalidate";
import {
  applyCompanyTagToSite,
  askableRole,
  companyLevelTags,
  distinctAddresses,
  facilityTypeFor,
  markResearched,
  nearestAddress,
  phonesNextTo,
  quoteIndex,
  recordAddress,
  recordCompanyTag,
  recordEmail,
  recordFacilityType,
  recordOrgPhone,
  recordPerson,
  recordPhoneRoute,
  recordRelationship,
  recordRole,
  recordSiteTag,
  siteTagsFor,
  type PageDoc,
  type PersistCtx,
} from "./persistResearch";
import { domainIs, domainMatchesName, fmtDay, namesMentioned, normForMatch, mentionsNormalized, uniqCI, urlDomain } from "./researchUtil";

/* ------------------------------------------------------------------ */
/* Errors for the select-site route                                    */
/* ------------------------------------------------------------------ */

export class BriefSelectionError extends Error {
  constructor(
    public status: 400 | 404,
    message: string,
  ) {
    super(message);
    this.name = "BriefSelectionError";
  }
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

class SourceRefs {
  private map = new Map<string, RunSourceRef>();
  add(sourceId: string, role: RunSourceRef["role"], query: string | null, rank: number | null): void {
    const cur = this.map.get(sourceId);
    if (!cur) {
      this.map.set(sourceId, { sourceId, role, query, rank });
      return;
    }
    // A seed or fetched page is more informative than a bare result row.
    const order: RunSourceRef["role"][] = ["saved", "result", "fetched", "seed"];
    if (order.indexOf(role) > order.indexOf(cur.role)) this.map.set(sourceId, { ...cur, role, query: cur.query ?? query, rank: cur.rank ?? rank });
  }
  list(): RunSourceRef[] {
    return [...this.map.values()];
  }
}

/**
 * User-facing text for a research error. ProviderError messages from the Claude provider are already actionable
 * ("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local"), so the message is used as-is; a bare error
 * without a message gets plain wording for its kind. `providerName` is kept for callers; the wording no longer
 * depends on it.
 */
export function providerErrorMessage(e: ProviderError, _providerName?: string | null): string {
  return providerErrorText(e);
}

/** ProviderError, also when it crossed a module boundary (duck-typed on name + kind). */
function asProviderError(e: unknown): ProviderError | null {
  if (e instanceof ProviderError) return e;
  if (e && typeof e === "object" && (e as { name?: unknown }).name === "ProviderError" && typeof (e as { kind?: unknown }).kind === "string") {
    return e as ProviderError;
  }
  return null;
}

/**
 * A run stopped by its time limit has already been marked failed: the abandoned attempt must not save a brief
 * (or overwrite a retry's) afterwards. The run executor swallows this error.
 */
export function throwIfStopped(ctx: ResearchContext): void {
  if (ctx.signal?.aborted) throw new Error("Run stopped after timing out — results not saved");
}

function modeOf(ctx: ResearchContext): RunMode {
  if (!ctx.research) return "saved";
  return ctx.research.name === "fixture" ? "fixture" : "live";
}

function withPeriod(s: string): string {
  return `${s.trim().replace(/[.\s]+$/, "")}.`;
}

/** Facilities whose brand, operator or parent is in the org set (excluding provenances kept apart for this mode). */
export function facilitiesForOrgSet(db: DB, orgIds: string[], excludeProvenance: Provenance[]): string[] {
  if (!orgIds.length) return [];
  const ph = orgIds.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT id, provenance FROM facilities
       WHERE operator_org_id IN (${ph}) OR brand_org_id IN (${ph}) OR parent_org_id IN (${ph})
       ORDER BY created_at, id`,
    )
    .all(...orgIds, ...orgIds, ...orgIds) as { id: string; provenance: Provenance }[];
  return rows.filter((r) => !excludeProvenance.includes(r.provenance)).map((r) => r.id);
}

export interface SiteSelection {
  facilityId: string | null;
  reason: string | null;
  needsSelection: boolean;
}

function siteScore(f: FacilityRow, db: DB): number {
  const tags = (db.prepare(`SELECT COUNT(*) AS n FROM facility_tags WHERE facility_id = ? AND status != 'hypothesis'`).get(f.id) as { n: number }).n;
  return (f.address_line ? 4 : 0) + (f.facility_type !== "unconfirmed" ? 2 : 0) + (f.facility_type_status !== "hypothesis" ? 1 : 0) + Math.min(Number(tags), 5) * 0.1;
}

/** The rep's choice, else the batch lead's city, else the only site; several sites -> the rep selects one. */
export function selectSite(db: DB, candidateIds: string[], input: CompanyResearchInput, previousFacilityId: string | null): SiteSelection {
  const rows = candidateIds.map((id) => getFacilityRow(db, id)).filter((f): f is FacilityRow => !!f);
  if (input.selectedFacilityId && rows.some((r) => r.id === input.selectedFacilityId)) {
    return { facilityId: input.selectedFacilityId, reason: "Site selected by the rep.", needsSelection: false };
  }
  const city = input.hints?.expectedCity?.trim();
  const state = input.hints?.expectedState?.trim();
  if (city) {
    const eq = (a: string | null, b: string) => !!a && a.trim().toLowerCase() === b.toLowerCase();
    const matches = rows.filter((r) => eq(r.city, city) && (!state || !r.state || eq(r.state, state)));
    if (matches.length) {
      matches.sort((a, b) => siteScore(b, db) - siteScore(a, db) || a.created_at.localeCompare(b.created_at));
      return { facilityId: matches[0].id, reason: `Selected by batch lead: ${city}${state ? `, ${state}` : ""}`, needsSelection: false };
    }
  }
  if (rows.length === 1) return { facilityId: rows[0].id, reason: null, needsSelection: false };
  if (!rows.length) return { facilityId: null, reason: null, needsSelection: false };
  if (previousFacilityId && rows.some((r) => r.id === previousFacilityId)) {
    return { facilityId: previousFacilityId, reason: "Keeping the site selected earlier.", needsSelection: false };
  }
  return { facilityId: null, reason: `${rows.length} sites match — select the plant to brief.`, needsSelection: true };
}

async function checkTerritories(db: DB, ctx: ResearchContext, facilityIds: string[], force: Set<string>): Promise<void> {
  for (const id of new Set(facilityIds)) {
    const f = getFacilityRow(db, id);
    if (!f) continue;
    if (!force.has(id) && f.territory_checked_at && f.territory_id === ctx.territory.id) continue;
    try {
      const check: TerritoryCheck = await applyTerritory(db, id, ctx.territory, ctx.geocoder);
      ctx.log(`Territory for ${f.name}: ${check.status} — ${check.evidence}`);
    } catch (e) {
      ctx.log(`Territory check failed for ${f.name}: ${e instanceof Error ? e.message : String(e)} (left unverified)`);
    }
  }
}

/** Latest retrieved_at of the sources behind the stored evidence for these facilities / orgs. */
function savedAsOf(db: DB, facilityIds: string[], orgIds: string[]): string | null {
  const parts: string[] = [];
  const params: string[] = [];
  if (facilityIds.length) {
    parts.push(`(e.subject_type = 'facility' AND e.subject_id IN (${facilityIds.map(() => "?").join(",")}))`);
    params.push(...facilityIds);
  }
  if (orgIds.length) {
    parts.push(`(e.subject_type = 'organization' AND e.subject_id IN (${orgIds.map(() => "?").join(",")}))`);
    params.push(...orgIds);
  }
  if (!parts.length) return null;
  const r = db
    .prepare(`SELECT MAX(s.retrieved_at) AS d FROM evidence e JOIN sources s ON s.id = e.source_id WHERE ${parts.join(" OR ")}`)
    .get(...params) as { d: string | null };
  return r.d ?? null;
}

function evidenceSourceIds(db: DB, facilityIds: string[], orgIds: string[]): string[] {
  const parts: string[] = [];
  const params: string[] = [];
  if (facilityIds.length) {
    parts.push(`(subject_type = 'facility' AND subject_id IN (${facilityIds.map(() => "?").join(",")}))`);
    params.push(...facilityIds);
  }
  if (orgIds.length) {
    parts.push(`(subject_type = 'organization' AND subject_id IN (${orgIds.map(() => "?").join(",")}))`);
    params.push(...orgIds);
  }
  if (!parts.length) return [];
  return (
    db.prepare(`SELECT DISTINCT source_id FROM evidence WHERE source_id IS NOT NULL AND (${parts.join(" OR ")}) ORDER BY source_id`).all(...params) as {
      source_id: string;
    }[]
  ).map((r) => r.source_id);
}

function verifiedOrgEvidenceCount(db: DB, orgIds: string[]): number {
  if (!orgIds.length) return 0;
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM evidence WHERE subject_type = 'organization' AND status != 'hypothesis' AND subject_id IN (${orgIds
          .map(() => "?")
          .join(",")})`,
      )
      .get(...orgIds) as { n: number }
  ).n;
}

/**
 * Company lines found without a site (org-level phones) become corporate-office routes of the selected site.
 * Only the site's own brand/operator/parent (and the researched org) lend their lines.
 */
export function attachOrgLevelRoutes(db: DB, facilityId: string, rootOrgId: string): number {
  const f = getFacilityRow(db, facilityId);
  if (!f) return 0;
  const orgIds = [...new Set([rootOrgId, f.operator_org_id, f.brand_org_id, f.parent_org_id].filter((x): x is string => !!x))];
  const phones = db
    .prepare(
      `SELECT id, provenance, evidence_id, source_date FROM phone_numbers
       WHERE facility_id IS NULL AND status = 'active' AND org_id IN (${orgIds.map(() => "?").join(",")})`,
    )
    .all(...orgIds) as { id: string; provenance: Provenance; evidence_id: string | null; source_date: string | null }[];
  for (const p of phones) {
    upsertRoute(db, {
      facilityId,
      phoneId: p.id,
      routeType: "corporate_office",
      label: "Company line (no site stated)",
      provenance: p.provenance,
      evidenceId: p.evidence_id,
      sourceDate: p.source_date,
    });
  }
  return phones.length;
}

/** Enough verified operating evidence for discovery — from the company's own orgs and these sites, never a loose partner. */
function sufficientFor(db: DB, facilityIds: string[], set: OrgSet): boolean {
  return hasOperatingEvidence(collectOperatingFacts(db, { facilityIds, orgIds: factOrgIds(db, set, facilityIds) }));
}

/* ------------------------------------------------------------------ */
/* Saved-only brief (no provider, or provider failure)                 */
/* ------------------------------------------------------------------ */

interface SavedBriefOutcome {
  briefId: string | null;
  asOf: string | null;
  sources: RunSourceRef[];
  sufficient: boolean;
  selectionReason: string | null;
}

async function buildSavedBrief(db: DB, input: CompanyResearchInput, ctx: ResearchContext, orgId: string, query: string): Promise<SavedBriefOutcome> {
  const set = resolveOrgSet(db, orgId, input.hints?.relatedNames ?? []);
  // Sites of the company's own orgs only: a loosely related partner's plant (Mariani's) is never a candidate.
  const candidates = facilitiesForOrgSet(db, set.factIds, ["fixture"]);
  const sufficient = sufficientFor(db, candidates, set);
  if (!candidates.length && verifiedOrgEvidenceCount(db, set.ids) === 0) {
    return { briefId: null, asOf: null, sources: [], sufficient, selectionReason: null };
  }
  await checkTerritories(db, ctx, candidates, new Set());
  const previous = briefRowForRun(db, ctx.runId);
  const sel = selectSite(db, candidates, input, previous?.facility_id ?? null);
  const built = buildBrief(db, { orgId, facilityId: sel.facilityId, input, provenance: "saved", orgSet: set, candidateIds: candidates });
  const asOf = savedAsOf(db, candidates, set.ids) ?? nowIso(ctx.now);
  const status: BriefStatus = sel.needsSelection ? "needs_site_selection" : "saved_only";
  throwIfStopped(ctx);
  const briefId = saveBriefForRun(db, {
    runId: ctx.runId,
    orgId,
    facilityId: sel.facilityId,
    query,
    status,
    provenance: "saved",
    asOf,
    built,
    candidateIds: candidates.length > 1 ? candidates : [],
    now: ctx.now,
  });
  markResearched(db, sel.facilityId ? [sel.facilityId] : candidates, nowIso(ctx.now));
  revalidateAfterWrite(db, ctx.now, { facilityIds: candidates, briefIds: briefId ? [briefId] : [], orgIds: set.ids }, ctx.log);
  const sources = evidenceSourceIds(db, sel.facilityId ? [sel.facilityId] : candidates, set.ids).map(
    (sourceId): RunSourceRef => ({ sourceId, role: "saved", query: null, rank: null }),
  );
  return { briefId, asOf, sources, sufficient, selectionReason: sel.reason };
}

/* ------------------------------------------------------------------ */
/* Live / fixture research                                             */
/* ------------------------------------------------------------------ */

export function companyQueries(name: string, extra: string[] = []): string[] {
  const n = squish(name.replace(/"/g, ""));
  return uniqCI([
    `"${n}"`,
    `${n} manufacturing facility`,
    `${n} plant address`,
    `${n} co-packer OR "manufactured by"`,
    `${n} packaging OR operations manager`,
    ...extra,
  ]).slice(0, 8);
}

interface HitWithSource extends SearchHit {
  sourceId: string;
}

interface PagePick {
  url: string;
  seed: boolean;
}

function urlKey(u: string): string {
  return u.trim().replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
}

/**
 * Pages worth reading: seed URLs first, then the best distinct results (own domain, names the company, rank).
 * The fixture research provider reads exactly these; Claude picks its own pages with web fetch.
 */
function pickPages(hits: SearchHit[], seeds: string[], set: OrgSet, names: string[], cap: number): PagePick[] {
  const byKey = new Map<string, SearchHit>();
  for (const h of hits) if (!byKey.has(urlKey(h.url))) byKey.set(urlKey(h.url), h);
  const out: PagePick[] = [];
  const seen = new Set<string>();
  for (const s of seeds) {
    const k = urlKey(s);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ url: s, seed: true });
  }
  const scored = [...byKey.values()]
    .filter((h) => !seen.has(urlKey(h.url)))
    .map((h, i) => {
      const d = urlDomain(h.url);
      const own = set.domains.some((x) => domainIs(d, x));
      const named = namesMentioned(`${h.title} ${h.snippet} ${h.extraSnippets.join(" ")}`, names).length > 0;
      return { h, score: (own ? 3 : 0) + (named ? 2 : 0) + 1 / Math.max(1, h.rank), i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i);
  for (const { h } of scored) {
    if (out.length >= cap) break;
    seen.add(urlKey(h.url));
    out.push({ url: h.url, seed: false });
  }
  return out.slice(0, Math.max(cap, seeds.length));
}

interface PageOrg {
  relevant: boolean;
  orgId: string | null;
  via: "domain" | "name" | null;
}

/**
 * Relevance: only attribute a page's addresses / phones / people to the company when the page is on one of its
 * domains, or the page (title, text or snippet) names the company or a related org (alias-aware).
 */
function pageOrg(db: DB, doc: PageDoc, set: OrgSet, names: string[], provenance: Provenance): PageOrg {
  for (const id of set.ids) {
    const o = db.prepare(`SELECT domain FROM organizations WHERE id = ?`).get(id) as { domain: string | null } | undefined;
    if (o?.domain && domainIs(doc.domain, o.domain)) return { relevant: true, orgId: id, via: "domain" };
  }
  const hay = normForMatch(`${doc.title ?? ""} ${doc.text}`);
  const mentioned = names.filter((n) => mentionsNormalized(hay, normalizeOrgName(n)));
  if (!mentioned.length) return { relevant: false, orgId: null, via: null };
  // Which organization is this page about? Prefer the one whose name is in the title or the domain.
  const titleHay = normForMatch(doc.title ?? "");
  const pick =
    mentioned.find((n) => domainMatchesName(doc.domain, n)) ??
    mentioned.find((n) => mentionsNormalized(titleHay, normalizeOrgName(n))) ??
    null;
  if (pick) {
    const existing = findOrganization(db, { name: pick });
    if (existing) {
      if (domainMatchesName(doc.domain, pick)) upsertOrganization(db, { name: pick, domain: doc.domain, website: `https://${doc.domain}/`, provenance });
      return { relevant: true, orgId: existing, via: "name" };
    }
    // A research lead that turns out to be the subject of a page: store the organization (not a relationship).
    const created = upsertOrganization(db, {
      name: pick,
      domain: domainMatchesName(doc.domain, pick) ? doc.domain : null,
      website: domainMatchesName(doc.domain, pick) ? `https://${doc.domain}/` : null,
      provenance,
    });
    return { relevant: true, orgId: created, via: "name" };
  }
  const rootMentioned = set.normalizedNames.length && mentioned.some((n) => findOrganization(db, { name: n }) === set.rootId);
  if (rootMentioned) return { relevant: true, orgId: set.rootId, via: "name" };
  const inSet = mentioned.map((n) => findOrganization(db, { name: n })).find((id) => id && set.ids.includes(id));
  return { relevant: true, orgId: inSet ?? set.rootId, via: "name" };
}

function orgName(db: DB, id: string): string {
  return (db.prepare(`SELECT name FROM organizations WHERE id = ?`).get(id) as { name: string } | undefined)?.name ?? "Unknown company";
}

function docFromPage(page: FetchedPage, sourceId: string, hit: SearchHit | null, now: string): Omit<PageDoc, "facts"> {
  return {
    url: page.url,
    sourceId,
    title: page.title ?? hit?.title ?? null,
    text: page.text,
    domain: urlDomain(page.finalUrl || page.url),
    observedAt: page.publishedAt ?? hit?.pageAge ?? page.fetchedAt,
    retrievedAt: page.fetchedAt || now,
    // "cited": only the verbatim passages Claude cited from the source (search result or PDF), not the full page.
    kind: page.origin === "cited" ? "snippet" : "page",
  };
}

function docFromSnippet(hit: HitWithSource, fetchedAt: string): Omit<PageDoc, "facts"> | null {
  const text = [hit.snippet, ...hit.extraSnippets].filter((s) => s && s.trim()).join(" \n ");
  if (!text.trim()) return null;
  return {
    url: hit.url,
    sourceId: hit.sourceId,
    title: hit.title,
    text,
    domain: urlDomain(hit.url),
    observedAt: hit.pageAge ?? fetchedAt,
    retrievedAt: fetchedAt, // the search that returned these passages ran in this job
    kind: "snippet",
  };
}

interface CompanyLevelFacts {
  doc: PageDoc;
  orgId: string;
  tags: PageDoc["facts"]["tags"];
  phones: PageDoc["facts"]["phones"];
  people: PageDoc["facts"]["people"];
  roles: PageDoc["facts"]["roles"];
}

async function liveResearch(db: DB, input: CompanyResearchInput, ctx: ResearchContext, orgId: string, query: string): Promise<CompanyResearchResult> {
  const research = ctx.research!;
  const mode: RunMode = research.name === "fixture" ? "fixture" : "live";
  const provenance: Provenance = mode;
  const hints = input.hints ?? {};
  const refs = new SourceRefs();
  const pc: PersistCtx = { db, provenance, runId: ctx.runId };
  let set = resolveOrgSet(db, orgId, hints.relatedNames ?? []);
  const rootName = set.rootName || query;
  const planned = companyQueries(rootName, hints.extraQueries ?? []);
  const seeds = hints.seedUrls ?? [];
  const names = orgSetSearchNames(set, [query]);
  const pickerSet = set;

  /* 1. One research job: web search + reading the seed and best pages (Claude web search/fetch, or the fixture corpus) */
  const job: WebResearchJob = {
    kind: "company",
    task: companyTask({
      name: rootName,
      relatedNames: hints.relatedNames,
      expectedCity: hints.expectedCity ?? null,
      expectedState: hints.expectedState ?? null,
      operatingQuestion: hints.operatingQuestion ?? null,
      targetRoleHint: hints.targetRoleHint ?? null,
      introductionLeads: hints.introductionLeads,
    }),
    queries: planned,
    seedUrls: seeds,
    excludeDomains: [],
    location: null,
    maxSearches: 8,
    maxFetches: 10,
    selectPages: (hits) => pickPages(hits, seeds, pickerSet, names, 8).map((p) => p.url),
  };
  let outcome: WebResearchOutcome;
  try {
    outcome = await research.research(job, { signal: ctx.signal, log: ctx.log, deadlineAt: ctx.deadlineAt });
  } catch (e) {
    throwIfStopped(ctx); // timed out: the run is already failed, store nothing from this attempt
    const pe = asProviderError(e);
    if (!pe) throw e;
    const message = providerErrorMessage(pe, research.name);
    // Setup needed (key rejected, access denied, web search off, unknown model) vs Retry (everything else).
    if (isSetupError(pe)) return keepSavedWork(db, input, ctx, orgId, query, [], refs, "pending", message);
    // Record what Claude actually tried when its searches all failed; otherwise the planned queries.
    return keepSavedWork(db, input, ctx, orgId, query, pe.attempted.length ? pe.attempted : planned, refs, "failed", message);
  }
  throwIfStopped(ctx); // timed out while researching: store nothing more from this attempt

  // A live result needs evidence that a search actually ran (providers throw otherwise; this guards any provider).
  if (!outcome.searches.some((s) => s.ok)) {
    const message = providerErrorMessage(new ProviderError("No web search ran, so there is no live evidence to save — retry", "no_search"), research.name);
    return keepSavedWork(db, input, ctx, orgId, query, planned, refs, "failed", message);
  }
  const executed = uniqStrings(outcome.searches.map((s) => s.query));
  const queries = executed.length ? executed : planned;
  const okSearches = outcome.searches.filter((s) => s.ok).length;
  ctx.log(
    `${research.label}: ${okSearches} of ${outcome.searches.length} search${outcome.searches.length === 1 ? "" : "es"} ran, ` +
      `${outcome.hits.length} result${outcome.hits.length === 1 ? "" : "s"}, ${outcome.documents.length} source${outcome.documents.length === 1 ? "" : "s"} read` +
      (outcome.requests > 1 ? `, ${outcome.requests} requests` : ""),
  );

  /* 2. Sources: every document read and every search result, with original dates (idempotent upserts) */
  const now = nowIso(ctx.now);
  const seedKeys = new Set(seeds.map(urlKey));
  const hitByKey = new Map<string, SearchHit>();
  for (const h of outcome.hits) if (!hitByKey.has(urlKey(h.url))) hitByKey.set(urlKey(h.url), h);
  const docs: Omit<PageDoc, "facts">[] = [];
  const handled = new Set<string>(); // URLs read (or attempted): no snippet doc for them
  let unreadable = 0;
  // Documents first, so a source keeps the page's own title, date and retrieval time.
  for (const page of outcome.documents) {
    const k = urlKey(page.url);
    handled.add(k);
    const hit = hitByKey.get(k) ?? null;
    const sid = upsertSourceRow(db, {
      url: page.url,
      title: page.title ?? hit?.title ?? null,
      provider: outcome.provider,
      provenance,
      publishedAt: page.publishedAt ?? hit?.pageAge ?? null,
      retrievedAt: page.fetchedAt || now,
      snippet: hit?.snippet || null,
    });
    refs.add(sid, seedKeys.has(k) ? "seed" : "fetched", hit?.query ?? null, hit?.rank ?? null);
    if (!page.text || !page.text.trim()) {
      // e.g. a PDF filing the researcher could not quote: keep saved evidence with its original date.
      unreadable++;
      ctx.log(`No readable text in ${page.url}${hasSavedEvidence(db, sid) ? " — using saved evidence for this source" : ""}`);
      continue;
    }
    docs.push(docFromPage(page, sid, hit, now));
  }
  for (const f of outcome.fetches) {
    const k = urlKey(f.url);
    if (f.ok || !f.url || handled.has(k)) continue;
    handled.add(k);
    unreadable++;
    ctx.log(`Could not read ${f.url}${f.errorCode ? ` (${f.errorCode})` : ""}`);
    if (seedKeys.has(k)) {
      const sid = upsertSourceRow(db, { url: f.url, provider: outcome.provider, provenance, retrievedAt: now });
      refs.add(sid, "seed", null, null);
      if (hasSavedEvidence(db, sid)) ctx.log(`Using saved evidence for ${f.url}`);
    }
  }
  for (const s of seeds) {
    if (!handled.has(urlKey(s))) ctx.log(`${research.name === "claude" ? "Claude" : "Research"} did not read ${s}; saved evidence for it (if any) stays in the brief`);
  }
  for (const h of outcome.hits) {
    const sid = upsertSourceRow(db, {
      url: h.url,
      title: h.title || null,
      provider: outcome.provider,
      provenance,
      publishedAt: h.pageAge,
      retrievedAt: now,
      snippet: h.snippet || null, // verbatim passages cited from this result
    });
    refs.add(sid, "result", h.query || null, h.rank);
    const k = urlKey(h.url);
    if (handled.has(k)) continue;
    handled.add(k);
    const d = docFromSnippet({ ...h, sourceId: sid }, now);
    if (d) docs.push(d);
  }

  /* 3. Extract (untrusted text -> quote-backed facts) */
  const pages: PageDoc[] = docs.map((d) => ({ ...d, facts: extractFacts({ url: d.url, title: d.title, text: d.text }, { orgNames: names }) }));

  /* 4. Relationships first: they can widen the org set (operator, parent, brand). */
  for (const d of pages) {
    for (const rel of d.facts.relationships) {
      const fromId = findOrganization(db, { name: rel.subject });
      const toId = findOrganization(db, { name: rel.object });
      const known = (id: string | null, name: string) =>
        (id && set.ids.includes(id)) || set.leadNames.some((l) => normalizeOrgName(l) === normalizeOrgName(name));
      if (!known(fromId, rel.subject) && !known(toId, rel.object)) continue;
      if (normalizeOrgName(rel.subject) === normalizeOrgName(rel.object)) continue;
      const fId = fromId ?? upsertOrganization(db, { name: rel.subject, provenance });
      const tId = toId ?? upsertOrganization(db, { name: rel.object, provenance });
      if (fId === tId) continue;
      recordRelationship(pc, d, { fromOrgId: fId, toOrgId: tId, fromName: orgName(db, fId), toName: orgName(db, tId), relation: rel.relation, quote: rel.quote });
    }
  }
  set = resolveOrgSet(db, orgId, hints.relatedNames ?? []);
  const allNames = orgSetSearchNames(set, [query]);

  /* 5. Sites: addresses on relevant pages */
  const touched = new Set<string>();
  const companyLevel: CompanyLevelFacts[] = [];
  const relevantPages: { doc: PageDoc; orgId: string }[] = [];
  for (const d of pages) {
    const rel = pageOrg(db, d, set, allNames, provenance);
    if (!rel.relevant || !rel.orgId) continue;
    relevantPages.push({ doc: d, orgId: rel.orgId });
    const pageOrgId = rel.orgId;
    const opName = orgName(db, pageOrgId);
    const addrs = distinctAddresses(d.facts);
    // Third-party pages that merely mention the company (stores, listings) do not establish a site.
    const establishesSite =
      rel.via === "domain" || d.facts.facilityTypes.length > 0 || namesMentioned(d.title ?? "", allNames).length > 0;
    const siteAddrs = establishesSite ? addrs : [];
    const companyTags = companyLevelTags(d, siteAddrs);
    const leftovers: CompanyLevelFacts = { doc: d, orgId: pageOrgId, tags: companyTags, phones: [], people: [], roles: [] };
    const siteIds = new Map<string, string>();
    for (const a of siteAddrs) {
      const t = facilityTypeFor(d, a, siteAddrs);
      const facilityId = upsertFacility(db, {
        name: `${opName} — ${a.city} site`,
        operatorOrgId: pageOrgId,
        addressLine: a.line,
        city: a.city,
        state: a.state,
        zip: a.zip,
        facilityType: t?.type ?? "unconfirmed",
        facilityTypeStatus: t ? "published" : "hypothesis",
        website: rel.via === "domain" && d.domain ? `https://${d.domain}/` : null,
        provenance,
        isDemo: mode === "fixture",
        researchedAt: now,
      });
      touched.add(facilityId);
      siteIds.set(`${a.line}|${a.zip ?? a.city}`, facilityId);
      recordAddress(pc, d, facilityId, a, opName);
      if (t) recordFacilityType(pc, d, facilityId, t);
      for (const tag of siteTagsFor(d, a, siteAddrs)) recordSiteTag(pc, d, facilityId, tag);
    }
    const siteOf = (index: number): string | null => {
      const a = nearestAddress(siteAddrs, index);
      return a ? (siteIds.get(`${a.line}|${a.zip ?? a.city}`) ?? null) : null;
    };
    // People first so their phones pair with them.
    const pairedPhones = new Set<number>();
    for (const person of d.facts.people) {
      const pi = quoteIndex(d.text, person.quote);
      const fid = siteOf(pi);
      if (!fid) {
        leftovers.people.push(person);
        continue;
      }
      const contactId = recordPerson(pc, d, { facilityId: fid, orgId: pageOrgId, person });
      for (const ph of phonesNextTo(d, person.quote)) {
        pairedPhones.add(ph.index);
        recordPhoneRoute(pc, d, { facilityId: fid, orgId: pageOrgId, phone: ph, nearAddress: true, contactId });
      }
      for (const em of d.facts.emails) {
        if (Math.abs(quoteIndex(d.text, em.quote) - pi) <= 220) recordEmail(pc, d, { facilityId: fid, contactId, email: em.email, quote: em.quote });
      }
    }
    for (const ph of d.facts.phones) {
      if (ph.isFax) continue;
      const fid = siteOf(ph.index);
      if (!fid) {
        if (!pairedPhones.has(ph.index)) leftovers.phones.push(ph);
        continue;
      }
      if (pairedPhones.has(ph.index)) continue;
      recordPhoneRoute(pc, d, { facilityId: fid, orgId: pageOrgId, phone: ph, nearAddress: true });
    }
    for (const role of d.facts.roles.filter(askableRole).slice(0, 2)) {
      const fid = siteOf(quoteIndex(d.text, role.quote));
      if (!fid) {
        leftovers.roles.push(role);
        continue;
      }
      recordRole(pc, d, { facilityId: fid, orgId: pageOrgId, role });
    }
    for (const em of d.facts.emails) {
      const fid = siteOf(quoteIndex(d.text, em.quote));
      const emailDomain = em.email.split("@")[1]?.toLowerCase() ?? null;
      const ownEmail = set.domains.some((x) => domainIs(emailDomain, x)) || (rel.via === "domain" && domainIs(emailDomain, d.domain));
      if (fid && ownEmail) recordEmail(pc, d, { facilityId: fid, email: em.email, quote: em.quote });
    }
    if (leftovers.tags.length || leftovers.phones.length || leftovers.people.length || leftovers.roles.length) companyLevel.push(leftovers);
  }

  /* 6. Candidates, territory, selection */
  set = resolveOrgSet(db, orgId, hints.relatedNames ?? []);
  const keepApart: Provenance[] = mode === "fixture" ? ["live"] : ["fixture"];
  // Candidate sites come only from orgs whose statements are this company's (root, structural links, research
  // hints). A loosely related partner's page (a tea brand or an ingredient partner of a fulfillment company) may record the partner's own site,
  // but that site never becomes a candidate, and a city it names ("F.O.B. Newark, CA") never becomes a lead site.
  const ownPages = relevantPages.filter((p) => set.factIds.includes(p.orgId));
  const leadSite = expectedCitySite(db, pc, hints, ownPages, facilitiesForOrgSet(db, set.factIds, keepApart), mode, now);
  if (leadSite) touched.add(leadSite);
  const candidates = facilitiesForOrgSet(db, set.factIds, keepApart);
  await checkTerritories(db, ctx, candidates, touched);
  const previous = briefRowForRun(db, ctx.runId);
  const sel = selectSite(db, candidates, input, previous?.facility_id ?? null);
  const siteTargets = sel.facilityId ? [sel.facilityId] : candidates;

  /* 7. Company-level statements: organization evidence, hypothesis tags at the site(s) */
  for (const cl of companyLevel) {
    const name = orgName(db, cl.orgId);
    // A loosely related partner's statements (teapigs' tea) stay on the partner: they are not the company's work at the site.
    const tagSites = siteTargets.filter((fid) => factOrgIds(db, set, [fid]).includes(cl.orgId));
    for (const tag of cl.tags) {
      const evId = recordCompanyTag(pc, cl.doc, cl.orgId, name, tag);
      for (const fid of tagSites) applyCompanyTagToSite(pc, fid, tag.kind, tag.value, evId);
    }
    for (const role of cl.roles.filter(askableRole).slice(0, 2)) recordRole(pc, cl.doc, { facilityId: sel.facilityId, orgId: cl.orgId, role });
    const paired = new Set<number>();
    for (const person of cl.people) {
      const contactId = recordPerson(pc, cl.doc, { facilityId: null, orgId: cl.orgId, person });
      const next = phonesNextTo(cl.doc, person.quote);
      for (const ph of next) {
        paired.add(ph.index);
        if (sel.facilityId) {
          recordPhoneRoute(pc, cl.doc, { facilityId: sel.facilityId, orgId: cl.orgId, phone: ph, nearAddress: false, contactId, labelPrefix: "Company page (no site stated)" });
        } else {
          recordOrgPhone(pc, cl.doc, cl.orgId, ph);
        }
      }
    }
    for (const ph of cl.phones) {
      if (paired.has(ph.index)) continue;
      recordOrgPhone(pc, cl.doc, cl.orgId, ph);
    }
  }
  if (sel.facilityId) attachOrgLevelRoutes(db, sel.facilityId, orgId);
  markResearched(db, [...touched, ...(sel.facilityId ? [sel.facilityId] : [])], now);

  /* 8. Brief */
  const built = buildBrief(db, { orgId, facilityId: sel.facilityId, input, provenance, orgSet: set, candidateIds: candidates });
  const briefStatus: BriefStatus = sel.facilityId ? "ready" : sel.needsSelection ? "needs_site_selection" : "draft";
  throwIfStopped(ctx);
  const briefId = saveBriefForRun(db, {
    runId: ctx.runId,
    orgId,
    facilityId: sel.facilityId,
    query,
    status: briefStatus,
    provenance,
    asOf: now,
    built,
    candidateIds: candidates.length > 1 ? candidates : [],
    now: ctx.now,
  });
  for (const sid of evidenceSourceIds(db, siteTargets, set.ids)) refs.add(sid, "saved", null, null);
  // Credibility review of what this run stored (identity, duplicates, evidence, contacts, routes, the brief).
  revalidateAfterWrite(db, ctx.now, { facilityIds: [...new Set([...touched, ...candidates])], briefIds: briefId ? [briefId] : [], orgIds: set.ids }, ctx.log);
  ctx.log(`Brief ${briefStatus}: ${built.content.headline}`);

  if (outcome.interruption) {
    // The partial results above are saved; a retry upserts the same records (no duplicates). A setup problem that
    // stopped the job (credit / billing, denied access, a rejected key on a continuation) is Setup needed (pending):
    // retrying cannot fix it. Anything else shows Retry (failed).
    const message = providerErrorMessage(outcome.interruption, research.name);
    ctx.log(message);
    return {
      status: isSetupError(outcome.interruption) ? "pending" : "failed",
      mode,
      briefId,
      queries,
      statusReason: message,
      sources: refs.list(),
      sufficientForDiscovery: sufficientFor(db, siteTargets, set),
      error: message,
    };
  }

  const reasonParts: string[] = [];
  if (sel.reason) reasonParts.push(sel.reason.replace(/\.?$/, "."));
  if (!candidates.length) reasonParts.push("No operating facility address found.");
  if (unreadable) reasonParts.push(`${unreadable} page${unreadable === 1 ? "" : "s"} could not be read.`);
  const status: CompanyResearchResult["status"] = sel.facilityId ? "succeeded" : sel.needsSelection ? "needs_selection" : "partial";
  return {
    status,
    mode,
    briefId,
    queries,
    statusReason: reasonParts.length ? reasonParts.join(" ") : null,
    sources: refs.list(),
    sufficientForDiscovery: sufficientFor(db, siteTargets, set),
  };
}

function uniqStrings(xs: string[]): string[] {
  const out: string[] = [];
  for (const x of xs) {
    const t = squish(x ?? "");
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The batch lead names a city ("Newark, CA") but no stored site there has a street address yet: when a relevant
 * page names that city, keep it as a city-only candidate (type unconfirmed, territory unverified) with the quote.
 * A shipping point or a city mention is a lead to verify, never a confirmed plant.
 */
function expectedCitySite(
  db: DB,
  pc: PersistCtx,
  hints: NonNullable<CompanyResearchInput["hints"]>,
  pages: { doc: PageDoc; orgId: string }[],
  candidates: string[],
  mode: RunMode,
  now: string,
): string | null {
  const city = hints.expectedCity?.trim();
  if (!city) return null;
  const st = hints.expectedState?.trim() ?? null;
  const has = candidates.some((id) => (getFacilityRow(db, id)?.city ?? "").toLowerCase() === city.toLowerCase());
  if (has) return null;
  const stateName = st ? (US_STATES[st.toUpperCase()] ?? st) : null;
  const statePart = st ? `(?:${escapeRe(st)}|${escapeRe(stateName ?? st)})\\b` : "[A-Z]";
  const re = new RegExp(`\\b${escapeRe(city)}\\s*,\\s*${statePart}`, "i");
  for (const { doc, orgId } of pages) {
    const m = re.exec(doc.text);
    if (!m) continue;
    const opName = orgName(db, orgId);
    const facilityId = upsertFacility(db, {
      name: `${opName} — ${city} site`,
      operatorOrgId: orgId,
      city,
      state: st,
      facilityType: "unconfirmed",
      facilityTypeStatus: "hypothesis",
      provenance: pc.provenance,
      isDemo: mode === "fixture",
      researchedAt: now,
    });
    addEvidence(db, {
      subjectType: "facility",
      subjectId: facilityId,
      field: "location",
      claim: `${doc.domain ?? "A source"} names ${city}${st ? `, ${st}` : ""} in connection with ${opName}; no street address or operator is stated for it.`,
      value: `${city}${st ? `, ${st}` : ""}`,
      status: "published",
      quote: quoteAround(doc.text, m.index, m.index + m[0].length),
      sourceId: doc.sourceId,
      observedAt: doc.observedAt,
      retrievedAt: doc.retrievedAt,
      provenance: pc.provenance,
      runId: pc.runId,
    });
    return facilityId;
  }
  return null;
}

function hasSavedEvidence(db: DB, sourceId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM evidence WHERE source_id = ? AND provenance = 'saved' LIMIT 1`).get(sourceId);
}

/**
 * Live research did not run (no provider, a setup problem) or failed before gathering anything: keep what is already
 * known. A live/fixture brief from an earlier attempt of this run stays untouched; otherwise the saved-research brief
 * (provenance "saved", original date) is attached. `status`: pending = Setup needed, failed = Retry.
 */
async function keepSavedWork(
  db: DB,
  input: CompanyResearchInput,
  ctx: ResearchContext,
  orgId: string,
  query: string,
  queries: string[],
  refs: SourceRefs,
  status: "pending" | "failed",
  message: string,
  opts: { error?: boolean } = {},
): Promise<CompanyResearchResult> {
  ctx.log(message);
  const error = opts.error === false ? undefined : message;
  const existing = briefRowForRun(db, ctx.runId);
  if (existing && existing.provenance !== "saved") {
    // Keep the earlier live brief untouched.
    const set = resolveOrgSet(db, orgId, input.hints?.relatedNames ?? []);
    const sites = existing.facility_id ? [existing.facility_id] : parseJson<string[]>(existing.candidates_json, []);
    return {
      status,
      mode: existing.provenance === "fixture" ? "fixture" : "live",
      briefId: existing.id,
      queries,
      statusReason: `${withPeriod(message)} Showing the brief from ${fmtDay(existing.as_of) ?? existing.as_of}.`,
      sources: refs.list(),
      sufficientForDiscovery: sufficientFor(db, sites, set),
      error,
    };
  }
  const saved = await buildSavedBrief(db, input, ctx, orgId, query);
  for (const s of saved.sources) refs.add(s.sourceId, s.role, s.query, s.rank);
  const statusReason = saved.briefId
    ? `${withPeriod(message)} Showing saved research from ${fmtDay(saved.asOf) ?? saved.asOf}.${saved.selectionReason ? ` ${withPeriod(saved.selectionReason)}` : ""}`
    : `${withPeriod(message)} No saved research for this company yet.`;
  return {
    status,
    mode: "saved",
    briefId: saved.briefId,
    queries,
    statusReason,
    sources: refs.list(),
    sufficientForDiscovery: saved.sufficient,
    error,
  };
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export async function executeCompanyResearch(db: DB, input: CompanyResearchInput, ctx: ResearchContext): Promise<CompanyResearchResult> {
  const query = squish(input.query ?? "");
  const mode = modeOf(ctx);
  if (!query) {
    return {
      status: "failed",
      mode,
      briefId: null,
      queries: [],
      statusReason: "Enter a company name or domain to research.",
      sources: [],
      sufficientForDiscovery: false,
      error: "Empty research query",
    };
  }
  const { orgId } = resolveQueryOrg(db, query, mode === "saved" ? "manual" : mode);

  if (!ctx.research) {
    // No ANTHROPIC_API_KEY: saved research only; live research stays pending (Setup needed).
    return keepSavedWork(db, input, ctx, orgId, query, [], new SourceRefs(), "pending", SEARCH_NOT_CONFIGURED_REASON, { error: false });
  }
  return liveResearch(db, input, ctx, orgId, query);
}

/** The rep picks one of several matching sites; completes the brief for that plant. */
export function selectBriefSite(db: DB, briefId: string, facilityId: string): BriefView {
  const row = getBriefRow(db, briefId);
  if (!row) throw new BriefSelectionError(404, "Brief not found");
  const candidates = parseJson<string[]>(row.candidates_json, []);
  const allowed = candidates.length ? candidates : row.facility_id ? [row.facility_id] : [];
  if (!allowed.includes(facilityId)) throw new BriefSelectionError(400, "That facility is not one of this brief's candidate sites");
  if (!row.org_id) throw new BriefSelectionError(400, "This brief has no researched company");
  const input: CompanyResearchInput = runInputFor(db, row.run_id) ?? { query: row.query };
  const set = resolveOrgSet(db, row.org_id, input.hints?.relatedNames ?? []);
  const now = new Date();
  db.transaction(() => {
    attachOrgLevelRoutes(db, facilityId, row.org_id!);
    const built = buildBrief(db, {
      orgId: row.org_id!,
      facilityId,
      input: { ...input, selectedFacilityId: facilityId },
      provenance: row.provenance,
      orgSet: set,
      candidateIds: candidates,
    });
    const status: BriefStatus = row.provenance === "saved" ? "saved_only" : "ready";
    saveBriefForRun(db, {
      briefId: row.id,
      runId: row.run_id,
      orgId: row.org_id!,
      facilityId,
      query: row.query,
      status,
      provenance: row.provenance,
      asOf: row.as_of,
      built,
      candidateIds: candidates,
      now,
    });
    markResearched(db, [facilityId], nowIso(now));
    revalidateAfterWrite(db, now, { facilityIds: [facilityId], briefIds: [row.id] });
    if (row.run_id) {
      // Keep the rep's choice on the run input so a retry researches the same plant.
      const run = db.prepare(`SELECT input_json FROM runs WHERE id = ?`).get(row.run_id) as { input_json: string } | undefined;
      if (run) {
        const runInput = parseJson<CompanyResearchInput>(run.input_json, input);
        db.prepare(`UPDATE runs SET input_json = ?, updated_at = ? WHERE id = ?`).run(
          JSON.stringify({ ...runInput, selectedFacilityId: facilityId }),
          nowIso(now),
          row.run_id,
        );
      }
    }
  }).immediate();
  if (row.run_id) {
    // needs_selection -> succeeded, sufficiency for this brief version, and re-queue discovery runs waiting on it.
    markRunBriefReady(db, row.run_id, {
      briefId: row.id,
      sufficientForDiscovery: sufficientFor(db, [facilityId], set),
      status: "succeeded",
      statusReason: "Site selected by the rep.",
      now,
    });
  }
  const view = getBriefViewImpl(db, row.id);
  if (!view) throw new BriefSelectionError(404, "Brief not found");
  return view;
}

export function getBriefView(db: DB, briefId: string): BriefView | null {
  return getBriefViewImpl(db, briefId);
}

export function listBriefs(db: DB): BriefSummary[] {
  return listBriefsImpl(db);
}

/** Brief summaries for facilities (used by facility detail). */
export function briefSummariesForFacility(db: DB, facilityId: string): BriefSummary[] {
  return briefSummariesForFacilityImpl(db, facilityId);
}

