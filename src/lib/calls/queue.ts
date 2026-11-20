/**
 * Deterministic call queue + call blocks (skip / reorder / resume).
 *
 * Universe: active members of the scoped campaign (or of every active campaign) ∪ facilities with an open
 * follow-up (due ones always surface; future ones are reported) ∪ facilities with call referrals.
 *
 * Exclusions (never in `items`, reported in `excluded`): DNC accounts, closed leads (meeting booked /
 * disqualified) unless a callback is due, future follow-ups, existing customers (unless a callback is due or a
 * call referral exists), and facilities without a callable route ("needs contact route").
 *
 * Buckets: (1) due callbacks by due time, (2) warm — a pending call referral with a callable route, or an engaged
 * lead with no open follow-up — first-in first-out, (3) prospects with a callable phone: fewest attempts, then
 * oldest last touch, then campaign position. Facilities already called today (facility's local day) with nothing
 * due follow every fresh call, so the queue advances after each save.
 */
import { z } from "zod";
import type { DB } from "../db";
import type { FollowUpView, QueueItem, QueueRoute, QueueView, RouteView } from "../api-types";
import type { BriefContent, CallOutcome, CrmStatus, FacilityType, LeadStatus, Provenance, TerritoryStatus } from "../types";
import { ROUTE_TYPE_LABEL } from "../types";
import { bestRoutes, canonicalOf, contactDisplayName, followUpViews, reviewReasons, routeLabel, routeViews } from "../read";
import { buildTalkTrack, type TalkTrack } from "../talktrack";
import { routeDateWords } from "../research/brief";
import { telUri } from "../util/phone";
import { normalizeDomain } from "../util/text";
import { newId, nowIso } from "../util/ids";
import { DEFAULT_TZ } from "../util/time";
import { conflict, notFound } from "../http";
import {
  CONVERSATION_OUTCOMES,
  areaPhrase,
  clean,
  contactPhrase,
  facilityDescriptor,
  fmtClock,
  fmtMonthDay,
  fmtWeekdayLong,
  fmtWeekdayShort,
  fragment,
  guessRoleCategory,
  idStr,
  latestBriefs,
  localDate,
  lowerFirst,
  optId,
  outcomeLabel,
  queryIn,
  sdrCallbackNumber,
  sdrName,
  storedQuestions,
  tagsFor,
  upperFirst,
  type BriefRef,
  type ContactRow,
  type TagRow,
} from "./common";

/* ------------------------------------------------------------------ */
/* Row types                                                           */
/* ------------------------------------------------------------------ */

interface FacRow {
  id: string;
  name: string;
  operator_org_id: string | null;
  brand_org_id: string | null;
  city: string | null;
  state: string | null;
  facility_type: FacilityType;
  timezone: string;
  website: string | null;
  territory_status: TerritoryStatus;
  lead_status: LeadStatus;
  provenance: Provenance;
  is_demo: number;
  operator_name: string | null;
  operator_website: string | null;
  any_dnc: number;
  eff_crm: CrmStatus;
  eff_owner: string | null;
  review_status: string | null;
  review_reasons_json: string | null;
  canonical_name: string | null;
}

interface ActRow {
  id: string;
  facility_id: string;
  contact_id: string | null;
  outcome: CallOutcome;
  reached_person: number;
  occurred_at: string;
  notes: string | null;
  answered_by: string | null;
  campaign_name: string | null;
  call_block_id: string | null;
}

interface RefRow {
  id: string;
  facility_id: string;
  referrer_contact_id: string | null;
  referrer_text: string | null;
  referrer_name: string | null;
  referred_contact_id: string;
  ask_for: string;
  reason: string | null;
  at: string;
}

interface FuRawRow {
  id: string;
  facility_id: string;
  referral_id: string | null;
}

interface BlockRow {
  id: string;
  campaign_id: string | null;
  status: "active" | "ended";
  started_at: string;
  ended_at: string | null;
  updated_at: string;
}

interface Candidate {
  item: QueueItem;
  key: (string | number)[];
}

type ContactStatus = "active" | "left_company" | "retired";

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export interface QueueOptions {
  campaignId: string | null;
  now: Date;
  blockId?: string | null;
}

export function computeQueue(db: DB, opts: QueueOptions): QueueView {
  const { now } = opts;
  const nowStr = now.toISOString();
  const scopeCampaign = opts.campaignId ? campaignRow(db, opts.campaignId) : null;
  if (opts.campaignId && !scopeCampaign) throw notFound("Campaign");

  const block = opts.blockId ? blockRow(db, opts.blockId) : null;
  if (opts.blockId && !block) throw notFound("Call block");

  /* ---------- universe ---------- */
  const memberships = db
    .prepare(
      `SELECT cm.facility_id, cm.campaign_id, cm.position, c.created_at AS c_created, c.status AS c_status
       FROM campaign_members cm JOIN campaigns c ON c.id = cm.campaign_id
       WHERE cm.status = 'active'
       ORDER BY c.created_at, c.id, cm.position`,
    )
    .all() as { facility_id: string; campaign_id: string; position: number; c_created: string; c_status: string }[];

  // One actionable facility per site (spec §3): a record linked to another as the same site is queued as that canonical
  // facility, with the routes, contacts, call history, follow-ups and referrals of every record of the site.
  const openFuFacilities = (db.prepare(`SELECT DISTINCT facility_id FROM follow_ups WHERE status = 'open'`).all() as { facility_id: string }[]).map((r) => r.facility_id);
  const canon = canonicalOf(db, [...memberships.map((m) => m.facility_id), ...openFuFacilities]);
  const toSite = (fid: string) => canon.get(fid) ?? fid;

  const campaignIdsByFacility = new Map<string, string[]>();
  const positionKey = new Map<string, [string, number]>();
  const universe = new Set<string>();
  for (const m of memberships) {
    const fid = toSite(m.facility_id);
    if (m.c_status === "active") {
      const list = campaignIdsByFacility.get(fid) ?? [];
      if (!list.includes(m.campaign_id)) list.push(m.campaign_id);
      campaignIdsByFacility.set(fid, list);
    }
    const inScope = opts.campaignId ? m.campaign_id === opts.campaignId : m.c_status === "active";
    if (!inScope) continue;
    universe.add(fid);
    if (!positionKey.has(fid)) positionKey.set(fid, [opts.campaignId ? "" : m.c_created, m.position]);
  }
  // Only callbacks cross scope; a referral at a facility outside the scope (or no longer in any campaign) does not.
  for (const fid of openFuFacilities) universe.add(toSite(fid));

  const ids = [...universe].sort();
  // Every record of the queued sites: the canonical facilities plus the records linked to them.
  const linkedRows = ids.length
    ? queryIn<{ facility_id: string; canonical_facility_id: string }>(
        db,
        (ph) => `SELECT facility_id, canonical_facility_id FROM facility_links WHERE relation = 'same_site' AND canonical_facility_id IN (${ph})`,
        ids,
      )
    : [];
  for (const l of linkedRows) if (!canon.has(l.facility_id)) canon.set(l.facility_id, l.canonical_facility_id);
  const siteIds = [...new Set([...ids, ...linkedRows.map((l) => l.facility_id)])];

  /* ---------- bulk loads ---------- */
  const facRows = queryIn<FacRow>(
    db,
    (ph) =>
      `SELECT f.id, COALESCE(f.display_name, f.name) AS name, f.operator_org_id, f.brand_org_id, f.city, f.state, f.facility_type, f.timezone, f.website,
              f.territory_status, f.lead_status, f.provenance, f.is_demo,
              op.name AS operator_name, op.website AS operator_website,
              MAX(COALESCE(op.dnc,0), COALESCE(br.dnc,0), COALESCE(pa.dnc,0)) AS any_dnc,
              COALESCE(NULLIF(f.crm_status,'unknown'), NULLIF(op.crm_status,'unknown'), NULLIF(br.crm_status,'unknown'), 'unknown') AS eff_crm,
              COALESCE(f.account_owner, op.account_owner, br.account_owner) AS eff_owner,
              f.review_status, f.review_reasons_json,
              (SELECT COALESCE(cf.display_name, cf.name) FROM facility_links l JOIN facilities cf ON cf.id = l.canonical_facility_id
                WHERE l.facility_id = f.id AND l.relation = 'same_site' LIMIT 1) AS canonical_name
       FROM facilities f
       LEFT JOIN organizations op ON op.id = f.operator_org_id
       LEFT JOIN organizations br ON br.id = f.brand_org_id
       LEFT JOIN organizations pa ON pa.id = f.parent_org_id
       WHERE f.id IN (${ph})`,
    ids,
  );
  const facById = new Map(facRows.map((f) => [f.id, f]));

  // The name review applies everywhere the queue names a person (contact, reason, opener, ask-for): a name held for
  // review or found not to be a person is never recommended (the role is used instead), and a rep's "Use this name"
  // is what the call screen says. The stored full_name is not changed.
  const contacts = queryIn<ContactRow>(db, (ph) => `SELECT * FROM contacts WHERE facility_id IN (${ph})`, siteIds).map((c) => ({ ...c, full_name: contactDisplayName(c) }));
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const contactsByFacility = groupBy(contacts, (c) => toSite(c.facility_id ?? ""));

  const openFollowUps = followUpViews(db, { facilityIds: siteIds, status: "open", now });
  const fuRaw = queryIn<FuRawRow>(db, (ph) => `SELECT id, facility_id, referral_id FROM follow_ups WHERE status = 'open' AND facility_id IN (${ph})`, siteIds);
  const fuReferral = new Map(fuRaw.map((r) => [r.id, r.referral_id]));
  const followUpsByFacility = groupBy(openFollowUps, (f) => toSite(f.facilityId));

  const referrals = queryIn<RefRow>(
    db,
    (ph) =>
      `SELECT r.id, r.facility_id, r.referrer_contact_id, r.referrer_text, rc.full_name AS referrer_name, r.referred_contact_id,
              r.ask_for, r.reason, a.occurred_at AS at
       FROM referrals r
       JOIN call_activities a ON a.id = r.activity_id
       LEFT JOIN contacts rc ON rc.id = r.referrer_contact_id
       WHERE r.facility_id IN (${ph})
       ORDER BY a.occurred_at, r.created_at, r.id`,
    siteIds,
  );
  const referralById = new Map(referrals.map((r) => [r.id, r]));
  const referralsByFacility = groupBy(referrals, (r) => toSite(r.facility_id));

  const acts = queryIn<ActRow>(
    db,
    (ph) =>
      `SELECT a.id, a.facility_id, a.contact_id, a.outcome, a.reached_person, a.occurred_at, a.notes, a.answered_by,
              cp.name AS campaign_name, a.call_block_id
       FROM call_activities a LEFT JOIN campaigns cp ON cp.id = a.campaign_id
       WHERE a.facility_id IN (${ph})
       ORDER BY a.occurred_at, a.created_at, a.id`,
    siteIds,
  );
  const actsByFacility = groupBy(acts, (a) => toSite(a.facility_id));

  const tags = tagsFor(db, ids);
  const briefs = latestBriefs(db, ids);
  const questions = storedQuestions(db, ids);
  const matches = matchReasonsFor(db, ids);

  const sdr = sdrName();
  const callbackNumber = sdrCallbackNumber();

  /* ---------- evaluate each facility ---------- */
  const excluded: QueueView["excluded"] = { futureCallbacks: [], needsContactRoute: [], closed: 0, dnc: 0, customers: [], needsReview: [] };
  const needsReview = excluded.needsReview!;
  const candidates: { due: Candidate[]; warm: Candidate[]; prospect: Candidate[]; today: Candidate[] } = { due: [], warm: [], prospect: [], today: [] };

  for (const id of ids) {
    const f = facById.get(id);
    if (!f) continue;
    if (Number(f.any_dnc) === 1) {
      excluded.dnc++;
      continue;
    }
    const fus = followUpsByFacility.get(id) ?? [];
    const dueAny = fus.filter((x) => x.dueAt <= nowStr);
    const dueCallback = dueAny.filter((x) => x.kind === "callback").sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id))[0] ?? null;
    const future = fus.filter((x) => x.dueAt > nowStr);
    const facRefs = referralsByFacility.get(id) ?? [];
    const facActs = actsByFacility.get(id) ?? [];
    const closed = f.lead_status === "meeting_booked" || f.lead_status === "disqualified";

    if (closed && !dueCallback) {
      excluded.closed++;
      continue;
    }
    if (!dueAny.length && future.length) {
      excluded.futureCallbacks.push(...future);
      continue;
    }
    if (f.eff_crm === "customer" && !dueCallback && !facRefs.length) {
      excluded.customers.push({ facilityId: id, facilityName: f.name, owner: f.eff_owner });
      continue;
    }

    const routes = routeViews(db, id);
    const statusOf = (cid: string): ContactStatus | null => contactById.get(cid)?.status ?? null;
    const facContacts = contactsByFacility.get(id) ?? [];
    const facTags = tags.get(id) ?? [];
    const brief = briefs.get(id) ?? null;

    /* pending referral: latest referral whose contact is active, still not reached in conversation, with a callable route */
    let pendingRef: { ref: RefRow; route: RouteView } | null = null;
    for (const r of [...facRefs].reverse()) {
      const c = contactById.get(r.referred_contact_id);
      if (!c || c.status !== "active") continue;
      const reached = facActs.some((a) => a.contact_id === c.id && a.occurred_at > r.at && CONVERSATION_OUTCOMES.has(a.outcome));
      if (reached) continue;
      const best = bestRoutes(routes.filter((x) => x.contactId === c.id), statusOf).best;
      if (!best) continue;
      pendingRef = { ref: r, route: best };
      break;
    }

    /* credibility review: new research-backed prospects (bucket 3) wait until the site / identity is confirmed; due
       callbacks, referrals and engaged leads always surface. */
    const engagedLead = f.lead_status === "engaged" && fus.length === 0;
    if (!dueCallback && !pendingRef && !engagedLead && (f.review_status === "needs_review" || f.review_status === "linked")) {
      const reason =
        f.review_status === "linked" && f.canonical_name
          ? `Same site as ${f.canonical_name}; call it from that record.`
          : (reviewReasons(f.review_reasons_json)[0]?.text ?? "Needs review: confirm the site before calling.");
      needsReview.push({ facilityId: id, facilityName: f.name, reason });
      continue;
    }

    /* route + contact selection */
    let route: RouteView | null = null;
    let contact: ContactRow | null = null;
    let referral: RefRow | null = null;
    if (dueCallback) {
      const refId = fuReferral.get(dueCallback.id) ?? null;
      referral = refId ? (referralById.get(refId) ?? null) : null;
      contact = dueCallback.contactId ? (contactById.get(dueCallback.contactId) ?? null) : null;
      if (!contact && referral) contact = contactById.get(referral.referred_contact_id) ?? null;
      route = contact ? routeForContact(routes, contact.id, statusOf) : null;
      if (!contact) route = bestRoutes(routes, statusOf).best;
    } else if (pendingRef) {
      referral = pendingRef.ref;
      contact = contactById.get(pendingRef.ref.referred_contact_id) ?? null;
      route = pendingRef.route;
    } else {
      route = bestRoutes(routes, statusOf).best;
      contact = route?.contactId ? (contactById.get(route.contactId) ?? null) : null;
    }

    if (!route) {
      excluded.needsContactRoute.push({
        facilityId: id,
        facilityName: f.name,
        nextAction: dueCallback
          ? `Callback due ${fmtClock(dueCallback.dueAt, dueCallback.dueTimezone)} — find a working number`
          : needsRouteAction(f, routes, brief, facContacts),
        ...(dueCallback ? { dueCallback: { dueAt: dueCallback.dueAt, dueTimezone: dueCallback.dueTimezone } } : {}),
      });
      continue;
    }

    const fallback = fallbackFor(routes, route, statusOf);
    const lastAct = facActs[facActs.length - 1] ?? null;
    const lastReached = [...facActs].reverse().find((a) => Number(a.reached_person) === 1) ?? null;
    const engagedNoFollowUp = f.lead_status === "engaged" && fus.length === 0;
    const bucket: QueueItem["bucket"] = dueCallback ? "due_callback" : pendingRef || engagedNoFollowUp ? "warm" : "prospect";

    /* who to ask for */
    let contactOut: QueueItem["contact"];
    if (contact) {
      contactOut = { id: contact.id, name: contact.full_name, title: contact.title, targetRole: contact.target_role };
    } else {
      // Never suggest asking for someone already found not to be reachable on this number.
      const wrongHere = new Set(
        routes
          .filter((r) => r.contactId && r.retiredReason === "wrong_person" && r.phone && route!.phone && r.phone.id === route!.phone.id)
          .map((r) => r.contactId as string),
      );
      contactOut = roleContact(f.facility_type, facContacts, brief, wrongHere);
    }

    /* script */
    const tt = talkTrackFor(f, facTags, brief, questions.get(id) ?? null, contactOut.targetRole, sdr, callbackNumber);
    const personal =
      bucket === "due_callback" || (bucket === "warm" && pendingRef)
        ? personalOpener(sdr, contact, referral, dueCallback, areaPhrase(f.facility_type, f.city, facTags), f.timezone)
        : null;
    const viaSwitchboard = isSwitchboardRoute(route);
    const opener = personal ?? (viaSwitchboard ? tt.switchboardOpener : tt.operatorOpener);
    const followUpQuestions =
      personal || viaSwitchboard ? dedupe([tt.question, ...tt.followUps]).slice(0, 2) : dedupe(tt.followUps.filter((q) => !opener.includes(q))).slice(0, 2);

    /* reasons */
    const facMatches = matches.get(id) ?? [];
    const descriptor = facilityDescriptor(f.facility_type, facTags);
    const routeWords = routeWording(route, contact);
    let shortReason: string;
    let reason: string;
    if (bucket === "due_callback" && dueCallback) {
      shortReason = callbackShort(dueCallback, now);
      reason = callbackReason(dueCallback, contact, referral, f.timezone);
    } else if (bucket === "warm" && pendingRef) {
      const ask = contact?.full_name ?? lowerFirst(contact?.title ?? contact?.target_role ?? pendingRef.ref.ask_for);
      shortReason = `Referral · ask for ${ask}`;
      reason = referralReason(pendingRef.ref, contact, f.timezone);
    } else if (bucket === "warm") {
      const spoke = lastReached ?? lastAct;
      shortReason = spoke ? `Follow up · spoke ${fmtMonthDay(spoke.occurred_at, f.timezone)}` : "Follow up";
      reason = engagedReason(spoke, f.timezone);
    } else {
      shortReason = lastAct
        ? `Retry · ${lowerFirst(outcomeLabel(lastAct.outcome))} ${fmtMonthDay(lastAct.occurred_at, f.timezone)}`
        : `New · ${descriptor.short} · ${routeWords.short}`;
      reason = prospectReason(f, descriptor.long, routeWords.long, facMatches, brief, lastAct, facActs.length);
    }

    const item: QueueItem = {
      facilityId: id,
      bucket,
      shortReason,
      reason,
      facilityName: f.name,
      operatorName: f.operator_name,
      orgId: f.operator_org_id ?? f.brand_org_id,
      city: f.city,
      state: f.state,
      timezone: f.timezone,
      territoryStatus: f.territory_status,
      isDemo: Number(f.is_demo) === 1,
      provenance: f.provenance,
      contact: contactOut,
      route: queueRoute(db, route),
      fallbackRoute: fallback ? queueRoute(db, fallback) : null,
      opener,
      followUpQuestions,
      voicemail: tt.voicemail || null,
      lastTouch: lastAct
        ? { at: lastAct.occurred_at, outcome: lastAct.outcome, notes: lastAct.notes, campaignName: lastAct.campaign_name }
        : null,
      dueFollowUp: dueCallback ?? dueAny.sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0] ?? null,
      referral: referral
        ? {
            referrer: referral.referrer_name ?? referral.referrer_text ?? null,
            askFor: referral.ask_for,
            reason: referral.reason,
            at: referral.at,
          }
        : null,
      matchReasons: facMatches.map((m) => ({ searchName: m.searchName, reason: m.reason })),
      briefId: brief?.id ?? null,
      campaignIds: campaignIdsByFacility.get(id) ?? [],
      crm: { status: f.eff_crm, owner: f.eff_owner },
      blockState: "pending",
    };

    const name = f.name.toLowerCase();
    // Called earlier today (facility's local day) and nothing is due: keep it queued, but after fresh calls so the
    // queue advances after each save. Due callbacks are never held back.
    const calledToday = !!lastAct && localDate(lastAct.occurred_at, f.timezone) === localDate(now, f.timezone);
    if (bucket === "due_callback" && dueCallback) {
      candidates.due.push({ item, key: [dueCallback.dueAt, name, id] });
    } else if (calledToday) {
      candidates.today.push({ item, key: [lastAct!.occurred_at, name, id] });
    } else if (bucket === "warm") {
      const at = pendingRef?.ref.at ?? lastReached?.occurred_at ?? lastAct?.occurred_at ?? "";
      candidates.warm.push({ item, key: [at, name, id] });
    } else {
      const pos = positionKey.get(id);
      candidates.prospect.push({
        item,
        key: [facActs.length, lastAct?.occurred_at ?? "", pos ? 0 : 1, pos?.[0] ?? "", pos?.[1] ?? 0, name, id],
      });
    }
  }

  const ordered = [
    ...sortCandidates(candidates.due),
    ...sortCandidates(candidates.warm),
    ...sortCandidates(candidates.prospect),
    ...sortCandidates(candidates.today),
  ].map((c) => c.item);
  excluded.futureCallbacks.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id));
  excluded.needsContactRoute.sort((a, b) => a.facilityName.localeCompare(b.facilityName) || a.facilityId.localeCompare(b.facilityId));
  excluded.customers.sort((a, b) => a.facilityName.localeCompare(b.facilityName) || a.facilityId.localeCompare(b.facilityId));
  needsReview.sort((a, b) => a.facilityName.localeCompare(b.facilityName) || a.facilityId.localeCompare(b.facilityId));

  /* ---------- call block state ---------- */
  let items = ordered;
  if (block) items = applyBlock(db, block.id, ordered);
  const pending = items.filter((i) => i.blockState === "pending");

  return {
    block: block
      ? {
          id: block.id,
          campaignId: block.campaign_id,
          campaignName: block.campaign_id ? (campaignRow(db, block.campaign_id)?.name ?? null) : null,
          startedAt: block.started_at,
        }
      : null,
    scope: { campaignId: scopeCampaign?.id ?? null, campaignName: scopeCampaign?.name ?? null },
    items,
    current: pending[0] ?? null,
    excluded,
    emptyAction: pending.length ? null : emptyActionFor(items, excluded, now),
    generatedAt: nowStr,
  };
}

/** Queue for a scope, using the active call block for that scope when one exists (and is from today). */
export function getQueue(db: DB, campaignId: string | null, now: Date): QueueView {
  const block = activeBlockFor(db, campaignId);
  return computeQueue(db, { campaignId, now, blockId: block && !isStaleBlock(block, now) ? block.id : null });
}

/** A block last touched on an earlier day (SDR's zone) is a finished session: yesterday's calls are not "done" today. */
export function isStaleBlock(block: Pick<BlockRow, "started_at"> & { updated_at?: string | null }, now: Date): boolean {
  const last = block.updated_at ?? block.started_at;
  return localDate(last, DEFAULT_TZ) < localDate(now, DEFAULT_TZ);
}

export function activeBlockFor(db: DB, campaignId: string | null): BlockRow | null {
  return (
    (db
      .prepare(`SELECT * FROM call_blocks WHERE status = 'active' AND campaign_id IS ? ORDER BY started_at DESC, id LIMIT 1`)
      .get(campaignId ?? null) as BlockRow | undefined) ?? null
  );
}

/** Start a call block for the scope, or resume the active one (one active block per scope). */
export function startOrResumeBlock(db: DB, campaignId: string | null, now: Date): QueueView {
  if (campaignId && !campaignRow(db, campaignId)) throw notFound("Campaign");
  const blockId = db.transaction(() => {
    const existing = activeBlockFor(db, campaignId);
    const ts = now.toISOString();
    if (existing && !isStaleBlock(existing, now)) return existing.id;
    if (existing) db.prepare(`UPDATE call_blocks SET status = 'ended', ended_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, existing.id);
    const id = newId("blk");
    db.prepare(`INSERT INTO call_blocks (id, campaign_id, status, started_at, updated_at) VALUES (?, ?, 'active', ?, ?)`).run(
      id,
      campaignId ?? null,
      ts,
      ts,
    );
    return id;
  })();
  return computeQueue(db, { campaignId, now, blockId });
}

/** Skip a facility for this block (sorted after pending), or undo the skip. */
export function skipInBlock(db: DB, blockId: string, facilityId: string, undo: boolean, now: Date): QueueView {
  const block = requireActiveBlock(db, blockId);
  if (!db.prepare(`SELECT 1 FROM facilities WHERE id = ?`).get(facilityId)) throw notFound("Facility");
  db.transaction(() => {
    const cur = db.prepare(`SELECT state FROM call_block_items WHERE block_id = ? AND facility_id = ?`).get(blockId, facilityId) as
      | { state: string }
      | undefined;
    if (cur?.state === "done") return;
    const state = undo ? "pending" : "skipped";
    db.prepare(
      `INSERT INTO call_block_items (block_id, facility_id, state, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(block_id, facility_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
    ).run(blockId, facilityId, state, nowIso(now));
    touchBlock(db, blockId, now);
  })();
  return computeQueue(db, { campaignId: block.campaign_id, now, blockId });
}

/**
 * Reorder pending items. The requested facilities take the slots they currently occupy, in the requested order;
 * the resulting pending order is stored as manual positions so it persists across reloads. Facilities that
 * later become due (e.g. a callback) keep their deterministic slot.
 */
export function reorderBlock(db: DB, blockId: string, facilityIds: string[], now: Date): QueueView {
  const block = requireActiveBlock(db, blockId);
  const current = computeQueue(db, { campaignId: block.campaign_id, now, blockId });
  const pendingIds = current.items.filter((i) => i.blockState === "pending").map((i) => i.facilityId);
  const pendingSet = new Set(pendingIds);
  const requested = [...new Set(facilityIds)].filter((id) => pendingSet.has(id));
  if (!requested.length) return current;
  const reqSet = new Set(requested);
  const slots = pendingIds.map((id, i) => (reqSet.has(id) ? i : -1)).filter((i) => i >= 0);
  const next = pendingIds.slice();
  slots.forEach((slot, k) => (next[slot] = requested[k]));
  db.transaction(() => {
    const ts = nowIso(now);
    const stmt = db.prepare(
      `INSERT INTO call_block_items (block_id, facility_id, manual_position, state, updated_at) VALUES (?, ?, ?, 'pending', ?)
       ON CONFLICT(block_id, facility_id) DO UPDATE SET manual_position = excluded.manual_position, updated_at = excluded.updated_at`,
    );
    next.forEach((fid, i) => stmt.run(blockId, fid, i, ts));
    touchBlock(db, blockId, now);
  })();
  return computeQueue(db, { campaignId: block.campaign_id, now, blockId });
}

/** End the block; the queue for the same scope is returned without a block. */
export function endBlock(db: DB, blockId: string, now: Date): QueueView {
  const block = blockRow(db, blockId);
  if (!block) throw notFound("Call block");
  if (block.status === "active") {
    const ts = nowIso(now);
    db.prepare(`UPDATE call_blocks SET status = 'ended', ended_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, blockId);
  }
  return computeQueue(db, { campaignId: block.campaign_id, now, blockId: null });
}

/* ------------------------------------------------------------------ */
/* Block helpers                                                       */
/* ------------------------------------------------------------------ */

function blockRow(db: DB, id: string): BlockRow | null {
  return (db.prepare(`SELECT * FROM call_blocks WHERE id = ?`).get(id) as BlockRow | undefined) ?? null;
}

function requireActiveBlock(db: DB, id: string): BlockRow {
  const b = blockRow(db, id);
  if (!b) throw notFound("Call block");
  if (b.status !== "active") throw conflict("This call block has ended — start a new block");
  return b;
}

function touchBlock(db: DB, id: string, now: Date): void {
  db.prepare(`UPDATE call_blocks SET updated_at = ? WHERE id = ?`).run(nowIso(now), id);
}

function campaignRow(db: DB, id: string): { id: string; name: string } | null {
  return (db.prepare(`SELECT id, name FROM campaigns WHERE id = ?`).get(id) as { id: string; name: string } | undefined) ?? null;
}

/**
 * Apply a block's skip / manual order / done state to the deterministic order. A callback that became due after
 * Nick's last block action on that facility (reorder, skip, or a saved call) surfaces as pending in its
 * deterministic slot: due callbacks always come back.
 */
function applyBlock(db: DB, blockId: string, ordered: QueueItem[]): QueueItem[] {
  const rows = db.prepare(`SELECT facility_id, manual_position, state, updated_at FROM call_block_items WHERE block_id = ?`).all(blockId) as {
    facility_id: string;
    manual_position: number | null;
    state: "pending" | "skipped" | "done";
    updated_at: string;
  }[];
  const byFac = new Map(rows.map((r) => [r.facility_id, r]));
  const lastActInBlock = new Map(
    (
      db.prepare(`SELECT facility_id, MAX(occurred_at) AS at FROM call_activities WHERE call_block_id = ? GROUP BY facility_id`).all(blockId) as {
        facility_id: string;
        at: string;
      }[]
    ).map((r) => [r.facility_id, r.at]),
  );
  const pending: { it: QueueItem; manual: number | null }[] = [];
  const skipped: QueueItem[] = [];
  const done: QueueItem[] = [];
  for (const it of ordered) {
    const r = byFac.get(it.facilityId);
    const actAt = lastActInBlock.get(it.facilityId) ?? null;
    const stamp = [r?.updated_at ?? "", actAt ?? ""].sort().pop() ?? "";
    const freshlyDue = it.bucket === "due_callback" && !!it.dueFollowUp && it.dueFollowUp.dueAt > stamp;
    if (freshlyDue) pending.push({ it: { ...it, blockState: "pending" }, manual: null });
    else if (actAt || r?.state === "done") done.push({ ...it, blockState: "done" });
    else if (r?.state === "skipped") skipped.push({ ...it, blockState: "skipped" });
    else pending.push({ it: { ...it, blockState: "pending" }, manual: r?.manual_position ?? null });
  }
  // Manual order: manually positioned items keep the slots they occupy, sorted by their manual position.
  const slots = pending.map((p, i) => (p.manual != null ? i : -1)).filter((i) => i >= 0);
  const manual = slots
    .map((i) => ({ p: pending[i], i }))
    .sort((a, b) => (a.p.manual as number) - (b.p.manual as number) || a.i - b.i)
    .map((x) => x.p);
  slots.forEach((slot, k) => (pending[slot] = manual[k]));
  return [...pending.map((p) => p.it), ...skipped, ...done];
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

/** Best callable route for a contact; else a facility-level route not paired-out for that contact. */
function routeForContact(routes: RouteView[], contactId: string, statusOf: (cid: string) => ContactStatus | null): RouteView | null {
  const own = bestRoutes(
    routes.filter((r) => r.contactId === contactId),
    statusOf,
  ).best;
  if (own) return own;
  const wrongPhones = new Set(
    routes.filter((r) => r.contactId === contactId && r.status === "retired" && r.retiredReason === "wrong_person" && r.phone).map((r) => r.phone!.id),
  );
  return bestRoutes(
    routes.filter((r) => !r.contactId && !(r.phone && wrongPhones.has(r.phone.id))),
    statusOf,
  ).best;
}

function fallbackFor(routes: RouteView[], best: RouteView, statusOf: (cid: string) => ContactStatus | null): RouteView | null {
  const others = routes.filter((r) => r.id !== best.id && !(r.phone && best.phone && r.phone.id === best.phone.id));
  const callable = bestRoutes(others, statusOf).best;
  if (callable) return callable;
  return routes.find((r) => r.id !== best.id && r.status === "active" && (r.email || r.webUrl)) ?? null;
}

/** `dates` carries the date's kind (page date vs retrieval vs rep confirmation), as the brief and match rows word it. */
function queueRoute(db: DB, r: RouteView): QueueRoute {
  return {
    routeId: r.id,
    contactId: r.contactId,
    routeType: r.routeType,
    label: routeLabel(r),
    phone: r.phone,
    telUri: r.phone && r.phone.status === "active" ? telUri(r.phone.e164, r.phone.extension) : null,
    email: r.email,
    sourceDate: r.sourceDate,
    sourceUrl: r.sourceUrl,
    provenance: r.provenance,
    dates: routeDateWords(db, r),
  };
}

function isSwitchboardRoute(r: RouteView): boolean {
  if (r.routeType === "direct_line") return false;
  if (r.routeType === "facility_switchboard" || r.routeType === "corporate_office" || r.routeType === "referral") return true;
  return r.phone?.kind !== "direct" && r.phone?.kind !== "mobile";
}

/**
 * The route words inside the queue's reason, from the same labels as the route pill (ROUTE_TYPE_LABEL), so the sentence
 * and the pill never disagree about whether the number reaches the site: a facility switchboard is the site's line, a
 * company line is a general number where the rep asks to be routed to the site. The origin (published / confirmed /
 * unverified) comes first, as on the route's basis chip.
 */
export function routeWording(r: Pick<RouteView, "routeType" | "provenance">, contact: Pick<ContactRow, "full_name"> | null): { short: string; long: string } {
  const forWho = contact?.full_name ? ` for ${contact.full_name}` : "";
  const confirmed = r.provenance === "call" || r.provenance === "manual";
  const unverified = r.provenance === "apollo";
  const basis = confirmed ? "confirmed" : unverified ? "unverified" : "published";
  const label = (ROUTE_TYPE_LABEL[r.routeType] ?? r.routeType).toLowerCase();
  switch (r.routeType) {
    case "direct_line":
      return { short: "direct line", long: `${basis} direct line${forWho}` };
    case "referral":
      return { short: "referral", long: `referral route${forWho}` };
    case "corporate_office":
      return { short: "corporate office", long: `${basis} corporate office line` };
    case "facility_switchboard":
      return { short: label, long: `${basis} ${label}` };
    case "company_line":
      return { short: label, long: `${basis} ${label} (ask to be routed to the site)` };
    default:
      return { short: label, long: `${basis} ${label}` };
  }
}

/* ------------------------------------------------------------------ */
/* Contacts and script                                                 */
/* ------------------------------------------------------------------ */

const ROLE_PRIORITY_PLANT = ["packaging", "plant_ops", "engineering", "warehouse", "fulfillment", "other", "executive", "receptionist"];
const ROLE_PRIORITY_FULFILL = ["fulfillment", "warehouse", "packaging", "plant_ops", "engineering", "other", "executive", "receptionist"];

function roleContact(type: FacilityType, contacts: ContactRow[], brief: BriefRef | null, excluded: Set<string>): QueueItem["contact"] {
  const excludedRoles = new Set(
    contacts.filter((c) => excluded.has(c.id)).map((c) => (c.full_name ?? c.target_role ?? c.title ?? "").toLowerCase()),
  );
  const candidateRole = clean(brief?.content?.whoKnowsTheWork?.targetRoles?.[0] ?? null);
  const briefRole = candidateRole && !excludedRoles.has(candidateRole.toLowerCase()) ? candidateRole : null;
  // A contact whose name the review held or rejected and that has no role either gives the rep nothing to ask for.
  const active = contacts.filter((c) => c.status === "active" && c.role_category !== "receptionist" && !excluded.has(c.id) && !!(c.full_name || c.title || c.target_role));
  if (briefRole) {
    const norm = briefRole.toLowerCase();
    const hit = active.find((c) => !c.full_name && (c.target_role ?? c.title ?? "").toLowerCase() === norm);
    if (hit) return { id: hit.id, name: null, title: hit.title, targetRole: hit.target_role ?? briefRole };
    return { id: null, name: null, title: null, targetRole: briefRole };
  }
  const prio = type === "fulfillment_center" || type === "distribution_center" ? ROLE_PRIORITY_FULFILL : ROLE_PRIORITY_PLANT;
  const ranked = [...active].sort(
    (a, b) =>
      prio.indexOf(a.role_category) - prio.indexOf(b.role_category) ||
      Number(!!a.full_name) - Number(!!b.full_name) ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id),
  );
  const c = ranked.find((x) => x.role_category !== "executive" || !x.full_name) ?? null;
  if (!c) return { id: null, name: null, title: null, targetRole: null };
  return { id: c.id, name: c.full_name, title: c.title, targetRole: c.target_role };
}

function talkTrackFor(
  f: FacRow,
  tags: TagRow[],
  brief: BriefRef | null,
  question: string | null,
  targetRole: string | null,
  sdr: string,
  callbackNumber: string | null,
): TalkTrack {
  const t = brief?.content?.talkTrack as Partial<BriefContent["talkTrack"]> | undefined;
  const built = buildTalkTrack({
    sdrName: sdr,
    callbackNumber,
    city: f.city,
    facilityType: f.facility_type,
    operatorName: f.operator_name,
    products: tags.filter((x) => x.kind === "product").map((x) => x.value),
    packFormats: tags.filter((x) => x.kind === "pack_format").map((x) => x.value),
    workSteps: tags.filter((x) => x.kind === "work_step").map((x) => x.value),
    targetRole,
    operatingQuestion: clean(t?.question ?? null) ?? question,
  });
  if (!t) return built;
  return {
    switchboardOpener: clean(t.switchboardOpener ?? null) ?? built.switchboardOpener,
    operatorOpener: clean(t.operatorOpener ?? null) ?? built.operatorOpener,
    followUps: Array.isArray(t.followUps) && t.followUps.length ? t.followUps.filter((x) => typeof x === "string" && x.trim()).slice(0, 2) : built.followUps,
    voicemail: clean(t.voicemail ?? null) ?? built.voicemail,
    question: clean(t.question ?? null) ?? built.question,
  };
}

function referrerPhrase(name: string | null, text: string | null): string | null {
  if (name) return name;
  const t = clean(text);
  if (!t) return null;
  const bare = t.replace(/^the\s+/i, "");
  const roleLike = guessRoleCategory(bare) !== "other" || /\b(desk|reception|staff|team|lead|manager|supervisor|someone|person)\b/i.test(bare);
  return roleLike ? `the ${lowerFirst(bare)}` : bare;
}

function firstName(full: string): string {
  const parts = full.trim().split(/\s+/);
  const skip = /^(mr|mrs|ms|dr|mx)\.?$/i;
  return (parts.find((p) => !skip.test(p)) ?? parts[0]) || full;
}

function personalOpener(
  sdr: string,
  contact: ContactRow | null,
  referral: RefRow | null,
  callback: FollowUpView | null,
  area: string,
  tz: string,
): string | null {
  if (!contact) return null;
  const ref = referral ? referrerPhrase(referral.referrer_name, referral.referrer_text) : null;
  const role = contact.title ?? contact.target_role;
  const agreedOn = callback ? fmtMonthDay(callback.createdAt, tz) : null;
  if (contact.full_name) {
    const hi = `Hi ${firstName(contact.full_name)}, this is ${sdr} with Formic`;
    if (ref) return `${hi} — ${ref} suggested I call you about ${area}.`;
    if (agreedOn) return `${hi} — calling back as we agreed on ${agreedOn}, about ${area}.`;
    return `${hi} — I was told you're the right person to ask about ${area}.`;
  }
  if (!role) return null;
  const hi = `Hi, this is ${sdr} with Formic`;
  if (ref) return `${hi} — ${ref} suggested I speak with your ${lowerFirst(role)} about ${area}.`;
  if (agreedOn) return `${hi} — I'm calling back for your ${lowerFirst(role)}, as agreed on ${agreedOn}.`;
  return `${hi} — could I speak with your ${lowerFirst(role)} about ${area}?`;
}

/* ------------------------------------------------------------------ */
/* Reasons                                                             */
/* ------------------------------------------------------------------ */

function callbackShort(fu: FollowUpView, now: Date): string {
  const tz = fu.dueTimezone;
  const clock = fmtClock(fu.dueAt, tz);
  if (localDate(fu.dueAt, tz) === localDate(now, tz)) return `Callback · ${clock}`;
  const days = Math.abs(now.getTime() - new Date(fu.dueAt).getTime()) / 86400000;
  return days < 6 ? `Callback · ${fmtWeekdayShort(fu.dueAt, tz)} ${clock}` : `Callback · ${fmtMonthDay(fu.dueAt, tz)} ${clock}`;
}

function callbackWhen(fu: FollowUpView): string {
  const day = fmtWeekdayLong(fu.dueAt, fu.dueTimezone);
  const note = clean(fu.windowNote);
  return note ? `${day} ${fragment(note)}` : `${day} at ${fmtClock(fu.dueAt, fu.dueTimezone)}`;
}

function callbackReason(fu: FollowUpView, contact: ContactRow | null, referral: RefRow | null, tz: string): string {
  const who = contactPhrase(contact);
  const when = callbackWhen(fu);
  if (referral) {
    const ref = referrerPhrase(referral.referrer_name, referral.referrer_text);
    const on = fmtMonthDay(referral.at, tz);
    const target = who ?? "the referred contact";
    return ref ? `Callback for ${target} ${when} — referred by ${ref} on ${on}.` : `Callback for ${target} ${when} — referred on the ${on} call.`;
  }
  const on = fmtMonthDay(fu.createdAt, tz);
  if (who) return `${upperFirst(who)} agreed to a callback ${when} on the ${on} call.`;
  const action = clean(fu.action);
  return action ? `Callback due ${when}: ${lowerFirst(fragment(action))}.` : `Callback due ${when}, agreed on the ${on} call.`;
}

function referralReason(r: RefRow, contact: ContactRow | null, tz: string): string {
  const who = contactPhrase(contact) ?? r.ask_for;
  const ref = referrerPhrase(r.referrer_name, r.referrer_text);
  const on = fmtMonthDay(r.at, tz);
  const why = clean(r.reason);
  const base = ref ? `Referred to ${who} by ${ref} on ${on}` : `Referred to ${who} on the ${on} call`;
  return why ? `${base} — ${lowerFirst(fragment(why))}.` : `${base}.`;
}

function engagedReason(a: ActRow | null, tz: string): string {
  if (!a) return "Reached a person earlier and no next step is scheduled yet.";
  const who = clean(a.answered_by);
  return `Spoke with ${who ?? "someone at the site"} on ${fmtMonthDay(a.occurred_at, tz)} (${lowerFirst(outcomeLabel(a.outcome))}) and no next step is scheduled yet.`;
}

function prospectReason(
  f: FacRow,
  long: string,
  routeLong: string,
  matches: MatchRow[],
  brief: BriefRef | null,
  lastAct: ActRow | null,
  attempts: number,
): string {
  const place = f.city ? (f.territory_status === "inside" || !f.state ? ` in ${f.city}` : ` in ${f.city}, ${f.state}`) : "";
  let s = `${long}${place} with a ${routeLong}`;
  if (matches.length) {
    const refs = dedupe(matches.map((m) => m.referenceOrgName ?? m.searchName));
    if (refs.length === 1) {
      const shared = clean(matches[0].sharedWorkflow);
      s += `; matches the ${refs[0]} search${shared ? ` (${lowerFirst(fragment(shared))})` : ""}`;
    } else {
      s += `; matches the ${joinAnd(refs)} searches`;
    }
  } else if (brief) {
    s += `; from the ${brief.query} company brief`;
  }
  if (lastAct && attempts > 0) s += ` — last tried ${fmtMonthDay(lastAct.occurred_at, f.timezone)} (${lowerFirst(outcomeLabel(lastAct.outcome))})`;
  return `${s}.`;
}

function needsRouteAction(f: FacRow, routes: RouteView[], brief: BriefRef | null, contacts: ContactRow[]): string {
  if (routes.some((r) => r.phone)) return "Number retired — find a new route";
  const site = f.website ?? f.operator_website;
  if (site) return `Find a phone route — check ${normalizeDomain(site) ?? site}`;
  const role =
    clean(brief?.content?.whoKnowsTheWork?.targetRoles?.[0] ?? null) ??
    contacts.find((c) => c.status === "active" && !c.full_name && c.target_role && c.role_category !== "receptionist")?.target_role ??
    null;
  return `Research the ${role ? lowerFirst(role) : "packaging lead"}`;
}

function emptyActionFor(items: QueueItem[], excluded: QueueView["excluded"], now: Date): string {
  const parts: string[] = [];
  const skipped = items.filter((i) => i.blockState === "skipped").length;
  if (skipped) parts.push(`${skipped} skipped — undo a skip to call ${skipped === 1 ? "it" : "them"}`);
  const n = excluded.needsContactRoute.length;
  if (n) parts.push(`${n} ${n === 1 ? "facility needs" : "facilities need"} a phone route — open Research`);
  const r = excluded.needsReview?.length ?? 0;
  if (r) parts.push(`${r} ${r === 1 ? "facility needs" : "facilities need"} review before calling — confirm the site on its record`);
  const next = excluded.futureCallbacks[0];
  if (next) {
    const tz = next.dueTimezone;
    const sameDay = localDate(next.dueAt, tz) === localDate(now, tz);
    const soon = new Date(next.dueAt).getTime() - now.getTime() < 6 * 86400000;
    const when = sameDay ? fmtClock(next.dueAt, tz) : soon ? `${fmtWeekdayShort(next.dueAt, tz)} ${fmtClock(next.dueAt, tz)}` : `${fmtMonthDay(next.dueAt, tz)} ${fmtClock(next.dueAt, tz)}`;
    parts.push(`Next callback ${when}`);
  }
  if (!parts.length) {
    if (excluded.customers.length) parts.push(`${excluded.customers.length} existing ${excluded.customers.length === 1 ? "customer" : "customers"} held back — route to the account owner`);
    else parts.push("No calls queued — add facilities to a campaign from Research");
  }
  return parts.join(" · ");
}

/* ------------------------------------------------------------------ */
/* Match reasons (stored search results)                               */
/* ------------------------------------------------------------------ */

interface MatchRow {
  facilityId: string;
  searchName: string;
  reason: string;
  sharedWorkflow: string | null;
  referenceOrgName: string | null;
}

function matchReasonsFor(db: DB, ids: string[]): Map<string, MatchRow[]> {
  const rows = queryIn<{ facility_id: string; search_name: string; match_reason: string; shared_workflow: string | null; ref_org: string | null }>(
    db,
    (ph) =>
      `SELECT sr.facility_id, ss.name AS search_name, sr.match_reason, sr.shared_workflow, o.name AS ref_org
       FROM search_results sr
       JOIN saved_searches ss ON ss.id = sr.saved_search_id
       LEFT JOIN organizations o ON o.id = COALESCE(sr.reference_org_id, ss.reference_org_id)
       WHERE sr.facility_id IN (${ph}) AND sr.match_kind != 'existing_customer'
       ORDER BY ss.created_at, ss.id, sr.rank`,
    ids,
  );
  const out = new Map<string, MatchRow[]>();
  for (const r of rows) {
    const list = out.get(r.facility_id) ?? [];
    list.push({ facilityId: r.facility_id, searchName: r.search_name, reason: r.match_reason, sharedWorkflow: r.shared_workflow, referenceOrgName: r.ref_org });
    out.set(r.facility_id, list);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Small utils                                                         */
/* ------------------------------------------------------------------ */

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = m.get(k) ?? [];
    list.push(x);
    m.set(k, list);
  }
  return m;
}

function dedupe(xs: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of xs) {
    const k = x.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(x.trim());
  }
  return out;
}

function joinAnd(xs: string[]): string {
  if (xs.length <= 1) return xs.join("");
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

function cmpKey(a: (string | number)[], b: (string | number)[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

function sortCandidates(xs: Candidate[]): Candidate[] {
  return [...xs].sort((a, b) => cmpKey(a.key, b.key));
}

/* ------------------------------------------------------------------ */
/* Request schemas                                                     */
/* ------------------------------------------------------------------ */

export const startBlockSchema = z.object({ campaignId: optId });
export const skipSchema = z.object({ facilityId: idStr, undo: z.boolean().nullish().transform((v) => !!v) });
export const reorderSchema = z.object({
  facilityIds: z.array(idStr).min(1, "Send the facilities in their new order").max(5000),
});

/** `campaignId` query/body value: blank or "all" means every active campaign. */
export function scopeParam(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  return !s || s === "all" || s === "null" ? null : s;
}
