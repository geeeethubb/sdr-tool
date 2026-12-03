/**
 * Labels for the brief's site picker ("Pick a site"). Research names a site "<Operator> — <City> site", so every site
 * of one company in one city carries the same name ("Creative Werks — Elk Grove Village site" three times): a title
 * the rep cannot tell apart, and three buttons a screen reader announces alike. Here a shared name takes the street
 * into the title, and every button's accessible name carries the address. "Not one of these?" opens Research a company
 * for the same company with its location field focused (/research?company=<name>#research-company).
 *
 * locationMiss: when the rep entered a plant location and none of the brief's sites is at it, the brief says so ("We
 * didn't find a site at …. This brief covers …") instead of a silent pick of another plant. It reads structured
 * fields only — the run's input (the rep's location hints, the rep's own pick) and the sites' addresses — through
 * the rule site selection itself uses (missedRepLocation), never the run's status text.
 */
import type { BriefView, FacilityCard } from "@/lib/api-types";
import type { CompanyResearchInput } from "@/lib/types";
import { formatLocation, hintedLocation, missedRepLocation, type SiteAddressFields } from "@/lib/research/queryLocation";
import { placeOf } from "./labels";

type Candidate = Pick<FacilityCard, "id" | "name" | "addressLine" | "city" | "state">;

/** "1350 Munger Road, Bartlett, IL" — the street and place of a candidate; null when neither is known. */
export function candidateAddress(c: Candidate): string | null {
  return [c.addressLine, placeOf(c.city, c.state)].filter(Boolean).join(", ") || null;
}

/**
 * Each candidate's title, by id: its name, or — when another candidate has the same name — the name with the street
 * ("Creative Werks — Elk Grove Village site · 1470 Brummel Avenue"), or "street address unknown" for a city-only lead.
 * A title still shared after that (two records of one address) gets a number.
 */
export function candidateTitles(candidates: Candidate[]): Map<string, string> {
  const key = (s: string) => s.trim().toLowerCase();
  const nameCount = new Map<string, number>();
  for (const c of candidates) nameCount.set(key(c.name), (nameCount.get(key(c.name)) ?? 0) + 1);
  const titles = candidates.map((c) => ((nameCount.get(key(c.name)) ?? 0) > 1 ? `${c.name} · ${c.addressLine?.trim() || "street address unknown"}` : c.name));
  const titleCount = new Map<string, number>();
  for (const t of titles) titleCount.set(key(t), (titleCount.get(key(t)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  candidates.forEach((c, i) => {
    const t = titles[i];
    if ((titleCount.get(key(t)) ?? 0) > 1) {
      const n = (seen.get(key(t)) ?? 0) + 1;
      seen.set(key(t), n);
      out.set(c.id, `${t} (${n})`);
    } else {
      out.set(c.id, t);
    }
  });
  return out;
}

/** The "Use this site" button's accessible name: the visible words, the title and the address ("Use this site: …, 1350 Munger Road, Bartlett, IL"). */
export function siteButtonLabel(title: string, c: Candidate): string {
  const street = c.addressLine?.trim();
  const parts = [street && !title.includes(street) ? street : null, placeOf(c.city, c.state)].filter(Boolean);
  return `Use this site: ${title}${parts.length ? `, ${parts.join(", ")}` : ""}`;
}

/** Research a company, prefilled with this company and focused on the plant location field. */
export function researchPlantHref(company: string | null | undefined): string {
  const name = (company ?? "").replace(/\s+/g, " ").trim();
  return name ? `/research?company=${encodeURIComponent(name)}#research-company` : "/research#research-company";
}

/** The brief's "We didn't find a site at …" notice. */
export interface LocationMiss {
  /** The location the rep entered, as research read it: "1350 Munger Rd, Bartlett, IL 60103". */
  location: string;
  /** The site the brief covers instead ("1470 Brummel Avenue, Elk Grove Village, IL 60007"); null while the rep picks a site, or when none was found. */
  site: string | null;
}

type MissBrief = Pick<BriefView, "run" | "status" | "facilityId" | "facilityName" | "city" | "state" | "candidates"> & {
  content?: { site?: { address?: string | null } | null } | null;
};

/**
 * The plant location the rep entered in Research a company that none of the brief's sites is at (the run's input
 * hints, locationSource "rep"), with the site the brief covers instead; null when a site is at it, when the rep
 * picked the site themselves, or when no rep location was entered (a batch lead, a name-only search).
 *
 * The sites: the candidates while the rep picks one, else the brief's site — `site`, the site record's address, or
 * until it loads the brief's own city and state when those decide (the location names a city, or no street or ZIP).
 */
export function locationMiss(brief: MissBrief, site: SiteAddressFields | null): LocationMiss | null {
  const run = brief.run;
  if (!run || run.kind !== "company_research") return null;
  const input = run.input as CompanyResearchInput;
  if (input.selectedFacilityId || input.hints?.locationSource !== "rep") return null;
  const loc = hintedLocation(input.hints);
  if (!loc) return null;
  const picking = brief.status === "needs_site_selection";
  let sites: SiteAddressFields[] = [];
  if (picking) {
    sites = brief.candidates ?? [];
  } else if (brief.facilityId) {
    if (site) {
      sites = [site];
    } else {
      // Without the street and ZIP, the brief's city and state decide only when the location names a city they can
      // be compared with, or names no street or ZIP.
      if ((loc.street || loc.zip) && !(loc.city && brief.city)) return null;
      sites = [{ city: brief.city, state: brief.state }];
    }
  }
  const missed = missedRepLocation(input.hints, sites);
  if (!missed) return null;
  const covered =
    picking || !brief.facilityId
      ? null
      : brief.content?.site?.address?.trim() ||
        [site?.addressLine?.trim(), placeOf(site?.city ?? brief.city, site?.state ?? brief.state)].filter(Boolean).join(", ") ||
        brief.facilityName ||
        null;
  return { location: formatLocation(missed), site: covered };
}
