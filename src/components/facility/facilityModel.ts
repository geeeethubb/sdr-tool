/**
 * Pure view model for the facility record and the brief's route row (no React, unit-tested): route origin and
 * reclassification wording, the deterministic next action, the "came from" context, review-decision requests and
 * contact name status. Labels come from src/lib/client/vocabulary.ts; nothing here invents data.
 */
import type {
  BriefSummary,
  ContactView,
  EvidenceView,
  FacilityDetail,
  MatchReasonView,
  ReviewDecisionRequest,
  RouteView,
} from "@/lib/api-types";
import type { EvidenceScope, FacilityReviewStatus, ReviewReason } from "@/lib/types";
import {
  CONTACT_NAME_LABEL,
  CRM_LABEL,
  DNC_LABEL,
  FACILITY_RELATION_LABEL,
  MATCH_KIND_LABEL,
  ROUTE_BASIS_LABEL,
  ROUTE_TYPE_LABEL,
  evidenceDates,
  fmtDateWithYear,
  isIdentityReason,
  NAME_SAVED_NOTE,
  NOT_CONFIRMED,
  TYPE_UNCONFIRMED,
  leadReviewReason,
  typeUnconfirmedText,
} from "@/lib/client/vocabulary";
import { FACILITY_TYPE_LABEL } from "@/lib/types";
import { firstSentenceOf, withoutSourceDomains } from "@/components/research/matchFields";

export type RouteBasis = keyof typeof ROUTE_BASIS_LABEL;

/**
 * "Thu, Nov 19, 2026, 10:00 AM PST": a date and time that always carries its year (a history entry or callback never
 * reads as this year's by accident), in the record's own time zone when given.
 */
export function fmtDateTimeWithYear(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "Date unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" }).format(d);
}

/** Origin of a route, separate from its type. The server sends `basis`; older payloads fall back to provenance. */
export function routeBasis(r: Pick<RouteView, "basis" | "provenance">): RouteBasis {
  if (r.basis) return r.basis;
  switch (r.provenance) {
    case "manual":
      return "rep_confirmed";
    case "call":
      return "call_confirmed";
    case "import":
      return "import";
    case "apollo":
      return "apollo";
    default:
      return "published";
  }
}

const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/**
 * When the credibility review re-typed a route, the original type stays visible:
 * "Was labeled Facility switchboard; the number is a company line".
 */
export function routeReclassifiedText(r: Pick<RouteView, "routeType" | "routeTypeOriginal" | "routeTypeReason">): string | null {
  const orig = r.routeTypeOriginal;
  if (!orig || orig === r.routeType) return null;
  const reason = r.routeTypeReason?.trim().replace(/\.$/, "");
  return `Was labeled ${ROUTE_TYPE_LABEL[orig]}; ${reason ? lowerFirst(reason) : `now ${ROUTE_TYPE_LABEL[r.routeType].toLowerCase()}`}`;
}

/**
 * The "Route details" disclosure of one route (B20) and the confirmation inside it. The rep opens it natively; Retire
 * (or a Restore that affects everyone) asks once more inside it. Every step that removes the focused button names
 * where focus goes next, so it never falls to <body>:
 * - Retire / Restore swaps the action buttons for the confirmation: focus moves into it (its first control: the "Why"
 *   choice, or "Restore number");
 * - Cancel closes only the confirmation: the disclosure stays open and focus returns to the button that asked;
 * - a saved change closes the confirmation (the route's buttons change with it): focus goes to the summary;
 * - a failed change keeps everything open: focus returns to the button that sent it (re-enabled once not busy).
 */
export interface RouteDetailsState {
  open: boolean;
  confirming: "retire" | "restore" | null;
  /**
   * Where focus goes next: "confirm" the confirmation's first control, "submit" its sending button, "action" the
   * route's own action button (Retire / Restore), "summary" the disclosure's summary.
   */
  focus: "confirm" | "submit" | "action" | "summary" | null;
}
export type RouteDetailsEvent =
  | { type: "toggle"; open: boolean }
  | { type: "confirm"; kind: "retire" | "restore" }
  | { type: "cancel" }
  | { type: "saved" }
  | { type: "failed" }
  | { type: "focused" };

export const ROUTE_DETAILS_CLOSED: RouteDetailsState = { open: false, confirming: null, focus: null };

export function routeDetailsReducer(s: RouteDetailsState, e: RouteDetailsEvent): RouteDetailsState {
  switch (e.type) {
    case "toggle":
      return s.open === e.open ? s : { ...s, open: e.open };
    case "confirm":
      // The pressed button leaves with the action row: focus into the confirmation that replaces it.
      return { open: true, confirming: e.kind, focus: "confirm" };
    case "cancel":
      // Back to the button that asked (Retire / Restore), in the disclosure that stays open.
      return { open: true, confirming: null, focus: "action" };
    case "saved":
      // The route changed (retired ↔ active) and its buttons with it; the summary is the control that stays.
      return { open: true, confirming: null, focus: "summary" };
    case "failed":
      // Nothing changed: back to the button that sent it (it was disabled while busy), confirmation still open.
      return { ...s, open: true, focus: s.confirming ? "submit" : "action" };
    case "focused":
      return s.focus ? { ...s, focus: null } : s;
  }
}

/**
 * A route's dates with their kind. The route's source page is looked up among the evidence (same URL) for its page
 * date and retrieval date; rep- or call-confirmed routes read as a confirmation; otherwise the stored source date is
 * shown as such, never as "published".
 */
export function routeDatesText(
  r: Pick<RouteView, "sourceUrl" | "sourceDate" | "basis" | "provenance">,
  evidence: readonly EvidenceView[] = [],
  now?: Date,
): string | null {
  const basis = routeBasis(r);
  if ((basis === "rep_confirmed" || basis === "call_confirmed") && r.sourceDate) {
    return evidenceDates({ confirmedAt: r.sourceDate, confirmedBy: basis === "call_confirmed" ? "call" : "rep", now }).checked;
  }
  const url = r.sourceUrl?.trim().toLowerCase();
  const ev = url ? evidence.find((e) => e.source && e.source.url.trim().toLowerCase() === url) : undefined;
  if (ev?.source) {
    const parts = evidenceDates({ publishedAt: ev.source.publishedAt, retrievedAt: ev.retrievedAt ?? ev.source.retrievedAt, field: "phone", now });
    return [parts.source, parts.checked].filter(Boolean).join(" · ");
  }
  const d = fmtDateWithYear(r.sourceDate);
  return d ? `Source date ${d}` : null;
}

/** The active route behind the facility's best phone (the number the rep would dial). */
export function bestRouteOf(d: Pick<FacilityDetail, "facility" | "routes">): RouteView | null {
  const phone = d.facility.bestPhone;
  if (!phone) return null;
  return d.routes.find((r) => r.phone?.id === phone.id && r.status === "active") ?? null;
}

/* ------------------------------------------------------------------ */
/* Whose local time                                                    */
/* ------------------------------------------------------------------ */

const ZONE_BY_WORD: [RegExp, string][] = [
  [/\beastern(?:\s+(?:standard|daylight))?\s+time\b/i, "America/New_York"],
  [/\bcentral(?:\s+(?:standard|daylight))?\s+time\b/i, "America/Chicago"],
  [/\bmountain(?:\s+(?:standard|daylight))?\s+time\b/i, "America/Denver"],
  [/\bpacific(?:\s+(?:standard|daylight))?\s+time\b/i, "America/Los_Angeles"],
  [/\batlantic(?:\s+(?:standard|daylight))?\s+time\b/i, "America/Halifax"],
];

/** "9–5 PT", "9am-5pm ET", "10 a.m. EST": a zone abbreviation right after an hour (so "Hartford, CT" is never read as one). */
const ZONE_AFTER_HOUR = /\d\s*(?:[ap]\.?\s?m\.?)?\s*\b(E|C|M|P)[SD]?T\b/;
const ZONE_BY_LETTER: Record<string, string> = { E: "America/New_York", C: "America/Chicago", M: "America/Denver", P: "America/Los_Angeles" };

/**
 * The time zone a route's own label documents ("signature block: Cambridge, ON — Eastern time", "Mon–Fri 9–5 PT"), or
 * null. Only stated zones count; nothing is inferred from an area code or a city.
 */
export function documentedZone(label: string | null | undefined): string | null {
  const t = label?.trim();
  if (!t) return null;
  for (const [re, zone] of ZONE_BY_WORD) if (re.test(t)) return zone;
  const m = ZONE_AFTER_HOUR.exec(t);
  return m ? ZONE_BY_LETTER[m[1]] ?? null : null;
}

export interface RouteClock {
  timeZone: string;
  /**
   * "route": the clock where this line rings (its label documents the zone, or it is the site's own switchboard), shown
   * beside the route as "Local time". "site": only the site's clock is known and the line may ring elsewhere (a direct
   * line, a company or corporate number): shown apart from the route and the person, as "Site time".
   */
  scope: "route" | "site";
}

/**
 * Whose local time a call-prep route row can show. The facility's time zone is the site's clock; it is the contact's
 * clock only for the site's own switchboard. A documented zone in the route's label wins (a direct line documented as
 * Eastern time is never shown on the plant's Pacific clock).
 */
export function routeClock(route: Pick<RouteView, "routeType" | "label"> | null | undefined, siteTimeZone: string | null | undefined): RouteClock | null {
  const documented = documentedZone(route?.label);
  if (documented) return { timeZone: documented, scope: "route" };
  if (!siteTimeZone) return null;
  return { timeZone: siteTimeZone, scope: route?.routeType === "facility_switchboard" ? "route" : "site" };
}

/** The words before a clock: "Local time" for the route's own clock, "Site time" for the site's. */
export function clockLabel(c: Pick<RouteClock, "scope">): string {
  return c.scope === "route" ? "Local time" : "Site time";
}

/* ------------------------------------------------------------------ */
/* Contacts                                                            */
/* ------------------------------------------------------------------ */

/** Name status label for a contact, or null when the name is fine (absent = ok). */
export function contactNameLabel(c: Pick<ContactView, "nameStatus" | "fullName">): string | null {
  const st = c.nameStatus ?? (c.fullName ? "ok" : "role_only");
  if (st === "ok") return null;
  return CONTACT_NAME_LABEL[st] || null;
}

/** A person can be recommended by name only when the name is fine or a first name; never a name under review. */
export function contactRecommendable(c: Pick<ContactView, "nameStatus" | "status">): boolean {
  if (c.status !== "active") return false;
  return c.nameStatus !== "needs_review" && c.nameStatus !== "rejected";
}

/** The role to ask for, from the facility's contacts: the first active, recommendable contact with a role or title. */
export function roleToAskFor(contacts: readonly ContactView[]): string | null {
  for (const c of contacts) {
    if (!contactRecommendable(c)) continue;
    const role = c.targetRole?.trim() || (!c.fullName ? c.title?.trim() : null);
    if (role) return role;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Review                                                              */
/* ------------------------------------------------------------------ */

export interface ReviewState {
  status: FacilityReviewStatus;
  reasons: ReviewReason[];
  originalName: string | null;
  suggestedName: string | null;
  links: NonNullable<FacilityDetail["review"]>["links"];
  decisions: NonNullable<FacilityDetail["review"]>["decisions"];
}

/** Review state from the detail (or the card's fields when the detail block is absent). Absent = eligible. */
export function reviewState(d: Pick<FacilityDetail, "facility" | "review">): ReviewState {
  const r = d.review;
  return {
    status: r?.status ?? d.facility.reviewStatus ?? "eligible",
    reasons: r?.reasons ?? d.facility.reviewReasons ?? [],
    originalName: r?.originalName ?? d.facility.originalName ?? null,
    suggestedName: r?.suggestedName ?? null,
    links: r?.links ?? (d.facility.linkedTo ? [{ facilityId: d.facility.linkedTo.facilityId, name: d.facility.linkedTo.name, relation: "same_site", origin: "auto", isCanonical: true }] : []),
    decisions: r?.decisions ?? [],
  };
}

/** An identity hold: the review banner is titled "Verify facility identity" and asks the identity question. */
export function isIdentityHold(rs: Pick<ReviewState, "status" | "reasons">): boolean {
  return rs.status === "needs_review" && isIdentityReason(leadReviewReason(rs.reasons));
}

/**
 * Whether the review banner states the identity question ("Ask: …"). When it does, the call prep's "Verify first"
 * callout keeps only the greeting and refers to that question, so the sentence is shown once on the page.
 */
export function bannerAsksIdentity(rs: Pick<ReviewState, "status" | "reasons">, verifyQuestion: string | null | undefined): boolean {
  return isIdentityHold(rs) && !!verifyQuestion?.trim();
}

/**
 * The verification opener without its identity question ("Hi, this is <rep> with Formic. <question>" → "Hi, this is
 * <rep> with Formic."), for a page that states the question elsewhere. Null when nothing but the question is left.
 */
export function openerWithoutQuestion(opener: string | null | undefined, question: string | null | undefined): string | null {
  const o = opener?.trim() ?? "";
  const q = question?.trim() ?? "";
  if (!o) return null;
  if (!q) return o;
  const rest = o.split(q).join(" ").replace(/\s+/g, " ").trim();
  return rest || null;
}

export interface ReviewAction {
  id: string;
  /** Visible button text: exactly "Confirm", "Reject", "Use this name" or "Not the same site". */
  label: string;
  /** Screen-reader context appended to the label (e.g. " as Harbor Bakery"). */
  context: string;
  request: ReviewDecisionRequest;
  /** Reject asks once more before it is sent. */
  confirm: string | null;
}

/** Subject key of a facility link: '<facilityId>|<canonicalFacilityId>'. */
export function linkSubjectKey(facilityId: string, link: { facilityId: string; isCanonical: boolean }): string {
  return link.isCanonical ? `${facilityId}|${link.facilityId}` : `${link.facilityId}|${facilityId}`;
}

/**
 * The rep's review actions for a facility. Needs review: Confirm, Reject, Use this name (when a name is suggested)
 * and Not the same site (per possible duplicate or same-site link). Linked: Not the same site.
 */
export function reviewActions(facilityId: string, rs: ReviewState): ReviewAction[] {
  const out: ReviewAction[] = [];
  const subject = { subjectType: "facility" as const, subjectKey: facilityId };
  if (rs.status === "needs_review") {
    out.push({ id: "confirm", label: "Confirm", context: " this site", request: { ...subject, decision: "confirm" }, confirm: null });
    if (rs.suggestedName) {
      out.push({
        id: "rename",
        label: "Use this name",
        context: `: ${rs.suggestedName}`,
        request: { ...subject, decision: "rename", value: { name: rs.suggestedName } },
        confirm: null,
      });
    }
  }
  for (const l of rs.links) {
    if (l.relation === "distinct") continue;
    out.push({
      id: `unlink:${l.facilityId}`,
      label: "Not the same site",
      context: ` as ${l.name}`,
      request: { subjectType: "facility_link", subjectKey: linkSubjectKey(facilityId, l), decision: "unlink" },
      confirm: null,
    });
  }
  if (rs.status === "needs_review") {
    out.push({
      id: "reject",
      label: "Reject",
      context: " this record",
      request: { ...subject, decision: "reject" },
      confirm: "Reject this record? It leaves matches, counts and the call queue. Its sources, notes and history are kept.",
    });
  }
  return out;
}

/**
 * Rep decisions on a contact's name (subject "contact"). A malformed name: use the suggested name, keep the name as
 * written, or mark it as not a person (asked once more). A contact the review set aside as not a person: undo with
 * "This is a person". Nothing is deleted either way; contact names are never rewritten (the decision is applied as a
 * display choice by the contacts pass).
 */
export function contactNameActions(contact: Pick<ContactView, "id" | "nameStatus" | "suggestedName" | "fullName">): ReviewAction[] {
  const subject = { subjectType: "contact" as const, subjectKey: contact.id };
  const named = contact.fullName ? `: ${contact.fullName}` : "";
  if (contact.nameStatus === "rejected") {
    return [{ id: "confirm", label: "This is a person", context: named, request: { ...subject, decision: "confirm" }, confirm: null }];
  }
  if (contact.nameStatus !== "needs_review") return [];
  const out: ReviewAction[] = [];
  if (contact.suggestedName) {
    out.push({ id: "rename", label: "Use this name", context: `: ${contact.suggestedName}`, request: { ...subject, decision: "rename", value: { name: contact.suggestedName } }, confirm: null });
  }
  out.push({ id: "confirm", label: "Name is correct", context: named, request: { ...subject, decision: "confirm" }, confirm: null });
  out.push({
    id: "reject",
    label: "Not a person",
    context: named,
    request: { ...subject, decision: "reject" },
    confirm: "Mark this as not a person? It moves under Not shown as contacts; its source and routes are kept.",
  });
  return out;
}

export const DECISION_DONE: Record<ReviewDecisionRequest["decision"], string> = {
  confirm: "Confirmed. The record is updating.",
  reject: "Rejected. The record is updating; its sources and history are kept.",
  // A rename is not proof of the work done at the site (decision 9).
  rename: NAME_SAVED_NOTE,
  link: "Linked. The record is updating.",
  unlink: "Marked as a different site. The record is updating.",
  retype: "Route type saved. The record is updating.",
};

/** "Same site as" / "Possible duplicate of" / "Different site from" (vocabulary.FACILITY_RELATION_LABEL). */
export function relationLabel(relation: keyof typeof FACILITY_RELATION_LABEL): string {
  return FACILITY_RELATION_LABEL[relation];
}

/* ------------------------------------------------------------------ */
/* Next action and where the rep came from                             */
/* ------------------------------------------------------------------ */

export interface NextAction {
  text: string;
  tone: "bad" | "warn" | "info" | "ok" | "neutral";
  /** The action is a call on the best route: its wording already says what the route type is for. */
  route?: boolean;
}

/**
 * A referral to someone at this facility: a referral route, or a follow-up created by one. Like the call queue, a
 * Formic customer with a referral (or a due callback) is still worked by the rep.
 */
function hasReferral(d: Pick<FacilityDetail, "routes" | "followUps">): boolean {
  return d.routes.some((r) => r.routeType === "referral" && r.status === "active") || d.followUps.some((f) => f.status === "open" && !!f.referrer);
}

/**
 * The one next action for this facility, derived deterministically (first match wins): do not contact, review,
 * linked record, due callback, meeting booked, disqualified, a Formic customer (routed through its account owner, as
 * the call queue holds customers back unless a callback is due or a referral exists), a callable route, else find a
 * number.
 */
export function facilityNextAction(d: Pick<FacilityDetail, "facility" | "routes" | "contacts" | "followUps" | "review"> & Partial<Pick<FacilityDetail, "crm">>): NextAction {
  const fac = d.facility;
  if (fac.dnc) return { text: `${DNC_LABEL}: suppressed in every campaign${fac.dncReason ? ` (${fac.dncReason})` : ""}.`, tone: "bad" };
  const rs = reviewState(d);
  if (rs.status === "needs_review") return { text: "Review this record before calling: confirm the site, use the suggested name, or reject it.", tone: "warn" };
  if (rs.status === "linked") {
    const canon = rs.links.find((l) => l.isCanonical && l.relation === "same_site");
    return { text: canon ? `Same site as ${canon.name}: work from that record.` : "Same site as another record: work from the main record.", tone: "warn" };
  }
  const due = d.followUps.find((f) => f.status === "open" && f.isDue);
  if (due) return { text: `Callback due ${fmtDateTimeWithYear(due.dueAt, due.dueTimezone)}: ${due.action}`, tone: "info" };
  if (fac.leadStatus === "meeting_booked") return { text: "Meeting booked: open the handoff.", tone: "ok" };
  if (fac.leadStatus === "disqualified") return { text: "Disqualified: no call needed.", tone: "neutral" };
  const crm = d.crm?.status ?? fac.crmStatus;
  if (crm === "customer" && !hasReferral(d)) {
    const owner = d.crm?.owner?.trim() || fac.accountOwner?.trim() || null;
    return { text: `${CRM_LABEL.customer}: route through the account owner${owner ? `, ${owner}` : ""}, not a cold call.`, tone: "warn" };
  }
  const route = bestRouteOf(d);
  if (fac.callable && route) {
    const role = roleToAskFor(d.contacts);
    const where = fac.city ? `the ${fac.city} site` : "the site";
    const contact = route.contactId ? d.contacts.find((c) => c.id === route.contactId) : undefined;
    switch (route.routeType) {
      case "direct_line":
        return { text: contact?.fullName && contactRecommendable(contact) ? `Call ${contact.fullName} on the direct line.` : "Call the direct line.", tone: "ok", route: true };
      case "referral":
        return { text: contact?.fullName && contactRecommendable(contact) ? `Call ${contact.fullName} (referral).` : "Call the referral route.", tone: "ok", route: true };
      case "company_line":
        return { text: `Call the company line and ask to be routed to ${where}${role ? `, then ask for the ${lowerFirst(role)}` : ""}.`, tone: "ok", route: true };
      case "corporate_office":
        return { text: `Call the corporate office and ask who runs ${where}.`, tone: "ok", route: true };
      default:
        return { text: `Call the ${ROUTE_TYPE_LABEL[route.routeType].toLowerCase()}${role ? ` and ask for the ${lowerFirst(role)}` : ""}.`, tone: "ok", route: true };
    }
  }
  return { text: "Find a number: add one under Contacts & routes, or search people with Apollo if it is set up.", tone: "warn" };
}

/**
 * The site's do-not-contact and CRM status, in the facility record's words (spec §2: the same factual labels on the
 * brief, the match row and the facility). Null while the site record has not loaded, or when neither applies.
 */
export function siteRestriction(detail: Pick<FacilityDetail, "facility" | "crm"> | null | undefined): { dnc: string | null; customer: string | null } | null {
  if (!detail) return null;
  const f = detail.facility;
  const dnc = f.dnc ? `${DNC_LABEL}${f.dncReason?.trim() ? ` · ${f.dncReason.trim()}` : ""}` : null;
  const crm = detail.crm?.status ?? f.crmStatus;
  const owner = detail.crm?.owner?.trim() || f.accountOwner?.trim() || null;
  const customer = crm === "customer" ? `${CRM_LABEL.customer}${owner ? ` · ${owner}` : ""}: route through the account owner, not a cold call.` : null;
  return dnc || customer ? { dnc, customer } : null;
}

/**
 * Why Add to campaign is not offered for this record (spec §3: unresolved identities stay out of campaigns and bulk
 * calling): a site held for review is confirmed first; a record linked to another site is worked from that record.
 * Null when the record can be added (do not contact is handled by the campaign itself, which suppresses it).
 */
export function addBlockedReason(rs: Pick<ReviewState, "status" | "links">, opts: { where?: "record" | "brief" } = {}): string | null {
  if (rs.status === "needs_review") {
    // On the brief the review banner is on the site record, not above the button.
    return opts.where === "brief"
      ? "Held for review: confirm this site on its site record before adding it to a campaign."
      : "Held for review: confirm this site above before adding it to a campaign.";
  }
  if (rs.status === "linked") {
    const canon = rs.links.find((l) => l.isCanonical && l.relation === "same_site");
    return canon ? `Same site as ${canon.name}: add that record to a campaign instead.` : "Same site as another record: add the main record to a campaign instead.";
  }
  return null;
}

export interface PrimaryMatchLine {
  searchId: string;
  searchName: string;
  kind: MatchReasonView["matchKind"];
  /** Shared work step, when the match names one ("Hand case packing"). */
  workflow: string | null;
  /** One clause: an identity or duplicate hold leads with its review reason; otherwise the first sentence of the reason. */
  text: string;
  held: boolean;
  /** The rep came from this search (`?from=search:<id>`). */
  fromSearch: boolean;
  /**
   * What the match's own evidence supports, when it is not plainly this site today ("historical" with the record's
   * year, "company", "unverified"); null for site evidence or no scoped evidence. Shown as a scope chip beside it.
   */
  scope: { scope: Exclude<EvidenceScope, "site">; year: number | null } | null;
  /** The match kind as shown: the label, "Proposed: <kind>, unconfirmed" while held, none for an identity hold. */
  kindText: string | null;
}

/** Fields that state an operating fact (what is made or done at the site): their scope qualifies the match reason. */
const OPERATING_FIELDS = new Set(["work_step", "process", "equipment", "capability", "pack_format", "product", "facility_type", "other"]);

const yearOf = (iso: string | null | undefined): number | null => {
  const m = /^((?:19|20)\d{2})/.exec(iso?.trim() ?? "");
  return m ? Number(m[1]) : null;
};

/**
 * The scope of a match reason: from its accepted operating-fact evidence when every scoped row is outside "this site"
 * (historical wins with its newest year), else from a "documented in YYYY" qualifier in the reason itself.
 */
export function matchReasonScope(m: Pick<MatchReasonView, "reason" | "evidence">): PrimaryMatchLine["scope"] {
  const rows = m.evidence.filter((e) => OPERATING_FIELDS.has(e.field) && e.acceptance !== "rejected" && e.scope);
  if (rows.length && rows.every((e) => e.scope !== "site")) {
    const hist = rows.filter((e) => e.scope === "historical");
    if (hist.length) {
      const years = hist.map((e) => yearOf(e.source?.publishedAt)).filter((y): y is number => y != null);
      return { scope: "historical", year: years.length ? Math.max(...years) : null };
    }
    const scope = rows.some((e) => e.scope === "company") ? "company" : "unverified";
    return { scope, year: null };
  }
  const documented = /\bdocumented in ((?:19|20)\d{2})\b/i.exec(m.reason ?? "");
  return !rows.length && documented ? { scope: "historical", year: Number(documented[1]) } : null;
}

/**
 * The match reason for the search the rep came from (else the first saved match), as one line for call prep. The full
 * reason, its evidence and the other searches stay in "Why it’s on your list" below.
 */
export function primaryMatchLine(reasons: readonly MatchReasonView[], from: string | null | undefined): PrimaryMatchLine | null {
  const { primary } = orderMatchReasons(reasons, from);
  if (!primary) return null;
  const held = !!primary.reviewStatus && primary.reviewStatus !== "eligible";
  const lead = held ? leadReviewReason(primary.reviewReasons) : null;
  const text = lead?.text.trim() || firstSentence(primary.reason);
  const f = parseFrom(from);
  return {
    searchId: primary.searchId,
    searchName: primary.searchName,
    kind: primary.matchKind,
    workflow: lead ? null : primary.sharedWorkflow?.trim() || null,
    text,
    held,
    fromSearch: f?.kind === "search" && f.id === primary.searchId,
    scope: matchReasonScope(primary),
    // Same wording as a held match row: no kind while the identity is unresolved, a proposed kind otherwise.
    kindText: !held ? MATCH_KIND_LABEL[primary.matchKind] : isIdentityReason(lead) ? null : `Proposed: ${MATCH_KIND_LABEL[primary.matchKind]}, unconfirmed`,
  };
}

/**
 * First sentence of a stored match reason. Only the source domain is dropped from its citation (the source is linked
 * below); the date qualifier stays ("(documented in 2022)", "records (2022)"), and an abbreviation such as "707 W."
 * never ends the sentence.
 */
export function firstSentence(reason: string | null | undefined): string {
  return firstSentenceOf(withoutSourceDomains((reason ?? "").replace(/\s+/g, " ").trim()));
}

/** `?from=search:<id>` or `?from=brief:<id>` (anything else is ignored). */
export function parseFrom(from: string | null | undefined): { kind: "search" | "brief"; id: string } | null {
  const m = /^(search|brief):([A-Za-z0-9_-]{1,80})$/.exec(from?.trim() ?? "");
  return m ? { kind: m[1] as "search" | "brief", id: m[2] } : null;
}

/** "Back to <search name>" / "Back to <company> brief" / "Back". */
export function backLabel(
  d: { matchReasons: Pick<MatchReasonView, "searchId" | "searchName">[]; briefs: Pick<BriefSummary, "id" | "orgName" | "query">[] },
  from: string | null | undefined,
): string {
  const f = parseFrom(from);
  if (f?.kind === "search") {
    const m = d.matchReasons.find((r) => r.searchId === f.id);
    if (m) return `Back to ${m.searchName}`;
  }
  if (f?.kind === "brief") {
    const b = d.briefs.find((x) => x.id === f.id);
    if (b) return `Back to ${b.orgName?.trim() || b.query} brief`;
  }
  return "Back";
}

/** Where Back goes when there is no history entry. */
export function backHref(from: string | null | undefined): string {
  const f = parseFrom(from);
  if (f?.kind === "search") return `/research/searches/${encodeURIComponent(f.id)}`;
  if (f?.kind === "brief") return `/research/briefs/${encodeURIComponent(f.id)}`;
  return "/research";
}

/** Eligible (absent = eligible) first, then held or linked, then removed by validation. */
function matchRank(m: Pick<MatchReasonView, "reviewStatus">): number {
  const st = m.reviewStatus ?? "eligible";
  return st === "eligible" ? 0 : st === "unsupported" ? 2 : 1;
}

/**
 * The match context of the search the rep came from first; without ?from, the first eligible match leads (then a held
 * one, then one removed by validation). The others follow in their saved order.
 */
export function orderMatchReasons<T extends Pick<MatchReasonView, "searchId"> & Partial<Pick<MatchReasonView, "reviewStatus">>>(
  reasons: readonly T[],
  from: string | null | undefined,
): { primary: T | null; others: T[] } {
  const f = parseFrom(from);
  let i = f?.kind === "search" ? reasons.findIndex((r) => r.searchId === f.id) : -1;
  if (i < 0 && reasons.length) {
    const best = Math.min(...reasons.map(matchRank));
    i = reasons.findIndex((r) => matchRank(r) === best);
  }
  if (i >= 0) return { primary: reasons[i], others: reasons.filter((_, j) => j !== i) };
  return { primary: null, others: [] };
}

/**
 * The match contexts as the facility page shows them (B24): the leading match, the other searches that list it
 * (eligible or held), and the searches whose validation removed it (counted apart, never as a match).
 */
export function splitMatchReasons<T extends Pick<MatchReasonView, "searchId"> & Partial<Pick<MatchReasonView, "reviewStatus">>>(
  reasons: readonly T[],
  from: string | null | undefined,
): { primary: T | null; others: T[]; removed: T[] } {
  const { primary, others } = orderMatchReasons(reasons, from);
  return { primary, others: others.filter((m) => m.reviewStatus !== "unsupported"), removed: others.filter((m) => m.reviewStatus === "unsupported") };
}

/** Saved matches exist and none is eligible: the work at this site still needs a source before it counts (B23). */
export function noEligibleMatch(reasons: readonly Pick<MatchReasonView, "reviewStatus">[]): boolean {
  return reasons.length > 0 && reasons.every((m) => (m.reviewStatus ?? "eligible") !== "eligible");
}

/**
 * The facility type as shown: the type and its status, or, when the read model says the type is not confirmed:
 * - a stored type a published source lists (facilityTypeStatus "published"), resting on weak evidence or under an
 *   unresolved identity: "Type unconfirmed (listing says production plant · weak evidence | identity unresolved)";
 * - no type at all (the "unconfirmed" placeholder): "Type unconfirmed", plus "(identity unresolved)" under an identity
 *   hold. Nothing was listed, so nothing is quoted;
 * - any other type (the research only inferred it — status "hypothesis" — or its origin is not given):
 *   "Type unconfirmed (possibly a distribution center)", plus " · identity unresolved" / " · weak evidence" when that
 *   is why. No listing is claimed, with or without an identity hold: the wording follows where the type came from.
 */
export function facilityTypeText(
  fac: Pick<FacilityDetail["facility"], "facilityType" | "typeConfirmed" | "typeBasis"> & Partial<Pick<FacilityDetail["facility"], "facilityTypeStatus">>,
): { text: string; unconfirmed: boolean } {
  const label = FACILITY_TYPE_LABEL[fac.facilityType] ?? fac.facilityType;
  if (fac.typeConfirmed !== false) return { text: label, unconfirmed: false };
  const identity = fac.typeBasis === "identity_unresolved";
  if (fac.facilityType === "unconfirmed") return { text: identity ? `${TYPE_UNCONFIRMED} (identity unresolved)` : TYPE_UNCONFIRMED, unconfirmed: true };
  const noun = lowerFirst(label);
  const strength = identity ? "identity unresolved" : fac.typeBasis === "weak_only" ? "weak evidence" : null;
  if (strength && fac.facilityTypeStatus === "published") return { text: typeUnconfirmedText(noun, strength), unconfirmed: true };
  const possibly = `possibly ${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
  return { text: `${TYPE_UNCONFIRMED} (${strength ? `${possibly} · ${strength}` : possibly})`, unconfirmed: true };
}

/**
 * The facility's product and work-step tags split for display: tags a source supports stay tags; tags the research
 * only inferred (status "hypothesis") are named once on one amber "Not confirmed: Bagging (work step) · …" line
 * (decision 10, V10), never as grey dashed "Bagging ?" pills.
 */
export function splitFacilityTags<T extends FacilityDetail["tags"][number]>(tags: readonly T[]): { supported: T[]; unconfirmed: string[] } {
  const supported: T[] = [];
  const seen = new Set<string>();
  const unconfirmed: string[] = [];
  for (const t of tags) {
    if (t.status !== "hypothesis") {
      supported.push(t);
      continue;
    }
    const value = t.value.replace(/\s*\?+\s*$/, "").replace(/\s+/g, " ").trim();
    const key = `${t.kind}:${value.toLowerCase()}`;
    if (!value || seen.has(key)) continue;
    seen.add(key);
    unconfirmed.push(`${value} (${t.kind.replace(/_/g, " ")})`);
  }
  return { supported, unconfirmed };
}

/** A match's unconfirmed work steps for the amber "Not confirmed: …" line: the stored "?" mark dropped, each once. */
export function unconfirmedSteps(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const t = v.replace(/\s*\?+\s*$/, "").replace(/\s+/g, " ").trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

/**
 * The one amber uncertainty line every screen shows (decision 10, V10), for a match's steps or for the inferred tags
 * splitFacilityTags names: "Not confirmed: Bagging · Case packing", each item once without its "?"; null when empty.
 */
export function notConfirmedText(items: readonly string[]): string | null {
  const list = unconfirmedSteps(items);
  return list.length ? `${NOT_CONFIRMED}: ${list.join(" · ")}` : null;
}

/** The search name the campaign picker suggests: the search the rep came from, else the facility name (decision 3). */
export function pickerSuggestedName(d: Pick<FacilityDetail, "facility" | "matchReasons">, from: string | null | undefined): string {
  const f = parseFrom(from);
  const m = f?.kind === "search" ? d.matchReasons.find((r) => r.searchId === f.id) : undefined;
  return m?.searchName ?? d.facility.name;
}

/** The search id of ?from=search:<id>, else null. */
export function fromSearchId(from: string | null | undefined): string | null {
  const f = parseFrom(from);
  return f?.kind === "search" ? f.id : null;
}

/** Evidence id → names of the saved searches whose match uses it (for "Used in" on grouped evidence). */
export function evidenceUsage(reasons: readonly Pick<MatchReasonView, "searchName" | "evidence">[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of reasons) {
    for (const e of m.evidence) {
      const list = out.get(e.id) ?? [];
      if (!list.includes(m.searchName)) list.push(m.searchName);
      out.set(e.id, list);
    }
  }
  return out;
}

/** The facility's evidence plus any match evidence not already in it (by id), so grouping sees every row once. */
export function allEvidence(d: Pick<FacilityDetail, "evidence" | "matchReasons">): EvidenceView[] {
  const seen = new Set(d.evidence.map((e) => e.id));
  const out = [...d.evidence];
  for (const m of d.matchReasons) for (const e of m.evidence) if (!seen.has(e.id)) (seen.add(e.id), out.push(e));
  return out;
}
