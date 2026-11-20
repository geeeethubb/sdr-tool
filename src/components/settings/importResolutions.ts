/**
 * Pure CRM import review model (no React, unit-tested): the rep's choices per previewed row -> the commit body.
 * Matched rows link to their match; ambiguous rows need an explicit choice; unmatched rows default to
 * "Create new" and can be skipped.
 */
import type { ImportCommitRequest, ImportPreview } from "@/lib/api-types";

export type ImportMatch = ImportPreview["matches"][number];

export type RowChoice = { action: "link"; candidate: number } | { action: "new" } | { action: "skip" };

export type Choices = Record<string, RowChoice | null>;

export function defaultChoices(matches: ImportMatch[]): Choices {
  const out: Choices = {};
  for (const m of matches) {
    if (m.status === "matched") out[m.importRowId] = m.candidates.length ? { action: "link", candidate: 0 } : { action: "new" };
    else if (m.status === "unmatched") out[m.importRowId] = { action: "new" };
    else out[m.importRowId] = null; // ambiguous: the rep chooses
  }
  return out;
}

/** Rows that still need a decision before commit. */
export function unresolvedRows(matches: ImportMatch[], choices: Choices): ImportMatch[] {
  return matches.filter((m) => {
    const c = choices[m.importRowId];
    if (!c) return true;
    if (c.action === "link") return !m.candidates[c.candidate];
    return false;
  });
}

export function buildResolutions(matches: ImportMatch[], choices: Choices): { resolutions: ImportCommitRequest["resolutions"]; unresolved: string[] } {
  const resolutions: ImportCommitRequest["resolutions"] = {};
  const unresolved: string[] = [];
  for (const m of matches) {
    const c = choices[m.importRowId];
    if (!c) {
      unresolved.push(m.importRowId);
      continue;
    }
    if (c.action === "link") {
      const cand = m.candidates[c.candidate];
      if (!cand) {
        unresolved.push(m.importRowId);
        continue;
      }
      resolutions[m.importRowId] = { action: "link", facilityId: cand.facilityId ?? null, orgId: cand.orgId ?? null };
    } else {
      resolutions[m.importRowId] = { action: c.action };
    }
  }
  return { resolutions, unresolved };
}

/** Set every row of one status to the same action (bulk "Create all" / "Skip all"). */
export function setAll(matches: ImportMatch[], choices: Choices, status: ImportMatch["status"], choice: RowChoice): Choices {
  const next = { ...choices };
  for (const m of matches) if (m.status === status) next[m.importRowId] = choice;
  return next;
}

export function countByStatus(matches: ImportMatch[]): Record<ImportMatch["status"], number> {
  const out = { matched: 0, ambiguous: 0, unmatched: 0 };
  for (const m of matches) out[m.status]++;
  return out;
}

/** Workbook tab a CSV represents (field "tab" on the preview request). */
export const CSV_TABS: { value: string; label: string }[] = [
  { value: "customer_sites", label: "Customer sites" },
  { value: "salesforce_rows", label: "Salesforce rows" },
  { value: "call_list", label: "Call list" },
  { value: "contact_evidence", label: "Contact evidence" },
  { value: "call_notes", label: "Call notes" },
];

export function isCsvName(name: string): boolean {
  return /\.csv$/i.test(name.trim());
}

export function isAcceptedImportFile(name: string): boolean {
  return /\.(csv|xlsx)$/i.test(name.trim());
}

/** Readable cell text for a sample row value (untrusted; rendered as text only). */
export function cellText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString();
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
