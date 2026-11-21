/**
 * Optional contact enrichment for a facility (Apollo). Search is free and returns candidates with a plain-language
 * match note (employer vs. the site's operator, title vs. the roles asked for, and the limits of Apollo's location
 * filter). Enrichment is a deliberate action for one selected person: the result is saved as an Apollo-provenance
 * contact; any direct dial is stored as an unverified direct_line route, which read.routeScore ranks below a
 * verified facility switchboard until Nick or a call confirms it.
 *
 * Only public identifiers are sent: the operator's domain or name, job titles, the facility city/state, and the
 * Apollo person id. CRM notes, call notes and other private data never leave the server.
 */
import type { DB } from "../db";
import type { ContactView, EnrichPersonRequest, EnrichPersonResponse, PeopleCandidate, PeopleSearchRequest, PeopleSearchResponse } from "../api-types";
import type { EvidenceStatus, FacilityType, PhoneKind, Provenance, RoleCategory } from "../types";
import { HttpError, notFound } from "../http";
import { getFacilityRow, routeViews } from "../read";
import { contactNameReview } from "../calls/facility";
import { addEvidence, audit, upsertContact, upsertPhone, upsertRoute, upsertSource } from "../repo";
import { revalidateAfterWrite } from "../review/revalidate";
import { nowIso } from "../util/ids";
import { parsePhone } from "../util/phone";
import { isoDate } from "../util/time";
import { normalizeDomain, normalizeOrgName, squish, truncate } from "../util/text";
import { classifyRole, cleanEmail } from "../crm/parse";
import { stateName } from "../crm/states";
import { ApolloClient, ApolloError, parseHasDirectPhone, searchPersonName, type ApolloPerson, type ApolloPhoneNumber, type ApolloSearchPerson } from "./apollo";

const PLACEHOLDER_KEYS = new Set(["your-apollo-api-key", "changeme", "xxx"]);

/** Environment variables (process.env or a test double). */
export type Env = Record<string, string | undefined>;

/** Apollo is configured when APOLLO_API_KEY holds a real value (never exposed to the browser). */
export function apolloConfigured(env: Env = process.env): boolean {
  const k = env.APOLLO_API_KEY?.trim();
  return !!k && !PLACEHOLDER_KEYS.has(k.toLowerCase());
}

export function apolloClientFromEnv(env: Env = process.env, fetchImpl?: typeof fetch): ApolloClient | null {
  if (!apolloConfigured(env)) return null;
  return new ApolloClient({ apiKey: env.APOLLO_API_KEY!.trim(), fetchImpl });
}

/** Phone reveal costs extra credits; it is only requested when APOLLO_REVEAL_PHONE=1. */
export function apolloRevealPhone(env: Env = process.env): boolean {
  return env.APOLLO_REVEAL_PHONE === "1";
}

const DEFAULT_TITLES: Record<FacilityType, string[]> = {
  production_plant: ["packaging manager", "packaging engineer", "plant manager", "operations manager", "production manager", "manufacturing engineer", "engineering manager"],
  co_packer: ["packaging manager", "plant manager", "operations manager", "production manager", "packaging engineer", "engineering manager"],
  fulfillment_center: ["fulfillment manager", "warehouse manager", "operations manager", "distribution manager", "logistics manager"],
  distribution_center: ["warehouse manager", "distribution center manager", "operations manager", "logistics manager", "shipping manager"],
  brand_office: ["operations manager", "supply chain manager", "director of operations", "packaging manager"],
  unconfirmed: ["operations manager", "plant manager", "packaging manager", "warehouse manager", "engineering manager"],
};

/** Roles to search for at a facility, by facility type (packaging / plant / operations / engineering / warehouse / fulfillment). */
export function defaultTitles(facilityType: FacilityType): string[] {
  return [...(DEFAULT_TITLES[facilityType] ?? DEFAULT_TITLES.unconfirmed)];
}

export interface EnrichDeps {
  /** Override the client (tests). `null` means not configured. */
  client?: ApolloClient | null;
  env?: Env;
  now?: Date;
}

function toHttp(e: unknown): unknown {
  if (!(e instanceof ApolloError)) return e;
  switch (e.kind) {
    case "auth":
      return new HttpError(502, e.message, "provider_auth");
    case "forbidden":
      return new HttpError(502, e.message, "provider_scope", { code: e.code });
    case "rate_limit":
      return new HttpError(429, e.message, "rate_limited", { retryAfterSeconds: e.retryAfterSeconds });
    case "not_found":
      return new HttpError(404, "Apollo found no record for this person.", "not_found");
    case "validation":
      return new HttpError(502, e.message, "provider_validation", { code: e.code });
    default:
      return new HttpError(502, e.message, "provider_unavailable");
  }
}

interface SiteIdentity {
  facility: NonNullable<ReturnType<typeof getFacilityRow>>;
  orgId: string | null;
  orgName: string | null;
  domain: string | null;
  employerNames: string[]; // normalized operator/brand/parent names + aliases
}

function siteIdentity(db: DB, facilityId: string): SiteIdentity {
  const facility = getFacilityRow(db, facilityId);
  if (!facility) throw notFound("Facility");
  const orgIds = [facility.operator_org_id, facility.brand_org_id, facility.parent_org_id].filter((x): x is string => !!x);
  const orgs = orgIds
    .map((id) => db.prepare(`SELECT id, name, normalized_name, domain FROM organizations WHERE id = ?`).get(id) as
      | { id: string; name: string; normalized_name: string; domain: string | null }
      | undefined)
    .filter((o): o is { id: string; name: string; normalized_name: string; domain: string | null } => !!o);
  const names = new Set<string>();
  for (const o of orgs) {
    names.add(o.normalized_name);
    for (const a of db.prepare(`SELECT normalized_alias FROM org_aliases WHERE org_id = ?`).all(o.id) as { normalized_alias: string }[]) names.add(a.normalized_alias);
  }
  const primary = orgs[0] ?? null;
  const domain = orgs.find((o) => o.domain)?.domain ?? normalizeDomain(facility.website);
  const fallbackName = facility.name.split(/\s+[—–-]\s+/)[0]?.trim() || facility.name;
  return { facility, orgId: primary?.id ?? null, orgName: primary?.name ?? fallbackName, domain, employerNames: [...names] };
}

function employerMatches(employer: string | null | undefined, names: string[]): boolean {
  if (!employer) return false;
  const n = normalizeOrgName(employer);
  if (!n) return false;
  return names.some((x) => x === n || (x.length >= 5 && (n.startsWith(x + " ") || x.startsWith(n + " "))));
}

function titleMatch(title: string | null | undefined, titles: string[]): string | null {
  if (!title) return null;
  const t = ` ${title.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  for (const want of titles) {
    const words = want.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && w !== "the" && w !== "and");
    if (words.length && words.every((w) => t.includes(` ${w}`))) return want;
  }
  return null;
}

/** Why this person may (or may not) be the right contact at this site. */
export function matchNote(
  p: ApolloSearchPerson,
  ctx: { employerNames: string[]; operatorName: string | null; titles: string[]; city: string | null; locationFiltered: boolean },
): string {
  const parts: string[] = [];
  const employer = p.organization?.name?.trim() || null;
  if (!employer) parts.push("Employer not shown.");
  else if (employerMatches(employer, ctx.employerNames)) parts.push(`Works at ${employer}, this site's operator.`);
  else parts.push(`Works at ${employer}${ctx.operatorName ? `, not ${ctx.operatorName}` : ""} — confirm the employer.`);
  const tm = titleMatch(p.title, ctx.titles);
  if (tm) parts.push(`Title fits “${tm}”.`);
  else if (p.title) parts.push(`Title “${truncate(p.title, 60)}” is a similar-title match.`);
  else parts.push("No title listed.");
  parts.push(
    ctx.locationFiltered && ctx.city
      ? `Apollo places the person near ${ctx.city}; that is where they live, not proof they work at this site.`
      : "Apollo cannot confirm which site they work at.",
  );
  return parts.join(" ");
}

export function toCandidate(
  p: ApolloSearchPerson,
  ctx: { employerNames: string[]; operatorName: string | null; titles: string[]; city: string | null; locationFiltered: boolean },
): PeopleCandidate {
  return {
    apolloId: p.id,
    name: searchPersonName(p),
    title: p.title?.trim() || null,
    organizationName: p.organization?.name?.trim() || null,
    hasEmail: typeof p.has_email === "boolean" ? p.has_email : null,
    hasDirectPhone: parseHasDirectPhone(p.has_direct_phone),
    matchNote: matchNote(p, ctx),
  };
}

function cleanTitles(titles: string[] | undefined, facilityType: FacilityType): string[] {
  const out: string[] = [];
  for (const t of titles ?? []) {
    const s = squish(String(t)).slice(0, 80);
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= 20) break;
  }
  return out.length ? out : defaultTitles(facilityType);
}

/** POST /api/enrich/people-search. Not configured -> { configured: false } (HTTP 200), never an error. */
export async function searchPeopleForFacility(db: DB, req: PeopleSearchRequest, deps: EnrichDeps = {}): Promise<PeopleSearchResponse> {
  const env = deps.env ?? process.env;
  const client = deps.client !== undefined ? deps.client : apolloClientFromEnv(env);
  if (!client) return { configured: false, candidates: [], query: {} };
  const site = siteIdentity(db, req.facilityId);
  const f = site.facility;
  const titles = cleanTitles(req.titles, f.facility_type);
  const state = stateName(f.state) ?? f.state ?? null;
  const locations = f.city && state ? [`${f.city}, ${state}`] : [];
  const base = {
    titles,
    domains: site.domain ? [site.domain] : [],
    keywords: site.domain ? null : site.orgName,
    includeSimilarTitles: true,
    perPage: 10,
    page: 1,
  };
  let locationFiltered = locations.length > 0;
  try {
    let result = await client.searchPeople({ ...base, locations });
    // The location filter is where people live; with an employer domain, retry company-wide when it finds no one.
    if (!result.people.length && locations.length && site.domain) {
      result = await client.searchPeople({ ...base, locations: [] });
      locationFiltered = false;
    }
    const ctx = { employerNames: site.employerNames, operatorName: site.orgName, titles, city: f.city, locationFiltered };
    const candidates = result.people.map((p) => toCandidate(p, ctx));
    const query: Record<string, unknown> = {
      organizationDomain: site.domain,
      organizationName: site.domain ? null : site.orgName,
      titles,
      includeSimilarTitles: true,
      personLocations: locationFiltered ? locations : [],
      locationFilterDropped: locations.length > 0 && !locationFiltered,
      perPage: 10,
      page: 1,
      totalEntries: result.totalEntries,
    };
    audit(db, "facility", f.id, "apollo_people_search", { domain: site.domain, titles: titles.length, results: candidates.length });
    return { configured: true, candidates, query };
  } catch (e) {
    throw toHttp(e);
  }
}

/* ------------------------------------------------------------------ */
/* Enrichment                                                          */
/* ------------------------------------------------------------------ */

function phoneKind(typeCd: string | null | undefined): PhoneKind {
  if (typeCd === "work_direct") return "direct";
  if (typeCd === "mobile") return "mobile";
  return "unknown";
}

/** Contact view for one contact (routes include retired ones so nothing is hidden). */
export function contactViewById(db: DB, contactId: string): ContactView | null {
  const c = db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(contactId) as
    | {
        id: string;
        facility_id: string | null;
        full_name: string | null;
        title: string | null;
        target_role: string | null;
        role_category: RoleCategory;
        status: ContactView["status"];
        provenance: Provenance;
        email: string | null;
        referred_by_contact_id: string | null;
        referred_by_text: string | null;
        evidence_id: string | null;
      }
    | undefined;
  if (!c) return null;
  const referrer = c.referred_by_contact_id
    ? ((db.prepare(`SELECT full_name, title, target_role FROM contacts WHERE id = ?`).get(c.referred_by_contact_id) as
        | { full_name: string | null; title: string | null; target_role: string | null }
        | undefined) ?? null)
    : null;
  const ev = c.evidence_id ? (db.prepare(`SELECT status FROM evidence WHERE id = ?`).get(c.evidence_id) as { status: EvidenceStatus } | undefined) : undefined;
  return {
    id: c.id,
    facilityId: c.facility_id,
    fullName: c.full_name,
    title: c.title,
    targetRole: c.target_role,
    roleCategory: c.role_category,
    status: c.status,
    provenance: c.provenance,
    email: c.email,
    referredBy: referrer ? (referrer.full_name ?? referrer.title ?? referrer.target_role) : c.referred_by_text,
    routes: c.facility_id ? routeViews(db, c.facility_id).filter((r) => r.contactId === c.id) : [],
    evidenceStatus: ev?.status ?? null,
    ...contactNameReview(c as unknown as { full_name: string | null } & Record<string, unknown>),
  };
}

/** POST /api/enrich/person: reveal and save one selected person. Not configured -> 400 provider_missing. */
export async function enrichPersonForFacility(db: DB, req: EnrichPersonRequest, deps: EnrichDeps = {}): Promise<EnrichPersonResponse> {
  const env = deps.env ?? process.env;
  const client = deps.client !== undefined ? deps.client : apolloClientFromEnv(env);
  if (!client) throw new HttpError(400, "Apollo is not configured. Add APOLLO_API_KEY to enable people search.", "provider_missing");
  const site = siteIdentity(db, req.facilityId);
  const f = site.facility;
  const revealPhone = apolloRevealPhone(env);
  const now = deps.now ?? new Date();
  const ts = nowIso(now);
  const sourceDate = isoDate(now); // the calendar day in the workspace zone, never the UTC day

  let found: ApolloPerson | null = null;
  let phones: ApolloPhoneNumber[] = [];
  let phoneState: "not_requested" | "no_job" | "pending" | "ready" | "gone" = revealPhone ? "no_job" : "not_requested";
  try {
    const match = await client.matchPerson(req.apolloId, { revealPhone });
    found = match.person;
    if (found && revealPhone && match.phoneEnrichment?.status === "pending" && match.requestIdStr) {
      const poll = await client.pollPhones(match.requestIdStr, found.id, { maxPolls: 3 });
      phones = poll.phones;
      phoneState = poll.status;
    }
  } catch (e) {
    throw toHttp(e);
  }
  if (!found) throw new HttpError(404, "Apollo found no record for this person.", "not_found");
  const person: ApolloPerson = found;

  const name = squish(person.name ?? [person.first_name, person.last_name].filter(Boolean).join(" ")) || null;
  const title = person.title ? truncate(squish(person.title), 120) : null;
  const employer = person.organization?.name?.trim() || null;
  const email = cleanEmail(person.email);
  const verified = (person.email_status ?? "").toLowerCase() === "verified";
  const emailStatus = email ? (verified ? "apollo_verified" : "unverified") : null;

  const saved = db.transaction(() => {
    const sourceId = upsertSource(db, {
      url: `apollo://people/${encodeURIComponent(person.id)}`,
      title: `Apollo profile${name ? ` — ${name}` : ""}`,
      provider: "apollo",
      provenance: "apollo",
      retrievedAt: ts,
    });
    const base = {
      facilityId: f.id,
      orgId: site.orgId,
      fullName: name,
      title: name ? title : null,
      targetRole: name ? null : (title ?? "Apollo contact"),
      roleCategory: classifyRole(title),
      provenance: "apollo" as const,
      email,
      emailStatus,
      apolloPersonId: person.id,
    };
    const contactId = upsertContact(db, base);
    const evidenceId = addEvidence(db, {
      subjectType: "contact",
      subjectId: contactId,
      field: name ? "contact_name" : "contact_title",
      claim: `Apollo lists ${name ?? "this person"}${title ? ` as ${title}` : ""}${employer ? ` at ${employer}` : ""}.`,
      value: name ?? title,
      status: "hypothesis",
      sourceId,
      observedAt: ts,
      provenance: "apollo",
    });
    upsertContact(db, { ...base, evidenceId });
    if (email) {
      addEvidence(db, {
        subjectType: "contact",
        subjectId: contactId,
        field: "email",
        claim: `Apollo email (${verified ? "verified by Apollo" : (person.email_status ?? "unverified")}).`,
        value: email,
        status: "hypothesis",
        sourceId,
        observedAt: ts,
        provenance: "apollo",
      });
      upsertRoute(db, {
        facilityId: f.id,
        contactId,
        email,
        routeType: "email",
        label: verified ? "Email (Apollo-verified)" : "Email (Apollo, unverified)",
        provenance: "apollo",
        sourceDate,
      });
    }
    const revealed: string[] = [];
    for (const p of phones) {
      const raw = p.sanitized_number ?? p.raw_number;
      if (!raw || (p.status_cd ?? "").toLowerCase() === "invalid_number") continue;
      const parsed = parsePhone(raw);
      if (!parsed) continue;
      const kind = phoneKind(p.type_cd);
      const phoneEv = addEvidence(db, {
        subjectType: "contact",
        subjectId: contactId,
        field: "phone",
        claim: `Apollo ${kind === "mobile" ? "mobile" : kind === "direct" ? "direct dial" : "phone"} for ${name ?? "this contact"} (unverified).`,
        value: parsed.e164,
        status: "hypothesis",
        sourceId,
        observedAt: ts,
        provenance: "apollo",
      });
      const phoneId = upsertPhone(db, { raw, kind, facilityId: f.id, orgId: site.orgId, provenance: "apollo", evidenceId: phoneEv, sourceDate });
      if (!phoneId) continue;
      const dnc = p.dnc_status_cd && p.dnc_status_cd !== "not_found" ? ` · DNC status: ${p.dnc_status_cd}` : "";
      upsertRoute(db, {
        facilityId: f.id,
        contactId,
        phoneId,
        routeType: "direct_line",
        label: `${kind === "mobile" ? "Mobile" : kind === "direct" ? "Direct dial" : "Phone"} (Apollo, unverified)${dnc}`,
        provenance: "apollo",
        sourceDate,
      });
      if (!revealed.includes(parsed.display)) revealed.push(parsed.display);
    }
    audit(db, "contact", contactId, "apollo_enrich", { facilityId: f.id, apolloId: person.id, email: !!email, phones: revealed.length });
    return { contactId, revealed };
  }).immediate();

  // The credibility review applies to the new contact and routes right away (scoped to this site): the contact's name
  // status (a malformed or non-person name is held, never recommended), route types, and the next actions, counts and
  // briefs that read this facility. A review failure is logged and never loses the saved contact.
  revalidateAfterWrite(db, now, { facilityIds: [f.id] });

  const notes: string[] = [];
  notes.push(email ? (verified ? "Email verified by Apollo." : "Email saved as unverified.") : "No email returned.");
  if (phoneState === "not_requested") notes.push("Direct dials not requested (set APOLLO_REVEAL_PHONE=1; uses extra credits).");
  else if (saved.revealed.length) notes.push("Direct dial saved as unverified; the facility line stays first until a call confirms it.");
  else if (phoneState === "pending") notes.push("Apollo is still looking up a direct dial. Try again later.");
  else notes.push("No direct dial available.");

  const contact = contactViewById(db, saved.contactId);
  if (!contact) throw new HttpError(500, "Contact was not saved", "internal");
  return { contact, revealed: { email, phones: saved.revealed }, note: notes.join(" ") };
}
