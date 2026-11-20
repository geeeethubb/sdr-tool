/**
 * Salesforce-ready handoff for a booked meeting. Only known fields are filled; unknown fields stay "" and are
 * never guessed. The rep edits the draft, then copies it or exports CSV.
 */
import { z } from "zod";
import type { DB } from "../db";
import { parseJson } from "../db";
import type { HandoffView, UpdateHandoffRequest } from "../api-types";
import type { HandoffFields } from "../types";
import { HANDOFF_FIELD_LABELS } from "../types";
import { notFound } from "../http";
import { nowIso } from "../util/ids";
import { toCsv } from "../util/text";
import { isValidTimeZone, isoDate } from "../util/time";
import { LEAD_SOURCE, fmtMonthDay, guessRoleCategory, isValidLocalDateTime, outcomeLabel, parseWith, sdrName } from "./common";
import { canonicalOf, contactDisplayName, effectiveResultStatus, evidenceByIds, siteGroupIds } from "../read";
import { packingCaveat } from "../callprep";
import { NOT_CONFIRMED_ON_CALL } from "../client/vocabulary";
import { STEP_EQUIV } from "../questions";
import { EvidenceJudge } from "../review/evidence";
import type { CallOutcome } from "../types";

export const HANDOFF_KEYS = Object.keys(HANDOFF_FIELD_LABELS) as (keyof HandoffFields)[];

export function blankHandoffFields(): HandoffFields {
  return Object.fromEntries(HANDOFF_KEYS.map((k) => [k, ""])) as unknown as HandoffFields;
}

/** Coerce stored JSON into HandoffFields (unknown keys dropped, missing keys blank). */
export function normalizeFields(raw: unknown): HandoffFields {
  const out = blankHandoffFields();
  if (raw && typeof raw === "object") {
    for (const k of HANDOFF_KEYS) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === "string") out[k] = v;
      else if (typeof v === "number") out[k] = String(v);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Draft creation (called inside the save-call transaction)            */
/* ------------------------------------------------------------------ */

export interface HandoffDraftInput {
  activityId: string;
  facilityId: string;
  contactId: string | null;
  dialedPhone: { display: string; extension: string | null } | null;
  meeting: { startLocal: string; timezone: string; territoryRep?: string | null; automationInterest?: string | null; notes?: string | null };
  callNotes: string | null;
  learned: string | null;
  /** "Who answered" on the meeting call (a name, a role, or "Name (role)"): the contact when no contact row was called. */
  answeredBy?: string | null;
  /** The due follow-up this call completed: its earlier call's notes and referral go into the draft notes (K43). */
  completedFollowUpId?: string | null;
  now: Date;
}

/** Longest a handoff field may be (the editor's limit). Notes have their own, larger limit: HANDOFF_NOTES_MAX. */
export const HANDOFF_FIELD_MAX = 4000;

/**
 * Longest the Notes field may be. The draft keeps the call's Notes and What you learned in full (the call form takes up
 * to 8,000 characters of each) and adds the earlier call's context, so the editor accepts at least that much: the rep's
 * own notes are never cut to fit a field.
 */
export const HANDOFF_NOTES_MAX = 20_000;

/**
 * Fields the editor shows as multi-line text areas (the same keys as MULTILINE_KEYS in components/handoff/fields.ts;
 * tests/calls-handoffs-preserve.test.ts keeps the two in step). An edit keeps their line breaks; single-line fields
 * are collapsed to one line.
 */
export const HANDOFF_MULTILINE_KEYS: ReadonlySet<keyof HandoffFields> = new Set<keyof HandoffFields>([
  "nextStep",
  "researchToVerify",
  "automationInterest",
  "confirmedLines",
  "confirmedShifts",
  "confirmedStaffing",
  "painPoints",
  "obstacles",
  "notes",
]);

/** Split "Who answered" into a name and a role: "Maria (receptionist)", "Plant manager", "Maria Lopez". */
export function answeredByParts(text: string | null | undefined): { name: string; title: string } {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return { name: "", title: "" };
  const m = t.match(/^(.+?)\s*[(,–—-]\s*([^()]+?)\)?$/);
  if (m && guessRoleCategory(m[2]) !== "other") return { name: m[1].trim(), title: m[2].trim() };
  // A recognizable role ("Plant manager", "the receptionist") is a title, not a person's name.
  if (guessRoleCategory(t) !== "other" || /^(?:the|a|an)\s/i.test(t) || /^[a-z]/.test(t)) return { name: "", title: t.replace(/^(?:the|a|an)\s+/i, "").replace(/^./, (c) => c.toUpperCase()) };
  return { name: t, title: "" };
}

const CONFIRMED = new Set(["rep_confirmed", "call_confirmed"]);

/** Build the draft fields from stored records only. */
export function buildHandoffFields(db: DB, i: HandoffDraftInput): HandoffFields {
  const f = db
    .prepare(
      `SELECT f.*, op.name AS operator_name, op.website AS operator_website, br.name AS brand_name,
              COALESCE(f.account_owner, op.account_owner, br.account_owner) AS eff_owner
       FROM facilities f
       LEFT JOIN organizations op ON op.id = f.operator_org_id
       LEFT JOIN organizations br ON br.id = f.brand_org_id
       WHERE f.id = ?`,
    )
    .get(i.facilityId) as Record<string, string | null> | undefined;
  if (!f) throw notFound("Facility");
  const c = i.contactId
    ? (db.prepare(`SELECT full_name, title, target_role, email, name_status, suggested_name FROM contacts WHERE id = ?`).get(i.contactId) as
        | { full_name: string | null; title: string | null; target_role: string | null; email: string | null; name_status: string | null; suggested_name: string | null }
        | undefined)
    : undefined;
  // Who agreed to the meeting: the contact row called (its reviewed name, else its role), else "Who answered".
  let contactName = c ? (contactDisplayName(c) ?? "") : "";
  let contactTitle = c ? (c.title ?? c.target_role ?? "") : "";
  if (!contactName && !contactTitle) {
    const answered = answeredByParts(i.answeredBy);
    contactName = answered.name;
    contactTitle = answered.title;
  }

  const tags = db
    .prepare(`SELECT kind, value, status FROM facility_tags WHERE facility_id = ? ORDER BY created_at, kind, value`)
    .all(i.facilityId) as { kind: string; value: string; status: string }[];
  const confirmedLines = tags
    .filter((t) => CONFIRMED.has(t.status) && (t.kind === "work_step" || t.kind === "process" || t.kind === "pack_format"))
    .map((t) => t.value);
  const confirmedEvidence = (field: string): string =>
    (
      db
        .prepare(
          `SELECT COALESCE(value, claim) AS v FROM evidence
           WHERE subject_type = 'facility' AND subject_id = ? AND field = ? AND status IN ('rep_confirmed','call_confirmed')
           ORDER BY observed_at DESC`,
        )
        .all(i.facilityId, field) as { v: string }[]
    )
      .map((r) => r.v)
      .join("; ");

  const phone = i.dialedPhone ? (i.dialedPhone.extension ? `${i.dialedPhone.display} x${i.dialedPhone.extension}` : i.dialedPhone.display) : "";
  // The meeting's own note is the agreed next step (its own field, decision 12); the call's notes stay in Notes, with
  // the earlier call that set up this callback after them.
  const nextStep = (i.meeting.notes ?? "").trim();
  const callNotes = [...new Set([i.callNotes, i.learned].map((x) => (x ?? "").trim()).filter(Boolean))].join(" · ");
  const earlier = earlierContext(db, i.completedFollowUpId ?? null, (f.timezone as string | null) ?? null);

  return {
    ...blankHandoffFields(),
    accountName: (f.operator_name ?? f.display_name ?? f.name ?? "") as string,
    siteName: (f.display_name ?? f.name ?? "") as string,
    siteAddress: (f.address_line ?? "") as string,
    siteCity: (f.city ?? "") as string,
    siteState: (f.state ?? "") as string,
    siteZip: (f.zip ?? "") as string,
    website: (f.website ?? f.operator_website ?? "") as string,
    contactName,
    contactTitle,
    // The number the meeting was booked on (a company line or switchboard when no person's line was called).
    contactPhone: phone,
    contactEmail: c?.email ?? "",
    meetingStart: i.meeting.startLocal,
    meetingTimeZone: i.meeting.timezone,
    territoryRep: (i.meeting.territoryRep ?? "").trim() || (f.eff_owner ?? ""),
    automationInterest: (i.meeting.automationInterest ?? "").trim(),
    confirmedLines: [...confirmedLines, confirmedEvidence("lines")].filter(Boolean).join(", "),
    confirmedShifts: confirmedEvidence("shifts"),
    confirmedStaffing: confirmedEvidence("staffing"),
    painPoints: "",
    obstacles: "",
    notes: withEarlier(callNotes, earlier),
    leadSource: LEAD_SOURCE,
    sdrOwner: sdrName(),
    // The meeting note in full (the call form already keeps it within HANDOFF_FIELD_MAX); never cut here.
    nextStep,
    researchToVerify: researchToVerifyFor(db, i.facilityId).slice(0, HANDOFF_FIELD_MAX),
  };
}

const NOTES_SEP = " · ";

/**
 * The call's notes in full, then the earlier call's context. The rep's own notes are never cut. The earlier context
 * fills only the room left within the 4,000-character limit (BP9), cut with "…" when it does not fit; when the notes
 * leave no room, its heading is still kept ("Earlier: Nov 19 · Front desk — …") so the reader can see an earlier call
 * was left out (its notes stay in the call history).
 */
function withEarlier(notes: string, earlier: EarlierContext | null): string {
  if (!earlier) return notes;
  const room = notes ? HANDOFF_FIELD_MAX - notes.length - NOTES_SEP.length : HANDOFF_FIELD_MAX;
  const full = `${earlier.head}${earlier.detail}`;
  let ctx: string;
  if (full.length <= room || !earlier.detail) ctx = full;
  else {
    const marker = `${earlier.head} — …`;
    ctx = room > marker.length ? `${full.slice(0, room - 1)}…` : marker;
  }
  return notes ? `${notes}${NOTES_SEP}${ctx}` : ctx;
}

/** The earlier call: its heading ("Earlier: Nov 19 · Front desk") and what was said and referred (" — …"). */
interface EarlierContext {
  head: string;
  detail: string;
}

/**
 * "Earlier: Nov 19 · Gatekeeper — Dana runs kitting; call Thursday (referred by the front desk to Dana)": the call
 * that set up the follow-up this meeting call completed, from stored records only. Null when there is none.
 */
function earlierContext(db: DB, followUpId: string | null, tz: string | null): EarlierContext | null {
  if (!followUpId) return null;
  const r = db
    .prepare(
      `SELECT a.occurred_at, a.outcome, a.answered_by, a.notes, a.learned, fu.due_timezone,
              rf.referrer_text, rc.full_name AS referrer_name, rf.ask_for
       FROM follow_ups fu
       JOIN call_activities a ON a.id = fu.activity_id
       LEFT JOIN referrals rf ON rf.id = fu.referral_id
       LEFT JOIN contacts rc ON rc.id = rf.referrer_contact_id
       WHERE fu.id = ?`,
    )
    .get(followUpId) as
    | {
        occurred_at: string;
        outcome: CallOutcome;
        answered_by: string | null;
        notes: string | null;
        learned: string | null;
        due_timezone: string | null;
        referrer_text: string | null;
        referrer_name: string | null;
        ask_for: string | null;
      }
    | undefined;
  if (!r) return null;
  const who = r.answered_by?.trim() || outcomeLabel(r.outcome);
  const said = [r.notes, r.learned].map((x) => (x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" · ");
  const referrer = (r.referrer_name ?? r.referrer_text ?? "").trim();
  const referral = r.ask_for?.trim() ? ` (referred${referrer ? ` by ${referrer}` : ""} to ${r.ask_for.trim()})` : "";
  const day = fmtMonthDay(r.occurred_at, tz || r.due_timezone || "America/Los_Angeles");
  return { head: `Earlier: ${day} · ${who}`, detail: `${said ? ` — ${said}` : ""}${referral}` };
}

const STEP_FIELDS = new Set(["process", "work_step", "pack_format"]);
const CONFIRMED_ON_CALL = new Set(["rep_confirmed", "call_confirmed"]);

/** "Bagging?" / "Manual case packing?" → "bagging" / "case packing". */
function stepWord(v: string): string {
  return v.trim().toLowerCase().replace(/\?+$/, "").replace(/^manual\s+/, "").trim();
}

function yearOf(publishedAt: string | null | undefined): number | null {
  const m = /^(\d{4})/.exec(publishedAt ?? "");
  return m ? Number(m[1]) : null;
}

function listWords(xs: string[]): string {
  return xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : (xs[0] ?? "");
}

/**
 * "Not confirmed on a call: Baking and mixing (documented at the site, 2022); Packing method unconfirmed (bagging,
 * case packing)." The research the meeting rests on that nobody has confirmed on a call (C29, K42): the shared work
 * steps of the facility's (and its site's) eligible matches with their scope and document year, and the steps the
 * research left unconfirmed — the same caveat source as the fit line (callprep.packingCaveat) — minus anything a rep
 * or a call has confirmed. "" when nothing is left to verify.
 */
export function researchToVerifyFor(db: DB, facilityId: string): string {
  const canon = canonicalOf(db, [facilityId]).get(facilityId) ?? facilityId;
  const group = [...new Set([facilityId, ...siteGroupIds(db, canon)])];
  const ph = group.map(() => "?").join(",");
  const tags = db.prepare(`SELECT value, status, kind FROM facility_tags WHERE facility_id IN (${ph})`).all(...group) as { value: string; status: string; kind: string }[];
  const confirmed = new Set<string>();
  for (const t of tags) {
    if (!CONFIRMED_ON_CALL.has(t.status)) continue;
    const v = t.value.toLowerCase().trim();
    confirmed.add(v);
    if (STEP_EQUIV[v]) confirmed.add(STEP_EQUIV[v]);
    for (const [fmt, step] of Object.entries(STEP_EQUIV)) if (step === v) confirmed.add(fmt);
  }
  const isConfirmed = (v: string) => confirmed.has(v) || (!!STEP_EQUIV[v] && confirmed.has(STEP_EQUIV[v]));

  const rows = db
    .prepare(
      `SELECT r.evidence_ids_json, r.unconfirmed_json, r.review_status, f.review_status AS f_status, f.review_reasons_json AS f_reasons
       FROM search_results r JOIN facilities f ON f.id = r.facility_id JOIN saved_searches s ON s.id = r.saved_search_id
       WHERE r.facility_id IN (${ph}) ORDER BY s.created_at, s.id, r.rank`,
    )
    .all(...group) as { evidence_ids_json: string | null; unconfirmed_json: string | null; review_status: string | null; f_status: string | null; f_reasons: string | null }[];
  const judge = new EvidenceJudge(db);
  const documented = new Map<string, string[]>(); // "documented at the site, 2022" -> steps
  const seen = new Set<string>();
  const unconfirmed: string[] = [];
  const addUnconfirmed = (raw: string) => {
    const v = stepWord(raw);
    if (v && !isConfirmed(v) && !unconfirmed.includes(v)) unconfirmed.push(v);
  };
  for (const r of rows) {
    const status = effectiveResultStatus(r.review_status, r.f_status, r.f_reasons);
    if (status !== "eligible" && status !== "linked") continue;
    for (const e of evidenceByIds(db, parseJson<string[]>(r.evidence_ids_json ?? "[]", []))) {
      if (!STEP_FIELDS.has(e.field) || !e.value?.trim() || judge.acceptanceOf(e.id) !== "accepted") continue;
      if (CONFIRMED_ON_CALL.has(e.status)) continue;
      const v = e.value.toLowerCase().trim();
      if (isConfirmed(v) || seen.has(STEP_EQUIV[v] ?? v)) continue;
      seen.add(STEP_EQUIV[v] ?? v);
      const where = e.scope === "company" ? "stated company-wide" : "documented at the site";
      const year = yearOf(e.source?.publishedAt);
      const key = `${where}, ${year ?? "undated"}`;
      documented.set(key, [...(documented.get(key) ?? []), v]);
    }
    for (const u of parseJson<string[]>(r.unconfirmed_json ?? "[]", [])) addUnconfirmed(u);
  }
  for (const t of tags) if (t.status === "hypothesis" && STEP_FIELDS.has(t.kind)) addUnconfirmed(t.value);

  const parts: string[] = [];
  for (const [key, steps] of documented) {
    const what = listWords(steps);
    parts.push(`${what.charAt(0).toUpperCase()}${what.slice(1)} (${key})`);
  }
  if (unconfirmed.length) {
    const caveat = packingCaveat(unconfirmed);
    parts.push(caveat ? `${caveat} (${unconfirmed.join(", ")})` : `Unconfirmed: ${unconfirmed.join(", ")}`);
  }
  return parts.length ? `${NOT_CONFIRMED_ON_CALL} ${parts.join("; ")}.` : "";
}

export function insertHandoff(db: DB, id: string, i: HandoffDraftInput): string {
  const fields = buildHandoffFields(db, i);
  const ts = nowIso(i.now);
  db.prepare(
    `INSERT INTO handoffs (id, activity_id, facility_id, contact_id, fields_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`,
  ).run(id, i.activityId, i.facilityId, i.contactId, JSON.stringify(fields), ts, ts);
  return id;
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

interface HandoffRow {
  id: string;
  activity_id: string;
  facility_id: string;
  facility_name: string;
  fields_json: string;
  status: HandoffView["status"];
  created_at: string;
  updated_at: string;
}

const SELECT = `SELECT h.*, COALESCE(f.display_name, f.name) AS facility_name FROM handoffs h JOIN facilities f ON f.id = h.facility_id`;

function toView(r: HandoffRow): HandoffView {
  const fields = normalizeFields(parseJson<unknown>(r.fields_json, {}));
  return {
    id: r.id,
    activityId: r.activity_id,
    facilityId: r.facility_id,
    facilityName: r.facility_name,
    status: r.status,
    fields,
    copyText: handoffCopyText(fields),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listHandoffs(db: DB): HandoffView[] {
  return (db.prepare(`${SELECT} ORDER BY h.created_at DESC, h.id DESC`).all() as HandoffRow[]).map(toView);
}

export function getHandoff(db: DB, id: string): HandoffView | null {
  const r = db.prepare(`${SELECT} WHERE h.id = ?`).get(id) as HandoffRow | undefined;
  return r ? toView(r) : null;
}

/** "Label: value" lines in HANDOFF_FIELD_LABELS order; blank fields stay blank. */
export function handoffCopyText(fields: HandoffFields): string {
  return HANDOFF_KEYS.map((k) => `${HANDOFF_FIELD_LABELS[k]}: ${(fields[k] ?? "").replace(/\s*\r?\n\s*/g, " / ").trim()}`.trimEnd()).join("\n");
}

/* ------------------------------------------------------------------ */
/* Editing                                                             */
/* ------------------------------------------------------------------ */

const fieldText = z.string().max(HANDOFF_FIELD_MAX, "Keep each field under 4,000 characters");
/** Notes take what the draft can hold (HANDOFF_NOTES_MAX), so a long draft note can be edited without cutting it. */
const notesText = z.string().max(HANDOFF_NOTES_MAX, "Keep notes under 20,000 characters");

const fieldsShape = Object.fromEntries(HANDOFF_KEYS.map((k) => [k, (k === "notes" ? notesText : fieldText).optional()])) as Record<
  keyof HandoffFields,
  z.ZodOptional<z.ZodString>
>;

/**
 * An edited value as stored. Notes are kept as typed (ends trimmed). Other multi-line fields keep their line breaks,
 * with spaces collapsed within each line. Single-line fields are collapsed to one line.
 */
function cleanFieldValue(k: keyof HandoffFields, v: string): string {
  if (k === "notes") return v.trim();
  if (HANDOFF_MULTILINE_KEYS.has(k))
    return v
      .split(/\r\n?|\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .join("\n")
      .trim();
  return v.replace(/\s+/g, " ").trim();
}

export const updateHandoffSchema = z
  .object({
    // Unknown keys are dropped (zod strips them): only HandoffFields keys are ever merged.
    fields: z.object(fieldsShape).optional(),
    status: z.enum(["draft", "reviewed", "exported"]).optional(),
  })
  .superRefine((v, ctx) => {
    const ms = v.fields?.meetingStart;
    if (ms && ms.trim() && !isValidLocalDateTime(ms.trim()))
      ctx.addIssue({ code: "custom", path: ["fields", "meetingStart"], message: "Meeting start must be a date and time (YYYY-MM-DDTHH:mm)" });
    const tz = v.fields?.meetingTimeZone;
    if (tz && tz.trim() && !isValidTimeZone(tz.trim()))
      ctx.addIssue({ code: "custom", path: ["fields", "meetingTimeZone"], message: `Unknown time zone "${tz.trim()}"` });
  });

export function updateHandoff(db: DB, id: string, body: UpdateHandoffRequest | unknown, now: Date): HandoffView {
  const req = parseWith(updateHandoffSchema, body);
  const cur = db.prepare(`SELECT fields_json, status FROM handoffs WHERE id = ?`).get(id) as { fields_json: string; status: string } | undefined;
  if (!cur) throw notFound("Handoff");
  const fields = normalizeFields(parseJson<unknown>(cur.fields_json, {}));
  for (const k of HANDOFF_KEYS) {
    const v = req.fields?.[k];
    if (typeof v === "string") fields[k] = cleanFieldValue(k, v);
  }
  db.prepare(`UPDATE handoffs SET fields_json = ?, status = ?, updated_at = ? WHERE id = ?`).run(
    JSON.stringify(fields),
    req.status ?? cur.status,
    nowIso(now),
    id,
  );
  return getHandoff(db, id)!;
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

/** Columns added by the pilot pass: appended after "Handoff ID" so every earlier column keeps its position. */
const APPENDED_KEYS: (keyof HandoffFields)[] = ["nextStep", "researchToVerify"];

/**
 * One row per handoff. Owner blank stays blank (the screen shows "Unassigned"). Every value comes from the stored
 * fields; nothing is parsed out of next-action text (the phone column is the number the meeting was booked on).
 */
export function handoffsCsv(handoffs: HandoffView[]): string {
  const base = HANDOFF_KEYS.filter((k) => !APPENDED_KEYS.includes(k));
  const headers = [...base.map((k) => HANDOFF_FIELD_LABELS[k]), "Handoff status", "Handoff ID", ...APPENDED_KEYS.map((k) => HANDOFF_FIELD_LABELS[k])];
  return toCsv(
    headers,
    handoffs.map((h) => [...base.map((k) => h.fields[k] ?? ""), h.status, h.id, ...APPENDED_KEYS.map((k) => h.fields[k] ?? "")]),
  );
}

/** text/csv attachment response (no caching). */
export function csvResponse(csv: string, fileName: string): Response {
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName.replace(/["\\\r\n]/g, "")}"`,
      "Cache-Control": "no-store",
    },
  });
}

export function csvFileName(prefix: string, now: Date): string {
  const slug = prefix
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "handoff"}-${isoDate(now)}.csv`;
}
