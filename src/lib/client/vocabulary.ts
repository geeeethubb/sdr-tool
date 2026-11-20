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
      return "Unverified";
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

/** How two facility records relate after the duplicate review ("Same site as TCHO Chocolate"). */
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
