/** Pure helpers for the Salesforce handoff editor (tested in tests/ui-handoff.test.ts). */
import type { HandoffView } from "@/lib/api-types";
import type { HandoffFields } from "@/lib/types";
import { HANDOFF_FIELD_LABELS } from "@/lib/types";
import { isValidTimeZone, zonedLocalToUtc } from "@/lib/util/time";
import { operatorIfDistinct } from "@/lib/client/format";
import { fmtDayTime } from "@/components/calls/outcome";

export type HandoffKey = keyof HandoffFields;

/** Every HandoffFields key appears exactly once, grouped the way a rep reads a Salesforce record. */
export const HANDOFF_GROUPS: { title: string; keys: HandoffKey[] }[] = [
  { title: "Account and site", keys: ["accountName", "siteName", "siteAddress", "siteCity", "siteState", "siteZip", "website"] },
  { title: "Contact", keys: ["contactName", "contactTitle", "contactPhone", "contactEmail"] },
  { title: "Meeting", keys: ["meetingStart", "meetingTimeZone", "territoryRep"] },
  {
    title: "Confirmed on the call",
    keys: ["automationInterest", "confirmedLines", "confirmedShifts", "confirmedStaffing", "painPoints", "obstacles", "notes"],
  },
  { title: "Source", keys: ["leadSource", "sdrOwner"] },
];

export const ALL_HANDOFF_KEYS = Object.keys(HANDOFF_FIELD_LABELS) as HandoffKey[];

export const MULTILINE_KEYS: ReadonlySet<HandoffKey> = new Set<HandoffKey>([
  "automationInterest",
  "confirmedLines",
  "confirmedShifts",
  "confirmedStaffing",
  "painPoints",
  "obstacles",
  "notes",
]);

const LOCAL_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Input type per field. A meeting start in an unexpected format stays editable as text instead of looking blank. */
export function inputTypeFor(key: HandoffKey, value: string): string {
  switch (key) {
    case "website":
      return "url";
    case "contactEmail":
      return "email";
    case "contactPhone":
      return "tel";
    case "meetingStart":
      return !value || LOCAL_DT.test(value) ? "datetime-local" : "text";
    default:
      return "text";
  }
}

/** "Thu, Nov 19 · 10:00 AM PT" from the local start + zone; the raw value when it cannot be read; "" when unknown. */
export function meetingLabel(f: Pick<HandoffFields, "meetingStart" | "meetingTimeZone">): string {
  const start = (f.meetingStart ?? "").trim();
  if (!start) return "";
  const tz = (f.meetingTimeZone ?? "").trim();
  if (LOCAL_DT.test(start) && tz && isValidTimeZone(tz)) {
    try {
      return fmtDayTime(zonedLocalToUtc(start, tz), tz);
    } catch {
      /* fall through */
    }
  }
  const shown = start.replace(/^(\d{4}-\d{2}-\d{2})T(?=\d)/, "$1 ");
  return tz ? `${shown} (${tz})` : shown;
}

/** Fields whose value differs from the saved record (sent as the PATCH body). */
export function changedFields(saved: HandoffFields, current: HandoffFields): Partial<HandoffFields> {
  const out: Partial<HandoffFields> = {};
  for (const k of ALL_HANDOFF_KEYS) {
    if ((current[k] ?? "") !== (saved[k] ?? "")) out[k] = current[k] ?? "";
  }
  return out;
}

/** Honest label for a blank handoff field (never guessed, never a bare dash). */
export const NOT_RECORDED = "Not recorded";

/** First non-empty line of a multi-line field. */
function firstLine(v: string | null | undefined): string {
  return (v ?? "")
    .split(/\r?\n/)
    .map((x) => x.trim())
    .find(Boolean) ?? "";
}

/** What was agreed beyond the meeting itself: the first line of Automation interest, else of Notes; "" when neither. */
export function nextCommitment(f: Pick<HandoffFields, "automationInterest" | "notes">): string {
  return firstLine(f.automationInterest) || firstLine(f.notes);
}

/** "Dana Example · Fulfillment lead · (510) 555-0100" from whatever contact fields are filled; "" when none. */
export function contactSummary(f: Pick<HandoffFields, "contactName" | "contactTitle" | "contactPhone" | "contactEmail">): string {
  return [f.contactName, f.contactTitle, f.contactPhone || f.contactEmail].map((x) => (x ?? "").trim()).filter(Boolean).join(" · ");
}

/**
 * The lines a territory rep reads first on a handoff, in order: the next commitment, who agreed to it, when the
 * meeting is, and who owns it. A blank value is null and renders as "Not recorded".
 */
export function handoffSummary(f: HandoffFields): { key: "commitment" | "contact" | "meeting" | "owner"; label: string; value: string | null }[] {
  const v = (s: string) => (s.trim() ? s.trim() : null);
  return [
    { key: "commitment", label: "Next commitment", value: v(nextCommitment(f)) },
    { key: "contact", label: "Contact", value: v(contactSummary(f)) },
    { key: "meeting", label: "Meeting", value: v(meetingLabel(f)) },
    { key: "owner", label: "Owner", value: v(f.territoryRep ?? "") },
  ];
}

/** Account line under the facility link, unless it only repeats the start of the name ("Acme — Oakland site" / "Acme"). */
export function accountSubline(h: Pick<HandoffView, "facilityName"> & { fields: Pick<HandoffFields, "accountName"> }): string | null {
  return operatorIfDistinct(h.facilityName, h.fields.accountName);
}
