/** Call history read model: ActivityView rows with their referral, follow-up and handoff. Shared across campaigns. */
import type { DB } from "../db";
import type { ActivityView, FollowUpView } from "../api-types";
import type { CallOutcome } from "../types";
import { followUpViews } from "../read";
import { contactLabel, queryIn } from "./common";

interface ActivityRow {
  id: string;
  facility_id: string;
  facility_name: string;
  campaign_id: string | null;
  campaign_name: string | null;
  contact_id: string | null;
  c_name: string | null;
  c_title: string | null;
  c_role: string | null;
  dialed_number: string | null;
  outcome: CallOutcome;
  answered_by: string | null;
  notes: string | null;
  learned: string | null;
  wrong_person: number;
  number_disconnected: number;
  occurred_at: string;
  handoff_id: string | null;
}

const SELECT = `
  SELECT a.id, a.facility_id, COALESCE(f.display_name, f.name) AS facility_name, a.campaign_id, cp.name AS campaign_name, a.contact_id,
         c.full_name AS c_name, c.title AS c_title, c.target_role AS c_role, a.dialed_number, a.outcome, a.answered_by,
         a.notes, a.learned, a.wrong_person, a.number_disconnected, a.occurred_at, h.id AS handoff_id
  FROM call_activities a
  JOIN facilities f ON f.id = a.facility_id
  LEFT JOIN campaigns cp ON cp.id = a.campaign_id
  LEFT JOIN contacts c ON c.id = a.contact_id
  LEFT JOIN handoffs h ON h.activity_id = a.id`;

/**
 * Activity views, newest first. Pass `facilityId` for a facility's full history (all campaigns) or `ids`
 * for specific activities.
 */
export function activityViews(db: DB, where: { facilityId?: string; facilityIds?: string[]; ids?: string[] }, now: Date): ActivityView[] {
  let rows: ActivityRow[];
  if (where.ids) {
    rows = queryIn<ActivityRow>(db, (ph) => `${SELECT} WHERE a.id IN (${ph})`, where.ids);
  } else if (where.facilityIds) {
    // One site's records (a canonical facility and the records linked to it): one call history.
    rows = queryIn<ActivityRow>(db, (ph) => `${SELECT} WHERE a.facility_id IN (${ph})`, where.facilityIds);
  } else if (where.facilityId) {
    rows = db.prepare(`${SELECT} WHERE a.facility_id = ?`).all(where.facilityId) as ActivityRow[];
  } else {
    rows = db.prepare(SELECT).all() as ActivityRow[];
  }
  rows.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.id.localeCompare(a.id));
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id);
  const referrals = queryIn<{
    activity_id: string;
    ask_for: string;
    referrer_text: string | null;
    referrer_name: string | null;
    reason: string | null;
    referred_contact_id: string;
  }>(
    db,
    (ph) =>
      `SELECT r.activity_id, r.ask_for, r.referrer_text, rc.full_name AS referrer_name, r.reason, r.referred_contact_id
       FROM referrals r LEFT JOIN contacts rc ON rc.id = r.referrer_contact_id
       WHERE r.activity_id IN (${ph}) ORDER BY r.created_at`,
    ids,
  );
  const refByActivity = new Map<string, (typeof referrals)[number]>();
  for (const r of referrals) if (!refByActivity.has(r.activity_id)) refByActivity.set(r.activity_id, r);

  const fuRows = queryIn<{ id: string; activity_id: string }>(
    db,
    (ph) => `SELECT id, activity_id FROM follow_ups WHERE activity_id IN (${ph}) ORDER BY created_at`,
    ids,
  );
  const fuViews = new Map<string, FollowUpView>();
  if (fuRows.length) {
    const facIds = [...new Set(rows.map((r) => r.facility_id))];
    for (const v of followUpViews(db, { facilityIds: facIds, status: "all", now })) fuViews.set(v.id, v);
  }
  const fuByActivity = new Map<string, FollowUpView>();
  for (const f of fuRows) {
    const v = fuViews.get(f.id);
    if (v && !fuByActivity.has(f.activity_id)) fuByActivity.set(f.activity_id, v);
  }

  return rows.map((r) => {
    const ref = refByActivity.get(r.id);
    return {
      id: r.id,
      occurredAt: r.occurred_at,
      facilityId: r.facility_id,
      facilityName: r.facility_name,
      campaignId: r.campaign_id,
      campaignName: r.campaign_name,
      contactLabel: contactLabel(r.contact_id ? { full_name: r.c_name, title: r.c_title, target_role: r.c_role } : null),
      dialedNumber: r.dialed_number,
      outcome: r.outcome,
      answeredBy: r.answered_by,
      notes: r.notes,
      learned: r.learned,
      wrongPerson: Number(r.wrong_person) === 1,
      numberDisconnected: Number(r.number_disconnected) === 1,
      referral: ref
        ? {
            askFor: ref.ask_for,
            referrer: ref.referrer_name ?? ref.referrer_text ?? null,
            reason: ref.reason,
            referredContactId: ref.referred_contact_id,
          }
        : null,
      followUp: fuByActivity.get(r.id) ?? null,
      handoffId: r.handoff_id,
    };
  });
}

export function activityView(db: DB, id: string, now: Date): ActivityView | null {
  return activityViews(db, { ids: [id] }, now)[0] ?? null;
}
