/**
 * Time-zone helpers without external dependencies. Callbacks are stored as an absolute UTC instant
 * plus the intended IANA zone, so "Thursday after 10" means 10:00 at the facility, wherever Nick is.
 */

export const DEFAULT_TZ = "America/Los_Angeles";

/** Offset (minutes) of `timeZone` at the given instant, e.g. -480 for PST. */
export function tzOffsetMinutes(instant: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = Object.fromEntries(dtf.formatToParts(instant).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - instant.getTime()) / 60000);
}

/**
 * Convert a wall-clock time in a zone ("2026-11-19T10:00") to the absolute instant.
 * Handles DST by iterating the offset once more after the first guess.
 */
export function zonedLocalToUtc(local: string, timeZone: string): Date {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) throw new Error(`Invalid local date-time "${local}" (expected YYYY-MM-DDTHH:mm)`);
  const [, y, mo, d, h, mi, s] = m;
  const naive = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  let guess = new Date(naive - tzOffsetMinutes(new Date(naive), timeZone) * 60000);
  guess = new Date(naive - tzOffsetMinutes(guess, timeZone) * 60000);
  return guess;
}

/** Wall-clock "YYYY-MM-DDTHH:mm" of an instant in a zone. */
export function utcToZonedLocal(instant: Date, timeZone: string): string {
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const p = Object.fromEntries(dtf.formatToParts(instant).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Human display like "Thu, Nov 19, 10:00 AM PST". */
export function formatInZone(iso: string | Date, timeZone: string, opts?: { withZone?: boolean }): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: opts?.withZone === false ? undefined : "short",
  }).format(d);
}

/** Short zone abbreviation at an instant, e.g. "PST". */
export function zoneAbbrev(timeZone: string, at: Date = new Date()): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? timeZone;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Date-only "YYYY-MM-DD" for a stored source / confirmation date: the calendar day of the instant in `timeZone` (default:
 * the workspace zone, DEFAULT_TZ), never the UTC day — a call logged at 7:30 PM Pacific on Nov 19 is dated Nov 19, the
 * same day its claim text says. A date-only string is returned as written.
 */
export function isoDate(iso: string | Date, timeZone: string = DEFAULT_TZ): string {
  if (typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return typeof iso === "string" ? iso.slice(0, 10) : "";
  let tz = timeZone;
  if (!isValidTimeZone(tz)) tz = DEFAULT_TZ;
  return utcToZonedLocal(d, tz).slice(0, 10);
}
