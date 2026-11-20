/**
 * Credibility revalidation (docs/audit/IMPLEMENTATION_PLAN.md decision 3; U1 §3.2).
 *
 * revalidateWorkspace(db, now, scope?) runs, in one transaction:
 *   evidence → identity → duplicates → contacts & routes → search results & counts → briefs, then (whole-workspace
 *   runs only) writes settings.credibility_rules_version.
 * It runs at bootstrap when the stored version is older than CREDIBILITY_RULES_VERSION, after every research or
 * discovery persistence (scoped to what changed) and after every review decision.
 *
 * Repeatable: every pass is a pure function of (stored records, rules version, review_decisions) and updates a row only
 * when a value differs, so a second run returns zero changes. Identity and duplicates are always evaluated over the
 * whole workspace (they are cheap and a new record can change an old one's duplicate state); the content passes get the
 * scope, widened to every facility whose review state changed, the saved searches that list those facilities and the
 * briefs about them. It never changes ids, quotes, sources, evidence status, facility names, contact names, route
 * status, DNC, CRM status, lead status, campaign members, calls, callbacks, notes, handoffs or imports, and never
 * downgrades rep- or call-confirmed data.
 */
import type { DB } from "../db";
import { getSetting, setSetting } from "../repo";
import { rebuildBriefs, revalidateContactsAndRoutes, revalidateEvidence, revalidateSearchResults, type PassScope } from "./content";
import { evaluateIdentities, runIdentityPass } from "./identity";
import { runDuplicatesPass } from "./duplicates";
import { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING } from "./version";

export { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING };

export interface RevalidationScope {
  facilityIds?: string[] | null;
  savedSearchIds?: string[] | null;
  briefIds?: string[] | null;
  /** Organizations whose company-level evidence and contacts changed (e.g. a company research run's org set). */
  orgIds?: string[] | null;
  /**
   * The write changed no route, contact, DNC flag or evidence that a saved search or brief reads (a call logged with no
   * referral, correction or DNC): search rows, counts and briefs are rebuilt only for facilities whose identity or
   * duplicate state this run changes. The scoped facilities' evidence, contacts and routes are still re-checked.
   */
  downstreamOnlyIfChanged?: boolean;
}

export interface RevalidationResult {
  evidence: number;
  identity: number;
  duplicates: number;
  contactsAndRoutes: number;
  searchResults: number;
  briefs: number;
  /** 1 when settings.credibility_rules_version was written. */
  version: number;
  total: number;
  /** Facilities whose identity or duplicate state changed in this run. */
  changedFacilityIds: string[];
}

/** Stored rules version (0 when the workspace was never revalidated). */
export function storedRulesVersion(db: DB): number {
  const v = getSetting<unknown>(db, RULES_VERSION_SETTING, 0);
  const n = typeof v === "number" ? v : Number((v as { version?: unknown } | null)?.version ?? v);
  return Number.isFinite(n) ? n : 0;
}

export function needsRevalidation(db: DB): boolean {
  return storedRulesVersion(db) < CREDIBILITY_RULES_VERSION;
}

function uniq(xs: (string | null | undefined)[]): string[] {
  return [...new Set(xs.filter((x): x is string => !!x))];
}

function inList(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

/** Widen a scope: linked partners of the facilities, searches that list them, briefs about them. */
function widen(db: DB, scope: RevalidationScope, changedFacilityIds: string[], now: Date): PassScope {
  const facilityIds = new Set(uniq([...(scope.facilityIds ?? []), ...changedFacilityIds]));
  if (facilityIds.size) {
    const ids = [...facilityIds];
    const links = db
      .prepare(`SELECT facility_id, canonical_facility_id FROM facility_links WHERE facility_id IN (${inList(ids.length)}) OR canonical_facility_id IN (${inList(ids.length)})`)
      .all(...ids, ...ids) as { facility_id: string; canonical_facility_id: string }[];
    for (const l of links) {
      facilityIds.add(l.facility_id);
      facilityIds.add(l.canonical_facility_id);
    }
  }
  const fids = [...facilityIds];
  const savedSearchIds = new Set(uniq(scope.savedSearchIds ?? []));
  const briefIds = new Set(uniq(scope.briefIds ?? []));
  if (fids.length) {
    for (const r of db.prepare(`SELECT DISTINCT saved_search_id AS id FROM search_results WHERE facility_id IN (${inList(fids.length)})`).all(...fids) as { id: string }[])
      savedSearchIds.add(r.id);
    const briefs = db.prepare(`SELECT id, facility_id, candidates_json, content_json FROM briefs`).all() as {
      id: string;
      facility_id: string | null;
      candidates_json: string | null;
      content_json: string;
    }[];
    for (const b of briefs) {
      if (b.facility_id && facilityIds.has(b.facility_id)) briefIds.add(b.id);
      else if (b.candidates_json && fids.some((id) => b.candidates_json!.includes(`"${id}"`))) briefIds.add(b.id);
      else if (fids.some((id) => b.content_json.includes(`"${id}"`))) briefIds.add(b.id); // peers / site references
    }
  }
  // Briefs that seed the searches in scope (their derived-search counts and peers read the same facilities).
  if (savedSearchIds.size) {
    const ss = [...savedSearchIds];
    for (const r of db
      .prepare(`SELECT DISTINCT reference_brief_id AS id FROM saved_searches WHERE id IN (${inList(ss.length)}) AND reference_brief_id IS NOT NULL`)
      .all(...ss) as { id: string }[])
      briefIds.add(r.id);
  }
  return { facilityIds: fids, savedSearchIds: [...savedSearchIds], briefIds: [...briefIds], orgIds: uniq(scope.orgIds ?? []), now };
}

/**
 * Run every credibility pass in order inside one transaction and record the rules version. `scope` limits the content
 * passes (evidence, contacts & routes, search results, briefs) to what changed; omit it for the whole workspace.
 */
export function revalidateWorkspace(db: DB, now: Date = new Date(), scope?: RevalidationScope | null): RevalidationResult {
  return db
    .transaction((): RevalidationResult => {
      const full = !scope;
      const first: PassScope = full
        ? { facilityIds: null, savedSearchIds: null, briefIds: null, now }
        : {
            facilityIds: uniq(scope!.facilityIds ?? []),
            savedSearchIds: uniq(scope!.savedSearchIds ?? []),
            briefIds: uniq(scope!.briefIds ?? []),
            orgIds: uniq(scope!.orgIds ?? []),
            now,
          };
      // Identity is evaluated (not written) first: the evidence rules treat a word that appears only in a business name
      // as weak, and the display names this run will write (a rep's "Use this name", a name resolved from the page) are
      // business names too. Without them a second run would re-judge that evidence.
      const identities = evaluateIdentities(db);
      const displayNames = new Map([...identities.values()].map((v) => [v.facilityId, v.displayName] as [string, string | null]));
      const evidence = revalidateEvidence(db, first, { displayNames });
      const ident = runIdentityPass(db, identities);
      const dup = runDuplicatesPass(db, now, ident.identities);
      const changedFacilityIds = uniq([...ident.changedIds, ...dup.changedIds]);
      const rest: PassScope = full ? first : widen(db, scope!, changedFacilityIds, now);
      const contactsAndRoutes = revalidateContactsAndRoutes(db, rest);
      // A write nothing downstream reads (a plain call): only facilities whose review state changed reach the search
      // rows and briefs — the expensive part of a scoped run on a large workspace.
      const downstream: PassScope | null =
        !full && scope!.downstreamOnlyIfChanged ? (changedFacilityIds.length ? widen(db, { facilityIds: changedFacilityIds }, [], now) : null) : rest;
      const searchResults = downstream ? revalidateSearchResults(db, downstream) : 0;
      const briefs = downstream ? rebuildBriefs(db, downstream) : 0;
      let version = 0;
      // Only a whole-workspace run records the version: a scoped run (a decision, a research write) has not reviewed
      // the rest of the workspace, so an older workspace still gets its full pass at the next bootstrap.
      if (full && storedRulesVersion(db) !== CREDIBILITY_RULES_VERSION) {
        setSetting(db, RULES_VERSION_SETTING, CREDIBILITY_RULES_VERSION);
        version = 1;
      }
      const total = evidence + ident.changed + dup.changed + contactsAndRoutes + searchResults + briefs + version;
      return {
        evidence,
        identity: ident.changed,
        duplicates: dup.changed,
        contactsAndRoutes,
        searchResults,
        briefs,
        version,
        total,
        changedFacilityIds,
      };
    })
    .immediate();
}

/** Bootstrap hook: revalidate the whole workspace when the stored rules version is older than the code's. */
export function revalidateIfOutdated(db: DB, now: Date = new Date(), force = false): RevalidationResult | null {
  if (!force && !needsRevalidation(db)) return null;
  return revalidateWorkspace(db, now);
}

/**
 * Hook after research persistence, a contact correction or a call: never lets a revalidation problem fail the
 * operation that triggered it (the next run or bootstrap applies the rules again). Returns null on failure.
 */
export function revalidateAfterWrite(db: DB, now: Date, scope: RevalidationScope, log?: (msg: string) => void): RevalidationResult | null {
  try {
    return revalidateWorkspace(db, now, scope);
  } catch (e) {
    const msg = `Credibility review could not run: ${e instanceof Error ? e.message : String(e)}`;
    if (log) log(msg);
    else console.error("[review]", msg);
    return null;
  }
}
