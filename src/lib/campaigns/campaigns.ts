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
  AddPlan,
  AddPlanFacility,
  AddPlanNote,
  AddPreview,
  CampaignMemberView,
  CampaignSummary,
  CampaignView,
  CreateCampaignRequest,
  CreateCampaignWithMembersResponse,
  FacilityCard,
  FollowUpView,
  UpdateMembersRequest,
} from "../api-types";
import type { CallOutcome, TerritoryStatus } from "../types";
import { CAMPAIGN_NAME_MAX } from "../types";
import { parseJson } from "../db";
import { HttpError, badRequest, notFound } from "../http";
import { canonicalOf, effectiveResultStatus, facilityCards, facilityDisplayName, followUpViews, reviewReasons } from "../read";
import { newId, nowIso } from "../util/ids";
import { audit } from "../repo";
import { dueCallbacksByCampaign } from "../calls/start";
import { nothingToAddLabel } from "../client/vocabulary";

/* ------------------------------------------------------------------ */
/* Request schemas (shared with the route handlers)                    */
/* ------------------------------------------------------------------ */

/** One limit for client and server (docs/pilot/IMPLEMENTATION_PLAN.md decision 3); defined in types.ts. */
export { CAMPAIGN_NAME_MAX };

/** Most facilities one picker opening may create a campaign with or preview (B9). */
export const MAX_SELECTION = 200;

const idList = z.array(z.string().trim().min(1).max(100)).max(2000);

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
  /** Create and add in one transaction (decision 3). */
  facilityIds: z
    .array(z.string().trim().min(1, "Empty facility id").max(100))
    .min(1, "Select at least one facility")
    .max(MAX_SELECTION, `Select at most ${MAX_SELECTION} facilities`)
    .optional(),
  fromSearchId: z.string().trim().min(1).max(100).nullish(),
  /** One per picker opening: a repeat returns the first result and creates nothing. */
  requestKey: z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,100}$/, "Invalid request key")
    .nullish(),
});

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
  dueCallbackCount?: number,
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
    ...(dueCallbackCount === undefined ? {} : { dueCallbackCount }),
  };
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** All campaigns with stored counts; active first, then most recently worked/updated. */
export function listCampaigns(db: DB, now: Date = new Date()): CampaignSummary[] {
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
  // Callbacks due now for each campaign's active members (the Calls start rule; archived campaigns have none).
  const due = dueCallbacksByCampaign(db, now).perCampaign;
  const summaries = campaigns.map((c) =>
    summarize(c, byCampaign.get(c.id) ?? [], (fid) => callableEligible(cards.get(siteOf(fid))), stats.get(c.id), siteOf, c.status === "active" ? (due.get(c.id) ?? 0) : 0),
  );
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
 * The plan (planAdd) is the same one the picker previews: a linked duplicate maps to its canonical facility (selecting
 * both adds one member, reported in `mapped`); a facility that needs review is held, not added (reported in `held`
 * with its reason) until a rep confirms it. Existing members are never removed. Plan and apply run in one transaction.
 */
export function addMembers(db: DB, campaignId: string, req: AddMembersRequest, now: Date = new Date()): AddMembersResponse {
  const parsed = addMembersSchema.parse(req);
  const fromSearchId = parsed.fromSearchId ?? null;
  const ts = nowIso(now);
  const out = db.transaction(() => {
    const c = getCampaignRow(db, campaignId);
    if (!c) throw notFound("Campaign");
    checkSearch(db, fromSearchId);
    const plan = planAdd(db, campaignId, parsed.facilityIds, fromSearchId);
    rejectUnknown(plan);
    const applied = applyPlan(db, campaignId, plan, fromSearchId, ts);
    if (applied.added > 0) {
      const detail: AddAudit = {
        added: applied.added,
        alreadyPresent: applied.alreadyPresent,
        fromSearchId,
        held: plan.held,
        mapped: plan.mapped,
        alreadyPresentFacilityIds: plan.alreadyPresentFacilityIds,
        plan,
      };
      audit(db, "campaign", campaignId, "add_members", detail);
    }
    return { ...applied, plan };
  }).immediate();
  return {
    added: out.added,
    alreadyPresent: out.alreadyPresent,
    campaign: getCampaignView(db, campaignId, now)!,
    held: out.plan.held,
    mapped: out.plan.mapped,
    alreadyPresentFacilityIds: out.plan.alreadyPresentFacilityIds,
    plan: out.plan,
  };
}

/* ------------------------------------------------------------------ */
/* Add plan (docs/pilot/IMPLEMENTATION_PLAN.md decision 3): one planner  */
/* for the preview and the commit                                      */
/* ------------------------------------------------------------------ */

interface PlanFacilityRow {
  id: string;
  name: string;
  display_name: string | null;
  city: string | null;
  state: string | null;
  territory_status: TerritoryStatus;
  review_status: string | null;
  review_reasons_json: string | null;
}

/** Facilities that are the selected site of a brief seeding ≥1 saved search (a reference company's own site). */
function referenceSiteIds(db: DB, ids: string[]): Set<string> {
  if (!ids.length) return new Set();
  return new Set(
    (
      db
        .prepare(
          `SELECT DISTINCT b.facility_id AS id FROM briefs b
           WHERE b.facility_id IN (${inList(ids.length)}) AND EXISTS (SELECT 1 FROM saved_searches s WHERE s.reference_brief_id = b.id)`,
        )
        .all(...ids) as { id: string }[]
    ).map((r) => r.id),
  );
}

/** Facilities whose result in `searchId` is held for review (the facility itself may be eligible). */
function heldInSearch(db: DB, searchId: string | null, ids: string[]): Set<string> {
  if (!searchId || !ids.length) return new Set();
  const rows = db
    .prepare(
      `SELECT r.facility_id, r.review_status, f.review_status AS f_status, f.review_reasons_json AS f_reasons
       FROM search_results r JOIN facilities f ON f.id = r.facility_id
       WHERE r.saved_search_id = ? AND r.facility_id IN (${inList(ids.length)})`,
    )
    .all(searchId, ...ids) as { facility_id: string; review_status: string | null; f_status: string | null; f_reasons: string | null }[];
  return new Set(rows.filter((r) => effectiveResultStatus(r.review_status, r.f_status, r.f_reasons) === "needs_review").map((r) => r.facility_id));
}

/**
 * What adding these facilities would do, read-only (decision 3). The preview and the commit both call it, so the
 * preview's counts are the commit's counts:
 *   - exact repeats in the request count once; unknown ids are listed in `unknown` and never counted;
 *   - a linked (same-site) record maps to its canonical facility, and a second record of a site already in the request
 *     is "duplicate_in_request";
 *   - a site with any of its records an active member is "already_member" (membership is per site, so a site is never
 *     added twice); a facility held for review (or linked) is "held";
 *   - everything else is added. Notes report, never block (the product rules are unchanged): outside the territory or
 *     unverified, a reference company's own site, do-not-contact, a Formic customer, no callable number, held in the
 *     source search.
 * `campaignId` null plans a new campaign (nothing is a member yet).
 */
export function planAdd(db: DB, campaignId: string | null, facilityIds: readonly string[], fromSearchId?: string | null): AddPlan {
  const requested = uniqueInOrder(facilityIds);
  const known = requested.length
    ? new Set((db.prepare(`SELECT id FROM facilities WHERE id IN (${inList(requested.length)})`).all(...requested) as { id: string }[]).map((r) => r.id))
    : new Set<string>();
  const unknown = requested.filter((id) => !known.has(id));
  const ids = requested.filter((id) => known.has(id));

  // Membership is per site, with the same canonicalisation the counts use (decision 2): an active member that is a
  // record linked to another as the same site makes that whole site already present, so a site is never added twice
  // (whichever of its records is the member, and whichever is requested).
  const activeMemberIds = campaignId
    ? (db.prepare(`SELECT facility_id FROM campaign_members WHERE campaign_id = ? AND status = 'active'`).all(campaignId) as { facility_id: string }[]).map(
        (r) => r.facility_id,
      )
    : [];
  const memberCanon = canonicalOf(db, activeMemberIds);
  const memberSites = new Set(activeMemberIds.map((id) => memberCanon.get(id) ?? id));
  const canonical = canonicalOf(db, ids);
  const mapped: AddPlan["mapped"] = [];
  const target = new Map<string, string>();
  for (const fid of ids) {
    // Every requested record stands for its site: a linked record maps to its canonical facility.
    const to = canonical.get(fid) ?? fid;
    target.set(fid, to);
    if (to !== fid) mapped.push({ fromFacilityId: fid, toFacilityId: to });
  }
  const targets = [...new Set(target.values())];
  const rows = targets.length
    ? new Map(
        (
          db
            .prepare(
              `SELECT id, name, display_name, city, state, territory_status, review_status, review_reasons_json FROM facilities WHERE id IN (${inList(targets.length)})`,
            )
            .all(...targets) as PlanFacilityRow[]
        ).map((r) => [r.id, r]),
      )
    : new Map<string, PlanFacilityRow>();
  const cards = facilityCards(db, targets);
  const references = referenceSiteIds(db, targets);
  const heldThere = heldInSearch(db, fromSearchId ?? null, targets);

  const facilities: AddPlanFacility[] = [];
  const held: AddPlan["held"] = [];
  const alreadyPresentFacilityIds: string[] = [];
  const noted: AddPlan["noted"] = {};
  const planned = new Set<string>();
  for (const fid of ids) {
    const to = target.get(fid)!;
    const r = rows.get(to);
    if (!r) continue;
    const card = cards.get(to);
    const base = {
      facilityId: fid,
      canonicalId: to,
      name: facilityDisplayName(r),
      city: r.city,
      state: r.state,
      territoryStatus: r.territory_status,
    };
    if (planned.has(to)) {
      facilities.push({ ...base, outcome: "duplicate_in_request", reason: null, notes: [] });
      continue;
    }
    planned.add(to);
    if (memberSites.has(to)) {
      // The site id (what the call queue lists), even when the member row is one of its linked records.
      alreadyPresentFacilityIds.push(to);
      facilities.push({ ...base, outcome: "already_member", reason: null, notes: [] });
      continue;
    }
    if (r.review_status === "needs_review" || r.review_status === "linked") {
      const reason = reviewReasons(r.review_reasons_json)[0]?.text ?? "Needs review: confirm the site before calling.";
      held.push({ facilityId: to, name: base.name, reason });
      facilities.push({ ...base, outcome: "held", reason, notes: [] });
      continue;
    }
    const notes: AddPlanNote[] = [];
    if (r.territory_status !== "inside" && references.has(to)) notes.push("reference_site");
    else if (r.territory_status === "outside") notes.push("outside_territory");
    else if (r.territory_status === "unverified") notes.push("territory_unverified");
    if (card?.dnc) notes.push("do_not_contact");
    if (card?.crmStatus === "customer") notes.push("customer");
    if (card && !card.dnc && !card.callable) notes.push("needs_number");
    if (heldThere.has(to) || heldThere.has(fid)) notes.push("held_in_search");
    for (const n of notes) noted[n] = (noted[n] ?? 0) + 1;
    facilities.push({ ...base, outcome: "add", reason: null, notes });
  }
  return {
    campaignId,
    willAdd: facilities.filter((f) => f.outcome === "add").length,
    alreadyPresent: alreadyPresentFacilityIds.length,
    alreadyPresentFacilityIds,
    held,
    mapped,
    facilities,
    unknown,
    noted,
  };
}

/**
 * Apply a plan inside the caller's transaction: insert (or reactivate) every "add" facility, appended in request order.
 * Returns how many rows changed; an add that finds the member already active (a concurrent add) counts as present.
 */
function applyPlan(db: DB, campaignId: string, plan: AddPlan, fromSearchId: string | null, ts: string): { added: number; alreadyPresent: number } {
  const adds = plan.facilities.filter((f) => f.outcome === "add").map((f) => f.canonicalId);
  const existing = adds.length
    ? new Map(
        (
          db
            .prepare(`SELECT id, facility_id, status FROM campaign_members WHERE campaign_id = ? AND facility_id IN (${inList(adds.length)})`)
            .all(campaignId, ...adds) as { id: string; facility_id: string; status: string }[]
        ).map((r) => [r.facility_id, r]),
      )
    : new Map<string, { id: string; facility_id: string; status: string }>();
  const maxPos = (db.prepare(`SELECT MAX(position) AS p FROM campaign_members WHERE campaign_id = ?`).get(campaignId) as { p: number | null }).p;
  let next = (maxPos ?? 0) + 1;
  let added = 0;
  let alreadyPresent = plan.alreadyPresent;
  const insert = db.prepare(
    `INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_from_search_id, added_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?) ON CONFLICT(campaign_id, facility_id) DO NOTHING`,
  );
  const reactivate = db.prepare(
    `UPDATE campaign_members SET status = 'active', position = ?, added_at = ?, added_from_search_id = COALESCE(?, added_from_search_id)
     WHERE id = ? AND status = 'removed'`,
  );
  for (const fid of adds) {
    const cur = existing.get(fid);
    const changed = cur ? reactivate.run(next, ts, fromSearchId, cur.id).changes : insert.run(newId("cm"), campaignId, fid, next, fromSearchId, ts).changes;
    if (changed > 0) {
      added++;
      next++;
    } else alreadyPresent++;
  }
  if (added > 0) db.prepare(`UPDATE campaigns SET updated_at = ? WHERE id = ?`).run(ts, campaignId);
  return { added, alreadyPresent };
}

function checkSearch(db: DB, fromSearchId: string | null): void {
  if (!fromSearchId) return;
  if (!db.prepare(`SELECT id FROM saved_searches WHERE id = ?`).get(fromSearchId)) throw badRequest("Saved search not found", { fromSearchId });
}

function rejectUnknown(plan: AddPlan): void {
  const missing = plan.unknown;
  if (missing.length) throw badRequest(`${missing.length === 1 ? "A selected facility was" : `${missing.length} selected facilities were`} not found`, { missing });
}

/** The audit detail of an add (the create transaction writes it too; a replayed create reads its counts back). */
interface AddAudit {
  added: number;
  alreadyPresent: number;
  fromSearchId: string | null;
  held: AddPlan["held"];
  mapped: AddPlan["mapped"];
  alreadyPresentFacilityIds: string[];
  plan: AddPlan;
}

/* ------------------------------------------------------------------ */
/* Preview (GET /api/campaigns/add-preview)                            */
/* ------------------------------------------------------------------ */

/**
 * The picker's read-only preview (decision 3): the source search's stored name verbatim as the suggested campaign name
 * (else the single facility's name; cut to CAMPAIGN_NAME_MAX), the plan for a new campaign and one plan per active
 * campaign (most recent activity first). Unknown ids land in `unknown`; an unknown `from` gives fromSearch null.
 */
export function addPreview(db: DB, facilityIds: readonly string[], fromSearchId?: string | null): AddPreview {
  const from = fromSearchId
    ? ((db.prepare(`SELECT id, name FROM saved_searches WHERE id = ?`).get(fromSearchId) as { id: string; name: string } | undefined) ?? null)
    : null;
  const newCampaign = planAdd(db, null, facilityIds, from?.id ?? null);
  const subjects = newCampaign.facilities.filter((f) => f.outcome !== "duplicate_in_request");
  const single = subjects.length === 1 ? subjects[0].name : null;
  const raw = from?.name ?? single;
  const suggestedName = raw ? cutName(raw) : null;
  const campaigns = listCampaigns(db)
    .filter((c) => c.status === "active")
    .map((c) => ({ ...planAdd(db, c.id, facilityIds, from?.id ?? null), campaignId: c.id, name: c.name }));
  return { suggestedName, fromSearch: from, newCampaign, campaigns };
}

/** Collapse whitespace and cut to the shared name limit at a word boundary when one is near. */
function cutName(name: string): string {
  const s = name.replace(/\s+/g, " ").trim();
  if (s.length <= CAMPAIGN_NAME_MAX) return s;
  const cut = s.slice(0, CAMPAIGN_NAME_MAX);
  const sp = cut.lastIndexOf(" ");
  return (sp > CAMPAIGN_NAME_MAX * 0.6 ? cut.slice(0, sp) : cut).trim();
}

/** Parse `?ids=a,b&from=<searchId>`: 1–200 non-empty ids (400 `validation` otherwise); a blank `from` is none. */
export function parseAddPreviewQuery(params: URLSearchParams): { ids: string[]; from: string | null } {
  const raw = params.get("ids");
  if (raw == null || !raw.trim()) throw badRequest("Select at least one facility");
  const ids = raw.split(",").map((x) => x.trim());
  if (ids.some((x) => !x)) throw badRequest("Empty facility id");
  if (ids.length > MAX_SELECTION) throw badRequest(`Select at most ${MAX_SELECTION} facilities`);
  if (ids.some((x) => x.length > 100)) throw badRequest("Invalid facility id");
  const from = params.get("from")?.trim() || null;
  return { ids, from };
}

/* ------------------------------------------------------------------ */
/* Create with members (POST /api/campaigns with facilityIds)          */
/* ------------------------------------------------------------------ */

/**
 * Create a campaign and add facilities in ONE transaction (decision 3), idempotent per picker `requestKey`
 * (migration 4 `campaigns.create_key`):
 *   - the plan is recomputed inside the transaction (a preview is never trusted);
 *   - nothing to add (every facility held or a duplicate) → 409 `nothing_to_add` with the plan; no campaign row is
 *     created and the key is not consumed;
 *   - a repeated key returns that campaign's current state with the ORIGINAL added / alreadyPresent / held / mapped /
 *     plan (from its first add_members audit row, written in the create transaction), `created: false`; nothing new is
 *     created. Duplicate names stay allowed.
 */
export function createCampaignWithMembers(
  db: DB,
  input: CreateCampaignRequest,
  now: Date = new Date(),
): { status: 200 | 201; body: CreateCampaignWithMembersResponse } {
  const parsed = createCampaignSchema.parse(input);
  const facilityIds = parsed.facilityIds ?? [];
  if (!facilityIds.length) throw badRequest("Select at least one facility");
  const key = parsed.requestKey ?? null;
  const ts = nowIso(now);

  const replay = (): { status: 200; body: CreateCampaignWithMembersResponse } | null => {
    if (!key) return null;
    const row = db.prepare(`SELECT id FROM campaigns WHERE create_key = ?`).get(key) as { id: string } | undefined;
    if (!row) return null;
    const audited = db
      .prepare(`SELECT detail_json FROM audit_log WHERE entity_type = 'campaign' AND entity_id = ? AND action = 'add_members' ORDER BY created_at, id LIMIT 1`)
      .get(row.id) as { detail_json: string | null } | undefined;
    const d = parseJson<Partial<AddAudit>>(audited?.detail_json ?? null, {});
    const campaign = getCampaignView(db, row.id, now)!;
    return {
      status: 200,
      body: {
        created: false,
        added: Number(d.added ?? 0),
        alreadyPresent: Number(d.alreadyPresent ?? 0),
        held: Array.isArray(d.held) ? d.held : [],
        mapped: Array.isArray(d.mapped) ? d.mapped : [],
        alreadyPresentFacilityIds: Array.isArray(d.alreadyPresentFacilityIds) ? d.alreadyPresentFacilityIds : [],
        ...(d.plan ? { plan: d.plan } : {}),
        campaign,
      },
    };
  };

  const run = db.transaction(() => {
    const again = replay();
    if (again) return again;
    checkSearch(db, parsed.fromSearchId ?? null);
    const plan = planAdd(db, null, facilityIds, parsed.fromSearchId ?? null);
    rejectUnknown(plan);
    if (plan.willAdd === 0) throw new HttpError(409, nothingToAddLabel(plan), "nothing_to_add", plan);
    const id = newId("cmp");
    db.prepare(`INSERT INTO campaigns (id, name, description, status, create_key, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?)`).run(
      id,
      parsed.name,
      parsed.description ?? null,
      key,
      ts,
      ts,
    );
    audit(db, "campaign", id, "create", { name: parsed.name, requestKey: key });
    const applied = applyPlan(db, id, { ...plan, campaignId: id }, parsed.fromSearchId ?? null, ts);
    const final: AddPlan = { ...plan, campaignId: id };
    const detail: AddAudit = {
      added: applied.added,
      alreadyPresent: applied.alreadyPresent,
      fromSearchId: parsed.fromSearchId ?? null,
      held: plan.held,
      mapped: plan.mapped,
      alreadyPresentFacilityIds: plan.alreadyPresentFacilityIds,
      plan: final,
    };
    audit(db, "campaign", id, "add_members", detail);
    return {
      status: 201 as const,
      body: {
        created: true,
        added: applied.added,
        alreadyPresent: applied.alreadyPresent,
        held: plan.held,
        mapped: plan.mapped,
        alreadyPresentFacilityIds: plan.alreadyPresentFacilityIds,
        plan: final,
        campaign: getCampaignView(db, id, now)!,
      },
    };
  });
  try {
    return run.immediate();
  } catch (e) {
    // Another connection created the campaign for this key between our check and the insert: return that one.
    if (key && e instanceof Error && /UNIQUE constraint failed: campaigns\.create_key/.test(e.message)) {
      const again = replay();
      if (again) return again;
    }
    throw e;
  }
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
  }).immediate();
  return getCampaignView(db, campaignId, now)!;
}
