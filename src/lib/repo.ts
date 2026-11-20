/**
 * Shared write helpers for core entities. Every module (research, batch, import, calls, enrichment)
 * creates organizations, facilities, contacts, phones, routes, sources and evidence through these
 * functions so dedupe keys and merge rules stay consistent:
 *
 * - Upserts are idempotent: the same natural key always resolves to the same row.
 * - Merges only fill blanks or upgrade evidence status; they never overwrite Nick's corrections.
 * - Retired routes and disconnected numbers are never re-activated by research or import.
 */
import type { DB } from "./db";
import { newId, stableId, nowIso } from "./util/ids";
import { normalizeDomain, normalizeOrgName, normalizeStreet, squish, truncate } from "./util/text";
import { parsePhone } from "./util/phone";
import type {
  EvidenceStatus,
  FacilityType,
  PhoneKind,
  Provenance,
  RoleCategory,
  RouteType,
  TagKind,
} from "./types";

/* ------------------------------------------------------------------ */
/* Evidence status ordering                                            */
/* ------------------------------------------------------------------ */

const STATUS_RANK: Record<EvidenceStatus, number> = {
  hypothesis: 0,
  published: 1,
  call_confirmed: 2,
  rep_confirmed: 3,
};

export function strongerStatus(a: EvidenceStatus, b: EvidenceStatus): EvidenceStatus {
  return STATUS_RANK[a] >= STATUS_RANK[b] ? a : b;
}

const PROVENANCE_RANK: Record<Provenance, number> = {
  fixture: 0,
  saved: 1,
  import: 2,
  apollo: 2,
  live: 3,
  manual: 4,
  call: 4,
};

export function strongerProvenance(a: Provenance, b: Provenance): Provenance {
  return PROVENANCE_RANK[a] >= PROVENANCE_RANK[b] ? a : b;
}

/* ------------------------------------------------------------------ */
/* Sources                                                             */
/* ------------------------------------------------------------------ */

export interface SourceInput {
  url: string;
  title?: string | null;
  provider: string; // claude | fetch | saved | import | fixture | manual | apollo | geocoder
  provenance: Provenance;
  publishedAt?: string | null;
  retrievedAt: string;
  snippet?: string | null;
}

export function upsertSource(db: DB, s: SourceInput): string {
  const id = stableId("src", s.url);
  let domain: string | null = null;
  try {
    domain = normalizeDomain(new URL(s.url).hostname);
  } catch {
    domain = null;
  }
  db.prepare(
    `INSERT INTO sources (id, url, title, domain, provider, provenance, published_at, retrieved_at, snippet, created_at)
     VALUES (@id, @url, @title, @domain, @provider, @provenance, @publishedAt, @retrievedAt, @snippet, @createdAt)
     ON CONFLICT(url) DO UPDATE SET
       title = COALESCE(sources.title, excluded.title),
       snippet = COALESCE(sources.snippet, excluded.snippet),
       published_at = COALESCE(sources.published_at, excluded.published_at)`,
  ).run({
    id,
    url: s.url,
    title: s.title ? truncate(squish(s.title), 300) : null,
    domain,
    provider: s.provider,
    provenance: s.provenance,
    publishedAt: s.publishedAt ?? null,
    retrievedAt: s.retrievedAt,
    snippet: s.snippet ? truncate(squish(s.snippet), 1000) : null,
    createdAt: nowIso(),
  });
  return (db.prepare(`SELECT id FROM sources WHERE url = ?`).get(s.url) as { id: string }).id;
}

/* ------------------------------------------------------------------ */
/* Evidence                                                            */
/* ------------------------------------------------------------------ */

export interface EvidenceInput {
  subjectType: "organization" | "facility" | "contact" | "phone" | "relationship" | "brief" | "match";
  subjectId: string;
  field: string;
  claim: string;
  value?: string | null;
  status: EvidenceStatus;
  quote?: string | null;
  sourceId?: string | null;
  observedAt: string;
  provenance: Provenance;
  runId?: string | null;
  /**
   * When the quote was retrieved (live / fixture research: the fetch or search time). Leave null for saved and
   * imported evidence, which keeps its source's original date. An existing claim keeps the date its stored quote
   * was retrieved.
   */
  retrievedAt?: string | null;
}

export function addEvidence(db: DB, e: EvidenceInput): string {
  const key = [e.subjectType, e.subjectId, e.field, (e.value ?? e.claim).toLowerCase(), e.sourceId ?? ""].join("|");
  const existing = db.prepare(`SELECT id, status FROM evidence WHERE dedupe_key = ?`).get(key) as
    | { id: string; status: EvidenceStatus }
    | undefined;
  if (existing) {
    const s = strongerStatus(existing.status, e.status);
    if (s !== existing.status) db.prepare(`UPDATE evidence SET status = ? WHERE id = ?`).run(s, existing.id);
    return existing.id;
  }
  const id = newId("ev");
  db.prepare(
    `INSERT INTO evidence (id, dedupe_key, subject_type, subject_id, field, claim, value, status, quote, source_id, observed_at, provenance, run_id, created_at, retrieved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    key,
    e.subjectType,
    e.subjectId,
    e.field,
    truncate(squish(e.claim), 600),
    e.value ?? null,
    e.status,
    e.quote ? truncate(squish(e.quote), 600) : null,
    e.sourceId ?? null,
    e.observedAt,
    e.provenance,
    e.runId ?? null,
    nowIso(),
    e.retrievedAt ?? null,
  );
  return id;
}

/* ------------------------------------------------------------------ */
/* Organizations and aliases                                           */
/* ------------------------------------------------------------------ */

export interface OrgInput {
  name: string;
  domain?: string | null;
  website?: string | null;
  orgKind?: "company" | "brand" | "operator" | "parent" | "formic_customer";
  provenance: Provenance;
  aliases?: string[];
  sourceId?: string | null;
}

/** Resolve an organization by normalized name, alias or domain. */
export function findOrganization(db: DB, q: { name?: string | null; domain?: string | null }): string | null {
  if (q.name) {
    const n = normalizeOrgName(q.name);
    if (n) {
      const byName = db.prepare(`SELECT id FROM organizations WHERE normalized_name = ?`).get(n) as { id: string } | undefined;
      if (byName) return byName.id;
      const byAlias = db.prepare(`SELECT org_id AS id FROM org_aliases WHERE normalized_alias = ? LIMIT 1`).get(n) as
        | { id: string }
        | undefined;
      if (byAlias) return byAlias.id;
    }
  }
  const d = normalizeDomain(q.domain ?? null);
  if (d) {
    const byDomain = db.prepare(`SELECT id FROM organizations WHERE domain = ? LIMIT 1`).get(d) as { id: string } | undefined;
    if (byDomain) return byDomain.id;
  }
  return null;
}

export function upsertOrganization(db: DB, o: OrgInput): string {
  const now = nowIso();
  const domain = normalizeDomain(o.domain ?? o.website ?? null);
  let id = findOrganization(db, { name: o.name, domain });
  if (!id) {
    id = stableId("org", normalizeOrgName(o.name));
    db.prepare(
      `INSERT INTO organizations (id, name, normalized_name, domain, website, org_kind, provenance, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(normalized_name) DO NOTHING`,
    ).run(id, squish(o.name), normalizeOrgName(o.name), domain, o.website ?? null, o.orgKind ?? "company", o.provenance, now, now);
    id = (db.prepare(`SELECT id FROM organizations WHERE normalized_name = ?`).get(normalizeOrgName(o.name)) as { id: string }).id;
  } else {
    db.prepare(
      `UPDATE organizations SET domain = COALESCE(domain, ?), website = COALESCE(website, ?), updated_at = ? WHERE id = ?`,
    ).run(domain, o.website ?? null, now, id);
  }
  for (const a of o.aliases ?? []) addAlias(db, id, a, o.provenance, o.sourceId ?? null);
  return id;
}

export function addAlias(db: DB, orgId: string, alias: string, provenance: Provenance, sourceId: string | null = null): void {
  const n = normalizeOrgName(alias);
  if (!n) return;
  const org = db.prepare(`SELECT normalized_name FROM organizations WHERE id = ?`).get(orgId) as { normalized_name: string } | undefined;
  if (!org || org.normalized_name === n) return;
  db.prepare(
    `INSERT INTO org_aliases (id, org_id, alias, normalized_alias, source_id, provenance, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(org_id, normalized_alias) DO NOTHING`,
  ).run(newId("alias"), orgId, squish(alias), n, sourceId, provenance, nowIso());
}

/** All names (canonical + aliases) and the domain for an organization — used for self-match exclusion. */
export function orgIdentity(db: DB, orgId: string): { names: string[]; normalized: string[]; domain: string | null } {
  const org = db.prepare(`SELECT name, normalized_name, domain FROM organizations WHERE id = ?`).get(orgId) as
    | { name: string; normalized_name: string; domain: string | null }
    | undefined;
  if (!org) return { names: [], normalized: [], domain: null };
  const aliases = db.prepare(`SELECT alias, normalized_alias FROM org_aliases WHERE org_id = ?`).all(orgId) as {
    alias: string;
    normalized_alias: string;
  }[];
  return {
    names: [org.name, ...aliases.map((a) => a.alias)],
    normalized: [org.normalized_name, ...aliases.map((a) => a.normalized_alias)],
    domain: org.domain,
  };
}

export function linkOrgs(
  db: DB,
  fromOrgId: string,
  toOrgId: string,
  relation: string,
  status: EvidenceStatus,
  evidenceId: string | null = null,
): void {
  if (fromOrgId === toOrgId) return;
  const existing = db
    .prepare(`SELECT id, status FROM org_relationships WHERE from_org_id = ? AND to_org_id = ? AND relation = ?`)
    .get(fromOrgId, toOrgId, relation) as { id: string; status: EvidenceStatus } | undefined;
  if (existing) {
    db.prepare(`UPDATE org_relationships SET status = ?, evidence_id = COALESCE(evidence_id, ?) WHERE id = ?`).run(
      strongerStatus(existing.status, status),
      evidenceId,
      existing.id,
    );
    return;
  }
  db.prepare(
    `INSERT INTO org_relationships (id, from_org_id, to_org_id, relation, status, evidence_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(newId("rel"), fromOrgId, toOrgId, relation, status, evidenceId, nowIso());
}

/* ------------------------------------------------------------------ */
/* Facilities                                                          */
/* ------------------------------------------------------------------ */

export interface FacilityInput {
  name: string;
  operatorOrgId?: string | null;
  brandOrgId?: string | null;
  parentOrgId?: string | null;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  lat?: number | null;
  lng?: number | null;
  facilityType?: FacilityType;
  facilityTypeStatus?: EvidenceStatus;
  timezone?: string;
  website?: string | null;
  provenance: Provenance;
  isDemo?: boolean;
  researchedAt?: string | null;
}

export function facilityKeys(f: Pick<FacilityInput, "name" | "operatorOrgId" | "addressLine" | "city" | "state" | "zip">): {
  addressKey: string | null;
  orgCityKey: string;
} {
  const zip5 = f.zip ? f.zip.slice(0, 5) : null;
  const addressKey = f.addressLine
    ? zip5
      ? `addr:${normalizeStreet(f.addressLine)}|${zip5}`
      : f.city
        ? `addr:${normalizeStreet(f.addressLine)}|${f.city.toLowerCase().trim()}|${(f.state ?? "").toLowerCase()}`
        : null
    : null;
  const orgCityKey = `org:${f.operatorOrgId ?? normalizeOrgName(f.name)}|${(f.city ?? "").toLowerCase().trim()}|${(f.state ?? "").toLowerCase()}`;
  return { addressKey, orgCityKey };
}

const TYPE_UNSET: FacilityType = "unconfirmed";

/** Research provenances: their sites come from pages, so an operator + city match alone is ambiguous, never a merge. */
const RESEARCH_PROVENANCE = new Set<Provenance>(["live", "saved", "fixture", "apollo"]);

/**
 * A research site with a street address arriving where the same operator has a record in the same city WITHOUT a
 * street (the old silent merge, which filled the street into the city-only record and so "verified" it). For research
 * this is ambiguous (U1 §2.2): upsertFacility keeps the records separate and records a possible_duplicate link; the
 * revalidation pass holds the newer, uncurated one for review. CRM import and rep entries keep the merge, since those
 * rows map an account to its known site.
 */
function separatesFromCityOnly(f: FacilityInput): boolean {
  return RESEARCH_PROVENANCE.has(f.provenance) && !!f.addressLine && !!facilityKeys(f).addressKey;
}

export function ambiguousSameOperatorCity(db: DB, f: FacilityInput): string[] {
  if (!separatesFromCityOnly(f) || !f.operatorOrgId || !f.city) return [];
  return (
    db
      .prepare(
        `SELECT id FROM facilities WHERE operator_org_id = ? AND lower(city) = lower(?) AND COALESCE(lower(state),'') = COALESCE(lower(?),'')
           AND address_line IS NULL ORDER BY created_at, id`,
      )
      .all(f.operatorOrgId, f.city, f.state ?? null) as { id: string }[]
  ).map((x) => x.id);
}

function sameDomain(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/** Org ids plus the orgs linked to them (aliases share an id; brand / parent / operator relationships one hop away). */
function relatedOrgIds(db: DB, ids: string[]): Set<string> {
  const out = new Set(ids);
  if (!ids.length) return out;
  const ph = ids.map(() => "?").join(",");
  const rows = db
    .prepare(`SELECT from_org_id, to_org_id FROM org_relationships WHERE from_org_id IN (${ph}) OR to_org_id IN (${ph})`)
    .all(...ids, ...ids) as { from_org_id: string; to_org_id: string }[];
  for (const r of rows) {
    out.add(r.from_org_id);
    out.add(r.to_org_id);
  }
  return out;
}

function occupantIdentity(db: DB, ids: string[], website: string | null | undefined): { domains: string[]; names: string[] } {
  const domains = new Set<string>();
  const names = new Set<string>();
  const w = normalizeDomain(website ?? null);
  if (w) domains.add(w);
  for (const id of ids) {
    const o = db.prepare(`SELECT domain, website, normalized_name FROM organizations WHERE id = ?`).get(id) as
      | { domain: string | null; website: string | null; normalized_name: string | null }
      | undefined;
    if (!o) continue;
    for (const d of [normalizeDomain(o.domain), normalizeDomain(o.website)]) if (d) domains.add(d);
    if (o.normalized_name) names.add(o.normalized_name);
    for (const a of db.prepare(`SELECT normalized_alias FROM org_aliases WHERE org_id = ?`).all(id) as { normalized_alias: string }[]) names.add(a.normalized_alias);
  }
  return { domains: [...domains], names: [...names] };
}

/**
 * May a research page at an existing record's street line describe that record? Two businesses can share a building
 * (spec §3: "Support distinct tenants or sites sharing an address or domain"), so an address-key hit for live / saved
 * research is accepted only when the identities are compatible: one side names no operator yet (the page fills it
 * in), the same or a related organization, a shared own domain, or the same normalized business name. Otherwise the
 * page becomes its own facility and the duplicates pass classifies the pair (distinct when their own domains differ,
 * otherwise a possible duplicate held for review). CRM import and rep entries keep the address merge.
 */
function compatibleOccupant(db: DB, existingId: string, f: FacilityInput): boolean {
  if (!RESEARCH_PROVENANCE.has(f.provenance)) return true;
  const incoming = [...new Set([f.operatorOrgId, f.brandOrgId, f.parentOrgId].filter((x): x is string => !!x))];
  if (!incoming.length) return true;
  const cur = db.prepare(`SELECT name, display_name, operator_org_id, brand_org_id, parent_org_id, website FROM facilities WHERE id = ?`).get(existingId) as
    | { name: string; display_name: string | null; operator_org_id: string | null; brand_org_id: string | null; parent_org_id: string | null; website: string | null }
    | undefined;
  if (!cur) return true;
  const current = [...new Set([cur.operator_org_id, cur.brand_org_id, cur.parent_org_id].filter((x): x is string => !!x))];
  if (!current.length) return true;
  const rel = relatedOrgIds(db, current);
  if (incoming.some((id) => rel.has(id))) return true;
  const a = occupantIdentity(db, current, cur.website);
  const b = occupantIdentity(db, incoming, f.website);
  if (a.domains.length && b.domains.length) return a.domains.some((d) => b.domains.some((e) => sameDomain(d, e)));
  const prefix = (n: string) => normalizeOrgName(n.split(" — ")[0]);
  const namesA = new Set([...a.names, prefix(cur.name), ...(cur.display_name ? [prefix(cur.display_name)] : [])].filter(Boolean));
  const namesB = new Set([...b.names, prefix(f.name)].filter(Boolean));
  return [...namesA].some((x) => namesB.has(x));
}

/** Find an existing facility for the same physical site (address first, then operator + city). */
export function findFacility(db: DB, f: FacilityInput): string | null {
  const { addressKey, orgCityKey } = facilityKeys(f);
  if (addressKey) {
    const r = db.prepare(`SELECT id FROM facilities WHERE dedupe_key = ?`).get(addressKey) as { id: string } | undefined;
    if (r && compatibleOccupant(db, r.id, f)) return r.id;
    if (f.addressLine) {
      const zip5 = f.zip ? f.zip.slice(0, 5) : null;
      const rows = db
        .prepare(`SELECT id, address_line, zip, city FROM facilities WHERE address_line IS NOT NULL`)
        .all() as { id: string; address_line: string; zip: string | null; city: string | null }[];
      const norm = normalizeStreet(f.addressLine);
      const hit = rows.find(
        (x) =>
          normalizeStreet(x.address_line) === norm &&
          ((zip5 && x.zip && x.zip.slice(0, 5) === zip5) || (f.city && x.city && x.city.toLowerCase() === f.city.toLowerCase())) &&
          compatibleOccupant(db, x.id, f),
      );
      if (hit) return hit.id;
    }
  }
  const r2 = db.prepare(`SELECT id, address_line FROM facilities WHERE dedupe_key = ?`).get(orgCityKey) as
    | { id: string; address_line: string | null }
    | undefined;
  const separate = separatesFromCityOnly(f);
  if (r2 && (!f.addressLine || !r2.address_line || normalizeStreet(r2.address_line) === normalizeStreet(f.addressLine))) {
    if (!(separate && !r2.address_line)) return r2.id;
  }
  // Same operator + city without a street address on one side: the same site, except a research street address
  // against a city-only record (ambiguous — kept separate and linked as a possible duplicate, see upsertFacility).
  if (f.operatorOrgId && f.city) {
    const r3 = db
      .prepare(
        `SELECT id, address_line FROM facilities WHERE operator_org_id = ? AND lower(city) = lower(?) AND COALESCE(lower(state),'') = COALESCE(lower(?),'')`,
      )
      .all(f.operatorOrgId, f.city, f.state ?? null) as { id: string; address_line: string | null }[];
    const compatible = r3.filter((x) => !x.address_line || !f.addressLine || normalizeStreet(x.address_line) === normalizeStreet(f.addressLine));
    if (compatible.length === 1 && !(separate && !compatible[0].address_line)) return compatible[0].id;
  }
  return null;
}

export function upsertFacility(db: DB, f: FacilityInput): string {
  const now = nowIso();
  const existingId = findFacility(db, f);
  if (existingId) {
    const cur = db.prepare(`SELECT * FROM facilities WHERE id = ?`).get(existingId) as Record<string, unknown>;
    const curType = cur.facility_type as FacilityType;
    const curTypeStatus = cur.facility_type_status as EvidenceStatus;
    let type = curType;
    let typeStatus = curTypeStatus;
    if (f.facilityType && f.facilityType !== TYPE_UNSET) {
      const incoming = f.facilityTypeStatus ?? "hypothesis";
      if (curType === TYPE_UNSET || STATUS_RANK[incoming] > STATUS_RANK[curTypeStatus]) {
        type = f.facilityType;
        typeStatus = incoming;
      }
    }
    db.prepare(
      `UPDATE facilities SET
         operator_org_id = COALESCE(operator_org_id, @operatorOrgId),
         brand_org_id = COALESCE(brand_org_id, @brandOrgId),
         parent_org_id = COALESCE(parent_org_id, @parentOrgId),
         address_line = COALESCE(address_line, @addressLine),
         city = COALESCE(city, @city),
         state = COALESCE(state, @state),
         zip = COALESCE(zip, @zip),
         lat = COALESCE(lat, @lat),
         lng = COALESCE(lng, @lng),
         website = COALESCE(website, @website),
         facility_type = @type,
         facility_type_status = @typeStatus,
         provenance = @provenance,
         is_demo = @isDemo,
         first_researched_at = COALESCE(first_researched_at, @researchedAt),
         updated_at = @now
       WHERE id = @id`,
    ).run({
      id: existingId,
      operatorOrgId: f.operatorOrgId ?? null,
      brandOrgId: f.brandOrgId ?? null,
      parentOrgId: f.parentOrgId ?? null,
      addressLine: f.addressLine ?? null,
      city: f.city ?? null,
      state: f.state ?? null,
      zip: f.zip ?? null,
      lat: f.lat ?? null,
      lng: f.lng ?? null,
      website: f.website ?? null,
      type,
      typeStatus,
      provenance: strongerProvenance(cur.provenance as Provenance, f.provenance),
      isDemo: Number(cur.is_demo) === 1 && (f.isDemo ?? false) ? 1 : 0,
      researchedAt: f.researchedAt ?? null,
      now,
    });
    return existingId;
  }
  const { addressKey, orgCityKey } = facilityKeys(f);
  const ambiguous = ambiguousSameOperatorCity(db, f);
  const id = newId("fac");
  // A second business at a street line another record already holds (compatibleOccupant said no): its own key.
  let key = addressKey ?? orgCityKey;
  if (db.prepare(`SELECT 1 FROM facilities WHERE dedupe_key = ?`).get(key)) {
    const base = `${key}|op:${f.operatorOrgId ?? f.brandOrgId ?? normalizeOrgName(f.name.split(" — ")[0])}`;
    key = base;
    for (let n = 2; db.prepare(`SELECT 1 FROM facilities WHERE dedupe_key = ?`).get(key); n++) key = `${base}#${n}`;
  }
  db.prepare(
    `INSERT INTO facilities (id, dedupe_key, name, operator_org_id, brand_org_id, parent_org_id, address_line, city, state, zip, lat, lng,
       facility_type, facility_type_status, timezone, website, provenance, is_demo, first_researched_at, created_at, updated_at)
     VALUES (@id, @key, @name, @operatorOrgId, @brandOrgId, @parentOrgId, @addressLine, @city, @state, @zip, @lat, @lng,
       @type, @typeStatus, @timezone, @website, @provenance, @isDemo, @researchedAt, @now, @now)`,
  ).run({
    id,
    key,
    name: squish(f.name),
    operatorOrgId: f.operatorOrgId ?? null,
    brandOrgId: f.brandOrgId ?? null,
    parentOrgId: f.parentOrgId ?? null,
    addressLine: f.addressLine ?? null,
    city: f.city ?? null,
    state: f.state ?? null,
    zip: f.zip ?? null,
    lat: f.lat ?? null,
    lng: f.lng ?? null,
    type: f.facilityType ?? TYPE_UNSET,
    typeStatus: f.facilityTypeStatus ?? "hypothesis",
    timezone: f.timezone ?? "America/Los_Angeles",
    website: f.website ?? null,
    provenance: f.provenance,
    isDemo: f.isDemo ? 1 : 0,
    researchedAt: f.researchedAt ?? null,
    now,
  });
  // Never a silent merge: record the possible duplicate (the revalidation pass keeps, re-points or drops it and puts
  // the newer, uncurated record under Needs review).
  const link = db.prepare(
    `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, signals_json, rules_version, created_at, updated_at)
     VALUES (?, ?, ?, 'possible_duplicate', 'auto', ?, NULL, ?, ?) ON CONFLICT(facility_id, canonical_facility_id) DO NOTHING`,
  );
  for (const other of ambiguous) {
    link.run(stableId("fl", id, other), id, other, JSON.stringify({ signals: ["same operator and city; one record has no street address"] }), now, now);
  }
  return id;
}

export function setFacilityTag(
  db: DB,
  facilityId: string,
  kind: TagKind,
  value: string,
  status: EvidenceStatus,
  evidenceId: string | null = null,
): void {
  const v = value.toLowerCase().trim();
  if (!v) return;
  const cur = db
    .prepare(`SELECT status FROM facility_tags WHERE facility_id = ? AND kind = ? AND value = ?`)
    .get(facilityId, kind, v) as { status: EvidenceStatus } | undefined;
  if (cur) {
    const s = strongerStatus(cur.status, status);
    db.prepare(`UPDATE facility_tags SET status = ?, evidence_id = COALESCE(evidence_id, ?) WHERE facility_id = ? AND kind = ? AND value = ?`).run(
      s,
      evidenceId,
      facilityId,
      kind,
      v,
    );
    return;
  }
  db.prepare(`INSERT INTO facility_tags (facility_id, kind, value, status, evidence_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    facilityId,
    kind,
    v,
    status,
    evidenceId,
    nowIso(),
  );
}

/* ------------------------------------------------------------------ */
/* Phones, contacts, routes                                            */
/* ------------------------------------------------------------------ */

export interface PhoneInput {
  raw: string;
  kind?: PhoneKind;
  facilityId?: string | null;
  orgId?: string | null;
  provenance: Provenance;
  evidenceId?: string | null;
  sourceDate?: string | null;
}

/**
 * Returns the phone id, or null if the number is not a valid NANP number. Never re-activates a disconnected number.
 * A number's identity is E.164 + extension: "(510) 555-0100 x12" is its own number, so a direct extension given on a
 * call never changes what the shared switchboard dials for everyone else (and vice versa).
 */
export function upsertPhone(db: DB, p: PhoneInput): string | null {
  const parsed = parsePhone(p.raw);
  if (!parsed) return null;
  const now = nowIso();
  const kind: PhoneKind = p.kind ?? (parsed.tollFree ? "toll_free" : "unknown");
  const ext = parsed.extension ?? "";
  const existing = db.prepare(`SELECT id, kind FROM phone_numbers WHERE e164 = ? AND extension = ?`).get(parsed.e164, ext) as
    | { id: string; kind: PhoneKind }
    | undefined;
  if (existing) {
    db.prepare(
      `UPDATE phone_numbers SET
         kind = CASE WHEN kind = 'unknown' THEN ? ELSE kind END,
         facility_id = COALESCE(facility_id, ?),
         org_id = COALESCE(org_id, ?),
         evidence_id = COALESCE(evidence_id, ?),
         source_date = COALESCE(source_date, ?),
         updated_at = ?
       WHERE id = ?`,
    ).run(kind, p.facilityId ?? null, p.orgId ?? null, p.evidenceId ?? null, p.sourceDate ?? null, now, existing.id);
    return existing.id;
  }
  // Ids of numbers without an extension are unchanged from the e164-only scheme.
  const id = stableId("ph", ext ? `${parsed.e164};ext=${ext}` : parsed.e164);
  db.prepare(
    `INSERT INTO phone_numbers (id, e164, display, extension, kind, facility_id, org_id, status, provenance, evidence_id, source_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
  ).run(id, parsed.e164, parsed.display, ext, kind, p.facilityId ?? null, p.orgId ?? null, p.provenance, p.evidenceId ?? null, p.sourceDate ?? null, now, now);
  return id;
}

export interface ContactInput {
  facilityId: string | null;
  orgId?: string | null;
  fullName?: string | null;
  title?: string | null;
  targetRole?: string | null;
  roleCategory?: RoleCategory;
  provenance: Provenance;
  evidenceId?: string | null;
  email?: string | null;
  emailStatus?: string | null;
  apolloPersonId?: string | null;
  referredByContactId?: string | null;
  referredByText?: string | null;
  referralActivityId?: string | null;
  notes?: string | null;
}

export function contactKey(c: Pick<ContactInput, "facilityId" | "orgId" | "fullName" | "targetRole" | "title">): string {
  const scope = c.facilityId ? `fac:${c.facilityId}` : `org:${c.orgId ?? "none"}`;
  if (c.fullName && c.fullName.trim()) return `${scope}|name:${normalizeOrgName(c.fullName)}`;
  return `${scope}|role:${normalizeOrgName(c.targetRole ?? c.title ?? "unknown role")}`;
}

/** Upsert a contact. Names are only ever stored when a source, a call or Nick supplied them. */
export function upsertContact(db: DB, c: ContactInput): string {
  const now = nowIso();
  const key = contactKey(c);
  const existing = db.prepare(`SELECT id FROM contacts WHERE dedupe_key = ?`).get(key) as { id: string } | undefined;
  if (existing) {
    db.prepare(
      `UPDATE contacts SET
         title = COALESCE(title, @title),
         target_role = COALESCE(target_role, @targetRole),
         role_category = CASE WHEN role_category = 'other' THEN @roleCategory ELSE role_category END,
         email = COALESCE(email, @email),
         email_status = COALESCE(email_status, @emailStatus),
         apollo_person_id = COALESCE(apollo_person_id, @apolloPersonId),
         evidence_id = COALESCE(evidence_id, @evidenceId),
         referred_by_contact_id = COALESCE(referred_by_contact_id, @referredByContactId),
         referred_by_text = COALESCE(referred_by_text, @referredByText),
         referral_activity_id = COALESCE(referral_activity_id, @referralActivityId),
         updated_at = @now
       WHERE id = @id`,
    ).run({
      id: existing.id,
      title: c.title ?? null,
      targetRole: c.targetRole ?? null,
      roleCategory: c.roleCategory ?? "other",
      email: c.email ?? null,
      emailStatus: c.emailStatus ?? null,
      apolloPersonId: c.apolloPersonId ?? null,
      evidenceId: c.evidenceId ?? null,
      referredByContactId: c.referredByContactId ?? null,
      referredByText: c.referredByText ?? null,
      referralActivityId: c.referralActivityId ?? null,
      now,
    });
    return existing.id;
  }
  const id = newId("ct");
  db.prepare(
    `INSERT INTO contacts (id, dedupe_key, facility_id, org_id, full_name, title, target_role, role_category, status, provenance, evidence_id,
       referred_by_contact_id, referred_by_text, referral_activity_id, email, email_status, apollo_person_id, notes, created_at, updated_at)
     VALUES (@id, @key, @facilityId, @orgId, @fullName, @title, @targetRole, @roleCategory, 'active', @provenance, @evidenceId,
       @referredByContactId, @referredByText, @referralActivityId, @email, @emailStatus, @apolloPersonId, @notes, @now, @now)`,
  ).run({
    id,
    key,
    facilityId: c.facilityId,
    orgId: c.orgId ?? null,
    fullName: c.fullName ? squish(c.fullName) : null,
    title: c.title ? squish(c.title) : null,
    targetRole: c.targetRole ? squish(c.targetRole) : null,
    roleCategory: c.roleCategory ?? "other",
    provenance: c.provenance,
    evidenceId: c.evidenceId ?? null,
    referredByContactId: c.referredByContactId ?? null,
    referredByText: c.referredByText ?? null,
    referralActivityId: c.referralActivityId ?? null,
    email: c.email ?? null,
    emailStatus: c.emailStatus ?? null,
    apolloPersonId: c.apolloPersonId ?? null,
    notes: c.notes ?? null,
    now,
  });
  return id;
}

export interface RouteInput {
  facilityId: string;
  contactId?: string | null;
  phoneId?: string | null;
  email?: string | null;
  webUrl?: string | null;
  routeType: RouteType;
  label?: string | null;
  provenance: Provenance;
  evidenceId?: string | null;
  sourceDate?: string | null;
}

/** Upsert a contact route. A retired route stays retired: research and import never undo Nick's corrections. */
export function upsertRoute(db: DB, r: RouteInput): string {
  const key = [r.facilityId, r.contactId ?? "", r.phoneId ?? "", (r.email ?? "").toLowerCase(), r.webUrl ?? ""].join("|");
  const now = nowIso();
  const existing = db.prepare(`SELECT id FROM contact_routes WHERE dedupe_key = ?`).get(key) as { id: string } | undefined;
  if (existing) {
    db.prepare(
      `UPDATE contact_routes SET label = COALESCE(label, ?), evidence_id = COALESCE(evidence_id, ?), source_date = COALESCE(source_date, ?), updated_at = ? WHERE id = ?`,
    ).run(r.label ?? null, r.evidenceId ?? null, r.sourceDate ?? null, now, existing.id);
    return existing.id;
  }
  const id = newId("rt");
  db.prepare(
    `INSERT INTO contact_routes (id, dedupe_key, facility_id, contact_id, phone_id, email, web_url, route_type, label, status, provenance, evidence_id, source_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
  ).run(
    id,
    key,
    r.facilityId,
    r.contactId ?? null,
    r.phoneId ?? null,
    r.email ?? null,
    r.webUrl ?? null,
    r.routeType,
    r.label ?? null,
    r.provenance,
    r.evidenceId ?? null,
    r.sourceDate ?? null,
    now,
    now,
  );
  return id;
}

/* ------------------------------------------------------------------ */
/* Settings and audit                                                  */
/* ------------------------------------------------------------------ */

export function getSetting<T>(db: DB, key: string, fallback: T): T {
  const r = db.prepare(`SELECT value_json FROM settings WHERE key = ?`).get(key) as { value_json: string } | undefined;
  if (!r) return fallback;
  try {
    return JSON.parse(r.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(db: DB, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), nowIso());
}

export function audit(db: DB, entityType: string, entityId: string, action: string, detail?: unknown): void {
  db.prepare(`INSERT INTO audit_log (id, entity_type, entity_id, action, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    newId("aud"),
    entityType,
    entityId,
    action,
    detail === undefined ? null : JSON.stringify(detail),
    nowIso(),
  );
}
