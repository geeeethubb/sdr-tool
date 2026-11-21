/**
 * Route types (docs/audit/analysis/U1-credibility.md §2.6). A phone's type says what evidence ties it to the site:
 *   facility_switchboard — printed with THIS site's street address on the operator's own page;
 *   company_line         — a general or company number (footer, customer service, toll-free, directory listing);
 *   corporate_office     — a corporate / headquarters line.
 * Order of checks: rep / call routes and named-person lines never change; a corporate label → corporate_office; a
 * company-number label → company_line; a toll-free number without a site label → company_line; a number on a
 * directory or platform → company_line; printed with this site's address on the operator's own page →
 * facility_switchboard; otherwise company_line. A route with no stored evidence keeps its type (nothing to judge).
 *
 * The same function runs when research stores a phone (persistResearch.recordPhoneRoute) and when the review pass
 * re-checks stored routes, so a new run and a saved record get the same type. Origin (published / rep-confirmed /
 * call-confirmed / Apollo) is separate from type and never changes here.
 */
import type { DB } from "../db";
import type { EvidenceStatus, PhoneKind, Provenance, RouteType } from "../types";
import { normalizeStreet } from "../util/text";
import { domainIs, urlDomain } from "../research/researchUtil";
import { isPlatformDomain } from "./evidence";

const CORPORATE_LABEL = /\b(?:corporate|headquarters|head office|hq)\b/i;
const COMPANY_LABEL = /\b(?:footer|company (?:number|line|phone)|general|customer service|wholesale|sales|orders?|main number|no site stated|toll[- ]free)\b/i;
const SITE_LABEL = /\b(?:plant|factory|facility|warehouse|bakery|roastery|brewery|taproom|office phone|front desk|reception)\b/i;
const TOLL_FREE = /^\+18(?:00|33|44|55|66|77|88)/;
const CONTACT_PAGE = /\/(?:pages\/)?(?:contact|contact-us|about|about-us|locations?|visit|find-us)\b/i;

export interface RouteFacts {
  routeType: RouteType;
  label: string | null;
  provenance: Provenance;
  phoneE164: string | null;
  phoneKind: PhoneKind | null;
  /** The route's supporting evidence exists (a source to judge). */
  hasEvidence: boolean;
  evidenceStatus: EvidenceStatus | null;
  quote: string | null;
  sourceDomain: string | null;
  sourceUrl: string | null;
  /** The source is the facility's / operator's own site. */
  ownPage: boolean;
  /** This facility's address evidence cites the same source. */
  sameSourceAsAddress: boolean;
  /** The source states exactly one street address (stored address evidence). */
  singleAddressSource: boolean;
  /** The facility's street line. */
  facilityStreet: string | null;
}

export interface RouteTypeVerdict {
  routeType: RouteType;
  reason: string;
}

/** Does the quote print this street address (house number + first street word)? */
export function quoteHasStreet(quote: string | null, street: string | null): boolean {
  if (!quote || !street) return false;
  const st = normalizeStreet(street).split(" ");
  const num = st[0]?.match(/^(\d+)[a-z]?$/)?.[1];
  const word = st.find((w, i) => i > 0 && !/^(?:n|s|e|w|ne|nw|se|sw)$/.test(w)) ?? st[1];
  if (!num || !word) return false;
  const q = ` ${normalizeStreet(quote)} `;
  return new RegExp(`\\b${num}[a-z]?\\s+(?:(?:n|s|e|w|ne|nw|se|sw)\\s+)?${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(q);
}

/** The route type the evidence supports, or null when the route is not re-judged (keep it as stored). */
export function classifyRouteType(r: RouteFacts): RouteTypeVerdict | null {
  if (!r.phoneE164) return null;
  if (r.provenance === "manual" || r.provenance === "call" || r.evidenceStatus === "rep_confirmed" || r.evidenceStatus === "call_confirmed") return null;
  if (r.routeType === "direct_line" || r.routeType === "referral" || r.routeType === "email" || r.routeType === "web_form") return null;
  if (r.provenance === "apollo" || r.provenance === "import") return null;
  if (!r.hasEvidence) return null;
  const label = r.label ?? "";
  if (CORPORATE_LABEL.test(label) || r.phoneKind === "corporate") return { routeType: "corporate_office", reason: "The source labels it a corporate or headquarters line" };
  const siteLabel = SITE_LABEL.test(label);
  if (COMPANY_LABEL.test(label) && !siteLabel) return { routeType: "company_line", reason: "The source labels it a company or general number; it does not say it rings at this site" };
  if (TOLL_FREE.test(r.phoneE164) && !siteLabel) return { routeType: "company_line", reason: "Toll-free number with no site named; it may not reach this site" };
  if (isPlatformDomain(r.sourceDomain)) return { routeType: "company_line", reason: `Listed on ${r.sourceDomain}; the listing does not say it rings at this site` };
  const printedWithAddress = quoteHasStreet(r.quote, r.facilityStreet);
  if (r.ownPage && (printedWithAddress || (r.sameSourceAsAddress && (siteLabel || CONTACT_PAGE.test(r.sourceUrl ?? "") || r.singleAddressSource)))) {
    if (r.routeType === "corporate_office") return { routeType: "company_line", reason: "Printed on the operator's page with this site's address, but stored as a corporate number" };
    return { routeType: "facility_switchboard", reason: "Printed with this site's street address on the operator's own page" };
  }
  return { routeType: "company_line", reason: "No source ties the number to this site's street address" };
}

/* ------------------------------------------------------------------ */
/* Stored routes                                                       */
/* ------------------------------------------------------------------ */

export interface StoredRouteRow {
  id: string;
  facility_id: string;
  phone_id: string | null;
  route_type: RouteType;
  route_type_original: RouteType | null;
  route_type_reason: string | null;
  label: string | null;
  provenance: Provenance;
  evidence_id: string | null;
  p_e164: string | null;
  p_kind: PhoneKind | null;
  e_id: string | null;
  e_status: EvidenceStatus | null;
  e_quote: string | null;
  e_source_id: string | null;
  s_domain: string | null;
  s_url: string | null;
  f_address_line: string | null;
  f_website: string | null;
  f_operator: string | null;
  f_brand: string | null;
  f_parent: string | null;
}

export const STORED_ROUTE_SQL = `SELECT r.id, r.facility_id, r.phone_id, r.route_type, r.route_type_original, r.route_type_reason, r.label, r.provenance,
  r.evidence_id, p.e164 AS p_e164, p.kind AS p_kind, e.id AS e_id, e.status AS e_status, e.quote AS e_quote, e.source_id AS e_source_id,
  s.domain AS s_domain, s.url AS s_url, f.address_line AS f_address_line, f.website AS f_website,
  f.operator_org_id AS f_operator, f.brand_org_id AS f_brand, f.parent_org_id AS f_parent
  FROM contact_routes r
  JOIN facilities f ON f.id = r.facility_id
  LEFT JOIN phone_numbers p ON p.id = r.phone_id
  LEFT JOIN evidence e ON e.id = r.evidence_id
  LEFT JOIN sources s ON s.id = e.source_id`;

/** Domains of a facility's own site and its operator / brand / parent organizations. */
export function facilityOwnSiteDomains(
  db: DB,
  f: { website: string | null; operator: string | null; brand: string | null; parent: string | null },
  known?: RouteFactsLookup,
): string[] {
  const out = new Set<string>();
  const w = urlDomain(f.website);
  if (w) out.add(w);
  for (const id of [f.operator, f.brand, f.parent]) {
    if (!id) continue;
    const o = known?.hasOrg(id)
      ? known.org(id)
      : (db.prepare(`SELECT domain, website FROM organizations WHERE id = ?`).get(id) as { domain: string | null; website: string | null } | undefined);
    if (o?.domain) out.add(o.domain);
    const ow = urlDomain(o?.website ?? null);
    if (ow) out.add(ow);
  }
  return [...out];
}

/**
 * What routeFactsFor reads for many stored routes at once (the review pass re-checks every route): the facilities'
 * organizations, which facility address rows cite which sources, and how many distinct addresses each source states.
 * A few statements per 500 routes instead of three per route; the same values as routeFactsFor's own reads.
 */
export class RouteFactsLookup {
  private readonly orgs = new Map<string, { domain: string | null; website: string | null } | null>();
  private readonly facilities = new Set<string>();
  private readonly addressSources = new Set<string>();
  private readonly sources = new Set<string>();
  private readonly addressCount = new Map<string, number>();

  constructor(db: DB, routes: StoredRouteRow[]) {
    const inList = (n: number) => Array.from({ length: n }, () => "?").join(",");
    const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / 500) }, (_, i) => xs.slice(i * 500, i * 500 + 500));
    const orgIds = [...new Set(routes.flatMap((r) => [r.f_operator, r.f_brand, r.f_parent]).filter((x): x is string => !!x))];
    for (const part of chunks(orgIds)) {
      const rows = db.prepare(`SELECT id, domain, website FROM organizations WHERE id IN (${inList(part.length)})`).all(...part) as {
        id: string;
        domain: string | null;
        website: string | null;
      }[];
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const id of part) this.orgs.set(id, byId.get(id) ?? null);
    }
    const sourced = routes.filter((r) => r.e_source_id);
    for (const part of chunks([...new Set(sourced.map((r) => r.facility_id))])) {
      for (const r of db
        .prepare(`SELECT DISTINCT subject_id, source_id FROM evidence WHERE subject_type = 'facility' AND field = 'address' AND subject_id IN (${inList(part.length)})`)
        .all(...part) as { subject_id: string; source_id: string | null }[])
        if (r.source_id) this.addressSources.add(`${r.subject_id}|${r.source_id}`);
      for (const id of part) this.facilities.add(id);
    }
    // One scan of the address rows per 500 sources (evidence has no source_id index), not one per route.
    for (const part of chunks([...new Set(sourced.map((r) => r.e_source_id as string))])) {
      for (const r of db
        .prepare(`SELECT source_id, COUNT(DISTINCT LOWER(COALESCE(value, ''))) AS n FROM evidence WHERE field = 'address' AND source_id IN (${inList(part.length)}) GROUP BY source_id`)
        .all(...part) as { source_id: string; n: number }[])
        this.addressCount.set(r.source_id, Number(r.n));
      for (const id of part) this.sources.add(id);
    }
  }

  hasOrg(id: string): boolean {
    return this.orgs.has(id);
  }

  /** The organization's domain and website (undefined when it does not exist). */
  org(id: string): { domain: string | null; website: string | null } | undefined {
    return this.orgs.get(id) ?? undefined;
  }

  /** This facility's address evidence cites the source; undefined when this facility was not loaded. */
  sameSourceAsAddress(facilityId: string, sourceId: string): boolean | undefined {
    return this.facilities.has(facilityId) ? this.addressSources.has(`${facilityId}|${sourceId}`) : undefined;
  }

  /** Distinct addresses the source states (0 when none); undefined when this source was not loaded. */
  distinctAddresses(sourceId: string): number | undefined {
    return this.sources.has(sourceId) ? (this.addressCount.get(sourceId) ?? 0) : undefined;
  }
}

/** Facts for one route from stored records (the pass and the research write path read the same fields). */
export function routeFactsFor(
  db: DB,
  a: {
    facilityId: string;
    routeType: RouteType;
    label: string | null;
    provenance: Provenance;
    phoneE164: string | null;
    phoneKind: PhoneKind | null;
    evidenceId: string | null;
    evidenceStatus?: EvidenceStatus | null;
    quote?: string | null;
    sourceId?: string | null;
    sourceDomain?: string | null;
    sourceUrl?: string | null;
    facility?: { address_line: string | null; website: string | null; operator: string | null; brand: string | null; parent: string | null } | null;
  },
  known?: RouteFactsLookup,
): RouteFacts {
  let ev = { status: a.evidenceStatus ?? null, quote: a.quote ?? null, sourceId: a.sourceId ?? null, domain: a.sourceDomain ?? null, url: a.sourceUrl ?? null };
  if (a.evidenceId && a.sourceId === undefined) {
    const r = db
      .prepare(`SELECT e.status, e.quote, e.source_id, s.domain, s.url FROM evidence e LEFT JOIN sources s ON s.id = e.source_id WHERE e.id = ?`)
      .get(a.evidenceId) as { status: EvidenceStatus; quote: string | null; source_id: string | null; domain: string | null; url: string | null } | undefined;
    if (r) ev = { status: r.status, quote: r.quote, sourceId: r.source_id, domain: r.domain, url: r.url };
  }
  const fac =
    a.facility ??
    ((db
      .prepare(`SELECT address_line, website, operator_org_id AS operator, brand_org_id AS brand, parent_org_id AS parent FROM facilities WHERE id = ?`)
      .get(a.facilityId) as { address_line: string | null; website: string | null; operator: string | null; brand: string | null; parent: string | null } | undefined) ??
      null);
  const sourceDomain = ev.domain ?? urlDomain(ev.url);
  const own = fac ? facilityOwnSiteDomains(db, fac, known) : [];
  const ownPage = !!sourceDomain && own.some((d) => domainIs(sourceDomain, d) || domainIs(d, sourceDomain));
  let sameSource = false;
  let single = false;
  if (ev.sourceId) {
    sameSource =
      known?.sameSourceAsAddress(a.facilityId, ev.sourceId) ??
      !!db.prepare(`SELECT 1 FROM evidence WHERE subject_type = 'facility' AND subject_id = ? AND field = 'address' AND source_id = ? LIMIT 1`).get(a.facilityId, ev.sourceId);
    const n =
      known?.distinctAddresses(ev.sourceId) ??
      (db.prepare(`SELECT COUNT(DISTINCT LOWER(COALESCE(value, ''))) AS n FROM evidence WHERE field = 'address' AND source_id = ?`).get(ev.sourceId) as { n: number }).n;
    single = Number(n) === 1;
  }
  return {
    routeType: a.routeType,
    label: a.label,
    provenance: a.provenance,
    phoneE164: a.phoneE164,
    phoneKind: a.phoneKind,
    hasEvidence: !!a.evidenceId && (ev.sourceId !== null || ev.quote !== null || ev.status !== null),
    evidenceStatus: ev.status,
    quote: ev.quote,
    sourceDomain,
    sourceUrl: ev.url,
    ownPage,
    sameSourceAsAddress: sameSource,
    singleAddressSource: single,
    facilityStreet: fac?.address_line ?? null,
  };
}

/** Facts for a stored route row; `known` = the pass's RouteFactsLookup (built from the rows it re-checks). */
export function storedRouteFacts(db: DB, r: StoredRouteRow, known?: RouteFactsLookup): RouteFacts {
  return routeFactsFor(
    db,
    {
      facilityId: r.facility_id,
      routeType: r.route_type,
      label: r.label,
      provenance: r.provenance,
      phoneE164: r.p_e164,
      phoneKind: r.p_kind,
      evidenceId: r.e_id,
      evidenceStatus: r.e_status,
      quote: r.e_quote,
      sourceId: r.e_source_id,
      sourceDomain: r.s_domain,
      sourceUrl: r.s_url,
      facility: { address_line: r.f_address_line, website: r.f_website, operator: r.f_operator, brand: r.f_brand, parent: r.f_parent },
    },
    known,
  );
}

/** Rep route decisions: retype (value_json {routeType}) wins over the rules; confirm freezes the stored type. */
export function routeDecisions(db: DB): Map<string, { decision: "retype" | "confirm"; routeType: RouteType | null }> {
  const out = new Map<string, { decision: "retype" | "confirm"; routeType: RouteType | null }>();
  const rows = db
    .prepare(`SELECT subject_key, decision, value_json FROM review_decisions WHERE subject_type = 'route' AND decision IN ('retype', 'confirm') ORDER BY decided_at, id`)
    .all() as { subject_key: string; decision: "retype" | "confirm"; value_json: string | null }[];
  for (const r of rows) {
    let type: RouteType | null = null;
    if (r.value_json) {
      try {
        const v = JSON.parse(r.value_json) as Record<string, unknown> | string;
        const t = typeof v === "string" ? v : (v.routeType ?? v.route_type ?? v.value);
        if (typeof t === "string") type = t as RouteType;
      } catch {
        type = null;
      }
    }
    out.set(r.subject_key, { decision: r.decision, routeType: type });
  }
  return out;
}
