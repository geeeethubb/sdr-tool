/** Short status labels shared by Research, briefs, saved searches and facility detail (pure, unit-tested). */
import type { BriefSummary, SavedSearchSummary } from "@/lib/api-types";
import type { RunStatus } from "@/lib/types";
import { MATCH_KIND_LABEL, REFERENCE_BASIS_LABEL, TERRITORY_LABEL, fmtDateWithYear } from "@/lib/client/vocabulary";
import type { CellIcon, CellTone } from "./batchRows";

/**
 * Factual labels live in src/lib/client/vocabulary.ts (one map per concept). These names are kept so existing
 * importers (brief, facility) keep working; they are the vocabulary maps themselves, not copies.
 */
export { TERRITORY_LABEL };
/** @deprecated use MATCH_KIND_LABEL from "@/lib/client/vocabulary". */
export const MATCH_KIND_SHORT = MATCH_KIND_LABEL;

export interface StatusLabel {
  label: string;
  icon: CellIcon;
  tone: CellTone;
}

export function briefStatusLabel(status: BriefSummary["status"]): StatusLabel {
  switch (status) {
    case "ready":
      return { label: "Ready", icon: "brief", tone: "ok" };
    case "needs_site_selection":
      return { label: "Pick a site", icon: "pick", tone: "accent" };
    case "saved_only":
      return { label: "Saved only", icon: "partial", tone: "neutral" };
    case "draft":
    default:
      return { label: "Draft", icon: "pending", tone: "neutral" };
  }
}

/**
 * `searchConfigured`: live research can run now (key set and no outstanding setup error). Pending work shows
 * Setup needed when it can't; failed work shows Retry.
 */
export function searchStatusLabel(status: SavedSearchSummary["status"], searchConfigured: boolean): StatusLabel {
  switch (status) {
    case "succeeded":
      return { label: "Done", icon: "matches", tone: "ok" };
    case "partial":
      return searchConfigured ? { label: "Live pending", icon: "partial", tone: "warn" } : { label: "Setup needed", icon: "setup", tone: "warn" };
    case "pending":
      return searchConfigured ? { label: "Pending", icon: "pending", tone: "info" } : { label: "Setup needed", icon: "setup", tone: "warn" };
    case "failed":
    default:
      return { label: "Retry", icon: "retry", tone: "bad" };
  }
}

export function runStatusLabel(status: RunStatus, searchConfigured: boolean): StatusLabel {
  switch (status) {
    case "defined":
      return { label: "Ready", icon: "ready", tone: "neutral" };
    case "queued":
      return { label: "Queued", icon: "queued", tone: "info" };
    case "running":
      return { label: "Running", icon: "running", tone: "info" };
    case "succeeded":
      return { label: "Done", icon: "brief", tone: "ok" };
    case "partial":
      return { label: "Partial", icon: "partial", tone: "warn" };
    case "pending":
      return searchConfigured ? { label: "Pending", icon: "pending", tone: "info" } : { label: "Setup needed", icon: "setup", tone: "warn" };
    case "blocked":
      return { label: "Blocked", icon: "blocked", tone: "bad" };
    case "failed":
      return { label: "Retry", icon: "retry", tone: "bad" };
    case "needs_selection":
      return { label: "Pick a site", icon: "pick", tone: "accent" };
  }
}

/** The vocabulary map itself (src/lib/client/vocabulary.ts), re-exported for existing importers. */
export { REFERENCE_BASIS_LABEL };

export function basisLabel(basis: string): string {
  return REFERENCE_BASIS_LABEL[basis] ?? basis.replace(/_/g, " ");
}

/** Briefs store the basis label ("To investigate"); facility references carry the key ("to_investigate"). Accept both. */
export function isToInvestigate(basis: string | null | undefined): boolean {
  return !!basis && basisLabel(basis) === REFERENCE_BASIS_LABEL.to_investigate;
}

/** Under a "To investigate" pill the note need not open with the same words: "To investigate — not a …" → "Not a …". */
export function introductionNote(note: string, toInvestigate: boolean): string {
  if (!toInvestigate) return note;
  const rest = note.replace(/^\s*to investigate\s*[—–-]\s*/i, "");
  return rest === note || !rest ? note : rest.charAt(0).toUpperCase() + rest.slice(1);
}

/**
 * A derived search's query text ends with " · from brief: <facts>"; the page lists those facts beside it (inside
 * Match criteria), so the quoted query drops the suffix there (display only — the stored query keeps it).
 */
export function displayQueryText(queryText: string, factsListed: boolean): string {
  if (!factsListed) return queryText;
  return queryText.replace(/\s*·\s*from brief:.*$/i, "").trim();
}

/**
 * "Nov 18, 2026" / "Sep 20, 2022": a research, source or route date always carries its year, so an old record never
 * reads as current and the text does not change when the calendar year does. Same as vocabulary.fmtDateWithYear:
 * date-only strings are never shifted, timestamps read in the workspace zone (so Research history, the brief and the
 * match rows agree on the day); null for a missing or unreadable date. `_now` is accepted for older callers and ignored.
 */
export function shortDate(iso: string | null | undefined, _now?: Date): string | null {
  return fmtDateWithYear(iso);
}

export function placeOf(city: string | null | undefined, state: string | null | undefined): string | null {
  const parts = [city, state].filter((x): x is string => !!x && !!x.trim());
  return parts.length ? parts.join(", ") : null;
}

/** "Mary’s Gone Crackers" is shown even when orgName is missing (falls back to the query). */
export function briefTitle(b: Pick<BriefSummary, "orgName" | "query">): string {
  return b.orgName?.trim() || b.query;
}

/** Separate saved demo records (the saved East Bay public records) from searches Nick or the batch ran. */
export function isDemoSearch(sr: Pick<SavedSearchSummary, "inputKind" | "isDemo" | "runId">): boolean {
  return sr.inputKind === "saved_records" || (sr.isDemo && !sr.runId);
}

/**
 * The query saved for a reference-only "Find similar plants" run (no text typed): named after the active territory
 * (configurable in Settings), never a hard-coded one; "Local facilities …" when the territory name is not known.
 */
export function defaultReferenceQuery(territoryName: string | null | undefined, reference: string | null | undefined): string {
  const where = territoryName?.replace(/\s+/g, " ").trim();
  const ref = reference?.replace(/\s+/g, " ").trim() || "the reference brief";
  return where ? `${where} facilities comparable to ${ref}` : `Local facilities comparable to ${ref}`;
}
