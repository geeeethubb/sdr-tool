/**
 * Campaigns: saved call lists built from research results. Membership is keyed by (campaign, facility), so the
 * same site can sit in several campaigns while sharing one call history. Counts and timestamps always come from
 * stored records (campaign_members, call_activities, follow_ups).
 */
import { z } from "zod";
import type { DB } from "../db";
import type {
  AddMembersRequest,
  AddMembersResponse,
  CampaignMemberView,
  CampaignSummary,
  CampaignView,
  CreateCampaignRequest,
  FacilityCard,
  FollowUpView,
  UpdateMembersRequest,
} from "../api-types";
import type { CallOutcome } from "../types";
import { badRequest, notFound } from "../http";
import { canonicalOf, facilityCards, facilityDisplayName, followUpViews, reviewReasons } from "../read";
import { newId, nowIso } from "../util/ids";
import { audit } from "../repo";

/* ------------------------------------------------------------------ */
/* Request schemas (shared with the route handlers)                    */
/* ------------------------------------------------------------------ */

export const CAMPAIGN_NAME_MAX = 80;

export const createCampaignSchema = z.object({
  name: z
    .string()
    .transform((s) => s.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "Name the campaign").max(CAMPAIGN_NAME_MAX, `Keep the name to ${CAMPAIGN_NAME_MAX} characters`)),
  description: z
    .string()
    .max(500)
    .nullish()
    .transform((s) => (s && s.trim() ? s.trim() : undefined)),
});

const idList = z.array(z.string().trim().min(1).max(100)).max(2000);

export const addMembersSchema = z.object({
  facilityIds: idList.min(1, "Select at least one facility"),
  fromSearchId: z.string().trim().min(1).max(100).nullish(),
});

export const updateMembersSchema = z
  .object({
    order: idList.optional(),
    remove: idList.optional(),
  })
  .refine((v) => v.order !== undefined || v.remove !== undefined, { message: "Send order and/or remove" });

/* ------------------------------------------------------------------ */
/* Internal rows                                                       */
/* ------------------------------------------------------------------ */

interface CampaignRow {
  id: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  created_at: string;
  updated_at: string;
}

interface MemberRow {
  id: string;
  campaign_id: string;
  facility_id: string;
  position: number;
  status: "active" | "removed";
  added_from_search_id: string | null;
  added_at: string;
  search_name: string | null;
}

/** Imported call notes (CRM history) carry this idempotency-key prefix and never count as attempts. */
export const IMPORTED_ACTIVITY_PREFIX = "import:";

function inList(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

function uniqueInOrder(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function getCampaignRow(db: DB, id: string): CampaignRow | null {
  return (db.prepare(`SELECT * FROM campaigns WHERE id = ?`).get(id) as CampaignRow | undefined) ?? null;
}

function activeMemberRows(db: DB, campaignId: string): MemberRow[] {
  return db
    .prepare(
      `SELECT m.*, s.name AS search_name
       FROM campaign_members m
       LEFT JOIN saved_searches s ON s.id = m.added_from_search_id
       WHERE m.campaign_id = ? AND m.status = 'active'
       ORDER BY m.position ASC, m.added_at ASC, m.id ASC`,
    )
    .all(campaignId) as MemberRow[];
}

/**
 * Per campaign: attempts = saved outcomes recorded in that campaign; lastAt = latest of those for a facility that
 * is (or was) a member. Imported CRM history is never an attempt.
 */
function activityStats(db: DB, campaignIds: string[]): Map<string, { attempts: number; lastAt: string | null }> {
  const out = new Map<string, { attempts: number; lastAt: string | null }>();
  if (!campaignIds.length) return out;
  const rows = db
    .prepare(
      `SELECT a.campaign_id AS campaign_id, COUNT(*) AS attempts,
              MAX(CASE WHEN EXISTS (SELECT 1 FROM campaign_members m WHERE m.campaign_id = a.campaign_id AND m.facility_id = a.facility_id)
                       THEN a.occurred_at END) AS last_at
       FROM call_activities a
       WHERE a.campaign_id IN (${inList(campaignIds.length)})
         AND a.idempotency_key NOT LIKE '${IMPORTED_ACTIVITY_PREFIX}%'
       GROUP BY a.campaign_id`,
    )
    .all(...campaignIds) as { campaign_id: string; attempts: number; last_at: string | null }[];
  for (const r of rows) out.set(r.campaign_id, { attempts: Number(r.attempts), lastAt: r.last_at ?? null });
  return out;
}

function summarize(
  c: CampaignRow,
  members: { facility_id: string }[],
  callable: (facilityId: string) => boolean,
  stats: { attempts: number; lastAt: string | null } | undefined,
  siteOf: (facilityId: string) => string = (id) => id,
): CampaignSummary {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    status: c.status,
    memberCount: members.length,
    // Distinct sites: a member linked to another record as the same site counts as that site (once).
    callableCount: new Set(members.filter((m) => callable(m.facility_id)).map((m) => siteOf(m.facility_id))).size,
    attemptCount: stats?.attempts ?? 0,
    lastActivityAt: stats?.lastAt ?? null,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  };
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** All campaigns with stored counts; active first, then most recently worked/updated. */
export function listCampaigns(db: DB): CampaignSummary[] {
  const campaigns = db.prepare(`SELECT * FROM campaigns`).all() as CampaignRow[];
  if (!campaigns.length) return [];
  const members = db
    .prepare(`SELECT campaign_id, facility_id FROM campaign_members WHERE status = 'active'`)
    .all() as { campaign_id: string; facility_id: string }[];
  const byCampaign = new Map<string, { facility_id: string }[]>();
  for (const m of members) {
    const list = byCampaign.get(m.campaign_id) ?? [];
    list.push(m);
    byCampaign.set(m.campaign_id, list);
  }
  const canon = canonicalOf(
    db,
    members.map((m) => m.facility_id),
  );
  const siteOf = (fid: string) => canon.get(fid) ?? fid;
  const cards = facilityCards(db, [...members.map((m) => m.facility_id), ...canon.values()]);
  const stats = activityStats(
    db,
    campaigns.map((c) => c.id),
  );
  const summaries = campaigns.map((c) => summarize(c, byCampaign.get(c.id) ?? [], (fid) => callableEligible(cards.get(siteOf(fid))), stats.get(c.id), siteOf));
  const recency = (s: CampaignSummary) => (s.lastActivityAt && s.lastActivityAt > s.updatedAt ? s.lastActivityAt : s.updatedAt);
  return summaries.sort(
    (a, b) =>
      (a.status === b.status ? 0 : a.status === "active" ? -1 : 1) ||
      recency(b).localeCompare(recency(a)) ||
      b.createdAt.localeCompare(a.createdAt) ||
      a.name.localeCompare(b.name),
  );
}

/** One campaign with its active members in position order. */
export function getCampaignView(db: DB, campaignId: string, now: Date = new Date()): CampaignView | null {
  const c = getCampaignRow(db, campaignId);
  if (!c) return null;
  const rows = activeMemberRows(db, campaignId);
  const ids = rows.map((r) => r.facility_id);
  const cards = facilityCards(db, ids);
  const stats = activityStats(db, [campaignId]).get(campaignId);

  // Latest activity for each facility in ANY campaign (one shared call history per site).
  const lastTouch = new Map<string, { at: string; outcome: CallOutcome }>();
  if (ids.length) {
    const touches = db
      .prepare(
        `SELECT facility_id, occurred_at, outcome FROM (
           SELECT facility_id, occurred_at, outcome,
                  ROW_NUMBER() OVER (PARTITION BY facility_id ORDER BY occurred_at DESC, created_at DESC, id DESC) AS rn
           FROM call_activities WHERE facility_id IN (${inList(ids.length)})
         ) WHERE rn = 1`,
      )
      .all(...ids) as { facility_id: string; occurred_at: string; outcome: CallOutcome }[];
    for (const t of touches) lastTouch.set(t.facility_id, { at: t.occurred_at, outcome: t.outcome });
  }

  // Earliest open follow-up per facility (followUpViews orders by due_at ascending).
  const openFollowUps = new Map<string, FollowUpView>();
  if (ids.length) {
    for (const fu of followUpViews(db, { facilityIds: ids, status: "open", now })) {
      if (!openFollowUps.has(fu.facilityId)) openFollowUps.set(fu.facilityId, fu);
    }
  }

  const members: CampaignMemberView[] = [];
  for (const r of rows) {
    const facility = cards.get(r.facility_id);
    if (!facility) continue; // facility rows are FK-protected; skip defensively
    members.push({
      id: r.id,
      position: r.position,
      facility,
      addedFromSearch: r.added_from_search_id ? { id: r.added_from_search_id, name: r.search_name ?? "Saved search" } : null,
      addedAt: r.added_at,
      lastTouch: lastTouch.get(r.facility_id) ?? null,
      openFollowUp: openFollowUps.get(r.facility_id) ?? null,
    });
  }
  // A member linked to another record as the same site is callable through that site's canonical record.
  const canon = canonicalOf(db, ids);
  const siteOf = (fid: string) => canon.get(fid) ?? fid;
  const canonCards = facilityCards(db, [...canon.values()]);
  const summary = summarize(c, rows, (fid) => callableEligible(cards.get(siteOf(fid)) ?? canonCards.get(siteOf(fid))), stats, siteOf);
  return { ...summary, members };
}

/** Callable totals count only facilities whose identity is settled (needs-review and linked records are excluded). */
function callableEligible(card: FacilityCard | undefined): boolean {
  return !!card && card.callable && (card.reviewStatus ?? "eligible") === "eligible";
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

export function createCampaign(db: DB, input: CreateCampaignRequest, now: Date = new Date()): CampaignView {
  const parsed = createCampaignSchema.parse(input);
  const id = newId("cmp");
  const ts = nowIso(now);
  db.prepare(
    `INSERT INTO campaigns (id, name, description, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`,
  ).run(id, parsed.name, parsed.description ?? null, ts, ts);
  audit(db, "campaign", id, "create", { name: parsed.name });
  return getCampaignView(db, id, now)!;
}

/**
 * Add facilities to a campaign. Idempotent: a facility already in the campaign is counted as alreadyPresent
 * (selecting the same site twice adds it once); a previously removed member is reactivated at the end.
 * New members are appended in request order. Unknown facility ids reject the whole request.
 *
 * Credibility review (decision 5): a linked duplicate maps to its canonical facility (selecting both adds one member,
 * reported in `mapped`); a facility that needs review is held, not added (reported in `held` with its reason) until a
 * rep confirms it. Existing members are never removed.
 */
export function addMembers(db: DB, campaignId: string, req: AddMembersRequest, now: Date = new Date()): AddMembersResponse {
  const parsed = addMembersSchema.parse(req);
  const requested = uniqueInOrder(parsed.facilityIds);
  const fromSearchId = parsed.fromSearchId ?? null;
  const ts = nowIso(now);
  const held: NonNullable<AddMembersResponse["held"]> = [];
  const mapped: NonNullable<AddMembersResponse["mapped"]> = [];

  const result = db.transaction(() => {
    const c = getCampaignRow(db, campaignId);
    if (!c) throw notFound("Campaign");
    if (fromSearchId) {
      const s = db.prepare(`SELECT id FROM saved_searches WHERE id = ?`).get(fromSearchId);
      if (!s) throw badRequest("Saved search not found", { fromSearchId });
    }
    const known = new Set(
      (db.prepare(`SELECT id FROM facilities WHERE id IN (${inList(requested.length)})`).all(...requested) as { id: string }[]).map(
        (r) => r.id,
      ),
    );
    const missing = requested.filter((id) => !known.has(id));
    if (missing.length) throw badRequest(`${missing.length === 1 ? "A selected facility was" : `${missing.length} selected facilities were`} not found`, { missing });

    // Linked duplicates → their canonical facility (unless the linked record itself is already a member).
    const activeNow = new Set(
      (
        db
          .prepare(`SELECT facility_id FROM campaign_members WHERE campaign_id = ? AND status = 'active' AND facility_id IN (${inList(requested.length)})`)
          .all(campaignId, ...requested) as { facility_id: string }[]
      ).map((r) => r.facility_id),
    );
    const canonical = new Map(
      (
        db
          .prepare(`SELECT facility_id, canonical_facility_id FROM facility_links WHERE relation = 'same_site' AND facility_id IN (${inList(requested.length)})`)
          .all(...requested) as { facility_id: string; canonical_facility_id: string }[]
      ).map((r) => [r.facility_id, r.canonical_facility_id]),
    );
    const facilityIds = uniqueInOrder(
      requested.map((fid) => {
        const to = canonical.get(fid);
        if (!to || to === fid || activeNow.has(fid)) return fid;
        mapped.push({ fromFacilityId: fid, toFacilityId: to });
        return to;
      }),
    );
    const review = new Map(
      (
        db
          .prepare(`SELECT id, name, display_name, review_status, review_reasons_json FROM facilities WHERE id IN (${inList(facilityIds.length)})`)
          .all(...facilityIds) as { id: string; name: string; display_name: string | null; review_status: string; review_reasons_json: string }[]
      ).map((r) => [r.id, r]),
    );

    const existing = new Map(
      (
        db
          .prepare(`SELECT id, facility_id, status FROM campaign_members WHERE campaign_id = ? AND facility_id IN (${inList(facilityIds.length)})`)
          .all(campaignId, ...facilityIds) as { id: string; facility_id: string; status: string }[]
      ).map((r) => [r.facility_id, r]),
    );
    const maxPos = (db.prepare(`SELECT MAX(position) AS p FROM campaign_members WHERE campaign_id = ?`).get(campaignId) as { p: number | null }).p;
    let next = (maxPos ?? 0) + 1;
    let added = 0;
    let alreadyPresent = 0;
    const insert = db.prepare(
      `INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_from_search_id, added_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?) ON CONFLICT(campaign_id, facility_id) DO NOTHING`,
    );
    const reactivate = db.prepare(
      `UPDATE campaign_members SET status = 'active', position = ?, added_at = ?, added_from_search_id = COALESCE(?, added_from_search_id)
       WHERE id = ? AND status = 'removed'`,
    );
    for (const fid of facilityIds) {
      const cur = existing.get(fid);
      if (cur && cur.status === "active") {
        alreadyPresent++;
        continue;
      }
      const rv = review.get(fid);
      if (rv && (rv.review_status === "needs_review" || rv.review_status === "linked")) {
        held.push({
          facilityId: fid,
          name: facilityDisplayName(rv),
          reason: reviewReasons(rv.review_reasons_json)[0]?.text ?? "Needs review: confirm the site before calling.",
        });
        continue;
      }
      if (cur) {
        if (reactivate.run(next, ts, fromSearchId, cur.id).changes > 0) {
          added++;
          next++;
        } else alreadyPresent++;
        continue;
      }
      if (insert.run(newId("cm"), campaignId, fid, next, fromSearchId, ts).changes > 0) {
        added++;
        next++;
      } else alreadyPresent++;
    }
    if (added > 0) {
      db.prepare(`UPDATE campaigns SET updated_at = ? WHERE id = ?`).run(ts, campaignId);
      audit(db, "campaign", campaignId, "add_members", { added, alreadyPresent, fromSearchId, held: held.length, mapped: mapped.length });
    }
    return { added, alreadyPresent };
  })();

  return { ...result, campaign: getCampaignView(db, campaignId, now)!, held, mapped };
}

/**
 * Reorder and/or remove members. `order` lists facility ids in the desired order; active members not listed keep
 * their relative order after the listed ones. `remove` marks members removed (their call history is untouched).
 * Ids that are not active members are ignored, so repeating the same request is harmless.
 */
export function updateMembers(db: DB, campaignId: string, req: UpdateMembersRequest, now: Date = new Date()): CampaignView {
  const parsed = updateMembersSchema.parse(req);
  const ts = nowIso(now);
  db.transaction(() => {
    const c = getCampaignRow(db, campaignId);
    if (!c) throw notFound("Campaign");
    let changed = false;
    const remove = new Set(uniqueInOrder(parsed.remove ?? []));
    if (remove.size) {
      const stmt = db.prepare(`UPDATE campaign_members SET status = 'removed' WHERE campaign_id = ? AND facility_id = ? AND status = 'active'`);
      let removed = 0;
      for (const fid of remove) removed += stmt.run(campaignId, fid).changes;
      if (removed) {
        changed = true;
        audit(db, "campaign", campaignId, "remove_members", { removed, facilityIds: [...remove] });
      }
    }
    if (parsed.order) {
      const active = activeMemberRows(db, campaignId);
      const activeIds = new Set(active.map((m) => m.facility_id));
      const listed = uniqueInOrder(parsed.order).filter((id) => activeIds.has(id));
      const listedSet = new Set(listed);
      const finalOrder = [...listed, ...active.map((m) => m.facility_id).filter((id) => !listedSet.has(id))];
      const stmt = db.prepare(`UPDATE campaign_members SET position = ? WHERE campaign_id = ? AND facility_id = ? AND position <> ?`);
      let moved = 0;
      finalOrder.forEach((fid, i) => {
        moved += stmt.run(i + 1, campaignId, fid, i + 1).changes;
      });
      if (moved) {
        changed = true;
        audit(db, "campaign", campaignId, "reorder_members", { count: finalOrder.length });
      }
    }
    if (changed) db.prepare(`UPDATE campaigns SET updated_at = ? WHERE id = ?`).run(ts, campaignId);
  })();
  return getCampaignView(db, campaignId, now)!;
}
