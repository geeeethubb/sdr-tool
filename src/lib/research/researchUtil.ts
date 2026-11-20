/**
 * Small text/date helpers shared by company research, briefs and discovery (R2b).
 * Everything here is deterministic and works on stored or extracted text only.
 */
import type { EvidenceStatus, FacilityType, Provenance } from "../types";
import { normalizeDomain, normalizeOrgName, squish } from "../util/text";
import { fmtDateWithYear } from "../client/vocabulary";
import { publisherOf } from "../client/sources";

export const STATUS_RANK: Record<EvidenceStatus, number> = {
  hypothesis: 0,
  published: 1,
  call_confirmed: 2,
  rep_confirmed: 3,
};

export const STATUS_LABEL: Record<EvidenceStatus, string> = {
  published: "published",
  rep_confirmed: "rep-confirmed",
  call_confirmed: "confirmed on a call",
  hypothesis: "unconfirmed",
};

/** published / rep-confirmed / call-confirmed (anything a source or a person stated). */
export function isVerified(s: EvidenceStatus | null | undefined): boolean {
  return !!s && s !== "hypothesis";
}

export function weakerStatus(a: EvidenceStatus, b: EvidenceStatus): EvidenceStatus {
  return STATUS_RANK[a] <= STATUS_RANK[b] ? a : b;
}

/**
 * "Feb 27, 2024" for a source date: a date-only value as written, a timestamp on its calendar day in the workspace zone
 * (vocabulary.fmtDateWithYear), so server-built text and every screen agree on the day of an evening retrieval.
 */
export function fmtDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return fmtDateWithYear(iso);
}

export function cap(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function lowerFirst(s: string): string {
  if (!s) return s;
  // Keep acronyms ("CPG", "USDA") intact.
  if (/^[A-Z]{2,}/.test(s)) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** "a", "a and b", "a, b and c". Repeated values (e.g. "bagging" as both a work step and a process) appear once. */
export function listText(items: string[]): string {
  const seen = new Set<string>();
  const xs = items.filter((x) => {
    if (!x) return false;
    const k = x.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/** Case-insensitive de-duplication that keeps the first spelling and order. */
export function uniqCI(items: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    if (!raw) continue;
    const v = squish(raw);
    const k = v.toLowerCase();
    if (!v || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

const IRREGULAR_SINGULAR: Record<string, string> = {
  goods: "goods",
  foods: "food",
  supplies: "supply",
  series: "series",
  glass: "glass",
  molasses: "molasses",
};

/** "-ie" nouns whose plural is not "-y" -> "-ies" (cookies, brownies, pies, smoothies, veggies). */
const IE_SINGULAR = /(?:kies|nies|pies|thies|ggies|ties)$/i;

/** Adjective form of a product noun for headlines/queries: "crackers" -> "cracker", "deli meats" -> "deli meat". */
export function singularPhrase(s: string): string {
  const words = s.trim().split(/\s+/);
  const last = words.pop() ?? "";
  const lower = last.toLowerCase();
  let sing = last;
  if (IRREGULAR_SINGULAR[lower] !== undefined) sing = IRREGULAR_SINGULAR[lower];
  else if (/ies$/i.test(last) && last.length > 4) sing = IE_SINGULAR.test(last) ? last.slice(0, -1) : last.slice(0, -3) + "y";
  else if (/(ches|shes|sses|xes)$/i.test(last)) sing = last.slice(0, -2);
  else if (/[^s]s$/i.test(last) && last.length > 3) sing = last.slice(0, -1);
  return [...words, sing].join(" ");
}

/** Singular/plural variants used for loose term comparison. */
export function termVariants(term: string): string[] {
  const t = squish(term.toLowerCase());
  if (!t) return [];
  const out = new Set<string>([t]);
  const sing = singularPhrase(t);
  out.add(sing);
  if (!/s$/.test(t)) out.add(`${t}s`);
  if (/y$/.test(t)) out.add(`${t.slice(0, -1)}ies`);
  return [...out];
}

export function urlDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return normalizeDomain(new URL(url).hostname);
  } catch {
    return normalizeDomain(url);
  }
}

/** True when `domain` equals or is a subdomain of `base`. */
export function domainIs(domain: string | null | undefined, base: string | null | undefined): boolean {
  if (!domain || !base) return false;
  const d = domain.toLowerCase();
  const b = base.toLowerCase();
  return d === b || d.endsWith(`.${b}`);
}

/** Does the domain look like the organization's own (e.g. acmefoods.com for "Acme Foods")? */
export function domainMatchesName(domain: string | null | undefined, name: string): boolean {
  if (!domain) return false;
  const compact = normalizeOrgName(name).replace(/ /g, "");
  if (compact.length < 4) return false;
  const label = domain.toLowerCase().split(".").slice(0, -1).join("").replace(/[^a-z0-9]/g, "");
  if (!label) return false;
  return label === compact || (label.startsWith(compact) && compact.length >= 6) || (compact.startsWith(label) && label.length >= 6);
}

/** Normalized text for alias-aware "does this text name X" checks (same normalization as org names). */
export function normForMatch(text: string): string {
  return ` ${normalizeOrgName(text)} `;
}

/** Word-boundary containment of a normalized name inside normalized text (from normForMatch). */
export function mentionsNormalized(normText: string, normName: string): boolean {
  const n = normName.trim();
  if (n.length < 3) return false;
  if (normText.includes(` ${n} `)) return true;
  // "AcmePantry" / "AcmePantry.com" name "Acme Pantry": compare a multi-word name to a single run-together token.
  const compact = n.replace(/ /g, "");
  return n.includes(" ") && compact.length >= 8 && normText.includes(` ${compact} `);
}

/** Names (as given) mentioned in a text, alias-aware via normalization. */
export function namesMentioned(text: string, names: string[]): string[] {
  const hay = normForMatch(text);
  return uniqCI(names.filter((n) => mentionsNormalized(hay, normalizeOrgName(n))));
}

/**
 * Short source label in brief text ("Wrapping (Acme Chocolate, documented in 2021)"): the publisher exactly as the
 * "Publisher · year" claim attribution beside it names the same source (publisherOf, decision 9), so the two never
 * disagree: the site part of a "Page — Site" title ("Our Factory — Acme Chocolate" → "Acme Chocolate"), the B6
 * segment ("Example State board packet — Acme Foods" → "Example State board packet"), else the domain. Pass the
 * source's url too when its domain may be missing. "source" when there is nothing to name.
 */
export function sourceShortName(title: string | null | undefined, domain: string | null | undefined, url?: string | null): string {
  return publisherOf({ title: title ?? null, domain: domain ?? null, url: url ?? "" }) || "source";
}

/** Title segments split on " | " / " - " / " — " / " : " (2–80 characters each). */
export function titleSegments(title: string | null | undefined): string[] {
  const t = title ? squish(title) : "";
  if (!t) return [];
  return t
    .split(/\s+[|–—]\s+|\s+-\s+|\s+:\s+/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 2 && x.length <= 80);
}

/** Page labels that name a page, not a business ("Contact Us | Brand", "Home - Brand", "Our Factory — Brand"). */
const GENERIC_PAGE_TITLE =
  /^(home( ?page)?|welcome|contact( us)?|about( us)?|our (story|factory|company|team|products?)|locations?|visit( us)?|faqs?|shop|products?|careers)$/i;

/** Hosting platforms whose own name sits in every page title ("Harbor Coffee - Yelp"): never the business. */
const PLATFORM_DOMAIN_LABEL =
  /^(yelp|linkedin|facebook|instagram|twitter|x|youtube|wikipedia|mapquest|yellowpages|bbb|manta|zoominfo|crunchbase|glassdoor|indeed|google|tripadvisor|foursquare|nextdoor|bizapedia|opencorporates|dnb|bloomberg)$/;

/**
 * Business name from a page title: the segment the page's own domain names ("Contact Us – Harbor Coffee
 * Roasting Company" on harborcoffee.com), else the first segment that is not a generic page label
 * ("Our Factory — Acme Chocolate"), else the domain label.
 */
export function businessNameFromTitle(title: string | null | undefined, domain: string | null | undefined): string | null {
  const segs = titleSegments(title);
  const platform = !!domain && domain.toLowerCase().split(".").slice(0, -1).some((l) => PLATFORM_DOMAIN_LABEL.test(l));
  const own = domain && !platform ? segs.find((x) => domainMatchesName(domain, x)) : undefined;
  if (own) return own;
  const named = segs.find((x) => !GENERIC_PAGE_TITLE.test(x) && !PLATFORM_DOMAIN_LABEL.test(x.toLowerCase().replace(/[^a-z0-9]/g, "")));
  if (named) return named;
  if (domain) {
    const label = domain.split(".").slice(0, -1).join(".") || domain;
    return label;
  }
  return null;
}

export const FACILITY_NOUN: Record<FacilityType, string> = {
  production_plant: "plant",
  co_packer: "co-packing plant",
  distribution_center: "distribution center",
  fulfillment_center: "fulfillment center",
  brand_office: "brand office",
  unconfirmed: "site",
};

export const PROVENANCE_WORD: Record<Provenance, string> = {
  live: "published",
  saved: "published",
  fixture: "fixture",
  import: "imported",
  manual: "added manually",
  call: "from a call",
  apollo: "Apollo (unverified)",
};

/** Full one-line address ("100 Example Way, Springfield, IL 62701"), or null without a street line. */
export function fullAddress(f: { address_line: string | null; city: string | null; state: string | null; zip: string | null }): string | null {
  if (!f.address_line) return null;
  const tail = [f.state, f.zip].filter(Boolean).join(" ");
  return [f.address_line, f.city, tail].filter(Boolean).join(", ");
}

export function placeLabel(city: string | null | undefined, state: string | null | undefined): string | null {
  if (!city && !state) return null;
  return [city, state].filter(Boolean).join(", ");
}
