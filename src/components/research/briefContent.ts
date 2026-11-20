/**
 * Pure helpers for the Company Brief (no React, unit-tested).
 *
 * 1. `normalizeBriefContent`: defensive normalization of a stored BriefContent. Briefs are saved JSON: an older or
 *    saved brief may omit fields, and the page must still render. Missing values stay empty, never invented.
 * 2. Call prep (docs/audit spec §2): the first panel of the brief answers, in this order, which site, one sourced
 *    fact about physical operations, the most important unknown, the best route, and one opener. Everything here
 *    picks from saved fields deterministically; nothing writes or rewords research.
 * 3. Evidence: scope and acceptance of a cited line, date wording with its kind, and grouping of repeated excerpts
 *    (the original rows stay available).
 */
import {
  FACILITY_TYPE_LABEL,
  type BriefContent,
  type CitedText,
  type EvidenceAcceptance,
  type EvidenceScope,
  type EvidenceStatus,
  type RouteType,
} from "@/lib/types";
import type { BriefDerivedSearch, BriefView, EvidenceView, SourceView } from "@/lib/api-types";
import { evidenceDates, researchMatchAction, type MatchAction } from "@/lib/client/vocabulary";
import { isResearchNote, sourceKey } from "@/lib/client/sources";

const cited = (c: Partial<CitedText> | null | undefined): CitedText => ({
  text: typeof c?.text === "string" ? c.text : "",
  status: c?.status ?? "hypothesis",
  evidenceIds: Array.isArray(c?.evidenceIds) ? c!.evidenceIds : [],
});
const arr = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);
const org = (o: { orgId: string | null; name: string | null } | null | undefined) => ({ orgId: o?.orgId ?? null, name: o?.name ?? null });

export function normalizeBriefContent(raw: Partial<BriefContent> | null | undefined): BriefContent {
  const c = (raw ?? {}) as Partial<BriefContent>;
  const site = (c.site ?? {}) as Partial<BriefContent["site"]>;
  const companies = (c.companies ?? {}) as Partial<BriefContent["companies"]>;
  const wd = (c.worthDiscussing ?? {}) as Partial<BriefContent["worthDiscussing"]>;
  const who = (c.whoKnowsTheWork ?? {}) as Partial<BriefContent["whoKnowsTheWork"]>;
  const talk = (c.talkTrack ?? {}) as Partial<BriefContent["talkTrack"]>;
  const formic = (c.formic ?? {}) as Partial<BriefContent["formic"]>;
  return {
    headline: c.headline ?? "",
    site: {
      facilityId: site.facilityId ?? null,
      whatHappensHere: cited(site.whatHappensHere),
      facilityType: site.facilityType ?? "unconfirmed",
      address: site.address ?? null,
      territoryLabel: site.territoryLabel ?? "",
    },
    companies: {
      brand: org(companies.brand),
      operator: org(companies.operator),
      parent: org(companies.parent),
      relationshipNotes: arr(companies.relationshipNotes).map(cited),
    },
    worthDiscussing: {
      tags: arr(wd.tags),
      workSteps: arr(wd.workSteps).map(cited),
      openQuestions: arr(wd.openQuestions).filter((q): q is string => typeof q === "string" && q.trim() !== ""),
    },
    whoKnowsTheWork: {
      targetRoles: arr(who.targetRoles),
      contacts: arr(who.contacts),
      bestRoute: who.bestRoute ?? null,
      emailFallback: who.emailFallback ?? null,
    },
    talkTrack: {
      switchboardOpener: talk.switchboardOpener ?? "",
      operatorOpener: talk.operatorOpener ?? "",
      followUps: arr(talk.followUps).filter((x): x is string => typeof x === "string" && x.trim() !== ""),
      voicemail: talk.voicemail ?? "",
      question: talk.question ?? "",
      // Credibility review fields: kept only when the stored brief has them (absent = site verified, per the contract).
      ...(typeof talk.siteVerified === "boolean" ? { siteVerified: talk.siteVerified } : {}),
      ...(typeof talk.verifyQuestion === "string" && talk.verifyQuestion.trim() ? { verifyQuestion: talk.verifyQuestion.trim() } : {}),
      // Pilot pass (rules v3): "Packing method unconfirmed" beside the stored question when no packing step is confirmed.
      ...(typeof talk.unconfirmedNote === "string" && talk.unconfirmedNote.trim() ? { unconfirmedNote: talk.unconfirmedNote.trim() } : {}),
    },
    formic: {
      internalCustomers: arr(formic.internalCustomers),
      publicDeployments: arr(formic.publicDeployments),
      possibleIntroductions: arr(formic.possibleIntroductions),
    },
    peers: arr(c.peers),
    strongestEvidence: c.strongestEvidence && c.strongestEvidence.text ? cited(c.strongestEvidence) : null,
    keyUnknown: c.keyUnknown ?? "",
    nextStep: c.nextStep ?? "",
  };
}

const normText = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The "Ask" line repeats nothing: the operator opener usually ends with the question, so it shows only when no
 * displayed script (openers, the two follow-ups shown) already contains it.
 */
export function showAskLine(talk: BriefContent["talkTrack"]): boolean {
  const q = normText(talk.question);
  if (!q) return false;
  return ![talk.switchboardOpener, talk.operatorOpener, ...talk.followUps.slice(0, 2)].some((t) => normText(t).includes(q));
}

/**
 * The site line ("Production plant — crackers") already names the facility type and carries its badge. A separate
 * type adds something only when that line does not name the type, or when the facility's live type status differs
 * from the one saved with the brief.
 */
export function showSiteTypeRow(site: BriefContent["site"], liveStatus: EvidenceStatus | null | undefined): boolean {
  const typeLabel = normText(FACILITY_TYPE_LABEL[site.facilityType] ?? "");
  if (!typeLabel || !normText(site.whatHappensHere.text).startsWith(typeLabel)) return true;
  return !!liveStatus && liveStatus !== site.whatHappensHere.status;
}

/* ------------------------------------------------------------------ */
/* Evidence behind a cited line                                        */
/* ------------------------------------------------------------------ */

const urlKey = (url: string) => url.trim().toLowerCase();

/**
 * Evidence rows behind a cited line that can be shown as its support: resolved, with a source, one per URL, and
 * never a rejected row (rejected evidence is kept for audit, not shown as support).
 */
export function citedEvidence(ids: readonly string[], byId: ReadonlyMap<string, EvidenceView>, max = 2): EvidenceView[] {
  const out: EvidenceView[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const e = byId.get(id);
    if (!e?.source || e.acceptance === "rejected") continue;
    const key = urlKey(e.source.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

function resolved(ids: readonly string[], byId: ReadonlyMap<string, EvidenceView>): EvidenceView[] {
  return ids.map((id) => byId.get(id)).filter((e): e is EvidenceView => !!e);
}

/**
 * Acceptance of a cited line from its evidence: "rejected" when every resolved row is rejected, "weak" when none is
 * accepted but some are weak, else "accepted". Null when nothing resolves or no row has been validated yet.
 */
export function citedAcceptance(c: Pick<CitedText, "evidenceIds">, byId: ReadonlyMap<string, EvidenceView>): EvidenceAcceptance | null {
  const ev = resolved(c.evidenceIds, byId);
  if (!ev.length || ev.every((e) => !e.acceptance)) return null;
  // Absent acceptance means "not yet validated", which the contract treats as accepted.
  if (ev.some((e) => !e.acceptance || e.acceptance === "accepted")) return "accepted";
  if (ev.some((e) => e.acceptance === "weak")) return "weak";
  return "rejected";
}

function yearOf(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
}

/**
 * What a cited line supports. A hypothesis is "unverified". Otherwise the strongest scope among its non-rejected
 * evidence rows (this site > historical > company-wide > unverified). Null when the rows carry no scope yet.
 */
export function citedScope(
  c: Pick<CitedText, "evidenceIds" | "status">,
  byId: ReadonlyMap<string, EvidenceView>,
): { scope: EvidenceScope; year: number | null } | null {
  if (c.status === "hypothesis") return { scope: "unverified", year: null };
  const ev = resolved(c.evidenceIds, byId).filter((e) => e.acceptance !== "rejected" && e.scope);
  if (!ev.length) return null;
  for (const scope of ["site", "historical", "company", "unverified"] as const) {
    const hit = ev.find((e) => e.scope === scope);
    if (hit) return { scope, year: scope === "historical" ? yearOf(hit.source?.publishedAt) : null };
  }
  return null;
}

/**
 * A source's dates with their kind, e.g. "Documented in 2022 · Retrieved Nov 18, 2026", "Page date unknown ·
 * Retrieved Jul 31, 2026" or "Dated Aug 7, 2025 · Confirmed by rep Nov 20, 2026". Rep- or call-confirmed evidence
 * reads as a confirmation (dated by when it was recorded), not a retrieval.
 */
export function sourceDatesText(
  source: Pick<SourceView, "publishedAt" | "retrievedAt"> | null,
  opts: { retrievedAt?: string | null; field?: string | null; status?: EvidenceStatus | null; observedAt?: string | null; now?: Date } = {},
): string {
  const confirmedBy = opts.status === "rep_confirmed" ? "rep" : opts.status === "call_confirmed" ? "call" : null;
  const parts = evidenceDates({
    publishedAt: source?.publishedAt ?? null,
    retrievedAt: opts.retrievedAt || source?.retrievedAt || null,
    confirmedAt: confirmedBy ? opts.observedAt ?? null : null,
    confirmedBy,
    field: opts.field ?? null,
    now: opts.now,
  });
  return [parts.source, parts.checked].filter(Boolean).join(" · ");
}

/* ------------------------------------------------------------------ */
/* Call prep                                                           */
/* ------------------------------------------------------------------ */

/**
 * Whether the physical site is verified. The brief carries `talkTrack.siteVerified` once the credibility review has
 * rebuilt it (absent = verified, per the contract). An older brief without the flag still counts as unverified when
 * it names no street address and an unconfirmed site type, or when the facility record is held for review.
 */
export function isSiteVerified(c: BriefContent, facilityReview?: string | null): boolean {
  if (facilityReview === "needs_review") return false;
  if (typeof c.talkTrack.siteVerified === "boolean") return c.talkTrack.siteVerified;
  return !(c.site.facilityType === "unconfirmed" && !c.site.address);
}

export interface CallPrepFact {
  cited: CitedText;
  /** "site": the brief's own site line; "strongest": its strongest evidence line. */
  from: "site" | "strongest";
}

/**
 * The one sourced fact about physical operations shown first. Preference: a verified line (not a hypothesis) whose
 * support is not only weak, then site scope, then a line with a saved source. The site line wins ties.
 */
export function callPrepFact(c: BriefContent, byId: ReadonlyMap<string, EvidenceView>): CallPrepFact | null {
  const candidates: CallPrepFact[] = [];
  if (c.site.whatHappensHere.text.trim()) candidates.push({ cited: c.site.whatHappensHere, from: "site" });
  if (c.strongestEvidence?.text.trim()) candidates.push({ cited: c.strongestEvidence, from: "strongest" });
  if (!candidates.length) return null;
  const score = (f: CallPrepFact) => {
    const acceptance = citedAcceptance(f.cited, byId);
    const verified = f.cited.status !== "hypothesis" && acceptance !== "weak" && acceptance !== "rejected";
    const scope = citedScope(f.cited, byId)?.scope;
    const sourced = citedEvidence(f.cited.evidenceIds, byId, 1).length > 0;
    return (verified ? 4 : 0) + (scope === "site" ? 2 : 0) + (sourced ? 1 : 0);
  };
  let best = candidates[0];
  for (const f of candidates.slice(1)) if (score(f) > score(best)) best = f;
  return best;
}

/** The most important unknown: the brief's key unknown, else its first open question. */
export function callPrepUnknown(c: BriefContent): string | null {
  const k = c.keyUnknown.trim();
  if (k) return k;
  const q = c.worthDiscussing.openQuestions[0]?.trim();
  return q || null;
}

export interface CallPrepOpener {
  /** "Say this" for a verified site; "Verify first" when the site is unresolved. */
  label: "Say this" | "Verify first";
  text: string;
  kind: "operator" | "switchboard" | "question" | "verify" | "next_step";
}

/**
 * One usable opener. For an unresolved site the opener is the site-verification question (or the brief's next step
 * when no question was saved): never a packaging question about a site nobody has confirmed. For a verified site,
 * the operator opener when the best route reaches a named person (direct line or referral), else the switchboard
 * opener.
 */
export function callPrepOpener(c: BriefContent, opts: { siteVerified: boolean; routeType: RouteType | null }): CallPrepOpener | null {
  const t = c.talkTrack;
  if (!opts.siteVerified) {
    if (t.verifyQuestion?.trim()) return { label: "Verify first", text: t.verifyQuestion.trim(), kind: "verify" };
    if (c.nextStep.trim()) return { label: "Verify first", text: c.nextStep.trim(), kind: "next_step" };
    return null;
  }
  const personal = opts.routeType === "direct_line" || opts.routeType === "referral";
  if (personal && t.operatorOpener.trim()) return { label: "Say this", text: t.operatorOpener.trim(), kind: "operator" };
  if (t.switchboardOpener.trim()) return { label: "Say this", text: t.switchboardOpener.trim(), kind: "switchboard" };
  if (t.operatorOpener.trim()) return { label: "Say this", text: t.operatorOpener.trim(), kind: "operator" };
  if (t.question.trim()) return { label: "Say this", text: t.question.trim(), kind: "question" };
  return null;
}

/* ------------------------------------------------------------------ */
/* Grouped evidence                                                    */
/* ------------------------------------------------------------------ */

export interface EvidenceGroup {
  key: string;
  source: SourceView | null;
  /** The excerpt shown once for the group (null for rows saved without a quote). */
  quote: string | null;
  /** Every evidence row that cites this excerpt, in the order received (the claims it supports). */
  rows: EvidenceView[];
}

const quoteKey = (q: string) => q.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Group repeated excerpts for display: one group per (source URL + excerpt). Rows without an excerpt group by source
 * and claim. Order follows the first appearance; every original row stays in its group.
 */
export function groupEvidence(evidence: readonly EvidenceView[]): EvidenceGroup[] {
  const groups = new Map<string, EvidenceGroup>();
  for (const e of evidence) {
    const src = e.source ? urlKey(e.source.url) : `nosource:${e.id}`;
    const body = e.quote?.trim() ? `q:${quoteKey(e.quote)}` : `c:${quoteKey(e.claim)}`;
    const key = `${src}|${body}`;
    const g = groups.get(key);
    if (g) g.rows.push(e);
    else groups.set(key, { key, source: e.source, quote: e.quote?.trim() || null, rows: [e] });
  }
  return [...groups.values()];
}

/**
 * Number of distinct sources behind a list of evidence rows: one per document (sourceKey: scheme, www., fragment,
 * tracking parameters and a trailing slash ignored), the same grouping as the source index. Research notes (stored
 * questions) are not sources; rows without a source count once each.
 */
export function sourceCount(evidence: readonly EvidenceView[]): number {
  const keys = new Set(evidence.filter((e) => !isResearchNote(e)).map((e) => (e.source?.url ? sourceKey(e.source.url) : `nosource:${e.id}`)));
  return keys.size;
}

/* ------------------------------------------------------------------ */
/* Brief role and local matches (docs/pilot/IMPLEMENTATION_PLAN.md UB1–UB3) */
/* ------------------------------------------------------------------ */

export type BriefRole = NonNullable<BriefView["role"]>;

/**
 * The brief's role. The read model sends it; an older payload falls back to the same rule: needs_site while a site is
 * being picked; local_target inside the territory; reference outside it when the brief seeds a saved search. An
 * outside or unverified brief that seeds no search has no role (it is not presented as a reference).
 */
export function briefRole(b: Pick<BriefView, "role" | "status" | "territoryStatus" | "derivedSearches">): BriefRole | null {
  if (b.role) return b.role;
  if (b.status === "needs_site_selection") return "needs_site";
  if (b.territoryStatus === "inside") return "local_target";
  if (b.territoryStatus === "outside" && (b.derivedSearches?.length ?? 0) > 0) return "reference";
  return null;
}

/** A local target keeps the call-prep-first layout; every other brief leads with its local matches. */
export function isLocalTargetLayout(b: Pick<BriefView, "role" | "status" | "territoryStatus" | "derivedSearches">): boolean {
  const role = briefRole(b);
  if (role === "local_target") return true;
  if (role === "needs_site") return b.territoryStatus === "inside";
  return false;
}

export type LocalMatchVariant = "eligible" | "unreviewed" | "held" | "zero" | "running" | "failed";

export interface LocalMatchRow {
  search: BriefDerivedSearch;
  variant: LocalMatchVariant;
  /** researchMatchAction(...) for the finished variants (label, target, beneath, secondary). */
  action: MatchAction;
}

const RUNNING = new Set(["pending", "queued", "running"]);

/** What the brief offers for one derived search (decision 2 counts; never loosened). */
export function localMatchRow(search: BriefDerivedSearch): LocalMatchRow {
  const counted = search.eligibleCount != null || search.reviewCount != null;
  const action = researchMatchAction({
    eligible: search.eligibleCount ?? null,
    review: search.reviewCount ?? null,
    removed: search.removedCount ?? null,
    resultCount: search.resultCount,
    status: search.status,
  });
  const e = search.eligibleCount ?? 0;
  const r = search.reviewCount ?? 0;
  let variant: LocalMatchVariant;
  if (counted && e > 0) variant = "eligible";
  else if (counted && r > 0) variant = "held";
  else if (RUNNING.has(search.status)) variant = "running";
  else if (search.status === "failed" || search.status === "blocked") variant = "failed";
  else if (!counted && search.resultCount > 0) variant = "unreviewed";
  else variant = "zero";
  return { search, variant, action };
}

const VARIANT_RANK: Record<LocalMatchVariant, number> = { eligible: 0, unreviewed: 1, held: 2, zero: 3, running: 4, failed: 5 };

/** The derived searches, the one that should lead first (eligible, then unreviewed results, held, zero, running, failed; ties keep their order). */
export function localMatchRows(searches: readonly BriefDerivedSearch[]): LocalMatchRow[] {
  return searches
    .map((s, i) => ({ row: localMatchRow(s), i }))
    .sort((a, b) => VARIANT_RANK[a.row.variant] - VARIANT_RANK[b.row.variant] || a.i - b.i)
    .map((x) => x.row);
}

/** Variants whose action is the page's one filled button when they lead. */
export function leadsWithPrimary(v: LocalMatchVariant): boolean {
  return v === "eligible" || v === "unreviewed" || v === "held" || v === "zero";
}

export interface SourceGroup {
  key: string;
  source: SourceView | null;
  /** The distinct excerpts read from this source, each once with every row that cites it. */
  excerpts: EvidenceGroup[];
  /** Every evidence row from this source, in the order received. */
  rows: EvidenceView[];
}

/**
 * Evidence grouped by source, then by excerpt: one group per source page (URL), listing each distinct excerpt once.
 * Rows saved without a source stay one group each. Order follows the first appearance; no row is dropped.
 */
export function groupEvidenceBySource(evidence: readonly EvidenceView[]): SourceGroup[] {
  const out = new Map<string, SourceGroup>();
  for (const g of groupEvidence(evidence)) {
    const key = g.source ? urlKey(g.source.url) : `nosource:${g.rows[0].id}`;
    const sg = out.get(key);
    if (sg) {
      sg.excerpts.push(g);
      sg.rows.push(...g.rows);
    } else {
      out.set(key, { key, source: g.source, excerpts: [g], rows: [...g.rows] });
    }
  }
  return [...out.values()];
}

/** The most recently retrieved row (its own retrieval date, else its source's); ties keep the first. */
export function newestRow(rows: readonly EvidenceView[]): EvidenceView {
  const at = (e: EvidenceView) => e.retrievedAt || e.source?.retrievedAt || e.observedAt || "";
  return rows.reduce((best, e) => (at(e) > at(best) ? e : best), rows[0]);
}
