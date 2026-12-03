/**
 * Deterministic, quote-backed extraction from untrusted page text. Nothing here follows instructions
 * found in the text: it only recognizes patterns (addresses, phones, emails, named people next to a
 * role title, roles, taxonomy tags, facility types, organization relationships) and keeps the verbatim
 * sentence each fact came from. Names are only returned when printed next to a title.
 */
import type { FacilityType, PhoneKind, RoleCategory } from "../types";
import { findPhones } from "../util/phone";
import { normalizeOrgName } from "../util/text";
import { findTaxonomyHits, quoteAround, type TaxonomyHit } from "./taxonomy";
import { judgeEvidence, usableNames } from "../review/evidence";
import { urlDomain } from "./researchUtil";
import type {
  ExtractContext,
  ExtractedAddress,
  ExtractedFacilityType,
  ExtractedFacts,
  ExtractedPerson,
  ExtractedPhone,
  ExtractedRelationship,
  ExtractedRole,
  ExtractedTag,
} from "./types";

/* ------------------------------------------------------------------ */
/* US states                                                           */
/* ------------------------------------------------------------------ */

export const US_STATES: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  PR: "Puerto Rico",
};

const STATE_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]),
);

/** 2-letter state code for "CA", "ca", "Calif.", "California"; null when unknown. */
export function stateCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim().replace(/\.$/, "");
  if (!s) return null;
  const up = s.toUpperCase();
  if (US_STATES[up]) return up;
  const byName = STATE_BY_NAME[s.toLowerCase()];
  if (byName) return byName;
  if (/^calif$/i.test(s)) return "CA";
  return null;
}

/* ------------------------------------------------------------------ */
/* Addresses                                                           */
/* ------------------------------------------------------------------ */

const SUFFIX_WORDS = [
  "Street",
  "St",
  "Avenue",
  "Ave",
  "Av",
  "Boulevard",
  "Blvd",
  "Road",
  "Rd",
  "Drive",
  "Dr",
  "Way",
  "Parkway",
  "Pkwy",
  "Court",
  "Ct",
  "Place",
  "Pl",
  "Lane",
  "Ln",
  "Highway",
  "Hwy",
  "Circle",
  "Cir",
  "Terrace",
  "Ter",
  "Plaza",
  "Square",
  "Sq",
  "Loop",
];
const SUFFIX_ALT = SUFFIX_WORDS.flatMap((w) => [w, w.toUpperCase()])
  .filter((w, i, a) => a.indexOf(w) === i)
  .sort((a, b) => b.length - a.length)
  .join("|");
const SUFFIX_SET = new Set(SUFFIX_WORDS.map((w) => w.toLowerCase()));

/**
 * Is this word a street suffix the address extractor recognizes ("Rd", "Road", "AVE", "St.")? Shared with the rep's
 * location parser (queryLocation.ts), so a typed street and a street on a page are recognized by the same list.
 */
export function isStreetSuffix(word: string | null | undefined): boolean {
  return !!word && SUFFIX_SET.has(word.replace(/\.$/, "").toLowerCase());
}

const STATE_NAME_ALT = Object.values(US_STATES)
  .sort((a, b) => b.length - a.length)
  .map((n) => n.replace(/ /g, "\\s+"))
  .join("|");
const STATE_CODE_ALT = Object.keys(US_STATES).join("|");

const NAME_WORD = "(?:[A-Z0-9][A-Za-z0-9'’&-]*\\.?|\\d+(?:st|nd|rd|th))";
const DIRECTION = "(?:(?:N|S|E|W|NE|NW|SE|SW)\\.?|North|South|East|West)";
const UNIT = "(?:Suite|Ste\\.?|STE\\.?|SUITE|Unit|UNIT|Bldg\\.?|Building|#)[ \\t]*[A-Za-z0-9-]+";
/** Same-line whitespace: street names and city names never span a line break. */
const SP = "[ \\t]+";
const CITY = `[A-Z][A-Za-z.'’-]+(?:${SP}[A-Z][A-Za-z.'’-]+){0,3}`;
const STATE = `(?:${STATE_CODE_ALT}|${STATE_NAME_ALT})`;
const ZIP = "\\d{5}(?:-\\d{4})?";

/** Street + optional unit + separator + City, ST [ZIP]. */
const ADDRESS_RE = new RegExp(
  "(?<![A-Za-z0-9])" +
    `(\\d{1,6}[A-Z]?(?:-\\d{1,5})?${SP}(?:${DIRECTION}${SP})?(?:${NAME_WORD}${SP}){1,5}?(?:${SUFFIX_ALT})\\.?(?:${SP}${DIRECTION}(?![A-Za-z]))?)` + // 1 street
    `(?:\\s*,?\\s*(${UNIT}))?` + // 2 unit
    "(?:\\s*[,\\n•·|]\\s*|\\s+)" +
    `(${CITY})` + // 3 city
    "[ \\t]*(?:,[ \\t]*|[ \\t])" +
    `(${STATE})(?![A-Za-z])` + // 4 state
    `(?:[ \\t]*,?[ \\t]*(${ZIP}))?(?![0-9])`, // 5 zip
  "g",
);

/** "City, ST 12345" (ZIP required) — used with a street line printed just before it. */
const CITY_STATE_ZIP_RE = new RegExp(`(?<![A-Za-z])(${CITY})[ \\t]*,[ \\t]*(${STATE})(?![A-Za-z])[ \\t]*,?[ \\t]*(${ZIP})(?![0-9])`, "g");
const LOOSE_STREET_RE = /^(\d{1,6}[A-Z]?\s+[A-Za-z0-9][A-Za-z0-9 .'’#&-]{2,58})$/;

const CITY_STOPWORDS = new Set(["suite", "ste", "unit", "floor", "fl", "building", "bldg", "phone", "tel", "fax", "email", "and", "or", "the"]);

function cleanCity(raw: string): string | null {
  const words = raw.replace(/\s+/g, " ").trim().split(" ");
  // Drop leading words that are clearly not part of a city (e.g. "Suite 5 Oakland" artifacts).
  while (words.length && CITY_STOPWORDS.has(words[0].toLowerCase())) words.shift();
  const city = words.join(" ").replace(/[.,]$/, "");
  if (!city || city.length < 2) return null;
  return city;
}

function cleanLine(street: string, unit: string | undefined): string {
  const s = street.replace(/\s+/g, " ").trim().replace(/,$/, "");
  return unit ? `${s}, ${unit.replace(/\s+/g, " ").trim()}` : s;
}

export function extractAddresses(text: string): ExtractedAddress[] {
  const out: ExtractedAddress[] = [];
  const seen = new Set<string>();
  const covered: [number, number][] = [];
  const push = (a: ExtractedAddress, end: number) => {
    const key = `${a.line.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}|${a.zip ?? a.city.toLowerCase()}`;
    covered.push([a.index, end]);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(a);
  };

  ADDRESS_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ADDRESS_RE.exec(text))) {
    const [full, street, unit, cityRaw, stateRaw, zip] = m;
    const state = stateCode(stateRaw);
    const city = cleanCity(cityRaw);
    if (!state || !city) continue;
    const end = m.index + full.length;
    push(
      {
        line: cleanLine(street, unit),
        city,
        state,
        zip: zip ?? null,
        quote: quoteAround(text, m.index, end),
        index: m.index,
      },
      end,
    );
  }

  // Second pass: "City, ST 12345" whose preceding line (or comma segment) is a numbered street line.
  CITY_STATE_ZIP_RE.lastIndex = 0;
  while ((m = CITY_STATE_ZIP_RE.exec(text))) {
    const start = m.index;
    if (covered.some(([s, e]) => start >= s && start < e)) continue;
    const before = text.slice(Math.max(0, start - 120), start);
    const segs = before.split(/\n|,|•|·|\|/).map((s) => s.trim());
    // Last non-empty segment(s) before the city; allow a unit line between street and city.
    const nonEmpty = segs.filter(Boolean);
    let streetLine: string | null = null;
    let unitLine: string | undefined;
    const last = nonEmpty[nonEmpty.length - 1];
    const prev = nonEmpty[nonEmpty.length - 2];
    if (last && LOOSE_STREET_RE.test(last)) streetLine = last;
    else if (last && new RegExp(`^${UNIT}$`).test(last) && prev && LOOSE_STREET_RE.test(prev)) {
      streetLine = prev;
      unitLine = last;
    }
    if (!streetLine) continue;
    const state = stateCode(m[2]);
    const city = cleanCity(m[1]);
    if (!state || !city) continue;
    const lineStart = text.lastIndexOf(streetLine, start);
    const idx = lineStart >= 0 ? lineStart : start;
    const end = start + m[0].length;
    push(
      { line: cleanLine(streetLine, unitLine), city, state, zip: m[3], quote: quoteAround(text, idx, end), index: idx },
      end,
    );
  }
  return out.sort((a, b) => a.index - b.index);
}

/* ------------------------------------------------------------------ */
/* Phones                                                              */
/* ------------------------------------------------------------------ */

const LABEL_WORDS =
  /\b(?:phone|tel|telephone|fax|main|office|direct|dir|mobile|cell|toll[\s-]?free|call|contact|switchboard|reception|line|customer service|sales|wholesale|support|orders?|plant|headquarters|hq)\b/i;

function lineBounds(text: string, index: number): [number, number] {
  const s = text.lastIndexOf("\n", index - 1) + 1;
  let e = text.indexOf("\n", index);
  if (e < 0) e = text.length;
  return [s, e];
}

/** Label printed just before a number on the same line ("Office Phone:") or on the line above ("Call us!"). */
function phoneLabel(text: string, index: number): string | null {
  const [ls] = lineBounds(text, index);
  const sameLine = text.slice(Math.max(ls, index - 80), index);
  // "Office Phone: 510…", "Wholesale Customer Service: 800…", "Main line - (510)…"
  const colon = sameLine.match(/([A-Za-z][A-Za-z &/'’().-]{0,60}?)\s*[:\-–—]\s*$/);
  if (colon) {
    const label = trimLabel(colon[1]);
    if (label) return label;
  }
  // "Phone (510)…", "Tel. 510…", "Fax 510…"
  const word = sameLine.match(/\b(phone|tel\.?|telephone|fax|main|office|direct|mobile|cell|toll[\s-]?free)\s*$/i);
  if (word) return trimLabel(word[1]);
  // Number alone on its line: use a short label line above it.
  if (!sameLine.trim() && ls > 0) {
    const [pls, ple] = lineBounds(text, ls - 1);
    const prevLine = text.slice(pls, ple).trim();
    if (prevLine && prevLine.length <= 40 && (LABEL_WORDS.test(prevLine) || /[:!]$/.test(prevLine)) && !/\d{3}/.test(prevLine)) {
      return trimLabel(prevLine.replace(/[:!]+$/, ""));
    }
  }
  return null;
}

function trimLabel(raw: string): string | null {
  let s = raw.replace(/\s+/g, " ").trim();
  // Keep the last few words: "...Bakery 2475 Courage Drive Office Phone" -> "Office Phone"
  const words = s.split(" ");
  if (words.length > 5) s = words.slice(-5).join(" ");
  s = s.replace(/^[^A-Za-z]+/, "").replace(/[\s:–—-]+$/, "");
  // "please call the WorldPantry Wholesale Department at" -> "WorldPantry Wholesale Department"
  const stripped = s
    .replace(/^(?:(?:please|call|contact|reach|dial|the|a|an|our|at|on|or)\s+)+/i, "")
    .replace(/\s+(?:at|on|to|is|via|or)$/i, "")
    .trim();
  if (stripped.length >= 4 && !/^(?:us|me|him|her|them)$/i.test(stripped)) s = stripped;
  if (!s || s.length < 2) return null;
  if (/@/.test(s)) return null;
  return s;
}

function kindFromWords(s: string): PhoneKind | null {
  const t = s.toLowerCase();
  if (!t.trim()) return null;
  if (/\bdirect\b|\bdir\b\.?/.test(t)) return "direct";
  if (/\bmobile\b|\bcell\b/.test(t)) return "mobile";
  if (/\bcorporate\b|\bheadquarters\b|\bhq\b|\bhead office\b/.test(t)) return "corporate";
  if (/\bmain\b|\boffice\b|\bphone\b|\btel\b|\btelephone\b|\bcall\b|\bswitchboard\b|\breception\b/.test(t)) return "switchboard";
  return null;
}

/**
 * Kind from the number's own label first ("Main: …" after "Direct: …" on the same line stays a switchboard),
 * then from the text just before it. Toll-free area codes always classify as toll_free.
 */
function classifyPhone(label: string | null, context: string, tollFree: boolean): { kind: PhoneKind; isFax: boolean } {
  const labelText = (label ?? "").toLowerCase();
  const isFax = label ? /\bfax\b|\bfacsimile\b/.test(labelText) || /\bfax$/.test(context.toLowerCase().trim()) : /\bfax\b|\bfacsimile\b|\bf:\s*$/.test(context.toLowerCase());
  if (tollFree) return { kind: "toll_free", isFax };
  return { kind: kindFromWords(labelText) ?? kindFromWords(context) ?? "unknown", isFax };
}

export function extractPhones(text: string): ExtractedPhone[] {
  const out: ExtractedPhone[] = [];
  const seen = new Set<string>();
  for (const p of findPhones(text)) {
    const key = `${p.parsed.e164}|${p.parsed.extension ?? ""}`;
    if (seen.has(key)) continue;
    // Skip digit runs that are part of a longer number (IDs, serials).
    const prevCh = text[p.index - 1] ?? "";
    const nextCh = text[p.index + p.raw.length] ?? "";
    if (/[0-9]/.test(prevCh) || /[0-9]/.test(nextCh)) continue;
    const label = phoneLabel(text, p.index);
    const [ls] = lineBounds(text, p.index);
    const context = text.slice(Math.max(ls, p.index - 40), p.index);
    const after = text.slice(p.index + p.raw.length, p.index + p.raw.length + 16);
    // "510-555-0100 (fax)" or "510-555-0100 fax" — but not "510-555-0100 Fax: 510-555-0101".
    const faxAfter = /^\s*(?:\(\s*fax\s*\)|fax\b(?!\s*[:#.]?\s*[(\d]))/i.test(after);
    const { kind, isFax } = classifyPhone(label, context + (faxAfter ? " fax" : ""), p.parsed.tollFree);
    // Quote: the sentence/line, extended to the label line when the label sits above the number.
    let qStart = p.index;
    if (label && !text.slice(ls, p.index).includes(label)) {
      const labelIdx = text.lastIndexOf(label, p.index);
      if (labelIdx >= 0 && p.index - labelIdx < 120) qStart = labelIdx;
    }
    // A number printed alone on a short line: include up to two lines above (name/address context).
    const [, le] = lineBounds(text, p.index);
    if (qStart === p.index && text.slice(ls, le).trim().length < 40) {
      let s = ls;
      for (let k = 0; k < 2 && s > 0; k++) {
        const [pls] = lineBounds(text, s - 1);
        if (p.index - pls > 160) break;
        s = pls;
        if (text.slice(s, p.index).replace(/\s+/g, " ").trim().length >= 60) break;
      }
      qStart = s;
    }
    seen.add(key);
    out.push({
      e164: p.parsed.e164,
      display: p.parsed.display,
      extension: p.parsed.extension,
      kind,
      label,
      isFax,
      quote: quoteAround(text, qStart, p.index + p.raw.length),
      index: p.index,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Emails                                                              */
/* ------------------------------------------------------------------ */

const EMAIL_RE = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}(?![A-Za-z0-9-])/g;
const ASSET_TLD = /\.(?:png|jpe?g|gif|svg|webp|avif|bmp|ico|css|js|mjs|json|map|woff2?|ttf|eot|mp4|webm|pdf)$/i;
const JUNK_EMAIL_DOMAIN = /(?:^|\.)(?:sentry\.io|sentry-next\.wixpress\.com|wixpress\.com|example\.com|example\.org|domain\.com|email\.com|yourdomain\.com|sentry\.wixpress\.com)$/i;

export function extractEmails(text: string): { email: string; quote: string }[] {
  const out: { email: string; quote: string }[] = [];
  const seen = new Set<string>();
  EMAIL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EMAIL_RE.exec(text))) {
    const raw = m[0].replace(/\.+$/, "");
    const email = raw.toLowerCase();
    const [local, domain] = email.split("@");
    if (!local || !domain) continue;
    if (ASSET_TLD.test(email)) continue; // logo@2x.png
    if (/@\d+x\./.test(email)) continue;
    if (JUNK_EMAIL_DOMAIN.test(domain)) continue;
    if (/^[0-9a-f]{16,}$/.test(local)) continue; // tracking hashes
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({ email, quote: quoteAround(text, m.index, m.index + raw.length) });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* People and roles                                                    */
/* ------------------------------------------------------------------ */

const ROLE_KEYWORDS = [
  "Manager",
  "Director",
  "Engineer",
  "Engineering",
  "VP",
  "SVP",
  "EVP",
  "Vice President",
  "President",
  "Head",
  "Lead",
  "Supervisor",
  "Superintendent",
  "Chief",
  "CEO",
  "COO",
  "CFO",
  "CTO",
  "Owner",
  "Co-Owner",
  "Founder",
  "Co-Founder",
  "Cofounder",
  "Plant",
  "Operations",
  "Packaging",
  "Production",
  "Warehouse",
  "Fulfillment",
  "Logistics",
  "Maintenance",
  "Quality",
  "Coordinator",
  "Foreman",
  "Brewmaster",
  "Roastmaster",
  "Officer",
];
const ROLE_KEYWORD_RE = new RegExp(`(?<![A-Za-z])(?:${ROLE_KEYWORDS.map((k) => k.replace(/ /g, "\\s+")).join("|")})(?![A-Za-z])`, "i");
const ROLE_KEYWORD_SET = new Set(ROLE_KEYWORDS.map((k) => k.toLowerCase()));

/** Words that are never part of a personal name. */
const NAME_STOPWORDS = new Set(
  [
    "contact",
    "us",
    "about",
    "our",
    "the",
    "team",
    "home",
    "shop",
    "store",
    "news",
    "story",
    "products",
    "product",
    "services",
    "service",
    "customer",
    "customers",
    "wholesale",
    "retail",
    "office",
    "phone",
    "email",
    "fax",
    "address",
    "inc",
    "llc",
    "ltd",
    "limited",
    "co",
    "corp",
    "corporation",
    "company",
    "companies",
    "group",
    "holdings",
    "foods",
    "food",
    "coffee",
    "tea",
    "bakery",
    "brewery",
    "brewing",
    "chocolate",
    "crackers",
    "production",
    "productions",
    "logistics",
    "fulfillment",
    "kitting",
    "provisions",
    "snacks",
    "works",
    "partners",
    "board",
    "staff",
    "department",
    "division",
    "street",
    "avenue",
    "road",
    "drive",
    "suite",
    "north",
    "south",
    "east",
    "west",
    "bay",
    "area",
    "california",
    "nevada",
    "oakland",
    "alameda",
    "emeryville",
    "berkeley",
    "reno",
    "fairfield",
    "newark",
    "united",
    "states",
    "america",
    "american",
    "national",
    "global",
    "international",
    "usa",
    "usda",
    "fda",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
    "read",
    "more",
    "learn",
    "click",
    "here",
    "welcome",
    "hello",
    "thank",
    "thanks",
    "dear",
    "please",
    "fixture",
    "senior",
    "assistant",
    "associate",
    "general",
    "executive",
    "regional",
    "global",
    "new",
    "if",
    "on",
    "in",
    "at",
    "for",
    "by",
    "with",
    "from",
    "and",
    "of",
    // Closed-class words that open a sentence before a name ("Before Dana Ruiz, automation engineer, arrived").
    "before",
    "after",
    "when",
    "while",
    "since",
    "until",
    "as",
    "because",
    "during",
    "then",
    "meanwhile",
    "according",
    "per",
    "the",
    "an",
    "or",
    "but",
    "so",
    "to",
    "into",
    "via",
    "meet",
  ].map((w) => w.toLowerCase()),
);

/** "Camp Hill, Pennsylvania" / "Fairfield, CA": a name followed by a state is a place, not a person. */
const STATE_AFTER_RE = new RegExp(`^[ \t]*,[ \t]*(?:${Object.values(US_STATES).join("|")}|${Object.keys(US_STATES).join("|")})(?![A-Za-z-])`);

const NAME_WORD_RE = "(?:[A-Z][a-z]+(?:[A-Z][a-z]+)?(?:[-'’][A-Z]?[a-z]+)?|[A-Z]['’][A-Z][a-z]+)";
/** A 2–3 word personal name on one line (optional middle initial). */
const PERSON_NAME = `(${NAME_WORD_RE}(?:[ \\t]+[A-Z]\\.)?(?:[ \\t]+${NAME_WORD_RE}){1,2})`;

/** "Name, Title" | "Name — Title" | "Name (Title)" | "Name | Title" — all on one line. */
const NAME_THEN_TITLE_RE = new RegExp(
  `(?<![A-Za-z])${PERSON_NAME}([ \\t]*,[ \\t]*(?:our|the|its|their)?[ \\t]*|[ \\t]+[—–-]{1,2}[ \\t]+|[ \\t]*\\([ \\t]*|[ \\t]*\\|[ \\t]*)([A-Za-z][^\\n.;()|•]{1,110})`,
  "g",
);
/** "Title Name" | "Title, Name" | "Title: Name" — all on one line. */
const TITLE_THEN_NAME_RE = new RegExp(
  `((?:[A-Z][A-Za-z&/'’-]*\\.?|of|and|for|&)(?:[ \\t]+(?:[A-Z][A-Za-z&/'’-]*\\.?|of|and|for|&)){0,6})[ \\t]*[,:]?[ \\t]+${PERSON_NAME}(?![A-Za-z'’])`,
  "g",
);
/** Team-card / signature layout: a line that is only a name, followed by a line that is only a title. */
const NAME_LINE_THEN_TITLE_LINE_RE = new RegExp(`(?:^|\\n)[ \\t]*${PERSON_NAME}[ \\t]*\\n[ \\t]*([^\\n]{2,90})(?=\\n|$)`, "g");

/** Words a job title may start with or be built from (besides the role keywords themselves). */
const TITLE_VOCAB = new Set(
  (
    "senior sr junior jr assistant associate executive general regional national global vice deputy interim acting principal staff " +
    "chief co corporate area district division site shift line night day plant operations operating packaging production warehouse " +
    "fulfillment logistics maintenance quality engineering manufacturing supply chain food safety sales marketing purchasing " +
    "procurement human resources hr finance financial facilities facility shipping receiving distribution brewery bakery kitchen " +
    "technical technology process project program product business development account accounts customer service services " +
    "wholesale retail brand innovation research automation continuous improvement inventory materials planning scheduling " +
    "sanitation environmental health ehs information it managing partner head master brew roast coffee chocolate packing " +
    "network optimization operational office administrative front desk director manager engineer lead supervisor president owner " +
    "founder cofounder co-founder officer ceo coo cfo cto vp svp evp superintendent coordinator foreman brewmaster roastmaster"
  ).split(" "),
);

function roleCategoryOf(title: string): RoleCategory {
  const t = title.toLowerCase();
  if (/packag/.test(t)) return "packaging";
  if (/fulfil|kitting/.test(t)) return "fulfillment";
  if (/warehouse|logistics|distribution|shipping|receiving|inventory/.test(t)) return "warehouse";
  if (/engineer|maintenance|automation|technical|supply network|electrician/.test(t)) return "engineering";
  if (/reception|front desk|operator|switchboard|administrative assistant|office manager/.test(t)) return "receptionist";
  if (/plant|operations|production|manufacturing|quality|superintendent|supervisor|foreman|brewmaster|roastmaster|maker|baker|sanitation|food safety/.test(t))
    return "plant_ops";
  if (/\bceo\b|\bcoo\b|\bcfo\b|\bcto\b|president|owner|founder|chief|general manager|managing director|\bvp\b|vice president/.test(t)) return "executive";
  return "other";
}

function validName(name: string, ctx: ExtractContext): boolean {
  const words = name.split(/\s+/).filter((w) => !/^[A-Z]\.$/.test(w));
  if (words.length < 2 || words.length > 3) return false;
  // A possessive ("Emma Casley’s recommendations") is a phrase about someone, not a name next to a title.
  if (/['’]s$/i.test(words[words.length - 1])) return false;
  for (const w of words) {
    const lw = w.toLowerCase().replace(/['’]s$/, "");
    if (NAME_STOPWORDS.has(lw) || ROLE_KEYWORD_SET.has(lw) || TITLE_VOCAB.has(lw)) return false;
    if (/^(?:mc|mac)?[a-z]{1}$/i.test(w)) return false;
  }
  const n = normalizeOrgName(name);
  for (const org of ctx.orgNames ?? []) {
    const on = normalizeOrgName(org);
    if (!on) continue;
    if (on === n || on.includes(n) || n.includes(on)) return false;
  }
  return true;
}

function startsLikeTitle(t: string): boolean {
  const first = (t.split(/[\s,]+/)[0] ?? "").replace(/[.:]$/, "").toLowerCase();
  return !!first && (TITLE_VOCAB.has(first) || ROLE_KEYWORD_SET.has(first));
}

/** Trim a title captured after a name to the role phrase. */
function cleanTitleAfter(raw: string): string | null {
  let t = raw.replace(/\s+/g, " ").trim();
  // Stop at clause boundaries.
  t = t.split(/\s+(?:who|said|says|told|explained|added|noted|is|was|has|had|will|leads|oversees|joined|arrived|started|began|came|helped|moved|took|and\s+(?:the|our|a)\s)\b/i)[0];
  t = t.replace(/[,\s]+$/, "");
  // Keep at most two comma-separated segments ("Director, Engineering and Supply Network Optimization").
  const segs = t.split(/\s*,\s*/);
  t = segs.slice(0, 2).join(", ");
  if (segs.length >= 2 && !ROLE_KEYWORD_RE.test(segs[1]) && !/^[A-Z]/.test(segs[1])) t = segs[0];
  // Drop a trailing ", <Org name>" segment without a role keyword (e.g. "CEO, Acme Foods").
  const parts = t.split(/\s*,\s*/);
  if (parts.length === 2 && ROLE_KEYWORD_RE.test(parts[0]) && !ROLE_KEYWORD_RE.test(parts[1]) && /\b(?:Inc|LLC|Ltd|Limited|Co|Corp|Foods|Company)\b/.test(parts[1]))
    t = parts[0];
  // "CEO of Almanac" -> "CEO" when the tail has no role keyword.
  const ofAt = t.match(/^(.*?)\s+(?:of|at)\s+(.+)$/);
  if (ofAt && ROLE_KEYWORD_RE.test(ofAt[1]) && !ROLE_KEYWORD_RE.test(ofAt[2])) t = ofAt[1];
  if (!t || t.length > 100 || t.split(" ").length > 10) return null;
  // The role keyword must appear in the first few words, and the phrase must start like a job title.
  if (!ROLE_KEYWORD_RE.test(t.split(" ").slice(0, 6).join(" "))) return null;
  if (!startsLikeTitle(t)) return null;
  return t;
}

/** Trim a title captured before a name to its trailing role phrase ("our current President and CEO" -> "President and CEO"). */
function cleanTitleBefore(raw: string): string | null {
  const words = raw.replace(/\s+/g, " ").trim().split(" ");
  // Title must end with a role keyword.
  const last = words[words.length - 1]?.replace(/[.,:]$/, "").toLowerCase();
  if (!last || !ROLE_KEYWORD_SET.has(last)) return null;
  // Walk back over title vocabulary and connectors only ("See TV Programming Manager" -> stops at "Programming").
  let i = words.length - 1;
  while (i > 0) {
    const w = words[i - 1];
    const lw = w.replace(/[.,:]$/, "").toLowerCase();
    if (TITLE_VOCAB.has(lw) || ROLE_KEYWORD_SET.has(lw) || /^(?:of|and|for|&)$/.test(w)) i--;
    else break;
  }
  let title = words.slice(i);
  while (title.length && /^(?:of|and|for|&)$/.test(title[0])) title = title.slice(1);
  const t = title.join(" ").replace(/[,:]$/, "");
  if (!t || t.length > 80) return null;
  // A lone generic noun ("Manager", "Lead", "Head") or a department heading ("Operations") is not enough to attach a name to.
  if (
    title.length === 1 &&
    /^(?:manager|lead|head|director|supervisor|engineer|coordinator|officer|operations|production|packaging|warehouse|logistics|maintenance|quality|fulfillment|plant|engineering)$/i.test(t)
  )
    return null;
  return t;
}

export function extractPeople(text: string, ctx: ExtractContext = {}): { people: ExtractedPerson[]; spans: [number, number][] } {
  const people: ExtractedPerson[] = [];
  const spans: [number, number][] = [];
  const seen = new Set<string>();
  const add = (fullName: string, title: string, start: number, end: number) => {
    const name = fullName.replace(/\s+/g, " ").trim();
    const key = normalizeOrgName(name);
    spans.push([start, end]);
    if (seen.has(key)) return;
    seen.add(key);
    people.push({ fullName: name, title, roleCategory: roleCategoryOf(title), quote: quoteAround(text, start, end) });
  };

  let m: RegExpExecArray | null;
  NAME_THEN_TITLE_RE.lastIndex = 0;
  while ((m = NAME_THEN_TITLE_RE.exec(text))) {
    const [full, name, sep, rawTitle] = m;
    const retry = () => (NAME_THEN_TITLE_RE.lastIndex = m!.index + 1);
    if (!validName(name, ctx) || STATE_AFTER_RE.test(text.slice(m.index + name.length))) {
      retry();
      continue;
    }
    // "Name (Title)" needs its closing parenthesis right after the title.
    if (sep.includes("(") && text[m.index + full.length] !== ")") {
      retry();
      continue;
    }
    const title = cleanTitleAfter(rawTitle);
    if (!title) {
      retry();
      continue;
    }
    const titleStart = m.index + full.length - rawTitle.length;
    add(name, title, m.index, titleStart + title.length);
  }

  TITLE_THEN_NAME_RE.lastIndex = 0;
  while ((m = TITLE_THEN_NAME_RE.exec(text))) {
    const name = m[2];
    const title = cleanTitleBefore(m[1]);
    // "Operations Camp Hill, Pennsylvania": a name followed by a state is a place.
    if (!title || !validName(name, ctx) || STATE_AFTER_RE.test(text.slice(m.index + m[0].length))) {
      TITLE_THEN_NAME_RE.lastIndex = m.index + 1;
      continue;
    }
    const nameStart = m.index + m[0].length - name.length;
    const titleStart = text.lastIndexOf(title, nameStart);
    add(name, title, titleStart >= 0 ? titleStart : m.index, m.index + m[0].length);
  }

  NAME_LINE_THEN_TITLE_LINE_RE.lastIndex = 0;
  while ((m = NAME_LINE_THEN_TITLE_LINE_RE.exec(text))) {
    const [full, name, rawTitle] = m;
    const start = m.index + full.indexOf(name);
    NAME_LINE_THEN_TITLE_LINE_RE.lastIndex = start + name.length; // the title line may itself start the next card
    if (!validName(name, ctx)) continue;
    const line = rawTitle.trim();
    // The whole second line must be a title: no sentence punctuation, digits, emails or URLs.
    if (/[.!?;:@]\s*$|https?:|\d{3}|@/.test(line) || line.split(/\s+/).length > 10) continue;
    const title = cleanTitleAfter(line);
    if (!title || title.length < line.replace(/[,\s]+$/, "").length * 0.6) continue;
    const titleStart = m.index + full.length - rawTitle.length + (rawTitle.length - rawTitle.trimStart().length);
    add(name, title, start, titleStart + title.length);
  }
  return { people, spans };
}

const ROLE_PREFIX =
  "(?:plant|production|packaging|operations|warehouse|fulfillment|fulfilment|logistics|maintenance|quality|engineering|manufacturing|sanitation|shipping|distribution|facility|facilities|general|brewery|bakery|kitting|process|food[ \\t]+safety|supply[ \\t]+chain|line)";
const ROLE_NOUN = "(?:manager|director|supervisor|lead|engineer|superintendent|coordinator|foreman|technician|electricians?)";
const ROLE_RE = new RegExp(
  `(?<![A-Za-z])((?:senior[ \\t]+|assistant[ \\t]+)?(?:${ROLE_PREFIX}[ \\t]+){1,2}${ROLE_NOUN}s?|(?:director|vp|vice[ \\t]+president|head|manager)[ \\t]+of[ \\t]+(?:operations|engineering|packaging|production|manufacturing|logistics|fulfillment|supply[ \\t]+chain|quality|maintenance|warehousing)|receptionist|front[ \\t]+desk|brewmaster|roastmaster|head[ \\t]+baker)(?![A-Za-z])`,
  "gi",
);

export function extractRoles(text: string, personSpans: [number, number][] = []): ExtractedRole[] {
  const out: ExtractedRole[] = [];
  const seen = new Set<string>();
  ROLE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ROLE_RE.exec(text))) {
    const start = m.index;
    const end = start + m[0].length;
    if (personSpans.some(([s, e]) => start >= s && end <= e)) continue;
    const title = m[1].replace(/\s+/g, " ").trim().toLowerCase();
    if (seen.has(title)) continue;
    seen.add(title);
    out.push({ title, roleCategory: roleCategoryOf(title), quote: quoteAround(text, start, end) });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Facility types                                                      */
/* ------------------------------------------------------------------ */

const FACILITY_TYPE_PATTERNS: { type: FacilityType; re: RegExp; exclude?: RegExp }[] = [
  {
    type: "co_packer",
    re: /(?<![A-Za-z])(?:co-?packers?|co-?packing|co-?packed|co-?manufactur\w*|contract\s+packag\w*|contract\s+packing|contract\s+manufactur\w*|private[\s-]label\s+manufactur\w*)(?![A-Za-z])/gi,
  },
  {
    type: "fulfillment_center",
    re: /(?<![A-Za-z])(?:fulfil{1,2}ment\s+(?:center|centre|centers|centres|warehouse|facility|operations?)|3PL|third[\s-]party\s+logistics|e-?commerce\s+fulfil{1,2}ment)(?![A-Za-z])/gi,
  },
  {
    type: "production_plant",
    re: /(?<![A-Za-z])(?:(?:manufacturing|production|processing|roasting|packaging|bottling)\s+(?:plant|facility|facilities|site)|plants?|factory|factories|bakery|bakeries|roastery|roasteries|brewery|breweries|creamery|winery|distillery|commissary)(?![A-Za-z])/gi,
    exclude: /plant[\s-]based|plant\s+(?:milk|protein|food|foods|life|lovers?)|power\s+plants?|house\s*plants?|(?:made\s+from|grown|green|from)\s+plants?/i,
  },
  {
    type: "distribution_center",
    re: /(?<![A-Za-z])(?:distribution\s+(?:center|centre|centers|facility|warehouse)|warehouses?|cross-?docks?)(?![A-Za-z])/gi,
  },
  {
    type: "brand_office",
    re: /(?<![A-Za-z])(?:[Hh]eadquarter(?:s|ed)|HEADQUARTER(?:S|ED)|[Cc]orporate\s+(?:[Oo]ffices?|[Hh]eadquarters)|[Hh]ead\s+[Oo]ffice|[Ss]ales\s+[Oo]ffices?|[Rr]egional\s+[Oo]ffices?|HQ)(?![A-Za-z])/g,
  },
];

/**
 * Facility types stated on a page, in pattern order. Every mention is kept (one per sentence and type), each with
 * the offset of the word itself: on a page that lists two plants, each address can then take the type printed
 * nearest to it (facilityTypeFor), instead of the second plant falling back to "unconfirmed" because only the first
 * "plant" on the page was kept.
 */
export function extractFacilityTypes(text: string): ExtractedFacilityType[] {
  const out: ExtractedFacilityType[] = [];
  for (const { type, re, exclude } of FACILITY_TYPE_PATTERNS) {
    re.lastIndex = 0;
    const quotes = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const s = m.index;
      const e = s + m[0].length;
      if (exclude) {
        const win = text.slice(Math.max(0, s - 12), Math.min(text.length, e + 12));
        if (exclude.test(win)) continue;
      }
      const quote = quoteAround(text, s, e);
      if (quotes.has(quote)) continue; // the same sentence names this type again
      quotes.add(quote);
      out.push({ type, quote, index: s });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Relationships                                                       */
/* ------------------------------------------------------------------ */

const CONNECTORS = new Set(["&", "and", "of", "the", "de", "y"]);
const ORG_SUFFIX_TOKENS = /^(?:Inc\.?|LLC\.?|L\.L\.C\.?|Ltd\.?|Limited|Co\.?|Corp\.?|Corporation|Company|LP|LLP|PLC|GmbH)[,;:]?$/;
const NOT_ORG_START = new Set(["On", "In", "At", "As", "By", "For", "From", "The", "This", "That", "Our", "We", "It", "Its", "Since", "Today", "Then", "When", "After", "Before", "Meanwhile", "Recently"]);

function isOrgToken(tok: string): boolean {
  return /^[A-Z0-9][A-Za-z0-9&'’.®™-]*[,;:]?$/.test(tok) || ORG_SUFFIX_TOKENS.test(tok);
}

/** Organization name printed immediately before `end` (walking backwards over capitalized tokens). */
function orgBefore(text: string, end: number): string | null {
  const seg = text.slice(Math.max(0, end - 140), end);
  const lineStart = seg.lastIndexOf("\n");
  const tokens = seg.slice(lineStart + 1).split(/\s+/).filter(Boolean);
  const picked: string[] = [];
  for (let i = tokens.length - 1; i >= 0 && picked.length < 7; i--) {
    const tok = tokens[i];
    const nearest = picked.length === 0;
    if (!nearest) {
      // A comma/colon ends the name ("2025, Mary's Gone Crackers") unless a corporate suffix follows ("Acme, Inc.").
      if (/[,;:)]$/.test(tok) && !(/,$/.test(tok) && ORG_SUFFIX_TOKENS.test(picked[0]))) break;
      // A sentence-ending period belongs to the previous sentence.
      if (/\.$/.test(tok) && !ORG_SUFFIX_TOKENS.test(tok) && !/^[A-Z]\.$/.test(tok)) break;
    }
    if (isOrgToken(tok) || (CONNECTORS.has(tok.toLowerCase()) && !nearest)) picked.unshift(tok);
    else break;
  }
  while (picked.length && (CONNECTORS.has(picked[0].toLowerCase()) || NOT_ORG_START.has(picked[0]))) picked.shift();
  return finishOrg(picked.join(" "));
}

/** Organization name printed immediately after `start`. */
function orgAfter(text: string, start: number): string | null {
  const seg = text.slice(start, start + 140);
  const lineEnd = seg.indexOf("\n");
  const tokens = (lineEnd >= 0 ? seg.slice(0, lineEnd) : seg).split(/\s+/).filter(Boolean);
  const picked: string[] = [];
  for (let i = 0; i < tokens.length && picked.length < 7; i++) {
    const tok = tokens[i];
    if (!(isOrgToken(tok) || (CONNECTORS.has(tok.toLowerCase()) && picked.length > 0))) break;
    picked.push(tok);
    if (/[,;:)]$/.test(tok)) {
      // "Acme, Inc." keeps going; any other comma ends the name.
      const next = tokens[i + 1];
      if (/,$/.test(tok) && next && ORG_SUFFIX_TOKENS.test(next)) continue;
      break;
    }
    if (/\.$/.test(tok) && !/^[A-Z]\.$/.test(tok)) break; // end of sentence (or a final "Inc.")
  }
  while (picked.length && CONNECTORS.has(picked[picked.length - 1].toLowerCase())) picked.pop();
  while (picked.length && NOT_ORG_START.has(picked[0])) picked.shift();
  return finishOrg(picked.join(" "));
}

function finishOrg(raw: string): string | null {
  let s = raw.replace(/[,;:)]+$/, "").replace(/^[("“"']+/, "").replace(/["”']+$/, "").trim();
  // Trailing period only kept for corporate abbreviations.
  if (/\.$/.test(s) && !/\b(?:Inc|Co|Corp|Ltd|L\.L\.C)\.$/.test(s)) s = s.slice(0, -1);
  if (!s || s.length < 2 || s.length > 80) return null;
  if (!/[A-Za-z]/.test(s)) return null;
  if (/^\d/.test(s)) return null;
  return s;
}

const REL_PATTERNS: {
  re: RegExp;
  relation: ExtractedRelationship["relation"];
  /** "forward": subject before phrase, object after. "reverse": phrase names the parent first. */
  dir: "forward" | "reverse";
}[] = [
  { re: /,\s*(?:a|an)\s+(?:wholly[\s-]owned\s+)?subsidiary\s+of\s+/gi, relation: "subsidiary_of", dir: "forward" },
  { re: /\s+is\s+(?:a|an)\s+(?:wholly[\s-]owned\s+)?subsidiary\s+of\s+/gi, relation: "subsidiary_of", dir: "forward" },
  { re: /,\s*(?:a|an)\s+division\s+of\s+/gi, relation: "subsidiary_of", dir: "forward" },
  { re: /\s+is\s+(?:a|an)\s+division\s+of\s+/gi, relation: "subsidiary_of", dir: "forward" },
  { re: /,\s*(?:a|an)\s+brand\s+of\s+/gi, relation: "brand_of", dir: "forward" },
  { re: /\s+is\s+(?:a|an)\s+brand\s+of\s+/gi, relation: "brand_of", dir: "forward" },
  { re: /(?:,\s*|\s+(?:is|was|are|were)\s+)(?:now\s+)?(?:wholly\s+)?owned\s+by\s+/gi, relation: "subsidiary_of", dir: "forward" },
  { re: /(?:,\s*|\s+(?:is|was|has\s+been)\s+)(?:recently\s+)?acquired\s+by\s+/gi, relation: "acquired_by", dir: "forward" },
  { re: /(?:,\s*|\s+(?:is|are|was|were)\s+)operated\s+by\s+/gi, relation: "operated_by", dir: "forward" },
  { re: /(?:,\s*|\s+(?:is|are|was|were)\s+)(?:manufactured|produced|made|co-?packed|co-?manufactured)\s+(?:for\s+us\s+)?by\s+/gi, relation: "manufactured_by", dir: "forward" },
  { re: /(?:,\s*|\s+(?:is|are|was|were)\s+)(?:fulfilled|shipped|warehoused)\s+by\s+/gi, relation: "fulfilled_by", dir: "forward" },
  { re: /['’]s\s+parent\s+company,?\s+(?:is\s+)?/gi, relation: "subsidiary_of", dir: "forward" },
  { re: /,\s*(?:the\s+)?parent\s+company\s+of\s+/gi, relation: "parent_of", dir: "forward" },
  { re: /(?:^|\s)(?:its|their|our)\s+parent\s+company,?\s+(?:is\s+)?/gi, relation: "subsidiary_of", dir: "forward" },
  { re: /\s+(?:has\s+|had\s+)?(?:since\s+|recently\s+)?acquired\s+(?!by\b)/gi, relation: "acquired_by", dir: "reverse" },
];

/**
 * A one-word "organization" that merely starts the sentence ("Orders", "Products") is an ordinary
 * capitalized word, unless it looks like a brand (inner capitals/digits, "WorldPantry", "TCHO") or is a known name.
 */
function isSentenceInitialWord(text: string, subject: string, before: number, ctx: ExtractContext): boolean {
  if (/\s/.test(subject)) return false;
  if (/[A-Z0-9]/.test(subject.slice(1))) return false; // "WorldPantry", "TCHO", "7UP"
  const n = normalizeOrgName(subject);
  if ((ctx.orgNames ?? []).some((o) => normalizeOrgName(o) === n)) return false;
  const at = text.lastIndexOf(subject, before);
  if (at < 0) return false;
  const lead = text.slice(Math.max(0, at - 3), at);
  return at === 0 || /(?:^|[.!?]\s+|\n\s*)$/.test(lead);
}

/** Relations whose subject may be the page's own organization when the sentence names none ("Our crackers are made by X"). */
const SUBJECT_FALLBACK = new Set<ExtractedRelationship["relation"]>(["manufactured_by", "fulfilled_by", "operated_by", "subsidiary_of"]);

export function extractRelationships(text: string, ctx: ExtractContext = {}): ExtractedRelationship[] {
  const out: ExtractedRelationship[] = [];
  const seen = new Set<string>();
  const primary = ctx.orgNames?.find((n) => n.trim()) ?? null;
  const push = (rel: ExtractedRelationship) => {
    const a = normalizeOrgName(rel.subject);
    const b = normalizeOrgName(rel.object);
    if (!a || !b || a === b) return;
    const key = `${rel.relation}|${a}|${b}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(rel);
  };

  for (const { re, relation, dir } of REL_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const s = m.index;
      const e = s + m[0].length;
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const quote = quoteAround(text, s, e);
      if (dir === "forward") {
        const object = orgAfter(text, e);
        let subject = /^\s*(?:its|their|our)\s/i.test(m[0]) ? null : orgBefore(text, s);
        if (subject && isSentenceInitialWord(text, subject, s, ctx)) subject = null; // "Orders are fulfilled by …"
        if (!subject && SUBJECT_FALLBACK.has(relation) && primary) subject = primary;
        if (!subject || !object) continue;
        push({ relation, subject, object, quote });
      } else {
        // "<Acquirer> acquired <Target>" → Target acquired_by Acquirer. When an appositive closes right before
        // the verb ("Rosseau Inc., a subsidiary of Dare Foods, has since acquired …") the acquirer is the
        // sentence subject, not the appositive's last organization.
        const target = orgAfter(text, e);
        if (!target) continue;
        let acquirer: string | null = null;
        if (/,\s*$/.test(text.slice(Math.max(0, s - 2), s + 1))) {
          const sentStart = Math.max(text.lastIndexOf("\n", s - 1) + 1, text.lastIndexOf(". ", s - 1) + 2, 0);
          const head = text.slice(sentStart, s);
          const firstComma = head.indexOf(",");
          if (firstComma > 0) acquirer = orgBefore(text, sentStart + firstComma);
        } else {
          acquirer = orgBefore(text, s);
        }
        if (!acquirer) continue;
        push({ relation: "acquired_by", subject: target, object: acquirer, quote });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Mentioned organizations                                             */
/* ------------------------------------------------------------------ */

export function mentionedOrgs(text: string, orgNames: string[] = []): string[] {
  if (!orgNames.length || !text) return [];
  const tokens = normalizeOrgName(text).split(" ").filter(Boolean);
  const spaced = ` ${tokens.join(" ")} `;
  // Adjacent tokens joined without spaces, so "WorldPantry" matches "World Pantry" and vice versa.
  const joined = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    let acc = "";
    for (let len = 0; len < 4 && i + len < tokens.length; len++) {
      acc += tokens[i + len];
      joined.add(acc);
    }
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of orgNames) {
    const n = normalizeOrgName(name);
    if (!n || seen.has(n)) continue;
    const compact = n.replace(/ /g, "");
    if (spaced.includes(` ${n} `) || (compact.length >= 5 && joined.has(compact))) {
      seen.add(n);
      out.push(name);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

/** Occurrences of each taxonomy term judged at extraction (the first affirmative one is kept as the quote). */
const HITS_PER_TERM = 12;

/**
 * Taxonomy tags whose quote can support a claim. Each term's occurrences are judged in page order and the first
 * AFFIRMATIVE sentence is kept as its quote (so "Acme Crackers, Inc. — filing" does not hide "Acme specializes in
 * producing crackers" further down); a weak excerpt (a menu link, a word only in a name) is kept only when no
 * occurrence is affirmative, and judged again with the stored owner by the review pass. A term whose every excerpt
 * the credibility rules reject (a negation, an allergen list, a job perk, a magazine title, a client example, an
 * instruction to the reader, a word only inside a URL) is never promoted.
 */
function affirmativeTags(url: string, text: string, ctx: ExtractContext): ExtractedTag[] {
  const domain = urlDomain(url);
  const names = usableNames([...(ctx.orgNames ?? []), ...namesFromBusinessLines(text)]);
  const best = new Map<string, { hit: TaxonomyHit; rank: number }>();
  for (const h of findTaxonomyHits(text, { perEntry: HITS_PER_TERM })) {
    const key = `${h.kind}|${h.value}`;
    const cur = best.get(key);
    if (cur?.rank === 0) continue;
    const verdict = judgeEvidence(
      { field: h.kind, value: h.value, quote: h.quote, status: "published", provenance: "live", subjectType: "facility", runId: "extract", sourceDomain: domain },
      { ownDomains: [], names, ownerUnknown: true },
    ).acceptance;
    if (verdict === "rejected") continue;
    const rank = verdict === "accepted" ? 0 : 1;
    if (!cur || rank < cur.rank) best.set(key, { hit: h, rank });
  }
  return [...best.values()]
    .map((b) => b.hit)
    .sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind) || a.value.localeCompare(b.value))
    .map(({ kind, value, quote }) => ({ kind, value, quote }));
}

/**
 * Business names printed with a corporate suffix on the page ("Acme Crackers, Inc."): a product word inside one is a
 * name, not a claim. The bare name (suffix removed) is returned too, so "Acme Crackers specializes in…" still counts
 * only for the words outside it.
 */
function namesFromBusinessLines(text: string): string[] {
  const out = new Set<string>();
  const re = /\b((?:[A-Z][\w'’&.-]*\s+){0,4}[A-Z][\w'’&.-]*),?\s+(?:Inc\.?|LLC|Ltd\.?|Corp\.?|Co\.)(?=[\s,.;:)]|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const name = m[1].trim();
    if (name.split(/\s+/).length >= 2) out.add(name);
  }
  return [...out];
}

export function extractFacts(doc: { url: string; title: string | null; text: string }, ctx: ExtractContext = {}): ExtractedFacts {
  const text = (doc.text ?? "").replace(/\r\n?/g, "\n");
  const { people, spans } = extractPeople(text, ctx);
  return {
    url: doc.url,
    title: doc.title,
    addresses: extractAddresses(text),
    phones: extractPhones(text),
    emails: extractEmails(text),
    people,
    roles: extractRoles(text, spans),
    tags: affirmativeTags(doc.url, text, ctx),
    facilityTypes: extractFacilityTypes(text),
    relationships: extractRelationships(text, ctx),
    mentionedOrgs: mentionedOrgs(`${doc.title ?? ""}\n${text}`, ctx.orgNames ?? []),
  };
}
