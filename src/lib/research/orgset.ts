/**
 * Organization sets for named research and self-match exclusion (R2b).
 *
 * A company is rarely one record: "True Story Foods" is a brand of Vero Foods whose sausages are made by
 * Courage Production; "World Pantry" also appears as "WorldPantry.com LLC" and "WP Logistics". The org set is
 * the researched org plus the organizations linked to it through stored relationships (both directions), plus
 * batch-hint names that already resolve to stored orgs. Hint names that do not resolve stay "lead names":
 * they steer relevance checks and exclusions but are never stored as facts on their own.
 */
import type { DB } from "../db";
import type { Provenance } from "../types";
import { findOrganization, orgIdentity, upsertOrganization } from "../repo";
import { normalizeDomain, normalizeOrgName, squish } from "../util/text";
import { uniqCI } from "./researchUtil";

/** Relationship types that make another organization part of the same company picture. */
const SET_RELATIONS = new Set([
  "brand_of",
  "operated_by",
  "subsidiary_of",
  "parent_of",
  "manufactured_by",
  "acquired_by",
  "fulfilled_by",
  "related",
]);
/** Structural links we keep traversing through (ownership / operation), unlike loose "related" partners. */
const STRUCTURAL = new Set(["brand_of", "operated_by", "subsidiary_of", "parent_of", "manufactured_by", "acquired_by"]);

export interface OrgSet {
  rootId: string;
  rootName: string;
  /** Root first, then related orgs (identity: page attribution, the company's sites, self-match exclusion). */
  ids: string[];
  /**
   * Orgs whose own statements are facts about this company: the root, orgs reached from it only through
   * structural links (ownership / operation), and orgs the research hints name. A loosely "related" partner
   * (teapigs, Mariani for World Pantry) stays in `ids` but its products and steps are never the company's.
   */
  factIds: string[];
  /** Canonical names + aliases of every org in the set. */
  names: string[];
  normalizedNames: string[];
  domains: string[];
  /** Hint names (batch leads) that do not resolve to a stored org yet. */
  leadNames: string[];
  /** How each org joined the set: the root, a stored relationship, or only a research-hint name. */
  reachedBy: Record<string, "root" | "relationship" | "hint">;
}

interface RelRow {
  from_org_id: string;
  to_org_id: string;
  relation: string;
}

export function resolveOrgSet(db: DB, rootId: string, hintNames: string[] = []): OrgSet {
  const root = db.prepare(`SELECT id, name FROM organizations WHERE id = ?`).get(rootId) as { id: string; name: string } | undefined;
  const ids: string[] = [];
  const factIds: string[] = [];
  const seen = new Set<string>();
  const queue: { id: string; depth: number; expand: boolean }[] = [];
  const reachedBy: OrgSet["reachedBy"] = {};
  if (root) {
    seen.add(root.id);
    ids.push(root.id);
    factIds.push(root.id);
    reachedBy[root.id] = "root";
    queue.push({ id: root.id, depth: 0, expand: true });
  }
  const relStmt = db.prepare(`SELECT from_org_id, to_org_id, relation FROM org_relationships WHERE from_org_id = ? OR to_org_id = ?`);
  while (queue.length) {
    const cur = queue.shift()!;
    if (!cur.expand || cur.depth >= 3) continue;
    const rels = relStmt.all(cur.id, cur.id) as RelRow[];
    for (const r of rels) {
      if (!SET_RELATIONS.has(r.relation)) continue;
      const other = r.from_org_id === cur.id ? r.to_org_id : r.from_org_id;
      const structural = STRUCTURAL.has(r.relation) && factIds.includes(cur.id);
      if (seen.has(other)) {
        // First reached as a loose partner, now through ownership / operation: its statements count, and it expands.
        if (structural && !factIds.includes(other)) {
          factIds.push(other);
          queue.push({ id: other, depth: cur.depth + 1, expand: true });
        }
        continue;
      }
      seen.add(other);
      ids.push(other);
      if (structural) factIds.push(other);
      reachedBy[other] = "relationship";
      queue.push({ id: other, depth: cur.depth + 1, expand: STRUCTURAL.has(r.relation) });
    }
  }
  const leadNames: string[] = [];
  for (const raw of hintNames) {
    const name = squish(raw ?? "");
    if (!name) continue;
    const id = findOrganization(db, { name, domain: normalizeDomain(name) });
    if (id) {
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
        reachedBy[id] = "hint";
      }
      if (!factIds.includes(id)) factIds.push(id);
    } else {
      leadNames.push(name);
    }
  }
  const names: string[] = [];
  const normalized: string[] = [];
  const domains: string[] = [];
  for (const id of ids) {
    const ident = orgIdentity(db, id);
    names.push(...ident.names);
    normalized.push(...ident.normalized);
    if (ident.domain) domains.push(ident.domain);
  }
  return {
    rootId,
    rootName: root?.name ?? "",
    ids,
    factIds,
    names: uniqCI(names),
    normalizedNames: [...new Set(normalized.filter(Boolean))],
    domains: [...new Set(domains)],
    leadNames: uniqCI(leadNames),
    reachedBy,
  };
}

/**
 * The ids of resolveOrgSet(db, rootId) (no hint names) computed from relationships loaded once: for passes that ask
 * for the org set of every organization in the workspace (the duplicates pass), one query instead of several per org.
 * Same traversal as resolveOrgSet: set relations up to depth 3, expanding only through structural links.
 */
export function orgSetIdsResolver(db: DB): (rootId: string) => string[] {
  const rels = db.prepare(`SELECT from_org_id, to_org_id, relation FROM org_relationships`).all() as RelRow[];
  const byOrg = new Map<string, RelRow[]>();
  for (const r of rels) {
    for (const id of r.from_org_id === r.to_org_id ? [r.from_org_id] : [r.from_org_id, r.to_org_id]) {
      const list = byOrg.get(id);
      if (list) list.push(r);
      else byOrg.set(id, [r]);
    }
  }
  // Every organization id, read once on the first lookup (not two point reads per organization: the duplicates pass
  // runs after every call and decision, and each statement is a round trip on Turso).
  let orgIds: Set<string> | null = null;
  const exists = (id: string): boolean => {
    orgIds ??= new Set((db.prepare(`SELECT id FROM organizations`).all() as { id: string }[]).map((r) => r.id));
    return orgIds.has(id);
  };
  const cache = new Map<string, string[]>();
  return (rootId: string) => {
    const hit = cache.get(rootId);
    if (hit) return hit;
    if (!exists(rootId) || !byOrg.has(rootId)) {
      const out = exists(rootId) ? [rootId] : [];
      cache.set(rootId, out);
      return out;
    }
    const ids = [rootId];
    const factIds = [rootId];
    const seen = new Set([rootId]);
    const queue: { id: string; depth: number; expand: boolean }[] = [{ id: rootId, depth: 0, expand: true }];
    while (queue.length) {
      const cur = queue.shift()!;
      if (!cur.expand || cur.depth >= 3) continue;
      for (const r of byOrg.get(cur.id) ?? []) {
        if (!SET_RELATIONS.has(r.relation)) continue;
        const other = r.from_org_id === cur.id ? r.to_org_id : r.from_org_id;
        const structural = STRUCTURAL.has(r.relation) && factIds.includes(cur.id);
        if (seen.has(other)) {
          if (structural && !factIds.includes(other)) {
            factIds.push(other);
            queue.push({ id: other, depth: cur.depth + 1, expand: true });
          }
          continue;
        }
        seen.add(other);
        ids.push(other);
        if (structural) factIds.push(other);
        queue.push({ id: other, depth: cur.depth + 1, expand: STRUCTURAL.has(r.relation) });
      }
    }
    cache.set(rootId, ids);
    return ids;
  };
}

/**
 * Orgs whose stated products / work steps / Formic customer status describe this company at these sites:
 * the set's fact orgs plus each site's own operator, brand and parent (never a loosely related partner).
 */
export function factOrgIds(db: DB, set: OrgSet | null, facilityIds: string[], fallbackOrgId: string | null = null): string[] {
  const out = set ? [...set.factIds] : fallbackOrgId ? [fallbackOrgId] : [];
  const ids = [...new Set(facilityIds.filter(Boolean))];
  if (ids.length) {
    const rows = db
      .prepare(`SELECT operator_org_id, brand_org_id, parent_org_id FROM facilities WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as { operator_org_id: string | null; brand_org_id: string | null; parent_org_id: string | null }[];
    for (const r of rows) out.push(...[r.operator_org_id, r.brand_org_id, r.parent_org_id].filter((x): x is string => !!x));
  }
  return [...new Set(out)];
}

/** Names to look for in pages: org set names, aliases and unresolved lead names. */
export function orgSetSearchNames(set: OrgSet, extra: string[] = []): string[] {
  return uniqCI([...set.names, ...set.leadNames, ...extra]);
}

/** Resolve the organization Nick asked about (name or domain), creating it when unknown. */
export function resolveQueryOrg(db: DB, query: string, provenance: Provenance): { orgId: string; created: boolean; name: string } {
  const q = squish(query);
  const asDomain = /\s/.test(q) ? null : normalizeDomain(q);
  const existing = findOrganization(db, { name: q, domain: asDomain });
  if (existing) {
    const row = db.prepare(`SELECT name FROM organizations WHERE id = ?`).get(existing) as { name: string };
    return { orgId: existing, created: false, name: row.name };
  }
  const id = upsertOrganization(db, {
    name: q,
    domain: asDomain,
    website: asDomain ? `https://${asDomain}/` : null,
    provenance,
  });
  return { orgId: id, created: true, name: q };
}

/** Does the normalized name of a candidate business collide with any excluded name/alias? */
export function nameCollides(candidateName: string, excludedNames: string[]): boolean {
  const cand = ` ${normalizeOrgName(candidateName)} `;
  if (cand.trim().length < 2) return false;
  for (const ex of excludedNames) {
    const n = normalizeOrgName(ex);
    if (n.length < 4) continue;
    if (cand.includes(` ${n} `)) return true;
    // "WPLogistics" vs "WP Logistics": compare without spaces for multi-word names.
    if (n.includes(" ") && cand.replace(/ /g, "").includes(n.replace(/ /g, ""))) return true;
  }
  return false;
}
