/**
 * Shared factual labels (docs/audit/IMPLEMENTATION_PLAN.md §Vocabulary). Use these on the brief, match rows, the
 * facility record and calls so the same fact reads the same everywhere. Three dimensions stay separate and sit beside
 * the fact or action they qualify:
 *   provenance — where the record came from (live research run, saved public record, rep, call, import);
 *   evidence scope — what the evidence supports (this site, company-wide, historical, unverified);
 *   readiness — what the rep can do (route type + basis, needs review, needs a number, do not contact).
 * Statuses always pair words with any icon; color never carries meaning alone.
 */
import type {
  ContactNameStatus,
  CrmStatus,
  EvidenceScope,
  FacilityReviewStatus,
  FormicReferenceKind,
  LeadStatus,
  MatchKind,
  PhoneKind,
  Provenance,
  ResultReviewStatus,
  ReviewReason,
  RouteType,
  TerritoryMethod,
  TerritoryStatus,
} from "../types";
import { MATCH_KIND_LABEL, ROUTE_TYPE_LABEL } from "../types";
import type { AddPlan, AddPlanNote } from "../api-types";
import type { ExcerptKind } from "./sources";
import { DEFAULT_TZ } from "../util/time";

export { MATCH_KIND_LABEL, ROUTE_TYPE_LABEL };

/** Where a record came from. "Live" describes the research run, not the contact's verification. */
export const PROVENANCE_LABEL: Record<Provenance, string> = {
  live: "Live research",
  saved: "Saved public record",
  manual: "Entered by rep",
  call: "Learned on a call",
  import: "CRM import",
  apollo: "Apollo",
  fixture: "Fixture (test data)",
};

/**
 * A value no source supports, said once in amber words right after the value (decision 10, V10): an unverified claim
 * on a match row, a hypothesis on the brief, the facility record and Calls. Never a bare grey "?" after a value — the
 * visible "?" is only for a blank value inside a fact table ("Street address not found ?").
 */
export const UNVERIFIED = "Unverified";

/** What the evidence supports. Historical carries its year: "Historical (2022)". */
export function scopeLabel(scope: EvidenceScope, year?: number | null): string {
  switch (scope) {
    case "site":
      return "This site";
    case "company":
      return "Company-wide";
    case "historical":
      return year ? `Historical (${year})` : "Historical";
    case "unverified":
      return UNVERIFIED;
  }
}

/** Origin of a contact route, separate from its type. */
export const ROUTE_BASIS_LABEL: Record<"published" | "rep_confirmed" | "call_confirmed" | "import" | "apollo", string> = {
  published: "Published",
  rep_confirmed: "Rep-confirmed",
  call_confirmed: "Confirmed on call",
  import: "From CRM import",
  apollo: "Apollo (unverified)",
};

/** Short explanation of each route type for tooltips and the operating guide. */
export const ROUTE_TYPE_HELP: Record<RouteType, string> = {
  direct_line: "A number published for this person.",
  facility_switchboard: "A number printed with this site's street address on the operator's own page.",
  company_line: "A general company number; the site is not stated. Ask to be routed to the site.",
  corporate_office: "Headquarters or a corporate department; use it to find who runs the site.",
  referral: "A route someone gave you on a call.",
  email: "Email, used only as a fallback.",
  web_form: "The company's web contact form.",
};

export const FACILITY_REVIEW_LABEL: Record<FacilityReviewStatus, string> = {
  eligible: "Eligible",
  needs_review: "Needs review",
  linked: "Same site as another record",
};

export const RESULT_REVIEW_LABEL: Record<ResultReviewStatus, string> = {
  eligible: "Eligible",
  needs_review: "Needs review",
  linked: "Same site as another record",
  unsupported: "Removed by validation",
};

/** One-line explanations shown once near the match filters. */
export const MATCH_KIND_HELP: Record<MatchKind, string> = {
  company_peer: "Makes a product in the same family as the reference company, with documented work at this site.",
  workflow_comparison: "Documents the same work step at this site (for example case packing or kitting); the products may differ.",
  product_comparison: "Makes a comparable product, but no shared work step is documented. Weaker than a peer.",
  existing_customer: "Already a Formic customer: route through the account owner.",
  possible_introduction: "A documented connection that could lead to an introduction.",
};

export const TERRITORY_LABEL: Record<TerritoryStatus, string> = {
  inside: "In territory",
  outside: "Outside territory",
  unverified: "Territory unverified",
};

export function territoryText(status: TerritoryStatus, zone?: string | null): string {
  return status === "inside" && zone ? `In territory · ${zone}` : TERRITORY_LABEL[status];
}

export const CRM_LABEL: Record<CrmStatus, string> = {
  customer: "Formic customer",
  prospect: "Prospect",
  unknown: "CRM status unknown",
};

export const DNC_LABEL = "Do not contact";
export const NEEDS_NUMBER_LABEL = "Needs a number";

export const CONTACT_NAME_LABEL: Record<ContactNameStatus, string> = {
  ok: "",
  first_name_only: "First name only",
  role_only: "Role to ask for (no name published)",
  needs_review: "Name needs review",
  rejected: "Not a person",
};

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The zone that turns a timestamp into a calendar date: the workspace's (the server's day boundaries for metrics and
 * call blocks use the same zone), so one instant reads as the same day on every screen, in every browser, and in
 * server-built text. Date-only values ("2026-11-18") are already calendar dates and are never shifted.
 */
export const WORKSPACE_TZ = DEFAULT_TZ;

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

const ymdFormats = new Map<string, Intl.DateTimeFormat>();
function ymdFormat(timeZone: string): Intl.DateTimeFormat {
  let f = ymdFormats.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" });
    } catch {
      f = new Intl.DateTimeFormat("en-US", { timeZone: WORKSPACE_TZ, year: "numeric", month: "numeric", day: "numeric" });
    }
    ymdFormats.set(timeZone, f);
  }
  return f;
}

/**
 * Calendar date of a value: a date-only string as written; a timestamp in `timeZone` (default: the workspace zone).
 * A timestamp at exactly midnight UTC is a date stored as an instant (a page's "2026-03-01" parsed with `new Date`), so
 * it keeps its UTC calendar date instead of becoming the previous evening in the Pacific zone. `month` is 0-based.
 * Null for a missing or unreadable value.
 */
export function calendarDate(iso: string | null | undefined, timeZone: string = WORKSPACE_TZ): { year: number; month: number; day: number } | null {
  const d = parse(iso);
  if (!d) return null;
  const storedDate = iso!.length === 10 || (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0);
  if (storedDate) return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
  const p = Object.fromEntries(ymdFormat(timeZone).formatToParts(d).map((x) => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month) - 1, day: Number(p.day) };
}

/**
 * "Sep 20, 2022". Dates always carry their year so an old record never reads as current. A timestamp is read in the
 * workspace zone (an evening retrieval in Oakland is that day, not tomorrow's UTC date).
 */
export function fmtDateWithYear(iso: string | null | undefined, timeZone: string = WORKSPACE_TZ): string | null {
  const c = calendarDate(iso, timeZone);
  if (!c) return null;
  return `${MONTHS[c.month]} ${c.day}, ${c.year}`;
}

/** Fields whose old source dates mean "documented then", not "true now". */
const HISTORICAL_FIELDS = new Set(["work_step", "pack_format", "process", "capability", "facility_type", "contact_title", "equipment", "other"]);

export interface DateParts {
  /** Source date first: "Documented in 2022", "Dated Sep 20, 2022", or "Page date unknown". */
  source: string;
  /** Then the research or confirmation date: "Retrieved Nov 18, 2026", "Confirmed by rep Nov 20, 2026". */
  checked: string | null;
  /** Year of an old source date, for a Historical (YYYY) scope chip. */
  historicalYear: number | null;
}

/**
 * Dates with their kind (publication vs retrieval vs rep confirmation). A source older than 12 months about
 * equipment, work steps, capability, facility type or a person's title reads "Documented in YYYY".
 */
export function evidenceDates(opts: {
  publishedAt?: string | null;
  retrievedAt?: string | null;
  confirmedAt?: string | null;
  confirmedBy?: "rep" | "call" | null;
  field?: string | null;
  now?: Date;
}): DateParts {
  const now = opts.now ?? new Date();
  const pub = parse(opts.publishedAt);
  let source = "Page date unknown";
  let historicalYear: number | null = null;
  if (pub) {
    const ageMs = now.getTime() - pub.getTime();
    const old = ageMs > 365 * 86400000;
    if (old && (!opts.field || HISTORICAL_FIELDS.has(opts.field))) {
      const year = calendarDate(opts.publishedAt)?.year ?? pub.getUTCFullYear();
      source = `Documented in ${year}`;
      historicalYear = year;
    } else {
      source = `Dated ${fmtDateWithYear(opts.publishedAt)}`;
    }
  }
  let checked: string | null = null;
  if (opts.confirmedAt && opts.confirmedBy) {
    checked = `${opts.confirmedBy === "call" ? "Confirmed on a call" : "Confirmed by rep"} ${fmtDateWithYear(opts.confirmedAt)}`;
  } else if (opts.retrievedAt) {
    checked = `Retrieved ${fmtDateWithYear(opts.retrievedAt)}`;
  }
  return { source, checked, historicalYear };
}

/* ------------------------------------------------------------------ */
/* Record labels (moved here from the facility components, wave 2)     */
/* ------------------------------------------------------------------ */

/** Where the facility is in the rep's own pipeline. */
export const LEAD_LABEL: Record<LeadStatus, string> = {
  new: "New lead",
  attempted: "Attempted",
  engaged: "Engaged",
  meeting_booked: "Meeting booked",
  disqualified: "Disqualified",
};

/** How the territory check placed the site. */
export const TERRITORY_METHOD_LABEL: Record<TerritoryMethod, string> = {
  geocode: "Geocoded point",
  address: "Street address",
  none: "Not checked",
};

/** Kind of Formic reference attached to a facility or brief. */
export const FORMIC_REFERENCE_KIND_LABEL: Record<FormicReferenceKind, string> = {
  internal_customer: "Internal customer",
  public_deployment: "Public deployment",
  possible_introduction: "Possible introduction",
};

/** Basis of a Formic reference (briefs store the label, facility references the key). */
export const REFERENCE_BASIS_LABEL: Record<string, string> = {
  documented: "Documented",
  rep_confirmed: "Rep-confirmed",
  public_story: "Public story",
  crm_import: "From CRM import",
  to_investigate: "To investigate",
};

/** Kind of phone number, shown when no route type is known for it. */
export const PHONE_KIND_LABEL: Record<PhoneKind, string> = {
  direct: "Direct line",
  switchboard: "Switchboard",
  corporate: "Corporate office",
  toll_free: "Toll-free",
  mobile: "Mobile",
  unknown: "Unknown",
};

/** How two facility records relate after the duplicate review ("Same site as Harbor Mill Bakery"). */
export const FACILITY_RELATION_LABEL: Record<"same_site" | "possible_duplicate" | "distinct", string> = {
  same_site: "Same site as",
  possible_duplicate: "Possible duplicate of",
  distinct: "Different site from",
};

/** A recorded rep decision in the past tense ("Confirmed Nov 18, 2026"). */
export const REVIEW_DECISION_LABEL: Record<string, string> = {
  confirm: "Confirmed",
  reject: "Rejected",
  rename: "Name chosen",
  link: "Linked",
  unlink: "Marked a different site",
  retype: "Route type changed",
};

/* ------------------------------------------------------------------ */
/* Review reasons: which problem a held record leads with              */
/* ------------------------------------------------------------------ */

/**
 * Review codes about who operates the site (identity unresolved: a directory or map page, a returns or policy address,
 * a social post, another employer named at the address, no operator, no street address). A record held for one of
 * these leads with the identity problem and asks who is there before any product or packing claim.
 */
export const IDENTITY_REVIEW_CODES: ReadonlySet<string> = new Set([
  "directory_or_map_page",
  "unresolved_identity",
  "site_unverified",
  "returns_or_policy_address",
  "event_or_post_address",
  "operator_conflict",
]);

/** Review codes about a possible duplicate, or the same site as another record. */
export const DUPLICATE_REVIEW_CODES: ReadonlySet<string> = new Set(["possible_duplicate", "same_site", "linked_same_site"]);

export function isIdentityReason(r: Pick<ReviewReason, "code"> | null | undefined): boolean {
  return !!r && IDENTITY_REVIEW_CODES.has(r.code);
}

export function isDuplicateReason(r: Pick<ReviewReason, "code"> | null | undefined): boolean {
  return !!r && DUPLICATE_REVIEW_CODES.has(r.code);
}

/**
 * Review reasons in the order a held record states them: identity problems first, then duplicate questions, then the
 * rest (weak evidence, family scope, …), each text once; otherwise the original order is kept.
 */
export function orderReviewReasons<T extends Pick<ReviewReason, "code" | "text">>(reasons: readonly (T | null | undefined)[]): T[] {
  const rank = (r: T) => (isIdentityReason(r) ? 0 : isDuplicateReason(r) ? 1 : 2);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of reasons) {
    const t = r?.text?.trim();
    if (!r || !t || seen.has(t)) continue;
    seen.add(t);
    out.push(r);
  }
  return out.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
}

/** The reason a held record leads with (identity, else duplicate, else the first), or null. */
export function leadReviewReason<T extends Pick<ReviewReason, "code" | "text">>(reasons: readonly (T | null | undefined)[] | null | undefined): T | null {
  return orderReviewReasons(reasons ?? [])[0] ?? null;
}

/* ------------------------------------------------------------------ */
/* Pilot pass labels (docs/pilot/IMPLEMENTATION_PLAN.md)               */
/* ------------------------------------------------------------------ */
// Every pilot-pass UI string comes from here; tests and the Workflow guide import the same exports. Territory and rep
// names always come from data or configuration, never from a literal (rule 4).

/** "1 facility" | "2 facilities" (also 0 → many). */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export const EVIDENCE_AND_DETAILS = "Evidence & details";
export const EDIT_THIS_SEARCH = "Edit this search";
export const SOURCES_NEEDING_NAME = "Sources needing a business name";
export const SOURCES_NEEDING_NAME_NOTE = "Pages that list several businesses, or a map. Name the business before it can be called.";
export const PACKING_UNCONFIRMED = "Packing method unconfirmed";
export const VERIFY_IDENTITY = "Verify facility identity";
export const TYPE_UNCONFIRMED = "Type unconfirmed";
/** The brief's Ownership operator on an unverified site: the company researched, not a confirmed operator of it. */
export const OPERATOR_UNCONFIRMED = "Operator of this site unconfirmed";
export const CONTACT_REFERENCE = "Contact the reference company";
export const REFERENCE_SITE = "Reference site";
export const LOCAL_MATCHES = "Local matches";
export const ASK_FOR = "Ask for";
export const ONCE_ROUTED = "Once routed, ask:";
export const VERIFY_FIRST = "Verify first";
export const RESEARCH_NOTES = "Research notes (not quoted from a source)";
export const EXACT_SOURCE_TEXT = "Exact source text";
export const SHOWN_WITHOUT_FORMATTING = "Shown without formatting";
export const NOT_USED_AS_SUPPORT = "Not used as support";
export const UNASSIGNED = "Unassigned";
export const HOW_COUNTED = "How these are counted";
export const COUNTING_DEFINITION =
  "An attempt is a call with a saved outcome. Dials (Call or Copy number) are counted separately and are not attempts.";
export const OPEN_CALL_QUEUE = "Open call queue";
export const FIND_PLANTS = "Find plants";
export const FIND_OTHER_PLANTS = "Find other plants";
export const RESEARCH_A_COMPANY = "Research a company";
/** Research a company's optional second field: the plant the rep means (POST /api/research `location`). */
export const PLANT_LOCATION_LABEL = "Plant city or address (optional)";
export const PLANT_LOCATION_PLACEHOLDER = "e.g. Bartlett, IL or 1350 Munger Rd, Bartlett, IL";
/** The site picker's way out when the plant the rep means is not among the candidates. */
export const NOT_ONE_OF_THESE = "Not one of these?";
export const RESEARCH_THE_PLANT = "Research the plant by its city or address";
export const BUILD_FIRST_CALL_LIST = "Build your first call list";
export const NO_ELIGIBLE_YET = "No eligible facilities yet";
export const ZERO_MATCHES = "0 matches";
export const LAST_OPENED = "Last opened";
// Shared by more than one wave-1 owner (rule 7), so they are wave-0 exports:
export const SEE_WHAT_WAS_REMOVED = "See what was removed"; // UR2, UB2
export const ASK_FIRST = "Ask first:"; // UR7 held rows; the guide
export const NEEDS_A_NUMBER = "Needs a number"; // UR6 route cell, UB7, UC4
export const UNDATED = "undated"; // sources.ts claimAttribution, UB5

export const MATCH_DEFINITIONS: { term: string; text: string }[] = [
  { term: "Eligible", text: "Can join a campaign." },
  { term: "Callable", text: "Eligible and has a phone route." },
  { term: "Match type", text: "What the evidence shows about the work at the site." },
];

/** Review codes whose record is a page, not a business: grouped under SOURCES_NEEDING_NAME (decision 8). */
export const NEEDS_NAME_CODES: ReadonlySet<string> = new Set([
  "directory_or_map_page",
  "job_posting_address",
  "generic_page_title",
  "tagline_title",
]);

/** Label shown above a readable excerpt (readableExcerpt in src/lib/client/sources.ts). Plain text carries none. */
export const EXCERPT_KIND_LABEL: Record<ExcerptKind, string> = {
  plain: "",
  list_link: "Menu link on the page",
  email_link: "Email link",
  page_meta: "Page metadata",
  page_description: "Page description (metadata)",
  heading: "Page heading",
  image: "Image description",
  markdown: "Link text",
};

/* Count labels (decision 2): one builder for the UI, the guide and tests. Counts are distinct canonical facilities. */

/** "View 2 eligible". */
export function eligibleLabel(n: number): string {
  return `View ${n} eligible`;
}
/** "1 needs review" | "2 need review". */
export function needReviewLabel(n: number): string {
  return `${n} ${n === 1 ? "needs" : "need"} review`;
}
/** "Review 3 held". */
export function reviewHeldLabel(n: number): string {
  return `Review ${n} held`;
}
/** "1 removed by validation". */
export function removedLabel(n: number): string {
  return `${n} removed by validation`;
}
/** "1 needs a number" | "2 need a number". */
export function needNumberLabel(n: number): string {
  return `${n} ${n === 1 ? "needs" : "need"} a number`;
}
/** "Review 3 held in <search name>" (the stored name verbatim). */
export function reviewHeldInLabel(n: number, searchName: string): string {
  return `Review ${n} held in ${searchName}`;
}
/** Calls shortcut: "Review 2 eligible in <stored search name>" — the stored name verbatim, no shortening. */
export function callsShortcutLabel(n: number, searchName: string): string {
  return `Review ${n} eligible in ${searchName}`;
}
/**
 * Brief local-matches primary: "View 2 eligible · <territory name>" ("View 2 eligible" when the name is unknown).
 * Lead answer G2 (binding) overrides the "in <territory>" form in the plan's B3: the territory name stands alone as a
 * value, so no article is ever added or needed.
 */
export function localMatchesLabel(n: number, territoryName: string | null | undefined): string {
  const t = territoryName?.trim();
  return t ? `${eligibleLabel(n)} · ${t}` : eligibleLabel(n);
}

export type MatchActionTarget = "matches" | "needs-review" | "edit-search";
export interface MatchAction {
  /** "View 2 eligible" | "Review 3 held" | "0 matches" | "View 4 matches" (unreviewed). */
  label: string;
  /** Where the primary link lands on /research/searches/<id>. */
  target: MatchActionTarget;
  /** "0 eligible" | "1 removed by validation" | null. */
  beneath: string | null;
  /** "2 need review" → needs-review; EDIT_THIS_SEARCH → edit-form. */
  secondary: { label: string; target: MatchActionTarget | "edit-form" } | null;
}

function matchesWord(n: number): string {
  return n === 1 ? "match" : "matches";
}

/**
 * The research row / brief / Calls action for one saved search (decision 2). counts null = not reviewed yet (falls
 * back to "View N matches"). Status "succeeded" and "partial" are finished runs. For "pending" / "failed" runs with no
 * reviewed counts, callers keep their existing state labels; this returns a neutral "Open search" so it never
 * claims a result.
 *   eligible > 0            → "View N eligible" (+ "M need review" → needs-review when M > 0)
 *   eligible 0, review > 0  → "Review M held" (beneath "0 eligible")
 *   eligible 0, review 0    → "0 matches" → edit-search (beneath "K removed by validation" when K > 0; secondary
 *                             EDIT_THIS_SEARCH → edit-form)
 */
export function researchMatchAction(c: {
  eligible: number | null;
  review: number | null;
  removed: number | null;
  resultCount: number;
  status: string;
}): MatchAction {
  const finished = c.status === "succeeded" || c.status === "partial";
  const reviewed = c.eligible != null || c.review != null;
  const e = Math.max(0, c.eligible ?? 0);
  const r = Math.max(0, c.review ?? 0);
  const k = Math.max(0, c.removed ?? 0);
  if (reviewed && e > 0) {
    return { label: eligibleLabel(e), target: "matches", beneath: null, secondary: r > 0 ? { label: needReviewLabel(r), target: "needs-review" } : null };
  }
  if (reviewed && r > 0) {
    return { label: reviewHeldLabel(r), target: "needs-review", beneath: "0 eligible", secondary: null };
  }
  if (finished && (reviewed || c.resultCount <= 0)) {
    return { label: ZERO_MATCHES, target: "edit-search", beneath: k > 0 ? removedLabel(k) : null, secondary: { label: EDIT_THIS_SEARCH, target: "edit-form" } };
  }
  if (c.resultCount > 0) {
    return { label: `View ${c.resultCount} ${matchesWord(c.resultCount)}`, target: "matches", beneath: null, secondary: null };
  }
  return { label: "Open search", target: "matches", beneath: null, secondary: null };
}

/**
 * matches → /research/searches/<id>[?from=calls]; needs-review → …#needs-review; edit-search → …#edit-search;
 * edit-form → /research?edit=<id>#find-similar.
 */
export function matchActionHref(searchId: string, target: MatchActionTarget | "edit-form", from?: "calls"): string {
  const id = encodeURIComponent(searchId);
  if (target === "edit-form") return `/research?edit=${id}#find-similar`;
  const base = `/research/searches/${id}${from === "calls" ? "?from=calls" : ""}`;
  if (target === "needs-review") return `${base}#needs-review`;
  if (target === "edit-search") return `${base}#edit-search`;
  return base;
}

/* Campaign picker */

/** "Create campaign with 1 facility" | "Create campaign with 2 facilities". */
export function createCampaignLabel(n: number): string {
  return `Create campaign with ${plural(n, "facility", "facilities")}`;
}
/** "Add 2 to <campaign name>". */
export function addToCampaignLabel(n: number, name: string): string {
  return `Add ${n} to ${name}`;
}
/** "Already in <campaign name> · Open in queue". */
export function alreadyInLabel(name: string): string {
  return `Already in ${name} · Open in queue`;
}
/** "1 already in this campaign". */
export function alreadyThereLabel(m: number): string {
  return `${m} already in this campaign`;
}
/** "Nothing to add: 1 held for review" | "Nothing to add: 2 already in this campaign" | both, comma-joined. */
export function nothingToAddLabel(plan: Pick<AddPlan, "held" | "alreadyPresent">): string {
  const parts: string[] = [];
  if (plan.held.length > 0) parts.push(`${plan.held.length} held for review`);
  if (plan.alreadyPresent > 0) parts.push(alreadyThereLabel(plan.alreadyPresent));
  return parts.length ? `Nothing to add: ${parts.join(", ")}` : "Nothing to add";
}
export const ADD_PLAN_NOTE_LABEL: Record<AddPlanNote, string> = {
  outside_territory: "Outside territory — will be queued",
  territory_unverified: "Territory unverified",
  reference_site: "Reference site — outside the territory",
  do_not_contact: "Do not contact — will not be called",
  customer: "Formic customer — routed to the account owner, not queued",
  needs_number: "Needs a number — not callable yet",
  held_in_search: "Held for review in this search",
};

/* Selection and filters */

/** "1 selected". */
export function selectedCountLabel(n: number): string {
  return `${n} selected`;
}
/** "Filters" | "Filters (2)". */
export function filtersLabel(active: number): string {
  return active > 0 ? `Filters (${active})` : "Filters";
}

/* Territory and place (decision 5: no "your"; neutral fallback) */

/** The territory name, else "the territory". */
export function territoryNameOr(name: string | null | undefined): string {
  const t = name?.trim();
  return t ? t : "the territory";
}
/**
 * "in <name>" with the name verbatim, or "in the territory" when unknown. Lead answer G2 (binding): no article
 * heuristic — this never adds "the" before a name. Prefer labels where the name stands alone as a value
 * ("Local matches · <territory>", "Territory: <territory>"); use this only where a name reads as a proper place.
 */
export function inTerritoryPhrase(name: string | null | undefined): string {
  const t = name?.trim();
  return t ? `in ${t}` : "in the territory";
}
/** "Reno, NV" | "Reno" | "NV" | null. */
export function placeText(city: string | null | undefined, state: string | null | undefined): string | null {
  const c = city?.trim();
  const s = state?.trim();
  if (c && s) return `${c}, ${s}`;
  return c || s || null;
}
/** The words after " — " in a facility name ("<Company> — Reno plant" → "Reno plant"), else "Site". */
export function siteDescriptor(facilityName: string | null | undefined): string {
  const name = facilityName ?? "";
  const i = name.lastIndexOf(" — ");
  const tail = i >= 0 ? name.slice(i + 3).trim() : "";
  return tail || "Site";
}
/**
 * The identity line under a brief or facility title. Driven by role, not territory status alone (decision 5: a
 * reference is outside AND seeds ≥1 saved search):
 *   outside + isReference → "Reference site · Reno plant, Reno, NV · Outside territory"
 *   outside, not a reference → "Reno plant, Reno, NV · Outside territory"
 *   unverified → "<site>, <City, ST> · Territory unverified"; inside → "Alameda, CA · In territory · <zone>".
 * The site part is the facility-name suffix after " — "; it is left out when the name has none.
 */
export function identityLine(a: {
  facilityName: string | null;
  city: string | null;
  state: string | null;
  territoryStatus: TerritoryStatus | null;
  zone?: string | null;
  isReference?: boolean;
}): string {
  const place = placeText(a.city, a.state);
  const site = siteDescriptor(a.facilityName);
  const sitePlace = [site !== "Site" ? site : null, place].filter(Boolean).join(", ");
  const parts: string[] = [];
  if (a.territoryStatus === "inside") {
    if (place) parts.push(place);
    parts.push(territoryText("inside", a.zone ?? null));
    return parts.join(" · ");
  }
  if (a.territoryStatus === "outside" && a.isReference) parts.push(REFERENCE_SITE);
  if (sitePlace) parts.push(sitePlace);
  if (a.territoryStatus) parts.push(TERRITORY_LABEL[a.territoryStatus]);
  return parts.join(" · ");
}

/* Dates on routes */

/** "Number dated 2021" when the route's document date is more than 12 months before `now`; else null. Never from a retrieval date. */
export function routeAgeLabel(datedAt: string | null | undefined, now: Date = new Date()): string | null {
  const d = parse(datedAt);
  if (!d) return null;
  if (now.getTime() - d.getTime() <= 365 * 86400000) return null;
  const year = calendarDate(datedAt)?.year ?? d.getUTCFullYear();
  return `Number dated ${year}`;
}

/* Handoffs */

/** The owner, else UNASSIGNED (display only; the CSV keeps the field blank). */
export function ownerText(owner: string | null | undefined): string {
  const o = owner?.trim();
  return o ? o : UNASSIGNED;
}

/* ------------------------------------------------------------------ */
/* Wave-1 blocks (rule 7): each owner adds exports only inside its own block, append-only.                  */
/* ------------------------------------------------------------------ */

// <wave1:BE-CONTENT>
// </wave1:BE-CONTENT>

// <wave1:BE-PLUMBING>
/* Call-prep caveats (CallPrepView.caveats, built by src/lib/calls/prep.ts) and handoff words (BP9). */
export const CAVEAT_COMPANY_LINE = "Company line";
export const CAVEAT_IDENTITY_UNRESOLVED = "Identity unresolved";
export const CAVEAT_HELD_FOR_REVIEW = "Held for review";
export const CAVEAT_NO_STREET_ADDRESS = "Street address unknown";
/** "Historical evidence (2022)" when the fit rests on a dated record; "Historical evidence" when the year is unknown. */
export function historicalEvidenceLabel(year: number | null | undefined): string {
  return year != null ? `Historical evidence (${year})` : "Historical evidence";
}
/** Opening words of HandoffFields.researchToVerify. */
export const NOT_CONFIRMED_ON_CALL = "Not confirmed on a call:";
// </wave1:BE-PLUMBING>

// <wave1:UI-RESEARCH>
/* Research home (UR1). Territory names stand alone as a value (lead answer G2): never "in the <territory>". */

/** Column header of the reference rows' matches cell (no geography in the label). */
export const MATCHES_COLUMN = "Matches";
/** Accessible name of the header shortcuts (FIND_PLANTS, RESEARCH_A_COMPANY). */
export const START_NEW_RESEARCH = "Start new research";
/** The one intro sentence of the reference section, bound to the active territory's name (never a literal). */
export function researchIntroText(territoryName: string | null | undefined): string {
  const t = territoryName?.trim();
  return t
    ? `Use a reference company to find similar plants in the territory (${t}).`
    : "Use a reference company to find similar plants in the territory.";
}
/**
 * One provenance line for every finished reference brief and search when they all share it (R3). It names its scope,
 * the reference companies (REFERENCE_BRIEFS_AND_SEARCHES), so it never reads as covering the rep's own research.
 */
export function sharedProvenanceLabel(provenance: string): string {
  return `${REFERENCE_BRIEFS_AND_SEARCHES} · ${provenance}`;
}
/** A blocked discovery whose brief exists: its next step (R7). */
export const OPEN_BRIEF_TO_CONFIRM = "Open brief to confirm evidence";
/** History row of a search created through Edit this search. */
export function editedFromLabel(name: string): string {
  return `Edited from ${name}`;
}
/** History row disclosure that holds the original query text. */
export const QUERY_LABEL = "Query";

/* Edit this search (UR2) */

/** Shown beside the read-only territory when the search's snapshot differs from the active territory. */
export function territoryDiffersNote(searchTerritory: string | null | undefined, activeTerritory: string | null | undefined): string {
  const was = territoryNameOr(searchTerritory);
  const now = territoryNameOr(activeTerritory);
  return `This search used ${was}; a new run searches ${now}.`;
}
/** The one line about what the edited run uses. */
export const EDIT_RUN_NOTE = "The new run uses this wording and the reference brief. The original search and its results stay in history.";
export const RUN_EDITED_SEARCH = "Run edited search";
export const CANCEL_EDIT = "Cancel edit";
export const SEARCH_NAME_LABEL = "Search name";
export const TERRITORY_FIELD_LABEL = "Territory";
/** Why a finished search shows nothing to work: "No facility here could be confirmed: 2 removed by validation." */
export function zeroResultReason(removed: number): string {
  return removed > 0
    ? `No facility in this search could be confirmed: ${removedLabel(removed)}.`
    : "The search found no facilities that fit.";
}

/* Match list header and filters (UR3, UR4) */

export const MATCH_CRITERIA = "Match criteria";
export const MATCH_TYPES = "Match types";
export const HOW_TO_EVALUATE = "How to evaluate matches";
export const FILTER_MATCHES = "Filter matches";
export const CLEAR_FILTERS = "Clear filters";
/** The phone toolbar's short clear button beside FILTERS (filtersLabel). */
export const CLEAR = "Clear";

/* Match rows (UR5, UR6) */

/** "Facility · 3" | "Facility · 1 of 3" (rows shown of the eligible total). */
export function facilityColumnLabel(shown: number, total: number = shown): string {
  return `Facility · ${shown === total ? total : `${shown} of ${total}`}`;
}
export const WHY_IT_FITS = "Why it fits";
export const CONTACT_ROUTE = "Contact route";
/** Row link to the facility's queue entry in an active campaign: "In <campaign name>". */
export function inCampaignLabel(name: string): string {
  return `In ${name}`;
}
export const NOT_CONFIRMED = "Not confirmed";
/** Accessible name of the group holding the amber "Not confirmed: …" line, the same on every screen (V10). */
export const UNCONFIRMED_GROUP = "Unconfirmed";
export const OPENING_QUESTION = "Opening question";
export const OPEN_FACILITY_RECORD = "Open facility record";

/* Held rows (UR7) */

export const NOTHING_ELIGIBLE_CONFIRM_FIRST = "Nothing eligible yet — confirm these first";
export const NAME_THIS_BUSINESS = "Name this business";
/** Headline of a source row with no street address: "Oakland listing". */
export function listingFallback(city: string | null | undefined): string {
  const c = city?.trim();
  return c ? `${c} listing` : "Listing";
}
/** "Listed on example.com: “Best 30 Wholesale Bakeries”". */
export function listedOnLabel(domain: string, title: string | null | undefined): string {
  const t = title?.replace(/\s+/g, " ").trim();
  return t ? `Listed on ${domain}: “${t}”` : `Listed on ${domain}`;
}
/** Identity rows: the site block label (the page states a type; no business is identified). */
export const TYPE_STATED_ON_PAGE = "Type stated on the page (business not identified)";
/** Identity rows: in place of "What happens there". */
export const WHAT_PAGE_LISTS = "What the page lists";
/** Identity rows: the only next step. */
export function verifyOperatorLabel(address: string | null | undefined): string {
  const a = address?.replace(/\s+/g, " ").trim();
  return a ? `Verify who operates ${a} before calling` : "Verify who operates this site before calling";
}

/* Selection bar (UR8) */

export const SELECTED_FACILITIES = "Selected facilities";
export const CLEAR_SELECTION = "Clear selection";
export const SHOW_HIDDEN = "Show them";
/** "1 hidden by filters" (beside the selection toggle). */
export function hiddenByFiltersLabel(n: number): string {
  return `${n} hidden by filters`;
}

/* Back link (UR9): "← Calls" when the rep came from Calls (?from=calls), else "← Research". */
export const BACK_TO_CALLS = "Calls";
export const BACK_TO_RESEARCH = "Research";
// </wave1:UI-RESEARCH>

// <wave1:UI-BRIEF>
/* Company brief, facility record and evidence (docs/pilot/IMPLEMENTATION_PLAN.md UB1–UB10). Territory, site and rep
   names always come from data; nothing here names a place or a company. */

/** Brief Local matches heading: "Local matches · <territory>" (lead answer G2: the name stands alone), else "Local matches". */
export function localMatchesHeading(territoryName: string | null | undefined): string {
  const t = territoryName?.trim();
  return t ? `${LOCAL_MATCHES} · ${t}` : LOCAL_MATCHES;
}
/** Accessible name of a brief local-matches action: the visible label plus the stored search name. */
export function localMatchesActionName(label: string, searchName: string | null | undefined): string {
  const s = searchName?.trim();
  return s ? `${label} in ${s}` : label;
}
/** Held-only derived search, beside "Review N held". */
export const NONE_ELIGIBLE_YET = "None eligible yet";
/** "No eligible plants" | "No eligible plants · 2 removed by validation". */
export function noEligiblePlantsLabel(removed: number | null | undefined): string {
  const k = Math.max(0, removed ?? 0);
  return k > 0 ? `No eligible plants · ${removedLabel(k)}` : "No eligible plants";
}
/** "Matched on what the Reno plant makes and does: snacks & bakery · baking, mixing". */
export function matchedOnLabel(descriptor: string | null | undefined, connects: string): string {
  const d = descriptor?.trim();
  return `Matched on what the ${d && d !== "Site" ? d : "site"} makes and does: ${connects}`;
}
/** No search was derived from the brief yet: the link to the Find similar plants form with the reference preselected. */
export const FIND_SIMILAR_PLANTS = "Find similar plants";
/** A derived search still running or failed: the plain link to it. */
export const OPEN_SEARCH = "Open search";
export const SEARCH_RUNNING = "Search running";
export const SEARCH_FAILED = "Search failed";
/** Intro of "Contact the reference company": "<site> is outside the territory. Use this to learn …". */
export function referenceContactIntro(site: string | null | undefined): string {
  const s = site?.trim();
  return `${s && s !== "Site" ? s : "This site"} is outside the territory. Use this to learn from the reference company, not as a local prospect.`;
}
/** The opener callout's label on a verified site (VERIFY_FIRST on an unverified one). */
export const SAY_THIS = "Say this";
/** Follow-ups and voicemail under the call-prep block. */
export const SCRIPTS = "Scripts";
/** Inside a source: the source facts line. */
export const DOCUMENT_DATE = "Document date";
export const RETRIEVED = "Retrieved";
export const ORIGINAL = "Original";
/** "1 excerpt" | "3 excerpts". */
export function excerptCountLabel(n: number): string {
  return plural(n, "excerpt", "excerpts");
}
/** "Supports: Address, Facility type, +2 more". */
export function supportsLabel(fields: readonly string[]): string {
  return `Supports: ${fields.join(", ")}`;
}
/** The focused excerpt's way back to the claim it supports: "Back to <claim>". */
export function backToClaimLabel(claim: string | null | undefined): string {
  const c = claim?.trim();
  return c ? `Back to ${c.length > 60 ? `${c.slice(0, 57).trimEnd()}…` : c}` : "Back to the claim";
}
/** Accessible name of a claim attribution: "<Publisher · year>: show the excerpt (<both date kinds>)". */
export function claimAttributionName(text: string, title: string): string {
  return `${text}: show the excerpt (${title})`;
}
/** Facility page shortcut, shown only below 1100 px. */
export const JUMP_TO_NUMBER = "Jump to number and opener";
/** Facility Contacts & routes: the disclosure holding the re-type note, the full citation, what the type means and the corrections. */
export const ROUTE_DETAILS = "Route details";
/** "Removed from 1 search by validation" | "Removed from 2 searches by validation". */
export function removedFromSearchesLabel(k: number): string {
  return `Removed from ${plural(k, "search", "searches")} by validation`;
}
/** Facility whose saved matches are all held or removed: Add to campaign is not the primary action. */
export const NO_ELIGIBLE_MATCH_YET = "No eligible match yet: a source still has to show the work at this site.";
/** After "Use this name": a rename is not proof of the work done at the site. */
export const NAME_SAVED_NOTE = "Name saved. The work at this site still needs a source before it counts as a match.";
/** "Type unconfirmed (listing says production plant · weak evidence)". */
export function typeUnconfirmedText(listing: string, strength: string): string {
  return `${TYPE_UNCONFIRMED} (listing says ${listing} · ${strength})`;
}
/** Identity banner: the question to ask first. */
export function askVerifyLabel(question: string): string {
  return `Ask: ${question}`;
}
/** "Verify first" on a facility whose identity banner already asks the question: the callout refers to it. */
export const ASK_IDENTITY_QUESTION_ABOVE = "Then ask the identity question above.";
// </wave1:UI-BRIEF>

// <wave1:UI-CALLS>
/* Calls start, Campaigns, the campaign picker, Handoffs and Metrics (docs/pilot/IMPLEMENTATION_PLAN.md UC1–UC7). */

/** Calls start, case 1: "Resume 1 callback due" | "Resume 2 callbacks due" (the campaign with the most due). */
export function resumeCallbacksLabel(n: number): string {
  return `Resume ${plural(n, "callback", "callbacks")} due`;
}
/** Calls start, case 1 secondary: unscoped /calls, which lists every due callback first. */
export const ALL_DUE_CALLBACKS = "All due callbacks";
/** Calls start, case 1 sentence (the scoped campaign has nothing due). */
export const CALLBACKS_DUE_ELSEWHERE = "Callbacks are due in another campaign.";
/** Calls start, case 2: a scoped campaign's queue is worked through. */
export const CALL_ANOTHER_CAMPAIGN = "Call another campaign";
export const CHOOSE_A_CAMPAIGN = "Choose a campaign";
/** "Northshore Bakery · 3 callable" (a campaign offered by Call another campaign). */
export function campaignCallableLabel(name: string, callable: number): string {
  return `${name} · ${callable} callable`;
}
/** Phone list: the first pending item is a due callback. "Start with callback due Thu 10:00 AM PT · Dana". */
export function startWithCallbackLabel(when: string, name: string): string {
  return `Start with callback due ${when} · ${name}`;
}
/** Calls start title for an empty scoped campaign: "Add facilities to <campaign name>". */
export function addFacilitiesToLabel(name: string): string {
  return `Add facilities to ${name}`;
}
/**
 * Calls start title when no saved research is in scope: "No research yet · <territory>" ("No research yet" when the
 * territory is unknown). Lead answer G2 (binding): the territory name stands alone as a value, never "in the …".
 */
export function noResearchLabel(territoryName: string | null | undefined): string {
  const t = territoryName?.trim();
  return t ? `No research yet · ${t}` : "No research yet";
}
/** Calls start sentences, one per state. Opening a list never adds or dials anyone (K12), so none says "add". */
export const CALLS_START_SENTENCE = "Review the eligible matches, then select facilities and choose Add to campaign.";
export const NO_ELIGIBLE_SENTENCE = "Saved searches found facilities that need a decision before they can be called.";
export const NO_RESEARCH_SENTENCE = "Find plants like a reference company, or research one company, to start a call list.";
/** Calls start source line words: "{name} · <provenance> · 3 eligible · 1 also in the list above". */
export function eligibleCountLabel(n: number): string {
  return `${n} eligible`;
}
export function alsoAboveLabel(m: number): string {
  return `${m} also in the list above`;
}
/** Other saved lists under the Calls start primary. */
export const OTHER_SAVED_LISTS = "Other saved lists";
/** Shown when the start view could not load (the queue's own message stays). */
export const QUEUE_CLEAR = "Queue clear";

/** Campaign Members' way back: "Add more from <most common source search name>". */
export function addMoreFromLabel(name: string): string {
  return `Add more from ${name}`;
}
/** A member's open follow-up that is due now vs. one scheduled later (K33). */
export const CALLBACK_DUE = "Callback due";
export const UPCOMING_CALLBACK = "Upcoming callback";
/** Calls: the group of callbacks scheduled later (not in the queue yet). */
export const UPCOMING_CALLBACKS_GROUP = "Upcoming callbacks · not due yet";
/** Campaigns list column: open follow-ups due now (shown only when > 0). */
export const CALLBACKS_DUE = "Callbacks due";
/** "Referred by Maria" | "Referred by Maria on Nov 19". */
export function referredByLabel(referrer: string, date?: string | null): string {
  return `Referred by ${referrer}${date ? ` on ${date}` : ""}`;
}
/** Empty Campaigns (one composition with Calls start). */
export const NO_CAMPAIGNS_YET = "No campaigns yet";
export const CAMPAIGNS_EMPTY_SENTENCE = "Select facilities on a list, then choose Add to campaign.";
export const CREATE_EMPTY_CAMPAIGN = "Create an empty campaign";
/** Empty Members view. */
export const NO_FACILITIES_IN_CAMPAIGN = "No facilities in this campaign";
export const CAMPAIGN_NOT_FOUND = "Campaign not found";
export const ALL_CAMPAIGNS = "All campaigns";

/** Campaign picker title: "Add <facility name> to a campaign" (one) | "Add 3 facilities to a campaign". */
export function addToCampaignTitle(count: number, singleName?: string | null): string {
  const n = singleName?.trim();
  if (count === 1 && n) return `Add ${n} to a campaign`;
  return `Add ${plural(count, "facility", "facilities")} to a campaign`;
}
/** The picker's name field (prefilled from the source search, editable). */
export const NEW_CAMPAIGN_NAME = "New campaign name";
export const EXISTING_CAMPAIGNS = "Existing campaigns";
export const LOADING_PREVIEW = "Checking what will be added";

/** Handoffs. */
export const NEXT_COMMITMENT = "Next commitment";
/** Next commitment fallback when no agreed next step was recorded: "Interest: <automation interest>". */
export function interestLabel(interest: string): string {
  return `Interest: ${interest}`;
}
/** Detail-page hint beside an unassigned owner. */
export const ADD_TERRITORY_REP = "add the territory rep";
export const AGREED_NEXT_STEP_GROUP = "Agreed next step";
export const RESEARCH_TO_VERIFY_GROUP = "Research to verify";
export const NO_HANDOFFS_YET = "No handoffs yet";
export const HANDOFFS_EMPTY_SENTENCE = "A handoff is drafted when you save a call with the outcome Meeting booked.";
export const HANDOFF_NOT_FOUND = "Handoff not found";
export const ALL_HANDOFFS = "All handoffs";
export const OPEN_CALLS = "Open Calls";

/** Metrics. */
export const DIALS_OPENED = "Dials opened";
export const NOT_ATTEMPTS = "Not attempts";
export const NO_ATTEMPTS_IN_RANGE = "No completed attempts in this range.";
/** The full counting rules behind HOW_COUNTED (src/lib/calls/metrics.ts). */
export const COUNTING_RULES: readonly string[] = [
  "Completed attempts are calls saved with an outcome in this workspace. Imported call history is not counted.",
  "Dials are Call or Copy number actions. They are counted on their own and never become attempts.",
  "Each rate is a share of completed attempts in the range, shown with its count and denominator.",
  "A call that produced both a referral and a callback counts once toward Opened a next step.",
  "Research to first dial is the median time from a facility's first research to its first dial (or its first saved call, when that came first).",
];
// </wave1:UI-CALLS>

// <fix:RESEARCH-HOME-OWN>
/*
 * Research home: the rep's own research. A company researched by name ("Research a company") is not a reference
 * company: the reference rows only ever show the first batch. So the rep's own briefs get their own list right under
 * the reference section, the shared provenance line names the reference companies as its scope, and a brief of the
 * rep's own that waits on a site choice can be the one action under the title. A run of the rep's own that has no
 * brief yet (still going, or stopped short) is listed at the top of that list, so it is findable after leaving the page.
 */
/** Scope of the reference section's shared provenance line: the reference companies' results only. */
export const REFERENCE_BRIEFS_AND_SEARCHES = "Reference company briefs and searches";
/** Heading of the rep's own briefs on Research (not produced by the reference batch), newest first. */
export const YOUR_RESEARCH = "Your research";
/** Link from Your research to the full Briefs list in Research history (#history-briefs, opened on arrival). */
export const SEE_ALL_BRIEFS = "See all briefs";
/** The one action under the Research title when a brief waits on a site choice: "Pick a site · Creative Werks". */
export function pickASiteLabel(company: string): string {
  return `Pick a site · ${company}`;
}
/** A run of the rep's own still going (Your research): "Creative Werks · Researching…". */
export const RESEARCHING = "Researching…";
/** A failed run of the rep's own that recorded no reason. */
export const RESEARCH_FAILED = "Research failed.";
// </fix:RESEARCH-HOME-OWN>

// <fix:RESEARCH-TARGETING>
/**
 * The brief's notice when the plant location the rep entered in Research a company matches none of the sites research
 * found (never a silent pick of another plant): "We didn't find a site at 1350 Munger Rd, Bartlett, IL. This brief
 * covers 1470 Brummel Avenue, Elk Grove Village, IL 60007." Without `site` (the rep picks one, or none was found)
 * only the first sentence.
 */
export function locationMissText(location: string, site: string | null): string {
  return site ? `We didn't find a site at ${location}. This brief covers ${site}.` : `We didn't find a site at ${location}.`;
}
// </fix:RESEARCH-TARGETING>
