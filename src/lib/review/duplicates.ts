/**
 * Duplicate sites across live and saved records (docs/audit/analysis/U1-credibility.md §2.2).
 *
 * Signals for each pair in the same ZIP (or city + state): the base street address (units, suites, buildings and
 * " - …" tails stripped, the house-number letter dropped, ordinals normalized), the domains the identity rests on,
 * the resolved operator and its org set, and name similarity.
 *
 *   same_site  same base address AND (a shared domain, OR the same / a related operator with no conflicting own
 *              domains)                                                                   → facility_links same_site;
 *              the non-canonical record becomes review_status 'linked' (shown on the canonical facility with both
 *              evidence trails). Canonical = rep-confirmed > curated > more evidence > older.
 *   ambiguous  same base address with an unknown operator and no distinct domains, or related operators with their own
 *              different domains; the same street with house numbers
 *              within 100 and a related operator or a shared domain; or the same operator and city with no street on
 *              one side                                                                    → possible_duplicate link;
 *              the newer / uncurated record goes to needs review, a curated or rep-confirmed record keeps its status.
 *   distinct   same base or same block, different operators with their own domains       → no link.
 *
 * Nothing is merged or deleted: facility rows, evidence and search memberships stay as they are. Rep decisions
 * (review_decisions subject_type 'facility_link': link / unlink) always win: "Not the same site" is stored as a
 * 'distinct' link and holds on every pass. No rule names a company.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { FacilityReviewStatus, ReviewReason } from "../types";
import { normalizeOrgName, normalizeStreet } from "../util/text";
import { nowIso, stableId } from "../util/ids";
import { domainIs } from "../research/researchUtil";
import { orgSetIdsResolver } from "../research/orgset";
import type { IdentityEvaluation } from "./identity";
import { namePrefix } from "./identity";
import { CREDIBILITY_RULES_VERSION } from "./version";

/* ------------------------------------------------------------------ */
/* Addresses                                                           */
/* ------------------------------------------------------------------ */

const ORDINAL: Record<string, string> = {
  first: "1st",
  second: "2nd",
  third: "3rd",
  fourth: "4th",
  fifth: "5th",
  sixth: "6th",
  seventh: "7th",
  eighth: "8th",
  ninth: "9th",
  tenth: "10th",
  eleventh: "11th",
  twelfth: "12th",
};

export interface BaseAddress {
  base: string;
  num: number | null;
  street: string;
}

/** "3100 San Pablo Avenue, Suite 170" → { base: "3100 san pablo ave", num: 3100, street: "san pablo ave" }. */
export function baseAddress(line: string | null | undefined): BaseAddress | null {
  if (!line || !String(line).trim()) return null;
  let raw = String(line).replace(/\s+-\s+.*$/, "");
  for (let k = 0; k < 3; k++) {
    raw = raw.replace(/(?:,?\s*)(?:#|suite\b|ste\b\.?|unit\b|bldg\b\.?|building\b|fl\b\.?|floor\b|apt\b\.?|rm\b|room\b|pillar\b|dock\b)\s*[\w-]+\s*$/i, "");
  }
  const s = normalizeStreet(raw)
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ORDINAL[w] ?? w)
    .join(" ")
    .trim();
  if (!s) return null;
  const m = s.match(/^(\d+)[a-z]?\s+(.*)$/);
  if (!m) return { base: s, num: null, street: s };
  return { base: `${m[1]} ${m[2].trim()}`, num: Number(m[1]), street: m[2].trim() };
}

/* ------------------------------------------------------------------ */
/* Pure pair rule                                                      */
/* ------------------------------------------------------------------ */

export type DuplicateOutcome = "same_site" | "ambiguous" | "distinct";

export interface DuplicateSide {
  id: string;
  name: string;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  /** Domains this facility's identity rests on (own site, operator, resolved operator). Platforms never count. */
  domains: string[];
  /** Resolved operator org (identity) or the stored operator. */
  operatorId: string | null;
  /** baseAddress(addressLine), when already computed (undefined = compute it). */
  base?: BaseAddress | null;
  /** Normalized name tokens (filled on first use). */
  nameTokens?: Set<string>;
}

export function sameArea(a: Pick<DuplicateSide, "zip" | "city" | "state">, b: Pick<DuplicateSide, "zip" | "city" | "state">): boolean {
  if (a.zip && b.zip && a.zip.slice(0, 5) === b.zip.slice(0, 5)) return true;
  return !!a.city && !!b.city && a.city.trim().toLowerCase() === b.city.trim().toLowerCase() && (a.state ?? "").toLowerCase() === (b.state ?? "").toLowerCase();
}

function nameTokens(name: string): Set<string> {
  return new Set(normalizeOrgName(namePrefix(name)).split(" ").filter(Boolean));
}

function nameSimilarity(a: DuplicateSide, b: DuplicateSide): number {
  const ta = (a.nameTokens ??= nameTokens(a.name));
  const tb = (b.nameTokens ??= nameTokens(b.name));
  let inter = 0;
  for (const x of ta) if (tb.has(x)) inter++;
  return inter / Math.max(1, ta.size + tb.size - inter);
}

/**
 * Outcome for one pair (null = not comparable: different area or no address relation). `related(a, b)` says whether
 * two operator orgs are the same company picture (same org or linked through the org set).
 */
export function classifyPair(
  a: DuplicateSide,
  b: DuplicateSide,
  related: (x: string | null, y: string | null) => boolean,
): { outcome: DuplicateOutcome; signals: string[] } | null {
  if (a.id === b.id || !sameArea(a, b)) return null;
  const ba = a.base !== undefined ? a.base : baseAddress(a.addressLine);
  const bb = b.base !== undefined ? b.base : baseAddress(b.addressLine);
  const sharedDomain = a.domains.some((d) => b.domains.some((e) => domainIs(d, e) || domainIs(e, d)));
  const opRel = related(a.operatorId, b.operatorId);
  const sameOp = !!a.operatorId && a.operatorId === b.operatorId;
  const signals: string[] = [];
  if (sharedDomain) signals.push("shared domain");
  if (opRel) signals.push(sameOp ? "same operator" : "related operators");
  const sim = nameSimilarity(a, b);
  if (sim >= 0.5) signals.push(`similar names`);
  const distinctDomains = a.domains.length > 0 && b.domains.length > 0 && !sharedDomain;
  if (ba && bb && ba.base === bb.base) {
    signals.unshift(`same street address "${ba.base}"${(a.addressLine ?? "") !== (b.addressLine ?? "") ? " (unit or suite differs)" : ""}`);
    if (sharedDomain) return { outcome: "same_site", signals };
    // Related operators (a brand and its co-packer, say) at one address with their own, different domains may be two
    // businesses under one roof: never linked automatically, held for a rep instead (U1 §5 risk 4).
    if (opRel) return distinctDomains ? { outcome: "ambiguous", signals: [...signals, "related operators with their own domains"] } : { outcome: "same_site", signals };
    if (distinctDomains) return { outcome: "distinct", signals: [...signals, "different operators with their own domains (co-located businesses)"] };
    return { outcome: "ambiguous", signals };
  }
  if (ba && bb && ba.street === bb.street && ba.num != null && bb.num != null && Math.abs(ba.num - bb.num) <= 100) {
    signals.unshift(`same street, house numbers ${ba.num} and ${bb.num}`);
    if (opRel || sharedDomain) return { outcome: "ambiguous", signals };
    return { outcome: "distinct", signals: [...signals, distinctDomains ? "different operators with their own domains (neighbors)" : "no shared operator or domain"] };
  }
  if ((!a.addressLine || !b.addressLine) && sameOp) {
    return { outcome: "ambiguous", signals: ["same operator and city; one record has no street address", ...signals.filter((s) => s !== "same operator")] };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Workspace evaluation                                                */
/* ------------------------------------------------------------------ */

export interface DesiredLink {
  facilityId: string;
  canonicalId: string;
  relation: "same_site" | "possible_duplicate" | "distinct";
  origin: "auto" | "rep";
  signals: string[];
}

export interface FacilityReviewState {
  status: FacilityReviewStatus;
  reasons: ReviewReason[];
}

export interface DuplicateEvaluation {
  links: DesiredLink[];
  /** Final review state of every facility (identity combined with duplicates). */
  states: Map<string, FacilityReviewState>;
}

interface FacRow {
  id: string;
  name: string;
  display_name: string | null;
  operator_org_id: string | null;
  address_line: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  created_at: string;
}

/** Unordered pair key ("a|b" with a < b). */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Rep link / unlink decisions: unlinked pairs (unordered) and links (facility → canonical), latest first wins. */
export function linkDecisions(db: DB): { unlinked: Set<string>; links: { facilityId: string; canonicalId: string; at: string }[] } {
  const rows = db
    .prepare(`SELECT subject_key, decision, decided_at FROM review_decisions WHERE subject_type = 'facility_link' AND decision IN ('link','unlink') ORDER BY decided_at, id`)
    .all() as { subject_key: string; decision: "link" | "unlink"; decided_at: string }[];
  const latest = new Map<string, { decision: "link" | "unlink"; a: string; b: string; at: string }>();
  for (const r of rows) {
    const [a, b] = r.subject_key.split("|");
    if (!a || !b || a === b) continue;
    latest.set(pairKey(a, b), { decision: r.decision, a, b, at: r.decided_at });
  }
  const unlinked = new Set<string>();
  const links: { facilityId: string; canonicalId: string; at: string }[] = [];
  for (const [k, v] of latest) {
    if (v.decision === "unlink") unlinked.add(k);
    else links.push({ facilityId: v.a, canonicalId: v.b, at: v.at });
  }
  return { unlinked, links };
}

export function evaluateDuplicates(db: DB, identities: Map<string, IdentityEvaluation>): DuplicateEvaluation {
  const facs = db
    .prepare(`SELECT id, name, display_name, operator_org_id, address_line, city, state, zip, created_at FROM facilities ORDER BY created_at, id`)
    .all() as FacRow[];
  const byId = new Map(facs.map((f) => [f.id, f]));
  const evCount = new Map(
    (db.prepare(`SELECT subject_id AS id, COUNT(*) AS n FROM evidence WHERE subject_type = 'facility' GROUP BY subject_id`).all() as { id: string; n: number }[]).map((r) => [
      r.id,
      Number(r.n),
    ]),
  );
  const idOf = (f: FacRow) => identities.get(f.id);
  const display = (id: string) => {
    const f = byId.get(id);
    return f ? (idOf(f)?.displayName ?? f.display_name ?? f.name) : id;
  };
  const side = (f: FacRow): DuplicateSide => ({
    id: f.id,
    name: idOf(f)?.displayName ?? f.name,
    addressLine: f.address_line,
    city: f.city,
    state: f.state,
    zip: f.zip,
    domains: idOf(f)?.ownDomains ?? [],
    operatorId: idOf(f)?.resolvedOperatorOrgId ?? f.operator_org_id,
  });
  // Org sets from relationships loaded once (resolveOrgSet's traversal), not several queries per organization.
  const setOf = orgSetIdsResolver(db);
  const related = (x: string | null, y: string | null) => !!x && !!y && (x === y || setOf(x).includes(y) || setOf(y).includes(x));
  /**
   * Canonical / kept-eligible order: rep-confirmed > curated > an identity resting on the business's own domain (an
   * operator with its own site outranks an unknown operator printed at the same address) > more evidence > older.
   */
  const rank = (id: string): [number, number, number, number, string] => {
    const f = byId.get(id)!;
    const basis = idOf(f)?.basis ?? null;
    const ownDomain = (idOf(f)?.ownDomains.length ?? 0) > 0 ? 1 : 0;
    return [basis === "rep_confirmed" ? 2 : basis === "curated" ? 1 : 0, ownDomain, evCount.get(id) ?? 0, -Date.parse(f.created_at || "") || 0, f.id];
  };
  const better = (a: string, b: string): boolean => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < 4; i++) if (ra[i] !== rb[i]) return (ra[i] as number) > (rb[i] as number);
    return ra[4] < rb[4];
  };
  const protectedFromLink = (id: string) => idOf(byId.get(id)!)?.basis === "rep_confirmed";
  const protectedFromReview = (id: string) => {
    const b = idOf(byId.get(id)!)?.basis;
    return b === "rep_confirmed" || b === "curated";
  };

  /*
   * Candidate pairs: same ZIP or same city + state, and only the pairs classifyPair can relate — the same street name
   * (the same base address, or house numbers within 100), or one record without a street and the same operator.
   * Every other pair in an area returns null, so the work grows with the records on one street, not the whole city.
   * Each record's side (its base address included) is computed once.
   */
  const sides = new Map<string, DuplicateSide>();
  const sideOf = (f: FacRow): DuplicateSide => {
    let s = sides.get(f.id);
    if (!s) {
      s = side(f);
      s.base = baseAddress(s.addressLine);
      sides.set(f.id, s);
    }
    return s;
  };
  const buckets = new Map<string, FacRow[]>();
  const add = (k: string, f: FacRow) => {
    const list = buckets.get(k);
    if (list) list.push(f);
    else buckets.set(k, [f]);
  };
  for (const f of facs) {
    const areas: string[] = [];
    if (f.zip) areas.push(`zip:${f.zip.slice(0, 5)}`);
    if (f.city) areas.push(`city:${f.city.trim().toLowerCase()}|${(f.state ?? "").toLowerCase()}`);
    const s = sideOf(f);
    for (const area of areas) {
      if (s.addressLine) {
        if (s.base) add(`${area}#street:${s.base.street}`, f);
      } else {
        add(`${area}#noaddr`, f);
      }
      if (s.operatorId) add(`${area}#op:${s.operatorId}`, f);
    }
  }
  const seenPairs = new Set<string>();
  const pairs: { a: string; b: string; outcome: DuplicateOutcome; signals: string[] }[] = [];
  for (const [key, list] of buckets) {
    // Records without a street relate only to a record of the same operator (the #op buckets cover those pairs).
    if (key.endsWith("#noaddr")) continue;
    const opBucket = key.includes("#op:");
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = sideOf(list[i]);
        const b = sideOf(list[j]);
        if (opBucket && a.addressLine && b.addressLine) continue; // both addressed: their street bucket compares them
        const k = pairKey(list[i].id, list[j].id);
        if (seenPairs.has(k)) continue;
        seenPairs.add(k);
        const r = classifyPair(a, b, related);
        if (r) pairs.push({ a: list[i].id, b: list[j].id, ...r });
      }
  }
  // Pair order as before (a stable order for the union-find and the possible-duplicate notes): facility order.
  const order = new Map(facs.map((f, i) => [f.id, i]));
  pairs.sort((x, y) => Math.min(order.get(x.a)!, order.get(x.b)!) - Math.min(order.get(y.a)!, order.get(y.b)!) || Math.max(order.get(x.a)!, order.get(x.b)!) - Math.max(order.get(y.a)!, order.get(y.b)!));

  const decisions = linkDecisions(db);
  const isUnlinked = (a: string, b: string) => decisions.unlinked.has(pairKey(a, b));

  /* Same-site groups (union-find over auto and rep links, minus rep "not the same site"). */
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let p = parent.get(x) ?? x;
    if (p !== x) {
      p = find(p);
      parent.set(x, p);
    }
    return p;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  const pairSignals = new Map<string, string[]>();
  for (const p of pairs) {
    if (p.outcome !== "same_site" || isUnlinked(p.a, p.b)) continue;
    union(p.a, p.b);
    pairSignals.set(pairKey(p.a, p.b), p.signals);
  }
  const repLinks = decisions.links.filter((l) => byId.has(l.facilityId) && byId.has(l.canonicalId));
  for (const l of repLinks) union(l.facilityId, l.canonicalId);

  const groups = new Map<string, string[]>();
  for (const f of facs) {
    const r = find(f.id);
    groups.set(r, [...(groups.get(r) ?? []), f.id]);
  }

  const links: DesiredLink[] = [];
  const linkedTo = new Map<string, string>();
  const possible = new Map<string, { canonicalId: string; signals: string[] }[]>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const repInGroup = repLinks.filter((l) => members.includes(l.facilityId)).sort((a, b) => b.at.localeCompare(a.at));
    let canonical = repInGroup[0]?.canonicalId ?? members[0];
    if (!repInGroup.length) for (const m of members) if (better(m, canonical)) canonical = m;
    for (const m of members) {
      if (m === canonical || isUnlinked(m, canonical)) continue;
      const rep = repLinks.some((l) => pairKey(l.facilityId, l.canonicalId) === pairKey(m, canonical));
      const signals = rep ? ["linked by a rep"] : (pairSignals.get(pairKey(m, canonical)) ?? ["same site as another record in this group"]);
      if (!rep && protectedFromLink(m)) {
        links.push({ facilityId: m, canonicalId: canonical, relation: "possible_duplicate", origin: "auto", signals });
        continue;
      }
      links.push({ facilityId: m, canonicalId: canonical, relation: "same_site", origin: rep ? "rep" : "auto", signals });
      linkedTo.set(m, canonical);
    }
  }
  // A possible duplicate of a linked (same-site) record is a possible duplicate of the site it is linked to: one note
  // and one link per site, not one per record of that site.
  // When the site's own record and the other record are clearly distinct (their own domains differ), the ambiguity
  // came only from the linked record's thinner identity and is resolved by the link: no note.
  const seenAmbiguous = new Set<string>();
  const outcomeOf = new Map(pairs.map((p) => [pairKey(p.a, p.b), p.outcome]));
  for (const p of pairs) {
    if (p.outcome !== "ambiguous" || isUnlinked(p.a, p.b) || find(p.a) === find(p.b)) continue;
    const a = linkedTo.get(p.a) ?? p.a;
    const b = linkedTo.get(p.b) ?? p.b;
    if (a === b || isUnlinked(a, b) || seenAmbiguous.has(pairKey(a, b))) continue;
    if ((a !== p.a || b !== p.b) && outcomeOf.get(pairKey(a, b)) !== "ambiguous") continue;
    seenAmbiguous.add(pairKey(a, b));
    const [canon, other] = better(a, b) ? [a, b] : [b, a];
    links.push({ facilityId: other, canonicalId: canon, relation: "possible_duplicate", origin: "auto", signals: p.signals });
    possible.set(other, [...(possible.get(other) ?? []), { canonicalId: canon, signals: p.signals }]);
  }
  for (const k of decisions.unlinked) {
    const [a, b] = k.split("|");
    if (byId.has(a) && byId.has(b)) links.push({ facilityId: a, canonicalId: b, relation: "distinct", origin: "rep", signals: ["a rep marked these as different sites"] });
  }

  /* Final review state per facility. */
  const states = new Map<string, FacilityReviewState>();
  for (const f of facs) {
    const idn = idOf(f);
    let status: FacilityReviewStatus = idn?.status ?? "eligible";
    let reasons: ReviewReason[] = [...(idn?.reasons ?? [])];
    const canon = linkedTo.get(f.id);
    if (canon) {
      status = "linked";
      reasons = [{ code: "same_site", text: `Same site as ${display(canon)}; both records and their evidence are kept and shown together.` }, ...reasons];
    } else if (possible.has(f.id) && !protectedFromReview(f.id)) {
      if (status === "eligible") status = "needs_review";
      for (const p of possible.get(f.id)!)
        reasons.push({ code: "possible_duplicate", text: `Possible duplicate of ${display(p.canonicalId)} (${p.signals.join("; ")}). Confirm whether this is the same site.` });
    }
    states.set(f.id, { status, reasons });
  }
  return { links, states };
}

/* ------------------------------------------------------------------ */
/* Pass: write links and the final review state                        */
/* ------------------------------------------------------------------ */

export interface DuplicatesPassResult {
  /** facility_links rows inserted / updated / deleted plus facilities whose review state changed. */
  changed: number;
  /** Facilities whose links or review state changed. */
  changedIds: string[];
}

interface LinkRow {
  id: string;
  facility_id: string;
  canonical_facility_id: string;
  relation: string;
  origin: string;
  signals_json: string;
  rules_version: number | null;
}

export function runDuplicatesPass(db: DB, now: Date, identities: Map<string, IdentityEvaluation>): DuplicatesPassResult {
  const ts = nowIso(now);
  const { links, states } = evaluateDuplicates(db, identities);
  let changed = 0;
  const changedIds = new Set<string>();

  /* facility_links: the table is derived state (rules + rep decisions); rows no longer produced are removed. */
  const existing = db.prepare(`SELECT * FROM facility_links`).all() as LinkRow[];
  const exKey = new Map(existing.map((r) => [`${r.facility_id}|${r.canonical_facility_id}`, r]));
  const want = new Map(links.map((l) => [`${l.facilityId}|${l.canonicalId}`, l]));
  const del = db.prepare(`DELETE FROM facility_links WHERE id = ?`);
  for (const [k, r] of exKey) {
    if (want.has(k)) continue;
    del.run(r.id);
    changed++;
    changedIds.add(r.facility_id);
    changedIds.add(r.canonical_facility_id);
  }
  const ins = db.prepare(
    `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, signals_json, rules_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const upd = db.prepare(`UPDATE facility_links SET relation = ?, origin = ?, signals_json = ?, rules_version = ?, updated_at = ? WHERE id = ?`);
  for (const [k, l] of want) {
    const signals = JSON.stringify({ signals: l.signals });
    const r = exKey.get(k);
    if (!r) {
      ins.run(stableId("fl", l.facilityId, l.canonicalId), l.facilityId, l.canonicalId, l.relation, l.origin, signals, CREDIBILITY_RULES_VERSION, ts, ts);
    } else if (r.relation !== l.relation || r.origin !== l.origin || r.signals_json !== signals || r.rules_version !== CREDIBILITY_RULES_VERSION) {
      upd.run(l.relation, l.origin, signals, CREDIBILITY_RULES_VERSION, ts, r.id);
    } else continue;
    changed++;
    changedIds.add(l.facilityId);
    changedIds.add(l.canonicalId);
  }

  /* facilities: review_status / review_reasons_json / reviewed_at / review_rules_version, only when they differ. */
  const cur = db.prepare(`SELECT id, review_status, review_reasons_json, review_rules_version FROM facilities`).all() as {
    id: string;
    review_status: string;
    review_reasons_json: string;
    review_rules_version: number | null;
  }[];
  const setState = db.prepare(`UPDATE facilities SET review_status = ?, review_reasons_json = ?, reviewed_at = ?, review_rules_version = ? WHERE id = ?`);
  const setVersion = db.prepare(`UPDATE facilities SET review_rules_version = ? WHERE id = ?`);
  for (const c of cur) {
    const s = states.get(c.id);
    if (!s) continue;
    const reasons = JSON.stringify(s.reasons);
    if (c.review_status !== s.status || c.review_reasons_json !== reasons) {
      setState.run(s.status, reasons, ts, CREDIBILITY_RULES_VERSION, c.id);
      changed++;
      changedIds.add(c.id);
    } else if (c.review_rules_version !== CREDIBILITY_RULES_VERSION) {
      setVersion.run(CREDIBILITY_RULES_VERSION, c.id);
      changed++;
    }
  }
  return { changed, changedIds: [...changedIds] };
}

/* ------------------------------------------------------------------ */
/* Read helpers                                                        */
/* ------------------------------------------------------------------ */

/** Canonical facility for each linked (same_site) facility. */
export function canonicalMap(db: DB, facilityIds?: string[] | null): Map<string, string> {
  const rows = db.prepare(`SELECT facility_id, canonical_facility_id FROM facility_links WHERE relation = 'same_site'`).all() as {
    facility_id: string;
    canonical_facility_id: string;
  }[];
  const out = new Map<string, string>();
  for (const r of rows) if (!facilityIds || facilityIds.includes(r.facility_id)) out.set(r.facility_id, r.canonical_facility_id);
  return out;
}

export function parseReasons(json: string | null | undefined): ReviewReason[] {
  const v = parseJson<unknown>(json ?? "[]", []);
  return Array.isArray(v)
    ? v
        .filter((x): x is { code: unknown; text: unknown } => !!x && typeof x === "object")
        .map((x) => ({ code: String(x.code ?? ""), text: String(x.text ?? "") }))
        .filter((x) => x.text)
    : [];
}
