/**
 * Persisting facts extracted from fetched pages (R2b). Every stored fact keeps its quote, source, date and status.
 *
 * Attribution rules (pages are untrusted data):
 *  - A fact belongs to a site only when the same page states that site's street address. On a single-address
 *    page every fact belongs to that site; on a multi-address page a fact belongs to the nearest address within
 *    a short window. Anything else is a company-level statement.
 *  - Phones are routes, never fax lines. A person gets a route only when a number is printed right next to them.
 */
import type { DB } from "../db";
import type { EvidenceStatus, FacilityType, PhoneKind, Provenance, RouteType, TagKind } from "../types";
import { FACILITY_TYPE_LABEL } from "../types";
import {
  addEvidence,
  linkOrgs,
  setFacilityTag,
  upsertContact,
  upsertPhone,
  upsertRoute,
} from "../repo";
import { normalizeStreet } from "../util/text";
import type {
  ExtractedAddress,
  ExtractedFacilityType,
  ExtractedFacts,
  ExtractedPerson,
  ExtractedPhone,
  ExtractedRole,
  ExtractedTag,
} from "./types";
import { cap } from "./researchUtil";
import { isCompanyDescription } from "../review/evidence";
import { classifyRouteType, routeFactsFor } from "../review/routes";

/** A page (or search snippet) with its extracted facts. Text is untrusted data. */
export interface PageDoc {
  url: string;
  sourceId: string;
  title: string | null;
  text: string;
  domain: string | null;
  /** Source date: page publishedAt ?? hit pageAge ?? fetchedAt. */
  observedAt: string;
  /**
   * When this text was retrieved (the page fetch, or the search that returned the snippet). Stored on every claim
   * quoted from it: the source row keeps its first retrieval date (a saved page re-read today stays dated as saved).
   */
  retrievedAt: string | null;
  kind: "page" | "snippet";
  facts: ExtractedFacts;
}

export interface PersistCtx {
  db: DB;
  provenance: Provenance;
  runId: string | null;
}

const NEAR_ADDRESS_WINDOW = 500;
const NEAR_PERSON_WINDOW = 220;

/** Character offset of a quote inside the page text (tolerates whitespace differences). */
export function quoteIndex(text: string, quote: string | null | undefined): number {
  if (!quote) return -1;
  const direct = text.indexOf(quote);
  if (direct >= 0) return direct;
  const head = quote.trim().slice(0, 40);
  if (head.length >= 8) {
    const i = text.indexOf(head);
    if (i >= 0) return i;
  }
  const lowerText = text.toLowerCase();
  const lowerHead = head.toLowerCase();
  return lowerHead.length >= 8 ? lowerText.indexOf(lowerHead) : -1;
}

/** One entry per physical address on the page (same street + ZIP/city counted once). */
export function distinctAddresses(facts: ExtractedFacts): ExtractedAddress[] {
  const seen = new Set<string>();
  const out: ExtractedAddress[] = [];
  for (const a of facts.addresses) {
    if (!a.line || !a.city) continue;
    const key = `${normalizeStreet(a.line)}|${a.zip ? a.zip.slice(0, 5) : a.city.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

/** The address a page offset belongs to: the only address, or the nearest one within the window. */
export function nearestAddress(addresses: ExtractedAddress[], index: number, window = NEAR_ADDRESS_WINDOW): ExtractedAddress | null {
  if (!addresses.length) return null;
  if (addresses.length === 1) return addresses[0];
  if (index < 0) return null;
  let best: ExtractedAddress | null = null;
  let bestDist = Infinity;
  for (const a of addresses) {
    const d = Math.abs(a.index - index);
    if (d < bestDist) {
      best = a;
      bestDist = d;
    }
  }
  return bestDist <= window ? best : null;
}

export function sameAddress(a: ExtractedAddress | null, b: ExtractedAddress): boolean {
  return !!a && normalizeStreet(a.line) === normalizeStreet(b.line) && (a.zip ?? a.city) === (b.zip ?? b.city);
}

/**
 * Tags stated for a specific address on this page (site-specific evidence). A sentence describing the company in
 * general ("Acme is a family-owned snack company", job-posting boilerplate) is a company fact even on a
 * single-address page (U1 §2.3 scope rule).
 */
export function siteTagsFor(doc: PageDoc, addr: ExtractedAddress, addresses: ExtractedAddress[]): ExtractedTag[] {
  return doc.facts.tags.filter((t) => !isCompanyDescription(t.quote) && sameAddress(nearestAddress(addresses, quoteIndex(doc.text, t.quote)), addr));
}

/** Tags on the page that no address claims (company-level statements), including company descriptions. */
export function companyLevelTags(doc: PageDoc, addresses: ExtractedAddress[]): ExtractedTag[] {
  if (!addresses.length) return doc.facts.tags;
  return doc.facts.tags.filter((t) => isCompanyDescription(t.quote) || !nearestAddress(addresses, quoteIndex(doc.text, t.quote)));
}

/** Facility type stated for an address (nearest type mention; production beats a bare office mention). */
export function facilityTypeFor(doc: PageDoc, addr: ExtractedAddress, addresses: ExtractedAddress[]): ExtractedFacilityType | null {
  const own = doc.facts.facilityTypes.filter((t) => sameAddress(nearestAddress(addresses, quoteIndex(doc.text, t.quote)), addr));
  if (!own.length) return null;
  const operating = own.filter((t) => t.type !== "brand_office" && t.type !== "unconfirmed");
  const pool = operating.length ? operating : own;
  pool.sort((a, b) => Math.abs(quoteIndex(doc.text, a.quote) - addr.index) - Math.abs(quoteIndex(doc.text, b.quote) - addr.index));
  return pool[0];
}

export function formatAddress(a: ExtractedAddress): string {
  return `${a.line}, ${a.city}, ${a.state}${a.zip ? ` ${a.zip}` : ""}`;
}

/* ------------------------------------------------------------------ */
/* Evidence writers                                                    */
/* ------------------------------------------------------------------ */

export function recordAddress(c: PersistCtx, doc: PageDoc, facilityId: string, addr: ExtractedAddress, operatorName: string): string {
  return addEvidence(c.db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "address",
    claim: `${operatorName} site address: ${formatAddress(addr)}`,
    value: formatAddress(addr),
    status: "published",
    quote: addr.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
}

export function recordFacilityType(c: PersistCtx, doc: PageDoc, facilityId: string, t: ExtractedFacilityType): string {
  return addEvidence(c.db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "facility_type",
    claim: `${FACILITY_TYPE_LABEL[t.type as FacilityType] ?? cap(t.type)} (stated on ${doc.domain ?? "the source page"})`,
    value: t.type,
    status: "published",
    quote: t.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
}

const KIND_WORD: Record<TagKind, string> = {
  product: "Product",
  pack_format: "Pack format",
  work_step: "Work step",
  process: "Process",
};

/** A tag stated on a page that also states this site's address: facility tag "published". */
export function recordSiteTag(c: PersistCtx, doc: PageDoc, facilityId: string, tag: ExtractedTag): string {
  const evId = addEvidence(c.db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: tag.kind,
    claim: `${KIND_WORD[tag.kind]}: ${tag.value} (stated with this site's address on ${doc.domain ?? "the source page"})`,
    value: tag.value,
    status: "published",
    quote: tag.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  setFacilityTag(c.db, facilityId, tag.kind, tag.value, "published", evId);
  return evId;
}

/** A tag stated only at company level: organization evidence "published" (sites get a hypothesis tag separately). */
export function recordCompanyTag(c: PersistCtx, doc: PageDoc, orgId: string, orgName: string, tag: ExtractedTag): string {
  return addEvidence(c.db, {
    subjectType: "organization",
    subjectId: orgId,
    field: tag.kind,
    claim: `${KIND_WORD[tag.kind]}: ${tag.value} — stated by ${orgName} company-wide (no site named on ${doc.domain ?? "the page"})`,
    value: tag.value,
    status: "published",
    quote: tag.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
}

/** Company-level statement applied to a site as a hypothesis (never "confirmed at" the site). */
export function applyCompanyTagToSite(c: PersistCtx, facilityId: string, kind: TagKind, value: string, orgEvidenceId: string): void {
  setFacilityTag(c.db, facilityId, kind, value, "hypothesis", orgEvidenceId);
}

/**
 * First-pass route type for a published phone (before the credibility rule in recordPhoneRoute refines it):
 * direct / a person's line -> direct line; corporate label -> corporate office; near the site's address ->
 * facility switchboard (re-checked: only a number printed with this site's street address on the operator's own
 * page stays a switchboard; footer, toll-free and directory numbers become a company line).
 */
export function routeTypeForPhone(p: ExtractedPhone, nearAddress: boolean, forPerson: boolean): RouteType | null {
  if (p.isFax) return null;
  if (p.kind === "direct") return "direct_line";
  // A number printed right next to a named person (and not labeled as a main/office line) is their line.
  if (forPerson && (p.kind === "mobile" || p.kind === "unknown")) return "direct_line";
  if (p.kind === "corporate") return "corporate_office";
  return nearAddress ? "facility_switchboard" : "corporate_office";
}

function phoneKindFor(p: ExtractedPhone, routeType: RouteType): PhoneKind {
  if (p.kind !== "unknown") return p.kind;
  return routeType === "facility_switchboard" ? "switchboard" : routeType === "corporate_office" ? "corporate" : "unknown";
}

export interface PhoneRouteResult {
  phoneId: string;
  routeId: string | null;
  evidenceId: string;
}

/** Store a published phone and its route for a facility (optionally paired with a contact). */
export function recordPhoneRoute(
  c: PersistCtx,
  doc: PageDoc,
  args: { facilityId: string; orgId: string | null; phone: ExtractedPhone; nearAddress: boolean; contactId?: string | null; labelPrefix?: string | null },
): PhoneRouteResult | null {
  const p = args.phone;
  const firstType = routeTypeForPhone(p, args.nearAddress, !!args.contactId);
  if (!firstType) return null;
  const label = [args.labelPrefix, p.label ? cap(p.label) : null].filter(Boolean).join(" — ") || null;
  const evId = addEvidence(c.db, {
    subjectType: args.contactId ? "contact" : "facility",
    subjectId: args.contactId ?? args.facilityId,
    field: "phone",
    claim: `${label ?? "Business phone"}: ${p.display}${p.extension ? ` ext. ${p.extension}` : ""}`,
    value: p.e164,
    status: "published",
    quote: p.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  // The same route-type rule the credibility review applies to stored routes (src/lib/review/routes.ts).
  let routeType: RouteType = firstType;
  if (firstType !== "direct_line") {
    const verdict = classifyRouteType(
      routeFactsFor(c.db, {
        facilityId: args.facilityId,
        routeType: firstType,
        label,
        provenance: c.provenance,
        phoneE164: p.e164,
        phoneKind: p.kind,
        evidenceId: evId,
        evidenceStatus: "published",
        quote: p.quote,
        sourceId: doc.sourceId,
        sourceDomain: doc.domain,
        sourceUrl: doc.url,
      }),
    );
    if (verdict) routeType = verdict.routeType;
  }
  const phoneId = upsertPhone(c.db, {
    raw: p.extension ? `${p.e164} x${p.extension}` : p.e164,
    kind: phoneKindFor(p, routeType),
    facilityId: args.nearAddress ? args.facilityId : null,
    orgId: args.orgId,
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
  if (!phoneId) return null;
  const routeId = upsertRoute(c.db, {
    facilityId: args.facilityId,
    contactId: args.contactId ?? null,
    phoneId,
    routeType,
    label,
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
  return { phoneId, routeId, evidenceId: evId };
}

/** Store a company-level phone (no site on the page): kept on the organization until a site is selected. */
export function recordOrgPhone(c: PersistCtx, doc: PageDoc, orgId: string, p: ExtractedPhone): string | null {
  if (p.isFax) return null;
  const evId = addEvidence(c.db, {
    subjectType: "organization",
    subjectId: orgId,
    field: "phone",
    claim: `${p.label ? cap(p.label) : "Company phone"} (no site stated): ${p.display}${p.extension ? ` ext. ${p.extension}` : ""}`,
    value: p.e164,
    status: "published",
    quote: p.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  return upsertPhone(c.db, {
    raw: p.extension ? `${p.e164} x${p.extension}` : p.e164,
    kind: p.kind === "unknown" ? "corporate" : p.kind,
    orgId,
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
}

/** Phones printed next to a person on the page. */
export function phonesNextTo(doc: PageDoc, quote: string, window = NEAR_PERSON_WINDOW): ExtractedPhone[] {
  const i = quoteIndex(doc.text, quote);
  if (i < 0) return [];
  const end = i + quote.length;
  return doc.facts.phones.filter((p) => !p.isFax && (Math.abs(p.index - i) <= window || Math.abs(p.index - end) <= window));
}

/** A published person (name printed next to a title). */
export function recordPerson(
  c: PersistCtx,
  doc: PageDoc,
  args: { facilityId: string | null; orgId: string | null; person: ExtractedPerson },
): string {
  const p = args.person;
  const contactId = upsertContact(c.db, {
    facilityId: args.facilityId,
    orgId: args.orgId,
    fullName: p.fullName,
    title: p.title,
    roleCategory: p.roleCategory,
    provenance: c.provenance,
  });
  const evId = addEvidence(c.db, {
    subjectType: "contact",
    subjectId: contactId,
    field: "contact_name",
    claim: `${p.fullName} — ${p.title} (named on ${doc.domain ?? "the source page"})`,
    value: p.fullName,
    status: "published",
    quote: p.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  upsertContact(c.db, {
    facilityId: args.facilityId,
    orgId: args.orgId,
    fullName: p.fullName,
    title: p.title,
    roleCategory: p.roleCategory,
    provenance: c.provenance,
    evidenceId: evId,
  });
  return contactId;
}

const ASKABLE_CATEGORIES = new Set(["packaging", "plant_ops", "engineering", "warehouse", "fulfillment"]);
const NOT_ASKABLE = /maintenance|sanitation|electrician|janitor|security|sales|marketing|human resources|\bhr\b|account|financ|receptionist|front desk/i;

/** Roles worth asking for about the packing work (packaging, plant operations, engineering, warehouse, fulfillment). */
export function askableRole(r: ExtractedRole): boolean {
  return ASKABLE_CATEGORIES.has(r.roleCategory) && !NOT_ASKABLE.test(r.title);
}

/**
 * A role mentioned without a name: a role-only contact (the person to ask for). Kept as a hypothesis — a page
 * naming a role (or a planned hire) does not confirm that someone in that role works at this site.
 */
export function recordRole(c: PersistCtx, doc: PageDoc, args: { facilityId: string | null; orgId: string | null; role: ExtractedRole }): string {
  const r = args.role;
  const targetRole = cap(r.title);
  const contactId = upsertContact(c.db, {
    facilityId: args.facilityId,
    orgId: args.orgId,
    targetRole,
    roleCategory: r.roleCategory,
    provenance: c.provenance,
  });
  const evId = addEvidence(c.db, {
    subjectType: "contact",
    subjectId: contactId,
    field: "target_role",
    claim: `Role mentioned on ${doc.domain ?? "the source page"}: ${targetRole} (no name given; unconfirmed at this site)`,
    value: targetRole,
    status: "hypothesis",
    quote: r.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  upsertContact(c.db, { facilityId: args.facilityId, orgId: args.orgId, targetRole, roleCategory: r.roleCategory, provenance: c.provenance, evidenceId: evId });
  return contactId;
}

/** A published email: kept as an email route (fallback), paired with a contact when printed next to them. */
export function recordEmail(
  c: PersistCtx,
  doc: PageDoc,
  args: { facilityId: string; contactId?: string | null; email: string; quote: string },
): string {
  const evId = addEvidence(c.db, {
    subjectType: args.contactId ? "contact" : "facility",
    subjectId: args.contactId ?? args.facilityId,
    field: "email",
    claim: `Published email: ${args.email}`,
    value: args.email.toLowerCase(),
    status: "published",
    quote: args.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  return upsertRoute(c.db, {
    facilityId: args.facilityId,
    contactId: args.contactId ?? null,
    email: args.email.toLowerCase(),
    routeType: "email",
    label: "Email (published)",
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
}

const REL_WORDS: Record<string, string> = {
  brand_of: "is a brand of",
  operated_by: "is operated by",
  subsidiary_of: "is a subsidiary of",
  parent_of: "is the parent of",
  manufactured_by: "is manufactured by",
  fulfilled_by: "is fulfilled by",
  acquired_by: "was acquired by",
  related: "is related to",
};

/** A relationship stated on a page between two organizations (evidence on the subject org + org_relationships row). */
export function recordRelationship(
  c: PersistCtx,
  doc: PageDoc,
  args: { fromOrgId: string; toOrgId: string; fromName: string; toName: string; relation: string; quote: string; status?: EvidenceStatus },
): string {
  const evId = addEvidence(c.db, {
    subjectType: "organization",
    subjectId: args.fromOrgId,
    field: "relationship",
    claim: `${args.fromName} ${REL_WORDS[args.relation] ?? args.relation.replace(/_/g, " ")} ${args.toName} (${doc.domain ?? "source page"})`,
    value: args.relation,
    status: args.status ?? "published",
    quote: args.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  linkOrgs(c.db, args.fromOrgId, args.toOrgId, args.relation, args.status ?? "published", evId);
  return evId;
}

/** Mark facilities as researched (research-to-first-dial metric) without overwriting an earlier date. */
export function markResearched(db: DB, facilityIds: string[], nowIso: string): void {
  const stmt = db.prepare(`UPDATE facilities SET first_researched_at = COALESCE(first_researched_at, ?) WHERE id = ?`);
  for (const id of new Set(facilityIds)) stmt.run(nowIso, id);
}
