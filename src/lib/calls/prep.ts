/**
 * Call prep for one facility (docs/pilot/IMPLEMENTATION_PLAN.md decision 6, B7). The ONE server path that builds what
 * the rep says and asks: Calls (QueueItem.callPrep), the facility page (FacilityDetail.callPrep), the brief
 * (BriefView.callPrep) and the match rows (fit, routeLine, openingQuestion) all read these functions, so they show the
 * same strings.
 *
 * Built live every time from stored records: a stored brief opener or question is never copied. The rules come from
 * the pure modules (questions.ts chooses the question, callprep.ts words the fit, the routing instruction and the
 * opener); this file only gathers their inputs. The rep's name comes from configuration (SDR_NAME).
 *
 * Route and role selection (the best callable route, the contact or role to ask for) moved here from queue.ts; the
 * queue calls these helpers.
 */
import type { DB } from "../db";
import type { AskFor, CallPrepView, EvidenceView, FitLine, QueueItem, RouteView } from "../api-types";
import type { FacilityType, MatchKind } from "../types";
import {
  bestRoutes,
  canonicalOf,
  contactDisplayName,
  effectiveResultStatus,
  evidenceByIds,
  evidenceForSubjects,
  facilityCard,
  getFacilityRow,
  routeViews,
  siteGroupIds,
  siteGroupsOf,
  type FacilityRow,
} from "../read";
import { parseJson } from "../db";
import { telUri } from "../util/phone";
import { buildTalkTrack, identityQuestion } from "../talktrack";
import { chooseQuestion } from "../questions";
import { askForPhrase, fitLine, packingNote, receptionOpener, routingInstruction, verifyOpener, type FitEvidence } from "../callprep";
import {
  CAVEAT_COMPANY_LINE,
  CAVEAT_HELD_FOR_REVIEW,
  CAVEAT_IDENTITY_UNRESOLVED,
  CAVEAT_NO_STREET_ADDRESS,
  NEEDS_A_NUMBER,
  ROUTE_BASIS_LABEL,
  TYPE_UNCONFIRMED,
  fmtDateWithYear,
  historicalEvidenceLabel,
  routeAgeLabel,
} from "../client/vocabulary";
import { routeBasisOf } from "../client/format";
import { acceptedFacilityTags, facilityTypeConfirmation, sitePhraseFor } from "../review/content";
import { EvidenceJudge } from "../review/evidence";
import { routeDateWords, type TagRow } from "../research/brief";
import { routeClock } from "@/components/facility/facilityModel";
import { clean, latestBriefs, sdrCallbackNumber, sdrName, storedQuestions, type BriefRef, type ContactRow } from "./common";

/* ------------------------------------------------------------------ */
/* Route and role selection (moved from queue.ts)                       */
/* ------------------------------------------------------------------ */

type ContactStatus = "active" | "left_company" | "retired";

const ROLE_PRIORITY_PLANT = ["packaging", "plant_ops", "engineering", "warehouse", "fulfillment", "other", "executive", "receptionist"];
const ROLE_PRIORITY_FULFILL = ["fulfillment", "warehouse", "packaging", "plant_ops", "engineering", "other", "executive", "receptionist"];

/**
 * Who to ask for when the best route is not a person's own line: the brief's first target role (unless that role was
 * found not to be reachable on this number), else the site's best-ranked active contact (packaging / plant operations
 * first for plants, fulfillment first for fulfillment and distribution centers; never the front desk; a named
 * executive is never recommended).
 */
export function roleContact(type: FacilityType, contacts: ContactRow[], brief: BriefRef | null, excluded: Set<string>): QueueItem["contact"] {
  const excludedRoles = new Set(
    contacts.filter((c) => excluded.has(c.id)).map((c) => (c.full_name ?? c.target_role ?? c.title ?? "").toLowerCase()),
  );
  const candidateRole = clean(brief?.content?.whoKnowsTheWork?.targetRoles?.[0] ?? null);
  const briefRole = candidateRole && !excludedRoles.has(candidateRole.toLowerCase()) ? candidateRole : null;
  // A contact whose name the review held or rejected and that has no role either gives the rep nothing to ask for.
  const active = contacts.filter((c) => c.status === "active" && c.role_category !== "receptionist" && !excluded.has(c.id) && !!(c.full_name || c.title || c.target_role));
  if (briefRole) {
    const norm = briefRole.toLowerCase();
    const hit = active.find((c) => !c.full_name && (c.target_role ?? c.title ?? "").toLowerCase() === norm);
    if (hit) return { id: hit.id, name: null, title: hit.title, targetRole: hit.target_role ?? briefRole };
    return { id: null, name: null, title: null, targetRole: briefRole };
  }
  const prio = type === "fulfillment_center" || type === "distribution_center" ? ROLE_PRIORITY_FULFILL : ROLE_PRIORITY_PLANT;
  const ranked = [...active].sort(
    (a, b) =>
      prio.indexOf(a.role_category) - prio.indexOf(b.role_category) ||
      Number(!!a.full_name) - Number(!!b.full_name) ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id),
  );
  const c = ranked.find((x) => x.role_category !== "executive" || !x.full_name) ?? null;
  if (!c) return { id: null, name: null, title: null, targetRole: null };
  return { id: c.id, name: c.full_name, title: c.title, targetRole: c.target_role };
}

/** A number that reaches a front desk or a general line rather than one person (direct and mobile lines do not). */
export function isSwitchboardRoute(r: RouteView): boolean {
  if (r.routeType === "direct_line") return false;
  if (r.routeType === "facility_switchboard" || r.routeType === "corporate_office" || r.routeType === "referral") return true;
  return r.phone?.kind !== "direct" && r.phone?.kind !== "mobile";
}

/** The prospect route: the best callable route (verified before unverified; see read.routeScore). */
export function pickRoute(routes: RouteView[], statusOf: (contactId: string) => ContactStatus | null): RouteView | null {
  return bestRoutes(routes, statusOf).best;
}

/** Contacts of every record of the site, with the name review applied (a held or rejected name is never recommended). */
export function siteContacts(db: DB, facilityId: string): ContactRow[] {
  const group = siteGroupIds(db, facilityId);
  return (db.prepare(`SELECT * FROM contacts WHERE facility_id IN (${group.map(() => "?").join(",")})`).all(...group) as ContactRow[]).map((c) => ({
    ...c,
    full_name: contactDisplayName(c),
  }));
}

/**
 * siteContacts for many facilities (a revalidation pass reads hundreds of sites), two statements per 300 instead of two
 * per facility: the same site groups (siteGroupsOf) and rows, each group's contacts in the order siteContacts' own
 * query returns them (the contacts index on facility_id: by record id, then rowid). Every requested id gets an entry.
 */
export function siteContactsBySite(db: DB, facilityIds: string[]): Map<string, ContactRow[]> {
  const out = new Map<string, ContactRow[]>();
  const ids = [...new Set(facilityIds)];
  for (let i = 0; i < ids.length; i += 300) {
    const part = ids.slice(i, i + 300);
    const groups = siteGroupsOf(db, part);
    const members = [...new Set([...groups.values()].flat())];
    const rows = (
      db.prepare(`SELECT * FROM contacts WHERE facility_id IN (${members.map(() => "?").join(",")}) ORDER BY facility_id, rowid`).all(...members) as ContactRow[]
    ).map((c) => ({ ...c, full_name: contactDisplayName(c) }));
    const byFacility = new Map<string, ContactRow[]>();
    for (const c of rows) {
      const list = byFacility.get(c.facility_id ?? "");
      if (list) list.push(c);
      else byFacility.set(c.facility_id ?? "", [c]);
    }
    for (const id of part) {
      const group = groups.get(id) ?? [id];
      if (group.length === 1) out.set(id, byFacility.get(id) ?? []);
      else {
        // A site group keeps the query's order (record id, then rowid), as siteContacts' IN-list query returns it.
        const inGroup = new Set(group);
        out.set(id, rows.filter((c) => inGroup.has(c.facility_id ?? "")));
      }
    }
  }
  return out;
}

/** The role to ask for when nothing at the site names one (the same rule as the stored next action). */
export function defaultRoleFor(type: FacilityType): string {
  if (type === "co_packer") return "plant manager";
  if (type === "fulfillment_center" || type === "distribution_center") return "fulfillment operations lead";
  if (type === "production_plant") return "packaging manager";
  return "operations lead";
}

/** Ask-for words for the queue's contact (a named person, else the role, else the facility type's role). */
export function askForOf(contact: QueueItem["contact"] | null, type: FacilityType): AskFor {
  if (contact?.name) return askForPhrase({ contactName: contact.name, contactTitle: contact.title ?? contact.targetRole });
  const role = clean(contact?.targetRole ?? contact?.title ?? null);
  return askForPhrase({ role: role ?? defaultRoleFor(type) });
}

export interface CallRoute {
  /** Best callable route, null when the site has none. */
  route: RouteView | null;
  /** The person on that route, else the role to ask for (the queue's contact). */
  contact: QueueItem["contact"];
  askFor: AskFor;
  facilityType: FacilityType;
}

/**
 * The prospect's route and who to ask for, exactly as the queue picks them for a new call: the best callable route;
 * its contact when it is a person's route; else the role (roleContact), never someone already found not to be
 * reachable on this number. `ctx` passes inputs a caller already read for this facility (a pass over many sites loads
 * them at once): the facility row, its latest brief (null = none), the site's contacts and routes.
 */
export function callRouteFor(
  db: DB,
  facilityId: string,
  ctx: { facility?: Pick<FacilityRow, "id" | "facility_type">; brief?: BriefRef | null; contacts?: ContactRow[]; routes?: RouteView[] } = {},
): CallRoute | null {
  const f = ctx.facility?.id === facilityId ? ctx.facility : getFacilityRow(db, facilityId);
  if (!f) return null;
  const routes = ctx.routes ?? routeViews(db, facilityId);
  const contacts = ctx.contacts ?? siteContacts(db, facilityId);
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const statusOf = (cid: string): ContactStatus | null => byId.get(cid)?.status ?? null;
  const route = pickRoute(routes, statusOf);
  const own = route?.contactId ? (byId.get(route.contactId) ?? null) : null;
  let contact: QueueItem["contact"];
  if (own) {
    contact = { id: own.id, name: own.full_name, title: own.title, targetRole: own.target_role };
  } else {
    const brief = ctx.brief === undefined ? (latestBriefs(db, [facilityId]).get(facilityId) ?? null) : ctx.brief;
    // Never suggest asking for someone already found not to be reachable on this number.
    const wrongHere = new Set(
      routes
        .filter((r) => r.contactId && r.retiredReason === "wrong_person" && r.phone && route?.phone && r.phone.id === route.phone.id)
        .map((r) => r.contactId as string),
    );
    contact = roleContact(f.facility_type, contacts, brief, wrongHere);
  }
  return { route, contact, askFor: askForOf(contact, f.facility_type), facilityType: f.facility_type };
}

/* ------------------------------------------------------------------ */
/* Dates on a route                                                     */
/* ------------------------------------------------------------------ */

const DOCUMENTED = new Set(["live", "saved", "fixture"]);

function routeSourceDates(db: DB, routeId: string): { published: string | null; retrieved: string | null } | null {
  const row = db
    .prepare(
      `SELECT s.published_at, COALESCE(e.retrieved_at, s.retrieved_at) AS retrieved_at FROM contact_routes r
       JOIN evidence e ON e.id = r.evidence_id LEFT JOIN sources s ON s.id = e.source_id WHERE r.id = ?`,
    )
    .get(routeId) as { published_at: string | null; retrieved_at: string | null } | undefined;
  if (!row || (!row.published_at && !row.retrieved_at)) return null;
  return { published: row.published_at, retrieved: row.retrieved_at };
}

/**
 * CallPrepView.route.dates: where the number came from, then its dates, in the Calls dial block's words
 * (components/calls/queue.routeDatesLine): "Published · Page date unknown · Retrieved Nov 18, 2026",
 * "Rep-confirmed · Confirmed by rep Nov 20, 2026", "From CRM import · Source date Nov 11, 2026", "Apollo (unverified) ·
 * date unknown". The basis is the route's own (RouteView.basis, which counts a rep-confirmed source), as the brief shows it.
 */
export function routeDatesWithBasis(db: DB, r: Pick<RouteView, "id" | "provenance" | "sourceDate" | "basis">): string {
  const basis = r.basis ?? routeBasisOf(r.provenance);
  const words = routeDateWords(db, r);
  const source = !words && r.sourceDate ? fmtDateWithYear(r.sourceDate) : null;
  return `${ROUTE_BASIS_LABEL[basis]} · ${words ?? (source ? `Source date ${source}` : "date unknown")}`;
}

/** The route's document (page) date, ISO; null when unknown. Never a retrieval date (drives routeAgeLabel). */
export function routeDocumentDate(db: DB, r: Pick<RouteView, "id" | "provenance">): string | null {
  if (!DOCUMENTED.has(r.provenance)) return null;
  return routeSourceDates(db, r.id)?.published ?? null;
}

/* ------------------------------------------------------------------ */
/* Question inputs (B4: derived the same way for every caller)          */
/* ------------------------------------------------------------------ */

export interface QuestionInputs {
  /** Stored facility "question" evidence, newest first. */
  stored: string[];
  /** Canonical values of acceptedFacilityTags (verified + accepted). */
  confirmed: string[];
  /** The accepted tags themselves, in acceptedFacilityTags order. */
  tags: TagRow[];
  /** First accepted product tag, else null. */
  product: string | null;
  /** Quotes of the facility's accepted evidence (research notes excluded). */
  channelTexts: string[];
}

export function questionInputs(db: DB, facilityId: string, judge: EvidenceJudge): QuestionInputs {
  const tags = acceptedFacilityTags(db, facilityId, judge);
  const evs = evidenceForSubjects(db, "facility", [facilityId]);
  return {
    stored: storedQuestions(db, [facilityId]).get(facilityId) ?? [],
    confirmed: [...new Set(tags.map((t) => t.value.toLowerCase().trim()))],
    tags,
    product: tags.find((t) => t.kind === "product")?.value ?? null,
    channelTexts: evs.filter((e) => e.field !== "question" && !!e.quote && judge.acceptanceOf(e.id) === "accepted").map((e) => e.quote as string),
  };
}

interface DiscoveryRunInputLike {
  /** A discovery run may carry the rep's question for the search; none of the stored definitions sets one today. */
  operatingQuestion?: unknown;
}

/** The operatingQuestion of a saved search's run input (B4 "hint"), else null. */
export function searchOperatingQuestion(db: DB, searchId: string | null | undefined): string | null {
  if (!searchId) return null;
  const r = db.prepare(`SELECT r.input_json FROM saved_searches s JOIN runs r ON r.id = s.run_id WHERE s.id = ?`).get(searchId) as { input_json: string } | undefined;
  const input = r ? parseJson<DiscoveryRunInputLike | null>(r.input_json, null) : null;
  return typeof input?.operatingQuestion === "string" ? clean(input.operatingQuestion) : null;
}

/** THE question for a verified site (chooseQuestion with the B4 inputs and the given search's hint). */
export function siteQuestion(db: DB, facilityId: string, hintSearchId: string | null, judge: EvidenceJudge, inputs?: QuestionInputs): string {
  const q = inputs ?? questionInputs(db, facilityId, judge);
  return chooseQuestion({
    stored: q.stored,
    hint: searchOperatingQuestion(db, hintSearchId),
    confirmed: q.confirmed,
    product: q.product,
    channelTexts: q.channelTexts,
  });
}

/* ------------------------------------------------------------------ */
/* Fit                                                                  */
/* ------------------------------------------------------------------ */

function toFitEvidence(e: EvidenceView, judge: EvidenceJudge): FitEvidence {
  return {
    id: e.id,
    field: e.field,
    value: e.value,
    acceptance: judge.acceptanceOf(e.id),
    status: e.status,
    scope: e.scope ?? null,
    publishedAt: e.source?.publishedAt ?? null,
  };
}

/** The fit sentence of one stored search result (its match kind, its evidence, its unconfirmed steps). */
export function fitForResult(
  db: DB,
  r: { match_kind: MatchKind; evidence_ids_json: string | null; unconfirmed_json: string | null },
  judge: EvidenceJudge,
): FitLine | null {
  const evs = evidenceByIds(db, parseJson<string[]>(r.evidence_ids_json ?? "[]", []));
  return fitLine({ matchKind: r.match_kind, evidence: evs.map((e) => toFitEvidence(e, judge)), unconfirmed: parseJson<string[]>(r.unconfirmed_json ?? "[]", []) });
}

const FIT_FIELDS = new Set(["process", "work_step", "pack_format", "product"]);

/** The site's own what-happens evidence through fitLine (no search supplies the fit). */
function siteFit(db: DB, facilityId: string, judge: EvidenceJudge): FitLine | null {
  const evs = evidenceForSubjects(db, "facility", [facilityId]).filter((e) => FIT_FIELDS.has(e.field));
  const unconfirmed = (db.prepare(`SELECT value FROM facility_tags WHERE facility_id = ? AND status = 'hypothesis' ORDER BY rowid`).all(facilityId) as { value: string }[]).map(
    (t) => t.value,
  );
  return fitLine({ matchKind: "workflow_comparison", evidence: evs.map((e) => toFitEvidence(e, judge)), unconfirmed });
}

interface MatchRowLite {
  saved_search_id: string;
  facility_id: string;
  match_kind: MatchKind;
  evidence_ids_json: string | null;
  unconfirmed_json: string | null;
  review_status: string | null;
  f_review_status: string | null;
  f_review_reasons_json: string | null;
}

/** The facility's (and its same-site records') results, oldest search first; the facility's own row first per search. */
function matchRows(db: DB, facilityId: string, searchId?: string | null): MatchRowLite[] {
  const ids = siteGroupIds(db, facilityId);
  const canon = canonicalOf(db, [facilityId]).get(facilityId);
  if (canon) ids.push(canon);
  const ph = ids.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT r.saved_search_id, r.facility_id, r.match_kind, r.evidence_ids_json, r.unconfirmed_json, r.review_status,
              f.review_status AS f_review_status, f.review_reasons_json AS f_review_reasons_json
       FROM search_results r JOIN saved_searches s ON s.id = r.saved_search_id LEFT JOIN facilities f ON f.id = r.facility_id
       WHERE r.facility_id IN (${ph}) ${searchId ? "AND r.saved_search_id = ?" : ""}
       ORDER BY s.created_at, s.id, CASE WHEN r.facility_id = ? THEN 0 ELSE 1 END, r.rank, r.id`,
    )
    .all(...ids, ...(searchId ? [searchId] : []), facilityId) as MatchRowLite[];
}

/**
 * Why this site (decision 6): the fit of the `searchId` result; else the first eligible match that has a fit; else the
 * site's own what-happens evidence. Returns the search that supplied the fit (its operatingQuestion is the hint).
 */
export function whyThisSite(
  db: DB,
  facilityId: string,
  searchId: string | null,
  judge: EvidenceJudge,
): { fit: FitLine | null; searchId: string | null; unconfirmed: string[] } {
  const unconfirmedOf = (r: MatchRowLite) => parseJson<string[]>(r.unconfirmed_json ?? "[]", []);
  if (searchId) {
    const r = matchRows(db, facilityId, searchId)[0];
    if (r) {
      const fit = fitForResult(db, r, judge);
      if (fit) return { fit, searchId, unconfirmed: unconfirmedOf(r) };
    }
  }
  for (const r of matchRows(db, facilityId)) {
    if (effectiveResultStatus(r.review_status, r.f_review_status, r.f_review_reasons_json) !== "eligible") continue;
    const fit = fitForResult(db, r, judge);
    if (fit) return { fit, searchId: r.saved_search_id, unconfirmed: unconfirmedOf(r) };
  }
  return { fit: siteFit(db, facilityId, judge), searchId: searchId ?? null, unconfirmed: [] };
}

/** The site's unconfirmed step values: hypothesis work-step / pack-format / process tags. */
function unconfirmedSteps(db: DB, facilityId: string): string[] {
  return (
    db
      .prepare(`SELECT value FROM facility_tags WHERE facility_id = ? AND status = 'hypothesis' AND kind IN ('work_step', 'pack_format', 'process') ORDER BY rowid`)
      .all(facilityId) as { value: string }[]
  ).map((t) => t.value);
}

/* ------------------------------------------------------------------ */
/* buildCallPrep (B7)                                                   */
/* ------------------------------------------------------------------ */

export interface CallPrepOptions {
  now: Date;
  /** Defaults to sdrName(). */
  sdr?: string;
  /** The search the rep came from (?from=search:<id>): its result supplies the fit; else the first eligible match. */
  searchId?: string | null;
  judge?: EvidenceJudge;
}

/** Prepared once per call by the queue so it can reuse the loaded brief, contacts and routes. */
export interface CallPrepContext {
  brief?: BriefRef | null;
  contacts?: ContactRow[];
  routes?: RouteView[];
}

const PACKING_QUESTION = /\b(pack|packs|packed|packing|packag|bag|bags|bagged|bagging|case|cases|carton|wrap|seal|kit|kitting|pallet|fill|bottl|label)/i;

function phoneText(r: RouteView): string | null {
  return r.phone ? `${r.phone.display}${r.phone.extension ? ` ext. ${r.phone.extension}` : ""}` : null;
}

function isIdentityHold(typeBasis: string | null): boolean {
  return typeBasis === "identity_unresolved";
}

/**
 * One call prep for a facility (decision 6). Built live every time: never copies a stored brief opener or question.
 * Returns null only when the facility does not exist.
 *   - do not contact → opener null, question null, restriction "dnc";
 *   - Formic customer → restriction "customer" (route through the account owner);
 *   - a record linked to another as the same site → restriction "needs_review" (call it from that record);
 *   - unresolved site (no street address, unverified type, held for review) → siteVerified false, verify question and
 *     verify opener, question null;
 *   - no callable route → restriction "needs_number";
 *   - a route whose document date is over a year old → caveat routeAgeLabel(…).
 */
export function buildCallPrep(db: DB, facilityId: string, opts: CallPrepOptions, ctx: CallPrepContext = {}): CallPrepView | null {
  return buildCallPrepWithInputs(db, facilityId, opts, ctx)?.view ?? null;
}

/** buildCallPrep plus the question inputs it used (the queue words a personal opener's area from the confirmed tags). */
export function buildCallPrepWithInputs(db: DB, facilityId: string, opts: CallPrepOptions, ctx: CallPrepContext = {}): { view: CallPrepView; inputs: QuestionInputs } | null {
  const f = getFacilityRow(db, facilityId);
  if (!f) return null;
  const card = facilityCard(db, facilityId);
  if (!card) return null;
  const judge = opts.judge ?? new EvidenceJudge(db);
  const sdr = opts.sdr ?? sdrName();

  const routes = ctx.routes ?? routeViews(db, facilityId);
  const brief = ctx.brief === undefined ? (latestBriefs(db, [facilityId]).get(facilityId) ?? null) : ctx.brief;
  const cr = callRouteFor(db, facilityId, { brief, contacts: ctx.contacts, routes })!;
  const route = cr.route;

  /* ---------- site verification ---------- */
  const type = facilityTypeConfirmation(db, facilityId, judge);
  const reviewStatus = f.review_status ?? "eligible";
  const siteVerified = !!f.address_line && type.typeVerified && reviewStatus !== "needs_review";
  const verifyQuestion = siteVerified ? null : identityQuestion({ suggestedName: f.suggested_name ?? null, street: f.address_line, city: f.city });

  /* ---------- fit, question, opener ---------- */
  const inputs = questionInputs(db, facilityId, judge);
  const why = whyThisSite(db, facilityId, opts.searchId ?? null, judge);
  const dnc = card.dnc;
  const question = siteVerified && !dnc ? siteQuestion(db, facilityId, why.searchId, judge, inputs) : null;
  // The same caveat source as the fit line and the brief (callprep.packingNote): a packing step on record that no
  // source confirms at the site, or no confirmed packing step at all.
  const questionCaveat =
    question && PACKING_QUESTION.test(question) ? packingNote({ confirmed: inputs.confirmed, unconfirmed: [...unconfirmedSteps(db, facilityId), ...why.unconfirmed] }) : null;
  const site = sitePhraseFor(db, f, judge);
  const opener = dnc ? null : siteVerified ? receptionOpener(sdr, site) : verifyOpener(sdr, verifyQuestion!);

  const products = inputs.tags.filter((t) => t.kind === "product").map((t) => t.value);
  const tt = buildTalkTrack({
    sdrName: sdr,
    callbackNumber: sdrCallbackNumber(),
    city: f.city,
    facilityType: f.facility_type,
    products,
    packFormats: inputs.tags.filter((t) => t.kind === "pack_format").map((t) => t.value),
    workSteps: inputs.tags.filter((t) => t.kind === "work_step").map((t) => t.value),
    targetRole: cr.contact.targetRole,
    operatingQuestion: question,
    site: siteVerified ? undefined : { verified: false, observation: "", questionThere: "", question: verifyQuestion!, place: f.city },
  });
  const followUps = dnc ? [] : tt.followUps.filter((q) => q && q !== question && q !== verifyQuestion).slice(0, 2);

  /* ---------- route ---------- */
  const datedAt = route ? routeDocumentDate(db, route) : null;
  const clock = route ? routeClock(route, f.timezone) : null;
  const routeOut: CallPrepView["route"] = route
    ? {
        routeId: route.id,
        routeType: route.routeType,
        phoneDisplay: phoneText(route),
        telUri: route.phone && route.phone.status === "active" ? telUri(route.phone.e164, route.phone.extension) : null,
        dates: routeDatesWithBasis(db, route),
        datedAt,
        timeZone: clock?.timeZone ?? null,
        timeScope: clock?.scope ?? null,
      }
    : null;
  const routeLine = route ? routingInstruction({ routeType: route.routeType, askFor: cr.askFor, site }, "row") : null;
  const instruction = route ? routingInstruction({ routeType: route.routeType, askFor: cr.askFor, site }, "call") : null;

  /* ---------- caveats and restrictions ---------- */
  const caveats: string[] = [];
  if (route?.routeType === "company_line") caveats.push(CAVEAT_COMPANY_LINE);
  if (!siteVerified) {
    if (isIdentityHold(type.typeBasis)) caveats.push(CAVEAT_IDENTITY_UNRESOLVED);
    else if (reviewStatus === "needs_review") caveats.push(CAVEAT_HELD_FOR_REVIEW);
    else if (!f.address_line) caveats.push(CAVEAT_NO_STREET_ADDRESS);
    else caveats.push(TYPE_UNCONFIRMED);
  }
  if (why.fit?.scope === "historical") caveats.push(historicalEvidenceLabel(why.fit.year));
  const age = routeAgeLabel(datedAt, opts.now);
  if (age) caveats.push(age);

  let restriction: CallPrepView["restriction"] = null;
  if (dnc) restriction = { kind: "dnc", text: "Do not contact — this account asked not to be called." };
  else if (card.crmStatus === "customer") restriction = { kind: "customer", text: `Formic customer — route through ${card.accountOwner ?? "the account owner"}, not a cold call.` };
  else if (reviewStatus === "linked" && card.linkedTo) restriction = { kind: "needs_review", text: `Same site as ${card.linkedTo.name}; call it from that record.` };
  else if (!route) restriction = { kind: "needs_number", text: `${NEEDS_A_NUMBER} — find a phone route before calling.` };

  const view: CallPrepView = {
    siteVerified,
    whyThisSite: why.fit,
    route: routeOut,
    askFor: cr.askFor,
    routeLine,
    routingInstruction: instruction,
    opener,
    question,
    questionCaveat,
    verifyQuestion,
    followUps,
    voicemail: dnc ? null : tt.voicemail || null,
    caveats,
    restriction,
  };
  return { view, inputs };
}
