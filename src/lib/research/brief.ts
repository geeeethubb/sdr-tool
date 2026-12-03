/**
 * Brief content (R2b): everything the rep needs before dialing, built ONLY from stored records — facility, tags,
 * claim-level evidence, contacts, routes, relationships and Formic references. Nothing here invents a name,
 * number, email or relationship: unknowns stay questions with a "?" and a hypothesis status.
 *
 * Credibility review (docs/audit/analysis/U1-credibility.md §2.3, §2.5, §2.8): only ACCEPTED evidence states a fact.
 * Weak evidence (a menu link, a word only in a business name) is shown as needs-review, never as a fact; rejected
 * evidence (an allergen list, a job perk, a client example) never appears as support. Malformed contact names are
 * held for review, and an unresolved site gets a site-verification opener instead of a packaging question.
 */
import type { DB } from "../db";
import type { EvidenceView, RouteView } from "../api-types";
import type {
  BriefContent,
  CitedText,
  CompanyResearchInput,
  ContactNameStatus,
  EvidenceAcceptance,
  EvidenceStatus,
  FacilityType,
  MatchKind,
  Provenance,
  TagKind,
  TerritoryConfig,
} from "../types";
import { FACILITY_TYPE_LABEL, ROUTE_TYPE_LABEL } from "../types";
import { bestRoutes, contactStatus, evidenceBySubject, evidenceForSubjects, getFacilityRow, routeViews, type FacilityRow } from "../read";
import { buildTalkTrack, isPluralNoun } from "../talktrack";
import { chooseQuestion, firstUsableQuestion, packingChannel, STEP_EQUIV } from "../questions";
import { facilityTypeConfirmation } from "../review/content";
import { normalizeOrgName, truncate } from "../util/text";
import { parseJson } from "../db";
import { getProviderStatus } from "./providers";
import { familiesOf, kindsOf } from "./taxonomy";
import { formicReferencesFor, type BriefReferenceLink } from "./references";
import { factOrgIds, resolveOrgSet, type OrgSet } from "./orgset";
import {
  FACILITY_NOUN,
  PROVENANCE_WORD,
  STATUS_LABEL,
  STATUS_RANK,
  cap,
  fmtDay,
  fullAddress,
  isVerified,
  listText,
  lowerFirst,
  mentionsNormalized,
  normForMatch,
  placeLabel,
  singularPhrase,
  sourceShortName,
  uniqCI,
  urlDomain,
} from "./researchUtil";
import { EvidenceJudge, strengthOf } from "../review/evidence";
import { checkContactName, contactDisplayLabel, type ContactNameCheck } from "../review/contacts";
import { claimDates, confirmedDate, pageOrRetrievedDate, reasonDate } from "../review/dates";
import { quoteHasStreet } from "../review/routes";

/* ------------------------------------------------------------------ */
/* Stored operating facts                                              */
/* ------------------------------------------------------------------ */

export type OperatingKind = "product" | "work_step" | "pack_format" | "process" | "facility_type";
const OPERATING_FIELDS: OperatingKind[] = ["product", "work_step", "pack_format", "process", "facility_type"];

/** Pack formats too generic to define a comparison on their own (nearly every plant ships cases). */
export const GENERIC_STEP_VALUES = new Set(["shipping cases", "shipping case", "cases", "case", "boxes", "pallets", "pallet"]);

export interface TagRow {
  facility_id: string;
  kind: TagKind;
  value: string;
  status: EvidenceStatus;
  evidence_id: string | null;
}

export function facilityTagRows(db: DB, facilityIds: string[]): TagRow[] {
  const ids = [...new Set(facilityIds.filter(Boolean))];
  if (!ids.length) return [];
  return db
    .prepare(
      `SELECT facility_id, kind, value, status, evidence_id FROM facility_tags
       WHERE facility_id IN (${ids.map(() => "?").join(",")}) ORDER BY rowid`,
    )
    .all(...ids) as TagRow[];
}

export interface OperatingFact {
  kind: OperatingKind;
  value: string;
  status: EvidenceStatus;
  /** site: stated for the facility (tag or facility evidence); company: stated for the organization / network-wide. */
  scope: "site" | "company";
  evidenceIds: string[];
  sourceLabel: string | null;
  sourceDate: string | null;
}

function evMatchesValue(e: EvidenceView, kind: string, value: string): boolean {
  if (e.field !== kind && !(kind === "pack_format" && e.field === "work_step") && !(kind === "work_step" && e.field === "pack_format")) return false;
  return (e.value ?? "").toLowerCase().trim() === value;
}

function srcOf(evs: EvidenceView[]): { label: string | null; date: string | null } {
  const e = evs.find((x) => x.source) ?? evs[0];
  if (!e) return { label: null, date: null };
  return {
    label: e.source ? sourceShortName(e.source.title, e.source.domain, e.source.url) : null,
    date: e.source?.publishedAt ?? e.observedAt ?? null,
  };
}

/** Strength of a facility tag: its own evidence row plus the facility's evidence for the same value. */
export function tagStrength(judge: EvidenceJudge, t: Pick<TagRow, "kind" | "value" | "evidence_id">, facEv: EvidenceView[]): EvidenceAcceptance {
  const ids = [t.evidence_id, ...facEv.filter((e) => evMatchesValue(e, t.kind, t.value)).map((e) => e.id)].filter((x): x is string => !!x);
  return strengthOf(judge, ids);
}

/**
 * Verified operating facts (product / work step / pack format / process / facility type) for facilities and
 * organizations. A tag kept as hypothesis at the site while a source states it company-wide is reported with
 * scope "company" (e.g. a fulfillment company's network-wide kitting is not "confirmed at" one of its sites). Only ACCEPTED evidence
 * states a fact: weak or rejected evidence (menu links, allergen lists, client examples) is left out unless
 * `includeUnaccepted` is set.
 */
export function collectOperatingFacts(
  db: DB,
  args: { facilityIds: string[]; orgIds: string[] },
  opts: { judge?: EvidenceJudge; includeUnaccepted?: boolean } = {},
): OperatingFact[] {
  const judge = opts.judge ?? new EvidenceJudge(db);
  const okEv = (e: EvidenceView) => opts.includeUnaccepted || judge.acceptanceOf(e.id) === "accepted";
  const tags = facilityTagRows(db, args.facilityIds);
  const facEv = evidenceForSubjects(db, "facility", args.facilityIds);
  const orgEv = evidenceForSubjects(db, "organization", args.orgIds);
  const facs = args.facilityIds.map((id) => getFacilityRow(db, id)).filter((f): f is FacilityRow => !!f);
  const companyScoped = scopeOverrides(db, facEv.map((e) => e.id));
  const out = new Map<string, OperatingFact>();
  const put = (f: OperatingFact) => {
    const key = `${f.kind}|${f.value}`;
    const cur = out.get(key);
    if (!cur) {
      out.set(key, f);
      return;
    }
    const better =
      (cur.scope === "company" && f.scope === "site") ||
      (cur.scope === f.scope && STATUS_RANK[f.status] > STATUS_RANK[cur.status]);
    const merged = [...new Set([...cur.evidenceIds, ...f.evidenceIds])];
    out.set(key, better ? { ...f, evidenceIds: merged } : { ...cur, evidenceIds: merged });
  };

  for (const t of tags) {
    if (!isVerified(t.status)) continue;
    const evs = facEv.filter((e) => (e.id === t.evidence_id || evMatchesValue(e, t.kind, t.value)) && e.field !== "address");
    if (!opts.includeUnaccepted && tagStrength(judge, t, facEv) !== "accepted") continue;
    const good = evs.filter(okEv);
    const s = srcOf(good.length ? good : evs);
    const site = !(good.length && good.every((e) => companyScoped.has(e.id)));
    put({
      kind: t.kind,
      value: t.value,
      status: t.status,
      scope: site ? "site" : "company",
      evidenceIds: [...new Set([t.evidence_id, ...evs.map((e) => e.id)].filter((x): x is string => !!x))].filter((id) => opts.includeUnaccepted || judge.acceptanceOf(id) === "accepted"),
      sourceLabel: s.label,
      sourceDate: s.date,
    });
  }
  const tagKey = new Map(tags.map((t) => [`${t.kind}|${t.value}`, t]));
  for (const e of facEv) {
    if (!isVerified(e.status) || !OPERATING_FIELDS.includes(e.field as OperatingKind) || !e.value) continue;
    if (!okEv(e)) continue;
    const kind = e.field as OperatingKind;
    const value = e.value.toLowerCase().trim();
    if (kind === "facility_type" && !(value in FACILITY_TYPE_LABEL)) continue;
    const tag = tagKey.get(`${kind}|${value}`);
    const scope: OperatingFact["scope"] = (tag && !isVerified(tag.status)) || companyScoped.has(e.id) ? "company" : "site";
    const s = srcOf([e]);
    put({ kind, value, status: e.status, scope, evidenceIds: [e.id], sourceLabel: s.label, sourceDate: s.date });
  }
  for (const f of facs) {
    if (f.facility_type !== "unconfirmed" && isVerified(f.facility_type_status)) {
      const evs = facEv.filter((e) => e.field === "facility_type" && (e.value ?? "") === f.facility_type);
      const good = evs.filter(okEv);
      if (evs.length && !good.length) continue; // the type rests only on weak / rejected evidence
      const s = srcOf(good);
      put({
        kind: "facility_type",
        value: f.facility_type,
        status: f.facility_type_status,
        scope: "site",
        evidenceIds: good.map((e) => e.id),
        sourceLabel: s.label,
        sourceDate: s.date,
      });
    }
  }
  for (const e of orgEv) {
    if (!isVerified(e.status) || !OPERATING_FIELDS.includes(e.field as OperatingKind) || !e.value) continue;
    if (!okEv(e)) continue;
    const kind = e.field as OperatingKind;
    const value = e.value.toLowerCase().trim();
    if (kind === "facility_type" && !(value in FACILITY_TYPE_LABEL)) continue;
    const s = srcOf([e]);
    put({ kind, value, status: e.status, scope: "company", evidenceIds: [e.id], sourceLabel: s.label, sourceDate: s.date });
  }
  return [...out.values()];
}

/** Evidence rows the review stored at company scope (a company description quoted on a site page). */
function scopeOverrides(db: DB, ids: string[]): Set<string> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return new Set();
  const rows = db
    .prepare(`SELECT id FROM evidence WHERE scope_override = 'company' AND id IN (${uniq.map(() => "?").join(",")})`)
    .all(...uniq) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/** A product word that only describes customers ("consumer packaged goods", "gift sets"), not what is made. */
function isCustomerTerm(value: string): boolean {
  const fams = familiesOf([value]);
  return fams.length > 0 && fams.every((x) => x === "cpg_fulfillment");
}

/** Human-readable operating fact: "Produces crackers (published, Example State board packet)". */
export function describeFact(f: OperatingFact): string {
  const customerTerm = f.kind === "product" && isCustomerTerm(f.value);
  const what =
    f.kind === "product"
      ? customerTerm
        ? `Handles ${f.value}`
        : `Produces ${f.value}`
      : f.kind === "facility_type"
        ? FACILITY_TYPE_LABEL[f.value as FacilityType] ?? cap(f.value)
        : f.kind === "process"
          ? `Process: ${f.value}`
          : f.kind === "pack_format"
            ? `Pack format: ${f.value}`
            : `Work step: ${f.value}`;
  const meta = [STATUS_LABEL[f.status], f.scope === "company" ? "company-wide" : null, f.sourceLabel].filter(Boolean).join(", ");
  return `${what} (${meta})`;
}

/** Enough verified operating evidence to seed a discovery search? */
export function hasOperatingEvidence(facts: OperatingFact[]): boolean {
  return facts.some((f) => !(f.kind === "pack_format" && GENERIC_STEP_VALUES.has(f.value)));
}

/* ------------------------------------------------------------------ */
/* Brief content                                                       */
/* ------------------------------------------------------------------ */

export interface BuildBriefArgs {
  orgId: string;
  facilityId: string | null;
  input: CompanyResearchInput;
  provenance: Provenance;
  orgSet?: OrgSet;
  /** Site candidates (several matching sites, the rep picks one). */
  candidateIds?: string[];
  /** Shared evidence judge (the review pass passes its own so verdicts agree). */
  judge?: EvidenceJudge;
}

export interface BuiltBrief {
  content: BriefContent;
  strongestEvidenceId: string | null;
  keyUnknown: string;
  links: BriefReferenceLink[];
}

const REL_TEXT: Record<string, string> = {
  brand_of: "is a brand of",
  operated_by: "is operated by",
  subsidiary_of: "is a subsidiary of",
  parent_of: "is the parent of",
  manufactured_by: "is manufactured by",
  fulfilled_by: "is fulfilled by",
  acquired_by: "was acquired by",
  sells_through: "sells through",
  related: "is related to",
};

const ROLES_BY_TYPE: Record<FacilityType, string[]> = {
  production_plant: ["Packaging manager", "Plant manager", "Operations/engineering lead"],
  co_packer: ["Plant manager", "Packaging lead"],
  fulfillment_center: ["Fulfillment/warehouse operations lead", "Kitting supervisor"],
  distribution_center: ["Fulfillment/warehouse operations lead", "Kitting supervisor"],
  brand_office: ["Operations/supply chain lead (ask where production happens)"],
  unconfirmed: ["Operations lead"],
};

/** Facility types that sell a service rather than make their own product (same set as the discovery matcher). */
const SERVICE_FACILITY_TYPES = new Set<FacilityType>(["fulfillment_center", "co_packer", "distribution_center"]);

const STRONGEST_FIELD_PREF = ["address", "facility_type", "product", "work_step", "pack_format", "process", "operator", "capability", "location"];

interface OrgRow {
  id: string;
  name: string;
  domain: string | null;
  website: string | null;
  org_kind: string;
}

function orgRow(db: DB, id: string | null | undefined): OrgRow | null {
  if (!id) return null;
  return (db.prepare(`SELECT id, name, domain, website, org_kind FROM organizations WHERE id = ?`).get(id) as OrgRow | undefined) ?? null;
}

/** Parent named by a stored relationship (X subsidiary_of / brand_of P, or P parent_of X) when the site has none. */
function sourcedParent(db: DB, orgIds: (string | null | undefined)[]): OrgRow | null {
  for (const id of orgIds) {
    if (!id) continue;
    const r = db
      .prepare(
        `SELECT CASE WHEN from_org_id = ? THEN to_org_id ELSE from_org_id END AS pid FROM org_relationships
         WHERE status != 'hypothesis' AND ((from_org_id = ? AND relation IN ('subsidiary_of', 'brand_of')) OR (to_org_id = ? AND relation = 'parent_of'))
         ORDER BY created_at LIMIT 1`,
      )
      .get(id, id, id) as { pid: string } | undefined;
    if (r?.pid && r.pid !== id) return orgRow(db, r.pid);
  }
  return null;
}

function territoryName(db: DB, territoryId: string | null): { name: string; cfg: TerritoryConfig | null } {
  const row = territoryId
    ? (db.prepare(`SELECT config_json FROM territories WHERE id = ?`).get(territoryId) as { config_json: string } | undefined)
    : (db.prepare(`SELECT config_json FROM territories ORDER BY is_default DESC, updated_at DESC LIMIT 1`).get() as
        | { config_json: string }
        | undefined);
  const cfg = row ? parseJson<TerritoryConfig | null>(row.config_json, null) : null;
  return { name: cfg?.name ?? "the territory", cfg };
}

/** "Inside {territory} · {zone}" / "Outside {territory} (Reno, NV) — named lookup" / "Territory unverified" (territory name from data; "the territory" when unknown). */
export function territoryLabelFor(db: DB, f: FacilityRow | null): string {
  if (!f) return "Territory unverified";
  const t = territoryName(db, f.territory_id);
  if (f.territory_status === "inside") {
    const zone = f.territory_zone ? (t.cfg?.zones.find((z) => z.id === f.territory_zone)?.name ?? f.territory_zone) : null;
    return `Inside ${t.name}${zone ? ` · ${zone}` : ""}`;
  }
  const place = placeLabel(f.city, f.state);
  if (f.territory_status === "outside") return `Outside ${t.name}${place ? ` (${place})` : ""} — named lookup`;
  return `Territory unverified${place ? ` (${place})` : ""}`;
}

interface ContactRowFull {
  id: string;
  full_name: string | null;
  title: string | null;
  target_role: string | null;
  role_category: string;
  provenance: Provenance;
  email: string | null;
  status: string;
  ev_status: EvidenceStatus | null;
  ev_quote: string | null;
  name_status: ContactNameStatus | null;
  suggested_name: string | null;
  name_review_reason: string | null;
  f_city: string | null;
}

function contactRows(db: DB, facilityId: string | null, orgIds: string[]): ContactRowFull[] {
  const params: unknown[] = [];
  const where: string[] = [];
  if (facilityId) {
    where.push(`c.facility_id = ?`);
    params.push(facilityId);
  }
  if (orgIds.length) {
    where.push(`(c.facility_id IS NULL AND c.org_id IN (${orgIds.map(() => "?").join(",")}))`);
    params.push(...orgIds);
  }
  if (!where.length) return [];
  return db
    .prepare(
      `SELECT c.id, c.full_name, c.title, c.target_role, c.role_category, c.provenance, c.email, c.status, c.name_status, c.suggested_name,
              c.name_review_reason, e.status AS ev_status, e.quote AS ev_quote, f.city AS f_city
       FROM contacts c LEFT JOIN evidence e ON e.id = c.evidence_id LEFT JOIN facilities f ON f.id = c.facility_id
       WHERE c.status = 'active' AND (${where.join(" OR ")})
       ORDER BY c.created_at, c.id`,
    )
    .all(...params) as ContactRowFull[];
}

/** The stored name review, else the rules' verdict (so a brief built before the review pass already holds bad names). */
export function contactNameCheckOf(c: Pick<ContactRowFull, "full_name" | "title" | "target_role" | "provenance" | "ev_status" | "ev_quote" | "name_status" | "suggested_name" | "name_review_reason" | "f_city">): ContactNameCheck {
  if (c.name_status) return { status: c.name_status, suggestedName: c.suggested_name, reason: c.name_review_reason };
  return checkContactName({
    fullName: c.full_name,
    title: c.title,
    targetRole: c.target_role,
    provenance: c.provenance,
    evidenceStatus: c.ev_status,
    quote: c.ev_quote,
    facilityCity: c.f_city,
  });
}

export function contactLabel(c: { full_name: string | null; title: string | null; target_role: string | null }): string {
  if (c.full_name) return c.title ? `${c.full_name} — ${c.title}` : c.full_name;
  return c.target_role ?? c.title ?? "Unknown role";
}

function contactEvidenceStatus(c: { full_name: string | null; provenance: Provenance; ev_status: EvidenceStatus | null }): EvidenceStatus {
  if (c.ev_status) return c.ev_status;
  if (c.provenance === "call") return "call_confirmed";
  return c.full_name ? "published" : "hypothesis";
}

/** The dates of a route's supporting source (routeSourceDates). */
export interface RouteSourceDates {
  published: string | null;
  retrieved: string | null;
}

function toRouteSourceDates(row: { published_at: string | null; retrieved_at: string | null } | undefined): RouteSourceDates | null {
  if (!row || (!row.published_at && !row.retrieved_at)) return null;
  return { published: row.published_at, retrieved: row.retrieved_at };
}

const ROUTE_SOURCE_DATES_SQL = `SELECT r.id, s.published_at, COALESCE(e.retrieved_at, s.retrieved_at) AS retrieved_at FROM contact_routes r
       JOIN evidence e ON e.id = r.evidence_id LEFT JOIN sources s ON s.id = e.source_id`;

/** Dates of a route's supporting source: the page's own date, else "page date unknown" with the retrieval date. */
function routeSourceDates(db: DB, r: Pick<RouteView, "id">): RouteSourceDates | null {
  return toRouteSourceDates(db.prepare(`${ROUTE_SOURCE_DATES_SQL} WHERE r.id = ?`).get(r.id) as { published_at: string | null; retrieved_at: string | null } | undefined);
}

/**
 * routeSourceDates for many routes, one statement per 500 ids (a revalidation pass words hundreds of routes): route id →
 * the same value (null when it has none). Every requested id gets an entry.
 */
export function routeSourceDatesById(db: DB, routeIds: string[]): Map<string, RouteSourceDates | null> {
  const out = new Map<string, RouteSourceDates | null>();
  const ids = [...new Set(routeIds)];
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const rows = db.prepare(`${ROUTE_SOURCE_DATES_SQL} WHERE r.id IN (${part.map(() => "?").join(",")})`).all(...part) as {
      id: string;
      published_at: string | null;
      retrieved_at: string | null;
    }[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of part) out.set(id, toRouteSourceDates(byId.get(id)));
  }
  return out;
}

/**
 * A route's dates as the evidence chips word them (vocabulary.evidenceDates): "Dated Feb 27, 2024 · Retrieved Nov 18,
 * 2026", "Page date unknown · Retrieved Nov 18, 2026", "Confirmed by rep Nov 20, 2026", "Confirmed on a call …". Null
 * when nothing is known (an Apollo or import route without a source page).
 */
export function routeDateWords(db: DB, r: Pick<RouteView, "id" | "provenance" | "sourceDate">): string | null {
  if (r.provenance === "manual" || r.provenance === "call") return r.sourceDate ? cap(confirmedDate(r.provenance === "call" ? "call" : "rep", r.sourceDate)) : null;
  const documented = r.provenance === "live" || r.provenance === "saved" || r.provenance === "fixture";
  const dates = documented ? routeSourceDates(db, r) : null;
  if (!dates) return null;
  const parts = claimDates({ publishedAt: dates.published, retrievedAt: dates.retrieved, field: "phone" });
  return [parts.source, parts.checked].filter(Boolean).join(" · ");
}

/**
 * "Facility switchboard (510) 763-1763 · dated Feb 27, 2024" (with the contact's name when the route is theirs).
 * The date says its kind in the evidence-chip words (src/lib/review/dates.ts): the page's own date ("dated …"), or
 * "page date unknown, retrieved …" — a retrieval date is never shown as the page's date. Rep- and call-entered routes
 * read as a confirmation ("confirmed by rep …", "confirmed on a call …"); fixture routes say "fixture" first.
 */
export function routeSummary(db: DB, r: RouteView): string {
  const parts: string[] = [];
  const phone = r.phone ? `${r.phone.display}${r.phone.extension ? ` ext. ${r.phone.extension}` : ""}` : (r.email ?? r.webUrl ?? "");
  parts.push(`${ROUTE_TYPE_LABEL[r.routeType]} ${phone}`.trim());
  if (r.contactId) {
    const c = db.prepare(`SELECT full_name, title, target_role, name_status, suggested_name FROM contacts WHERE id = ?`).get(r.contactId) as
      | { full_name: string | null; title: string | null; target_role: string | null; name_status: string | null; suggested_name: string | null }
      | undefined;
    if (c) {
      // A name held for review (or rejected) is not presented as the person on the line; a rep-set name replaces it.
      const held = c.name_status === "needs_review" || c.name_status === "rejected";
      const name = held ? null : c.name_status === "ok" && c.suggested_name ? c.suggested_name : c.full_name;
      parts.push(name ?? c.target_role ?? c.title ?? (held ? "name needs review" : ""));
    }
  }
  parts.push(routeDateClause(db, r));
  return parts.filter(Boolean).join(" · ");
}

/**
 * The date words of a route, as routeSummary and the stored next action (callprep.nextActionLine) write them: the
 * page's own date ("dated Feb 27, 2024") or "page date unknown, retrieved …" for a documented route (a retrieval date is
 * never shown as the page's date; fixture routes say "fixture" first), the confirmation for rep- and call-entered
 * routes, the import or Apollo origin otherwise. `known` is the route's routeSourceDates when the caller already read
 * them (routeSourceDatesById); omitted, they are read here.
 */
export function routeDateClause(db: DB, r: Pick<RouteView, "id" | "provenance" | "sourceDate">, known?: RouteSourceDates | null): string {
  const documented = r.provenance === "live" || r.provenance === "saved" || r.provenance === "fixture";
  const dates = documented ? (known === undefined ? routeSourceDates(db, r) : known) : null;
  if (dates) {
    const when = pageOrRetrievedDate(dates.published, dates.retrieved);
    return r.provenance === "fixture" ? `fixture · ${when}` : when;
  }
  // Origin words say what kind of date it is: a rep or call confirmation, an import, or a documented route whose
  // page date is unknown.
  const date = fmtDay(r.sourceDate);
  const on = date ? ` ${date}` : "";
  if (r.provenance === "manual") return confirmedDate("rep", r.sourceDate);
  if (r.provenance === "call") return confirmedDate("call", r.sourceDate);
  if (r.provenance === "import") return `from CRM import${on}`;
  if (r.provenance === "apollo") return PROVENANCE_WORD.apollo;
  return r.provenance === "fixture" ? "fixture · page date unknown" : "page date unknown";
}

interface PeerTagRow {
  facility_id: string;
  kind: TagKind;
  value: string;
  evidence_id: string | null;
  name: string;
  display_name: string | null;
  city: string | null;
  provenance: Provenance;
  territory_status: string;
  operator_org_id: string | null;
  brand_org_id: string | null;
  parent_org_id: string | null;
}

/** Real product families (customer descriptors such as "consumer packaged goods" never make a family match). */
function realFamilies(values: string[]): string[] {
  return (values.length ? familiesOf(values) : []).filter((f) => f !== "cpg_fulfillment");
}

/** A work step or pack format, not a process such as baking or roasting. */
function isWorkStepValue(kind: TagKind, value: string): boolean {
  if (kind === "work_step" || kind === "pack_format") return true;
  return kind === "process" && kindsOf(value).some((k) => k === "work_step" || k === "pack_format");
}

/**
 * Up to five other facilities with the same rule as discovery (U1 §2.4): only eligible facilities and ACCEPTED site
 * evidence count. company_peer = a shared real product family (a service company also needs a shared work step);
 * workflow_comparison = a shared work step (not a process) at a family-compatible site. Customer descriptors
 * ("consumer packaged goods") never make a peer, so a service company gets no CPG-only peers.
 */
export function findPeers(
  db: DB,
  args: {
    facilityId: string | null;
    orgIds: string[];
    products: string[];
    steps: string[];
    provenance: Provenance;
    limit?: number;
    judge?: EvidenceJudge;
    /** The company sells a service (fulfillment, co-packing, distribution): a peer needs a shared work step. */
    service?: boolean;
  },
): BriefContent["peers"] {
  const judge = args.judge ?? new EvidenceJudge(db);
  const families = new Set(realFamilies(args.products));
  const service = args.service === true || families.size === 0;
  const steps = new Set(args.steps.filter((s) => !GENERIC_STEP_VALUES.has(s)));
  if (!families.size && !steps.size) return [];
  // The workspace's verified tags are read once per judge (one revalidation pass rebuilds many briefs).
  const allRows = judge.memo("peerTagRows", () =>
      db
        .prepare(
          `SELECT ft.facility_id, ft.kind, ft.value, ft.evidence_id, f.name, f.display_name, f.city, f.provenance, f.territory_status,
                  f.operator_org_id, f.brand_org_id, f.parent_org_id
           FROM facility_tags ft JOIN facilities f ON f.id = ft.facility_id
           WHERE ft.status != 'hypothesis' AND COALESCE(f.review_status, 'eligible') = 'eligible'
           ORDER BY ft.rowid`,
        )
        .all() as PeerTagRow[],
  );
  const rows = allRows.filter((r) => r.facility_id !== (args.facilityId ?? ""));
  const orgSet = new Set(args.orgIds);
  const byFac = new Map<string, PeerTagRow[]>();
  for (const r of rows) {
    if ([r.operator_org_id, r.brand_org_id, r.parent_org_id].some((o) => o && orgSet.has(o))) continue;
    if (args.provenance === "fixture" ? r.provenance === "live" : r.provenance === "fixture") continue;
    const list = byFac.get(r.facility_id) ?? [];
    list.push(r);
    byFac.set(r.facility_id, list);
  }
  const peers: (BriefContent["peers"][number] & { score: number; inside: boolean })[] = [];
  // Every candidate's evidence in a few queries (once per judge), with the stored verdict rows loaded in bulk.
  const peerEvidence = judge.memo("peerEvidence", () => {
    const m = evidenceBySubject(db, "facility", [...new Set(allRows.map((r) => r.facility_id))]);
    judge.preload([...m.values()].flatMap((evs) => evs.map((e) => e.id)));
    return m;
  });
  for (const [fid, all] of byFac) {
    const facEv = peerEvidence.get(fid) ?? [];
    const list = all.filter((r) => tagStrength(judge, r, facEv) === "accepted");
    if (!list.length) continue;
    const products = list.filter((r) => r.kind === "product").map((r) => r.value);
    const theirSteps = list.filter((r) => r.kind !== "product" && !GENERIC_STEP_VALUES.has(r.value));
    const theirFamilies = realFamilies(products);
    const famShared = theirFamilies.filter((f) => families.has(f));
    const stepShared = uniqCI(theirSteps.filter((r) => steps.has(r.value)).map((r) => r.value));
    const workShared = uniqCI(theirSteps.filter((r) => steps.has(r.value) && isWorkStepValue(r.kind, r.value)).map((r) => r.value));
    const compatible = service || !theirFamilies.length || famShared.length > 0;
    const head = list[0];
    const where = head.city ? ` in ${head.city}` : "";
    // A value whose only accepted support is an old record about work or equipment keeps its date in the sentence
    // ("also baking (documented in 2022)"): the peer line never states a 2022 record in the present tense.
    const dated = (value: string): string => {
      const year = historicalYearOf(judge, list.filter((r) => r.value === value), facEv);
      return year ? `${value} (documented in ${year})` : value;
    };
    let kind: MatchKind | null = null;
    let reason = "";
    if (famShared.length && (!service || workShared.length)) {
      kind = "company_peer";
      const sameProducts = products.filter((p) => familiesOf([p]).some((f) => families.has(f)));
      reason = `Same product family${where}: makes ${listText(uniqCI(sameProducts).slice(0, 2).map(dated))}`;
      if (stepShared.length) reason += `; also ${listText(stepShared.slice(0, 2).map(dated))}`;
    } else if (workShared.length && compatible) {
      kind = "workflow_comparison";
      reason = `Shares ${listText(workShared.slice(0, 2).map(dated))}${where}`;
    }
    if (!kind) continue;
    peers.push({
      facilityId: fid,
      name: head.display_name ?? head.name,
      kind,
      reason,
      score: (kind === "company_peer" ? 10 : 0) + famShared.length + stepShared.length,
      inside: head.territory_status === "inside",
    });
  }
  peers.sort((a, b) => b.score - a.score || Number(b.inside) - Number(a.inside) || a.name.localeCompare(b.name));
  return peers.slice(0, args.limit ?? 5).map(({ facilityId, name, kind, reason }) => ({ facilityId, name, kind, reason }));
}

/**
 * The publication year when every accepted row behind these tags is a historical record (an old source about work,
 * equipment or capability, scope "historical"); null when any current or undated accepted evidence supports them.
 */
function historicalYearOf(judge: EvidenceJudge, tags: Pick<TagRow, "kind" | "value" | "evidence_id">[], facEv: EvidenceView[]): number | null {
  const ids = new Set<string>();
  for (const t of tags) {
    if (t.evidence_id) ids.add(t.evidence_id);
    for (const e of facEv) if (evMatchesValue(e, t.kind, t.value)) ids.add(e.id);
  }
  const evs = facEv.filter((e) => ids.has(e.id) && judge.acceptanceOf(e.id) === "accepted");
  if (!evs.length) return null;
  let year = 0;
  for (const e of evs) {
    const y = e.scope === "historical" && e.source?.publishedAt ? Number(e.source.publishedAt.slice(0, 4)) : NaN;
    if (!Number.isFinite(y)) return null;
    year = Math.max(year, y);
  }
  return year || null;
}

/**
 * "(Example State board packet, dated Aug 7, 2025)": the source and the kind of date (U1 §2.7), in the evidence-chip
 * words. The source is named by its publisher, as the "Publisher · year" attribution beside the line names it
 * (sourceShortName → publisherOf). The page's own date ("dated …", or "documented in 2022" for an old record about
 * work or equipment); a rep or call confirmation says so; a retrieval date is never shown as the source date ("page
 * date unknown").
 */
function evidenceSuffix(e: EvidenceView): string {
  const src = e.source ? sourceShortName(e.source.title, e.source.domain, e.source.url) : null;
  let date: string | null;
  if (e.status === "rep_confirmed" || e.provenance === "manual") date = confirmedDate("rep", e.observedAt);
  else if (e.status === "call_confirmed" || e.provenance === "call") date = confirmedDate("call", e.observedAt);
  else if (e.source?.publishedAt) date = reasonDate(e.source.publishedAt, e.field, e.retrievedAt ?? e.source.retrievedAt ?? null);
  else date = e.source ? "page date unknown" : null;
  const parts = [src, date].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/** Highest-status evidence with a quote, preferring address / facility type / product claims, newest first. */
export function pickStrongestEvidence(evs: EvidenceView[]): EvidenceView | null {
  const pref = (f: string) => {
    const i = STRONGEST_FIELD_PREF.indexOf(f);
    return i < 0 ? STRONGEST_FIELD_PREF.length : i;
  };
  const cands = evs.filter((e) => isVerified(e.status) && !!e.quote);
  cands.sort(
    (a, b) =>
      STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
      pref(a.field) - pref(b.field) ||
      (b.source?.publishedAt ?? b.observedAt).localeCompare(a.source?.publishedAt ?? a.observedAt) ||
      a.id.localeCompare(b.id),
  );
  return cands[0] ?? null;
}

/**
 * The facility's stored research questions ("question" evidence: research notes, not quotations), newest first. The
 * caller picks the first one that passes the presupposition guard (decision 7: stored rows are never edited).
 */
export function storedQuestionsOf(evs: EvidenceView[]): string[] {
  return evs.filter((e) => e.field === "question" && (e.value || e.claim)).map((e) => (e.value ?? e.claim).trim()).filter(Boolean);
}

/** The same step or its pack-format partner ("bagging" / "bags"), from the one map in src/lib/questions.ts. */
function sameStep(a: string, b: string): boolean {
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  return x === y || STEP_EQUIV[x] === y || STEP_EQUIV[y] === x || (!!STEP_EQUIV[x] && STEP_EQUIV[x] === STEP_EQUIV[y]);
}

/** Case containers stored under a bare name rather than the taxonomy's "shipping cases" (see GENERIC_STEP_VALUES). */
const BARE_CASE_VALUES = new Set(["cases", "case", "shipping case"]);

/**
 * The case step or its container: case packing ↔ shipping cases and cartoning ↔ cartons (STEP_EQUIV), plus bare case
 * values. Matched by equivalence, never by substring: "open-case picking" (piece picking) only contains the word and
 * is not a packing step, so it never stands in for case packing (pilot review finding 13).
 */
function isCaseStep(v: string): boolean {
  const x = v.toLowerCase().trim();
  return BARE_CASE_VALUES.has(x) || sameStep(x, "case packing") || sameStep(x, "cartoning");
}

const HANDLING_STEP = /(case pack|bagging|kitting|carton|palletiz|wrapping|variety pack|bundl|sealed retail pack|vacuum seal|canning|bottling|filling|packing)/;

/** A pack format names containers, not an activity: "How do sealed retail packs get filled…", never "Is sealed retail packs done…". */
function isPackFormat(t: { kind: TagKind; value: string }): boolean {
  if (t.kind === "pack_format") return true;
  const kinds = kindsOf(t.value);
  return kinds.length > 0 && kinds.every((k) => k === "pack_format");
}

/**
 * Grammatical question about manual handling of one CONFIRMED step or pack format. `confirmed` is everything the site
 * confirms (defaults to the tag alone). A pack format's question names the case step ("…get filled and into cases…")
 * only when the presupposition guard (questions.unsupportedPresuppositions, via firstUsableQuestion) finds case packing
 * or shipping cases confirmed; a confirmed carton, sealed retail pack or variety pack alone gets the open wording.
 */
export function handlingQuestion(t: { kind: TagKind; value: string }, confirmed: Iterable<string> = []): string {
  if (!isPackFormat(t)) return `Is ${t.value} done by hand today?`;
  const open = `How do ${t.value} get filled today — by hand or on a machine?`;
  return firstUsableQuestion([`How do ${t.value} get filled and into cases today — by hand or on a machine?`, open], [t.value, ...confirmed]) ?? open;
}

/** The volume question: cases or kits only when the guard finds them confirmed, else the open wording. */
export function volumeQuestion(fulfillment: boolean, confirmed: Iterable<string>): string {
  const candidates = fulfillment
    ? ["How many orders or kits go out on a typical day?", "How many orders go out on a typical day?"]
    : ["How many cases go out on a typical production day?", "How much finished product goes out on a typical production day?"];
  return firstUsableQuestion(candidates, confirmed) ?? candidates[candidates.length - 1];
}

/**
 * One question for a handling step the site does not confirm: whether it happens here, and how. Replaces the separate
 * "Is X done by hand today?" + "Is X done at this site?" pair, which presupposed the step.
 */
export function unconfirmedHandlingQuestion(t: { kind: TagKind; value: string }): string {
  return isPackFormat(t)
    ? `Are products packed in ${t.value} at this site — and if so, by hand or on a machine?`
    : `Is ${t.value} done at this site — and if so, by hand or on a machine?`;
}

/** Grammatical question about an unconfirmed step or pack format at the site. */
export function siteStepQuestion(t: { kind: TagKind; value: string }): string {
  return isPackFormat(t) ? `Are products packed in ${t.value} at this site?` : `Is ${t.value} done at this site?`;
}

interface ReviewCols {
  review_status: string | null;
  review_reasons_json: string | null;
  display_name: string | null;
}

function facilityReview(db: DB, id: string): ReviewCols | null {
  return (db.prepare(`SELECT review_status, review_reasons_json, display_name FROM facilities WHERE id = ?`).get(id) as ReviewCols | undefined) ?? null;
}

export function buildBrief(db: DB, args: BuildBriefArgs): BuiltBrief {
  const judge = args.judge ?? new EvidenceJudge(db);
  const hints = args.input.hints ?? {};
  const set = args.orgSet ?? resolveOrgSet(db, args.orgId, hints.relatedNames ?? []);
  const root = orgRow(db, args.orgId);
  const rootName = root?.name ?? args.input.query;
  const fac = args.facilityId ? getFacilityRow(db, args.facilityId) : null;
  const review = fac ? facilityReview(db, fac.id) : null;
  const candidateIds = (args.candidateIds ?? []).filter((id) => id !== fac?.id);

  const allTags = fac ? facilityTagRows(db, [fac.id]) : [];
  const facEv = fac ? evidenceForSubjects(db, "facility", [fac.id]) : [];
  // Judge every row this brief reads in a few statements instead of one lookup per row (on Turso each lookup is two
  // network round trips; a live-researched company has hundreds of rows).
  judge.preload([...facEv.map((e) => e.id), ...allTags.map((t) => t.evidence_id).filter((id): id is string => !!id)]);
  const accepted = (e: EvidenceView) => judge.acceptanceOf(e.id) === "accepted";
  // Rejected evidence never appears; weak evidence is shown as a question to confirm, never as a fact.
  const strength = new Map(allTags.map((t) => [`${t.kind}|${t.value}`, tagStrength(judge, t, facEv)]));
  const strengthOfTag = (t: TagRow) => strength.get(`${t.kind}|${t.value}`) ?? "accepted";
  const tags = allTags.filter((t) => strengthOfTag(t) === "accepted");
  const weakTags = allTags.filter((t) => strengthOfTag(t) === "weak" && isVerified(t.status));
  // Only the company's own (structural) orgs and this site's operator / brand / parent state facts about it;
  // a loosely related partner's products (teapigs' tea) are not the company's.
  const factOrgs = factOrgIds(db, set, fac ? [fac.id] : []);
  const orgEvAll = evidenceForSubjects(db, "organization", factOrgs);
  judge.preload(orgEvAll.map((e) => e.id));
  const orgEv = orgEvAll.filter(accepted);
  const facEvOk = facEv.filter(accepted);
  const facilityType: FacilityType = fac?.facility_type ?? "unconfirmed";

  const verifiedTag = (kind: TagKind) => tags.filter((t) => t.kind === kind && isVerified(t.status));
  // A product word that is only part of the company's name ("Acme Snacks") says less than what the page says it makes.
  const ownNames = normForMatch([set.rootName, ...[fac?.operator_org_id, fac?.brand_org_id].map((id) => orgRow(db, id)?.name ?? "")].join(" | "));
  const byName = (vals: string[]) => [
    ...vals.filter((v) => !mentionsNormalized(ownNames, normalizeOrgName(singularPhrase(v))) && !mentionsNormalized(ownNames, normalizeOrgName(v))),
    ...vals.filter((v) => mentionsNormalized(ownNames, normalizeOrgName(singularPhrase(v))) || mentionsNormalized(ownNames, normalizeOrgName(v))),
  ];
  const siteProducts = byName(verifiedTag("product").map((t) => t.value));
  const allProducts = byName(tags.filter((t) => t.kind === "product").map((t) => t.value));
  const companyProducts = uniqCI(
    orgEv.filter((e) => e.field === "product" && isVerified(e.status) && e.value).map((e) => (e.value ?? "").toLowerCase()),
  );

  const operator = orgRow(db, fac?.operator_org_id);
  const brand = orgRow(db, fac?.brand_org_id);
  const parent = orgRow(db, fac?.parent_org_id) ?? sourcedParent(db, [fac?.operator_org_id, fac?.brand_org_id, fac ? null : args.orgId]);

  /* ---------------- site ---------------- */
  const typeEvAll = facEv.filter((e) => e.field === "facility_type" && isVerified(e.status) && (e.value ?? "") === facilityType);
  const typeEv = typeEvAll.filter(accepted);
  // The stored type rests only on weak / rejected evidence ("foods made from plants"): treat it as unconfirmed. One rule
  // for the brief and the facility read model (docs/pilot/IMPLEMENTATION_PLAN.md B13).
  const typeVerified = !!fac && facilityTypeConfirmation(db, fac.id, judge).typeVerified;
  const productEvIds = verifiedTag("product")
    .flatMap((t) => [t.evidence_id, ...facEvOk.filter((e) => evMatchesValue(e, t.kind, t.value)).map((e) => e.id)])
    .filter((x): x is string => !!x && judge.acceptanceOf(x) === "accepted");
  let whatText: string;
  let whatStatus: EvidenceStatus;
  if (!fac) {
    whatText = candidateIds.length > 1 ? `${candidateIds.length} possible sites — select the plant to brief` : "No operating facility address found yet";
    whatStatus = "hypothesis";
  } else {
    whatText = FACILITY_TYPE_LABEL[facilityType];
    if (facilityType !== "unconfirmed" && !typeVerified) whatText += " (type unconfirmed)";
    if (siteProducts.length) whatText += ` — ${listText(siteProducts.slice(0, 4))}`;
    else if (companyProducts.length) {
      // Customer descriptors ("consumer packaged goods", "gift sets") say what a service company handles, not what it makes.
      const verb = companyProducts.every((p) => isCustomerTerm(p)) ? "handles" : "makes";
      whatText += ` — company ${verb} ${listText(companyProducts.slice(0, 3))} (not confirmed at this site)`;
    }
    if (facilityType === "unconfirmed") {
      // A shipping point / city mention is a lead to verify: say what the source actually states.
      const loc = facEv.find((e) => isVerified(e.status) && e.field === "location");
      if (loc) whatText += ` — ${loc.claim}`;
    }
    whatStatus = facilityType === "unconfirmed" || !typeVerified ? "hypothesis" : fac.facility_type_status;
  }
  const whatHappensHere: CitedText = {
    text: whatText,
    status: whatStatus,
    evidenceIds: [...new Set([...typeEv.map((e) => e.id), ...productEvIds])],
  };

  /* ---------------- companies ---------------- */
  const rootRole = (() => {
    if (fac && [fac.operator_org_id, fac.brand_org_id, fac.parent_org_id].includes(args.orgId)) return null;
    if (!root) return null;
    if (root.org_kind === "parent") return "parent";
    if (root.org_kind === "operator") return fac ? null : "operator";
    return fac ? "brand" : root.org_kind === "brand" ? "brand" : "operator";
  })();
  const companies: BriefContent["companies"] = {
    brand: brand ? { orgId: brand.id, name: brand.name } : rootRole === "brand" ? { orgId: root!.id, name: root!.name } : { orgId: null, name: null },
    operator: operator
      ? { orgId: operator.id, name: operator.name }
      : rootRole === "operator"
        ? { orgId: root!.id, name: root!.name }
        : { orgId: null, name: null },
    parent: parent ? { orgId: parent.id, name: parent.name } : rootRole === "parent" ? { orgId: root!.id, name: root!.name } : { orgId: null, name: null },
    relationshipNotes: [],
  };
  if (set.ids.length) {
    const rels = db
      .prepare(
        `SELECT r.id, r.relation, r.status, r.evidence_id, fo.name AS from_name, t.name AS to_name, e.claim, e.quote
         FROM org_relationships r
         JOIN organizations fo ON fo.id = r.from_org_id
         JOIN organizations t ON t.id = r.to_org_id
         LEFT JOIN evidence e ON e.id = r.evidence_id
         WHERE r.from_org_id IN (${set.ids.map(() => "?").join(",")}) AND r.to_org_id IN (${set.ids.map(() => "?").join(",")})
         ORDER BY r.created_at, r.id`,
      )
      .all(...set.ids, ...set.ids) as {
      id: string;
      relation: string;
      status: EvidenceStatus;
      evidence_id: string | null;
      from_name: string;
      to_name: string;
      claim: string | null;
      quote: string | null;
    }[];
    for (const r of rels) {
      const base = r.claim ?? `${r.from_name} ${REL_TEXT[r.relation] ?? r.relation.replace(/_/g, " ")} ${r.to_name}.`;
      const quote = r.quote ? ` “${truncate(r.quote, 180)}”` : "";
      companies.relationshipNotes.push({ text: `${base}${quote}`, status: r.status, evidenceIds: r.evidence_id ? [r.evidence_id] : [] });
    }
  }
  for (const lead of set.leadNames) {
    companies.relationshipNotes.push({
      text: `${lead}: lead from the research request — no stored source links it to ${rootName} yet.`,
      status: "hypothesis",
      evidenceIds: [],
    });
  }
  if (fac && operator && set.reachedBy[operator.id] === "hint") {
    companies.relationshipNotes.push({
      text: `${operator.name} is tied to ${rootName} only by the research lead — no stored source states the relationship or that this site handles ${rootName} work.`,
      status: "hypothesis",
      evidenceIds: [],
    });
  }

  /* ---------------- worth discussing ---------------- */
  const stepTags = tags.filter((t) => t.kind === "work_step" || t.kind === "pack_format");
  const verifiedValueEv = (value: string) =>
    [...facEvOk, ...orgEv].filter((e) => isVerified(e.status) && (e.value ?? "").toLowerCase().trim() === value && e.field !== "address");
  const workSteps: CitedText[] = [];
  // The case step or its container, by equivalence (isCaseStep): a step that only contains the word ("open-case
  // picking") never yields a flow line or a synthesized case-packing question.
  const caseTag = stepTags.find((t) => isCaseStep(t.value));
  // The product whose path into cases is asked about: never a customer descriptor ("ecommerce orders → shipping cases").
  const flowProduct = siteProducts.find((p) => !isCustomerTerm(p)) ?? allProducts.find((p) => !isCustomerTerm(p)) ?? null;
  if (flowProduct && caseTag) {
    // The container the case step names: a pack format as stored, a work step's own format partner (case packing →
    // shipping cases, cartoning → cartons). A confirmed cartoning step never reads as "→ shipping cases".
    const target =
      caseTag.kind === "pack_format" ? caseTag.value : (Object.entries(STEP_EQUIV).find(([, step]) => step === caseTag.value)?.[0] ?? caseTag.value);
    // Published only when both the product at this site and the case step are verified.
    const ok = siteProducts.includes(flowProduct) && isVerified(caseTag.status);
    workSteps.push({
      text: `${cap(flowProduct)} → ${target}${ok ? "" : "?"}`,
      status: ok ? caseTag.status : "hypothesis",
      evidenceIds: caseTag.evidence_id ? [caseTag.evidence_id] : [],
    });
  }
  const orderedSteps = [...stepTags].sort((a, b) => STATUS_RANK[b.status] - STATUS_RANK[a.status]);
  for (const t of orderedSteps) {
    const evs = verifiedValueEv(t.value);
    // The row the line names leads the ids, so the "Publisher · year" attribution beside it cites the same source.
    const lead = evs.find((e) => e.id === t.evidence_id) ?? evs[0];
    const evIds = [...new Set([lead?.id, t.evidence_id, ...evs.map((e) => e.id)].filter((x): x is string => !!x))];
    if (isVerified(t.status)) {
      workSteps.push({ text: `${cap(t.value)}${lead ? evidenceSuffix(lead) : ""}`, status: t.status, evidenceIds: evIds });
    } else if (lead) {
      const who = lead.source ? sourceShortName(lead.source.title, lead.source.domain, lead.source.url) : rootName;
      workSteps.push({
        text: `${cap(t.value)}? — stated company-wide (${who}); not confirmed at this site`,
        status: "hypothesis",
        evidenceIds: evIds,
      });
    } else {
      workSteps.push({ text: `${cap(t.value)}?`, status: "hypothesis", evidenceIds: evIds });
    }
  }
  // Weak site evidence (a menu link, a heading) surfaces as needs-review, never as a fact — unless the same value is
  // already supported by accepted evidence (a second tag kind for the same word).
  const acceptedValues = new Set(tags.filter((t) => isVerified(t.status)).map((t) => t.value));
  const weakShown = new Set<string>();
  for (const t of weakTags) {
    // Work steps and pack formats only: a process word from a product name ("Oven Roasted Turkey") is not a step to ask about.
    if ((t.kind !== "work_step" && t.kind !== "pack_format") || acceptedValues.has(t.value) || weakShown.has(t.value)) continue;
    weakShown.add(t.value);
    const ids = [t.evidence_id, ...facEv.filter((e) => evMatchesValue(e, t.kind, t.value)).map((e) => e.id)].filter((x): x is string => !!x);
    const why = ids.map((id) => judge.reasonOf(id)).find(Boolean);
    workSteps.push({
      text: `${cap(t.value)}? — needs review: only weak evidence${why ? ` (${lowerFirst(why)})` : ""}`,
      status: "hypothesis",
      evidenceIds: ids,
    });
  }
  const tagged = new Set(stepTags.map((t) => t.value));
  for (const e of orgEv) {
    if (!isVerified(e.status) || (e.field !== "work_step" && e.field !== "pack_format") || !e.value) continue;
    const v = e.value.toLowerCase().trim();
    if (tagged.has(v)) continue;
    tagged.add(v);
    workSteps.push({
      text: `${cap(v)}? — stated company-wide${evidenceSuffix(e)}; not confirmed at this site`,
      status: "hypothesis",
      evidenceIds: [e.id],
    });
  }

  const confirmedAbout = (re: RegExp) =>
    facEvOk.some((e) => isVerified(e.status) && (re.test(e.field) || (e.field === "work_step" && re.test(e.value ?? "")))) ||
    tags.some((t) => isVerified(t.status) && re.test(t.value));
  const handlingTag = stepTags.find((t) => HANDLING_STEP.test(t.value) && !GENERIC_STEP_VALUES.has(t.value)) ?? null;
  // A case step synthesized from the case container counts as confirmed only when that container is case packing's own
  // format partner (a verified "shipping cases"); a bare "cases" tag does not confirm the packing step, so it gets the
  // unconfirmed wording ("Is case packing done at this site — and if so, …?").
  const handling: { kind: TagKind; value: string; verified: boolean } | null = handlingTag
    ? { kind: handlingTag.kind, value: handlingTag.value, verified: isVerified(handlingTag.status) }
    : flowProduct && caseTag
      ? { kind: "work_step", value: "case packing", verified: isVerified(caseTag.status) && sameStep(caseTag.value, "case packing") }
      : null;
  const fulfillment = facilityType === "fulfillment_center" || facilityType === "distribution_center";
  // What the site confirms (verified status + accepted evidence; the same set as acceptedFacilityTags): the only steps,
  // formats and products a question may name (decision 6).
  const confirmedValues = uniqCI(tags.filter((t) => isVerified(t.status)).map((t) => t.value.toLowerCase().trim()));
  // Every open question passes the same presupposition guard as the talk track (decision 6, BC2/C3): the first
  // candidate that names no step, format or product the site does not confirm (questions.firstUsableQuestion). A
  // candidate list ends with wording that names none, so a related confirmed format (cartons, sealed retail packs,
  // variety packs) never turns into an unconfirmed case-packing or kitting step.
  const openQuestions: string[] = [];
  const ask = (...candidates: string[]) => {
    const q = firstUsableQuestion(candidates, confirmedValues);
    if (q) openQuestions.push(q);
  };
  if (fac && (facilityType === "unconfirmed" || !typeVerified)) {
    ask(
      fac.address_line
        ? "What happens at this address — production, co-packing or fulfillment?"
        : `What happens at the ${fac.city ?? "listed"} location — production, co-packing or fulfillment?`,
      "What happens at this site — production, co-packing or fulfillment?",
    );
  }
  // An unconfirmed handling step is asked about once, as a yes/no question (never "Is case packing done by hand
  // today?" for a step no source confirms at the site).
  const askedStep = handling && !handling.verified ? handling.value : null;
  if (!confirmedAbout(/manual|by hand|hand[- ]?pack/)) {
    ask(
      handling
        ? handling.verified
          ? handlingQuestion(handling, confirmedValues)
          : unconfirmedHandlingQuestion(handling)
        : flowProduct
          ? `Is packing for ${flowProduct} done by hand today?`
          : "Is the packing step done by hand today?",
      "Is the packing step done by hand today?",
    );
  }
  if (!confirmedAbout(/volume|throughput|cases per|units per/)) ask(volumeQuestion(fulfillment, confirmedValues));
  if (!confirmedAbout(/staffing|headcount|shift|crew/)) ask("How many people work that step per shift?");
  for (const t of stepTags) {
    // The step asked about above is not asked again, nor its pack-format partner (kitting ↔ variety packs).
    if (isVerified(t.status) || GENERIC_STEP_VALUES.has(t.value) || (askedStep && sameStep(t.value, askedStep))) continue;
    if (openQuestions.length >= 6) break;
    ask(siteStepQuestion(t));
  }

  /* ---------------- who knows the work ---------------- */
  const targetRoles = uniqCI([hints.targetRoleHint, ...ROLES_BY_TYPE[facilityType]]);
  const contacts = contactRows(db, fac?.id ?? null, set.ids)
    .map((c) => {
      const check = contactNameCheckOf(c);
      const evStatus = contactEvidenceStatus(c);
      return {
        contactId: c.id,
        label: contactDisplayLabel(c, check),
        // A name held for review is never presented as a published person.
        status: check.status === "needs_review" ? ("hypothesis" as EvidenceStatus) : evStatus,
        named: !!c.full_name && (check.status === "ok" || check.status === "first_name_only"),
        email: c.email,
        nameStatus: check.status,
        // A rep-set name ("Use this name") replaces the extracted one in what the rep reads; the stored name is kept.
        plainLabel: contactLabel(check.status === "ok" && check.suggestedName ? { ...c, full_name: check.suggestedName } : c),
      };
    })
    .filter((c) => c.nameStatus !== "rejected")
    .sort((a, b) => Number(b.named) - Number(a.named) || STATUS_RANK[b.status] - STATUS_RANK[a.status]);
  const routes = fac ? routeViews(db, fac.id) : [];
  const { best, fallback } = bestRoutes(routes, (cid) => contactStatus(db, cid));
  const bestRoute =
    best && best.phone
      ? { routeId: best.id, summary: routeSummary(db, best), routeType: best.routeType, sourceDate: best.sourceDate }
      : null;
  const emailFallback =
    routes.find((r) => r.status === "active" && r.email)?.email ??
    (fallback?.email ?? null) ??
    contacts.find((c) => c.email)?.email ??
    null;

  /* ---------------- site verification ---------------- */
  const reviewStatus = review?.review_status ?? "eligible";
  const reviewReasons = parseJson<{ code: string; text: string }[]>(review?.review_reasons_json ?? null, []);
  const siteVerified = !!fac && !!fac.address_line && typeVerified && reviewStatus !== "needs_review";
  const place = fac ? (fac.city ?? placeLabel(fac.city, fac.state) ?? fac.name) : null;
  const opName = operator?.name ?? brand?.name ?? rootName;
  const loc = facEv.find((e) => isVerified(e.status) && e.field === "location");
  const shipPoint = !!loc && /\bF\.?\s?O\.?\s?B\.?|\bship/i.test(`${loc.quote ?? ""} ${loc.claim}`);
  const siteNoun = shipPoint ? "shipping point" : "site";
  let siteVerify: { observation: string; questionThere: string; question: string; place: string | null } | null = null;
  if (fac && !siteVerified) {
    if (!fac.address_line) {
      siteVerify = {
        observation: `I saw ${place} ${shipPoint ? "listed as a shipping point" : "listed"} for ${opName}.`,
        questionThere: "Does your team operate a site there, and who could confirm what work happens there?",
        question: `Does your team operate a site in ${place}, and who could confirm what work happens there?`,
        place,
      };
    } else {
      siteVerify = {
        observation: `I saw ${fac.address_line}${fac.city ? ` in ${fac.city}` : ""} listed for ${opName}.`,
        questionThere: "Does your team operate that site, and who could confirm what work happens there?",
        question: `Does your team operate the site at ${fac.address_line}${fac.city ? ` in ${fac.city}` : ""}, and who could confirm what work happens there?`,
        place,
      };
    }
  }

  /* ---------------- talk track ---------------- */
  // One question for the site, chosen the same way as Calls, the facility page and match rows (questions.chooseQuestion,
  // B4): a stored research question newest-first, then the request's hint, then one built from confirmed facts — each
  // used only when it names nothing the site does not confirm. An unresolved site never gets a generated packing
  // question (it verifies the site first); a usable stored or hint question becomes its follow-up.
  const providers = getProviderStatus();
  const storedQuestions = storedQuestionsOf(facEv);
  const channelTexts = facEvOk.filter((e) => e.field !== "question").map((e) => e.quote);
  const question = siteVerify
    ? firstUsableQuestion([...storedQuestions, hints.operatingQuestion], confirmedValues)
    : chooseQuestion({
        stored: storedQuestions,
        hint: hints.operatingQuestion ?? null,
        confirmed: confirmedValues,
        product: verifiedTag("product")[0]?.value ?? null,
        channelTexts,
      });
  const talk = buildTalkTrack({
    sdrName: providers.sdrName,
    callbackNumber: providers.callbackNumber,
    city: fac?.city ?? null,
    facilityType,
    facilityName: fac?.name ?? null,
    operatorName: operator?.name ?? null,
    products: siteProducts.filter((p) => !isCustomerTerm(p)),
    packFormats: verifiedTag("pack_format").map((t) => t.value),
    workSteps: verifiedTag("work_step").map((t) => t.value),
    confirmed: confirmedValues,
    // Steps on record that no accepted source confirms at the site keep the packing caveat (same rule as the fit line).
    unconfirmed: allTags.filter((t) => t.kind !== "product" && !confirmedValues.includes(t.value.toLowerCase().trim())).map((t) => t.value),
    channel: packingChannel(channelTexts),
    targetRole: targetRoles[0] ?? null,
    operatingQuestion: question,
    site: siteVerify ? { verified: false, ...siteVerify } : undefined,
  });

  /* ---------------- Formic knowledge, peers ---------------- */
  const productFamilies = siteProducts.length ? familiesOf(siteProducts) : companyProducts.length ? familiesOf(companyProducts) : [];
  const refs = formicReferencesFor(db, { orgIds: factOrgs, productFamilies });
  const peers = findPeers(db, {
    facilityId: fac?.id ?? null,
    orgIds: set.ids,
    products: siteProducts.length ? siteProducts : companyProducts,
    steps: tags.filter((t) => t.kind !== "product" && isVerified(t.status)).map((t) => t.value),
    provenance: args.provenance,
    judge,
    service: typeVerified && SERVICE_FACILITY_TYPES.has(facilityType),
  });

  /* ---------------- strongest evidence, key unknown, next step ---------------- */
  // The headline fact is about THIS site: an address claim for another location (a returns address next to an
  // unconfirmed ship point) is kept in the evidence but never leads; an unconfirmed site leads with what the source
  // says about the location itself.
  const ownAddressEv = (e: EvidenceView) => e.field !== "address" || (!!fac?.address_line && quoteHasStreet(e.value ?? e.quote ?? null, fac.address_line));
  const strongest =
    (fac && !fac.address_line ? pickStrongestEvidence(facEvOk.filter((e) => e.field === "location")) : null) ??
    pickStrongestEvidence(facEvOk.filter(ownAddressEv)) ??
    pickStrongestEvidence(orgEv);
  const strongestEvidence: CitedText | null = strongest
    ? { text: `${strongest.claim}${evidenceSuffix(strongest)}`, status: strongest.status, evidenceIds: [strongest.id] }
    : null;

  const verifiedSteps = stepTags.filter((t) => isVerified(t.status) && !GENERIC_STEP_VALUES.has(t.value));
  const callable = !!bestRoute;
  const site = fac ? (placeLabel(fac.city, fac.state) ?? fac.name) : null;
  let keyUnknown: string;
  if (!fac) {
    keyUnknown =
      candidateIds.length > 1
        ? `Which of the ${candidateIds.length} sites runs the work — select the plant to brief.`
        : "Site unconfirmed: no operating facility address found for this company yet.";
  } else if (facilityType === "unconfirmed" || !fac.address_line || !typeVerified) {
    keyUnknown = `Site unconfirmed: what happens at ${site} and who operates it is not verified by a source.`;
  } else if (reviewStatus === "needs_review") {
    keyUnknown = `Site needs review: ${reviewReasons[0]?.text ?? `who operates ${site} is not resolved`}.`.replace(/\.\.$/, ".");
  } else if (!callable) {
    keyUnknown = `No contact route: no callable business number is on file for ${site}.`;
  } else if (!verifiedSteps.length) {
    keyUnknown = flowProduct
      ? `Packaging step unconfirmed: no source says how ${flowProduct} ${isPluralNoun(flowProduct) ? "are" : "is"} packed for shipping at ${site}.`
      : `Packaging step unconfirmed: no source describes the packing step at ${site}.`;
  } else {
    keyUnknown = `Manual handling, volume and staffing at ${site} are unconfirmed — ask on the call.`;
  }

  const role = targetRoles[0] ? lowerFirst(targetRoles[0]) : "packaging lead";
  let nextStep: string;
  if (!fac) {
    nextStep =
      candidateIds.length > 1 ? `Select the plant to brief from the ${candidateIds.length} sites found.` : "Research the operating facility address (plant or co-packer).";
  } else if (siteVerify && best && best.phone) {
    const what = fac.address_line ? `the site at ${fac.address_line}` : `the ${place} ${siteNoun}`;
    nextStep = `Call the ${lowerFirst(ROUTE_TYPE_LABEL[best.routeType])} ${best.phone.display} and ask who operates ${what}.`;
  } else if (best && best.phone) {
    const named = best.contactId ? contacts.find((c) => c.contactId === best.contactId && c.named) : undefined;
    const contactName = named ? named.plainLabel.split(" — ")[0] : null;
    nextStep = contactName
      ? `Call ${contactName} on the ${lowerFirst(ROUTE_TYPE_LABEL[best.routeType])} ${best.phone.display} and ask: “${talk.question}”`
      : `Call the ${lowerFirst(ROUTE_TYPE_LABEL[best.routeType])} ${best.phone.display} and ask for the ${role}.`;
  } else {
    const domain = urlDomain(fac.website) ?? operator?.domain ?? brand?.domain ?? null;
    nextStep = domain ? `Find a phone route — ${domain} contact page.` : `Research the ${role} and a business phone route.`;
  }

  /* ---------------- headline ---------------- */
  let headline: string;
  if (!fac) {
    headline =
      candidateIds.length > 1
        ? `${rootName}: ${candidateIds.length} possible sites — select the plant to brief`
        : `${rootName}: no operating facility address found yet`;
  } else {
    const placeText = placeLabel(fac.city, fac.state);
    const productAdj = siteProducts[0] ? `${singularPhrase(siteProducts[0])} ` : "";
    const noun = FACILITY_NOUN[typeVerified ? facilityType : "unconfirmed"];
    const unconfirmed = facilityType === "unconfirmed" || !typeVerified;
    headline = `${placeText ? `${placeText} ` : ""}${productAdj}${noun}`;
    const opNameHeadline = operator?.name ?? null;
    if (opNameHeadline) headline += unconfirmed ? ` linked to ${opNameHeadline} (type unconfirmed)` : ` operated by ${opNameHeadline}`;
    const brandName = brand?.name ?? (companies.brand.name && companies.brand.orgId !== operator?.id ? companies.brand.name : null);
    if (brandName && brandName !== opNameHeadline) headline += ` for ${brandName}`;
    if (parent && parent.name !== opNameHeadline && parent.name !== brandName) headline += ` · parent: ${parent.name}`;
    headline = cap(headline.trim());
  }

  const content: BriefContent = {
    headline,
    site: {
      facilityId: fac?.id ?? null,
      whatHappensHere,
      facilityType,
      address: fac ? fullAddress(fac) : null,
      territoryLabel: territoryLabelFor(db, fac),
    },
    companies,
    worthDiscussing: {
      // Rejected evidence is left out; a tag resting only on weak evidence is shown unconfirmed ("needs review").
      tags: allTags
        .filter((t) => strengthOfTag(t) !== "rejected" && !(strengthOfTag(t) === "weak" && !isVerified(t.status)))
        .map((t) => ({ kind: t.kind, value: t.value, status: strengthOfTag(t) === "weak" ? ("hypothesis" as EvidenceStatus) : t.status })),
      workSteps: workSteps.slice(0, 8),
      openQuestions,
    },
    whoKnowsTheWork: {
      targetRoles,
      contacts: contacts.map(({ contactId, label, status }) => ({ contactId, label, status })),
      bestRoute,
      emailFallback,
    },
    talkTrack: {
      switchboardOpener: talk.switchboardOpener,
      operatorOpener: talk.operatorOpener,
      followUps: talk.followUps.slice(0, 2),
      voicemail: talk.voicemail,
      question: talk.question,
      siteVerified: fac ? siteVerified : false,
      verifyQuestion: siteVerify ? siteVerify.question : null,
      unconfirmedNote: talk.unconfirmedNote ?? null,
    },
    formic: refs.formic,
    peers,
    strongestEvidence,
    keyUnknown,
    nextStep,
  };
  return { content, strongestEvidenceId: strongest?.id ?? null, keyUnknown, links: refs.links };
}

export function buildBriefContent(
  db: DB,
  args: { orgId: string; facilityId: string | null; input: CompanyResearchInput; provenance: Provenance; orgSet?: OrgSet; candidateIds?: string[] },
): BriefContent {
  return buildBrief(db, args).content;
}
