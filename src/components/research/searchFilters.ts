/**
 * Pure grouping and filtering for a saved search's result rows (no React, unit-tested).
 *
 * Groups follow the credibility review (absent review fields = eligible) and the server's eligibility rule
 * (src/lib/read.ts searchCounts: eligible = facility and result eligible, inside the territory, not do not contact):
 * eligible rows are the selectable list; rows the review passed but that are do not contact or not inside the
 * territory are listed with that reason (no checkbox, never counted or added); rows held for review are listed with
 * their reason (no checkbox); rows whose only basis failed validation sit behind "Removed by validation", and rows a
 * rep rejected behind "Rejected by a rep", one entry per distinct facility in each; a record linked as the same site
 * as another result is shown on that result's row instead of as a second prospect.
 *
 * Filters are named after real attributes: match kind, callability, and ChemE-relevant processes found in the
 * match's own evidence. Within a group chips are OR'ed; across groups they are AND'ed.
 */
import type { SearchResultView, SourceView } from "@/lib/api-types";
import { PROCESS_FILTERS, type MatchKind } from "@/lib/types";
import {
  DNC_LABEL,
  MATCH_KIND_LABEL,
  NEEDS_NAME_CODES,
  NEEDS_NUMBER_LABEL,
  RESULT_REVIEW_LABEL,
  TERRITORY_LABEL,
  isDuplicateReason,
  isIdentityReason,
  listingFallback,
  orderReviewReasons,
} from "@/lib/client/vocabulary";
import { identityQuestion } from "@/lib/talktrack";

export type RouteFilter = "callable" | "needs_number";
export type ProcessFilter = (typeof PROCESS_FILTERS)[number];

export interface SearchFilterState {
  kinds: MatchKind[];
  route: RouteFilter[];
  processes: ProcessFilter[];
  text: string;
}

export const EMPTY_FILTERS: SearchFilterState = { kinds: [], route: [], processes: [], text: "" };

/** Chip labels are the shared match-kind labels (vocabulary.ts), so chips, rows and the brief read the same. */
export const MATCH_KIND_CHIP: Record<MatchKind, string> = MATCH_KIND_LABEL;

export const ROUTE_CHIP: Record<RouteFilter, string> = {
  callable: "Callable",
  needs_number: NEEDS_NUMBER_LABEL,
};

/* ------------------------------------------------------------------ */
/* Review groups                                                       */
/* ------------------------------------------------------------------ */

export type ResultGroup = "eligible" | "review" | "removed" | "linked";

/**
 * Which group a row belongs to. The result's own status wins for "removed" (its basis failed validation); a
 * facility under review holds every row it appears in; "linked" marks the same site as another record.
 */
export function resultGroup(r: Pick<SearchResultView, "reviewStatus" | "facility">): ResultGroup {
  if (r.reviewStatus === "unsupported") return "removed";
  if (r.reviewStatus === "linked" || r.facility.reviewStatus === "linked") return "linked";
  if (r.reviewStatus === "needs_review" || r.facility.reviewStatus === "needs_review") return "review";
  return "eligible";
}

/** Why a row the review passed still cannot be selected, counted as eligible or added to a campaign. */
export type ContactBlock = "dnc" | "outside" | "unverified";

/**
 * The server's eligibility rule beyond the review (read.ts searchCounts): a do-not-contact facility, or one not
 * confirmed inside the territory, is never eligible. Null when the facility can be worked from this list.
 */
export function contactBlock(r: Pick<SearchResultView, "facility">): ContactBlock | null {
  if (r.facility.dnc) return "dnc";
  const t = r.facility.territoryStatus;
  if (t === "outside") return "outside";
  if (t === "unverified") return "unverified";
  return null;
}

/** The block in the shared vocabulary words: "Do not contact", "Outside territory", "Territory unverified". */
export const CONTACT_BLOCK_LABEL: Record<ContactBlock, string> = {
  dnc: DNC_LABEL,
  outside: TERRITORY_LABEL.outside,
  unverified: TERRITORY_LABEL.unverified,
};

/** Heading of the blocked group: "Do not contact (1)", "Outside territory (2)", "Do not contact or outside territory (3)". */
export function blockedGroupTitle(rows: Pick<SearchResultView, "facility">[]): string {
  const kinds = (["dnc", "outside", "unverified"] as ContactBlock[]).filter((k) => rows.some((r) => contactBlock(r) === k));
  const words = kinds.map((k, i) => (i === 0 ? CONTACT_BLOCK_LABEL[k] : CONTACT_BLOCK_LABEL[k].toLowerCase()));
  return `${words.join(" or ") || DNC_LABEL} (${rows.length})`;
}

/** Why the blocked group is not counted, in words that match its rows. */
export function blockedGroupNote(rows: Pick<SearchResultView, "facility">[]): string {
  const dnc = rows.some((r) => contactBlock(r) === "dnc");
  const territory = rows.some((r) => {
    const b = contactBlock(r);
    return !!b && b !== "dnc";
  });
  if (dnc && territory) return "Not counted as eligible and not selectable for a campaign: each is marked do not contact or is not confirmed inside the territory.";
  if (dnc) return "Not counted as eligible and not selectable for a campaign: marked do not contact.";
  return "Not counted as eligible and not selectable for a campaign until the site is confirmed inside the territory.";
}

/** A rep rejected this match or its site (review reason rep_rejected): not an automatic evidence failure. */
export function isRepRejected(r: Pick<SearchResultView, "reviewReasons" | "facility">): boolean {
  return [...(r.reviewReasons ?? []), ...(r.facility.reviewReasons ?? [])].some((x) => x.code === "rep_rejected");
}

/** Label of a row a rep rejected (its own decision, not an automatic evidence failure). */
export const REJECTED_BY_REP_LABEL = "Rejected by a rep";

/** The generic stored texts of a rep rejection: the label already says it, so they are not repeated after it. */
const GENERIC_REJECTION = /^(?:removed by a rep|rejected by a rep)\.?$/i;

/** A rep rejection's own reason, without the generic "Removed by a rep" text the label already says ("" when none). */
export function rejectionReasonText(r: Pick<SearchResultView, "reviewReasons" | "facility">): string {
  const texts = [...(r.reviewReasons ?? []), ...(r.facility.reviewReasons ?? [])]
    .map((x) => x.text?.trim())
    .filter((t): t is string => !!t && !GENERIC_REJECTION.test(t));
  return [...new Set(texts)].join(" ");
}

export interface GroupedResults {
  /** Selectable rows (each may carry linked same-site records shown on it): eligible, inside the territory, not DNC. */
  eligible: SearchResultView[];
  /** Passed the review but do not contact or not inside the territory: listed with that reason, never selectable or counted. */
  blocked: SearchResultView[];
  /** Held for review: listed with their reason, never selectable or counted as eligible. */
  review: SearchResultView[];
  /** Kept but hidden behind "Removed by validation (N)": one row per distinct facility. */
  removed: SearchResultView[];
  /** Kept but hidden behind "Rejected by a rep (N)": one row per distinct facility. */
  rejected: SearchResultView[];
  /** Same-site records shown on another row, keyed by the facility id of the row that shows them. */
  linkedOn: Map<string, SearchResultView[]>;
  /** True when any row carries a review status (eligibility has been computed for this search). */
  reviewed: boolean;
}

/**
 * Split rows into eligible / blocked / review / removed / rejected, keyed like the server's counts (distinct canonical
 * facilities). A linked row folds into the row of the facility it is linked to when that facility is in this search;
 * otherwise it stays visible where its own status puts it (with its "same site as" note), so no record disappears. A
 * removed same-site record folds into its canonical facility's row, removed or not, so one site is listed once.
 */
export function groupResults(results: SearchResultView[]): GroupedResults {
  const out: GroupedResults = { eligible: [], blocked: [], review: [], removed: [], rejected: [], linkedOn: new Map(), reviewed: false };
  const ids = new Set(results.map((r) => r.facility.id));
  const targetOf = (r: SearchResultView): string | null => {
    const t = r.facility.linkedTo?.facilityId;
    return t && t !== r.facility.id && ids.has(t) ? t : null;
  };
  const fold = (target: string, r: SearchResultView) => {
    const list = out.linkedOn.get(target) ?? [];
    list.push(r);
    out.linkedOn.set(target, list);
  };
  const live = new Set<string>();
  const removedByKey = new Map<string, SearchResultView[]>();
  for (const r of results) {
    if (r.reviewStatus || r.facility.reviewStatus) out.reviewed = true;
    const g = resultGroup(r);
    if (g === "removed") {
      const key = targetOf(r) ?? r.facility.id;
      removedByKey.set(key, [...(removedByKey.get(key) ?? []), r]);
      continue;
    }
    if (g === "linked") {
      const target = targetOf(r);
      if (target) {
        fold(target, r);
        continue;
      }
    }
    live.add(r.facility.id);
    if (g === "review" || r.reviewStatus === "needs_review" || r.facility.reviewStatus === "needs_review") out.review.push(r);
    else if (contactBlock(r)) out.blocked.push(r);
    else out.eligible.push(r);
  }
  for (const [key, rows] of removedByKey) {
    // The site is listed above (eligible, blocked or held): its removed same-site record stays reachable on that row.
    if (live.has(key)) {
      for (const r of rows) fold(key, r);
      continue;
    }
    const head = rows.find((r) => r.facility.id === key) ?? rows[0];
    for (const r of rows) if (r !== head) fold(head.facility.id, r);
    (isRepRejected(head) ? out.rejected : out.removed).push(head);
  }
  return out;
}

/** The rep-facing reason a row is held or removed: the result's own reasons first, then its facility's. */
export function reviewReasonText(r: Pick<SearchResultView, "reviewReasons" | "facility">, fallback: string = RESULT_REVIEW_LABEL.needs_review): string {
  const texts = [...(r.reviewReasons ?? []), ...(r.facility.reviewReasons ?? [])].map((x) => x.text?.trim()).filter((t): t is string => !!t);
  const unique = [...new Set(texts)];
  return unique.length ? unique.join(" ") : fallback;
}

export interface HeldReason {
  /** The reason the row leads with: an identity problem first, else a duplicate question, else the first reason. */
  lead: string;
  /** The other reasons, in the same order (shown in Details). */
  more: string[];
  /** For an identity problem: the question to ask before any product claim ("Who operates the site at …?"). */
  question: string | null;
  identity: boolean;
  duplicate: boolean;
}

/** A question that verifies who is at the site (talktrack.identityQuestion's shapes). */
const IDENTITY_QUESTION = /^(?:Who operates\b|Is this\b)/;

/**
 * Why a held row is held, in the order the rep needs it: a record whose identity is unresolved (a directory or map page,
 * a returns address, no operator, no street address) leads with that problem and the question that resolves it — never
 * with a product claim; a possible duplicate leads with its duplicate reason. The original match reason stays in Details.
 */
export function heldReason(r: Pick<SearchResultView, "reviewReasons" | "facility"> & Partial<Pick<SearchResultView, "openingQuestion">>): HeldReason {
  const ordered = orderReviewReasons([...(r.reviewReasons ?? []), ...(r.facility.reviewReasons ?? [])]);
  const lead = ordered[0] ?? null;
  const identity = isIdentityReason(lead);
  const asked = r.openingQuestion?.replace(/\s+/g, " ").trim() ?? "";
  const question = identity
    ? IDENTITY_QUESTION.test(asked)
      ? asked
      : identityQuestion({ street: r.facility.addressLine, city: r.facility.city })
    : null;
  return { lead: lead?.text.trim() ?? RESULT_REVIEW_LABEL.needs_review, more: ordered.slice(1).map((x) => x.text.trim()), question, identity, duplicate: isDuplicateReason(lead) };
}

/**
 * The match kind on a held row, worded so it never reads as a confirmed classification: none while the identity is
 * unresolved (who is at the site is the open question, spec §3), else "Proposed: Company peer, unconfirmed".
 */
export function heldKindText(r: Pick<SearchResultView, "matchKind">, held: Pick<HeldReason, "identity">): string | null {
  if (held.identity) return null;
  return `Proposed: ${MATCH_KIND_LABEL[r.matchKind]}, unconfirmed`;
}

/* ------------------------------------------------------------------ */
/* Held rows: named businesses first, then sources needing a name (UR7) */
/* ------------------------------------------------------------------ */

export type HeldGroup = "named" | "needs_business_name";

/**
 * Where a held row is listed (decision 8): a record that is a page, not a business (a directory or map page, a job
 * posting, a generic or tagline title) goes under "Sources needing a business name" — by its source kind, even when a
 * name is suggested — and everything else is a named hold. The server's heldGroup wins; else the lead review code.
 */
export function heldGroupOf(r: Pick<SearchResultView, "reviewReasons" | "facility"> & Partial<Pick<SearchResultView, "heldGroup">>): HeldGroup {
  if (r.heldGroup === "named" || r.heldGroup === "needs_business_name") return r.heldGroup;
  const codes = [...(r.reviewReasons ?? []), ...(r.facility.reviewReasons ?? [])].map((x) => x.code);
  return codes.some((c) => NEEDS_NAME_CODES.has(c)) ? "needs_business_name" : "named";
}

/** Held rows split for the list: named holds first (in their order), then the sources needing a business name. */
export function splitHeld<T extends Pick<SearchResultView, "reviewReasons" | "facility"> & Partial<Pick<SearchResultView, "heldGroup">>>(rows: T[]): { named: T[]; sources: T[] } {
  const named: T[] = [];
  const sources: T[] = [];
  for (const r of rows) (heldGroupOf(r) === "needs_business_name" ? sources : named).push(r);
  return { named, sources };
}

/** The one missing fact a held row states (the server's, else its lead review reason). */
export function heldMissingFact(r: Partial<Pick<SearchResultView, "missingFact">>, held: Pick<HeldReason, "lead">): string {
  return r.missingFact?.replace(/\s+/g, " ").trim() || held.lead;
}

/** The yes/no question to ask first (the server's, else the identity question); null when none applies. */
export function heldVerifyQuestion(r: Partial<Pick<SearchResultView, "verifyQuestion">>, held: Pick<HeldReason, "question">): string | null {
  return r.verifyQuestion?.replace(/\s+/g, " ").trim() || held.question || null;
}

/** A source row's headline: street and city, never the page title ("221 7th St, Oakland"), else "<city> listing". */
export function sourceRowHeadline(r: Pick<SearchResultView, "facility">): string {
  const street = r.facility.addressLine?.replace(/\s+/g, " ").trim();
  const city = r.facility.city?.trim() || null;
  return street ? [street, city].filter(Boolean).join(", ") : listingFallback(city);
}

/** The page a held identity record came from: the server's identitySource, else the source behind its claims. */
export function identitySourceOf(
  r: Pick<SearchResultView, "whatHappens" | "addressClaim"> & Partial<Pick<SearchResultView, "identitySource">>,
): Pick<SourceView, "url" | "title" | "domain"> | null {
  if (r.identitySource?.url) return r.identitySource;
  const s = r.whatHappens?.source ?? r.addressClaim?.source ?? null;
  return s ? { url: s.url, title: s.title, domain: s.domain } : null;
}

/** Word patterns per process (stems cover "bagged", "bakery", "roastery", "brewery", "sealed" …). */
const PROCESS_PATTERNS: Record<ProcessFilter, RegExp> = {
  blending: /\bblend(?:s|ed|ing|er|ers)?\b/i,
  mixing: /\bmix(?:es|ed|ing|er|ers)?\b/i,
  filling: /\bfill(?:s|ed|ing|er|ers)?\b/i,
  bottling: /\bbottl(?:e|es|ed|ing|er|ers)\b/i,
  canning: /\b(?:cann(?:ed|ing|ery)|canning line|cans)\b/i,
  bagging: /\bbag(?:s|ged|ging|ger|gers)?\b/i,
  roasting: /\broast(?:s|ed|ing|er|ers|ery)?\b/i,
  brewing: /\bbrew(?:s|ed|ing|er|ers|ery|eries)?\b/i,
  baking: /\bbak(?:e|es|ed|ing|er|ers|ery|eries)\b/i,
  cooking: /\bcook(?:s|ed|ing)?\b/i,
  slicing: /\bslic(?:e|es|ed|ing|er|ers)\b/i,
  sealing: /\bseal(?:s|ed|ing|er|ers)?\b/i,
};

const PROCESS_FIELDS = new Set(["process", "work_step", "product", "pack_format", "capability", "facility_type", "other"]);

/**
 * Processes supported by this match's own text: the shared workflow, the match reason, and the claims of its
 * evidence (not raw page quotes, and never the unconfirmed "?" items).
 */
export function resultProcesses(r: Pick<SearchResultView, "sharedWorkflow" | "matchReason" | "evidence">): ProcessFilter[] {
  const texts: string[] = [];
  if (r.sharedWorkflow) texts.push(r.sharedWorkflow);
  if (r.matchReason) texts.push(r.matchReason);
  const direct = new Set<string>();
  for (const e of r.evidence) {
    if (!PROCESS_FIELDS.has(e.field)) continue;
    texts.push(e.claim);
    if (e.value) {
      texts.push(e.value);
      if (e.field === "process") direct.add(e.value.trim().toLowerCase());
    }
  }
  const joined = texts.join(" \n ");
  return PROCESS_FILTERS.filter((p) => direct.has(p) || PROCESS_PATTERNS[p].test(joined));
}

/** No phone route yet. A do-not-contact facility never needs one: it is not called at all. */
export function needsNumber(r: Pick<SearchResultView, "facility">): boolean {
  return !r.facility.dnc && !r.facility.bestPhone;
}

/**
 * Callable for the "Callable" chip, its count and any bulk call action: a callable route at a facility whose identity
 * is settled. FacilityCard.callable only says a route exists; a facility held for review or linked to another record
 * (call the canonical record instead) is never counted callable (spec §3), nor is a result held or removed, nor a
 * facility that is do not contact or not inside the territory (the server counts callable among eligible only).
 */
export function isCallable(r: Pick<SearchResultView, "facility"> & Partial<Pick<SearchResultView, "reviewStatus">>): boolean {
  if (!r.facility.callable || contactBlock(r)) return false;
  if ((r.facility.reviewStatus ?? "eligible") !== "eligible") return false;
  return r.reviewStatus !== "needs_review" && r.reviewStatus !== "unsupported" && r.reviewStatus !== "linked";
}

export interface FilterOption<V extends string> {
  value: V;
  label: string;
  count: number;
}

export interface FilterOptions {
  kinds: FilterOption<MatchKind>[];
  route: FilterOption<RouteFilter>[];
  processes: FilterOption<ProcessFilter>[];
}

/** Chips to show: only values present in the results, with real counts (pass the eligible rows). */
export function filterOptions(results: SearchResultView[]): FilterOptions {
  const kindCount = new Map<MatchKind, number>();
  const procCount = new Map<ProcessFilter, number>();
  let callable = 0;
  let needs = 0;
  for (const r of results) {
    kindCount.set(r.matchKind, (kindCount.get(r.matchKind) ?? 0) + 1);
    if (isCallable(r)) callable++;
    if (needsNumber(r)) needs++;
    for (const p of resultProcesses(r)) procCount.set(p, (procCount.get(p) ?? 0) + 1);
  }
  const kinds = (Object.keys(MATCH_KIND_LABEL) as MatchKind[])
    .filter((k) => (kindCount.get(k) ?? 0) > 0)
    .map((k) => ({ value: k, label: MATCH_KIND_CHIP[k], count: kindCount.get(k)! }));
  const route: FilterOption<RouteFilter>[] = [];
  if (callable > 0) route.push({ value: "callable", label: ROUTE_CHIP.callable, count: callable });
  if (needs > 0) route.push({ value: "needs_number", label: ROUTE_CHIP.needs_number, count: needs });
  const processes = PROCESS_FILTERS.filter((p) => (procCount.get(p) ?? 0) > 0).map((p) => ({
    value: p,
    label: p.charAt(0).toUpperCase() + p.slice(1),
    count: procCount.get(p)!,
  }));
  return { kinds, route, processes };
}

function textMatches(r: SearchResultView, q: string): boolean {
  const hay = [
    r.facility.name,
    r.facility.operatorName,
    r.facility.brandName,
    r.facility.city,
    r.facility.addressLine,
    r.sharedWorkflow,
    r.shortReason,
    r.matchReason,
    r.referenceOrgName,
    r.whatHappens?.text,
    r.addressClaim?.text,
    r.askFor,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

export function applyFilters(results: SearchResultView[], f: SearchFilterState): SearchResultView[] {
  return results.filter((r) => {
    if (f.kinds.length && !f.kinds.includes(r.matchKind)) return false;
    if (f.route.length) {
      const ok = f.route.some((x) => (x === "callable" ? isCallable(r) : needsNumber(r)));
      if (!ok) return false;
    }
    if (f.processes.length) {
      const procs = resultProcesses(r);
      if (!f.processes.some((p) => procs.includes(p))) return false;
    }
    if (f.text.trim() && !textMatches(r, f.text.trim())) return false;
    return true;
  });
}

export interface SelectionSummary {
  /** Distinct selected facilities (what Add to campaign sends). */
  total: number;
  /** Selected facilities among the rows on screen. */
  shown: number;
  /** Selected facility ids the current filters hide (still selected, still added). */
  hidden: string[];
}

/** How much of the selection the filters hide, so the rep can review it before adding. */
export function selectionSummary(selected: Iterable<string>, visible: Pick<SearchResultView, "facility">[]): SelectionSummary {
  const ids = [...new Set(selected)];
  const onScreen = new Set(visible.map((r) => r.facility.id));
  const hidden = ids.filter((id) => !onScreen.has(id));
  return { total: ids.length, shown: ids.length - hidden.length, hidden };
}

/**
 * The header checkbox's accessible name, by its scope: it selects or deselects only the rows shown. "Clear selection"
 * stays the bar's button, which also clears selected rows the filters hide.
 */
export function selectAllLabel(shown: number, allShownSelected: boolean): string {
  return allShownSelected ? `Deselect the ${shown} shown` : `Select all ${shown} shown`;
}

/** "1 selected row hidden by filters" / "3 selected rows hidden by filters". */
export function hiddenSelectionText(n: number): string {
  return `${n} selected ${n === 1 ? "row" : "rows"} hidden by filters`;
}

export function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** Chip filters on (kinds + route + processes; the always-visible text search is not counted): "Filters (2)". */
export function activeFilterCount(f: SearchFilterState): number {
  return f.kinds.length + f.route.length + f.processes.length;
}

export function hasActiveFilters(f: SearchFilterState): boolean {
  return f.kinds.length + f.route.length + f.processes.length > 0 || f.text.trim() !== "";
}

/** Defensive parse of filter state restored from sessionStorage (untrusted shape). */
export function parseFilterState(raw: unknown): SearchFilterState {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    kinds: arr(o.kinds).filter((k): k is MatchKind => k in MATCH_KIND_LABEL),
    route: arr(o.route).filter((k): k is RouteFilter => k === "callable" || k === "needs_number"),
    processes: arr(o.processes).filter((k): k is ProcessFilter => (PROCESS_FILTERS as readonly string[]).includes(k)),
    text: typeof o.text === "string" ? o.text.slice(0, 200) : "",
  };
}
