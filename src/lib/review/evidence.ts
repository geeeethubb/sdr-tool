/**
 * Evidence acceptance (docs/audit/analysis/U1-credibility.md §2.3). A claim about what happens at a site (product,
 * work step, pack format, process, facility type) promotes a fact only when its quote affirms it:
 *
 *   rejected — never promotes: boilerplate / footer, a term only inside a URL or file name, a navigation link on
 *              another site, a negation, an allergen or ingredient list, a nutrient claim, a job perk or requirement,
 *              a magazine / award / association title, an instruction to the reader, a client or handled-goods
 *              example, an equipment compound noun, botanical or power "plants".
 *   weak     — kept and shown, never decides a match on its own (a rep can confirm): a menu link on the company's own
 *              site, an image caption, a term only inside a business name, a heading / product name / page title, a
 *              question without an answer, an event post, a company description stored as a site fact, a nav fragment.
 *   accepted — an affirmative excerpt (and always: rep- or call-confirmed evidence, curated saved paraphrases).
 *
 * The excerpt is markdown-stripped first (link text kept; link targets, URLs, list and heading markers removed). No
 * rule names a company; the business names removed for the "only in a name" check come from stored records.
 */
import type { DB } from "../db";
import type { EvidenceAcceptance, EvidenceScope, EvidenceStatus, Provenance } from "../types";
import { canonicalValues, findTaxonomyHits } from "../research/taxonomy";
import { domainIs, urlDomain } from "../research/researchUtil";
import { isHistorical } from "./dates";

/** Fields whose claims describe operations at a site. */
export const OPERATING_FIELDS = new Set(["product", "work_step", "pack_format", "process", "facility_type"]);

/** Aggregators, directories, social and job platforms: a page there is not the business's own site. */
export const PLATFORM_DOMAIN_RE =
  /(?:^|\.)(?:yelp|linkedin|facebook|instagram|twitter|x|youtube|wikipedia|mapquest|yellowpages|bbb|manta|zoominfo|crunchbase|glassdoor|indeed|google|tripadvisor|foursquare|nextdoor|bizapedia|opencorporates|dnb|bloomberg|buzzfile|rocketreach|leadiq|wiza|jobvite|greenhouse|lever|heyzine)\.[a-z.]+$/i;

export function isPlatformDomain(domain: string | null | undefined): boolean {
  return !!domain && PLATFORM_DOMAIN_RE.test(domain.toLowerCase());
}

/** Markdown → the plain text a reader sees: link text kept, URLs / image targets / list and heading markers removed. */
export function stripMarkdown(q: string): string {
  return q
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<?https?:\/\/[^\s)>]+>?/g, " ")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/\*\*|__/g, "")
    .replace(/^\s*(?:title|meta-[a-z:_-]+)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const FT_RE: Record<string, RegExp> = {
  production_plant: /\b(?:plants?|factor(?:y|ies)|bakery|bakeries|roaster(?:y|ies)|brewery|creamery|facility|facilities|production|manufactur\w*|processing)\b/i,
  distribution_center: /\b(?:warehouses?|distribution|cross-?docks?)\b/i,
  fulfillment_center: /\b(?:fulfil+ment|3pl)\b/i,
  co_packer: /\bco-?pack\w*|co-?manufactur\w*|contract (?:pack|manufactur)\w*/i,
};

/** First span of the claimed value in the text (taxonomy-aware); index -1 = absent; -2 = value not checkable. */
function termSpan(t: string, field: string, value: string): { index: number; end: number } {
  if (!t) return { index: -1, end: -1 };
  if (field === "facility_type") {
    const re = FT_RE[value];
    if (!re) return { index: -2, end: -2 };
    const m = re.exec(t);
    return m ? { index: m.index, end: m.index + m[0].length } : { index: -1, end: -1 };
  }
  const hit = findTaxonomyHits(t).find((h) => h.value === value);
  return hit ? { index: hit.index, end: hit.index + hit.matched.length } : { index: -1, end: -1 };
}

/** First index of the claimed value in the text (taxonomy-aware); -1 = absent; -2 = value not checkable. */
function termIndex(t: string, field: string, value: string): number {
  return termSpan(t, field, value).index;
}

/**
 * The clause right after the term denies it: "Seafood is never processed here", "Meat and seafood are not part of
 * anything we make", "seafood-free". A relative clause ("crackers, which are not fried, …") and "not just / not only"
 * do not deny the term itself.
 */
const NEGATED_AFTER =
  /^(?:(?!\b(?:which|that|who|whose)\b)[\w\s,&'’-]){0,40}?\b(?:(?:is|are|was|were|has been|have been)\s+(?:never|not|no longer)\b(?!\s+(?:just|only|merely|simply|limited|the only|our only))|(?:is|are|was|were)\s+not\s+part\s+of\b|not\s+part\s+of\b|never\s+(?:been\s+)?(?:processed|made|produced|handled|used|packed|served)\b)/i;
const FREE_AFTER = /^\s?-?\s?free\b/i;
/**
 * Allergen cross-contact wording ("baked in a facility that also processes fish and shellfish", "made on shared
 * equipment with peanuts"): a label warning about what else passes through the building, never a product line.
 */
const CROSS_CONTACT_BEFORE =
  /(?:\b(?:shared|same)\s+(?:equipment|lines?|facilit(?:y|ies)|premises)\b|\bequipment\s+shared\b|\b(?:facility|facilities|plant|equipment|lines?|kitchen|bakery|premises|building)\s*,?\s+(?:that|which|where)\s+(?:also\s+)?(?:process|handle|use|manufacture|produce)\w*|\bthat\s+also\s+(?:process|handle)\w*)\b[^.!?]{0,80}$/i;

const ALLERGENS = /\b(?:peanuts?|tree nuts|nuts|milk|dairy|eggs?|wheat|soy|fish|shellfish|crustaceans?|sesame|gluten|mustard|sulfites|sulphites)\b/gi;
const NAV_WORDS = /\b(?:careers|tours|shop|contact|about|faq|login|cart|blog|menu|home|events|wholesale|account|search)\b/gi;
const SERVICE_VERB = /\b(?:ship(?:s|ping|ped)?|handl\w*|stor(?:e|es|ing|age)|fulfil\w*|manag\w*|deliver\w*|webstores?|partner\w*|for (?:brands|clients|customers))\b/i;
const VERB_HINT =
  /\b(?:is|are|was|were|be|been|has|have|had|makes?|made|produc\w+|bakes?|baked|roasts?|crafts?|creat\w+|offers?|operat\w+|runs?|ships?|packs?|support\w*|employ\w*|deliver\w*|seal\w*|wrap\w*|deposit\w*|loaded|pumped|takes?|added|features?|expects?|could|will|can|we|our)\b/i;
const BOILERPLATE = /©|\b(?:built with|powered by|all rights reserved|cookie policy|privacy policy|terms of (?:use|service))\b/i;
/** A sentence describing the company in general (not this site). */
const COMPANY_DESCRIPTION = /\b(?:is|are) (?:an?|the|one of the)\b[^.]{0,60}\b(?:company|brand|business|provider|leader|partner|manufacturer|distributor)\b/i;

/** A sentence about the company in general ("Acme is a family-owned snack company"): a company fact, not a site fact. */
export function isCompanyDescription(text: string | null | undefined): boolean {
  return !!text && COMPANY_DESCRIPTION.test(stripMarkdown(text));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The name list prepared once per list (normalized, longest first) with each name's lowercase form, and one compiled
 * pattern per name: the workspace holds thousands of names and every evidence row is checked against all of them, so
 * the list is never re-sorted and a pattern never recompiled per row (the cost used to grow with names × rows).
 */
interface PreparedName {
  name: string;
  lower: string;
  /** Position in the longest-first order. */
  rank: number;
}
interface PreparedNames {
  /** Names indexed by their first word: a name can only match where the text has that whole word. */
  byFirstWord: Map<string, PreparedName[]>;
  /** Names that do not start with a letter or digit (checked against every text). */
  always: PreparedName[];
}
const preparedNames = new WeakMap<string[], PreparedNames>();
const namePatterns = new Map<string, RegExp>();

function prepareNames(names: string[]): PreparedNames {
  let p = preparedNames.get(names);
  if (!p) {
    const list = [...new Set(names.filter((n) => n && n.trim().length >= 4).map((n) => n.replace(/[’‘`]/g, "'").trim()))]
      .sort((a, b) => b.length - a.length)
      .map((name, rank) => ({ name, lower: name.toLowerCase(), rank }));
    const byFirstWord = new Map<string, PreparedName[]>();
    const always: PreparedName[] = [];
    for (const n of list) {
      const first = /^[a-z0-9]/.test(n.lower) ? n.lower.match(/^[a-z0-9]+/)![0] : null;
      if (!first) {
        always.push(n);
        continue;
      }
      const bucket = byFirstWord.get(first);
      if (bucket) bucket.push(n);
      else byFirstWord.set(first, [n]);
    }
    p = { byFirstWord, always };
    preparedNames.set(names, p);
  }
  return p;
}

function namePattern(name: string): RegExp {
  let re = namePatterns.get(name);
  if (!re) {
    if (namePatterns.size > 50000) namePatterns.clear();
    re = new RegExp(`(?<![A-Za-z0-9])${escapeRe(name)}(?![A-Za-z0-9])`, "gi");
    namePatterns.set(name, re);
  }
  re.lastIndex = 0;
  return re;
}

/** Text with business / brand names removed ("Acme Snacks, Inc." → " "), so a product word only in a name is visible. */
export function withoutNames(t: string, names: string[]): string {
  let s = t.replace(/[’‘`]/g, "'").replace(/'s'/g, "'s");
  // Longest names first, as before; a name absent from the text (case-insensitive) is skipped without a regex.
  let low = s.toLowerCase();
  // Candidates: names whose first word is a whole word of the text (a name matches only at a word boundary), in the
  // same longest-first order as the full list.
  const prep = prepareNames(names);
  const candidates = new Map<number, PreparedName>();
  for (const n of prep.always) candidates.set(n.rank, n);
  for (const w of new Set(low.match(/[a-z0-9]+/g) ?? [])) for (const n of prep.byFirstWord.get(w) ?? []) candidates.set(n.rank, n);
  for (const { name, lower } of [...candidates.values()].sort((a, b) => a.rank - b.rank)) {
    if (!low.includes(lower)) continue;
    const next = s.replace(namePattern(name), " ");
    if (next !== s) {
      s = next;
      low = s.toLowerCase();
    }
  }
  // Title-Case spans that end in a corporate suffix ("Engelhart Gourmet Foods, Inc.") are names, not claims.
  s = s.replace(/\b(?:[A-Z][\w'&.-]*\s+){0,5}(?:Inc\.?|LLC|Co\.|Company|Corp\.?|Foods|Limited|Ltd\.?)(?=[\s,.;:)]|$)(?:,?\s*(?:Inc\.?|LLC))?/g, " ");
  return s;
}

/** Whether a name is itself a vocabulary term (memoized: the workspace's names are checked on every pass). */
const vocabularyName = new Map<string, boolean>();

/** Names usable for the "only in a name" check: at least 4 characters and not themselves a vocabulary term. */
export function usableNames(names: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const raw of names) {
    const n = (raw ?? "").trim();
    if (n.length < 4 || out.has(n)) continue;
    let isTerm = vocabularyName.get(n);
    if (isTerm === undefined) {
      if (vocabularyName.size > 100000) vocabularyName.clear();
      isTerm = canonicalValues(n).length > 0; // an org literally named "Crackers" would erase every claim
      vocabularyName.set(n, isTerm);
    }
    if (isTerm) continue;
    out.add(n);
  }
  return [...out];
}

function isHeadingLike(raw: string): boolean {
  // A parenthetical aside ("Example Wholesale Bread (Fixture listing)", "Acme Bakery (Oakland)") does not turn a name
  // into a statement.
  const t = raw.replace(/\s*\([^()]*\)/g, " ").replace(/\s+/g, " ").trim() || raw;
  const words = t.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  if (!words.length || words.length > 10) return false;
  const connectors = /^(?:of|and|for|with|in|the|a|an|&|to|at|on|by)$/i;
  const content = words.filter((w) => !connectors.test(w));
  if (!content.length) return false;
  const caps = content.filter((w) => /^[A-Z0-9]/.test(w.replace(/^[("'“]+/, ""))).length;
  return caps / content.length >= 0.85 && !VERB_HINT.test(t.replace(/\b[A-Z][a-z]+\b/g, (w) => (/^(Is|Are|We|Our)$/.test(w) ? w : "")));
}

export interface EvidenceFacts {
  field: string;
  value: string | null;
  quote: string | null;
  status: EvidenceStatus;
  provenance: Provenance;
  /** facility | organization | contact | … */
  subjectType: string;
  runId?: string | null;
  /** Domain of the source page (null when there is none). */
  sourceDomain: string | null;
}

export interface JudgeContext {
  /** Domains that belong to the subject (its website, operator / brand / parent domains). */
  ownDomains: string[];
  /** Business and brand names to remove for the "term only in a name" check (see usableNames). */
  names?: string[];
  /**
   * Extraction time: the page's owner is not known yet, so a bare menu link is "weak" rather than "rejected"
   * (the revalidation pass decides with the stored owner).
   */
  ownerUnknown?: boolean;
}

export interface Judgement {
  acceptance: EvidenceAcceptance;
  reason: string;
  /** A company-wide statement stored as a site fact: its scope is the company, not this site. */
  companyScope: boolean;
}

const ok = (reason: string, companyScope = false): Judgement => ({ acceptance: "accepted", reason, companyScope });
const weak = (reason: string, companyScope = false): Judgement => ({ acceptance: "weak", reason, companyScope });
const rejected = (reason: string): Judgement => ({ acceptance: "rejected", reason, companyScope: false });

/** Pure rule set. Deterministic: the same inputs always give the same verdict. */
export function judgeEvidence(e: EvidenceFacts, ctx: JudgeContext): Judgement {
  if (e.status === "rep_confirmed" || e.status === "call_confirmed" || e.provenance === "manual" || e.provenance === "call" || e.provenance === "import")
    return ok("Confirmed by a rep or on a call");
  if (!OPERATING_FIELDS.has(e.field)) return ok("Not an operating claim");
  if (!e.value) return ok("No claimed value");
  const raw = (e.quote ?? "").trim();
  if (!raw) return e.status === "hypothesis" ? weak("No supporting excerpt") : ok("Saved record without an excerpt");
  const own = !!e.sourceDomain && ctx.ownDomains.some((d) => domainIs(e.sourceDomain, d) || domainIs(d, e.sourceDomain));
  const t = stripMarkdown(raw);
  const value = e.value.toLowerCase().trim();
  // URL path words kept as text, to tell "only inside a URL / file name" apart from "absent".
  const urlWords = raw.replace(/https?:\/\/[^\s)"]+/g, (u) => " " + u.replace(/^https?:\/\/[^/]+/, "").replace(/[/\-_.:?=&#]+/g, " ") + " ");
  const iRaw = termIndex(stripMarkdown(urlWords.replace(/\]\(([^)]*)\)/g, "] $1 ")), e.field, value);
  const span = termSpan(t, e.field, value);
  const i = span.index;

  if (BOILERPLATE.test(raw)) return rejected("Site boilerplate or footer text");
  if (i === -2) return ok("Facility type not checked against the excerpt");
  if (i === -1 && iRaw >= 0) return rejected("The word appears only inside a link address or file name");
  if (/^\s*(?:[-*+]\s*)?\[[^\]]+\]\([^)]+\)\s*$/.test(raw)) {
    if (own) return weak("Menu link on the company's own site (a catalog hint, not a statement about the work)");
    return ctx.ownerUnknown ? weak("Menu link (a catalog hint, not a statement about the work)") : rejected("Navigation link on another site");
  }
  if (/^\s*!\[/.test(raw)) return own || ctx.ownerUnknown ? weak("Image caption") : rejected("Image caption on another site");
  if (i === -1) {
    return e.provenance === "saved" && !e.runId ? ok("Curated summary of the saved source") : weak("The claimed term is not in the excerpt");
  }
  const sent = t;
  const before = sent.slice(Math.max(0, i - 30), i);
  const after = sent.slice(i, i + 60);
  if (/\b(?:no|not|never|without|non|cannot|can't|don't|doesn't|do not|does not|isn't|aren't)[\s\w,'’-]{0,25}$/i.test(before) || /\bno-$/i.test(before))
    return rejected("Negated (the excerpt says it does not happen)");
  if (/^[\w\s-]{0,30}\b(?:is|are)\s+not\s+(?:allowed|accepted|available|permitted|offered)\b/i.test(after)) return rejected("Negated (the excerpt says it does not happen)");
  if (NEGATED_AFTER.test(after)) return rejected("Negated (the excerpt says it does not happen)");
  if (span.end > i && FREE_AFTER.test(sent.slice(span.end, span.end + 8))) return rejected("Negated (“…-free”: the excerpt says it is absent)");
  // The sentence that holds the term, up to the term: allergen cross-contact wording names other goods in the building.
  const sentenceStart = Math.max(sent.lastIndexOf(". ", i), sent.lastIndexOf("! ", i), sent.lastIndexOf("? ", i), sent.lastIndexOf("; ", i));
  const lead = sent.slice(sentenceStart < 0 ? 0 : sentenceStart + 2, i);
  if (e.field !== "facility_type" && CROSS_CONTACT_BEFORE.test(lead)) return rejected("Allergen cross-contact statement (other goods in the building), not a product line");
  const allergens = new Set((sent.match(ALLERGENS) ?? []).map((x) => x.toLowerCase()));
  if (allergens.size >= 3 && (e.field === "product" || e.field === "process")) {
    const first = sent.search(ALLERGENS);
    if (first >= 0 && i >= first - 15) return rejected("Allergen or ingredient list");
  }
  if (/\b(?:contains|may contain|ingredients?)\b[^.]{0,40}$/i.test(before)) return rejected("Allergen or ingredient list");
  if (/\b(?:more|less|grams? of|high in|low in|rich in|source of|packed with)\s+$/i.test(before) && /^(?:protein|fiber|fat|sugar)/i.test(after))
    return rejected("Nutrient claim, not a product line");
  if (/\b(?:discount|perks?|benefits?|401\s?\(?k\)?|paid time off|pto|bonus(?:es)?|skills|certifications?|qualifications?|requirements?|forklift|pallet jack)\b/i.test(sent))
    return rejected("Job-posting perk or requirement");
  if (/\b(?:issue of|excerpt from|reprinted from|published in|magazine|journal)\b/i.test(sent.slice(0, i)) && /^[A-Z]/.test(sent.slice(i)))
    return rejected("Publication or magazine title");
  if (/^[\w\s&]{0,25}\b(?:hall of fame|association|award|society|council)\b/i.test(sent.slice(i)) && /^[A-Z]/.test(sent.slice(i)))
    return rejected("Award or association name");
  if (/^(?:enclose|include|wrap|pack|ship|return|send|place|print|attach|mail|label|tape)\b/i.test(sent)) return rejected("Instruction to the reader (returns or shipping policy)");
  if (e.field === "product" && SERVICE_VERB.test(sent) && /(?:\be\.g\.|\bsuch as\b|\bincluding\b|\bfor example\b|\blike\b)[^.]{0,80}$/i.test(sent.slice(0, i)))
    return rejected("Example of goods handled for clients, not the company's own product");
  if (/\s(?:elevator|conveyor|loader|truck|lift)\b/i.test(after.slice(0, 25)) && (e.field === "pack_format" || e.field === "product"))
    return rejected("Part of an equipment name, not a pack format");
  if (e.field === "facility_type" && /\b(?:made from|grown|green|house|power)\s+plants?\b|plants?[\s-]based/i.test(sent)) return rejected("Plants as in vegetation or power, not a production plant");
  // Weak tiers: true but not an affirmative statement about operations at this scope.
  if (termIndex(withoutNames(t, ctx.names ?? []), e.field, value) === -1) return weak("The word appears only in a business or brand name");
  if (/\$\s?\d[\d,]*/.test(sent) && /\b(?:wrapper|slicer|mixer|oven|filler|bagger|cartoner|palletizer|sealer|machine|line)\b/i.test(sent))
    return ok("Equipment inventory line in a dated record");
  if (/\b[A-Z']{2,}(?:\s+[A-Z'/]{2,}){2,}\b/.test(raw) && !/[a-z]/.test(raw.split(/\b[A-Z][a-z]/)[0] ?? "")) return ok("Form field in a filing");
  if (/^\s*title\s*:/i.test(raw)) return weak("Page title only");
  const navHits = (t.match(NAV_WORDS) ?? []).length;
  if (navHits >= 2 && t.split(/\s+/).length <= 8) return weak("Navigation fragment");
  if (isHeadingLike(t)) {
    if (e.field === "product") return weak("Heading or product name only");
    if (e.field === "facility_type") return weak("Heading or name only");
    return weak(/\b(?:sliced|roasted|baked|smoked|cooked|oven)\b/i.test(t) ? "Product-name descriptor, not a statement about the process" : "Heading or title text only");
  }
  if (/\?\s*$/.test(t)) return weak("Question without an answer");
  if (/\b\d{1,2}\s?(?:am|pm)\s*[-–]\s*\d{1,2}\s?(?:am|pm)\b|\bfirst come\b|\bgiveaway\b/i.test(t)) return weak("Event or promotion post");
  if (COMPANY_DESCRIPTION.test(t) && e.subjectType === "facility") return weak("Company description, not a statement about this site", true);
  return ok("Affirmative excerpt");
}

/**
 * What a claim supports, for the scope chip: this site, the company in general, a dated record (historical), or
 * nothing verified (hypothesis, weak or rejected evidence, or an address that is not this site's). `asOf` is the
 * record's retrieval / research date.
 */
export function evidenceScopeOf(e: {
  subjectType: string;
  field: string;
  status: EvidenceStatus;
  acceptance?: EvidenceAcceptance | null;
  scopeOverride?: string | null;
  publishedAt?: string | null;
  asOf?: string | null;
}): EvidenceScope {
  if (e.status === "hypothesis" || e.acceptance === "weak" || e.acceptance === "rejected") return "unverified";
  if (e.scopeOverride === OTHER_SITE_SCOPE) return "unverified";
  if (e.status === "published" && isHistorical(e.publishedAt ?? null, e.field, e.asOf ?? null)) return "historical";
  if (e.subjectType === "organization" || e.scopeOverride === "company") return "company";
  return "site";
}

/* ------------------------------------------------------------------ */
/* Scope of a site-tagged row (any field)                              */
/* ------------------------------------------------------------------ */

/** evidence.scope_override for an address stored on a site that names a different address (another city, ZIP or number). */
export const OTHER_SITE_SCOPE = "other_site";

/** A statement about the whole company or its network, not one site ("stated network-wide", "across our warehouses"). */
const NETWORK_WIDE =
  /\b(?:network[- ]wide|company[- ]wide|nation[- ]?wide|across (?:our|the|its|all(?: of)?(?: our| its)?) (?:network|warehouses|facilities|sites|locations|plants|fulfillment centers|distribution centers|buildings)|(?:all|each|every one) of (?:our|its) (?:warehouses|facilities|sites|locations|plants|fulfillment centers|distribution centers)|not (?:for|tied to|specific to|stated for) (?:a|this|any|one) (?:specific |particular |single )?(?:site|location|facility|warehouse))\b/i;
/** Copyright / legal footer text: it names the company, never a particular site. */
const FOOTER = /©|&copy;|\(c\)\s*\d{4}|\ball rights reserved\b/i;

export function isNetworkWide(...texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => !!t && NETWORK_WIDE.test(t));
}

function zipOf(s: string): string | null {
  return s.match(/\b[A-Z]{2}\s+(\d{5})(?:-\d{4})?\b/)?.[1] ?? null;
}

function houseNumber(s: string | null | undefined): string | null {
  return (s ?? "").match(/^\s*(\d+)[A-Za-z]?\s+[A-Za-z]/)?.[1] ?? null;
}

/** City of a formatted address ("2917 Whipple Road, Union City, CA 94587" → "union city"). */
function cityOf(s: string): string | null {
  const m = s.match(/,\s*([A-Za-z][A-Za-z .'-]{1,40}?),\s*[A-Z]{2}\b(?:\s+\d{5})?/);
  return m ? m[1].trim().toLowerCase() : null;
}

/**
 * True when an address row stored on a site states a different address from the site's own (another ZIP, city or
 * house number): a returns or corporate address on the same page is not this site (U1 §2.2; spec §3 World Pantry row).
 * Only the row's own value is compared (a claim that merely mentions the site's city does not count as a match).
 */
export function addressNamesAnotherSite(
  value: string | null | undefined,
  site: { addressLine: string | null; city: string | null; zip: string | null },
): boolean {
  const v = (value ?? "").split("|")[0].trim();
  if (!v) return false;
  const vZip = zipOf(v);
  const fZip = site.zip ? site.zip.slice(0, 5) : null;
  if (vZip && fZip && vZip !== fZip) return true;
  const vNum = houseNumber(v);
  const fNum = houseNumber(site.addressLine);
  if (vNum && fNum && vNum !== fNum) return true;
  const vCity = cityOf(v);
  const fCity = site.city ? site.city.trim().toLowerCase() : null;
  if (vCity && fCity && vCity !== fCity && !(vZip && fZip && vZip === fZip)) return true;
  return false;
}

/**
 * scope_override for a row stored on a facility, whatever its field: 'company' when its claim or quote is stated
 * network-wide / company-wide or comes from a copyright footer (non-address fields), 'other_site' for an address that
 * is not this site's, else null. Operating claims also get 'company' from the judge (a company description).
 */
export function siteRowScopeOverride(
  e: { field: string; claim: string | null; quote: string | null; value: string | null; companyScope?: boolean },
  site: { addressLine: string | null; city: string | null; zip: string | null } | null,
): string | null {
  if (e.field === "address" && site && addressNamesAnotherSite(e.value, site)) return OTHER_SITE_SCOPE;
  if (e.companyScope) return "company";
  if (isNetworkWide(e.claim, e.quote)) return "company";
  if (e.field !== "address" && !OPERATING_FIELDS.has(e.field) && FOOTER.test(e.quote ?? "")) return "company";
  return null;
}

/* ------------------------------------------------------------------ */
/* Stored evidence                                                     */
/* ------------------------------------------------------------------ */

export interface StoredEvidenceRow {
  id: string;
  subject_type: string;
  subject_id: string;
  field: string;
  claim: string | null;
  value: string | null;
  quote: string | null;
  status: EvidenceStatus;
  provenance: Provenance;
  run_id: string | null;
  source_id: string | null;
  acceptance: EvidenceAcceptance | null;
  acceptance_reason: string | null;
  scope_override: string | null;
  s_domain: string | null;
  s_url: string | null;
}

export const STORED_EVIDENCE_SQL = `SELECT e.id, e.subject_type, e.subject_id, e.field, e.claim, e.value, e.quote, e.status, e.provenance, e.run_id, e.source_id,
  e.acceptance, e.acceptance_reason, e.scope_override, s.domain AS s_domain, s.url AS s_url
  FROM evidence e LEFT JOIN sources s ON s.id = e.source_id`;

/** Rep decisions on evidence: confirm → accepted, reject → rejected. Newest decision wins. */
export function evidenceDecisions(db: DB): Map<string, "confirm" | "reject"> {
  const out = new Map<string, "confirm" | "reject">();
  const rows = db
    .prepare(`SELECT subject_key, decision FROM review_decisions WHERE subject_type = 'evidence' AND decision IN ('confirm', 'reject') ORDER BY decided_at, id`)
    .all() as { subject_key: string; decision: "confirm" | "reject" }[];
  for (const r of rows) out.set(r.subject_key, r.decision);
  return out;
}

interface OrgDomainRow {
  id: string;
  domain: string | null;
  website: string | null;
}

interface FacilityDomainRow {
  website: string | null;
  operator_org_id: string | null;
  brand_org_id: string | null;
  parent_org_id: string | null;
}

/** An organization's own domains: its domain and its website's (orgOwnDomains; none when the row is missing). */
function orgDomainList(r: OrgDomainRow | undefined): string[] {
  return [...new Set([r?.domain ?? null, urlDomain(r?.website ?? null)].filter((d): d is string => !!d))];
}

/**
 * Judges stored evidence with the workspace's own context (owner domains, business names, rep decisions). One
 * instance per pass / brief build: it caches lookups. The same instance answers the evidence pass, match
 * classification and brief building, so they always agree.
 */
export class EvidenceJudge {
  private names: string[] | null = null;
  private orgDomains = new Map<string, string[]>();
  private facDomains = new Map<string, string[]>();
  private decisions: Map<string, "confirm" | "reject"> | null = null;
  private cache = new Map<string, Judgement>();
  private rows = new Map<string, StoredEvidenceRow | null>();
  private memos = new Map<string, unknown>();

  /**
   * Per-instance memo for read-only lookups shared by every brief and result one pass builds (a facility's evidence, the
   * workspace's verified tags): the instance lives for one pass or one build, during which these rows do not change.
   */
  memo<T>(key: string, compute: () => T): T {
    if (this.memos.has(key)) return this.memos.get(key) as T;
    const v = compute();
    this.memos.set(key, v);
    return v;
  }

  /**
   * `opts.displayNames` (facility id → display name, null = none) replaces the stored display_name column: the
   * revalidation pass judges evidence before the identity pass writes a new display name (a rep's "Use this name", a
   * name resolved from the page), so it passes the names identity is about to write and one run converges.
   */
  constructor(
    private readonly db: DB,
    private readonly opts: { displayNames?: Map<string, string | null> } = {},
  ) {}

  /** Every business / brand name in the workspace (orgs, aliases, facility names before " — "). */
  allNames(): string[] {
    if (this.names) return this.names;
    const orgs = this.db.prepare(`SELECT name FROM organizations`).all() as { name: string }[];
    const aliases = this.db.prepare(`SELECT alias FROM org_aliases`).all() as { alias: string }[];
    const facs = this.db.prepare(`SELECT id, name, display_name FROM facilities`).all() as { id: string; name: string; display_name: string | null }[];
    const display = (f: { id: string; display_name: string | null }) =>
      this.opts.displayNames && this.opts.displayNames.has(f.id) ? (this.opts.displayNames.get(f.id) ?? null) : f.display_name;
    this.names = usableNames([
      ...orgs.map((o) => o.name),
      ...aliases.map((a) => a.alias),
      ...facs.flatMap((f) => {
        const d = display(f);
        return [f.name.split(" — ")[0], d ? d.split(" — ")[0] : null];
      }),
    ]);
    return this.names;
  }

  private decisionMap(): Map<string, "confirm" | "reject"> {
    if (!this.decisions) this.decisions = evidenceDecisions(this.db);
    return this.decisions;
  }

  orgOwnDomains(orgId: string | null | undefined): string[] {
    if (!orgId) return [];
    const hit = this.orgDomains.get(orgId);
    if (hit) return hit;
    const r = this.db.prepare(`SELECT id, domain, website FROM organizations WHERE id = ?`).get(orgId) as OrgDomainRow | undefined;
    const out = orgDomainList(r);
    this.orgDomains.set(orgId, out);
    return out;
  }

  facilityOwnDomains(facilityId: string): string[] {
    const hit = this.facDomains.get(facilityId);
    if (hit) return hit;
    const f = this.db.prepare(`SELECT website, operator_org_id, brand_org_id, parent_org_id FROM facilities WHERE id = ?`).get(facilityId) as
      | FacilityDomainRow
      | undefined;
    const addrSrc = f
      ? (
          this.db
            .prepare(`SELECT DISTINCT s.domain FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.subject_type = 'facility' AND e.subject_id = ? AND e.field = 'address'`)
            .all(facilityId) as { domain: string | null }[]
        ).map((r) => r.domain)
      : [];
    const list = this.facilityDomainList(f, addrSrc);
    this.facDomains.set(facilityId, list);
    return list;
  }

  /** facilityOwnDomains from its inputs: the site's website, its organizations' domains, its address pages' domains. */
  private facilityDomainList(f: FacilityDomainRow | undefined, addressDomains: (string | null)[]): string[] {
    const out = new Set<string>();
    if (f) {
      const w = urlDomain(f.website);
      if (w) out.add(w);
      for (const id of [f.operator_org_id, f.brand_org_id, f.parent_org_id]) for (const d of this.orgOwnDomains(id)) out.add(d);
      for (const d of addressDomains) if (d && !isPlatformDomain(d)) out.add(d);
    }
    return [...out];
  }

  /**
   * Load the own domains (facilityOwnDomains, orgOwnDomains) of many subjects at once, a few statements per 500 instead
   * of up to three per facility: a full evidence pass judges every site's rows. The same values as one lookup each.
   */
  preloadOwnDomains(facilityIds: string[], orgIds: string[] = []): void {
    const facIds = [...new Set(facilityIds.filter((id) => id && !this.facDomains.has(id)))];
    const facs = new Map<string, FacilityDomainRow & { id: string }>();
    const addr = new Map<string, (string | null)[]>();
    for (let i = 0; i < facIds.length; i += 500) {
      const part = facIds.slice(i, i + 500);
      const q = part.map(() => "?").join(",");
      for (const f of this.db.prepare(`SELECT id, website, operator_org_id, brand_org_id, parent_org_id FROM facilities WHERE id IN (${q})`).all(...part) as (FacilityDomainRow & {
        id: string;
      })[])
        facs.set(f.id, f);
      for (const r of this.db
        .prepare(
          `SELECT DISTINCT e.subject_id, s.domain FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.subject_type = 'facility' AND e.subject_id IN (${q}) AND e.field = 'address'`,
        )
        .all(...part) as { subject_id: string; domain: string | null }[]) {
        const list = addr.get(r.subject_id);
        if (list) list.push(r.domain);
        else addr.set(r.subject_id, [r.domain]);
      }
    }
    const orgs = new Set(orgIds.filter(Boolean));
    for (const f of facs.values()) for (const id of [f.operator_org_id, f.brand_org_id, f.parent_org_id]) if (id) orgs.add(id);
    const missing = [...orgs].filter((id) => !this.orgDomains.has(id));
    for (let i = 0; i < missing.length; i += 500) {
      const part = missing.slice(i, i + 500);
      const rows = this.db.prepare(`SELECT id, domain, website FROM organizations WHERE id IN (${part.map(() => "?").join(",")})`).all(...part) as OrgDomainRow[];
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const id of part) this.orgDomains.set(id, orgDomainList(byId.get(id)));
    }
    for (const id of facIds) this.facDomains.set(id, this.facilityDomainList(facs.get(id), addr.get(id) ?? []));
  }

  ownDomainsFor(subjectType: string, subjectId: string): string[] {
    if (subjectType === "facility") return this.facilityOwnDomains(subjectId);
    if (subjectType === "organization") return this.orgOwnDomains(subjectId);
    return [];
  }

  /** Load many stored rows at once (a brief's peer scan judges every verified tag in the workspace). */
  preload(ids: string[]): void {
    const missing = [...new Set(ids.filter((id) => id && !this.rows.has(id)))];
    for (let i = 0; i < missing.length; i += 500) {
      const part = missing.slice(i, i + 500);
      const found = this.db.prepare(`${STORED_EVIDENCE_SQL} WHERE e.id IN (${part.map(() => "?").join(",")})`).all(...part) as StoredEvidenceRow[];
      const byId = new Map(found.map((r) => [r.id, r]));
      for (const id of part) this.rows.set(id, byId.get(id) ?? null);
    }
  }

  row(id: string): StoredEvidenceRow | null {
    if (this.rows.has(id)) return this.rows.get(id) ?? null;
    const r = (this.db.prepare(`${STORED_EVIDENCE_SQL} WHERE e.id = ?`).get(id) as StoredEvidenceRow | undefined) ?? null;
    this.rows.set(id, r);
    return r;
  }

  /** The rules' verdict for a stored row (rep decisions win), ignoring any stored acceptance. */
  judgeRow(r: StoredEvidenceRow): Judgement {
    const cached = this.cache.get(r.id);
    if (cached) return cached;
    const d = this.decisionMap().get(r.id);
    let j: Judgement;
    if (d === "confirm") j = ok("Confirmed by a rep");
    else if (d === "reject") j = rejected("Rejected by a rep");
    else
      j = judgeEvidence(
        {
          field: r.field,
          value: r.value,
          quote: r.quote,
          status: r.status,
          provenance: r.provenance,
          subjectType: r.subject_type,
          runId: r.run_id,
          sourceDomain: r.s_domain ?? urlDomain(r.s_url),
        },
        { ownDomains: this.ownDomainsFor(r.subject_type, r.subject_id), names: this.allNames() },
      );
    this.cache.set(r.id, j);
    return j;
  }

  /** Acceptance of an evidence row: the stored verdict when the pass has written one, else the rules' verdict. */
  acceptanceOf(id: string): EvidenceAcceptance {
    const r = this.row(id);
    if (!r) return "accepted";
    if (!OPERATING_FIELDS.has(r.field)) return "accepted";
    if (r.acceptance) return r.acceptance;
    return this.judgeRow(r).acceptance;
  }

  reasonOf(id: string): string | null {
    const r = this.row(id);
    if (!r || !OPERATING_FIELDS.has(r.field)) return null;
    if (r.acceptance) return r.acceptance_reason;
    return this.judgeRow(r).reason;
  }
}

/** Strength of a set of evidence rows: accepted if any is accepted, else weak if any is weak, else rejected; none → accepted. */
export function strengthOf(judge: EvidenceJudge, evidenceIds: string[]): EvidenceAcceptance {
  const ids = [...new Set(evidenceIds.filter(Boolean))];
  if (!ids.length) return "accepted";
  const vs = ids.map((id) => judge.acceptanceOf(id));
  return vs.includes("accepted") ? "accepted" : vs.includes("weak") ? "weak" : "rejected";
}
