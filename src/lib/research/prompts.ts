/**
 * Task text for the two research jobs. The stable rules (attribution, citations, untrusted pages) live in the system
 * prompt (claude.ts); these carry only the job's specifics. Inputs are public identifiers and the reference brief's
 * published operating facts — never CRM notes or imported data.
 */

export interface CompanyTaskInput {
  name: string;
  relatedNames?: string[]; // leads to verify: operator, parent, alias
  expectedCity?: string | null;
  expectedState?: string | null;
  /** Street line of the plant the rep means ("1350 Munger Rd"). */
  expectedStreet?: string | null;
  expectedZip?: string | null;
  operatingQuestion?: string | null;
  targetRoleHint?: string | null;
  introductionLeads?: string[];
}

/** "1350 Munger Rd, Bartlett, IL 60103" / "Bartlett, IL" / "ZIP 60103": the expected location as the lead names it. */
function expectedPlace(i: CompanyTaskInput): string | null {
  const tail = [i.expectedState, i.expectedZip].filter(Boolean).join(" ");
  if (i.expectedStreet) return [i.expectedStreet, i.expectedCity, tail].filter(Boolean).join(", ");
  if (i.expectedCity) return `${i.expectedCity}${i.expectedState ? `, ${i.expectedState}` : ""}`;
  if (i.expectedZip) return `ZIP ${i.expectedZip}${i.expectedState ? ` (${i.expectedState})` : ""}`;
  return null;
}

/**
 * Question 1 for a seed company: what it actually does at its facilities, wherever they are. Coverage is asked for
 * explicitly: a second plant is often published only on the company's own locations / visit-us page, and a brief that
 * knows only the headquarters cannot offer the rep the plant they mean.
 */
export function companyTask(i: CompanyTaskInput): string {
  const leads: string[] = [];
  const place = expectedPlace(i);
  if (place) leads.push(`${i.expectedStreet ? "the facility at" : "a facility in"} ${place}`);
  if (i.relatedNames?.length) leads.push(`related names ${i.relatedNames.map((n) => `“${n}”`).join(", ")}`);
  if (i.targetRoleHint) leads.push(`contact lead: ${i.targetRoleHint}`);
  if (i.introductionLeads?.length) leads.push(`possible introduction through ${i.introductionLeads.join(", ")} (check whether a documented connection exists)`);
  return [
    `Research “${i.name}” wherever its relevant operations are located (a site outside the San Francisco East Bay is fine — it serves as a benchmark).`,
    "",
    "Answer: what does this company actually do at its facilities?",
    "- Identify the operating company, the brand and any parent, and say which source supports each relationship.",
    "- List every operating site the company publishes — all of its plants, warehouses and distribution centers, not only the headquarters — each with the street address a source states. Check the company's own locations, visit-us, contact and about pages for them; a site listed there counts even when no page describes the work done at it.",
    "- For each relevant facility: its street address, and the activities sources support there — what is made or handled, and work steps such as mixing, baking, filling, slicing, bagging, sealing, wrapping, case packing, palletizing, kitting or order fulfillment.",
    "- Published phone numbers for the facility or company, and what each is (facility switchboard, direct line, corporate office, customer service). Named contacts only if a source prints the name with a title.",
    "- Who at the site would own packaging or end-of-line work (a role is fine when no name is published).",
    leads.length ? `Leads to verify, not assume: ${leads.join("; ")}.` : "",
    i.operatingQuestion ? `The rep's opening question for this account: “${i.operatingQuestion}” — note what the sources say about it.` : "",
  ]
    .filter((l) => l !== "")
    .join("\n");
}

export interface DiscoveryTaskInput {
  referenceName: string | null;
  /** What makes another facility worth investigating (plain language). */
  description: string;
  /** Operating facts from the reference brief, e.g. "Produces crackers (published, Nevada GOED filing)". */
  facts: string[];
  productTerms: string[];
  workSteps: string[];
  territoryName: string; // "East Bay waterfront"
  places: string[]; // "Oakland, CA", "Alameda Point", …
  zips: string[];
  neighborhoods: string[];
  maxFacilities: number;
}

/** Question 2: which facilities in the territory do similar work. */
export function discoveryTask(i: DiscoveryTaskInput): string {
  const like = i.referenceName ? ` similar to ${i.referenceName}` : "";
  return [
    `Find operating facilities in the ${i.territoryName} territory that do work${like}: ${i.description.trim()}`,
    i.facts.length ? `Operating facts from the reference research:\n${i.facts.slice(0, 8).map((f) => `- ${f}`).join("\n")}` : "",
    `Territory: ${i.places.join("; ")}${i.neighborhoods.length ? ` (areas: ${i.neighborhoods.slice(0, 12).join(", ")})` : ""}${i.zips.length ? `; ZIP codes ${i.zips.join(", ")}` : ""}. Start with Oakland, Alameda, Emeryville and Berkeley. Only a facility whose physical street address is in the territory counts — a headquarters city, a mailing address or an online store does not.`,
    `Look for: ${[...i.productTerms.slice(0, 8), ...i.workSteps.slice(0, 8)].join(", ")}. Qualify a facility on the activities its own sources support (for example case packing, palletizing, kitting or fulfillment), not on its industry alone.`,
    `For up to ${i.maxFacilities} facilities, fetch the operator's page that states the facility's street address and the page that describes the work done there, then report: facility, operating company, street address, what happens there, a published phone number and what it is, and named contacts only if a source prints them. Say plainly when you found none.`,
  ]
    .filter((l) => l !== "")
    .join("\n\n");
}
