/**
 * The plant a rep means, typed into Research a company (pure: no database, no network).
 *
 * A company often runs several plants; the rep usually means one of them ("Creative Werks — the Bartlett plant at
 * 1350 Munger Rd"). Research already understands such a lead (CompanyResearchInput.hints: the prompt's "Leads to
 * verify", the site-selection rule, the city-only lead site); this module turns what the rep typed into those hints.
 *
 * - parseLocation: the optional "Plant city or address" field — "Bartlett, IL", "Bartlett IL", "Bartlett,IL",
 *   "Bartlett, Ill.", "Bartlett, Illinois 60103", "1350 Munger Rd, Bartlett, IL 60103", "1350 Munger Road Bartlett IL
 *   60103", "the Bartlett plant", a lone city, state, ZIP or street line — into street / city / state / ZIP, or null
 *   when it is none of those ("Chicago suburbs" is no city: null, never an invented one; a region of a state, "Central
 *   Illinois" or "Northwest, IL", is the state alone). Street addresses go through
 *   the extractor research runs on pages (extractAddresses), states through its state table (stateCode, plus the AP
 *   abbreviations below), street suffixes through its suffix list (isStreetSuffix): a typed address and a published
 *   one are read by the same rules.
 * - splitCompanyQuery: a location typed into the name field ("Creative Werks 1350 Munger Rd Bartlett IL 60103",
 *   "Creative Werks, Bartlett, IL", "Creative Werks in Bartlett, IL") is split off the company name, so it never
 *   becomes the organization's name (an address-named organization matches no page and finds no site). The name field
 *   is read more strictly than the location field: a street is split off only when it ends in a street suffix with a
 *   street name before it ("100 Main St"), so names with digits ("3M", "7-Eleven", "Route 66 Foods, Reno, NV", "Pier
 *   39 Seafood", "21st Century Snacks") keep their digits; when unsure, nothing is split.
 * - locationHints: the parsed location as hints (expected city / state / street / ZIP, marked as the rep's) plus
 *   city- and street-qualified searches.
 * - sameStreet / findStreetMentions: street comparison (house number + every street-name word + direction) for site
 *   selection and the street lead.
 * - atLocationStreet / inLocationCity / inLocationZip / missedRepLocation: whether a site is at the location the rep
 *   entered, by the one rule site selection (selectSite) and the brief's "We didn't find a site at …" notice share.
 */
import type { CompanyResearchInput } from "../types";
import { extractAddresses, isStreetSuffix, stateCode, US_STATES } from "./extract";
import { normalizeDomain, normalizeOrgName, normalizeStreet, squish } from "../util/text";

/** The longest location POST /api/research accepts (`location`: squished, then at most 200). */
export const LOCATION_MAX = 200;

export interface ParsedLocation {
  /** Street line as typed, capitalized: "1350 Munger Rd". */
  street?: string;
  city?: string;
  /** Two-letter code: "IL". */
  state?: string;
  zip?: string;
}

const ZIP_RE = /^\d{5}(?:-\d{4})?$/;
const TRAILING_ZIP_RE = /[\s,]+(\d{5}(?:-\d{4})?)$/;
const COUNTRY_TAIL_RE = /[\s,]+(?:usa|u\.s\.a|us|u\.s|united states(?: of america)?)\.?$/i;
/** "Bartlett plant", "Bartlett, IL facility": the facility word says nothing about where. */
const FACILITY_WORDS_RE = /[\s,]+(?:plant|facility|site|warehouse|location|factory)$/i;
/** "in Bartlett", "near Bartlett, IL", "at 1350 Munger Rd", "our Bartlett plant": words that only lead into the place. */
const LEAD_IN_RE = /^(?:in|near|at|our)\s+/i;
const THE_RE = /^the\s+/i;
/** "1350", "1350A", "1460-1470": a house number (or range) that starts a street line. */
const HOUSE_NUMBER_RE = /^\d{1,6}[A-Za-z]?(?:-\d{1,6}[A-Za-z]?)?$/;

/**
 * AP-style state abbreviations ("Bartlett, Ill.", "Madison, Wis.", "Moses Lake, Wash."), keyed without periods.
 * Two-letter AP forms (Ga., Ky., Md., Mo., Pa., Va., Vt., La.) and dotted codes (N.J., N.Y., N.C., S.C.) are codes
 * already; "Calif." is in stateCode itself.
 */
const AP_STATES: Record<string, string> = {
  ala: "AL",
  ariz: "AZ",
  ark: "AR",
  colo: "CO",
  conn: "CT",
  del: "DE",
  fla: "FL",
  ill: "IL",
  ind: "IN",
  kan: "KS",
  kans: "KS",
  mass: "MA",
  mich: "MI",
  minn: "MN",
  miss: "MS",
  mont: "MT",
  neb: "NE",
  nebr: "NE",
  nev: "NV",
  okla: "OK",
  ore: "OR",
  oreg: "OR",
  penn: "PA",
  tenn: "TN",
  tex: "TX",
  wash: "WA",
  wis: "WI",
  wisc: "WI",
  wyo: "WY",
  wva: "WV",
  ndak: "ND",
  sdak: "SD",
};
/** Two-letter AP forms that count as a state in the name field when typed with their period ("Atlanta, Ga."); "Co." does not. */
const AP_TWO_LETTER = new Set(["ga", "ky", "md", "mo", "pa", "va", "vt", "la"]);

/**
 * Words that name no single place: "Chicago suburbs", "the Chicago area", "greater Chicago", "Cook County", "near the
 * airport". A location with one of them is not a city (null: the route asks for a city and state instead).
 */
const NOT_PLACE_WORDS = new Set([
  "suburbs",
  "suburb",
  "suburban",
  "area",
  "areas",
  "region",
  "metro",
  "metropolitan",
  "downtown",
  "outskirts",
  "vicinity",
  "greater",
  "outside",
  "nearby",
  "county",
  "airport",
  "highway",
  "exit",
  "interstate",
  "corridor",
]);
/**
 * Words that name a region, not a place: "Northwest, IL", "Central Illinois", "Upstate NY", "Southern California",
 * "the Midwest". Text made only of them (and "the") is no city; a city that merely starts with one ("North Chicago",
 * "West Chicago", "East Moline", "South Bend") is a city.
 */
const REGION_WORDS = new Set([
  "n",
  "s",
  "e",
  "w",
  "ne",
  "nw",
  "se",
  "sw",
  "north",
  "south",
  "east",
  "west",
  "northern",
  "southern",
  "eastern",
  "western",
  "northeast",
  "northwest",
  "southeast",
  "southwest",
  "northeastern",
  "northwestern",
  "southeastern",
  "southwestern",
  "central",
  "upstate",
  "downstate",
  "midwest",
  "midwestern",
  "mid",
  "middle",
  "upper",
  "lower",
  "inland",
  "coastal",
  "far",
  "deep",
]);

/** Only region words ("Northwest", "North Central", "north-central", "the Midwest"): no single place. */
function regionOnly(s: string): boolean {
  const words = s
    .toLowerCase()
    .split(/[\s,-]+/)
    .map((w) => w.replace(/[.’']+$/, ""))
    .filter((w) => w && w !== "the");
  return words.length > 0 && words.every((w) => REGION_WORDS.has(w));
}

/**
 * Street-suffix words no city name carries after its first word ("Munger Road", "Munger Rd Bartlett"). "Way",
 * "Square", "Terrace", "Court" and "Place" are left out: "Federal Way", "Newtown Square" and "Mountlake Terrace" are
 * cities. "St" / "Dr" only end a street ("Port St. Lucie" is a city).
 */
const STREET_ONLY_WORDS = new Set(["road", "rd", "street", "avenue", "ave", "av", "boulevard", "blvd", "drive", "lane", "ln", "parkway", "pkwy", "hwy"]);
const STREET_END_WORDS = new Set(["st", "dr"]);

/* ------------------------------------------------------------------ */
/* Parsing a location                                                  */
/* ------------------------------------------------------------------ */

/**
 * Text cased the way the page extractor expects (it reads capitalized street and city words and upper-case state
 * codes): every word gets a capital first letter, and a two-letter state at the end (or before a trailing ZIP) is
 * upper-cased — "1350 munger rd, bartlett, il 60103" reads like "1350 Munger Rd, Bartlett, IL 60103".
 */
function caseForParse(text: string): string {
  const words = text.split(" ");
  let stateAt = words.length - 1;
  if (stateAt > 0 && ZIP_RE.test(words[stateAt])) stateAt--;
  return words
    .map((w, i) => {
      const core = w.replace(/[,.]+$/, "");
      if (i === stateAt && /^[a-z]{2}$/i.test(core) && US_STATES[core.toUpperCase()]) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(" ");
}

/** A state as typed: a code or name (stateCode), a dotted code ("N.J."), or an AP abbreviation ("Ill.", "W. Va."). */
function stateOf(word: string): { code: string; ap: boolean } | null {
  const code = stateCode(word);
  if (code) return { code, ap: false };
  const parts = word.split(" ");
  // "W. Va.", "N. Dak.": several words only when each one before the last carries its period ("Little Miss" is none).
  if (parts.length > 1 && !parts.slice(0, -1).every((p) => p.endsWith("."))) return null;
  const key = word.toLowerCase().replace(/[.\s]/g, "");
  if (/^[a-z]{2}$/.test(key) && word.includes(".") && US_STATES[key.toUpperCase()]) return { code: key.toUpperCase(), ap: true };
  const ap = AP_STATES[key];
  return ap ? { code: ap, ap: true } : null;
}

interface TrailingState {
  state: string;
  /** The state word(s) as typed, without a final period. */
  word: string;
  /** The text before it, without trailing separators. */
  rest: string;
  /** An AP abbreviation or dotted code ("Ill.", "N.J."), not a postal code or a state name. */
  ap: boolean;
  /** Typed with a final period ("Ill.", "Ga."). */
  dotted: boolean;
  /** A comma separates it from the text before ("Bartlett, Ill"). */
  comma: boolean;
}

/** A state at the end of `text` ("…, IL", "… Illinois", "…, West Virginia", "…, Ill."): its code, the word(s) as typed and the text before it. */
function trailingState(text: string): TrailingState | null {
  const words = text.split(" ");
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const raw = words.slice(-n).join(" ");
    if (raw.includes(",")) continue;
    const s = stateOf(raw);
    if (!s) continue;
    const before = words.slice(0, -n).join(" ");
    return {
      state: s.code,
      word: raw.replace(/\.$/, ""),
      rest: before.replace(/[\s,]+$/, ""),
      ap: s.ap,
      dotted: raw.endsWith("."),
      comma: /,\s*$/.test(before),
    };
  }
  return null;
}

/**
 * A city name: letters (and . ' ’ -), one to four words, not a corporate suffix ("Inc."), not only region words
 * ("Northwest", "Central", "the Midwest"), no word that names no single place ("suburbs", "area", "county") and no
 * street word after its first word ("Munger Road", "Munger Rd Bartlett").
 */
function isCityLike(s: string): boolean {
  if (!/^[A-Za-z][A-Za-z.'’ -]*$/.test(s)) return false;
  const words = s.split(" ");
  if (words.length > 4 || normalizeOrgName(s) === "" || regionOnly(s)) return false;
  const low = words.map((w) => w.replace(/\.$/, "").toLowerCase());
  if (low.some((w) => NOT_PLACE_WORDS.has(w))) return false;
  if (low.some((w, i) => i >= 1 && STREET_ONLY_WORDS.has(w))) return false;
  return !(low.length > 1 && STREET_END_WORDS.has(low[low.length - 1]));
}

/** A street line: a house number and at least one more word ("1350 Munger", "100 Main St"). */
function isStreetLine(s: string): boolean {
  const words = s.split(" ");
  return words.length >= 2 && HOUSE_NUMBER_RE.test(words[0]);
}

const UNIT_WORDS = new Set(["ste", "suite", "unit", "bldg", "building", "fl", "floor", "apt", "room", "rm"]);

/** The street-name words of a line after its house number, up to a unit ("Suite 200", "#5"), with no trailing direction. */
function nameWordsOf(words: string[]): string[] {
  const out: string[] = [];
  for (const w of words) {
    if (w.startsWith("#") || UNIT_WORDS.has(w.replace(/[.,]+$/, "").toLowerCase())) break;
    out.push(w.replace(/,+$/, ""));
  }
  while (out.length && isDirection(out[out.length - 1])) out.pop();
  return out;
}

/**
 * A street line that is certainly a street: a house number, at least one street-name word, then a street suffix
 * (units and trailing directions aside) — "100 Main St", "1350 W. Munger Road, Suite 5", "100 Main St Suite 200",
 * "1350 Northwest Hwy". "66 Foods", "54 Place" and "5 West Avenue" are not. The rule for a street split off the
 * company name.
 */
export function isStrictStreet(line: string | null | undefined): boolean {
  const words = (line ?? "").split(",")[0].trim().split(/\s+/);
  if (words.length < 3 || !HOUSE_NUMBER_RE.test(words[0])) return false;
  const names = nameWordsOf(words.slice(1));
  const suffix = names.pop();
  return !!suffix && isStreetSuffix(suffix) && names.some((w) => !isCompass(w));
}

/** A street name without a house number: letters only, a street-name word, then a suffix ("Munger Rd", "W. Munger Road"). */
function isStreetName(s: string): boolean {
  if (!/^[A-Za-z][A-Za-z.'’ -]*$/.test(s)) return false;
  const words = s.split(" ");
  while (words.length && isDirection(words[words.length - 1])) words.pop();
  const suffix = words.pop();
  return !!suffix && isStreetSuffix(suffix) && words.some((w) => !isCompass(w));
}

/**
 * A street then a city with no comma between ("1350 Munger Rd Bartlett", "Munger Road Bartlett"): split after the
 * last street suffix that leaves a city behind. The street is null when it has no house number (it is dropped: a
 * street name alone does not place a plant).
 */
function streetThenCity(seg: string): { street: string | null; city: string } | null {
  const words = seg.split(" ");
  for (let i = words.length - 2; i >= 1; i--) {
    if (!isStreetSuffix(words[i])) continue;
    const street = words.slice(0, i + 1).join(" ");
    const city = words.slice(i + 1).join(" ");
    if (!isCityLike(city)) continue;
    if (isStreetLine(street)) return isStrictStreet(street) ? { street, city } : null;
    return isStreetName(street) ? { street: null, city } : null;
  }
  return null;
}

/** A full street address (street + City, ST [ZIP]) that runs from the first character to the last. */
function fullAddress(text: string): ParsedLocation | null {
  const a = extractAddresses(text).find((x) => x.index === 0);
  if (!a) return null;
  if (a.zip) {
    if (!text.endsWith(a.zip)) return null;
  } else if (trailingState(text)?.state !== a.state) {
    return null;
  }
  return { street: a.line, city: a.city, state: a.state, ...(a.zip ? { zip: a.zip } : {}) };
}

/**
 * The comma segments before a city: a street line ("1350 Munger Rd", "1350 Munger, Suite 5") is kept; a street
 * name without a house number ("Munger Rd") is dropped and the place still reads; anything else ("Acme", "Inc.")
 * means the text is no location (undefined).
 */
function leadingStreet(segs: string[]): string | null | undefined {
  if (!segs.length) return null;
  const lead = segs.join(", ");
  if (isStreetLine(lead)) return lead.replace(/\.$/, "");
  return isStreetName(lead) ? null : undefined;
}

/** A city (one comma segment, or a street and a city without a comma between) with the street segments before it. */
function cityWithStreet(segs: string[]): { city: string; street: string | null } | null {
  const last = segs[segs.length - 1];
  const before = segs.slice(0, -1);
  if (isCityLike(last)) {
    const street = leadingStreet(before);
    return street === undefined ? null : { city: last.replace(/\.$/, ""), street };
  }
  const sc = before.length ? null : streetThenCity(last);
  return sc ? { city: sc.city.replace(/\.$/, ""), street: sc.street } : null;
}

/** "City, ST [ZIP]", "City ST", "City, State ZIP", "ST ZIP", or "street, City, ST" without a suffix the extractor knows. */
function cityStateZip(text: string): ParsedLocation | null {
  let body = text;
  let zip: string | undefined;
  const z = TRAILING_ZIP_RE.exec(body);
  if (z) {
    zip = z[1];
    body = body.slice(0, z.index);
  }
  const st = trailingState(body);
  if (!st) return null;
  const base: ParsedLocation = { state: st.state, ...(zip ? { zip } : {}) };
  // "Central Illinois", "Northwest, IL", "Upstate NY": a region of the state names no city — the state alone (a
  // state-only location, as "Illinois" is: a site anywhere in the state matches it).
  if (!st.rest || regionOnly(st.rest)) return base;
  const place = cityWithStreet(st.rest.split(",").map((x) => x.trim()).filter(Boolean));
  if (!place) return null;
  return place.street ? { ...base, city: place.city, street: place.street } : { ...base, city: place.city };
}

/** "1350 Munger Rd, Bartlett" / "Munger Rd, Bartlett": a street and a city without a state. */
function streetAndCity(text: string): ParsedLocation | null {
  const segs = text.split(",").map((x) => x.trim()).filter(Boolean);
  // A state last means cityStateZip already read (or refused) it: "Munger Rd, IL" is no city named "IL".
  if (segs.length < 2 || stateOf(segs[segs.length - 1])) return null;
  const place = cityWithStreet(segs);
  if (!place) return null;
  return place.street ? { street: place.street, city: place.city } : { city: place.city };
}

/** A lone ZIP, state, street line ("1350 Munger Rd") or city ("Bartlett"). */
function single(text: string): ParsedLocation | null {
  if (ZIP_RE.test(text)) return { zip: text };
  const state = stateOf(text);
  if (state) return { state: state.code };
  if (isStreetLine(text)) return isStrictStreet(text) ? { street: text } : null;
  return isCityLike(text) ? { city: text.replace(/\.$/, "") } : null;
}

/**
 * What the rep typed without the words around the place: a trailing country, facility word ("plant", "site") and
 * punctuation, then a leading "in" / "near" / "at" / "our" — and "the" when one of those or a facility word came
 * with it ("the Bartlett plant", "in the Bartlett facility"), so "The Woodlands, TX" keeps its name.
 */
function placeWords(text: string): string {
  let t = text;
  let facility = false;
  for (let prev = ""; prev !== t; ) {
    prev = t;
    t = t.replace(COUNTRY_TAIL_RE, "").replace(/[\s,;:.]+$/, "");
    const f = t.replace(FACILITY_WORDS_RE, "");
    if (f !== t) {
      facility = true;
      t = f.replace(/[\s,;:.]+$/, "");
    }
  }
  let led = false;
  for (;;) {
    const m = LEAD_IN_RE.exec(t) ?? (facility || led ? THE_RE.exec(t) : null);
    if (!m) break;
    t = t.slice(m[0].length);
    led = true;
  }
  return t.replace(/^[\s,;:–—-]+/, "");
}

/**
 * The plant location the rep typed, as street / city / state / ZIP; null when the text is none of the accepted
 * shapes (the route then asks for a city and state or a street address). Whitespace is collapsed, commas are read
 * with or without a space after them, a trailing country ("USA") and facility word and a leading "in" / "near" /
 * "the" are dropped, AP state abbreviations are read ("Ill."), and lower-case typing is accepted ("bartlett, il").
 * A street without a house number is dropped and the city and state still read ("Munger Rd, Bartlett, IL"); text
 * that names no single place ("Chicago suburbs", "Munger Road", "Midwest") is null rather than an invented city, and a
 * region before a state ("Central Illinois", "Northwest, IL", "Upstate NY") is the state alone.
 */
export function parseLocation(raw: string | null | undefined): ParsedLocation | null {
  let text = squish(raw ?? "")
    .replace(/\s*,\s*/g, ", ")
    .replace(/^[\s,;:–—-]+/, "")
    .replace(/[\s,;:–—-]+$/, "");
  text = placeWords(text);
  if (!text || text.length > LOCATION_MAX) return null;
  const cased = caseForParse(text);
  return fullAddress(cased) ?? cityStateZip(cased) ?? streetAndCity(cased) ?? single(cased);
}

/** "1350 Munger Rd, Bartlett, IL 60103", "Bartlett, IL", "Bartlett", "IL 60103" — for labels, prompts and reasons. */
export function formatLocation(p: ParsedLocation): string {
  const tail = [p.state, p.zip].filter(Boolean).join(" ");
  return [p.street, p.city, tail].filter(Boolean).join(", ");
}

/** The location hints as a ParsedLocation (for formatLocation and the street rule); null when they name no location. */
export function hintedLocation(hints: CompanyResearchInput["hints"] | null | undefined): ParsedLocation | null {
  if (!hints) return null;
  const p: ParsedLocation = {};
  if (hints.expectedStreet?.trim()) p.street = hints.expectedStreet.trim();
  if (hints.expectedCity?.trim()) p.city = hints.expectedCity.trim();
  if (hints.expectedState?.trim()) p.state = hints.expectedState.trim();
  if (hints.expectedZip?.trim()) p.zip = hints.expectedZip.trim();
  return Object.keys(p).length ? p : null;
}

/* ------------------------------------------------------------------ */
/* Splitting a location off the company name                           */
/* ------------------------------------------------------------------ */

export interface SplitQuery {
  /** The company name (or domain) to research. */
  company: string;
  /** The location typed after it, as typed; null when nothing was split off. */
  location: string | null;
}

/** A URL or a bare domain: researched as typed, never split ("creative-werks.com", "https://example.com/plants/2"). */
function isDomainOrUrl(q: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(q) || /^www\./i.test(q) || (!/\s/.test(q) && (normalizeDomain(q) !== null || q.includes("/")));
}

/** The company part left of a split: trailing separators and a connecting "at" / "in" dropped; null when nothing usable is left. */
function companyPart(s: string): string | null {
  const c = s
    .replace(/[\s,;:@–—-]+$/, "")
    .replace(/\s+(?:at|in|near)$/i, "")
    .replace(/[\s,;:@–—-]+$/, "")
    .trim();
  return c.length >= 2 && /[A-Za-z]/.test(c) ? c : null;
}

/**
 * A street address at the end of the query: the rightmost word that starts with a house number and begins a
 * location whose street is certainly a street (isStrictStreet: a street name, then a suffix) — "Route 66 Foods 100
 * Main St, Reno, NV" splits at "100", and "Route 66 Foods, Reno, NV" never at "66" ("66 Foods" is no street).
 */
function streetSplit(q: string): SplitQuery | null {
  const starts: number[] = [];
  const re = /(?:^|[\s,])(\d)/g;
  for (let m = re.exec(q); m; m = re.exec(q)) starts.push(m.index + m[0].length - 1);
  for (const i of starts.reverse()) {
    const company = companyPart(q.slice(0, i));
    if (!company) continue;
    const location = q.slice(i).trim();
    if (isStrictStreet(parseLocation(location)?.street)) return { company, location };
  }
  return null;
}

/**
 * A two-letter state typed in mixed case ("Co", "In", "Me") is a word, not a state, unless the whole query is lower
 * case ("creative werks, bartlett, il") or it is an AP form typed with its period ("Atlanta, Ga."): "Johnson, Smith,
 * Co" and "Johnson, Smith, Co." stay one name. An AP abbreviation counts only with its period or after a comma
 * ("Bartlett, Ill"), so "Pet Supplies, Little Miss" stays one name too.
 */
function stateLooksTyped(location: string, query: string): boolean {
  const body = location.replace(TRAILING_ZIP_RE, "").replace(/[\s,]+$/, "");
  const st = trailingState(body);
  if (!st) return false;
  if (st.word.length === 2) {
    return st.word === st.word.toUpperCase() || query === query.toLowerCase() || (st.dotted && AP_TWO_LETTER.has(st.word.toLowerCase()));
  }
  return st.ap ? st.dotted || st.comma : true;
}

/**
 * The end of the text before a separator is (or ends with) a house number of three or more digits and the street words
 * after it: "1350 Munger", "Creative Werks 1350 Munger", "Creative Werks 1350". A name's own number has one or two
 * digits ("Route 66 Foods", "Pier 39 Seafood", "Studio 54 Place").
 */
const HOUSE_NUMBER_BEFORE_SEPARATOR_RE = /(?:^|\s)\d{3,6}[A-Za-z]?(?:-\d{1,6}[A-Za-z]?)?(?:\s+[A-Za-z][A-Za-z.'’-]*)*$/;

/**
 * A trailing place after a comma or a spaced dash: "Creative Werks, Bartlett, IL", "Acme Foods, Inc., Reno, NV 89502",
 * "Acme — Reno, NV", or a whole address after the comma ("Creative Werks, 1350 Munger, Bartlett, IL").
 */
function placeSplit(q: string): SplitQuery | null {
  const re = /,|\s+[-–—@]\s+/g;
  for (let m = re.exec(q); m; m = re.exec(q)) {
    const left = q.slice(0, m.index);
    const segment = left.split(/,|\s+[-–—@]\s+/).pop()!.trim();
    // A street line, or a house number of three or more digits and street words, just before this separator: an
    // address began earlier and the name field does not say where the name ends ("Creative Werks 1350 Munger,
    // Bartlett, IL" — streetSplit did not take "1350 Munger" as certainly a street, and it is not part of the name
    // "Creative Werks 1350 Munger" either). Unsure: nothing is split.
    if (isStreetLine(segment) || HOUSE_NUMBER_BEFORE_SEPARATOR_RE.test(segment)) return null;
    const company = companyPart(left);
    // A street line before the place is part of an address, not a company ("1350 Munger Rd, Bartlett, IL").
    if (!company || parseLocation(company)?.street) continue;
    const location = q.slice(m.index + m[0].length).trim();
    const p = parseLocation(location);
    if (!p?.city || !p.state || !stateLooksTyped(location, q)) continue;
    // A street only when the location starts with it: "street, City, ST" typed after its own comma.
    if (p.street && !(HOUSE_NUMBER_RE.test(location.split(" ")[0]) && isStreetLine(p.street))) continue;
    return { company, location };
  }
  return null;
}

/** "Made in …", "Born in …", "Lost in …": a name that goes on after " in ", never a company followed by its place. */
const NAME_BEFORE_IN_RE = /(?:^|\s)(?:\S+ed|\S+wn|made|built|born|bred|lost|sold|kept)$/i;

/** "<company> in <City>, ST": the place after the last " in " whose remainder reads as a city and state. */
function inSplit(q: string): SplitQuery | null {
  const hits: RegExpExecArray[] = [];
  const re = /\s+in\s+/gi;
  for (let m = re.exec(q); m; m = re.exec(q)) hits.push(m);
  for (const m of hits.reverse()) {
    const company = companyPart(q.slice(0, m.index));
    if (!company || NAME_BEFORE_IN_RE.test(company)) continue;
    const location = q.slice(m.index + m[0].length).trim();
    const p = parseLocation(location);
    if (p?.city && p.state && !p.street && stateLooksTyped(location, q)) return { company, location };
  }
  return null;
}

/**
 * Split a plant location typed into the company name field off the name. Only a street address at the end (with a
 * street suffix), a trailing "City, ST [ZIP]" after a comma (or a spaced dash), or "in City, ST" is split; a domain,
 * a URL, a name with digits that is not followed by an address, a city without a state, or anything that would
 * leave no company name stays whole. Commas are read with or without spaces around them, as parseLocation reads them
 * ("Creative Werks,Bartlett,IL" is "Creative Werks, Bartlett, IL"); a domain or URL is kept exactly as typed.
 */
export function splitCompanyQuery(raw: string | null | undefined): SplitQuery {
  const typed = squish(raw ?? "");
  if (!typed || isDomainOrUrl(typed)) return { company: typed, location: null };
  const q = typed.replace(/\s*,\s*/g, ", ").trim();
  return streetSplit(q) ?? placeSplit(q) ?? inSplit(q) ?? { company: q, location: null };
}

/* ------------------------------------------------------------------ */
/* Hints                                                               */
/* ------------------------------------------------------------------ */

/**
 * The rep's location as research hints: expected city / state / street / ZIP (locationSource "rep", so selection
 * says "Matched the location you entered"), and searches qualified by the place ("Creative Werks Bartlett IL") and
 * by the street ("Creative Werks 1350 Munger Rd Bartlett").
 */
export function locationHints(company: string, p: ParsedLocation): NonNullable<CompanyResearchInput["hints"]> {
  const hints: NonNullable<CompanyResearchInput["hints"]> = { locationSource: "rep" };
  if (p.city) hints.expectedCity = p.city;
  if (p.state) hints.expectedState = p.state;
  if (p.street) hints.expectedStreet = p.street;
  if (p.zip) hints.expectedZip = p.zip;
  const name = squish(company.replace(/"/g, ""));
  const place = [p.city, p.state].filter(Boolean).join(" ") || p.zip || "";
  const queries: string[] = [];
  if (place) queries.push(`${name} ${place}`);
  if (p.street) queries.push(`${name} ${p.street}${p.city ? ` ${p.city}` : ""}`);
  if (queries.length) hints.extraQueries = queries;
  return hints;
}

/** What POST /api/research asks for when the plant location cannot be read. */
export const LOCATION_HELP = "Enter the plant's city and state (e.g. Bartlett, IL) or its street address.";

export interface ResearchRequestInput {
  /** The run input: the company part as the query, the location (if any) as the rep's hints. */
  input: CompanyResearchInput;
  /** The run label: "Research: Creative Werks — Bartlett, IL". */
  label: string;
  /** The location used (the field's, else the one split off the name); null when none. */
  location: ParsedLocation | null;
}

/**
 * POST /api/research's run input and label from what the rep typed. The company part of the name field is the
 * query (a location typed there is split off); the location field wins over a split location. Null when the location
 * field is filled but cannot be read (the route answers 400 with LOCATION_HELP). With no location anywhere the input
 * is exactly { query } — the single-field flow.
 */
export function researchRequestInput(query: string, locationField?: string | null): ResearchRequestInput | null {
  const split = splitCompanyQuery(query);
  const company = split.company;
  const typed = squish(locationField ?? "");
  let location: ParsedLocation | null = null;
  if (typed) {
    location = parseLocation(typed);
    if (!location) return null;
  } else if (split.location) {
    location = parseLocation(split.location);
  }
  const input: CompanyResearchInput = location ? { query: company, hints: locationHints(company, location) } : { query: company };
  return { input, label: `Research: ${company}${location ? ` — ${formatLocation(location)}` : ""}`, location };
}

/* ------------------------------------------------------------------ */
/* Streets                                                             */
/* ------------------------------------------------------------------ */

/** Compass directions and their abbreviations: never a street's name on their own ("5 West Avenue" is not certainly a street). */
const COMPASS = new Set(["n", "s", "e", "w", "ne", "nw", "se", "sw", "north", "south", "east", "west"]);
/** Directions a street line may print around its name ("1350 W. Munger Road", "100 Main St Southeast"). */
const DIRECTIONS = new Set([...COMPASS, "northeast", "northwest", "southeast", "southwest"]);
/**
 * Spelled-out directions normalizeStreet leaves apart from their abbreviations ("100 Northwest Hwy" = "100 NW Hwy");
 * it already reads north / south / east / west as n / s / e / w.
 */
const DIRECTION_CANON: Record<string, string> = { northeast: "ne", northwest: "nw", southeast: "se", southwest: "sw" };
/** Suffix spellings normalizeStreet leaves apart. */
const SUFFIX_CANON: Record<string, string> = { circle: "cir", terrace: "ter", square: "sq", av: "ave" };
/** Name-word spellings normalizeStreet leaves apart ("St. Charles Rd" = "Saint Charles Road"). */
const NAME_CANON: Record<string, string> = { saint: "st", mount: "mt", fort: "ft", ...DIRECTION_CANON };

function isDirection(word: string): boolean {
  return DIRECTIONS.has(word.replace(/[.,]+$/, "").toLowerCase());
}

/**
 * A direction that does not name a street on its own (isStrictStreet, isStreetName). A spelled-out intercardinal does
 * ("1350 Northwest Hwy": US-14 through the Chicago suburbs).
 */
function isCompass(word: string): boolean {
  return COMPASS.has(word.replace(/[.,]+$/, "").toLowerCase());
}

interface StreetParts {
  number: string;
  /** Street-name words, normalized ("munger"; "n" for "100 North Ave", where the direction is the whole name). */
  names: string[];
  suffix: string | null;
  /** Directions around the name ("w" for "1350 W. Munger Road"), sorted; empty when none is printed. */
  dirs: string[];
}

/**
 * Peel a street's words: trailing directions, then the suffix, then leading directions — never the last word left,
 * so a direction that is the whole name stays the name ("100 North Ave" is North, not "Ave").
 */
function peelStreet<T>(words: T[], isDir: (w: T) => boolean, isSuffix: (w: T) => boolean): { names: T[]; suffix: T | null; dirs: T[] } {
  const names = [...words];
  const dirs: T[] = [];
  while (names.length > 1 && isDir(names[names.length - 1])) dirs.push(names.pop()!);
  let suffix: T | null = null;
  if (names.length > 1 && isSuffix(names[names.length - 1])) suffix = names.pop()!;
  while (names.length > 1 && isDir(names[0])) dirs.push(names.shift()!);
  return { names, suffix, dirs };
}

/** House number, street-name words, suffix and directions of a street line ("1350 W. Munger Road, Suite 5"); null when it has no house number. */
function streetParts(line: string | null | undefined): StreetParts | null {
  if (!line) return null;
  const tokens = normalizeStreet(line.split(",")[0]).split(" ").filter(Boolean);
  const number = tokens.shift();
  if (!number || !HOUSE_NUMBER_RE.test(number)) return null;
  const words: string[] = [];
  for (const t of tokens) {
    if (UNIT_WORDS.has(t)) break;
    words.push(t);
  }
  if (!words.length) return null;
  const p = peelStreet(words, isDirection, (w) => isStreetSuffix(w));
  const dir = (w: string) => DIRECTION_CANON[w] ?? w.replace(/^north$/, "n").replace(/^south$/, "s").replace(/^east$/, "e").replace(/^west$/, "w");
  return {
    number,
    names: p.names.map((w) => NAME_CANON[w] ?? w),
    suffix: p.suffix ? (SUFFIX_CANON[p.suffix] ?? p.suffix) : null,
    dirs: p.dirs.map(dir).sort(),
  };
}

/** Equal house numbers, or one inside the other's range ("1470" in "1460-1470"). */
function numbersMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const range = (n: string): [number, number] | null => {
    const m = /^(\d+)[a-z]?-(\d+)[a-z]?$/.exec(n);
    return m ? [Math.min(Number(m[1]), Number(m[2])), Math.max(Number(m[1]), Number(m[2]))] : null;
  };
  const inside = (r: [number, number] | null, n: string) => !!r && /^\d+$/.test(n) && Number(n) >= r[0] && Number(n) <= r[1];
  return inside(range(a), b) || inside(range(b), a);
}

/**
 * Do two street lines name the same street address? Same house number (a range covers its ends: "1460-1470 Brummel
 * Ave" and "1470 Brummel Avenue"), the same street-name words ("Munger" ≠ "Munger Industrial"; "North Ave" ≠ "South
 * Ave"), no conflicting directions ("100 N Main St" ≠ "100 S Main St"; a direction printed on one side only is fine)
 * and the same suffix when both carry one ("1350 Munger Rd" = "1350 W. Munger Road, Suite 5"; ≠ "1350 Munger Lane").
 * Units are ignored.
 */
export function sameStreet(a: string | null | undefined, b: string | null | undefined): boolean {
  const pa = streetParts(a);
  const pb = streetParts(b);
  if (!pa || !pb) return false;
  if (!numbersMatch(pa.number, pb.number)) return false;
  if (pa.names.join(" ") !== pb.names.join(" ")) return false;
  if (pa.dirs.length && pb.dirs.length && pa.dirs.join(" ") !== pb.dirs.join(" ")) return false;
  return !pa.suffix || !pb.suffix || pa.suffix === pb.suffix;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface StreetMention {
  /** Offset of the house number in the text. */
  index: number;
  /** Offset just after the street as printed (through its suffix when one follows within three words). */
  end: number;
  /** The street as printed: "1350 Munger Road". */
  line: string;
}

/**
 * Where a page prints this street, in any shape the address extractor may not read as a full address ("at 1350
 * Munger Road in Bartlett", "1350 Munger Rd., Bartlett, Ill."): the house number and the first street-name word,
 * with the suffix that follows. Only mentions of the same street (sameStreet) are returned.
 */
export function findStreetMentions(text: string, street: string): StreetMention[] {
  const parts = streetParts(street);
  if (!parts || parts.number.includes("-")) return [];
  // The first street-name word as the rep typed it (normalizeStreet abbreviates some words, pages may spell them out).
  const typedWords = street
    .split(",")[0]
    .split(/\s+/)
    .slice(1)
    .map((w) => w.replace(/[.,]+$/, ""))
    .filter(Boolean);
  const typed = peelStreet(nameWordsOf(typedWords), isDirection, (w) => isStreetSuffix(w)).names[0];
  if (!typed) return [];
  const num = escapeRe(parts.number.replace(/[a-z]$/i, ""));
  const re = new RegExp(
    `(?<![A-Za-z0-9-])${num}[A-Za-z]?[ \\t]+(?:(?:N|S|E|W|NE|NW|SE|SW|North|South|East|West|Northeast|Northwest|Southeast|Southwest)\\.?[ \\t]+)?${escapeRe(typed)}(?![A-Za-z0-9])`,
    "gi",
  );
  const out: StreetMention[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let end = m.index + m[0].length;
    // Up to three more words on the line: further name words, then the suffix ("Munger Industrial Road").
    const after = /^(?:[ \t]+[A-Za-z][A-Za-z'’-]*\.?){1,3}/.exec(text.slice(end))?.[0] ?? "";
    let walked = 0;
    for (const w of after.split(/([ \t]+)/)) {
      if (!w.trim()) {
        walked += w.length;
        continue;
      }
      if (isStreetSuffix(w)) {
        end += walked + w.replace(/\.$/, "").length;
        break;
      }
      if (!/^[A-Z]/.test(w)) break; // "in", "and": the street ended
      walked += w.length;
    }
    const line = squish(text.slice(m.index, end));
    if (sameStreet(line, street)) out.push({ index: m.index, end, line });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Is a site at the location?                                          */
/* ------------------------------------------------------------------ */

/** A site's address fields (a facility row or card). */
export interface SiteAddressFields {
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) => !!a?.trim() && !!b?.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
const zip5 = (z: string | null | undefined) => z?.trim().slice(0, 5) || null;

/** In the location's city (and not in another state): "Bartlett, IL" covers a site in Bartlett, IL or in Bartlett with no state saved. */
export function inLocationCity(loc: ParsedLocation, site: SiteAddressFields): boolean {
  return !!loc.city && sameText(site.city, loc.city) && (!loc.state || !site.state?.trim() || sameText(site.state, loc.state));
}

/** At the location's street (sameStreet), in its city and ZIP when both sides name one. */
export function atLocationStreet(loc: ParsedLocation, site: SiteAddressFields): boolean {
  if (!loc.street || !sameStreet(site.addressLine, loc.street)) return false;
  if (loc.city && site.city?.trim() && !inLocationCity(loc, site)) return false;
  const z = zip5(loc.zip);
  return !z || !zip5(site.zip) || zip5(site.zip) === z;
}

/** In the location's ZIP (first five digits). */
export function inLocationZip(loc: ParsedLocation, site: SiteAddressFields): boolean {
  const z = zip5(loc.zip);
  return !!z && zip5(site.zip) === z;
}

/**
 * Is a site at the location, by site selection's rules (selectSite)? Its street; else its city; else, when the
 * location names no city, its ZIP; a location that is only a state covers any site in that state.
 */
export function siteAtLocation(loc: ParsedLocation, site: SiteAddressFields): boolean {
  if (atLocationStreet(loc, site) || inLocationCity(loc, site)) return true;
  if (!loc.city && inLocationZip(loc, site)) return true;
  return !loc.street && !loc.city && !loc.zip && !!loc.state && sameText(site.state, loc.state);
}

/**
 * The location the rep entered in Research a company (hints.locationSource "rep") when none of these sites is at it
 * (siteAtLocation); null when one is, or when the location is no rep's (a batch lead) or there is none. Site
 * selection says so in its reason, and the brief shows "We didn't find a site at …" from the same rule.
 */
export function missedRepLocation(hints: CompanyResearchInput["hints"] | null | undefined, sites: SiteAddressFields[]): ParsedLocation | null {
  if (hints?.locationSource !== "rep") return null;
  const loc = hintedLocation(hints);
  if (!loc) return null;
  return sites.some((s) => siteAtLocation(loc, s)) ? null : loc;
}
