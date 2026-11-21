/**
 * Content passes of the credibility review (docs/audit/IMPLEMENTATION_PLAN.md, U1 §3.2). The orchestrator
 * (revalidate.ts) calls them in this order:
 *   evidence → (identity, duplicates) → contacts & routes → search results & counts → briefs.
 *
 * Every pass is a pure function of (stored records, CREDIBILITY_RULES_VERSION, review_decisions): it writes only the
 * review columns added by migration 3 (plus contact_routes.route_type with route_type_original set once, the
 * search_results match fields, and brief content_json with the previous content written to audit_log), updates a
 * row only when a value differs, and returns the number of rows it changed. A second run with nothing new returns 0.
 *
 * Never changed: ids, quotes, sources, evidence status, facility names, contact names, route status / retired fields,
 * DNC, CRM status, lead status, campaign members, calls, callbacks, notes, handoffs, imports. Rep decisions
 * (review_decisions) always win over the rules; rep- and call-confirmed data is never downgraded.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { CompanyResearchInput, DiscoveryCriteria, DiscoveryInput, FacilityType, MatchKind, Provenance, ResultReviewStatus, ReviewReason, RouteType } from "../types";
import type { AskFor, EvidenceView, RouteView } from "../api-types";
import { FACILITY_TYPE_LABEL, ROUTE_TYPE_LABEL } from "../types";
import {
  evidenceBySubject,
  evidenceForSubjects,
  facilityDisplayName,
  getFacilityRow,
  repRejectedFacility,
  routeViews,
  routeViewsBySite,
  searchCounts as readSearchCounts,
  type FacilityRow,
} from "../read";
import { audit } from "../repo";
import {
  buildBrief,
  collectOperatingFacts,
  describeFact,
  facilityTagRows,
  routeDateClause,
  routeSourceDatesById,
  tagStrength,
  type OperatingFact,
  type RouteSourceDates,
  type TagRow,
} from "../research/brief";
import { askForPhrase, nextActionLine, siteNoun, sitePhrase } from "../callprep";
// Who to ask for on a route is the call prep's rule (one source; prep.ts reads this module's helpers only inside functions).
import { callRouteFor, siteContactsBySite } from "../calls/prep";
import { latestBriefs, type BriefRef, type ContactRow } from "../calls/common";
import { identityQuestion } from "../talktrack";
import { matchReasonFor, prepareCriteria, sharedWorkflowFor, universalOnly, type PreparedCriteria } from "../research/matching";
import { factOrgIds, resolveOrgSet } from "../research/orgset";
import { matchTaxonomy } from "../research/taxonomy";
import { writeBriefReferences } from "../research/references";
import { isoDate } from "../util/time";
import { FACILITY_NOUN, fullAddress, isVerified, listText, lowerFirst, singularPhrase, uniqCI, urlDomain } from "../research/researchUtil";
import { EvidenceJudge, OPERATING_FIELDS, STORED_EVIDENCE_SQL, siteRowScopeOverride, type StoredEvidenceRow } from "./evidence";
import { checkContactName } from "./contacts";
import { RouteFactsLookup, STORED_ROUTE_SQL, classifyRouteType, routeDecisions, storedRouteFacts, type StoredRouteRow } from "./routes";
import { classifyStoredResult, dedupeReasons } from "./classify";
import { IDENTITY_REVIEW_CODES } from "../client/vocabulary";

export interface PassScope {
  /** Limit to these facilities (and their evidence, contacts, routes); null/undefined = whole workspace. */
  facilityIds?: string[] | null;
  /** Limit to these saved searches; null/undefined = all. */
  savedSearchIds?: string[] | null;
  /** Limit to these briefs; null/undefined = all. */
  briefIds?: string[] | null;
  /** Limit organization-level evidence and contacts to these organizations (in addition to the facilities' own orgs). */
  orgIds?: string[] | null;
  now: Date;
}

function ph(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

function uniq(ids: (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter((x): x is string => !!x))];
}

/**
 * Operator / brand / parent orgs of the scoped facilities, the organizations behind the scoped briefs (the brief's
 * org set: a brief without a selected site still states company facts), plus scope.orgIds.
 */
function scopedOrgIds(db: DB, scope: PassScope): string[] | null {
  if (!scope.facilityIds && !scope.orgIds && !scope.briefIds) return null;
  const out = new Set<string>(scope.orgIds ?? []);
  const briefIds = uniq(scope.briefIds ?? []);
  if (briefIds.length) {
    const briefs = db.prepare(`SELECT org_id, run_id FROM briefs WHERE id IN (${ph(briefIds.length)})`).all(...briefIds) as { org_id: string | null; run_id: string | null }[];
    for (const b of briefs) {
      if (!b.org_id) continue;
      out.add(b.org_id);
      for (const id of resolveOrgSet(db, b.org_id, runInput<CompanyResearchInput>(db, b.run_id)?.hints?.relatedNames ?? []).ids) out.add(id);
    }
  }
  const ids = uniq(scope.facilityIds ?? []);
  if (ids.length) {
    const rows = db
      .prepare(`SELECT operator_org_id, brand_org_id, parent_org_id FROM facilities WHERE id IN (${ph(ids.length)})`)
      .all(...ids) as { operator_org_id: string | null; brand_org_id: string | null; parent_org_id: string | null }[];
    for (const r of rows) for (const id of [r.operator_org_id, r.brand_org_id, r.parent_org_id]) if (id) out.add(id);
  }
  return [...out];
}

/* ------------------------------------------------------------------ */
/* 1. Evidence acceptance                                              */
/* ------------------------------------------------------------------ */

/**
 * evidence.acceptance / acceptance_reason / scope_override for operating fields (product, work_step, pack_format, process,
 * facility_type). `opts.displayNames` are the facility display names the identity pass is about to write (see
 * EvidenceJudge), so a name a rep chose or the page resolved counts as a business name in this same run.
 */
export function revalidateEvidence(db: DB, scope: PassScope, opts: { displayNames?: Map<string, string | null> } = {}): number {
  const fields = [...OPERATING_FIELDS];
  const where = [`e.field IN (${ph(fields.length)})`];
  const params: unknown[] = [...fields];
  if (scope.facilityIds || scope.orgIds || scope.briefIds) {
    const facIds = uniq(scope.facilityIds ?? []);
    const orgIds = scopedOrgIds(db, scope) ?? [];
    const parts: string[] = [];
    if (facIds.length) {
      parts.push(`(e.subject_type = 'facility' AND e.subject_id IN (${ph(facIds.length)}))`);
      params.push(...facIds);
    }
    if (orgIds.length) {
      parts.push(`(e.subject_type = 'organization' AND e.subject_id IN (${ph(orgIds.length)}))`);
      params.push(...orgIds);
    }
    if (!parts.length) return 0;
    where.push(`(${parts.join(" OR ")})`);
  }
  const rows = db.prepare(`${STORED_EVIDENCE_SQL} WHERE ${where.join(" AND ")} ORDER BY e.created_at, e.id`).all(...params) as StoredEvidenceRow[];
  const judge = new EvidenceJudge(db, { displayNames: opts.displayNames });
  const upd = db.prepare(`UPDATE evidence SET acceptance = ?, acceptance_reason = ?, scope_override = ? WHERE id = ?`);
  const updScope = db.prepare(`UPDATE evidence SET scope_override = ? WHERE id = ?`);
  const sites = siteAddressLookup(db);
  // The judge's own-domain lookups and the sites' addresses for every row, read in bulk (each is otherwise a statement
  // per site: a round trip each on Turso). The same values; nothing below writes facilities, organizations or sources.
  const facilitySubjects = rows.filter((r) => r.subject_type === "facility").map((r) => r.subject_id);
  judge.preloadOwnDomains(facilitySubjects, rows.filter((r) => r.subject_type === "organization").map((r) => r.subject_id));
  sites.preload(facilitySubjects);
  let n = 0;
  db.transaction(() => {
    for (const r of rows) {
      const j = judge.judgeRow(r);
      const scopeOverride =
        r.subject_type === "facility" ? siteRowScopeOverride({ ...r, companyScope: j.companyScope }, sites.get(r.subject_id)) : j.companyScope ? "company" : null;
      if (r.acceptance === j.acceptance && r.acceptance_reason === j.reason && (r.scope_override ?? null) === scopeOverride) continue;
      upd.run(j.acceptance, j.reason, scopeOverride, r.id);
      n++;
    }
    // Every other row stored on a site (address, phone, operator, capability, …): only its scope. A network-wide
    // statement, a copyright footer, or an address that is not this site's never reads "This site".
    const outside = siteRowsOutsideOperating(db, scope);
    sites.preload(outside.map((r) => r.subject_id));
    for (const r of outside) {
      const scopeOverride = siteRowScopeOverride(r, sites.get(r.subject_id));
      if ((r.scope_override ?? null) === scopeOverride) continue;
      updScope.run(scopeOverride, r.id);
      n++;
    }
  }).immediate();
  return n;
}

type SiteAddress = { addressLine: string | null; city: string | null; zip: string | null };

/**
 * Facility address lookup (cached per pass) for the "address of another site" rule. `preload` reads many sites in one
 * statement per 500 (a full pass looks up every site); `get` reads a site it has not seen on its own.
 */
function siteAddressLookup(db: DB): { get: (id: string) => SiteAddress | null; preload: (ids: string[]) => void } {
  const cache = new Map<string, SiteAddress | null>();
  const toAddress = (f: { address_line: string | null; city: string | null; zip: string | null } | undefined): SiteAddress | null =>
    f ? { addressLine: f.address_line, city: f.city, zip: f.zip } : null;
  return {
    get: (id) => {
      if (cache.has(id)) return cache.get(id) ?? null;
      const v = toAddress(db.prepare(`SELECT address_line, city, zip FROM facilities WHERE id = ?`).get(id) as { address_line: string | null; city: string | null; zip: string | null } | undefined);
      cache.set(id, v);
      return v;
    },
    preload: (ids) => {
      const missing = uniq(ids).filter((id) => !cache.has(id));
      for (let i = 0; i < missing.length; i += 500) {
        const part = missing.slice(i, i + 500);
        const rows = db.prepare(`SELECT id, address_line, city, zip FROM facilities WHERE id IN (${ph(part.length)})`).all(...part) as {
          id: string;
          address_line: string | null;
          city: string | null;
          zip: string | null;
        }[];
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (const id of part) cache.set(id, toAddress(byId.get(id)));
      }
    },
  };
}

/** Non-operating evidence rows stored on facilities (scoped like the acceptance pass). */
function siteRowsOutsideOperating(db: DB, scope: PassScope): StoredEvidenceRow[] {
  const fields = [...OPERATING_FIELDS];
  const where = [`e.subject_type = 'facility'`, `e.field NOT IN (${ph(fields.length)})`];
  const params: unknown[] = [...fields];
  if (scope.facilityIds || scope.orgIds || scope.briefIds) {
    const facIds = uniq(scope.facilityIds ?? []);
    if (!facIds.length) return [];
    where.push(`e.subject_id IN (${ph(facIds.length)})`);
    params.push(...facIds);
  }
  return db.prepare(`${STORED_EVIDENCE_SQL} WHERE ${where.join(" AND ")} ORDER BY e.created_at, e.id`).all(...params) as StoredEvidenceRow[];
}

/* ------------------------------------------------------------------ */
/* 2. Contacts and routes                                              */
/* ------------------------------------------------------------------ */

interface ContactReviewRow {
  id: string;
  full_name: string | null;
  title: string | null;
  target_role: string | null;
  provenance: Provenance;
  name_status: string | null;
  suggested_name: string | null;
  name_review_reason: string | null;
  ev_status: string | null;
  ev_quote: string | null;
  f_city: string | null;
}

function contactDecisions(db: DB): Map<string, { decision: string; name: string | null }> {
  const out = new Map<string, { decision: string; name: string | null }>();
  const rows = db
    .prepare(`SELECT subject_key, decision, value_json FROM review_decisions WHERE subject_type = 'contact' AND decision IN ('confirm', 'reject', 'rename') ORDER BY decided_at, id`)
    .all() as { subject_key: string; decision: string; value_json: string | null }[];
  for (const r of rows) {
    let name: string | null = null;
    if (r.value_json) {
      try {
        const v = JSON.parse(r.value_json) as Record<string, unknown> | string;
        const n = typeof v === "string" ? v : (v.name ?? v.fullName ?? v.value);
        if (typeof n === "string" && n.trim()) name = n.trim();
      } catch {
        name = null;
      }
    }
    out.set(r.subject_key, { decision: r.decision, name });
  }
  return out;
}

/** contacts.name_status / suggested_name / name_review_reason; contact_routes.route_type (+ route_type_original, route_type_reason). */
export function revalidateContactsAndRoutes(db: DB, scope: PassScope): number {
  let n = 0;
  /* contacts */
  const cWhere: string[] = [];
  const cParams: unknown[] = [];
  if (scope.facilityIds || scope.orgIds || scope.briefIds) {
    const facIds = uniq(scope.facilityIds ?? []);
    const orgIds = scopedOrgIds(db, scope) ?? [];
    const parts: string[] = [];
    if (facIds.length) {
      parts.push(`c.facility_id IN (${ph(facIds.length)})`);
      cParams.push(...facIds);
    }
    if (orgIds.length) {
      parts.push(`(c.facility_id IS NULL AND c.org_id IN (${ph(orgIds.length)}))`);
      cParams.push(...orgIds);
    }
    cWhere.push(parts.length ? `(${parts.join(" OR ")})` : "0");
  }
  const contacts = db
    .prepare(
      `SELECT c.id, c.full_name, c.title, c.target_role, c.provenance, c.name_status, c.suggested_name, c.name_review_reason,
              e.status AS ev_status, e.quote AS ev_quote, f.city AS f_city
       FROM contacts c LEFT JOIN evidence e ON e.id = c.evidence_id LEFT JOIN facilities f ON f.id = c.facility_id
       ${cWhere.length ? `WHERE ${cWhere.join(" AND ")}` : ""} ORDER BY c.created_at, c.id`,
    )
    .all(...cParams) as ContactReviewRow[];
  const decisions = contactDecisions(db);
  const updContact = db.prepare(`UPDATE contacts SET name_status = ?, suggested_name = ?, name_review_reason = ? WHERE id = ?`);

  /* routes */
  const rWhere: string[] = ["r.phone_id IS NOT NULL"];
  const rParams: unknown[] = [];
  if (scope.facilityIds) {
    const facIds = uniq(scope.facilityIds);
    rWhere.push(facIds.length ? `r.facility_id IN (${ph(facIds.length)})` : "0");
    rParams.push(...facIds);
  }
  const routes = db.prepare(`${STORED_ROUTE_SQL} WHERE ${rWhere.join(" AND ")} ORDER BY r.created_at, r.id`).all(...rParams) as StoredRouteRow[];
  // What each route's facts read (its organizations' domains, its source's address rows), for every route at once.
  const routeFacts = new RouteFactsLookup(db, routes);
  const rDecisions = routeDecisions(db);
  const updRouteType = db.prepare(`UPDATE contact_routes SET route_type = ?, route_type_original = COALESCE(route_type_original, ?), route_type_reason = ? WHERE id = ?`);
  const updRouteReason = db.prepare(`UPDATE contact_routes SET route_type_reason = ? WHERE id = ?`);

  db.transaction(() => {
    for (const c of contacts) {
      const d = decisions.get(c.id);
      let status: string;
      let suggested: string | null;
      let reason: string | null;
      if (d?.decision === "reject") {
        status = "rejected";
        suggested = null;
        reason = "Rejected by a rep";
      } else if (d?.decision === "rename" && d.name) {
        status = "ok";
        suggested = d.name;
        reason = "Name set by a rep";
      } else if (d?.decision === "confirm") {
        status = c.full_name && c.full_name.trim().split(/\s+/).length === 1 ? "first_name_only" : c.full_name ? "ok" : "role_only";
        suggested = null;
        reason = "Confirmed by a rep";
      } else {
        const chk = checkContactName({
          fullName: c.full_name,
          title: c.title,
          targetRole: c.target_role,
          provenance: c.provenance,
          evidenceStatus: c.ev_status,
          quote: c.ev_quote,
          facilityCity: c.f_city,
        });
        status = chk.status;
        suggested = chk.suggestedName;
        reason = chk.reason;
      }
      if (c.name_status === status && (c.suggested_name ?? null) === suggested && (c.name_review_reason ?? null) === reason) continue;
      updContact.run(status, suggested, reason, c.id);
      n++;
    }
    for (const r of routes) {
      const d = rDecisions.get(r.id);
      if (d?.decision === "confirm") continue;
      let verdict: { routeType: RouteType; reason: string } | null;
      if (d?.decision === "retype" && d.routeType && d.routeType in ROUTE_TYPE_LABEL) verdict = { routeType: d.routeType, reason: "Set by a rep" };
      else verdict = classifyRouteType(storedRouteFacts(db, r, routeFacts));
      if (!verdict) continue;
      if (verdict.routeType !== r.route_type) {
        updRouteType.run(verdict.routeType, r.route_type, verdict.reason, r.id);
        n++;
      } else if ((r.route_type_reason ?? null) !== verdict.reason) {
        updRouteReason.run(verdict.reason, r.id);
        n++;
      }
    }
    n += repairConfirmationDates(db, scope);
  }).immediate();
  return n;
}

/**
 * Repair (repeatable) of rep- and call-confirmed route / phone source_date written as the UTC day of the confirmation
 * (before dates were taken in the workspace zone): a call logged at 7:30 PM Pacific on Nov 19 was stored as
 * "2026-11-20". Only a value equal to the UTC day of its own confirmation time, where the workspace day differs, is
 * rewritten; after the repair the condition no longer holds, so a second run changes nothing. Published routes keep
 * their source's date.
 */
export function repairConfirmationDates(db: DB, scope: Pick<PassScope, "facilityIds">): number {
  const facIds = scope.facilityIds ? uniq(scope.facilityIds) : null;
  if (facIds && !facIds.length) return 0;
  const inScope = facIds ? ` AND r.facility_id IN (${ph(facIds.length)})` : "";
  const routes = db
    .prepare(
      `SELECT r.id, r.source_date, COALESCE(CASE WHEN e.provenance IN ('call','manual') THEN e.observed_at END, r.created_at) AS at
       FROM contact_routes r LEFT JOIN evidence e ON e.id = r.evidence_id
       WHERE r.provenance IN ('call','manual') AND r.source_date IS NOT NULL${inScope}`,
    )
    .all(...(facIds ?? [])) as { id: string; source_date: string; at: string | null }[];
  const phones = db
    .prepare(
      `SELECT p.id, p.source_date, COALESCE(CASE WHEN e.provenance IN ('call','manual') THEN e.observed_at END, p.created_at) AS at
       FROM phone_numbers p LEFT JOIN evidence e ON e.id = p.evidence_id
       WHERE p.provenance IN ('call','manual') AND p.source_date IS NOT NULL${facIds ? ` AND p.facility_id IN (${ph(facIds.length)})` : ""}`,
    )
    .all(...(facIds ?? [])) as { id: string; source_date: string; at: string | null }[];
  const fixed = (row: { source_date: string; at: string | null }): string | null => {
    if (!row.at || !/T\d{2}:/.test(row.at)) return null;
    const d = new Date(row.at);
    if (Number.isNaN(d.getTime())) return null;
    const utcDay = d.toISOString().slice(0, 10);
    const zoneDay = isoDate(d);
    return row.source_date === utcDay && zoneDay !== utcDay ? zoneDay : null;
  };
  const updRoute = db.prepare(`UPDATE contact_routes SET source_date = ? WHERE id = ?`);
  const updPhone = db.prepare(`UPDATE phone_numbers SET source_date = ? WHERE id = ?`);
  let n = 0;
  for (const r of routes) {
    const v = fixed(r);
    if (v) n += updRoute.run(v, r.id).changes;
  }
  for (const p of phones) {
    const v = fixed(p);
    if (v) n += updPhone.run(v, p.id).changes;
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* 3. Search results and counts                                        */
/* ------------------------------------------------------------------ */

interface SearchRow {
  id: string;
  run_id: string | null;
  input_kind: string;
  query_text: string;
  reference_brief_id: string | null;
  reference_org_id: string | null;
  criteria_json: string;
  eligible_count: number | null;
  review_count: number | null;
  removed_count: number | null;
  callable_count: number | null;
}

interface ResultRow {
  id: string;
  saved_search_id: string;
  facility_id: string;
  match_kind: MatchKind;
  match_reason: string;
  shared_workflow: string | null;
  next_action: string | null;
  review_status: ResultReviewStatus;
  review_reasons_json: string;
  original_json: string | null;
}

interface FacilityReview {
  status: "eligible" | "needs_review" | "linked";
  /** A rep rejected this facility (review reason rep_rejected). */
  repRejected: boolean;
  reasons: ReviewReason[];
  canonical: string | null;
  displayName: string | null;
}

function facilityReview(db: DB, f: FacilityRow & { review_status?: string; review_reasons_json?: string; display_name?: string | null }): FacilityReview {
  const status = (f.review_status === "needs_review" || f.review_status === "linked" ? f.review_status : "eligible") as FacilityReview["status"];
  const reasons = parseJson<ReviewReason[]>(f.review_reasons_json ?? null, []);
  let canonical: string | null = null;
  if (status === "linked") {
    const l = db
      .prepare(`SELECT canonical_facility_id FROM facility_links WHERE facility_id = ? AND relation = 'same_site' ORDER BY updated_at DESC, id LIMIT 1`)
      .get(f.id) as { canonical_facility_id: string } | undefined;
    canonical = l?.canonical_facility_id ?? null;
  }
  return { status, reasons, canonical, displayName: f.display_name ?? null, repRejected: repRejectedFacility(f.review_reasons_json ?? null) };
}

interface RefContext {
  pc: PreparedCriteria;
  pcAll: PreparedCriteria;
  dropped: string[];
  /** The stored criteria with the dropped terms removed (what the review matches on). */
  productTerms: string[];
  workSteps: string[];
  /** The reference's accepted facts, and every verified fact (accepted or not), when the search has a reference. */
  facts: OperatingFact[] | null;
  allFacts: OperatingFact[] | null;
}

function orgName(db: DB, id: string | null | undefined): string | null {
  if (!id) return null;
  return (db.prepare(`SELECT name FROM organizations WHERE id = ?`).get(id) as { name: string } | undefined)?.name ?? null;
}

function runInput<T>(db: DB, runId: string | null): T | null {
  if (!runId) return null;
  const r = db.prepare(`SELECT input_json FROM runs WHERE id = ?`).get(runId) as { input_json: string } | undefined;
  return r ? parseJson<T | null>(r.input_json, null) : null;
}

/** Reference facts in the order the request names them, then the rest (same order as discovery's criteria). */
function requestOrder(refProducts: string[], hinted: string[]): string[] {
  const hintKeys = hinted.map((h) => h.toLowerCase());
  const named = hintKeys.filter((h) => refProducts.some((p) => p.toLowerCase() === h));
  return uniqCI([...named, ...refProducts]);
}

/**
 * Criteria rebuilt from the reference's ACCEPTED facts plus the rep's request (batch hints and query-text terms
 * always stay). A term the reference only supported with weak or rejected evidence is dropped. Null for the saved
 * public-records list (not a comparison).
 */
function referenceContext(db: DB, judge: EvidenceJudge, s: SearchRow): RefContext | null {
  if (s.input_kind === "saved_records") return null;
  const crit = parseJson<DiscoveryCriteria | null>(s.criteria_json, null);
  // Criteria without term lists (an empty "{}") compare nothing: identity, duplicate and route rules only, as for an
  // unreadable criteria row.
  if (!crit || !Array.isArray(crit.productTerms) || !Array.isArray(crit.workSteps)) return null;
  const input = runInput<DiscoveryInput>(db, s.run_id);
  const hint = input?.criteriaHint ?? {};
  const hintProducts = (hint.productTerms ?? []).map((x) => x.toLowerCase());
  const hintSteps = (hint.workSteps ?? []).map((x) => x.toLowerCase());
  const queryTerms = input?.query ? matchTaxonomy(input.query).map((t) => t.value) : [];

  let facilityIds: string[] = [];
  let orgId: string | null = null;
  let hintNames: string[] = [];
  const brief = s.reference_brief_id
    ? (db.prepare(`SELECT org_id, facility_id, candidates_json, run_id FROM briefs WHERE id = ?`).get(s.reference_brief_id) as
        | { org_id: string | null; facility_id: string | null; candidates_json: string | null; run_id: string | null }
        | undefined)
    : undefined;
  if (brief?.org_id) {
    orgId = brief.org_id;
    hintNames = runInput<CompanyResearchInput>(db, brief.run_id)?.hints?.relatedNames ?? [];
    facilityIds = brief.facility_id ? [brief.facility_id] : parseJson<string[]>(brief.candidates_json, []);
  } else if (s.reference_org_id) {
    orgId = s.reference_org_id;
  }
  let facts: OperatingFact[] = [];
  let allFacts: OperatingFact[] = [];
  let refFacilityId: string | null = null;
  if (orgId) {
    const set = resolveOrgSet(db, orgId, hintNames);
    if (!facilityIds.length && !brief) {
      const ids = set.factIds;
      facilityIds = ids.length
        ? (
            db
              .prepare(
                `SELECT id FROM facilities WHERE (operator_org_id IN (${ph(ids.length)}) OR brand_org_id IN (${ph(ids.length)}) OR parent_org_id IN (${ph(ids.length)})) AND provenance != 'fixture' ORDER BY created_at, id`,
              )
              .all(...ids, ...ids, ...ids) as { id: string }[]
          ).map((r) => r.id)
        : [];
    }
    const orgIds = factOrgIds(db, set, facilityIds, orgId);
    facts = collectOperatingFacts(db, { facilityIds, orgIds }, { judge });
    allFacts = collectOperatingFacts(db, { facilityIds, orgIds }, { judge, includeUnaccepted: true });
    refFacilityId = facilityIds.length === 1 ? facilityIds[0] : (brief?.facility_id ?? null);
  }
  const hasReference = !!orgId;
  const keep = (term: string, kinds: string[]) =>
    !hasReference ||
    hintProducts.includes(term) ||
    hintSteps.includes(term) ||
    queryTerms.includes(term) ||
    facts.some((f) => kinds.includes(f.kind) && f.value === term);
  const productTerms = crit.productTerms.filter((p) => keep(p.toLowerCase(), ["product"]));
  const workSteps = crit.workSteps.filter((w) => keep(w.toLowerCase(), ["work_step", "pack_format", "process"]));
  const dropped = [...crit.productTerms.filter((p) => !productTerms.includes(p)), ...crit.workSteps.filter((w) => !workSteps.includes(w))].map((x) => x.toLowerCase());

  const refProducts = requestOrder(uniqCI(facts.filter((f) => f.kind === "product").map((f) => f.value)), hint.productTerms ?? []);
  const refProductsAll = requestOrder(uniqCI(allFacts.filter((f) => f.kind === "product").map((f) => f.value)), hint.productTerms ?? []);
  const refFacility = refFacilityId ? getFacilityRow(db, refFacilityId) : null;
  const refName = orgId ? (orgName(db, refFacility?.brand_org_id ?? null) ?? orgName(db, orgId)) : null;
  // Name the reference site only when an accepted fact is stated for that site.
  const siteFacts = facts.filter((f) => f.scope === "site" && f.kind !== "facility_type");
  const labelProduct = refProducts.find((p) => !universalOnly(p) && siteFacts.some((f) => f.kind === "product" && f.value === p.toLowerCase())) ?? null;
  const refSiteLabel =
    refFacility && siteFacts.length
      ? [refFacility.city, labelProduct ? singularPhrase(labelProduct) : null, FACILITY_NOUN[refFacility.facility_type as FacilityType]].filter(Boolean).join(" ")
      : null;
  const pc = prepareCriteria({ ...crit, productTerms, workSteps }, { name: refName, siteLabel: refSiteLabel, products: refProducts });
  const pcAll = prepareCriteria(crit, { name: refName, siteLabel: refSiteLabel, products: refProductsAll, service: pc.service });
  return { pc, pcAll, dropped, productTerms, workSteps, facts: hasReference ? facts : null, allFacts: hasReference ? allFacts : null };
}

/* ------------------------------------------------------------------ */
/* Effective criteria of a saved search (what the review matches on)   */
/* ------------------------------------------------------------------ */

export interface DroppedCriterion {
  /** The term or the stored "From the brief" line. */
  text: string;
  kind: "product" | "work_step" | "fact";
  reason: string;
}

const STEP_KINDS = new Set(["work_step", "pack_format", "process"]);
const kindGroup = (kind: string) => (STEP_KINDS.has(kind) ? "step" : kind);

/** The (kind, value) a stored "From the brief" line describes (describeFact's wording), or null for other lines. */
export function parseFactLine(line: string): { kind: string; value: string } | null {
  const s = line.trim();
  const open = s.lastIndexOf(" (");
  const head = open > 0 && s.endsWith(")") ? s.slice(0, open).trim() : s;
  const m = head.match(/^(Produces|Handles|Process:|Pack format:|Work step:)\s+(.+)$/);
  if (m) {
    const kind = m[1] === "Produces" || m[1] === "Handles" ? "product" : m[1] === "Process:" ? "process" : m[1] === "Pack format:" ? "pack_format" : "work_step";
    return { kind, value: m[2].trim().toLowerCase() };
  }
  const type = (Object.entries(FACILITY_TYPE_LABEL) as [string, string][]).find(([, label]) => label.toLowerCase() === head.toLowerCase());
  return type ? { kind: "facility_type", value: type[0] } : null;
}

function droppedFactReason(all: OperatingFact[] | null, judge: EvidenceJudge, kind: string, value: string): string {
  const f = (all ?? []).find((x) => kindGroup(x.kind) === kindGroup(kind) && x.value === value);
  const verdicts = (f?.evidenceIds ?? []).map((id) => judge.acceptanceOf(id));
  if (verdicts.length && verdicts.every((v) => v === "rejected")) return "No longer used — the reference's evidence was rejected by validation.";
  if (verdicts.includes("weak")) return "No longer used — the reference's evidence is weak (a menu link or a name), so it cannot decide a match.";
  return "No longer used — no accepted evidence from the reference supports it.";
}

/**
 * The saved search's criteria as the review applies them now: products and work steps the reference no longer
 * supports (and that the rep's request did not name) are removed, and so are "From the brief" lines whose only
 * evidence is weak or rejected. Each removal is listed with its reason. The stored criteria_json is never rewritten
 * (history); this is the read model's view of it.
 */
export function effectiveCriteria(db: DB, searchId: string, judge: EvidenceJudge = new EvidenceJudge(db)): { criteria: DiscoveryCriteria; dropped: DroppedCriterion[] } | null {
  const s = db.prepare(`SELECT * FROM saved_searches WHERE id = ?`).get(searchId) as SearchRow | undefined;
  if (!s) return null;
  const stored = parseJson<Partial<DiscoveryCriteria>>(s.criteria_json, {});
  const crit: DiscoveryCriteria = {
    productTerms: [],
    workSteps: [],
    facilityTypes: [],
    description: "",
    excludeOrgIds: [],
    excludeNames: [],
    excludeDomains: [],
    ...stored,
    derivedFrom: { briefId: stored.derivedFrom?.briefId ?? null, facts: stored.derivedFrom?.facts ?? [] },
  };
  const ctx = referenceContext(db, judge, { ...s, criteria_json: JSON.stringify(crit) });
  if (!ctx || !ctx.facts) return { criteria: crit, dropped: [] };
  const dropped: DroppedCriterion[] = [];
  const droppedTerms = new Set(ctx.dropped);
  const termReason = "No longer used — the reference company's only support for it failed validation.";
  for (const p of crit.productTerms) if (droppedTerms.has(p.toLowerCase())) dropped.push({ text: p, kind: "product", reason: termReason });
  for (const w of crit.workSteps) if (droppedTerms.has(w.toLowerCase())) dropped.push({ text: w, kind: "work_step", reason: termReason });
  const accepted = ctx.facts;
  const facts: string[] = [];
  for (const line of crit.derivedFrom.facts) {
    const parsed = parseFactLine(line);
    if (!parsed) {
      facts.push(line);
      continue;
    }
    const fact = accepted.find((f) => kindGroup(f.kind) === kindGroup(parsed.kind) && f.value === parsed.value);
    // A kept fact is described from the evidence the review accepts (its source and scope), never from the weak or
    // rejected row the line was first written from ("Produces snacks (…, Contact)" when only a menu link said so).
    if (fact) facts.push(describeFact(fact));
    else dropped.push({ text: line, kind: "fact", reason: droppedFactReason(ctx.allFacts, judge, parsed.kind, parsed.value) });
  }
  // A generated "Looking for" line names every stored term: rebuilt from the kept ones (a rep's own description stays).
  const hintDescription = runInput<DiscoveryInput>(db, s.run_id)?.criteriaHint?.description ?? null;
  const description =
    !droppedTerms.size || hintDescription
      ? crit.description
      : ctx.productTerms.length || ctx.workSteps.length
        ? `Facilities${ctx.productTerms.length ? ` making ${listText(ctx.productTerms.slice(0, 4))}` : ""}${ctx.workSteps.length ? `${ctx.productTerms.length ? " or" : ""} running ${listText(ctx.workSteps.slice(0, 4))}` : ""}.`
        : crit.description;
  return {
    criteria: { ...crit, productTerms: ctx.productTerms, workSteps: ctx.workSteps, description, derivedFrom: { ...crit.derivedFrom, facts } },
    dropped,
  };
}

function displayNameFor(db: DB, f: FacilityRow & { display_name?: string | null }): string {
  if (f.display_name) return f.display_name.split(" — ")[0];
  return orgName(db, f.operator_org_id) ?? orgName(db, f.brand_org_id) ?? f.name.split(" — ")[0];
}

function isCustomerFacility(db: DB, f: FacilityRow): boolean {
  if (f.crm_status === "customer") return true;
  const ids = uniq([f.operator_org_id, f.brand_org_id, f.parent_org_id]);
  if (!ids.length) return false;
  return !!db.prepare(`SELECT 1 FROM organizations WHERE crm_status = 'customer' AND id IN (${ph(ids.length)}) LIMIT 1`).get(...ids);
}

/**
 * The words for the site in a routing instruction or opener ("Alameda Point bakery", "Reno plant"): the facility-name
 * suffix after " — ", else "{City} {noun}" with the noun from the facility type and the confirmed tags. The same inputs
 * as the call prep (src/lib/calls/prep.ts), so the stored next action and the Calls screen name the site alike.
 */
export function sitePhraseFor(
  db: DB,
  f: Pick<FacilityRow, "id" | "name" | "city" | "facility_type"> & { display_name?: string | null },
  judge: EvidenceJudge = new EvidenceJudge(db),
  site?: SiteTagInputs,
): string {
  const confirmed = acceptedFacilityTags(db, f.id, judge, site).map((t) => t.value.toLowerCase().trim());
  return sitePhrase({ facilityName: facilityDisplayName(f), city: f.city, noun: siteNoun({ facilityType: f.facility_type, confirmedTags: confirmed }) });
}

/** Who referred the rep to the person on `route` (a referral's "referred by"), else null. */
function routeReferrer(db: DB, route: RouteView): string | null {
  if (!route.contactId) return null;
  const c = db
    .prepare(`SELECT c.referred_by_text, r.full_name AS referrer_name FROM contacts c LEFT JOIN contacts r ON r.id = c.referred_by_contact_id WHERE c.id = ?`)
    .get(route.contactId) as { referred_by_text: string | null; referrer_name: string | null } | undefined;
  return c ? (c.referrer_name ?? c.referred_by_text ?? null) : null;
}

/**
 * Who to ask for on `route`: the call prep's rule (calls/prep.callRouteFor, the queue's rule: the route's own contact
 * unless its name is held, else the brief's first target role, else the site's best-ranked contact, else the facility
 * type's role). ONE source, so the stored next action, the match row's route line, the facility page and Calls never
 * name different people for the same route (decision 6). A route that is not the call prep's pick (a caller passing
 * another route) gets the same rule with only that route offered.
 */
function routeAskFor(db: DB, f: FacilityRow, route: RouteView, routes: RouteView[] = routeViews(db, f.id)): AskFor {
  const first = callRouteFor(db, f.id, { routes });
  const cr =
    first?.route?.id === route.id
      ? first
      : callRouteFor(db, f.id, { routes: [route, ...routes.filter((r) => r.id !== route.id && r.status !== "active")] });
  return cr?.askFor ?? askForPhrase({});
}

/** The stored next-action line for a phone route with the ask-for already chosen (callprep.nextActionLine). */
function phoneRouteLine(db: DB, f: FacilityRow, route: RouteView, askFor: AskFor, judge?: EvidenceJudge, site?: SiteInputs): string {
  return nextActionLine({
    routeType: route.routeType,
    askFor,
    site: sitePhraseFor(db, f, judge, site),
    referrer: routeReferrer(db, route),
    dateClause: routeDateClause(db, route, site?.routeDates.get(route.id)),
  });
}

/**
 * Next-action text for a phone route (decision 6, callprep.nextActionLine): the routing instruction, then the kind of
 * date — "Company line · Ask for the Alameda Point bakery, then the production or packing manager · page date unknown,
 * retrieved Nov 18, 2026". No phone number: every screen shows the route's number beside it from the structured route.
 * Who to ask for is the call prep's (routeAskFor). `opts.role` is no longer used: a caller's own role (the saved-corpus
 * loader's role-only contact) could name someone other than the call prep on the same route; the loader's contacts
 * are already in the database, where the shared rule reads them.
 */
export function routeNextAction(db: DB, f: FacilityRow, route: RouteView, opts: { role?: string | null; judge?: EvidenceJudge } = {}): string {
  return phoneRouteLine(db, f, route, routeAskFor(db, f, route), opts.judge);
}

/**
 * The call prep's route (calls/prep.callRouteFor: the same pick as Calls, the facility page and the row's route line)
 * when it has a phone, as its stored next-action line; null when the site has no phone route. `site` passes the inputs
 * a pass over many facilities loaded at once (NextActionLines); without it each one is read here.
 */
function phoneNextAction(db: DB, f: FacilityRow, judge?: EvidenceJudge, site?: SiteInputs): string | null {
  const cr = callRouteFor(db, f.id, site ? { facility: f, routes: site.routes, brief: site.brief, contacts: site.contacts } : {});
  return cr?.route?.phone ? phoneRouteLine(db, f, cr.route, cr.askFor, judge, site) : null;
}

/** A facility's tags and facility evidence, as acceptedFacilityTags reads them (facilityTagRows, evidenceForSubjects). */
export interface SiteTagInputs {
  tags: TagRow[];
  facEv: EvidenceView[];
}

/**
 * Everything phoneNextAction reads for one facility that a pass loads in bulk (NextActionLines): the call prep's
 * inputs (routes, latest brief, site contacts), the tags behind the site phrase, and the source dates of its routes.
 */
interface SiteInputs extends SiteTagInputs {
  routes: RouteView[];
  brief: BriefRef | null;
  contacts: ContactRow[];
  routeDates: Map<string, RouteSourceDates | null>;
}

/**
 * The stored next action's phone line (phoneNextAction) for the facilities one search-results pass writes: computed
 * once per facility (a site listed by several searches gets one line), from inputs read for every facility of the pass
 * at once, a few statements per few hundred sites instead of several per row: routes (read.routeViewsBySite), latest
 * briefs (calls/common.latestBriefs), site contacts (calls/prep.siteContactsBySite), tags, facility evidence, the
 * judge's stored evidence rows and the routes' source dates. The same functions and rules as a single phoneNextAction
 * call, so each line is the same text. Valid for one pass only: the pass writes search_results and saved_searches,
 * which none of these inputs read.
 */
class NextActionLines {
  private readonly lines = new Map<string, string | null>();
  private readonly routes: Map<string, RouteView[]>;
  private readonly briefs: Map<string, BriefRef>;
  private readonly contacts: Map<string, ContactRow[]>;
  private readonly tags = new Map<string, TagRow[]>();
  private readonly facEv: Map<string, EvidenceView[]>;
  private readonly routeDates: Map<string, RouteSourceDates | null>;

  constructor(
    private readonly db: DB,
    private readonly judge: EvidenceJudge,
    facilityIds: string[],
  ) {
    const ids = uniq(facilityIds);
    this.routes = routeViewsBySite(db, ids);
    this.briefs = latestBriefs(db, ids);
    this.contacts = siteContactsBySite(db, ids);
    this.facEv = evidenceBySubject(db, "facility", ids);
    for (let i = 0; i < ids.length; i += 500) {
      for (const t of facilityTagRows(db, ids.slice(i, i + 500))) {
        const list = this.tags.get(t.facility_id);
        if (list) list.push(t);
        else this.tags.set(t.facility_id, [t]);
      }
    }
    // The rows tagStrength judges (a tag's own evidence and the site's evidence for the same value), in a few queries.
    judge.preload([...[...this.tags.values()].flat().map((t) => t.evidence_id ?? ""), ...[...this.facEv.values()].flat().map((e) => e.id)]);
    // Source dates of the routes a line may name (routeDateClause reads them for a documented route only).
    const documented = [...this.routes.values()].flat().filter((r) => r.provenance === "live" || r.provenance === "saved" || r.provenance === "fixture");
    this.routeDates = routeSourceDatesById(db, documented.map((r) => r.id));
  }

  /** phoneNextAction(db, f, judge) for a facility (one the pass did not load is read on its own). */
  phone(f: FacilityRow): string | null {
    if (!this.lines.has(f.id)) {
      const routes = this.routes.get(f.id);
      const site: SiteInputs | undefined = routes
        ? {
            routes,
            brief: this.briefs.get(f.id) ?? null,
            contacts: this.contacts.get(f.id) ?? [],
            tags: this.tags.get(f.id) ?? [],
            facEv: this.facEv.get(f.id) ?? [],
            routeDates: this.routeDates,
          }
        : undefined;
      this.lines.set(f.id, phoneNextAction(this.db, f, this.judge, site));
    }
    return this.lines.get(f.id) ?? null;
  }
}

/**
 * Next action for a result row: the call prep's route (the best callable route) as its routing instruction with its
 * kind of date, else where to find one. Same text as discovery writes when the run is saved; a site under review asks
 * to verify the site first. `phoneLine` is phoneNextAction's line when the caller already has it (a pass's
 * NextActionLines); omitted, it is computed here.
 */
export function nextActionText(db: DB, f: FacilityRow, verifySite: boolean, judge?: EvidenceJudge, phoneLine?: string | null): string {
  let text = phoneLine === undefined ? phoneNextAction(db, f, judge) : phoneLine;
  if (!text) {
    const op = f.operator_org_id
      ? (db.prepare(`SELECT domain, website FROM organizations WHERE id = ?`).get(f.operator_org_id) as { domain: string | null; website: string | null } | undefined)
      : undefined;
    const domain = urlDomain(f.website) ?? op?.domain ?? urlDomain(op?.website ?? null);
    text = domain ? `Find a phone route — ${domain} contact page` : "Research the packaging lead";
  }
  if (!verifySite) return text;
  const where = fullAddress(f) ?? f.city ?? "this address";
  return `Verify who operates ${where} before calling — ${text}`;
}

/**
 * Verified site tags whose evidence the review ACCEPTS: what a match opener or call sheet may mention as a fact.
 * Weak (menu link, a word only in a name) and rejected (allergen list, job perk) tags are left out.
 */
export function acceptedFacilityTags(db: DB, facilityId: string, judge: EvidenceJudge = new EvidenceJudge(db), site?: SiteTagInputs): TagRow[] {
  const facEv = site ? site.facEv : evidenceForSubjects(db, "facility", [facilityId]);
  const tags = site ? site.tags : facilityTagRows(db, [facilityId]);
  return tags.filter((t) => isVerified(t.status) && tagStrength(judge, t, facEv) === "accepted");
}

/**
 * For a facility held for review (identity unresolved, a possible duplicate, a site nobody has confirmed): the
 * question to open with instead of a packing question ("Is this {suggested name} at 221 Main St in Oakland?").
 * Null when the facility is eligible or linked.
 */
export function heldSiteQuestion(db: DB, facilityId: string): string | null {
  const f = db.prepare(`SELECT review_status, suggested_name, address_line, city FROM facilities WHERE id = ?`).get(facilityId) as
    | { review_status: string | null; suggested_name: string | null; address_line: string | null; city: string | null }
    | undefined;
  if (!f || f.review_status !== "needs_review") return null;
  return identityQuestion({ suggestedName: f.suggested_name, street: f.address_line, city: f.city });
}

function resultDecisions(db: DB): Map<string, "confirm" | "reject"> {
  const out = new Map<string, "confirm" | "reject">();
  const rows = db
    .prepare(`SELECT subject_key, decision FROM review_decisions WHERE subject_type = 'search_result' AND decision IN ('confirm', 'reject') ORDER BY decided_at, id`)
    .all() as { subject_key: string; decision: "confirm" | "reject" }[];
  for (const r of rows) out.set(r.subject_key, r.decision);
  return out;
}

interface Computed {
  match_kind: MatchKind;
  match_reason: string;
  shared_workflow: string | null;
  next_action: string | null;
  review_status: ResultReviewStatus;
  review_reasons_json: string;
}

/**
 * search_results: match_kind / review_status / review_reasons_json / match_reason / shared_workflow / next_action
 * (original_json written the first time anything changes); saved_searches eligible/review/removed/callable counts
 * (distinct canonical facilities). Reads facilities.review_status and facility_links written by the identity passes.
 */
export function revalidateSearchResults(db: DB, scope: PassScope): number {
  return searchResultsPass(db, scope, null);
}

/**
 * The search-results pass. `onlyFacilityIds` limits the recomputed rows to those facilities' rows (rebuildBriefs'
 * follow-up when a brief's first target role changed: only those sites' next actions read it); the counts of every
 * search in scope are still checked.
 */
function searchResultsPass(db: DB, scope: PassScope, onlyFacilityIds: Set<string> | null): number {
  let searchIds: string[] | null = scope.savedSearchIds ? uniq(scope.savedSearchIds) : null;
  if (!searchIds && scope.facilityIds) {
    const ids = uniq(scope.facilityIds);
    searchIds = ids.length
      ? (db.prepare(`SELECT DISTINCT saved_search_id AS id FROM search_results WHERE facility_id IN (${ph(ids.length)})`).all(...ids) as { id: string }[]).map((r) => r.id)
      : [];
  }
  const searches = (
    searchIds
      ? searchIds.length
        ? db.prepare(`SELECT * FROM saved_searches WHERE id IN (${ph(searchIds.length)}) ORDER BY created_at, id`).all(...searchIds)
        : []
      : db.prepare(`SELECT * FROM saved_searches ORDER BY created_at, id`).all()
  ) as SearchRow[];
  if (!searches.length) return 0;
  const judge = new EvidenceJudge(db);
  const decisions = resultDecisions(db);
  const updResult = db.prepare(
    `UPDATE search_results SET match_kind = ?, match_reason = ?, shared_workflow = ?, next_action = ?, review_status = ?, review_reasons_json = ?,
       original_json = COALESCE(original_json, ?) WHERE id = ?`,
  );
  const updCounts = db.prepare(`UPDATE saved_searches SET eligible_count = ?, review_count = ?, removed_count = ?, callable_count = ? WHERE id = ?`);
  let n = 0;
  db.transaction(() => {
    const resultsOf = new Map<string, ResultRow[]>();
    for (const s of searches) {
      const all = db.prepare(`SELECT * FROM search_results WHERE saved_search_id = ? ORDER BY rank, id`).all(s.id) as ResultRow[];
      resultsOf.set(s.id, onlyFacilityIds ? all.filter((r) => onlyFacilityIds.has(r.facility_id)) : all);
    }
    const facilityIds = uniq([...resultsOf.values()].flat().map((r) => r.facility_id));
    // The rows' facilities, read once (the pass writes no facility).
    const facs = new Map<string, FacilityRow & { review_status?: string; review_reasons_json?: string; display_name?: string | null }>();
    for (let i = 0; i < facilityIds.length; i += 500) {
      const part = facilityIds.slice(i, i + 500);
      for (const f of db.prepare(`SELECT * FROM facilities WHERE id IN (${ph(part.length)})`).all(...part) as (FacilityRow & { review_status?: string })[]) facs.set(f.id, f);
    }
    // Every row's next action reads its site's call-prep route: read those inputs for all the pass's sites at once.
    const lines = new NextActionLines(db, judge, facilityIds);
    for (const s of searches) {
      const ctx = referenceContext(db, judge, s);
      for (const r of resultsOf.get(s.id) ?? []) {
        const f = facs.get(r.facility_id);
        if (!f) continue;
        const fr = facilityReview(db, f);
        const next = computeResult(db, judge, s, r, f, fr, ctx, decisions.get(`${s.id}|${r.facility_id}`) ?? null, lines);
        const same =
          r.match_kind === next.match_kind &&
          r.match_reason === next.match_reason &&
          (r.shared_workflow ?? null) === next.shared_workflow &&
          (r.next_action ?? null) === next.next_action &&
          r.review_status === next.review_status &&
          r.review_reasons_json === next.review_reasons_json;
        if (same) continue;
        const original = JSON.stringify({ match_kind: r.match_kind, match_reason: r.match_reason, shared_workflow: r.shared_workflow, next_action: r.next_action });
        updResult.run(next.match_kind, next.match_reason, next.shared_workflow, next.next_action, next.review_status, next.review_reasons_json, original, r.id);
        n++;
      }
      // The same distinct-canonical-facility counts the read model shows (decision 4), stored for list views.
      const counts = readSearchCounts(db, [s.id]).get(s.id) ?? { eligible: 0, review: 0, removed: 0, callable: 0 };
      if (s.eligible_count !== counts.eligible || s.review_count !== counts.review || s.removed_count !== counts.removed || s.callable_count !== counts.callable) {
        updCounts.run(counts.eligible, counts.review, counts.removed, counts.callable, s.id);
        n++;
      }
    }
  }).immediate();
  return n;
}

function computeResult(
  db: DB,
  judge: EvidenceJudge,
  s: SearchRow,
  r: ResultRow,
  f: FacilityRow,
  fr: FacilityReview,
  ctx: RefContext | null,
  decision: "confirm" | "reject" | null,
  lines: NextActionLines,
): Computed {
  const verifySite = fr.status === "needs_review";
  // The saved public-records list is not a comparison: identity, duplicate and route rules only.
  if (!ctx) {
    const status: ResultReviewStatus = decision === "reject" ? "unsupported" : decision === "confirm" ? "eligible" : fr.status;
    const reasons: ReviewReason[] =
      decision === "reject"
        ? [{ code: "rep_rejected", text: "Removed by a rep" }]
        : decision === "confirm"
          ? []
          : fr.status === "linked"
            ? [linkedReason(db, fr)]
            : fr.reasons;
    return {
      match_kind: r.match_kind,
      match_reason: r.match_reason,
      shared_workflow: r.shared_workflow,
      // The loader's text stays for a site with no phone route (the record's key unknown). A phone route's line comes
      // from the same writer as the loader and discovery, so it follows the call prep when the site's contacts, routes
      // or brief change after the load (one ask-for on every surface, decision 6).
      next_action: lines.phone(f) ?? r.next_action,
      review_status: status,
      review_reasons_json: JSON.stringify(dedupeReasons(reasons)),
    };
  }
  const isCustomer = r.match_kind === "existing_customer" || isCustomerFacility(db, f);
  const cls = classifyStoredResult({ db, judge, facility: f, name: displayNameFor(db, f), pc: ctx.pc, pcAll: ctx.pcAll, dropped: ctx.dropped, isCustomer });
  let status: ResultReviewStatus = cls.status;
  let reasons: ReviewReason[] = [...cls.reasons];
  let kind: MatchKind = r.match_kind === "possible_introduction" ? r.match_kind : (cls.kind ?? r.match_kind);
  if (decision === "confirm") {
    status = "eligible";
    reasons = [];
    if (!cls.kind) kind = r.match_kind;
  } else if (decision === "reject") {
    status = "unsupported";
    reasons = [{ code: "rep_rejected", text: "Removed by a rep" }];
  }
  /** The facility's own hold, stored verbatim (the read model merges facility reasons, so re-worded copies would repeat). */
  let alsoHeld: ReviewReason[] = [];
  if (status !== "unsupported" && fr.status === "needs_review" && fr.repRejected && decision !== "confirm") {
    // A rep rejected the site itself: its rows leave "Needs review" for "Removed by validation" (as the read model shows).
    status = "unsupported";
    reasons = [...fr.reasons, ...reasons];
  } else if (status !== "unsupported") {
    if (fr.status === "linked") {
      status = "linked";
      reasons = [linkedReason(db, fr), ...reasons];
    } else if (fr.status === "needs_review" && decision !== "confirm") {
      status = "needs_review";
      reasons = [...fr.reasons, ...reasons];
    }
  } else if (fr.status === "needs_review" && decision !== "reject") {
    alsoHeld = fr.reasons;
    reasons = [...reasons, ...fr.reasons];
  }
  reasons = dedupeReasons(reasons);
  if (status === "unsupported") {
    const held = new Set(alsoHeld.map((x) => `${x.code}|${x.text}`));
    const own = reasons.filter((x) => !held.has(`${x.code}|${x.text}`));
    const why = [
      `Removed by validation: ${own.map((x) => x.text).join(" ")}`.trim(),
      alsoHeld.length ? `The facility is also held for review: ${lowerFirst(alsoHeld[0].text)}` : "",
    ];
    return {
      match_kind: r.match_kind,
      match_reason: why.filter(Boolean).join(" "),
      shared_workflow: null,
      next_action: nextActionText(db, f, verifySite, judge, lines.phone(f)),
      review_status: status,
      review_reasons_json: JSON.stringify(reasons),
    };
  }
  let reason = cls.kind ? matchReasonFor({ profile: cls.profile, ev: cls.ev, pc: ctx.pc, isCustomer, owner: isCustomer ? ownerOf(db, f) : null }) : r.match_reason;
  let shared = cls.kind ? sharedWorkflowFor(cls.ev) : r.shared_workflow;
  const weakText = cls.weakOnly && decision !== "confirm" ? (cls.reasons[0]?.text ?? "The match rests only on weak evidence.") : null;
  if (status === "needs_review" && fr.status === "needs_review" && decision !== "confirm" && fr.reasons.length) {
    // The site itself is held (identity unresolved, possible duplicate, site unverified): the row says why first and
    // never presents the page's claims as facts about a business nobody has confirmed.
    reason = `Needs review — ${fr.reasons[0].text}${weakText ? ` ${weakText}` : ""}`;
    if (weakText) shared = null;
  } else if (weakText) {
    // Weak evidence is never stated as a fact: the reason says what needs confirming.
    reason = `Needs review — ${weakText}`;
    shared = null;
  }
  return {
    match_kind: kind,
    match_reason: reason,
    shared_workflow: shared,
    next_action: nextActionText(db, f, verifySite && decision !== "confirm", judge, lines.phone(f)),
    review_status: status,
    review_reasons_json: JSON.stringify(reasons),
  };
}

function ownerOf(db: DB, f: FacilityRow): string | null {
  if (f.account_owner) return f.account_owner;
  const ids = uniq([f.operator_org_id, f.brand_org_id, f.parent_org_id]);
  if (!ids.length) return null;
  const r = db.prepare(`SELECT account_owner FROM organizations WHERE account_owner IS NOT NULL AND id IN (${ph(ids.length)}) LIMIT 1`).get(...ids) as
    | { account_owner: string }
    | undefined;
  return r?.account_owner ?? null;
}

function linkedReason(db: DB, fr: FacilityReview): ReviewReason {
  const canon = fr.canonical ? (db.prepare(`SELECT name, display_name FROM facilities WHERE id = ?`).get(fr.canonical) as { name: string; display_name: string | null } | undefined) : undefined;
  const name = canon ? (canon.display_name ?? canon.name) : null;
  return { code: "linked_same_site", text: name ? `Same site as ${name}; shown on that record` : "Same site as another record; shown on that record" };
}

/* ------------------------------------------------------------------ */
/* 4. Briefs                                                           */
/* ------------------------------------------------------------------ */

interface BriefRowLite {
  id: string;
  run_id: string | null;
  org_id: string | null;
  facility_id: string | null;
  query: string;
  provenance: Provenance;
  content_json: string;
  candidates_json: string | null;
  strongest_evidence_id: string | null;
  key_unknown: string | null;
}

/** The brief's first target role (what the call prep asks for when the route has no contact of its own), else null. */
function firstTargetRole(content: unknown): string | null {
  const roles = (content as { whoKnowsTheWork?: { targetRoles?: unknown } } | null)?.whoKnowsTheWork?.targetRoles;
  return Array.isArray(roles) && typeof roles[0] === "string" ? roles[0] : null;
}

/**
 * Rebuild brief content deterministically (same as_of) from current evidence and review state. The search-results
 * pass runs before this one, and a stored next action asks for the brief's first target role the way the call prep
 * does (routeAskFor): when a rebuild changes that role, that site's search rows (only those) are recomputed here, so the
 * stored text follows the brief in the same pass and a second full pass changes nothing.
 */
export function rebuildBriefs(db: DB, scope: PassScope): number {
  let rows: BriefRowLite[];
  if (scope.briefIds) {
    const ids = uniq(scope.briefIds);
    rows = ids.length ? (db.prepare(`SELECT * FROM briefs WHERE id IN (${ph(ids.length)}) ORDER BY created_at, id`).all(...ids) as BriefRowLite[]) : [];
  } else {
    rows = db.prepare(`SELECT * FROM briefs ORDER BY created_at, id`).all() as BriefRowLite[];
    if (scope.facilityIds || scope.orgIds) {
      const facIds = new Set(uniq(scope.facilityIds ?? []));
      const orgIds = new Set(scopedOrgIds(db, scope) ?? []);
      rows = rows.filter((b) => {
        if (b.facility_id && facIds.has(b.facility_id)) return true;
        if (b.org_id && orgIds.has(b.org_id)) return true;
        if (parseJson<string[]>(b.candidates_json, []).some((id) => facIds.has(id))) return true;
        const peers = parseJson<{ peers?: { facilityId: string }[] }>(b.content_json, {}).peers ?? [];
        return peers.some((p) => facIds.has(p.facilityId));
      });
    }
  }
  if (!rows.length) return 0;
  const judge = new EvidenceJudge(db);
  const upd = db.prepare(`UPDATE briefs SET content_json = ?, strongest_evidence_id = ?, key_unknown = ? WHERE id = ?`);
  let n = 0;
  const roleChanged = new Set<string>();
  db.transaction(() => {
    for (const b of rows) {
      if (!b.org_id) continue;
      const input = runInput<CompanyResearchInput>(db, b.run_id) ?? { query: b.query };
      const set = resolveOrgSet(db, b.org_id, input.hints?.relatedNames ?? []);
      const built = buildBrief(db, {
        orgId: b.org_id,
        facilityId: b.facility_id,
        input,
        provenance: b.provenance,
        orgSet: set,
        candidateIds: parseJson<string[]>(b.candidates_json, []),
        judge,
      });
      const json = JSON.stringify(built.content);
      if (json === b.content_json && (b.strongest_evidence_id ?? null) === built.strongestEvidenceId && (b.key_unknown ?? null) === built.keyUnknown) continue;
      audit(db, "brief", b.id, "credibility_rebuild", {
        previous: parseJson<unknown>(b.content_json, b.content_json),
        previousStrongestEvidenceId: b.strongest_evidence_id,
        previousKeyUnknown: b.key_unknown,
      });
      upd.run(json, built.strongestEvidenceId, built.keyUnknown, b.id);
      // The brief's Formic reference rows follow its rebuilt content (same links the research write stores).
      writeBriefReferences(db, b.id, built.links);
      if (b.facility_id && firstTargetRole(parseJson<unknown>(b.content_json, null)) !== firstTargetRole(built.content)) roleChanged.add(b.facility_id);
      n++;
    }
  }).immediate();
  // Only those sites' rows read the role (callRouteFor reads the latest brief of the row's own facility); nothing else
  // a search row or count reads was written above.
  if (roleChanged.size) n += searchResultsPass(db, { facilityIds: [...roleChanged], now: scope.now }, roleChanged);
  return n;
}

/* ------------------------------------------------------------------ */
/* Facility type rule (docs/pilot/IMPLEMENTATION_PLAN.md B13)          */
/* ------------------------------------------------------------------ */

/**
 * The facility type rule, moved out of buildBrief (brief.ts, the inline `typeVerified`) so the brief and the facility
 * read model use one rule instead of two copies. Signature frozen.
 *   typeVerified  = facility exists AND type !== "unconfirmed" AND isVerified(facility_type_status) AND
 *                   (no verified facility_type evidence for that type OR some of it is accepted by `judge`)
 *   typeConfirmed = typeVerified AND identity not unresolved (no open identity hold: review_status "needs_review" for an
 *                   identity reason, or identity_basis "unresolved")
 *   typeBasis     = "identity_unresolved" (identity hold) | "accepted" (accepted type evidence, or a verified type with
 *                   no type evidence to judge) | "weak_only" (only weak/rejected evidence) | null (no facility /
 *                   unconfirmed type).
 * "rep" stays in the type for the frozen signature but is never returned: the data model has no rep-set facility type
 * (lead answer G5), so there is no branch for it.
 */
export function facilityTypeConfirmation(
  db: DB,
  facilityId: string,
  judge: EvidenceJudge = new EvidenceJudge(db),
): { typeVerified: boolean; typeConfirmed: boolean; typeBasis: "accepted" | "weak_only" | "identity_unresolved" | "rep" | null } {
  const f = db
    .prepare(`SELECT facility_type, facility_type_status, review_status, review_reasons_json, identity_basis FROM facilities WHERE id = ?`)
    .get(facilityId) as
    | { facility_type: FacilityType; facility_type_status: string; review_status: string | null; review_reasons_json: string | null; identity_basis: string | null }
    | undefined;
  if (!f) return { typeVerified: false, typeConfirmed: false, typeBasis: null };
  const facilityType = f.facility_type ?? "unconfirmed";
  const facEv = evidenceForSubjects(db, "facility", [facilityId]);
  const typeEvAll = facEv.filter((e) => e.field === "facility_type" && isVerified(e.status) && (e.value ?? "") === facilityType);
  const typeEv = typeEvAll.filter((e) => judge.acceptanceOf(e.id) === "accepted");
  // The brief's rule, unchanged: a stored type resting only on weak / rejected evidence is treated as unconfirmed.
  const typeVerified =
    facilityType !== "unconfirmed" && isVerified(f.facility_type_status as Parameters<typeof isVerified>[0]) && (!typeEvAll.length || typeEv.length > 0);

  const reasons = parseJson<ReviewReason[]>(f.review_reasons_json ?? "[]", []);
  const identityUnresolved =
    f.identity_basis === "unresolved" ||
    (f.review_status === "needs_review" && reasons.some((r) => IDENTITY_REVIEW_CODES.has(r?.code)));
  const typeConfirmed = typeVerified && !identityUnresolved;

  let typeBasis: "accepted" | "weak_only" | "identity_unresolved" | "rep" | null;
  if (identityUnresolved) typeBasis = "identity_unresolved";
  else if (facilityType === "unconfirmed" || !isVerified(f.facility_type_status as Parameters<typeof isVerified>[0])) typeBasis = null;
  else typeBasis = typeVerified ? "accepted" : "weak_only";
  return { typeVerified, typeConfirmed, typeBasis };
}
