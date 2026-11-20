/**
 * What Formic already knows, kept in three distinct buckets (R2b):
 *  - internal customer references (CRM / rep knowledge — labeled for rep use),
 *  - comparable public deployments (published customer stories, with the matching task and its limits),
 *  - possible introductions — only a documented connection or a rep-confirmed relationship may be suggested;
 *    anything still "to investigate" says so plainly.
 */
import type { DB } from "../db";
import type { BriefContent } from "../types";
import { familiesOf, matchTaxonomy } from "./taxonomy";

interface RefRow {
  id: string;
  kind: "internal_customer" | "public_deployment" | "possible_introduction";
  title: string;
  org_id: string | null;
  url: string | null;
  task: string | null;
  limits: string | null;
  basis: string;
  internal_only: number;
  target_relevance: string | null;
}

export interface BriefReferenceLink {
  referenceId: string;
  relevance: string;
}

const BASIS_LABEL: Record<string, string> = {
  documented: "Documented connection",
  rep_confirmed: "Rep-confirmed relationship",
  public_story: "Public customer story",
  crm_import: "From the CRM import",
  to_investigate: "To investigate",
};

/** Introductions may only be suggested on a documented connection or a rep-confirmed relationship. */
export function introductionSuggestible(basis: string): boolean {
  return basis === "documented" || basis === "rep_confirmed";
}

function familiesForText(text: string): string[] {
  const values = matchTaxonomy(text)
    .filter((t) => t.kind === "product")
    .map((t) => t.value);
  return values.length ? familiesOf(values) : [];
}

function inList(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

/**
 * Formic references relevant to an org set (explicit targets / own org) or to the facility's product families.
 * Returns the brief section plus the brief_references rows to store.
 */
export function formicReferencesFor(
  db: DB,
  args: { orgIds: string[]; productFamilies: string[] },
): { formic: BriefContent["formic"]; links: BriefReferenceLink[] } {
  const orgIds = [...new Set(args.orgIds)];
  const families = new Set(args.productFamilies);
  const rows = db
    .prepare(
      `SELECT r.id, r.kind, r.title, r.org_id, r.url, r.task, r.limits, r.basis, r.internal_only,
              (SELECT group_concat(COALESCE(t.relevance, ''), ' ') FROM formic_reference_targets t
                 WHERE t.reference_id = r.id ${orgIds.length ? `AND t.org_id IN (${inList(orgIds.length)})` : "AND 0"}) AS target_relevance,
              (SELECT COUNT(*) FROM formic_reference_targets t
                 WHERE t.reference_id = r.id ${orgIds.length ? `AND t.org_id IN (${inList(orgIds.length)})` : "AND 0"}) AS target_hits
       FROM formic_references r
       ORDER BY r.created_at, r.id`,
    )
    .all(...orgIds, ...orgIds) as (RefRow & { target_hits: number })[];

  const formic: BriefContent["formic"] = { internalCustomers: [], publicDeployments: [], possibleIntroductions: [] };
  const links: BriefReferenceLink[] = [];

  for (const r of rows) {
    const targeted = Number(r.target_hits) > 0;
    const ownOrg = !!r.org_id && orgIds.includes(r.org_id);
    const famHit =
      families.size > 0 && familiesForText([r.title, r.task ?? ""].join(" ")).some((f) => families.has(f));
    const relevance = (r.target_relevance ?? "").trim();

    if (r.kind === "internal_customer") {
      if (!targeted && !ownOrg && !famHit) continue;
      if (formic.internalCustomers.length >= 3) continue;
      const basis = ownOrg ? "This account is a Formic customer" : targeted ? "Linked to this account" : "Comparable product family";
      const note = ["For rep use", basis, r.task, r.limits ? `Limits: ${r.limits}` : null].filter(Boolean).join(" · ");
      formic.internalCustomers.push({ referenceId: r.id, title: r.title, note });
      links.push({ referenceId: r.id, relevance: relevance || basis });
    } else if (r.kind === "public_deployment") {
      if (!targeted && !famHit) continue;
      if (formic.publicDeployments.length >= 3) continue;
      formic.publicDeployments.push({ referenceId: r.id, title: r.title, url: r.url, task: r.task, limits: r.limits });
      links.push({ referenceId: r.id, relevance: relevance || (targeted ? "Linked to this account" : "Same product family") });
    } else if (r.kind === "possible_introduction") {
      // Introductions need an explicit link to this account; product similarity alone is not a connection.
      if (!targeted) continue;
      const suggestible = introductionSuggestible(r.basis);
      const basisLabel = BASIS_LABEL[r.basis] ?? r.basis;
      const note = suggestible
        ? [`${basisLabel} — confirm with the territory rep before mentioning it.`, r.task, r.limits ? `Limits: ${r.limits}` : null]
            .filter(Boolean)
            .join(" ")
        : [`To investigate — not a confirmed introduction.`, r.task, r.limits].filter(Boolean).join(" ");
      formic.possibleIntroductions.push({ referenceId: r.id, title: r.title, basis: basisLabel, note });
      links.push({ referenceId: r.id, relevance: relevance || basisLabel });
    }
  }
  return { formic, links };
}

/** Replace the brief_references rows of a brief. */
export function writeBriefReferences(db: DB, briefId: string, links: BriefReferenceLink[]): void {
  db.prepare(`DELETE FROM brief_references WHERE brief_id = ?`).run(briefId);
  const ins = db.prepare(`INSERT OR IGNORE INTO brief_references (brief_id, reference_id, relevance) VALUES (?, ?, ?)`);
  for (const l of links) ins.run(briefId, l.referenceId, l.relevance);
}
