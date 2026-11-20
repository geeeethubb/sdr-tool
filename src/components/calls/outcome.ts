/**
 * Pure outcome-form logic (no React): the draft shape, which fields an outcome reveals, validation,
 * the SaveCallRequest payload and the confirmation text. Tested in tests/ui-outcome.test.ts.
 */
import type { QueueItem, SaveCallRequest, SaveCallResponse } from "@/lib/api-types";
import type { CallOutcome } from "@/lib/types";
import { CALL_OUTCOMES } from "@/lib/types";
import { parsePhone } from "@/lib/util/phone";
import { isValidTimeZone, utcToZonedLocal, zonedLocalToUtc } from "@/lib/util/time";
import { documentedZone } from "@/components/facility/facilityModel";

export type WrongNumberKind = "wrong_person" | "disconnected" | "unsure";

export interface OutcomeDraft {
  outcome: CallOutcome | null;
  answeredBy: string;
  notes: string;
  learned: string;
  /** "+ Referral" toggle on gatekeeper / live conversation / callback agreed (Referral itself always has one). */
  referralOn: boolean;
  askForName: string;
  askForTitle: string;
  referrerName: string;
  referrerRole: string;
  askForPhone: string;
  /** "Add callback" toggle (Callback agreed always has one). */
  callbackOn: boolean;
  cbDate: string; // YYYY-MM-DD
  cbTime: string; // HH:mm
  cbTimezone: string; // IANA
  cbWindow: string; // "after 10"
  /** Agreed action; "" means use the default ("Call back <ask-for>"). */
  cbAction: string;
  cbWho: "referred" | "current";
  wrongKind: WrongNumberKind | null;
  mtgDate: string;
  mtgTime: string;
  mtgTimezone: string;
  mtgRep: string;
  mtgInterest: string;
  mtgNotes: string;
  dqReason: string;
  dnc: boolean;
  dncReason: string;
}

/**
 * The default zone for a callback or meeting: the zone the route's own label documents ("signature block: Cambridge, ON —
 * Eastern time"), otherwise the site's zone. The rep can still pick another zone in the form.
 */
export function defaultCallbackZone(item: Pick<QueueItem, "timezone" | "route">): string {
  return documentedZone(item.route?.label) ?? item.timezone;
}

export function emptyDraft(timezone: string): OutcomeDraft {
  return {
    outcome: null,
    answeredBy: "",
    notes: "",
    learned: "",
    referralOn: false,
    askForName: "",
    askForTitle: "",
    referrerName: "",
    referrerRole: "",
    askForPhone: "",
    callbackOn: false,
    cbDate: "",
    cbTime: "",
    cbTimezone: timezone,
    cbWindow: "",
    cbAction: "",
    cbWho: "referred",
    wrongKind: null,
    mtgDate: "",
    mtgTime: "",
    mtgTimezone: timezone,
    mtgRep: "",
    mtgInterest: "",
    mtgNotes: "",
    dqReason: "",
    dnc: false,
    dncReason: "",
  };
}

/** True when the draft differs from a fresh one (used to decide whether to keep/discard a draft). */
export function isDirty(d: OutcomeDraft, timezone: string): boolean {
  const e = emptyDraft(timezone);
  return (Object.keys(e) as (keyof OutcomeDraft)[]).some((k) => d[k] !== e[k]);
}

/** Outcomes that can carry a "+ Referral" toggle. */
export const REFERRAL_TOGGLE_OUTCOMES: readonly CallOutcome[] = ["gatekeeper", "live_conversation", "callback_agreed"];

export function reachedPerson(o: CallOutcome | null): boolean {
  return !!o && !!CALL_OUTCOMES.find((x) => x.value === o)?.reachedPerson;
}

export function referralActive(d: Pick<OutcomeDraft, "outcome" | "referralOn">): boolean {
  if (d.outcome === "referral") return true;
  return d.referralOn && !!d.outcome && REFERRAL_TOGGLE_OUTCOMES.includes(d.outcome);
}

/** "Add callback" is offered on every outcome that reached a person, except a disqualification. */
export function callbackAvailable(o: CallOutcome | null): boolean {
  return reachedPerson(o) && o !== "disqualified";
}

export function callbackRequired(o: CallOutcome | null): boolean {
  return o === "callback_agreed";
}

export function callbackActive(d: Pick<OutcomeDraft, "outcome" | "callbackOn">): boolean {
  return callbackRequired(d.outcome) || (d.callbackOn && callbackAvailable(d.outcome));
}

/** Nobody answered on these, so "Who answered" and "What you learned" stay hidden. */
export function showsConversationFields(o: CallOutcome | null): boolean {
  return o !== "no_answer" && o !== "voicemail";
}

const t = (s: string | null | undefined): string | null => {
  const v = (s ?? "").trim();
  return v ? v : null;
};

/** Whom the callback is for, in words: the referred person when there is a referral, else the current contact. */
export function askForText(d: OutcomeDraft, item: Pick<QueueItem, "contact">): string | null {
  if (referralActive(d) && d.cbWho === "referred") {
    const name = t(d.askForName);
    if (name) return name;
    const title = t(d.askForTitle);
    if (title) return `the ${title}`;
  }
  if (item.contact.name) return item.contact.name;
  if (item.contact.targetRole) return `the ${item.contact.targetRole}`;
  return null;
}

export function defaultCallbackAction(d: OutcomeDraft, item: Pick<QueueItem, "contact">): string {
  const who = askForText(d, item);
  return who ? `Call back ${who}` : "Call back";
}

export type DraftErrorKey =
  | "outcome"
  | "referral"
  | "askForPhone"
  | "cbDate"
  | "cbTime"
  | "cbTimezone"
  | "wrongKind"
  | "mtgDate"
  | "mtgTime"
  | "mtgTimezone";
export type DraftErrors = Partial<Record<DraftErrorKey, string>>;

/** Order in which the form focuses the first invalid field. */
export const ERROR_ORDER: DraftErrorKey[] = [
  "outcome",
  "wrongKind",
  "referral",
  "askForPhone",
  "cbDate",
  "cbTime",
  "cbTimezone",
  "mtgDate",
  "mtgTime",
  "mtgTimezone",
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function instant(date: string, time: string, tz: string): Date | null {
  if (!DATE_RE.test(date) || !TIME_RE.test(time) || !isValidTimeZone(tz)) return null;
  try {
    const d = zonedLocalToUtc(`${date}T${time}`, tz);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

export function validateDraft(d: OutcomeDraft, now: Date = new Date()): DraftErrors {
  const e: DraftErrors = {};
  if (!d.outcome) {
    e.outcome = "Choose an outcome";
    return e;
  }
  if (d.outcome === "wrong_number" && !d.wrongKind) e.wrongKind = "Choose what was wrong with the number";
  if (referralActive(d)) {
    if (!t(d.askForName) && !t(d.askForTitle)) e.referral = "Enter a name or a role to ask for";
    if (t(d.askForPhone) && !parsePhone(d.askForPhone)) e.askForPhone = "Enter a 10-digit US number";
  }
  if (callbackActive(d)) {
    if (!DATE_RE.test(d.cbDate)) e.cbDate = "Pick a date";
    if (!TIME_RE.test(d.cbTime)) e.cbTime = "Pick a time";
    if (!isValidTimeZone(d.cbTimezone)) e.cbTimezone = "Pick a time zone";
    if (!e.cbDate && !e.cbTime && !e.cbTimezone) {
      const at = instant(d.cbDate, d.cbTime, d.cbTimezone);
      if (!at) e.cbTime = "Pick a valid time";
      else if (at.getTime() <= now.getTime()) e.cbTime = "Pick a time in the future";
    }
  }
  if (d.outcome === "meeting_booked") {
    if (!DATE_RE.test(d.mtgDate)) e.mtgDate = "Pick a date";
    if (!TIME_RE.test(d.mtgTime)) e.mtgTime = "Pick a time";
    if (!isValidTimeZone(d.mtgTimezone)) e.mtgTimezone = "Pick a time zone";
  }
  return e;
}

export interface SaveContext {
  item: Pick<QueueItem, "facilityId" | "contact" | "route" | "dueFollowUp" | "campaignIds">;
  idempotencyKey: string;
  callBlockId: string | null;
  /** Campaign the workbench is scoped to (null = all campaigns). */
  campaignId: string | null;
}

/** The single POST /api/calls body for this draft. Only fields the chosen outcome reveals are sent. */
export function buildSaveCallRequest(d: OutcomeDraft, ctx: SaveContext): SaveCallRequest {
  if (!d.outcome) throw new Error("Outcome required");
  const { item } = ctx;
  const outcome = d.outcome;
  const conversation = showsConversationFields(outcome);
  const referral = referralActive(d);
  const callback = callbackActive(d);
  const campaignId = ctx.campaignId ?? (item.campaignIds.length === 1 ? item.campaignIds[0] : null);

  const req: SaveCallRequest = {
    idempotencyKey: ctx.idempotencyKey,
    facilityId: item.facilityId,
    campaignId,
    callBlockId: ctx.callBlockId,
    contactId: item.contact.id ?? item.route?.contactId ?? null,
    routeId: item.route?.routeId ?? null,
    phoneId: item.route?.phone?.id ?? null,
    dialedNumber: item.route?.phone?.e164 ?? null,
    outcome,
    answeredBy: conversation ? t(d.answeredBy) : null,
    notes: t(d.notes),
    learned: conversation ? t(d.learned) : null,
    wrongPerson: outcome === "wrong_number" && d.wrongKind === "wrong_person",
    numberDisconnected: outcome === "wrong_number" && d.wrongKind === "disconnected",
    referral: referral
      ? {
          referrerName: t(d.referrerName),
          referrerRole: t(d.referrerRole),
          askForName: t(d.askForName),
          askForTitle: t(d.askForTitle),
          askForPhone: t(d.askForPhone),
        }
      : null,
    followUp: callback
      ? {
          kind: "callback",
          dueLocal: `${d.cbDate}T${d.cbTime}`,
          timezone: d.cbTimezone,
          windowNote: t(d.cbWindow),
          action: t(d.cbAction) ?? defaultCallbackAction(d, item),
          contact: referral && d.cbWho === "referred" ? "referred" : "current",
        }
      : null,
    meeting:
      outcome === "meeting_booked"
        ? {
            startLocal: `${d.mtgDate}T${d.mtgTime}`,
            timezone: d.mtgTimezone,
            territoryRep: t(d.mtgRep),
            automationInterest: t(d.mtgInterest),
            notes: t(d.mtgNotes),
          }
        : null,
    disqualifyReason: outcome === "disqualified" ? t(d.dqReason) : null,
    doNotContact: d.dnc ? { reason: t(d.dncReason) } : null,
    completesFollowUpId: item.dueFollowUp?.id ?? null,
  };
  return req;
}

const ZONE_SHORT = /\b([PMCE])[SD]T\b/;

/** "Thu 10:00 AM PT" in the given zone. */
export function fmtWeekdayTime(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  let tz = timeZone;
  if (!isValidTimeZone(tz)) tz = "UTC";
  return new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" })
    .format(d)
    .replace(/[  ]/g, " ")
    .replace(/,/g, "")
    .replace(ZONE_SHORT, "$1T");
}

/** "Thu, Nov 19 · 10:00 AM PT" in the given zone. */
export function fmtDayTime(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" })
    .format(d)
    .replace(/[  ]/g, " ")
    .replace(ZONE_SHORT, "$1T");
  return `${day} · ${time}`;
}

/**
 * When a callback is due, by the same rule as the server's queue labels: the time alone when it falls today in its
 * zone ("10:00 AM PT"), weekday and time within six days ("Mon 10:00 AM PT"), otherwise with its date
 * ("Mon, Nov 30 · 10:00 AM PT") — so a callback a week or more out never reads as this week's weekday.
 */
export function fmtCallbackWhen(iso: string | Date, timeZone: string, now: Date = new Date()): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const ref = Number.isNaN(now.getTime()) ? new Date() : now;
  if (utcToZonedLocal(d, tz).slice(0, 10) === utcToZonedLocal(ref, tz).slice(0, 10)) {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" })
      .format(d)
      .replace(/[  ]/g, " ")
      .replace(ZONE_SHORT, "$1T");
  }
  const days = Math.abs(ref.getTime() - d.getTime()) / 86400000;
  return days < 6 ? fmtWeekdayTime(d, tz) : fmtDayTime(d, tz);
}

/**
 * Whole calendar days a callback is past due in its zone (0 when due today or later): "2 days overdue" in the banner.
 */
export function daysOverdue(iso: string, timeZone: string, now: Date = new Date()): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() >= now.getTime()) return 0;
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const day = (x: Date) => {
    const [y, m, dd] = utcToZonedLocal(x, tz).slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  return Math.max(0, Math.round((day(now) - day(d)) / 86400000));
}

/**
 * Confirmation after a save, e.g. "Saved · referral + callback Thu 10:00 AM PT". The callback's day is worded
 * relative to the saved call (fmtCallbackWhen), so next week's callback reads with its date.
 */
export function savedToast(res: Pick<SaveCallResponse, "activity" | "duplicate" | "handoffId" | "followUpId">, d?: OutcomeDraft | null, now?: Date): string {
  const a = res.activity;
  const at0 = now ?? (a.occurredAt ? new Date(a.occurredAt) : new Date());
  const ref = Number.isNaN(at0.getTime()) ? new Date() : at0;
  const parts: string[] = [];
  if (a.referral) parts.push("referral");
  if (a.followUp) {
    parts.push(`callback ${fmtCallbackWhen(a.followUp.dueAt, a.followUp.dueTimezone, ref)}`);
  } else if (res.followUpId && d && callbackActive(d)) {
    const at = instant(d.cbDate, d.cbTime, d.cbTimezone);
    parts.push(at ? `callback ${fmtCallbackWhen(at, d.cbTimezone, ref)}` : "callback");
  }
  if (a.outcome === "meeting_booked") parts.push(res.handoffId ? "meeting · handoff drafted" : "meeting booked");
  if (a.numberDisconnected) parts.push("number retired");
  else if (a.wrongPerson) parts.push("contact–number pairing retired");
  if (d?.dnc) parts.push("do not contact");
  if (!parts.length) parts.push((CALL_OUTCOMES.find((x) => x.value === a.outcome)?.label ?? a.outcome).toLowerCase());
  return `${res.duplicate ? "Already saved" : "Saved"} · ${parts.join(" + ")}`;
}

/**
 * Quick date picks for a callback, computed in the facility's zone: Today, Tomorrow, then weekdays
 * (weekends skipped after today). Returns `count` entries.
 */
export function quickDates(now: Date, timeZone: string, count = 4): { date: string; label: string }[] {
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const today = utcToZonedLocal(now, tz).slice(0, 10);
  const [y, m, d] = today.split("-").map(Number);
  const out: { date: string; label: string }[] = [];
  const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
  for (let i = 0; out.length < count && i < 14; i++) {
    const dt = new Date(Date.UTC(y, m - 1, d + i, 12));
    const dow = dt.getUTCDay();
    if (i > 0 && (dow === 0 || dow === 6)) continue;
    const date = dt.toISOString().slice(0, 10);
    const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : wd.format(dt);
    out.push({ date, label });
  }
  return out;
}

/** Common US zones for the callback / meeting selects; the facility's zone is added when missing. */
export const US_ZONES: { tz: string; label: string }[] = [
  { tz: "America/Los_Angeles", label: "Pacific (PT)" },
  { tz: "America/Denver", label: "Mountain (MT)" },
  { tz: "America/Phoenix", label: "Arizona (MST)" },
  { tz: "America/Chicago", label: "Central (CT)" },
  { tz: "America/New_York", label: "Eastern (ET)" },
  { tz: "America/Anchorage", label: "Alaska (AKT)" },
  { tz: "Pacific/Honolulu", label: "Hawaii (HT)" },
];

export function zoneOptions(...extra: (string | null | undefined)[]): { tz: string; label: string }[] {
  const out = US_ZONES.slice();
  for (const z of extra) {
    if (z && isValidTimeZone(z) && !out.some((o) => o.tz === z)) out.unshift({ tz: z, label: z.replace(/_/g, " ") });
  }
  return out;
}
