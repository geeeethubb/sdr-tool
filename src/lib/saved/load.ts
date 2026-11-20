/**
 * Loads the saved public research corpus (src/lib/saved/corpus.json) into the database.
 *
 * - Idempotent: every write goes through the shared upserts in repo.ts (stable natural keys), Formic
 *   references and the saved search use stable ids, so loading twice converges on one copy of each record.
 * - Cheap on every start: the sha256 of the corpus (plus a loader version) is stored under the settings key
 *   `saved_corpus_hash`; an unchanged corpus is skipped without touching any table.
 * - One transaction: a corpus with a bad reference (unknown source/org key, unparseable phone) fails as a whole.
 * - Merges never undo Nick's corrections: retired routes and disconnected numbers stay retired (repo.ts rules).
 * - Saved dates: a corpus date "YYYY-MM-DD" is stored as noon UTC ("YYYY-MM-DDT12:00:00.000Z") so it renders as the
 *   same calendar day in every US time zone (midnight UTC would display as the previous day in Pacific time).
 *   Phone/route `source_date` keeps the plain "YYYY-MM-DD" date.
 * - Territory checks are address/ZIP based (no network). A territory module error leaves the facility "unverified"
 *   and the hash unsaved, so the next start retries the check.
 */
import type { DB } from "../db";
import type { DiscoveryCriteria, TagKind, TerritoryConfig } from "../types";
import type { SavedCorpus, SavedFacility } from "./schema";
import corpusJson from "./corpus.json";
import {
  addEvidence,
  getSetting,
  linkOrgs,
  setFacilityTag,
  setSetting,
  upsertContact,
  upsertFacility,
  upsertOrganization,
  upsertPhone,
  upsertRoute,
  upsertSource,
  type ContactInput,
} from "../repo";
import { nowIso, sha256, stableId } from "../util/ids";
import { bestRoutes, contactStatus, getFacilityRow, routeViews } from "../read";
import { routeNextAction } from "../review/content";
import { checkTerritory, getActiveTerritory } from "../research/territory";

/** The corpus bundled with the app. */
export const SAVED_CORPUS: SavedCorpus = corpusJson as unknown as SavedCorpus;

export const SAVED_CORPUS_HASH_KEY = "saved_corpus_hash";
export const SAVED_CORPUS_INDEX_KEY = "saved_corpus_index";
/** Bump when the loader's mapping changes so existing databases reload the corpus once. */
export const SAVED_CORPUS_LOADER_VERSION = "1";

export const SAVED_RECORDS_SEARCH_ID = stableId("search", "saved", "east_bay_public_records");
export const SAVED_RECORDS_SEARCH_NAME = "Saved East Bay public records";
export const SAVED_RECORDS_SUMMARY =
  "Five public records listed in the README for offline calling demos and territory tests, checked against their cited pages on 2026-11-18. This is not a discovery result.";

/** Corpus key -> database id, stored under `saved_corpus_index` for other modules (e.g. saved briefs). */
export interface SavedCorpusIndex {
  hash: string;
  sources: Record<string, string>;
  organizations: Record<string, string>;
  facilities: Record<string, string>;
  references: Record<string, string>;
  savedSearchId: string;
}

export interface LoadSavedCorpusResult {
  skipped: boolean;
  hash: string;
  counts: {
    sources: number;
    organizations: number;
    relationships: number;
    facilities: number;
    evidence: number;
    contacts: number;
    phones: number;
    routes: number;
    references: number;
    searchResults: number;
  };
  /** Facilities whose territory check ran. */
  territoryChecked: number;
  /** Territory check errors (facility stays "unverified"; hash not saved so the next start retries). */
  territoryErrors: string[];
  index: SavedCorpusIndex | null;
}

const TAG_KIND_LABEL: Record<TagKind, string> = {
  product: "Product",
  pack_format: "Pack format",
  work_step: "Work step",
  process: "Process",
};

/** Stable fingerprint of a corpus (and the loader version). */
export function savedCorpusHash(corpus: SavedCorpus): string {
  return sha256(`loader:${SAVED_CORPUS_LOADER_VERSION}\n${JSON.stringify(corpus)}`);
}

/** "2025-08-07" -> "2025-08-07T12:00:00.000Z"; full ISO strings pass through; anything else -> null. */
export function savedDateIso(d: string | null | undefined): string | null {
  if (!d) return null;
  const s = d.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00.000Z`;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function dateOnly(d: string | null | undefined): string | null {
  if (!d) return null;
  const s = d.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return null;
}

export function getSavedCorpusIndex(db: DB): SavedCorpusIndex | null {
  return getSetting<SavedCorpusIndex | null>(db, SAVED_CORPUS_INDEX_KEY, null);
}

interface ResolvedSource {
  id: string;
  /** published ?? retrieved, ISO (evidence observed_at). */
  observedAt: string;
  /** published ?? retrieved, YYYY-MM-DD (phone/route source_date). */
  date: string | null;
}

/**
 * Load (or refresh) the saved corpus. Skips when the stored hash matches unless `force` is set.
 * Pass a different corpus only in tests.
 */
export function loadSavedCorpus(
  db: DB,
  corpus: SavedCorpus = SAVED_CORPUS,
  opts: { force?: boolean } = {},
): LoadSavedCorpusResult {
  const hash = savedCorpusHash(corpus);
  const emptyCounts = {
    sources: 0,
    organizations: 0,
    relationships: 0,
    facilities: 0,
    evidence: 0,
    contacts: 0,
    phones: 0,
    routes: 0,
    references: 0,
    searchResults: 0,
  };
  if (!opts.force && getSetting<string | null>(db, SAVED_CORPUS_HASH_KEY, null) === hash) {
    return { skipped: true, hash, counts: emptyCounts, territoryChecked: 0, territoryErrors: [], index: getSavedCorpusIndex(db) };
  }

  return db
    .transaction((): LoadSavedCorpusResult => {
      // Re-check inside the write lock: a concurrent first request may have just loaded it.
      if (!opts.force && getSetting<string | null>(db, SAVED_CORPUS_HASH_KEY, null) === hash) {
        return { skipped: true, hash, counts: emptyCounts, territoryChecked: 0, territoryErrors: [], index: getSavedCorpusIndex(db) };
      }
      return loadInTransaction(db, corpus, hash);
    })
    .immediate();
}

function loadInTransaction(db: DB, corpus: SavedCorpus, hash: string): LoadSavedCorpusResult {
  const counts = {
    sources: 0,
    organizations: 0,
    relationships: 0,
    facilities: 0,
    evidence: 0,
    contacts: 0,
    phones: 0,
    routes: 0,
    references: 0,
    searchResults: 0,
  };
  const now = nowIso();
  const corpusDate = savedDateIso(corpus.retrievedAt) ?? now;
  const index: SavedCorpusIndex = {
    hash,
    sources: {},
    organizations: {},
    facilities: {},
    references: {},
    savedSearchId: SAVED_RECORDS_SEARCH_ID,
  };

  /* ---------------- Sources ---------------- */
  const sources = new Map<string, ResolvedSource>();
  for (const s of corpus.sources) {
    const retrievedAt = savedDateIso(s.retrievedAt) ?? corpusDate;
    const publishedAt = savedDateIso(s.publishedAt ?? null);
    const id = upsertSource(db, {
      url: s.url,
      title: s.title,
      provider: "saved",
      provenance: "saved",
      publishedAt,
      retrievedAt,
      snippet: s.note ?? null,
    });
    sources.set(s.key, { id, observedAt: publishedAt ?? retrievedAt, date: dateOnly(s.publishedAt ?? null) ?? dateOnly(s.retrievedAt) });
    index.sources[s.key] = id;
    counts.sources++;
  }
  const src = (key: string, where: string): ResolvedSource => {
    const r = sources.get(key);
    if (!r) throw new Error(`Saved corpus: unknown source key "${key}" (${where})`);
    return r;
  };
  const srcOrNull = (key: string | undefined, where: string): ResolvedSource | null => (key ? src(key, where) : null);

  /* ---------------- Organizations ---------------- */
  const orgs = new Map<string, string>();
  const orgSourceKey = firstSourceKeyByOrg(corpus);
  for (const o of corpus.organizations) {
    const id = upsertOrganization(db, {
      name: o.name,
      domain: o.domain ?? null,
      website: o.website ?? null,
      orgKind: o.kind ?? "company",
      provenance: "saved",
      aliases: o.aliases ?? [],
      sourceId: orgSourceKey.has(o.key) ? (sources.get(orgSourceKey.get(o.key)!)?.id ?? null) : null,
    });
    orgs.set(o.key, id);
    index.organizations[o.key] = id;
    counts.organizations++;
  }
  const org = (key: string, where: string): string => {
    const id = orgs.get(key);
    if (!id) throw new Error(`Saved corpus: unknown organization key "${key}" (${where})`);
    return id;
  };
  const orgOrNull = (key: string | undefined, where: string): string | null => (key ? org(key, where) : null);

  /* ---------------- Relationships ---------------- */
  for (const r of corpus.relationships) {
    const where = `relationship ${r.from}->${r.to}`;
    const fromId = org(r.from, where);
    const toId = org(r.to, where);
    const s = src(r.sourceKey, where);
    const evId = addEvidence(db, {
      subjectType: "organization",
      subjectId: fromId,
      field: "relationship",
      claim: r.claim,
      value: null,
      status: r.status,
      quote: r.quote ?? null,
      sourceId: s.id,
      observedAt: s.observedAt,
      provenance: "saved",
    });
    counts.evidence++;
    linkOrgs(db, fromId, toId, r.relation, r.status, evId);
    counts.relationships++;
  }

  /* ---------------- Territory (address / ZIP check, no network) ---------------- */
  let territory: TerritoryConfig | null = null;
  const territoryErrors: string[] = [];
  try {
    territory = getActiveTerritory(db);
  } catch (e) {
    territoryErrors.push(`active territory: ${errMessage(e)}`);
  }
  const territoryRowExists = territory
    ? !!db.prepare(`SELECT 1 FROM territories WHERE id = ?`).get(territory.id)
    : false;
  let territoryChecked = 0;

  /* ---------------- Facilities ---------------- */
  const eastBay: { f: SavedFacility; facilityId: string; factEvidence: string[] }[] = [];
  for (const f of corpus.facilities) {
    const where = `facility ${f.key}`;
    const operatorOrgId = orgOrNull(f.operator, where);
    const brandOrgId = orgOrNull(f.brand, where);
    const parentOrgId = orgOrNull(f.parent, where);
    const facilityId = upsertFacility(db, {
      name: f.name,
      operatorOrgId,
      brandOrgId,
      parentOrgId,
      addressLine: f.addressLine ?? null,
      city: f.city,
      state: f.state,
      zip: f.zip ?? null,
      facilityType: f.facilityType,
      facilityTypeStatus: f.facilityTypeStatus,
      website: f.website ?? null,
      provenance: "saved",
      isDemo: f.isDemo,
      researchedAt: null,
    });
    index.facilities[f.key] = facilityId;
    counts.facilities++;

    // Facts -> claim-level evidence on the facility.
    const factEvidence: string[] = [];
    for (const fact of f.facts) {
      const s = src(fact.sourceKey, `${where} fact`);
      const evId = addEvidence(db, {
        subjectType: "facility",
        subjectId: facilityId,
        field: fact.field,
        claim: fact.claim,
        value: fact.value ?? null,
        status: fact.status,
        quote: fact.quote ?? null,
        sourceId: s.id,
        observedAt: s.observedAt,
        provenance: "saved",
      });
      counts.evidence++;
      if (fact.status !== "hypothesis") factEvidence.push(evId);
    }

    // Tags (+ evidence when the tag cites a source).
    for (const t of f.tags) {
      let evId: string | null = null;
      if (t.quote || t.sourceKey) {
        const s = srcOrNull(t.sourceKey, `${where} tag ${t.value}`);
        evId = addEvidence(db, {
          subjectType: "facility",
          subjectId: facilityId,
          field: t.kind,
          claim: `${TAG_KIND_LABEL[t.kind]}: ${t.value}`,
          value: t.value,
          status: t.status,
          quote: t.quote ?? null,
          sourceId: s?.id ?? null,
          observedAt: s?.observedAt ?? corpusDate,
          provenance: "saved",
        });
        counts.evidence++;
      }
      setFacilityTag(db, facilityId, t.kind, t.value, t.status, evId);
    }

    // The README's first question to test, kept as a hypothesis research note so the queue/brief can read it (they
    // use it only when it names nothing the site does not confirm: src/lib/questions.ts). README text is not a claim
    // from a source, so a new question row cites none; a question already stored for the site (with or without the
    // source an older load cited) is not added again. Stored rows are never edited or deleted (decision 7).
    if (f.question) {
      const known = db
        .prepare(`SELECT 1 FROM evidence WHERE subject_type = 'facility' AND subject_id = ? AND field = 'question' AND lower(COALESCE(value, claim)) = lower(?) LIMIT 1`)
        .get(facilityId, f.question);
      if (!known) {
        addEvidence(db, {
          subjectType: "facility",
          subjectId: facilityId,
          field: "question",
          claim: f.question,
          value: f.question,
          status: "hypothesis",
          sourceId: null,
          observedAt: corpusDate,
          provenance: "saved",
        });
      }
      counts.evidence++;
    }

    // Contacts: names only when printed in a source; role-only contacts stay hypotheses.
    const contactIds: string[] = [];
    const contactInputs: ContactInput[] = [];
    f.contacts.forEach((c, i) => {
      const input: ContactInput = {
        facilityId,
        fullName: c.fullName ?? null,
        title: c.title ?? null,
        targetRole: c.targetRole ?? null,
        roleCategory: c.roleCategory,
        provenance: "saved",
      };
      const contactId = upsertContact(db, input);
      const s = src(c.sourceKey, `${where} contact ${i}`);
      const evId = addEvidence(db, {
        subjectType: "contact",
        subjectId: contactId,
        field: c.fullName ? "contact_name" : "target_role",
        claim: contactClaim(c),
        value: c.fullName ?? c.targetRole ?? c.title ?? null,
        status: c.status,
        quote: c.quote ?? null,
        sourceId: s.id,
        observedAt: s.observedAt,
        provenance: "saved",
      });
      counts.evidence++;
      upsertContact(db, { ...input, evidenceId: evId });
      contactIds.push(contactId);
      contactInputs.push(input);
      counts.contacts++;
    });
    const contactAt = (idx: number | undefined, what: string): { id: string; input: ContactInput } | null => {
      if (idx == null) return null;
      const id = contactIds[idx];
      if (!id) throw new Error(`Saved corpus: ${where} ${what} references missing contact index ${idx}`);
      return { id, input: contactInputs[idx] };
    };

    // Phones -> numbers + routes (contact route when the number belongs to a person, else facility-level).
    for (const p of f.phones) {
      const s = src(p.sourceKey, `${where} phone ${p.number}`);
      const contact = contactAt(p.contactIndex, `phone ${p.number}`);
      const phoneInput = {
        raw: p.number,
        kind: p.kind,
        facilityId,
        orgId: contact ? null : (operatorOrgId ?? brandOrgId),
        provenance: "saved" as const,
        sourceDate: s.date,
      };
      const phoneId = upsertPhone(db, phoneInput);
      if (!phoneId) throw new Error(`Saved corpus: ${where} phone "${p.number}" is not a valid North American number`);
      const ph = db.prepare(`SELECT e164, display FROM phone_numbers WHERE id = ?`).get(phoneId) as { e164: string; display: string };
      const evId = addEvidence(db, {
        subjectType: "facility",
        subjectId: facilityId,
        field: "phone",
        claim: `${p.label}: ${ph.display}`,
        value: ph.e164,
        status: "published",
        quote: p.quote ?? null,
        sourceId: s.id,
        observedAt: s.observedAt,
        provenance: "saved",
      });
      counts.evidence++;
      upsertPhone(db, { ...phoneInput, evidenceId: evId });
      counts.phones++;
      upsertRoute(db, {
        facilityId,
        contactId: contact?.id ?? null,
        phoneId,
        routeType: p.routeType,
        label: p.label,
        provenance: "saved",
        evidenceId: evId,
        sourceDate: s.date,
      });
      counts.routes++;
    }

    // Emails -> fallback routes (and the contact's email when it belongs to a person).
    for (const e of f.emails ?? []) {
      const s = src(e.sourceKey, `${where} email ${e.email}`);
      const contact = contactAt(e.contactIndex, `email ${e.email}`);
      const email = e.email.trim();
      const evId = addEvidence(db, {
        subjectType: "facility",
        subjectId: facilityId,
        field: "email",
        claim: `${e.label}: ${email}`,
        value: email.toLowerCase(),
        status: "published",
        quote: e.quote ?? null,
        sourceId: s.id,
        observedAt: s.observedAt,
        provenance: "saved",
      });
      counts.evidence++;
      upsertRoute(db, {
        facilityId,
        contactId: contact?.id ?? null,
        email,
        routeType: "email",
        label: e.label,
        provenance: "saved",
        evidenceId: evId,
        sourceDate: s.date,
      });
      counts.routes++;
      if (contact) upsertContact(db, { ...contact.input, email, emailStatus: "published" });
    }

    // Territory (persisted on the facility; a geocoded check from live research is kept).
    if (territory) {
      try {
        const cur = db
          .prepare(`SELECT lat, lng, territory_method, territory_checked_at FROM facilities WHERE id = ?`)
          .get(facilityId) as { lat: number | null; lng: number | null; territory_method: string; territory_checked_at: string | null };
        if (!(cur.territory_method === "geocode" && cur.territory_checked_at)) {
          const chk = checkTerritory(
            { line: f.addressLine ?? null, city: f.city, state: f.state, zip: f.zip ?? null, lat: cur.lat, lng: cur.lng },
            territory,
          );
          db.prepare(
            `UPDATE facilities SET territory_id = ?, territory_status = ?, territory_method = ?, territory_zone = ?,
               territory_evidence = ?, territory_checked_at = ?, updated_at = ? WHERE id = ?`,
          ).run(
            territoryRowExists ? territory.id : null,
            chk.status,
            chk.method,
            chk.zoneName ?? chk.zoneId ?? null,
            chk.evidence,
            now,
            now,
            facilityId,
          );
        }
        territoryChecked++;
      } catch (e) {
        territoryErrors.push(`${f.key}: ${errMessage(e)}`);
      }
    }

    if (f.group === "east_bay_record") eastBay.push({ f, facilityId, factEvidence });
  }

  /* ---------------- Formic references ---------------- */
  const refUpsert = db.prepare(
    `INSERT INTO formic_references (id, dedupe_key, kind, title, org_id, url, task, limits, basis, internal_only, source_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(dedupe_key) DO UPDATE SET
       kind = excluded.kind, title = excluded.title, org_id = excluded.org_id, url = excluded.url, task = excluded.task,
       limits = excluded.limits, basis = excluded.basis, internal_only = excluded.internal_only, source_id = excluded.source_id`,
  );
  const targetUpsert = db.prepare(
    `INSERT INTO formic_reference_targets (reference_id, org_id, relevance) VALUES (?, ?, ?)
     ON CONFLICT(reference_id, org_id) DO UPDATE SET relevance = excluded.relevance`,
  );
  for (const r of corpus.formicReferences) {
    const where = `formic reference ${r.key}`;
    const dedupeKey = `saved:${r.key}`;
    refUpsert.run(
      stableId("fref", dedupeKey), // id
      dedupeKey, // dedupe_key
      r.kind, // kind
      r.title, // title
      orgOrNull(r.orgKey, where), // org_id
      r.url ?? null, // url
      r.task ?? null, // task
      r.limits ?? null, // limits
      r.basis, // basis
      r.internalOnly ? 1 : 0, // internal_only
      srcOrNull(r.sourceKey, where)?.id ?? null, // source_id
      now, // created_at
    );
    const refId = (db.prepare(`SELECT id FROM formic_references WHERE dedupe_key = ?`).get(dedupeKey) as { id: string }).id;
    for (const target of r.appliesTo) targetUpsert.run(refId, org(target, where), r.relevance ?? null);
    index.references[r.key] = refId;
    counts.references++;
  }

  /* ---------------- Saved search: the README's East Bay public records ---------------- */
  counts.searchResults = upsertSavedRecordsSearch(db, corpus, eastBay, {
    territory,
    territoryRowExists,
    executedAt: corpusDate,
    now,
  });

  setSetting(db, SAVED_CORPUS_INDEX_KEY, index);
  if (territoryErrors.length === 0) {
    setSetting(db, SAVED_CORPUS_HASH_KEY, hash);
  } else {
    console.warn(`[saved corpus] territory not checked for ${territoryErrors.length} record(s); will retry on next start:`, territoryErrors);
  }
  return { skipped: false, hash, counts, territoryChecked, territoryErrors, index };
}

function upsertSavedRecordsSearch(
  db: DB,
  corpus: SavedCorpus,
  records: { f: SavedFacility; facilityId: string; factEvidence: string[] }[],
  o: { territory: TerritoryConfig | null; territoryRowExists: boolean; executedAt: string; now: string },
): number {
  const names = records.map(({ f }) => {
    const opKey = f.operator;
    const org = opKey ? corpus.organizations.find((x) => x.key === opKey) : undefined;
    return org?.name ?? f.name;
  });
  const criteria: DiscoveryCriteria = {
    productTerms: [],
    workSteps: [],
    facilityTypes: [],
    description: "Public records listed in the README for offline calling demos and territory tests.",
    excludeOrgIds: [],
    excludeNames: [],
    excludeDomains: [],
    derivedFrom: { briefId: null, facts: [] },
  };
  const searchId = SAVED_RECORDS_SEARCH_ID;
  db.prepare(
    `INSERT INTO saved_searches (id, run_id, name, query_text, input_kind, reference_brief_id, reference_org_id, criteria_json,
       territory_id, territory_snapshot_json, status, provenance, is_demo, result_count, searched_summary, executed_at, created_at, updated_at)
     VALUES (?, NULL, ?, ?, 'saved_records', NULL, NULL, ?, ?, ?, 'succeeded', 'saved', 1,
       ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, query_text = excluded.query_text, input_kind = excluded.input_kind, criteria_json = excluded.criteria_json,
       territory_id = excluded.territory_id, territory_snapshot_json = excluded.territory_snapshot_json, status = excluded.status,
       provenance = excluded.provenance, is_demo = excluded.is_demo, result_count = excluded.result_count,
       searched_summary = excluded.searched_summary, executed_at = excluded.executed_at, updated_at = excluded.updated_at`,
  ).run(
    searchId, // id
    SAVED_RECORDS_SEARCH_NAME, // name
    `Public records listed in the README: ${names.join(", ")}`, // query_text
    JSON.stringify(criteria), // criteria_json
    o.territory && o.territoryRowExists ? o.territory.id : null, // territory_id
    o.territory ? JSON.stringify(o.territory) : null, // territory_snapshot_json
    records.length, // result_count
    SAVED_RECORDS_SUMMARY, // searched_summary
    o.executedAt, // executed_at
    o.now, // created_at
    o.now, // updated_at
  );

  const resultUpsert = db.prepare(
    `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, reference_org_id,
       reference_brief_id, evidence_ids_json, unconfirmed_json, next_action, provenance, created_at)
     VALUES (?, ?, ?, ?, 'workflow_comparison', ?, NULL, NULL, NULL, ?, ?, ?, 'saved', ?)
     ON CONFLICT(saved_search_id, facility_id) DO UPDATE SET
       rank = excluded.rank, match_kind = excluded.match_kind, match_reason = excluded.match_reason,
       evidence_ids_json = excluded.evidence_ids_json, unconfirmed_json = excluded.unconfirmed_json,
       next_action = excluded.next_action, provenance = excluded.provenance`,
  );
  records.forEach(({ f, facilityId, factEvidence }, i) => {
    const unconfirmed = f.tags
      .filter((t) => t.kind === "work_step" && t.status === "hypothesis")
      .map((t) => `Manual ${t.value}?`);
    resultUpsert.run(
      stableId("sr", searchId, facilityId), // id
      searchId, // saved_search_id
      facilityId, // facility_id
      i + 1, // rank
      `Saved public record: ${f.strongestEvidence ?? f.facts.find((x) => x.status !== "hypothesis")?.claim ?? f.name}`, // match_reason
      JSON.stringify(factEvidence), // evidence_ids_json
      JSON.stringify(unconfirmed), // unconfirmed_json
      nextActionFor(db, f, facilityId), // next_action
      o.now, // created_at
    );
  });
  // A record dropped from the corpus leaves this list (facility and its history are kept).
  const keep = records.map((r) => r.facilityId);
  const stale = db
    .prepare(`SELECT facility_id FROM search_results WHERE saved_search_id = ?`)
    .all(searchId) as { facility_id: string }[];
  for (const s of stale) {
    if (!keep.includes(s.facility_id)) {
      db.prepare(`DELETE FROM search_results WHERE saved_search_id = ? AND facility_id = ?`).run(searchId, s.facility_id);
    }
  }
  return records.length;
}

/**
 * The best callable route's routing instruction with its kind of date (callprep.nextActionLine, the one stored
 * next-action format: "Site switchboard · Ask for the wholesale packing or production lead · dated …"), else the key
 * unknown. The record's role-only contact is the role to ask for.
 */
function nextActionFor(db: DB, f: SavedFacility, facilityId: string): string {
  const routes = routeViews(db, facilityId);
  const { best } = bestRoutes(routes, (cid) => contactStatus(db, cid));
  const row = best?.phone ? getFacilityRow(db, facilityId) : null;
  if (best?.phone && row) return routeNextAction(db, row, best, { role: targetRoleOf(f) });
  return f.keyUnknown ?? "Research a contact route for this site.";
}

/** The role to ask for: a role-only (unnamed) contact, preferring packaging / plant operations. */
function targetRoleOf(f: SavedFacility): string | null {
  const roleOnly = f.contacts.filter((c) => !c.fullName && c.targetRole);
  const preferred = roleOnly.find((c) => ["packaging", "plant_ops", "fulfillment", "warehouse", "engineering"].includes(c.roleCategory));
  return (preferred ?? roleOnly[0])?.targetRole ?? null;
}

function contactClaim(c: SavedFacility["contacts"][number]): string {
  if (c.fullName) {
    const title = c.title ? `, ${c.title}` : "";
    const role = c.targetRole ? ` (${c.targetRole})` : "";
    return `${c.fullName}${title}${role}`;
  }
  const role = c.targetRole ?? c.title ?? "Unknown role";
  return c.status === "hypothesis"
    ? `Role to ask for: ${role} — no name published; unconfirmed`
    : `Role: ${role}`;
}

/** First source cited for each organization (relationships first, then its facilities' facts) for alias provenance. */
function firstSourceKeyByOrg(corpus: SavedCorpus): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of corpus.relationships) {
    if (!m.has(r.from)) m.set(r.from, r.sourceKey);
  }
  for (const f of corpus.facilities) {
    const key = f.facts[0]?.sourceKey;
    if (!key) continue;
    for (const o of [f.operator, f.brand]) if (o && !m.has(o)) m.set(o, key);
  }
  return m;
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

