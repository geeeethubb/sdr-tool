/**
 * Save a call outcome: ONE transaction, idempotent on `idempotencyKey`.
 *
 * Records the attempt plus any referral (referred contact + route on the same switchboard unless a direct line was
 * given), follow-up (absolute UTC due time from local time + IANA zone), meeting handoff draft, contact–number
 * corrections, account DNC and call-block progress. A retried save with the same key returns the original
 * activity with `duplicate: true` and changes nothing.
 */
import { z } from "zod";
import type { DB } from "../db";
import type { SaveCallRequest, SaveCallResponse } from "../api-types";
import type { CallOutcome, LeadStatus } from "../types";
import { addEvidence, audit, upsertContact, upsertOrganization, upsertPhone, upsertRoute } from "../repo";
import { badRequest, notFound } from "../http";
import { newId, nowIso } from "../util/ids";
import { parsePhone } from "../util/phone";
import { DEFAULT_TZ, isValidTimeZone, isoDate, zonedLocalToUtc } from "../util/time";
import { activityView } from "./activity";
import {
  NO_PICKUP_OUTCOMES,
  OUTCOME_VALUES,
  clean,
  contactLabel,
  contactPhrase,
  fmtFullDate,
  guessRoleCategory,
  idStr,
  isValidIso,
  isValidLocalDateTime,
  lowerFirst,
  optId,
  optNotes,
  optText,
  parseWith,
  reachedPerson,
  sdrName,
  type ContactRow,
} from "./common";
import { insertHandoff } from "./handoffs";
import { getQueue } from "./queue";
import { retireNumber, retirePairing } from "./retire";
import { revalidateAfterWrite } from "../review/revalidate";
import { siteGroupIds } from "../read";

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const referralSchema = z.object({
  referrerName: optText(200),
  referrerRole: optText(200),
  referrerContactId: optId,
  askForName: optText(200),
  askForTitle: optText(200),
  askForPhone: optText(40),
  reason: optText(1000),
});

const followUpSchema = z.object({
  kind: z.enum(["callback", "email", "research", "other"]).default("callback"),
  dueLocal: z.string().trim(),
  timezone: z.string().trim(),
  windowNote: optText(200),
  action: optText(500),
  owner: optText(100),
  contact: z.enum(["referred", "current", "none"]).nullish(),
});

const meetingSchema = z.object({
  startLocal: z.string().trim(),
  timezone: z.string().trim(),
  territoryRep: optText(200),
  automationInterest: optText(2000),
  notes: optNotes(4000),
});

export const saveCallSchema = z
  .object({
    idempotencyKey: z.string().trim().min(1, "Missing idempotency key").max(200),
    facilityId: idStr,
    campaignId: optId,
    callBlockId: optId,
    contactId: optId,
    routeId: optId,
    phoneId: optId,
    dialedNumber: optText(40),
    outcome: z.enum(OUTCOME_VALUES, { message: "Choose an outcome" }),
    answeredBy: optText(200),
    notes: optNotes(8000),
    learned: optNotes(8000),
    wrongPerson: z.boolean().nullish().transform((v) => !!v),
    numberDisconnected: z.boolean().nullish().transform((v) => !!v),
    referral: referralSchema.nullish().transform((v) => v ?? null),
    followUp: followUpSchema.nullish().transform((v) => v ?? null),
    meeting: meetingSchema.nullish().transform((v) => v ?? null),
    disqualifyReason: optText(1000),
    doNotContact: z
      .object({ reason: optText(1000) })
      .nullish()
      .transform((v) => v ?? null),
    completesFollowUpId: optId,
    occurredAt: z.string().trim().nullish().transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    if (v.outcome === "referral" && !v.referral) issue(["referral"], "Add who to ask for to save a referral");
    if (v.referral) {
      if (!v.referral.askForName && !v.referral.askForTitle) issue(["referral", "askForName"], "Enter the name or role to ask for");
      if (NO_PICKUP_OUTCOMES.has(v.outcome)) issue(["referral"], "A referral needs someone on the line — choose Gatekeeper, Live conversation or Referral");
      if (v.referral.askForPhone && !parsePhone(v.referral.askForPhone)) issue(["referral", "askForPhone"], "The direct line isn't a valid phone number");
    }
    if (v.outcome === "callback_agreed" && !v.followUp) issue(["followUp"], "Add the callback date and time");
    if (v.outcome === "meeting_booked" && !v.meeting) issue(["meeting"], "Add the meeting time");
    if (v.meeting && v.outcome !== "meeting_booked") issue(["meeting"], "Meeting details go with the Meeting booked outcome");
    if (v.numberDisconnected && v.outcome !== "wrong_number") issue(["numberDisconnected"], "Disconnected applies only to a Wrong number outcome");
    if (v.followUp) {
      if (v.followUp.contact === "referred" && !v.referral) issue(["followUp", "contact"], "Add the referral to call back the referred contact");
      if (!isValidLocalDateTime(v.followUp.dueLocal)) issue(["followUp", "dueLocal"], "Callback needs a valid date and time");
      if (!isValidTimeZone(v.followUp.timezone)) issue(["followUp", "timezone"], `Unknown time zone "${v.followUp.timezone}"`);
    }
    if (v.meeting) {
      if (!isValidLocalDateTime(v.meeting.startLocal)) issue(["meeting", "startLocal"], "Meeting needs a valid date and time");
      if (!isValidTimeZone(v.meeting.timezone)) issue(["meeting", "timezone"], `Unknown time zone "${v.meeting.timezone}"`);
    }
    if (v.occurredAt && !isValidIso(v.occurredAt)) issue(["occurredAt"], "occurredAt must be an ISO timestamp");
  });

export type ParsedSaveCall = z.infer<typeof saveCallSchema>;

/* ------------------------------------------------------------------ */
/* Save                                                                */
/* ------------------------------------------------------------------ */

interface FacilityRowLite {
  id: string;
  name: string;
  operator_org_id: string | null;
  brand_org_id: string | null;
  parent_org_id: string | null;
  timezone: string;
  lead_status: LeadStatus;
}

interface PhoneRowLite {
  id: string;
  e164: string;
  display: string;
  extension: string | null;
  kind: string;
  status: string;
}

interface Outcome {
  activityId: string;
  createdContactId: string | null;
  followUpId: string | null;
  handoffId: string | null;
  duplicate: boolean;
  scopeCampaignId: string | null;
}

const LEAD_RANK: Record<LeadStatus, number> = { new: 0, attempted: 1, engaged: 2, meeting_booked: 3, disqualified: 3 };

export function saveCall(db: DB, body: SaveCallRequest | unknown, now: Date): SaveCallResponse {
  const req = parseWith(saveCallSchema, body);
  let out: Outcome;
  try {
    out = db.transaction(() => existing(db, req.idempotencyKey) ?? write(db, req, now)).immediate();
  } catch (e) {
    // A concurrent save with the same key won the race: return the original.
    const again = isUniqueKeyError(e) ? existing(db, req.idempotencyKey) : null;
    if (!again) throw e;
    out = again;
  }
  if (!out.duplicate) {
    // Re-check this facility now, for every new call (not only sites under review): reaching a person confirms the
    // site exists (identity rule I0), a contact learned on the call needs its name review, and a referral route or a
    // retired number changes the best route and the search rows' next action. Scoped to the one facility, so the next
    // full pass has nothing left to do (a second run stays a no-op).
    const r = db.prepare(`SELECT facility_id FROM call_activities WHERE id = ?`).get(out.activityId) as { facility_id: string } | undefined;
    // A call with no referral, correction or do-not-contact changes no route, contact or flag the saved searches and
    // briefs read: they are rebuilt only if the call changed the site's review state (reaching a person confirms it).
    const plain = !req.referral && !req.wrongPerson && !req.numberDisconnected && !req.doNotContact;
    if (r) revalidateAfterWrite(db, now, { facilityIds: [r.facility_id], downstreamOnlyIfChanged: plain });
  }
  const activity = activityView(db, out.activityId, now);
  if (!activity) throw new Error("Saved activity could not be read back");
  return {
    activity,
    duplicate: out.duplicate,
    createdContactId: out.createdContactId,
    followUpId: out.followUpId,
    handoffId: out.handoffId,
    queue: getQueue(db, out.scopeCampaignId, now),
  };
}

function isUniqueKeyError(e: unknown): boolean {
  return e instanceof Error && /UNIQUE constraint failed: call_activities\.idempotency_key/.test(e.message);
}

function existing(db: DB, key: string): Outcome | null {
  const a = db.prepare(`SELECT id, campaign_id, call_block_id FROM call_activities WHERE idempotency_key = ?`).get(key) as
    | { id: string; campaign_id: string | null; call_block_id: string | null }
    | undefined;
  if (!a) return null;
  const ref = db.prepare(`SELECT referred_contact_id FROM referrals WHERE activity_id = ? ORDER BY created_at LIMIT 1`).get(a.id) as
    | { referred_contact_id: string }
    | undefined;
  const fu = db.prepare(`SELECT id FROM follow_ups WHERE activity_id = ? ORDER BY created_at LIMIT 1`).get(a.id) as { id: string } | undefined;
  const h = db.prepare(`SELECT id FROM handoffs WHERE activity_id = ?`).get(a.id) as { id: string } | undefined;
  return {
    activityId: a.id,
    createdContactId: ref?.referred_contact_id ?? null,
    followUpId: fu?.id ?? null,
    handoffId: h?.id ?? null,
    duplicate: true,
    scopeCampaignId: scopeOf(db, a.call_block_id, a.campaign_id),
  };
}

function scopeOf(db: DB, blockId: string | null, campaignId: string | null): string | null {
  if (blockId) {
    const b = db.prepare(`SELECT campaign_id FROM call_blocks WHERE id = ?`).get(blockId) as { campaign_id: string | null } | undefined;
    if (b) return b.campaign_id;
  }
  return campaignId;
}

function write(db: DB, req: ParsedSaveCall, now: Date): Outcome {
  const f = db
    .prepare(`SELECT id, COALESCE(display_name, name) AS name, operator_org_id, brand_org_id, parent_org_id, timezone, lead_status FROM facilities WHERE id = ?`)
    .get(req.facilityId) as FacilityRowLite | undefined;
  if (!f) throw notFound("Facility");
  const orgIds = [f.operator_org_id, f.brand_org_id, f.parent_org_id].filter((x): x is string => !!x);
  const occurredAt = req.occurredAt ? new Date(req.occurredAt).toISOString() : nowIso(now);
  const occurred = new Date(occurredAt);
  // Every date-only value (this claim text and the route / phone source_date below) is the calendar day in the workspace
  // zone, so "on a call Nov 19" and "Confirmed on call Nov 19, 2026" always name the same day. Clock times keep the
  // facility's zone.
  const callDate = fmtFullDate(occurred, DEFAULT_TZ);

  /* ---------- scope ---------- */
  let campaignId = req.campaignId;
  if (campaignId && !db.prepare(`SELECT 1 FROM campaigns WHERE id = ?`).get(campaignId)) throw badRequest("Unknown campaign");
  let blockCampaign: string | null | undefined;
  if (req.callBlockId) {
    const b = db.prepare(`SELECT campaign_id FROM call_blocks WHERE id = ?`).get(req.callBlockId) as { campaign_id: string | null } | undefined;
    if (!b) throw badRequest("Unknown call block");
    blockCampaign = b.campaign_id;
    if (!campaignId && b.campaign_id) campaignId = b.campaign_id;
  }

  /* ---------- route, phone, contact ---------- */
  const route = req.routeId
    ? (db.prepare(`SELECT id, facility_id, contact_id, phone_id FROM contact_routes WHERE id = ?`).get(req.routeId) as
        | { id: string; facility_id: string; contact_id: string | null; phone_id: string | null }
        | undefined)
    : undefined;
  // The routes and contacts of a site's linked records are the site's (the canonical record calls through them).
  const site = siteGroupIds(db, f.id);
  if (req.routeId && (!route || !site.includes(route.facility_id))) throw badRequest("That route doesn't belong to this facility");

  let phone: PhoneRowLite | null = null;
  const phoneId = req.phoneId ?? route?.phone_id ?? null;
  if (phoneId) {
    phone =
      (db.prepare(`SELECT id, e164, display, NULLIF(extension, '') AS extension, kind, status FROM phone_numbers WHERE id = ?`).get(phoneId) as
        | PhoneRowLite
        | undefined) ?? null;
    if (!phone) throw badRequest("Unknown phone number");
  } else if (req.dialedNumber) {
    // A number is E.164 + extension: the main line and "main x12" are different numbers.
    const parsed = parsePhone(req.dialedNumber);
    if (parsed)
      phone =
        (db
          .prepare(`SELECT id, e164, display, NULLIF(extension, '') AS extension, kind, status FROM phone_numbers WHERE e164 = ? AND extension = ?`)
          .get(parsed.e164, parsed.extension ?? "") as PhoneRowLite | undefined) ?? null;
  }

  const contactId = req.contactId ?? route?.contact_id ?? null;
  const contact = contactId ? loadContact(db, contactId) : null;
  if (contactId && (!contact || !belongs(contact, site, orgIds))) throw badRequest("That contact doesn't belong to this facility");

  if (req.wrongPerson && !contact) throw badRequest("Wrong person needs the contact you asked for — if nobody specific was asked for, log the number as not sure");
  if (req.wrongPerson && !phone) throw badRequest("Wrong person needs the number you dialed");
  if (req.numberDisconnected && !phone) throw badRequest("Disconnected needs the number you dialed");

  let completesId = req.completesFollowUpId;
  if (completesId) {
    const fu = db.prepare(`SELECT facility_id FROM follow_ups WHERE id = ?`).get(completesId) as { facility_id: string } | undefined;
    if (!fu || fu.facility_id !== f.id) throw badRequest("That follow-up doesn't belong to this facility");
  }

  /* ---------- referrer (who answered / named someone) ---------- */
  const activityId = newId("act");
  const ref = req.referral;
  const orgId = f.operator_org_id ?? f.brand_org_id ?? null;
  let referrerContactId: string | null = null;
  if (ref?.referrerContactId) {
    const rc = loadContact(db, ref.referrerContactId);
    if (!rc || !belongs(rc, site, orgIds)) throw badRequest("The referrer isn't a contact at this facility");
    referrerContactId = rc.id;
  } else if (ref?.referrerName) {
    referrerContactId = upsertContact(db, {
      facilityId: f.id,
      orgId,
      fullName: ref.referrerName,
      title: ref.referrerRole,
      targetRole: ref.referrerRole,
      roleCategory: guessRoleCategory(ref.referrerRole),
      provenance: "call",
    });
    const evId = addEvidence(db, {
      subjectType: "contact",
      subjectId: referrerContactId,
      field: "contact_name",
      claim: `${ref.referrerName}${ref.referrerRole ? ` (${lowerFirst(ref.referrerRole)})` : ""} spoke with ${sdrName()} on a call ${callDate}`,
      value: ref.referrerName,
      status: "call_confirmed",
      observedAt: occurredAt,
      provenance: "call",
    });
    db.prepare(`UPDATE contacts SET evidence_id = COALESCE(evidence_id, ?) WHERE id = ?`).run(evId, referrerContactId);
  }

  /* ---------- the attempt ---------- */
  const reached = reachedPerson(req.outcome);
  const hasReferral = !!ref;
  const hasFollowUp = !!req.followUp;
  const agreedFollowUp = hasFollowUp && !NO_PICKUP_OUTCOMES.has(req.outcome);
  const hasMeeting = req.outcome === "meeting_booked" && !!req.meeting;
  const openedNextStep = hasReferral || agreedFollowUp || hasMeeting;
  const answeredBy =
    req.answeredBy ??
    (ref ? clean([ref.referrerName, ref.referrerRole && ref.referrerName ? `(${ref.referrerRole})` : ref.referrerRole].filter(Boolean).join(" ")) : null);

  db.prepare(
    `INSERT INTO call_activities (id, idempotency_key, facility_id, org_id, campaign_id, call_block_id, contact_id, route_id, phone_id,
       dialed_number, outcome, reached_person, answered_by, answered_by_contact_id, wrong_person, number_disconnected, has_referral,
       has_follow_up, opened_next_step, notes, learned, disqualify_reason, dnc_requested, completed_follow_up_id, occurred_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    activityId,
    req.idempotencyKey,
    f.id,
    orgId,
    campaignId ?? null,
    req.callBlockId ?? null,
    contact?.id ?? null,
    route?.id ?? null,
    phone?.id ?? null,
    dialedDisplay(req.dialedNumber, phone),
    req.outcome,
    reached ? 1 : 0,
    answeredBy,
    referrerContactId,
    req.wrongPerson ? 1 : 0,
    req.numberDisconnected ? 1 : 0,
    hasReferral ? 1 : 0,
    hasFollowUp ? 1 : 0,
    openedNextStep ? 1 : 0,
    req.notes,
    req.learned,
    req.disqualifyReason,
    req.doNotContact ? 1 : 0,
    null,
    occurredAt,
    nowIso(now),
  );

  /* ---------- corrections first (so new pairings below are not retired) ---------- */
  if (req.wrongPerson && contact && phone) retirePairing(db, contact.id, phone.id, now, activityId);
  if (req.numberDisconnected && phone) retireNumber(db, phone.id, now, activityId);

  /* ---------- referral ---------- */
  let referredContactId: string | null = null;
  let referralId: string | null = null;
  if (ref) {
    const askFor = ref.askForName && ref.askForTitle ? `${ref.askForName} (${ref.askForTitle})` : (ref.askForName ?? ref.askForTitle)!;
    const referrerText = ref.referrerRole ?? (ref.referrerName || referrerContactId ? null : answeredBy);
    const referrerDisplay = ref.referrerName
      ? `${ref.referrerName}${ref.referrerRole ? ` (${lowerFirst(ref.referrerRole)})` : ""}`
      : referrerContactId
        ? (contactPhrase(loadContact(db, referrerContactId)) ?? null)
        : referrerText
          ? `the ${lowerFirst(referrerText.replace(/^the\s+/i, ""))}`
          : null;

    referredContactId = upsertContact(db, {
      facilityId: f.id,
      orgId,
      fullName: ref.askForName,
      title: ref.askForTitle,
      targetRole: ref.askForTitle ?? "Referred contact",
      roleCategory: guessRoleCategory(ref.askForTitle),
      provenance: "call",
      referredByContactId: referrerContactId,
      referredByText: referrerText,
      referralActivityId: activityId,
    });
    const evId = addEvidence(db, {
      subjectType: "contact",
      subjectId: referredContactId,
      field: ref.askForName ? "contact_name" : "target_role",
      claim: referrerDisplay ? `Named by ${referrerDisplay} on a call ${callDate}` : `Named on a call ${callDate}`,
      value: ref.askForName ?? ref.askForTitle,
      status: "call_confirmed",
      quote: ref.reason,
      observedAt: occurredAt,
      provenance: "call",
    });
    db.prepare(`UPDATE contacts SET evidence_id = COALESCE(evidence_id, ?) WHERE id = ?`).run(evId, referredContactId);

    const sourceDate = isoDate(occurred);
    if (ref.askForPhone) {
      const directId = upsertPhone(db, { raw: ref.askForPhone, kind: "direct", facilityId: f.id, orgId, provenance: "call", sourceDate });
      if (!directId) throw badRequest("The direct line isn't a valid phone number");
      const pEv = addEvidence(db, {
        subjectType: "phone",
        subjectId: directId,
        field: "phone",
        claim: `Direct line for ${askFor} given on a call ${callDate}`,
        value: parsePhone(ref.askForPhone)?.e164 ?? ref.askForPhone,
        status: "call_confirmed",
        observedAt: occurredAt,
        provenance: "call",
      });
      const label = "Direct line (from referral)";
      const rid = upsertRoute(db, {
        facilityId: f.id,
        contactId: referredContactId,
        phoneId: directId,
        routeType: "direct_line",
        label,
        provenance: "call",
        evidenceId: pEv,
        sourceDate,
      });
      reviveWrongPersonRoute(db, rid, activityId, label, now);
    } else if (phone) {
      const via = phone.kind === "direct" || phone.kind === "mobile" ? `Via ${phone.display}` : "Switchboard";
      const label = `${via} — ask for ${ref.askForName ?? ref.askForTitle}`;
      const rid = upsertRoute(db, {
        facilityId: f.id,
        contactId: referredContactId,
        phoneId: phone.id,
        routeType: "referral",
        label,
        provenance: "call",
        evidenceId: evId,
        sourceDate,
      });
      reviveWrongPersonRoute(db, rid, activityId, label, now);
    }

    referralId = newId("ref");
    db.prepare(
      `INSERT INTO referrals (id, activity_id, facility_id, referrer_contact_id, referrer_text, referred_contact_id, ask_for, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(referralId, activityId, f.id, referrerContactId, referrerText, referredContactId, askFor, ref.reason, occurredAt);
  }

  /* ---------- the follow-up being worked ---------- */
  const ts = nowIso(now);
  const completeOne = (id: string): boolean => {
    const r = reached
      ? db
          .prepare(
            `UPDATE follow_ups SET status = 'done', attempts = attempts + 1, last_attempt_at = ?, completed_activity_id = ?, completed_at = ?, updated_at = ?
             WHERE id = ? AND status = 'open'`,
          )
          .run(occurredAt, activityId, occurredAt, ts, id)
      : db.prepare(`UPDATE follow_ups SET attempts = attempts + 1, last_attempt_at = ?, updated_at = ? WHERE id = ? AND status = 'open'`).run(occurredAt, ts, id);
    return r.changes > 0;
  };
  if (completesId) {
    if (!completeOne(completesId)) completesId = null;
  } else {
    // Safety net: a due callback for the same contact (or for nobody in particular) is the one being worked.
    const due = db
      .prepare(
        `SELECT id, contact_id FROM follow_ups WHERE facility_id = ? AND status = 'open' AND kind = 'callback' AND due_at <= ?
         ORDER BY due_at, id`,
      )
      .all(f.id, occurredAt) as { id: string; contact_id: string | null }[];
    const hit = due.find((d) => d.contact_id === null || (contact && d.contact_id === contact.id));
    if (hit && completeOne(hit.id)) completesId = hit.id;
  }
  if (completesId) db.prepare(`UPDATE call_activities SET completed_follow_up_id = ? WHERE id = ?`).run(completesId, activityId);

  /* ---------- new follow-up ---------- */
  let followUpId: string | null = null;
  if (req.followUp) {
    const fu = req.followUp;
    const mode = fu.contact ?? (referredContactId ? "referred" : "current");
    const fuContactId = mode === "referred" ? referredContactId : mode === "current" ? (contact?.id ?? null) : null;
    const fuContact = fuContactId ? loadContact(db, fuContactId) : null;
    const dueAt = zonedLocalToUtc(fu.dueLocal, fu.timezone).toISOString();
    const action =
      fu.action ??
      (fu.kind === "callback"
        ? `Call back ${contactLabel(fuContact) ?? f.name}`
        : fu.kind === "email"
          ? `Email ${contactLabel(fuContact) ?? f.name}`
          : `Follow up with ${contactLabel(fuContact) ?? f.name}`);
    // The referral is context for this follow-up unless it is about a different, known person.
    const fuReferralId = referralId && (!fuContactId || fuContactId === referredContactId) ? referralId : null;
    followUpId = newId("fu");
    db.prepare(
      `INSERT INTO follow_ups (id, activity_id, facility_id, contact_id, referral_id, kind, due_at, due_timezone, due_local, window_note, owner,
         action, status, attempts, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?, ?)`,
    ).run(
      followUpId,
      activityId,
      f.id,
      fuContactId,
      fuReferralId,
      fu.kind,
      dueAt,
      fu.timezone,
      fu.dueLocal,
      fu.windowNote,
      fu.owner ?? sdrName(),
      action,
      occurredAt,
      ts,
    );
  }

  /* ---------- meeting → handoff draft ---------- */
  let handoffId: string | null = null;
  if (hasMeeting && req.meeting) {
    handoffId = insertHandoff(db, newId("ho"), {
      activityId,
      facilityId: f.id,
      contactId: contact?.id ?? null,
      dialedPhone: phone
        ? { display: phone.display, extension: phone.extension }
        : req.dialedNumber
          ? { display: dialedDisplay(req.dialedNumber, null) ?? req.dialedNumber, extension: null }
          : null,
      meeting: req.meeting,
      callNotes: req.notes,
      learned: req.learned,
      answeredBy,
      completedFollowUpId: completesId,
      now,
    });
  }

  /* ---------- lead status ---------- */
  const nextStatus = nextLeadStatus(f.lead_status, req.outcome, reached);
  if (nextStatus !== f.lead_status) db.prepare(`UPDATE facilities SET lead_status = ?, updated_at = ? WHERE id = ?`).run(nextStatus, ts, f.id);

  /* ---------- account do-not-contact ---------- */
  if (req.doNotContact) {
    let dncOrg = f.operator_org_id ?? f.brand_org_id;
    if (!dncOrg) {
      dncOrg = upsertOrganization(db, { name: f.name, provenance: "call" });
      db.prepare(`UPDATE facilities SET operator_org_id = ?, updated_at = ? WHERE id = ? AND operator_org_id IS NULL`).run(dncOrg, ts, f.id);
    }
    db.prepare(`UPDATE organizations SET dnc = 1, dnc_reason = ?, dnc_at = ?, updated_at = ? WHERE id = ?`).run(
      req.doNotContact.reason ?? `Asked not to be contacted on a call ${callDate}`,
      occurredAt,
      ts,
      dncOrg,
    );
    audit(db, "organization", dncOrg, "dnc", { dnc: true, activityId });
  }

  /* ---------- call block progress ---------- */
  if (req.callBlockId) {
    db.prepare(
      `INSERT INTO call_block_items (block_id, facility_id, state, updated_at) VALUES (?, ?, 'done', ?)
       ON CONFLICT(block_id, facility_id) DO UPDATE SET state = 'done', updated_at = excluded.updated_at`,
    ).run(req.callBlockId, f.id, ts);
    db.prepare(`UPDATE call_blocks SET updated_at = ? WHERE id = ?`).run(ts, req.callBlockId);
  }

  audit(db, "call_activity", activityId, "save", {
    facilityId: f.id,
    outcome: req.outcome,
    referral: !!ref,
    followUpId,
    handoffId,
    wrongPerson: req.wrongPerson,
    numberDisconnected: req.numberDisconnected,
    dnc: !!req.doNotContact,
  });

  return {
    activityId,
    createdContactId: referredContactId,
    followUpId,
    handoffId,
    duplicate: false,
    scopeCampaignId: blockCampaign !== undefined ? blockCampaign : (campaignId ?? null),
  };
}

function nextLeadStatus(cur: LeadStatus, outcome: CallOutcome, reached: boolean): LeadStatus {
  if (outcome === "meeting_booked") return "meeting_booked";
  if (outcome === "disqualified") return "disqualified";
  const cand: LeadStatus = reached ? "engaged" : "attempted";
  return LEAD_RANK[cand] > LEAD_RANK[cur] ? cand : cur;
}

/** The number as the rep sees it, "(510) 555-0101 x12"; free text is kept if it is not a NANP number. */
function dialedDisplay(raw: string | null, phone: PhoneRowLite | null): string | null {
  const withExt = (display: string, ext: string | null) => (ext ? `${display} x${ext}` : display);
  if (raw) {
    const p = parsePhone(raw);
    // The dialer sends the bare E.164; the extension belongs to the dialed phone row.
    return p ? withExt(p.display, p.extension ?? (phone && phone.e164 === p.e164 ? phone.extension : null)) : raw;
  }
  return phone ? withExt(phone.display, phone.extension) : null;
}

/**
 * A new call-confirmed referral to a contact on a number where that pairing was earlier retired as wrong-person
 * ("no packaging manager here") brings the pairing back: the newer call wins. Routes retired because the number is
 * disconnected stay retired, and a wrong-person correction made in this same save is not undone.
 */
function reviveWrongPersonRoute(db: DB, routeId: string, activityId: string, label: string, now: Date): void {
  db.prepare(
    `UPDATE contact_routes SET status = 'active', retired_reason = NULL, retired_at = NULL, retired_activity_id = NULL, label = ?, updated_at = ?
     WHERE id = ? AND status = 'retired' AND retired_reason = 'wrong_person' AND COALESCE(retired_activity_id, '') <> ?`,
  ).run(label, nowIso(now), routeId, activityId);
}

function loadContact(db: DB, id: string): ContactRow | null {
  return (db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(id) as ContactRow | undefined) ?? null;
}

/** A contact of this site: of the facility, of a record linked to it as the same site, or of its organizations. */
function belongs(c: ContactRow, facilityId: string | string[], orgIds: string[]): boolean {
  const site = Array.isArray(facilityId) ? facilityId : [facilityId];
  if (c.facility_id) return site.includes(c.facility_id);
  return !!c.org_id && orgIds.includes(c.org_id);
}
