/**
 * Server-side date kinds (docs/audit/analysis/U1-credibility.md §2.7). Every date a rep reads says what kind of date
 * it is: the source's own (publication) date, the date research retrieved it, or the date a rep / call confirmed
 * it. A retrieval or confirmation date is never presented as the source date, and an unknown source date says so.
 *
 * The wording matches evidenceDates() in src/lib/client/vocabulary.ts ("Documented in 2022", "Dated Sep 20, 2022",
 * "Page date unknown", "Retrieved Nov 18, 2026", "Confirmed by rep Nov 20, 2026"); inside a sentence (route
 * summaries, next actions, match reasons, brief lines) the same words are lowercased. Every date carries its year.
 *
 * "Old" is judged against a stable reference date (the retrieval or research date of the record), never the wall
 * clock, so stored text stays the same on every revalidation pass.
 */
import { calendarDate, evidenceDates, fmtDateWithYear, type DateParts } from "../client/vocabulary";

/** Fields whose old source dates mean "documented then", not "true now" (same set as the client vocabulary). */
export const HISTORICAL_FIELDS = new Set(["work_step", "pack_format", "process", "capability", "facility_type", "contact_title", "equipment", "other"]);

const YEAR_MS = 365 * 86400000;

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type SourceDateKind = "dated" | "documented" | "unknown";

export interface SourceDate {
  kind: SourceDateKind;
  /** Year of the source date (documented / dated), null when unknown. */
  year: number | null;
  /** Capitalized label: "Documented in 2022" · "Dated Sep 20, 2022" · "Page date unknown". */
  label: string;
}

/**
 * True when a source published more than 12 months before `asOf` documents something that may have changed since
 * (equipment, work steps, capability, facility type, a person's title). `field` null = treat as such a field.
 */
export function isHistorical(publishedAt: string | null | undefined, field: string | null | undefined, asOf: string | Date | null | undefined): boolean {
  const pub = parse(publishedAt);
  const ref = asOf instanceof Date ? asOf : parse(asOf ?? null);
  if (!pub || !ref) return false;
  if (field && !HISTORICAL_FIELDS.has(field)) return false;
  return ref.getTime() - pub.getTime() > YEAR_MS;
}

/** The source's own date with its kind. */
export function sourceDate(publishedAt: string | null | undefined, field: string | null | undefined, asOf: string | Date | null | undefined): SourceDate {
  const pub = parse(publishedAt);
  if (!pub) return { kind: "unknown", year: null, label: "Page date unknown" };
  // The calendar year in the workspace zone (the same day fmtDateWithYear prints), never the UTC year of a timestamp.
  const year = calendarDate(publishedAt)?.year ?? pub.getUTCFullYear();
  if (isHistorical(publishedAt, field, asOf)) return { kind: "documented", year, label: `Documented in ${year}` };
  return { kind: "dated", year, label: `Dated ${fmtDateWithYear(publishedAt)}` };
}

/**
 * Both dates of a claim, through the client vocabulary so the brief, match row and facility read the same.
 * `asOf` is the reference date for "old" (defaults to the retrieval date, then the confirmation date).
 */
export function claimDates(opts: {
  publishedAt?: string | null;
  retrievedAt?: string | null;
  confirmedAt?: string | null;
  confirmedBy?: "rep" | "call" | null;
  field?: string | null;
  asOf?: string | Date | null;
}): DateParts {
  const ref = opts.asOf instanceof Date ? opts.asOf : parse(opts.asOf ?? opts.retrievedAt ?? opts.confirmedAt ?? null);
  return evidenceDates({
    publishedAt: opts.publishedAt ?? null,
    retrievedAt: opts.retrievedAt ?? null,
    confirmedAt: opts.confirmedAt ?? null,
    confirmedBy: opts.confirmedBy ?? null,
    field: opts.field ?? null,
    now: ref ?? undefined,
  });
}

/** "Feb 27, 2024" (always with the year). */
export function fmtDate(iso: string | null | undefined): string | null {
  return fmtDateWithYear(iso);
}

/**
 * Short in-sentence date for a documented route (a phone number on a page), in the evidence-chip words lowercased:
 *   page date known → "dated Feb 27, 2024"
 *   unknown         → "page date unknown, retrieved Nov 18, 2026" (or "page date unknown")
 * A retrieval date is never called the page's date, and "published" is kept for the route's origin (basis) only.
 */
export function pageOrRetrievedDate(publishedAt: string | null | undefined, retrievedAt: string | null | undefined): string {
  const pub = fmtDateWithYear(publishedAt);
  if (pub) return `dated ${pub}`;
  const ret = fmtDateWithYear(retrievedAt);
  return ret ? `page date unknown, retrieved ${ret}` : "page date unknown";
}

/** @deprecated same as pageOrRetrievedDate (the words are "dated …", no longer "published …"). */
export const publishedOrRetrieved = pageOrRetrievedDate;

/**
 * In-sentence confirmation date with its kind, the evidence-chip words lowercased: "confirmed by rep Nov 20, 2026",
 * "confirmed on a call Nov 20, 2026" (just the words when the date is unknown).
 */
export function confirmedDate(by: "rep" | "call", at: string | null | undefined): string {
  const words = by === "call" ? "confirmed on a call" : "confirmed by rep";
  const d = fmtDateWithYear(at);
  return d ? `${words} ${d}` : words;
}

/**
 * The date qualifier inside a match reason or brief line, the evidence-chip words lowercased: "documented in 2022"
 * for an old record about work or equipment, "dated Feb 27, 2024" otherwise, "page date unknown" when the page shows
 * none.
 */
export function reasonDate(publishedAt: string | null | undefined, field: string | null | undefined, asOf: string | Date | null | undefined): string {
  const s = sourceDate(publishedAt, field, asOf);
  if (s.kind === "documented") return `documented in ${s.year}`;
  if (s.kind === "dated") {
    const d = fmtDateWithYear(publishedAt);
    return d ? `dated ${d}` : "page date unknown";
  }
  return "page date unknown";
}
