/**
 * Shared read models used by several modules (queue, briefs, saved searches, campaigns, facility detail).
 * Counts, sources and timestamps always come from stored records.
 */
import type { DB } from "./db";
import { parseJson } from "./db";
import type { EvidenceView, FacilityCard, FollowUpView, PhoneView, RouteView, SourceView } from "./api-types";
import type {
  CrmStatus,
  EvidenceAcceptance,
  EvidenceScope,
  EvidenceStatus,
  FacilityReviewStatus,
  FacilityType,
  IdentityBasis,
  LeadStatus,
  PhoneKind,
  Provenance,
  ResultReviewStatus,
  ReviewReason,
  RouteType,
  TerritoryConfig,
  TerritoryStatus,
} from "./types";
import { ROUTE_TYPE_LABEL } from "./types";
import { isHistorical } from "./review/dates";
import { publisherOf } from "./client/sources";

/* ------------------------------------------------------------------ */
/* Row types                                                           */
/* ------------------------------------------------------------------ */

export interface FacilityRow {
  id: string;
  dedupe_key: string;
  name: string;
  operator_org_id: string | null;
  brand_org_id: string | null;
  parent_org_id: string | null;
  address_line: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  lat: number | null;
  lng: number | null;
  facility_type: FacilityType;
  facility_type_status: EvidenceStatus;
  timezone: string;
  website: string | null;
  territory_id: string | null;
  territory_status: TerritoryStatus;
  territory_method: string;
  territory_zone: string | null;
  territory_evidence: string | null;
  territory_checked_at: string | null;
  lead_status: LeadStatus;
  provenance: Provenance;
  is_demo: number;
  crm_status: CrmStatus;
  account_owner: string | null;
  first_researched_at: string | null;
  created_at: string;
  updated_at: string;
  /** Credibility review (migration 3). facilities.name is never changed; display_name holds a resolved name. */
  review_status?: FacilityReviewStatus;
  review_reasons_json?: string;
  identity_basis?: IdentityBasis | null;
  display_name?: string | null;
  suggested_name?: string | null;
  reviewed_at?: string | null;
  review_rules_version?: number | null;
}

export interface SourceRow {
  id: string;
  url: string;
  title: string | null;
  domain: string | null;
  provider: string;
  provenance: Provenance;
  published_at: string | null;
  retrieved_at: string;
}

export interface EvidenceRow {
  id: string;
  subject_type: string;
  subject_id: string;
  field: string;
  claim: string;
  value: string | null;
  status: EvidenceStatus;
  quote: string | null;
  source_id: string | null;
  observed_at: string;
  provenance: Provenance;
  /** When this claim's quote was retrieved (live / fixture research); NULL for saved / imported evidence. */
  retrieved_at: string | null;
  acceptance?: EvidenceAcceptance | null;
  acceptance_reason?: string | null;
  scope_override?: string | null;
}

export interface PhoneRow {
  id: string;
  e164: string;
  display: string;
  extension: string | null;
  kind: PhoneKind;
  status: "active" | "disconnected";
  source_date: string | null;
}

export interface RouteRow {
  id: string;
  facility_id: string;
  contact_id: string | null;
  phone_id: string | null;
  email: string | null;
  web_url: string | null;
  route_type: RouteType;
  label: string | null;
  status: "active" | "retired";
  retired_reason: string | null;
  retired_at: string | null;
  provenance: Provenance;
  evidence_id: string | null;
  source_date: string | null;
  route_type_original?: RouteType | null;
  route_type_reason?: string | null;
}

/* ------------------------------------------------------------------ */
/* Review helpers                                                      */
/* ------------------------------------------------------------------ */

/** Name shown everywhere: a resolved or rep-chosen display name, else the stored (page-derived) name. */
export function facilityDisplayName(f: { name: string; display_name?: string | null }): string {
  return f.display_name || f.name;
}

/**
 * The name to recommend for a contact after the name review (the brief's rule): null while the name is held for review
 * (needs_review) or was found not to be a person (rejected) — the caller falls back to the role; the rep-chosen name
 * when a rep set one ("Use this name": status ok with suggested_name); else the stored name. The stored full_name is
 * never rewritten.
 */
export function contactDisplayName(c: { full_name: string | null; name_status?: string | null; suggested_name?: string | null }): string | null {
  if (!c.full_name) return null;
  if (c.name_status === "needs_review" || c.name_status === "rejected") return null;
  if (c.name_status === "ok" && c.suggested_name && c.suggested_name.trim()) return c.suggested_name.trim();
  return c.full_name;
}

/** Stored review reasons ([{code, text}]), tolerating malformed JSON. */
export function reviewReasons(json: string | null | undefined): ReviewReason[] {
  const v = parseJson<unknown>(json ?? "[]", []);
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is { code?: unknown; text?: unknown } => !!x && typeof x === "object")
    .map((x) => ({ code: String(x.code ?? ""), text: String(x.text ?? "") }))
    .filter((x) => !!x.text);
}

/** A rep marked the facility as not a real site (review_decisions facility 'reject'; written by the identity pass). */
export function repRejectedFacility(facilityReasonsJson: string | null | undefined): boolean {
  return reviewReasons(facilityReasonsJson).some((r) => r.code === "rep_rejected");
}

/**
 * A result's review status as shown: unsupported (only rejected basis, or a site a rep rejected) wins; a linked
 * facility's row is shown on the canonical facility; a facility or result under review holds the row for review;
 * otherwise eligible.
 */
export function effectiveResultStatus(
  resultStatus: string | null | undefined,
  facilityStatus: string | null | undefined,
  facilityReasonsJson?: string | null,
): ResultReviewStatus {
  if (resultStatus === "unsupported") return "unsupported";
  // The rep already reviewed the site and rejected it: its rows leave "Needs review" for "Removed by validation".
  if (facilityStatus === "needs_review" && repRejectedFacility(facilityReasonsJson)) return "unsupported";
  if (facilityStatus === "linked" || resultStatus === "linked") return "linked";
  if (facilityStatus === "needs_review" || resultStatus === "needs_review") return "needs_review";
  return "eligible";
}

/** Merge reason lists without repeats (same code and text). */
export function mergeReasons(...lists: ReviewReason[][]): ReviewReason[] {
  const out: ReviewReason[] = [];
  for (const l of lists) for (const r of l) if (!out.some((x) => x.code === r.code && x.text === r.text)) out.push(r);
  return out;
}

/**
 * What a claim supports: unverified (hypothesis), company-wide (organization-level, or company boilerplate stored on a
 * site), historical (an operating fact from a source dated more than 12 months before the record was retrieved — the
 * same rule and reference date as the brief and match text, src/lib/review/dates.ts), else this site.
 */
export function evidenceScope(
  e: { subject_type: string; status: EvidenceStatus; field: string; scope_override?: string | null },
  opts: { siteLevel: boolean; publishedAt: string | null; retrievedAt?: string | null; now?: Date },
): EvidenceScope | null {
  if (e.status === "hypothesis") return "unverified";
  // An address stored on this site that names another address (a returns or corporate address): not this site.
  if (e.scope_override === "other_site") return "unverified";
  if (e.scope_override === "company") return "company";
  if (e.subject_type === "brief" || e.subject_type === "match") return null;
  if (!opts.siteLevel) return "company";
  if (e.status === "published" && isHistorical(opts.publishedAt, e.field, opts.retrievedAt ?? opts.now ?? new Date())) return "historical";
  return "site";
}

/** Origin of a route, separate from its type. */
export function routeBasis(provenance: Provenance, evidenceStatus: EvidenceStatus | null): NonNullable<RouteView["basis"]> {
  if (provenance === "manual") return "rep_confirmed";
  if (provenance === "call") return "call_confirmed";
  if (provenance === "import") return "import";
  if (provenance === "apollo") return "apollo";
  if (evidenceStatus === "rep_confirmed") return "rep_confirmed";
  if (evidenceStatus === "call_confirmed") return "call_confirmed";
  return "published";
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export function sourceView(r: SourceRow): SourceView {
  return {
    id: r.id,
    url: r.url,
    title: r.title,
    domain: r.domain,
    provider: r.provider,
    provenance: r.provenance,
    publishedAt: r.published_at,
    retrievedAt: r.retrieved_at,
    // Readable publisher for claim attributions ("Nevada GOED board packet"), from the stored title / domain.
    publisher: publisherOf({ title: r.title, domain: r.domain, url: r.url }),
  };
}

export function phoneView(r: PhoneRow): PhoneView {
  return {
    id: r.id,
    e164: r.e164,
    display: r.display,
    extension: r.extension || null, // stored as '' when the number has no extension
    kind: r.kind,
    status: r.status,
    sourceDate: r.source_date,
  };
}

function inList(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

/** Evidence + source + whether the subject is one site (a facility, or a contact / phone stored for a facility). */
const EVIDENCE_SELECT = `SELECT e.*, s.id AS s_id, s.url AS s_url, s.title AS s_title, s.domain AS s_domain, s.provider AS s_provider,
              s.provenance AS s_provenance, s.published_at AS s_published_at, s.retrieved_at AS s_retrieved_at,
              CASE e.subject_type
                WHEN 'facility' THEN 1
                WHEN 'contact' THEN (SELECT CASE WHEN c.facility_id IS NOT NULL THEN 1 ELSE 0 END FROM contacts c WHERE c.id = e.subject_id)
                WHEN 'phone' THEN (SELECT CASE WHEN p.facility_id IS NOT NULL THEN 1 ELSE 0 END FROM phone_numbers p WHERE p.id = e.subject_id)
                ELSE 0 END AS site_level
       FROM evidence e LEFT JOIN sources s ON s.id = e.source_id`;

/** Evidence views by id (order preserved; unknown ids skipped). */
export function evidenceByIds(db: DB, ids: string[]): EvidenceView[] {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return [];
  const rows = db.prepare(`${EVIDENCE_SELECT} WHERE e.id IN (${inList(uniq.length)})`).all(...uniq) as (EvidenceRow & Record<string, unknown>)[];
  const byId = new Map(rows.map((r) => [r.id, toEvidenceView(r)]));
  return uniq.map((id) => byId.get(id)).filter((x): x is EvidenceView => !!x);
}

/** Evidence views for subjects, newest first. */
export function evidenceForSubjects(db: DB, subjectType: string, subjectIds: string[]): EvidenceView[] {
  const uniq = [...new Set(subjectIds.filter(Boolean))];
  if (!uniq.length) return [];
  const rows = db
    .prepare(
      `${EVIDENCE_SELECT}
       WHERE e.subject_type = ? AND e.subject_id IN (${inList(uniq.length)})
       ORDER BY e.observed_at DESC, e.created_at DESC`,
    )
    .all(subjectType, ...uniq) as (EvidenceRow & Record<string, unknown>)[];
  return rows.map(toEvidenceView);
}

/** Evidence views for many subjects in a few queries, grouped by subject id (each group newest first). */
export function evidenceBySubject(db: DB, subjectType: string, subjectIds: string[]): Map<string, EvidenceView[]> {
  const out = new Map<string, EvidenceView[]>();
  const uniq = [...new Set(subjectIds.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 500) {
    const part = uniq.slice(i, i + 500);
    const rows = db
      .prepare(
        `${EVIDENCE_SELECT}
         WHERE e.subject_type = ? AND e.subject_id IN (${inList(part.length)})
         ORDER BY e.observed_at DESC, e.created_at DESC`,
      )
      .all(subjectType, ...part) as (EvidenceRow & Record<string, unknown>)[];
    for (const r of rows) {
      const list = out.get(r.subject_id);
      const v = toEvidenceView(r);
      if (list) list.push(v);
      else out.set(r.subject_id, [v]);
    }
  }
  return out;
}

function toEvidenceView(r: EvidenceRow & Record<string, unknown>): EvidenceView {
  const scope = evidenceScope(r, {
    siteLevel: Number(r.site_level ?? 0) === 1,
    publishedAt: (r.s_published_at as string) ?? null,
    retrievedAt: r.retrieved_at ?? (r.s_retrieved_at as string | null) ?? null,
  });
  return {
    id: r.id,
    field: r.field,
    claim: r.claim,
    value: r.value,
    status: r.status,
    quote: r.quote,
    observedAt: r.observed_at,
    // Saved / imported evidence has none: it keeps its source's original date.
    retrievedAt: r.retrieved_at ?? null,
    provenance: r.provenance,
    source: r.s_id
      ? sourceView({
          id: r.s_id as string,
          url: r.s_url as string,
          title: (r.s_title as string) ?? null,
          domain: (r.s_domain as string) ?? null,
          provider: r.s_provider as string,
          provenance: r.s_provenance as Provenance,
          published_at: (r.s_published_at as string) ?? null,
          retrieved_at: r.s_retrieved_at as string,
        })
      : null,
    acceptance: (r.acceptance as EvidenceAcceptance | null | undefined) ?? null,
    acceptanceReason: (r.acceptance_reason as string | null | undefined) ?? null,
    scope,
    // A stored research question is a note, not a quotation (decision 7): never shown as a source excerpt.
    ...(r.field === "question" ? { kind: "research_note" as const } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Routes and callability                                              */
/* ------------------------------------------------------------------ */

/** Is the account behind this facility marked do-not-contact? */
export function facilityDnc(db: DB, facilityId: string): boolean {
  const r = db
    .prepare(
      `SELECT MAX(COALESCE(o1.dnc,0), COALESCE(o2.dnc,0), COALESCE(o3.dnc,0)) AS dnc
       FROM facilities f
       LEFT JOIN organizations o1 ON o1.id = f.operator_org_id
       LEFT JOIN organizations o2 ON o2.id = f.brand_org_id
       LEFT JOIN organizations o3 ON o3.id = f.parent_org_id
       WHERE f.id = ?`,
    )
    .get(facilityId) as { dnc: number } | undefined;
  return !!r && Number(r.dnc) === 1;
}

/**
 * The records of one physical site (spec §3: "present one actionable facility with both evidence trails"): a canonical
 * facility plus every record linked to it as the same site; any other facility is a group of one. A linked record's
 * routes, contacts, call history, follow-ups and campaign memberships belong to the site, so the canonical record
 * reads and acts on all of them (each row keeps its own facility_id).
 */
export function siteGroupIds(db: DB, facilityId: string): string[] {
  const linked = db
    .prepare(`SELECT facility_id FROM facility_links WHERE canonical_facility_id = ? AND relation = 'same_site' ORDER BY created_at, facility_id`)
    .all(facilityId) as { facility_id: string }[];
  return [facilityId, ...linked.map((l) => l.facility_id).filter((id) => id !== facilityId)];
}

/**
 * siteGroupIds for many facilities, one statement per 500 ids: each requested id → the same list (itself, then the
 * records linked to it as the same site in created_at, facility_id order).
 */
export function siteGroupsOf(db: DB, facilityIds: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const ids = [...new Set(facilityIds)];
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const id of part) out.set(id, [id]);
    const linked = db
      .prepare(
        `SELECT facility_id, canonical_facility_id FROM facility_links WHERE canonical_facility_id IN (${inList(part.length)}) AND relation = 'same_site'
         ORDER BY created_at, facility_id`,
      )
      .all(...part) as { facility_id: string; canonical_facility_id: string }[];
    for (const l of linked) if (l.facility_id !== l.canonical_facility_id) out.get(l.canonical_facility_id)?.push(l.facility_id);
  }
  return out;
}

/** Canonical facility of each linked (same_site) record among `ids` (records that are not linked are absent). */
export function canonicalOf(db: DB, ids: string[]): Map<string, string> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return new Map();
  return new Map(
    (
      db
        .prepare(`SELECT facility_id, canonical_facility_id FROM facility_links WHERE relation = 'same_site' AND facility_id IN (${inList(uniq.length)})`)
        .all(...uniq) as { facility_id: string; canonical_facility_id: string }[]
    ).map((r) => [r.facility_id, r.canonical_facility_id]),
  );
}

/**
 * All routes for a facility (facility-level and contact routes), with phone + source info. A canonical facility also
 * lists the routes of the records linked to it as the same site (each route keeps its own facilityId).
 */
export function routeViews(db: DB, facilityId: string): RouteView[] {
  return routeViewsBySite(db, [facilityId]).get(facilityId) ?? [];
}

/**
 * routeViews for many facilities with three statements per 300 facilities (a revalidation pass or a list's counts read
 * hundreds of sites) instead of three or more per facility: the same site groups (siteGroupsOf = siteGroupIds),
 * do-not-contact rule (facilityDnc over the group) and route order (created_at, then rowid, across the group's records)
 * as one routeViews call per facility, which is this function with one id. Every requested id gets an entry (an empty
 * list when it has no routes).
 */
export function routeViewsBySite(db: DB, facilityIds: string[]): Map<string, RouteView[]> {
  const out = new Map<string, RouteView[]>();
  const ids = [...new Set(facilityIds)];
  // Chunked by requested facility, so each facility's whole site group is read by one ordered query.
  for (let i = 0; i < ids.length; i += 300) {
    const part = ids.slice(i, i + 300);
    const groups = siteGroupsOf(db, part);
    const members = [...new Set([...groups.values()].flat())];
    const dncRows = db
      .prepare(
        `SELECT f.id, MAX(COALESCE(o1.dnc,0), COALESCE(o2.dnc,0), COALESCE(o3.dnc,0)) AS dnc
         FROM facilities f
         LEFT JOIN organizations o1 ON o1.id = f.operator_org_id
         LEFT JOIN organizations o2 ON o2.id = f.brand_org_id
         LEFT JOIN organizations o3 ON o3.id = f.parent_org_id
         WHERE f.id IN (${inList(members.length)})`,
      )
      .all(...members) as { id: string; dnc: number }[];
    const dncIds = new Set(dncRows.filter((r) => Number(r.dnc) === 1).map((r) => r.id));
    const rows = db
      .prepare(
        `SELECT r.*, p.id AS p_id, p.e164 AS p_e164, p.display AS p_display, p.extension AS p_extension, p.kind AS p_kind,
                p.status AS p_status, p.source_date AS p_source_date, s.url AS source_url, e.status AS ev_status
         FROM contact_routes r
         LEFT JOIN phone_numbers p ON p.id = r.phone_id
         LEFT JOIN evidence e ON e.id = r.evidence_id
         LEFT JOIN sources s ON s.id = e.source_id
         WHERE r.facility_id IN (${inList(members.length)})
         ORDER BY r.created_at, r.rowid`,
      )
      .all(...members) as (RouteRow & Record<string, unknown>)[];
    const byFacility = new Map<string, (RouteRow & Record<string, unknown>)[]>();
    for (const r of rows) {
      const list = byFacility.get(r.facility_id);
      if (list) list.push(r);
      else byFacility.set(r.facility_id, [r]);
    }
    for (const id of part) {
      const group = groups.get(id) ?? [id];
      const dnc = group.some((g) => dncIds.has(g));
      // A group of one reads its own rows; a site group keeps the query's order across its records.
      let own: (RouteRow & Record<string, unknown>)[];
      if (group.length === 1) own = byFacility.get(id) ?? [];
      else {
        const inGroup = new Set(group);
        own = rows.filter((r) => inGroup.has(r.facility_id));
      }
      out.set(id, own.map((r) => routeView(r, dnc)));
    }
  }
  return out;
}

/** One route row (with its phone, source and evidence columns) as a RouteView; `dnc` = the site's account is do-not-contact. */
function routeView(r: RouteRow & Record<string, unknown>, dnc: boolean): RouteView {
  const phone: PhoneView | null = r.p_id
    ? phoneView({
        id: r.p_id as string,
        e164: r.p_e164 as string,
        display: r.p_display as string,
        extension: (r.p_extension as string) ?? null,
        kind: r.p_kind as PhoneKind,
        status: r.p_status as "active" | "disconnected",
        source_date: (r.p_source_date as string) ?? null,
      })
    : null;
  return {
    id: r.id,
    facilityId: r.facility_id,
    contactId: r.contact_id,
    routeType: r.route_type,
    label: r.label,
    phone,
    email: r.email,
    webUrl: r.web_url,
    status: r.status,
    retiredReason: r.retired_reason,
    retiredAt: r.retired_at,
    provenance: r.provenance,
    sourceDate: r.source_date ?? phone?.sourceDate ?? null,
    sourceUrl: (r.source_url as string) ?? null,
    callable: !dnc && r.status === "active" && !!phone && phone.status === "active",
    routeTypeOriginal: r.route_type_original ?? null,
    routeTypeReason: r.route_type_reason ?? null,
    basis: routeBasis(r.provenance, (r.ev_status as EvidenceStatus | null) ?? null),
  };
}

/**
 * Deterministic route ranking. Verified routes beat unverified ones: a real, published facility switchboard
 * outranks an unverified direct dial (e.g. an enrichment-only number nobody has confirmed).
 */
export function routeScore(r: RouteView, contactStatus: "active" | "left_company" | "retired" | null = "active"): number {
  if (!r.callable) return -1;
  if (contactStatus && contactStatus !== "active") return -1;
  // Enrichment-only numbers are unverified until the rep or a call confirms them (which re-saves them as call/manual).
  const verified = r.provenance !== "apollo";
  const base: Record<RouteType, number> = {
    direct_line: 100,
    referral: 95,
    facility_switchboard: 80,
    company_line: 70, // general/company number, site not stated: callable, ranked below a site switchboard
    corporate_office: 60,
    web_form: 0,
    email: 0,
  };
  let s = base[r.routeType] ?? 0;
  if (!verified) s -= 55; // unverified direct (100 -> 45) falls below a verified switchboard (80)
  if (r.provenance === "call" || r.provenance === "manual") s += 3;
  if (r.contactId) s += 2;
  return s;
}

/** Best callable route and a fallback (next callable route, else an email/web route). */
export function bestRoutes(
  routes: RouteView[],
  contactStatus: (contactId: string) => "active" | "left_company" | "retired" | null = () => "active",
): { best: RouteView | null; fallback: RouteView | null } {
  const callable = routes
    .map((r) => ({ r, s: routeScore(r, r.contactId ? contactStatus(r.contactId) : "active") }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (b.r.sourceDate ?? "").localeCompare(a.r.sourceDate ?? ""));
  const best = callable[0]?.r ?? null;
  // A different number = a different phone row (E.164 + extension); the main line and "main x214" are distinct.
  const nextCallable = callable.find((x) => x.r.id !== best?.id && x.r.phone?.id !== best?.phone?.id)?.r ?? null;
  const emailRoute = routes.find((r) => r.status === "active" && (r.email || r.webUrl)) ?? null;
  return { best, fallback: nextCallable ?? emailRoute };
}

export function routeLabel(r: RouteView): string {
  return r.label ?? ROUTE_TYPE_LABEL[r.routeType];
}

/* ------------------------------------------------------------------ */
/* Facility cards                                                      */
/* ------------------------------------------------------------------ */

export function facilityCards(db: DB, ids: string[]): Map<string, FacilityCard> {
  const out = new Map<string, FacilityCard>();
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return out;
  const rows = db
    .prepare(
      `SELECT f.*, op.name AS operator_name, br.name AS brand_name,
              MAX(COALESCE(op.dnc,0), COALESCE(br.dnc,0), COALESCE(pa.dnc,0)) AS any_dnc,
              COALESCE(NULLIF(f.crm_status,'unknown'), NULLIF(op.crm_status,'unknown'), NULLIF(br.crm_status,'unknown'), 'unknown') AS eff_crm,
              COALESCE(f.account_owner, op.account_owner, br.account_owner) AS eff_owner
       FROM facilities f
       LEFT JOIN organizations op ON op.id = f.operator_org_id
       LEFT JOIN organizations br ON br.id = f.brand_org_id
       LEFT JOIN organizations pa ON pa.id = f.parent_org_id
       WHERE f.id IN (${inList(uniq.length)})`,
    )
    .all(...uniq) as (FacilityRow & Record<string, unknown>)[];
  const links = db
    .prepare(
      `SELECT l.facility_id, l.canonical_facility_id, c.name AS c_name, c.display_name AS c_display
       FROM facility_links l JOIN facilities c ON c.id = l.canonical_facility_id
       WHERE l.relation = 'same_site' AND l.facility_id IN (${inList(uniq.length)})`,
    )
    .all(...uniq) as { facility_id: string; canonical_facility_id: string; c_name: string; c_display: string | null }[];
  const linkOf = new Map(links.map((l) => [l.facility_id, l]));
  const zoneName = zoneNamer(db);
  const routesOf = routeViewsBySite(db, rows.map((f) => f.id));
  for (const f of rows) {
    const routes = routesOf.get(f.id) ?? [];
    const { best } = bestRoutes(routes, (cid) => contactStatus(db, cid));
    const link = linkOf.get(f.id);
    const shown = facilityDisplayName(f);
    out.set(f.id, {
      id: f.id,
      name: shown,
      operatorName: (f.operator_name as string) ?? null,
      brandName: (f.brand_name as string) ?? null,
      addressLine: f.address_line,
      city: f.city,
      state: f.state,
      zip: f.zip,
      facilityType: f.facility_type,
      territoryStatus: f.territory_status,
      provenance: f.provenance,
      isDemo: Number(f.is_demo) === 1,
      crmStatus: f.eff_crm as CrmStatus,
      accountOwner: (f.eff_owner as string) ?? null,
      dnc: Number(f.any_dnc) === 1,
      leadStatus: f.lead_status,
      bestPhone: best?.phone ?? null,
      callable: !!best && Number(f.any_dnc) !== 1,
      reviewStatus: f.review_status ?? "eligible",
      reviewReasons: reviewReasons(f.review_reasons_json),
      originalName: shown !== f.name ? f.name : null,
      linkedTo: link ? { facilityId: link.canonical_facility_id, name: link.c_display || link.c_name } : null,
      identityBasis: f.identity_basis ?? null,
      territoryZone: f.territory_status === "inside" ? zoneName(f.territory_id, f.territory_zone) : null,
    });
  }
  return out;
}

/** Zone display name for a stored territory_zone (a zone name, or a zone id from older checks). */
function zoneNamer(db: DB): (territoryId: string | null, zone: string | null) => string | null {
  let cfgs: Map<string, TerritoryConfig> | null = null;
  return (territoryId, zone) => {
    if (!zone) return null;
    if (!cfgs) {
      cfgs = new Map(
        (db.prepare(`SELECT id, config_json FROM territories`).all() as { id: string; config_json: string }[]).map((t) => [
          t.id,
          parseJson<TerritoryConfig>(t.config_json, { id: t.id, name: "", state: "", zones: [], searchPlaces: [] }),
        ]),
      );
    }
    const pools = territoryId && cfgs.has(territoryId) ? [cfgs.get(territoryId)!] : [...cfgs.values()];
    for (const c of pools) {
      const z = (c.zones ?? []).find((x) => x.id === zone);
      if (z) return z.name;
    }
    return zone;
  };
}

/* ------------------------------------------------------------------ */
/* Saved-search counts (decision 4: distinct canonical facilities)     */
/* ------------------------------------------------------------------ */

export interface SearchCounts {
  /** Facility and result eligible, inside the territory, not do-not-contact. */
  eligible: number;
  /** Eligible with a callable route. */
  callable: number;
  /** Facility or result needs review (not counted as eligible). */
  review: number;
  /** Rows whose only basis failed validation (shown under "Removed by validation"). */
  removed: number;
}

/** Review codes that only say "same site as …": a linked row carries them on top of its own match reasons. */
const LINK_REASON_CODES = new Set(["linked_same_site", "same_site"]);

/** Reasons without the "same site as …" notes (for a linked record's context shown on its canonical facility). */
export function withoutLinkReasons(reasons: ReviewReason[]): ReviewReason[] {
  return reasons.filter((r) => !LINK_REASON_CODES.has(r.code));
}

/**
 * Status of a linked (same-site) result row whose canonical facility is NOT in the same search, so the row cannot fold
 * into the canonical row and is shown on its own (counted as the canonical facility). It carries the match's own
 * verdict: unsupported stays removed; a canonical facility under review, or any reason beyond "same site as …" (weak
 * evidence, a rep's hold), holds it for review; otherwise eligible.
 */
export function carriedLinkedStatus(
  resultStatus: string | null | undefined,
  resultReasonsJson: string | null | undefined,
  canonicalStatus: string | null | undefined,
): Exclude<ResultReviewStatus, "linked"> {
  if (resultStatus === "unsupported") return "unsupported";
  if (resultStatus === "needs_review" || canonicalStatus === "needs_review") return "needs_review";
  return reviewReasons(resultReasonsJson).some((r) => !LINK_REASON_CODES.has(r.code)) ? "needs_review" : "eligible";
}

/** Per saved search: the distinct canonical facilities in each bucket (a facility counts in one bucket only). */
export interface SearchFacilitySets {
  eligible: Set<string>;
  /** Eligible facilities with a callable route. */
  callable: Set<string>;
  review: Set<string>;
  removed: Set<string>;
}

/**
 * The facility sets behind the saved-search counts, keyed by distinct canonical facility: a linked duplicate is never
 * counted twice (its row is shown on the canonical facility; when the canonical facility is not in the search, the
 * linked row counts as the canonical facility with its carried status), and a facility counts in one bucket only
 * (eligible > review > removed). Eligible = the row is eligible, the facility is inside the territory and not
 * do-not-contact. Shared by searchCounts, the Calls start view and the campaign planner.
 */
export function searchFacilitySets(db: DB, searchIds: string[]): Map<string, SearchFacilitySets> {
  const out = new Map<string, SearchFacilitySets>();
  const uniq = [...new Set(searchIds.filter(Boolean))];
  for (const id of uniq) out.set(id, { eligible: new Set(), callable: new Set(), review: new Set(), removed: new Set() });
  if (!uniq.length) return out;
  const rows = db
    .prepare(
      `SELECT r.saved_search_id, r.facility_id, r.review_status AS r_status, r.review_reasons_json AS r_reasons, f.review_status AS f_status,
              f.review_reasons_json AS f_reasons
       FROM search_results r JOIN facilities f ON f.id = r.facility_id
       WHERE r.saved_search_id IN (${inList(uniq.length)})`,
    )
    .all(...uniq) as { saved_search_id: string; facility_id: string; r_status: string | null; r_reasons: string | null; f_status: string | null; f_reasons: string | null }[];
  if (!rows.length) return out;
  const fids = [...new Set(rows.map((r) => r.facility_id))];
  const canon = new Map(
    (
      db
        .prepare(`SELECT facility_id, canonical_facility_id FROM facility_links WHERE relation = 'same_site' AND facility_id IN (${inList(fids.length)})`)
        .all(...fids) as { facility_id: string; canonical_facility_id: string }[]
    ).map((r) => [r.facility_id, r.canonical_facility_id]),
  );
  const cards = facilityCards(db, [...fids, ...canon.values()]);
  const present = new Map<string, Set<string>>();
  for (const r of rows) {
    const p = present.get(r.saved_search_id) ?? new Set<string>();
    p.add(r.facility_id);
    present.set(r.saved_search_id, p);
  }
  for (const r of rows) {
    const s = out.get(r.saved_search_id)!;
    const canonicalId = canon.get(r.facility_id) ?? null;
    const key = canonicalId ?? r.facility_id;
    let status: ResultReviewStatus = effectiveResultStatus(r.r_status, r.f_status, r.f_reasons);
    if (status === "linked") {
      // Shown on the canonical facility's row in this search; otherwise the row stands for the canonical facility.
      if (!canonicalId || present.get(r.saved_search_id)!.has(canonicalId)) continue;
      status = carriedLinkedStatus(r.r_status, r.r_reasons, cards.get(canonicalId)?.reviewStatus ?? null);
    }
    const card = cards.get(key);
    if (status === "unsupported") s.removed.add(key);
    else if (status === "needs_review") s.review.add(key);
    else if (card && card.territoryStatus === "inside" && !card.dnc) s.eligible.add(key);
  }
  for (const s of out.values()) {
    for (const k of [...s.review]) if (s.eligible.has(k)) s.review.delete(k);
    for (const k of [...s.removed]) if (s.eligible.has(k) || s.review.has(k)) s.removed.delete(k);
    // Callable: an eligible facility with a callable phone route (company_line counts; DNC never does).
    for (const k of s.eligible) if (cards.get(k)?.callable) s.callable.add(k);
  }
  return out;
}

/** Eligible canonical facility ids per saved search (same rule as the counts). */
export function searchEligibleSets(db: DB, searchIds: string[]): Map<string, Set<string>> {
  return new Map([...searchFacilitySets(db, searchIds)].map(([id, s]) => [id, s.eligible]));
}

/**
 * Counts per saved search, keyed by distinct canonical facility (searchFacilitySets): a linked duplicate is never
 * counted twice, and a facility counts in one bucket only (eligible > review > removed).
 */
export function searchCounts(db: DB, searchIds: string[]): Map<string, SearchCounts> {
  const out = new Map<string, SearchCounts>();
  for (const [id, s] of searchFacilitySets(db, searchIds)) {
    out.set(id, { eligible: s.eligible.size, callable: s.callable.size, review: s.review.size, removed: s.removed.size });
  }
  return out;
}

export function facilityCard(db: DB, id: string): FacilityCard | null {
  return facilityCards(db, [id]).get(id) ?? null;
}

export function contactStatus(db: DB, contactId: string): "active" | "left_company" | "retired" | null {
  const r = db.prepare(`SELECT status FROM contacts WHERE id = ?`).get(contactId) as { status: "active" | "left_company" | "retired" } | undefined;
  return r?.status ?? null;
}

/* ------------------------------------------------------------------ */
/* Follow-ups                                                          */
/* ------------------------------------------------------------------ */

/**
 * Follow-up views for facilities (or all when ids is null). `isDue` = open and due_at <= now.
 * Prior notes come from the activity that created the follow-up; referrer from its referral.
 */
export function followUpViews(
  db: DB,
  opts: { facilityIds?: string[] | null; status?: "open" | "due" | "all"; now: Date },
): FollowUpView[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.facilityIds) {
    const uniq = [...new Set(opts.facilityIds.filter(Boolean))];
    if (!uniq.length) return [];
    where.push(`fu.facility_id IN (${inList(uniq.length)})`);
    params.push(...uniq);
  }
  const nowIsoStr = opts.now.toISOString();
  if (opts.status === "open") where.push(`fu.status = 'open'`);
  if (opts.status === "due") {
    where.push(`fu.status = 'open' AND fu.due_at <= ?`);
    params.push(nowIsoStr);
  }
  const rows = db
    .prepare(
      `SELECT fu.*, COALESCE(f.display_name, f.name) AS facility_name,
              c.full_name AS c_name, c.title AS c_title, c.target_role AS c_role,
              a.notes AS a_notes, a.learned AS a_learned,
              r.referrer_text AS r_referrer, rc.full_name AS r_referrer_name
       FROM follow_ups fu
       JOIN facilities f ON f.id = fu.facility_id
       LEFT JOIN contacts c ON c.id = fu.contact_id
       LEFT JOIN call_activities a ON a.id = fu.activity_id
       LEFT JOIN referrals r ON r.id = fu.referral_id
       LEFT JOIN contacts rc ON rc.id = r.referrer_contact_id
       ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY fu.due_at ASC`,
    )
    .all(...params) as Record<string, unknown>[];
  return rows.map((r) => {
    const contactLabel = r.c_name
      ? [r.c_name, r.c_title].filter(Boolean).join(" — ")
      : ((r.c_role as string) ?? (r.c_title as string) ?? null);
    const prior = [r.a_notes, r.a_learned].filter((x) => typeof x === "string" && x.trim()).join(" · ");
    return {
      id: r.id as string,
      facilityId: r.facility_id as string,
      facilityName: r.facility_name as string,
      contactId: (r.contact_id as string) ?? null,
      contactLabel: (contactLabel as string) ?? null,
      kind: r.kind as FollowUpView["kind"],
      dueAt: r.due_at as string,
      dueTimezone: r.due_timezone as string,
      dueLocal: r.due_local as string,
      windowNote: (r.window_note as string) ?? null,
      owner: r.owner as string,
      action: r.action as string,
      status: r.status as FollowUpView["status"],
      attempts: Number(r.attempts ?? 0),
      isDue: r.status === "open" && (r.due_at as string) <= nowIsoStr,
      priorNotes: prior || null,
      referrer: ((r.r_referrer_name as string) || (r.r_referrer as string)) ?? null,
      createdAt: r.created_at as string,
    };
  });
}

export function getFacilityRow(db: DB, id: string): FacilityRow | null {
  return (db.prepare(`SELECT * FROM facilities WHERE id = ?`).get(id) as FacilityRow | undefined) ?? null;
}
