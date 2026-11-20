/**
 * Salesforce-ready handoff for a booked meeting. Only known fields are filled; unknown fields stay "" and are
 * never guessed. Nick edits the draft, then copies it or exports CSV.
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
import { LEAD_SOURCE, guessRoleCategory, isValidLocalDateTime, parseWith, sdrName } from "./common";
import { contactDisplayName } from "../read";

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
  now: Date;
}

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
  const notes = [i.meeting.notes, i.callNotes, i.learned].map((x) => (x ?? "").trim()).filter(Boolean);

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
    notes: [...new Set(notes)].join(" · "),
    leadSource: LEAD_SOURCE,
    sdrOwner: sdrName(),
  };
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

const fieldText = z.string().max(4000, "Keep each field under 4,000 characters");

const fieldsShape = Object.fromEntries(HANDOFF_KEYS.map((k) => [k, fieldText.optional()])) as Record<
  keyof HandoffFields,
  z.ZodOptional<typeof fieldText>
>;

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
    if (typeof v === "string") fields[k] = k === "notes" ? v.trim() : v.replace(/\s+/g, " ").trim();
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

export function handoffsCsv(handoffs: HandoffView[]): string {
  const headers = [...HANDOFF_KEYS.map((k) => HANDOFF_FIELD_LABELS[k]), "Handoff status", "Handoff ID"];
  return toCsv(
    headers,
    handoffs.map((h) => [...HANDOFF_KEYS.map((k) => h.fields[k] ?? ""), h.status, h.id]),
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
