/**
 * What empty Calls offers (docs/pilot/IMPLEMENTATION_PLAN.md decision 4, B1 CallsStartView, BP6). READ-ONLY: no
 * writes, no call block, nothing is added to a campaign or dialed.
 *
 * Sources are the saved searches of the active territory (a search with no recorded territory is kept: its counts
 * only ever include facilities inside the territory). Counts are distinct canonical facilities, the same rule as the
 * Research rows (read.searchFacilitySets), and across searches the union of facility ids, never a sum.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { CallsStartSource, CallsStartView } from "../api-types";
import type { Provenance, TerritoryConfig } from "../types";
import { canonicalOf, facilityCards, facilityDnc, searchFacilitySets } from "../read";
import { getActiveTerritory } from "../research/territory";

interface SearchRow {
  id: string;
  name: string;
  input_kind: string;
  status: CallsStartSource["status"];
  provenance: Provenance;
  is_demo: number;
  reference_brief_id: string | null;
  ref_org_name: string | null;
  territory_id: string | null;
  territory_snapshot_json: string | null;
  executed_at: string | null;
  created_at: string;
}

/** Canonical facility ids that are active members of an active campaign. */
function campaignSites(db: DB): Set<string> {
  const rows = db
    .prepare(`SELECT m.facility_id FROM campaign_members m JOIN campaigns c ON c.id = m.campaign_id WHERE m.status = 'active' AND c.status = 'active'`)
    .all() as { facility_id: string }[];
  const ids = rows.map((r) => r.facility_id);
  const canon = canonicalOf(db, ids);
  return new Set(ids.map((id) => canon.get(id) ?? id));
}

/**
 * Would the queue surface a due callback at this (canonical) site? computeQueue (queue.ts) drops a site whose account
 * (operator, brand or parent) is do-not-contact before it looks at follow-ups, so that callback is never a queue item in
 * any scope. Every other due callback is surfaced: closed, customer and held-for-review sites still list it, and a site
 * with no callable route lists it as a held "find a working number" line. The DNC test is read.facilityDnc, the same
 * MAX(operator, brand, parent dnc) rule the queue applies to the canonical site.
 */
function queueSurfacesDueCallback(db: DB, siteId: string, memo: Map<string, boolean>): boolean {
  let ok = memo.get(siteId);
  if (ok === undefined) {
    ok = !facilityDnc(db, siteId);
    memo.set(siteId, ok);
  }
  return ok;
}

/**
 * Open callbacks due now for active members of active campaigns, canonical-mapped, by campaign. Only callbacks the queue
 * can surface count (a do-not-contact site's never does, so a "Resume" or "callback due" link always leads to one). A
 * callback at a site in two campaigns counts once in the total (for the campaign it joined first) so the split always
 * sums to the total.
 */
export function dueCallbacksByCampaign(db: DB, now: Date): { total: number; byCampaign: { id: string; name: string; count: number }[]; perCampaign: Map<string, number> } {
  const members = db
    .prepare(
      `SELECT m.facility_id, c.id AS campaign_id, c.name, c.created_at FROM campaign_members m JOIN campaigns c ON c.id = m.campaign_id
       WHERE m.status = 'active' AND c.status = 'active' ORDER BY m.added_at, c.created_at, c.id, m.position`,
    )
    .all() as { facility_id: string; campaign_id: string; name: string; created_at: string }[];
  // The queue's due rule: an open callback, due now, at a facility that exists (followUpViews joins facilities).
  const due = db
    .prepare(
      `SELECT fu.id, fu.facility_id FROM follow_ups fu JOIN facilities f ON f.id = fu.facility_id
       WHERE fu.status = 'open' AND fu.kind = 'callback' AND fu.due_at <= ? ORDER BY fu.due_at, fu.id`,
    )
    .all(now.toISOString()) as { id: string; facility_id: string }[];
  const canon = canonicalOf(db, [...members.map((m) => m.facility_id), ...due.map((d) => d.facility_id)]);
  const site = (id: string) => canon.get(id) ?? id;
  const surfaces = new Map<string, boolean>();
  // Every active campaign a site is in (first-joined first), and each campaign's name.
  const campaignsOf = new Map<string, string[]>();
  const names = new Map<string, string>();
  for (const m of members) {
    names.set(m.campaign_id, m.name);
    const list = campaignsOf.get(site(m.facility_id)) ?? [];
    if (!list.includes(m.campaign_id)) list.push(m.campaign_id);
    campaignsOf.set(site(m.facility_id), list);
  }
  const perCampaign = new Map<string, number>();
  const attributed = new Map<string, number>();
  let total = 0;
  for (const d of due) {
    const list = campaignsOf.get(site(d.facility_id));
    if (!list?.length) continue;
    if (!queueSurfacesDueCallback(db, site(d.facility_id), surfaces)) continue;
    total++;
    attributed.set(list[0], (attributed.get(list[0]) ?? 0) + 1);
    for (const cid of list) perCampaign.set(cid, (perCampaign.get(cid) ?? 0) + 1);
  }
  const byCampaign = [...attributed]
    .map(([id, count]) => ({ id, name: names.get(id) ?? id, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { total, byCampaign, perCampaign };
}

function sourceKind(r: SearchRow): CallsStartSource["kind"] {
  return r.input_kind === "saved_records" ? "saved_records" : "discovery";
}

/** Ranking class of a source with eligible facilities: live non-demo discovery, then saved records, then demo. */
function eligibleClass(s: CallsStartSource): number {
  if (s.kind === "saved_records") return 1;
  return s.isDemo ? 2 : 0;
}

function inTerritory(r: SearchRow, territory: TerritoryConfig): boolean {
  if (r.territory_id) return r.territory_id === territory.id;
  const snap = parseJson<{ id?: string } | null>(r.territory_snapshot_json, null);
  return !snap?.id || snap.id === territory.id;
}

export function getCallsStart(db: DB, now: Date): CallsStartView {
  const territory = getActiveTerritory(db);
  const rows = (
    db
      .prepare(
        `SELECT s.id, s.name, s.input_kind, s.status, s.provenance, s.is_demo, s.reference_brief_id, o.name AS ref_org_name,
                s.territory_id, s.territory_snapshot_json, s.executed_at, s.created_at
         FROM saved_searches s LEFT JOIN organizations o ON o.id = s.reference_org_id`,
      )
      .all() as SearchRow[]
  ).filter((r) => inTerritory(r, territory));
  const sets = searchFacilitySets(
    db,
    rows.map((r) => r.id),
  );
  const inCampaign = campaignSites(db);

  const draft: CallsStartSource[] = rows.map((r) => {
    const s = sets.get(r.id) ?? { eligible: new Set<string>(), callable: new Set<string>(), review: new Set<string>(), removed: new Set<string>() };
    const ids = [...s.eligible].sort();
    return {
      searchId: r.id,
      name: r.name,
      kind: sourceKind(r),
      provenance: r.provenance,
      isDemo: Number(r.is_demo) === 1,
      status: r.status,
      referenceOrgName: r.ref_org_name,
      referenceBriefId: r.reference_brief_id,
      executedAt: r.executed_at,
      eligibleCount: s.eligible.size,
      callableCount: s.callable.size,
      reviewCount: s.review.size,
      removedCount: s.removed.size,
      notInCampaignCount: ids.filter((id) => !inCampaign.has(id)).length,
      overlapCount: 0,
      facilityIds: ids,
    };
  });

  // Order (B1): eligible first (live discovery, saved records, demo; then more not-in-campaign, newer); then held-only;
  // then zero-result succeeded runs. Anything else (pending / failed with nothing found) is not a source to offer.
  const eligible = draft.filter((s) => s.eligibleCount > 0);
  const held = draft.filter((s) => s.eligibleCount === 0 && s.reviewCount > 0);
  const zero = draft.filter((s) => s.eligibleCount === 0 && s.reviewCount === 0 && s.status === "succeeded");
  const newer = (a: CallsStartSource, b: CallsStartSource) => (b.executedAt ?? "").localeCompare(a.executedAt ?? "") || a.name.localeCompare(b.name) || a.searchId.localeCompare(b.searchId);
  eligible.sort((a, b) => eligibleClass(a) - eligibleClass(b) || b.notInCampaignCount - a.notInCampaignCount || newer(a, b));
  held.sort((a, b) => b.reviewCount - a.reviewCount || newer(a, b));
  zero.sort(newer);
  const sources = [...eligible, ...held, ...zero];

  // Overlap: eligible facilities a higher-ranked source (B1 order) already counted. The union is what the rep can call.
  // Calls start may lead with a lower-ranked list (its primary is the first list with a facility not yet in a campaign),
  // so it recounts overlap from facilityIds in the order it shows them (components/calls/start.ts shownEligibleSources).
  const seen = new Set<string>();
  for (const s of sources) {
    s.overlapCount = s.facilityIds.filter((id) => seen.has(id)).length;
    for (const id of s.facilityIds) seen.add(id);
  }
  const notInCampaign = [...seen].filter((id) => !inCampaign.has(id));

  const due = dueCallbacksByCampaign(db, now);
  const campaignRows = db.prepare(`SELECT id FROM campaigns WHERE status = 'active'`).all() as { id: string }[];
  const memberRows = db
    .prepare(`SELECT m.campaign_id, m.facility_id FROM campaign_members m JOIN campaigns c ON c.id = m.campaign_id WHERE m.status = 'active' AND c.status = 'active'`)
    .all() as { campaign_id: string; facility_id: string }[];
  const withMembers = new Set(memberRows.map((m) => m.campaign_id));
  // A member the queue could call now (the campaign list's rule): settled identity, a callable route, not DNC.
  const memberCanon = canonicalOf(
    db,
    memberRows.map((m) => m.facility_id),
  );
  const siteOf = (id: string) => memberCanon.get(id) ?? id;
  const cards = facilityCards(db, [...new Set(memberRows.map((m) => siteOf(m.facility_id)))]);
  const callable = (id: string) => {
    const c = cards.get(siteOf(id));
    return !!c && c.callable && (c.reviewStatus ?? "eligible") === "eligible";
  };
  const withCallable = new Set(memberRows.filter((m) => callable(m.facility_id)).map((m) => m.campaign_id));

  const state: CallsStartView["state"] =
    due.total > 0 ? "callbacks_due" : seen.size > 0 ? "eligible_research" : rows.length > 0 ? "no_eligible" : "no_research";

  return {
    territory: { id: territory.id, name: territory.name },
    dueCallbacks: due.total,
    dueByCampaign: due.byCampaign,
    campaigns: { active: campaignRows.length, withMembers: withMembers.size, withCallable: withCallable.size },
    sources,
    distinctEligible: seen.size,
    distinctNotInCampaign: notInCampaign.length,
    state,
    generatedAt: now.toISOString(),
  };
}
