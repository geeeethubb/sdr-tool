/**
 * Display formatters shared by client components. Times render in the record's own time zone when given. Calendar
 * dates of timestamps come from vocabulary.calendarDate (the workspace zone), so every date formatter agrees with
 * fmtDateWithYear and with server-built text on which day an instant fell.
 */
import { calendarDate, fmtDateWithYear } from "./vocabulary";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 18, 2026" (same as vocabulary.fmtDateWithYear); "—" when missing; an unreadable value is shown as given. */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return fmtDateWithYear(iso) ?? iso;
}

/** "Nov 18" for activity rows (calls, referrals); the same calendar day as fmtDateWithYear. */
export function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const c = calendarDate(iso);
  return c ? `${MONTHS[c.month]} ${c.day}` : iso;
}

/**
 * Date on a source, evidence, route, brief or record chip: always with its year ("Nov 18, 2026", "Sep 20, 2022"), so a
 * record never reads as current and the text does not change when the calendar year does (same as
 * vocabulary.fmtDateWithYear). "Date unknown" when there is no date. Activity times (calls, callbacks) use the other
 * formatters and may stay relative. `_now` is accepted for older callers and ignored.
 */
export function fmtSourceDate(iso: string | null | undefined, _now?: Date): string {
  if (!iso) return "Date unknown";
  return fmtDateWithYear(iso) ?? iso;
}

/** Origin of a contact route from its provenance, for ROUTE_BASIS_LABEL in src/lib/client/vocabulary.ts. */
export type RouteBasis = "published" | "rep_confirmed" | "call_confirmed" | "import" | "apollo";
export function routeBasisOf(provenance: string | null | undefined): RouteBasis {
  switch (provenance) {
    case "manual":
      return "rep_confirmed";
    case "call":
      return "call_confirmed";
    case "import":
      return "import";
    case "apollo":
      return "apollo";
    default:
      return "published"; // live, saved and fixture routes come from a documented source
  }
}

export function fmtDateTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" }).format(d);
}

/** "10:00 AM PT"-style time (zone abbreviation shortened PST/PDT -> PT). */
export function fmtTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const s = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" }).format(d);
  return s.replace(/\b([PMCE])[SD]T\b/, "$1T");
}

/** Facility local clock, e.g. "9:42 AM PT". */
export function localClock(timeZone: string, now: Date = new Date()): string {
  return fmtTime(now.toISOString(), timeZone);
}

/**
 * "today" / "yesterday" / "3d ago" by calendar day in the workspace zone (not elapsed hours: a call this morning is
 * "today" all evening, and last night's 11 PM call is "yesterday" the next morning); the date itself from 30 days.
 */
export function relativeDays(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const then = calendarDate(iso);
  const today = calendarDate(now.toISOString());
  if (!then || !today) return "";
  const days = Math.round((Date.UTC(today.year, today.month, today.day) - Date.UTC(then.year, then.month, then.day)) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  return fmtShortDate(iso);
}

/** "Published Nov 11, 2026" / "Rep-confirmed Sep 20, 2025" / "Published · date unknown" for a route or contact. */
export function basisLine(label: string, iso: string | null | undefined, _now?: Date): string {
  return iso ? `${label} ${fmtSourceDate(iso)}` : `${label} · date unknown`;
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The operator name only when it adds information: facility names are often "<Operator> — <City> site", so an
 * operator line that repeats the name's prefix is redundant. Comparison ignores case, punctuation and "Inc."-style
 * suffixes.
 */
export function operatorIfDistinct(facilityName: string | null | undefined, operatorName: string | null | undefined): string | null {
  if (!operatorName) return null;
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[’'`]/g, "")
      .replace(/\b(inc|llc|ltd|co|corp|company|corporation)\b\.?/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const op = norm(operatorName);
  const name = norm(facilityName ?? "");
  if (!op) return null;
  return name === op || name.startsWith(op + " ") ? null : operatorName;
}
