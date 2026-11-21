/**
 * Product / pack format / work step / process vocabulary used to tag facilities, derive discovery
 * criteria and build search queries. Matching is deterministic: case-insensitive, word-boundary,
 * plural-tolerant, and every tag carries the verbatim sentence (≤300 chars) it was found in.
 */
import type { TagKind } from "../types";
import type { ExtractedTag } from "./types";

export interface TaxonomyEntry {
  kind: TagKind;
  value: string; // canonical, lowercase: "crackers", "case packing", "variety packs", "sealed retail packs"
  synonyms: string[]; // phrases matched case-insensitively on word boundaries
  family?: string; // grouping for comparability, e.g. "dry_snack_bakery", "cpg_fulfillment", "protein_chilled", "beverage", "coffee"
  /** Regex sources (case-insensitive) for phrases that contain a synonym but do not mean this entry, e.g. "chocolate chips?". */
  exclude?: string[];
}

/* ------------------------------------------------------------------ */
/* Families                                                            */
/* ------------------------------------------------------------------ */

export const TAXONOMY_FAMILIES = {
  dry_snack_bakery: "Snacks & bakery",
  confectionery: "Confectionery",
  coffee_tea: "Coffee & tea",
  beverage: "Beverages",
  protein_chilled: "Protein & chilled foods",
  cpg_fulfillment: "CPG fulfillment",
  household_personal: "Household & personal care",
} as const;
export type TaxonomyFamily = keyof typeof TAXONOMY_FAMILIES;

/* ------------------------------------------------------------------ */
/* Vocabulary                                                          */
/* ------------------------------------------------------------------ */

function product(value: string, family: TaxonomyFamily, synonyms: string[], exclude?: string[]): TaxonomyEntry {
  return { kind: "product", value, family, synonyms, ...(exclude ? { exclude } : {}) };
}
function packFormat(value: string, synonyms: string[], exclude?: string[]): TaxonomyEntry {
  return { kind: "pack_format", value, synonyms, ...(exclude ? { exclude } : {}) };
}
function workStep(value: string, synonyms: string[], exclude?: string[]): TaxonomyEntry {
  return { kind: "work_step", value, synonyms, ...(exclude ? { exclude } : {}) };
}
function processStep(value: string, synonyms: string[], exclude?: string[]): TaxonomyEntry {
  return { kind: "process", value, synonyms, ...(exclude ? { exclude } : {}) };
}

const BAGGING = ["bagging", "bagger", "baggers", "bagged", "bagging line", "bag filling", "packed into bags", "packaged in bags"];
const FILLING = ["filling", "filler", "fillers", "filling line", "filling machine"];
const FILLING_EXCLUDE = ["(?:pie|cream|fruit|custard|jam|chocolate)\\s+filling"];
const BOTTLING = ["bottling", "bottled", "bottler", "bottling line"];
const CANNING = ["canning", "canned", "canner", "canning line", "mobile canning"];
const SLICING = ["slicing", "sliced", "slicer", "slicers"];
const SEALING = [
  "sealing",
  "sealed",
  "sealer",
  "sealers",
  "seals",
  "heat sealing",
  "heat sealed",
  "vacuum sealing",
  "vacuum sealed",
  "vacuum seal",
  "vacuum seals",
];
const SEALING_EXCLUDE = ["sealed\\s+bids?"];
const INDUSTRY_CODE_PHRASE = "cookie\\s+(?:and|&)\\s+cracker\\s+manufacturing";
/** Website cookie notices ("Cookie Policy", "This site uses cookies") are not baked goods. */
const COOKIE_BANNER = [
  "cookies?\\s+(?:policy|policies|settings|preferences|consent|notice|banner|statement|declaration|choices|list)",
  "(?:uses?|use\\s+of|using|accept(?:\\s+all)?|allow(?:\\s+all)?|reject(?:\\s+all)?|decline|manage|disable|enable|block|these|third[\\s-]party|first[\\s-]party|essential|analytics|marketing|functional|necessary|tracking|performance|advertising|targeting|session|persistent)\\s+cookies?",
  "cookies?\\s+(?:to|and\\s+similar)\\s+(?:improve|enhance|personali[sz]e|analy[sz]e|provide|deliver|give|remember|track|collect|measure|understand|technologies)",
];

export const TAXONOMY: TaxonomyEntry[] = [
  /* ---------------- Products: dry snacks & bakery ---------------- */
  // "Cookie and Cracker Manufacturing" is an industry classification (NAICS 311821), not a product claim:
  // it supports the baking process tag only.
  product("crackers", "dry_snack_bakery", ["cracker", "crackers", "crispbread", "crispbreads"], [INDUSTRY_CODE_PHRASE]),
  product("cookies", "dry_snack_bakery", ["cookie", "cookies", "biscotti"], [INDUSTRY_CODE_PHRASE, ...COOKIE_BANNER]),
  product("biscuits", "dry_snack_bakery", ["biscuit", "biscuits"]),
  product("snacks", "dry_snack_bakery", ["snack", "snacks", "snack foods", "savory snacks"]),
  product("chips", "dry_snack_bakery", ["chips", "tortilla chips", "potato chips", "kettle chips", "crisps"], [
    "chocolate\\s+chips?",
    "micro\\s*chips?",
    "computer\\s+chips?",
  ]),
  product("pretzels", "dry_snack_bakery", ["pretzel", "pretzels"]),
  product("granola", "dry_snack_bakery", ["granola", "granola bars", "muesli", "cereal bars"]),
  product("bread", "dry_snack_bakery", ["bread", "breads", "loaf", "loaves", "sourdough", "baguettes"]),
  product("baked goods", "dry_snack_bakery", ["baked goods", "bakery products", "baked products", "bakery goods"]),
  product("pastries", "dry_snack_bakery", ["pastry", "pastries", "croissants", "muffins", "scones"]),
  product("tortillas", "dry_snack_bakery", ["tortilla", "tortillas"]),

  /* ---------------- Products: confectionery ---------------- */
  product("chocolate", "confectionery", ["chocolate", "chocolates", "cacao", "cocoa"]),
  product("candy", "confectionery", ["candy", "candies", "gummies", "gummy candy", "lollipops", "toffee", "caramels"]),
  product("confectionery", "confectionery", [
    "confectionery",
    "confectionary",
    "confections",
    "chocolate bars",
    "candy bars",
    "sweets",
  ]),

  /* ---------------- Products: coffee & tea ---------------- */
  product("coffee", "coffee_tea", ["coffee", "coffees", "espresso", "coffee beans"]),
  product("tea", "coffee_tea", ["tea", "teas", "loose leaf tea", "tea bags", "matcha"]),

  /* ---------------- Products: beverages ---------------- */
  product("beer", "beverage", ["beer", "beers", "ale", "ales", "lager", "lagers", "ipa"]),
  product("wine", "beverage", ["wine", "wines"]),
  product("kombucha", "beverage", ["kombucha"]),
  product("juice", "beverage", ["juice", "juices", "cold pressed juice"]),
  product("spirits", "beverage", ["spirits", "distilled spirits", "whiskey", "whisky", "vodka", "liqueur"]),
  product("soda", "beverage", ["soda", "sodas", "soft drink", "soft drinks"]),
  product("sparkling water", "beverage", ["sparkling water", "seltzer", "mineral water"]),

  /* ---------------- Products: protein & chilled ---------------- */
  product("deli meats", "protein_chilled", [
    "deli meat",
    "deli meats",
    "deli products",
    "sliced meats",
    "lunch meat",
    "lunchmeat",
    "luncheon meat",
    "cold cuts",
    "charcuterie",
  ]),
  product("sausages", "protein_chilled", ["sausage", "sausages", "bratwurst", "chorizo", "salami", "kielbasa"]),
  product("hot dogs", "protein_chilled", ["hot dog", "hot dogs", "frankfurter", "frankfurters", "franks", "wieners"]),
  product("cooked meats", "protein_chilled", ["cooked meat", "cooked meats", "roast beef", "ready to eat meats", "smoked meats", "cured meats"]),
  product("bacon", "protein_chilled", ["bacon"]),
  product("poultry", "protein_chilled", ["poultry", "chicken", "turkey"]),
  product("seafood", "protein_chilled", ["seafood", "fish", "salmon", "shellfish", "shrimp"]),
  product("fresh pork", "protein_chilled", ["fresh pork", "pork"]),
  product("prepared foods", "protein_chilled", ["prepared foods", "prepared food", "prepared meals", "ready meals", "ready to eat meals"]),
  product("chilled foods", "protein_chilled", ["chilled foods", "chilled food", "refrigerated foods", "refrigerated food", "perishable foods"]),
  product(
    "protein",
    "protein_chilled",
    ["protein", "proteins", "meat processing", "meat processor", "meat processors", "meat products", "processed meats", "meat packing", "meatpacking"],
    ["protein\\s+(?:bars?|powders?|shakes?)"],
  ),

  /* ---------------- Products: CPG fulfillment ---------------- */
  product("consumer packaged goods", "cpg_fulfillment", ["consumer packaged goods", "cpg", "consumer goods", "consumer products", "packaged goods"]),
  product("specialty foods", "cpg_fulfillment", ["specialty food", "specialty foods", "gourmet food", "gourmet foods", "artisan foods"]),
  product("gift sets", "cpg_fulfillment", [
    "gift set",
    "gift sets",
    "gift box",
    "gift boxes",
    "gift basket",
    "gift baskets",
    "gift pack",
    "gift packs",
    "gift kits",
    "gifting",
    "corporate gifts",
  ]),
  product("subscription boxes", "cpg_fulfillment", ["subscription box", "subscription boxes", "subscription kits"]),
  product("ecommerce orders", "cpg_fulfillment", [
    "ecommerce orders",
    "e-commerce orders",
    "online orders",
    "dtc orders",
    "direct to consumer orders",
    "ecommerce",
    "e-commerce",
  ]),

  /* ---------------- Products: household & personal care ---------------- */
  product("detergents", "household_personal", ["detergent", "detergents", "laundry detergent"]),
  product("cleaning products", "household_personal", ["cleaning products", "cleaning supplies", "household cleaners"]),
  product("cosmetics", "household_personal", ["cosmetics", "cosmetic", "beauty products", "skincare", "skin care", "makeup"]),
  product("personal care", "household_personal", ["personal care", "personal care products", "toiletries", "shampoo", "lotions"]),

  /* ---------------- Pack formats ---------------- */
  packFormat("bags", ["bag", "bags"], ["(?:air|sand|tote|trash|garbage)\\s*bags?"]),
  packFormat("pouches", ["pouch", "pouches", "stand up pouches"]),
  packFormat("cartons", ["carton", "cartons", "folding cartons"]),
  packFormat("boxes", ["box", "boxes"], ["p\\.?\\s?o\\.?\\s+box(?:es)?"]),
  packFormat("shipping cases", [
    "shipping cases",
    "shipping case",
    "master cases",
    "corrugated cases",
    "wholesale cases",
    "retail cases",
    "split cases",
    "mixed cases",
    "shipper cases",
  ]),
  packFormat("trays", ["tray", "trays"]),
  packFormat("sealed retail packs", [
    "sealed retail packs",
    "sealed retail pack",
    "retail packs",
    "retail pack",
    "sealed packs",
    "sealed packages",
    "sealed deli packs",
    "vacuum packs",
    "vacuum pack",
    "vacuum packed",
    "vacuum packaged",
    "modified atmosphere",
    "modified atmosphere packaging",
    "map packaging",
  ]),
  packFormat("cans", ["cans", "aluminum cans"]),
  packFormat("bottles", ["bottle", "bottles", "glass bottles"]),
  packFormat("jugs", ["jug", "jugs", "gallon jugs"]),
  packFormat("pails", ["pail", "pails", "buckets"]),
  packFormat("totes", ["tote", "totes", "bulk totes"]),
  packFormat("pallets", ["pallet", "pallets"]),
  packFormat("variety packs", [
    "variety pack",
    "variety packs",
    "variety boxes",
    "assortment packs",
    "assorted packs",
    "sampler packs",
    "sampler pack",
    "mixed packs",
    "multipacks",
    "multi packs",
    "assortment",
    "assortments",
  ]),
  packFormat("kits", ["kit", "kits", "custom kits", "gift kits", "meal kits", "sample kits"], [
    "(?:tool|press|media|brand|starter|developer|test)\\s+kits?",
  ]),

  /* ---------------- Work steps ---------------- */
  workStep("bagging", BAGGING),
  workStep("cartoning", ["cartoning", "cartoner", "cartoners", "cartoned", "cartoning line", "packed into cartons"]),
  workStep("case packing", [
    "case packing",
    "casepacking",
    "case packer",
    "case packers",
    "case pack",
    "case packed",
    "secondary packaging",
    "packed into cases",
    "packed in cases",
    "packed into shipping cases",
    "packed into wholesale cases",
    "packed into retail cases",
    "packed into master cases",
    "into shipping cases",
    "into wholesale cases",
    "into retail cases",
    "into cases",
  ]),
  workStep("palletizing", [
    "palletizing",
    "palletising",
    "palletize",
    "palletizer",
    "palletizers",
    "palletized",
    "pallet building",
    "stacked on pallets",
  ]),
  workStep("depalletizing", ["depalletizing", "depalletising", "depalletizer", "depalletizers"]),
  workStep("stretch wrapping", ["stretch wrapping", "stretch wrapper", "stretch wrapped", "stretch wrap", "pallet wrapping"]),
  workStep("kitting", ["kitting", "kitted", "kit assembly", "kit building", "kit packing", "custom kitting", "assemble kits", "assembles kits", "assembling kits"]),
  workStep("bundling", ["bundling", "bundled", "bundles", "bundle packs"]),
  workStep("order fulfillment", [
    "order fulfillment",
    "order fulfilment",
    "pick and pack",
    "pick & pack",
    "ecommerce fulfillment",
    "e-commerce fulfillment",
    "fulfillment services",
    "dtc fulfillment",
    "3pl fulfillment",
    "order picking",
    "fulfill orders",
    "fulfills orders",
    "fulfilling orders",
  ]),
  workStep("open-case picking", [
    "open-case picking",
    "open case picking",
    "open-case operations",
    "open-case operation",
    "each picking",
    "piece picking",
    "pick individual items",
  ]),
  workStep("co-packing", [
    "co-packing",
    "copacking",
    "co-packer",
    "co-packers",
    "copacker",
    "copackers",
    "co-packed",
    "contract packaging",
    "contract packing",
    "contract packager",
    "contract packagers",
    "co-manufacturing",
    "co-manufacturer",
    "co-manufacturers",
    "comanufacturing",
    "contract manufacturing",
    "contract manufacturer",
    "contract manufacturers",
    "private label manufacturing",
    "private label manufacturer",
  ]),
  workStep("labeling", ["labeling", "labelling", "labeler", "labeller", "labelers", "label application"]),
  workStep("filling", FILLING, FILLING_EXCLUDE),
  workStep("bottling", BOTTLING),
  workStep("canning", CANNING),
  workStep("capping", ["capping", "capper", "cappers", "capping machine"]),
  workStep("sealing", SEALING, SEALING_EXCLUDE),
  workStep("slicing", SLICING),
  workStep("wrapping", ["wrapping", "wrapped", "wrapper", "wrappers", "wrapping machine"]),
  workStep("flow wrapping", ["flow wrapping", "flow wrapper", "flow wrappers", "flow wrapped", "flow wrap", "flowwrap", "horizontal flow wrapper"]),
  workStep("refrigerated dispatch", [
    "refrigerated dispatch",
    "cold chain",
    "refrigerated shipping",
    "refrigerated distribution",
    "refrigerated trucks",
    "refrigerated delivery",
    "reefer trucks",
    "chilled distribution",
    "cold storage",
  ]),

  /* ---------------- Processes (ChemE filters) ---------------- */
  processStep("blending", ["blending", "blender", "blenders"]),
  processStep("mixing", ["mixing", "mixer", "mixers"]),
  processStep("filling", FILLING, FILLING_EXCLUDE),
  processStep("bottling", BOTTLING),
  processStep("canning", CANNING),
  processStep("bagging", BAGGING),
  processStep("roasting", ["roasting", "roasted", "roaster", "roasters", "roastery", "roasteries", "roasts"]),
  processStep("brewing", ["brewing", "brew", "brews", "brewed", "brewery", "breweries", "brewhouse"]),
  processStep("baking", [
    "baking",
    "bake",
    "bakes",
    "baked",
    "bakery",
    "bakeries",
    "oven",
    "ovens",
    "commercial bakery",
    "cookie and cracker manufacturing",
  ]),
  processStep("cooking", ["cooking", "cooked", "kettle cooked", "kettles", "smokehouse", "smokehouses", "cook chill"]),
  processStep("slicing", SLICING),
  processStep("sealing", SEALING, SEALING_EXCLUDE),
  processStep("molding", ["molding", "moulding", "molded", "moulded", "molds", "moulds"]),
  processStep("extrusion", ["extrusion", "extruded", "extruder", "extruders"]),
  processStep("fermentation", ["fermentation", "fermented", "fermenting", "ferments", "fermenter", "fermenters"]),
];

/* ------------------------------------------------------------------ */
/* Matching internals                                                  */
/* ------------------------------------------------------------------ */

/** Phrases that never get an automatic singular/plural variant (the variant means something else). */
const NO_VARIANT = new Set([
  "cans",
  "can",
  "chips",
  "crisps",
  "sweets",
  "spirits",
  "seals",
  "molds",
  "moulds",
  "franks",
  "ales",
  "roasts",
  "brews",
  "bakes",
  "ferments",
  "bundles",
  "kettles",
  "lotions",
  "proteins",
]);

/** Lowercase, unify apostrophes/dashes, collapse whitespace. */
export function normalizeTerm(term: string): string {
  return term
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Singular/plural variants of a phrase's last word (deterministic, conservative). */
export function phraseVariants(phrase: string): string[] {
  const p = normalizeTerm(phrase);
  const out = new Set<string>([p]);
  if (NO_VARIANT.has(p)) return [...out];
  const m = p.match(/^(.*?)([a-z0-9]+)$/);
  if (!m) return [...out];
  const [, head, last] = m;
  if (last.length < 3 || /\d/.test(last) || /(?:ing|ed)$/.test(last)) return [...out];
  if (last.endsWith("ies") && last.length > 4) {
    out.add(head + last.slice(0, -3) + "y");
  } else if (/(?:x|ch|sh|ss|z)es$/.test(last)) {
    out.add(head + last.slice(0, -2));
  } else if (last.endsWith("s") && !last.endsWith("ss") && !last.endsWith("us")) {
    out.add(head + last.slice(0, -1));
  } else if (last.endsWith("y") && !/[aeiou]y$/.test(last)) {
    out.add(head + last.slice(0, -1) + "ies");
  } else if (/(?:x|ch|sh|ss|z)$/.test(last)) {
    out.add(head + last + "es");
  } else if (!last.endsWith("s")) {
    out.add(head + last + "s");
  }
  return [...out];
}

/** Regex source for one phrase: spaces and hyphens interchangeable, apostrophes either style. */
function phraseSource(phrase: string): string {
  return phrase
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => escapeRe(w).replace(/'/g, "['’]"))
    .join("[\\s\\-]+");
}

interface CompiledEntry {
  entry: TaxonomyEntry;
  re: RegExp;
  exclude: RegExp[];
}

let compiled: CompiledEntry[] | null = null;

function compile(): CompiledEntry[] {
  if (compiled) return compiled;
  compiled = TAXONOMY.map((entry) => {
    const phrases = new Set<string>();
    for (const s of [entry.value, ...entry.synonyms]) for (const v of phraseVariants(s)) phrases.add(v);
    // Longest phrases first so the quote anchors on the most specific wording.
    const alts = [...phrases].sort((a, b) => b.length - a.length).map(phraseSource);
    const re = new RegExp(`(?<![A-Za-z0-9])(?:${alts.join("|")})(?![A-Za-z0-9])`, "gi");
    const exclude = (entry.exclude ?? []).map((src) => new RegExp(src, "gi"));
    return { entry, re, exclude };
  });
  return compiled;
}

function excluded(text: string, start: number, end: number, exclude: RegExp[]): boolean {
  if (!exclude.length) return false;
  const from = Math.max(0, start - 40);
  const window = text.slice(from, Math.min(text.length, end + 40));
  for (const re of exclude) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(window))) {
      const s = from + m.index;
      const e = s + m[0].length;
      if (s <= start && e >= end) return true;
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Quotes                                                              */
/* ------------------------------------------------------------------ */

const ABBREVIATIONS = new Set([
  "st",
  "ave",
  "blvd",
  "rd",
  "dr",
  "ln",
  "ct",
  "pl",
  "pkwy",
  "hwy",
  "ste",
  "inc",
  "co",
  "corp",
  "ltd",
  "llc",
  "no",
  "mr",
  "ms",
  "mrs",
  "jr",
  "sr",
  "vs",
  "etc",
  "dept",
  "bldg",
  "mt",
  "ft",
  "approx",
  "est",
  "u.s",
  "e.g",
  "i.e",
]);

function isSentenceEnd(text: string, i: number): boolean {
  // text[i] is one of . ! ? and is followed by whitespace (or end).
  const ch = text[i];
  if (ch !== ".") return true;
  const before = text.slice(Math.max(0, i - 12), i);
  const word = (before.match(/([A-Za-z.]+)$/)?.[1] ?? "").toLowerCase();
  if (!word) return true;
  if (ABBREVIATIONS.has(word)) return false;
  if (/^[a-z]$/.test(word)) return false; // initials: "N. Virginia", "J. Smith"
  return true;
}

/** Start/end of the sentence (or line) containing [start, end). */
function sentenceBounds(text: string, start: number, end: number): [number, number] {
  let s = start;
  while (s > 0) {
    const c = text[s - 1];
    if (c === "\n") break;
    if ((c === "." || c === "!" || c === "?") && /\s/.test(text[s] ?? " ") && isSentenceEnd(text, s - 1)) break;
    s--;
  }
  let e = end;
  while (e < text.length) {
    const c = text[e];
    if (c === "\n") break;
    if ((c === "." || c === "!" || c === "?") && (e + 1 >= text.length || /\s/.test(text[e + 1])) && isSentenceEnd(text, e)) {
      e++;
      break;
    }
    e++;
  }
  return [s, e];
}

/**
 * Verbatim quote around text[start, end): the containing sentence when it fits in `max` chars,
 * otherwise a window centered on the match, trimmed to word boundaries. Whitespace is collapsed.
 */
export function quoteAround(text: string, start: number, end: number, max = 300): string {
  if (!text) return "";
  start = Math.max(0, Math.min(start, text.length));
  end = Math.max(start, Math.min(end, text.length));
  const [ss, se] = sentenceBounds(text, start, end);
  const sentence = text.slice(ss, se).replace(/\s+/g, " ").trim();
  if (sentence.length <= max && sentence.length > 0) return sentence;
  const matchLen = end - start;
  if (matchLen >= max) return cutAtWord(text.slice(start, end).replace(/\s+/g, " ").trim(), max);
  const room = max - matchLen;
  let ws = Math.max(ss, start - Math.floor(room / 2));
  let we = Math.min(se, end + (room - (start - ws)));
  ws = Math.max(ss, Math.min(ws, we - max));
  // Trim to word boundaries without cutting into the match.
  if (ws > ss) {
    const sp = text.slice(ws, start).search(/\s/);
    if (sp >= 0) ws = ws + sp + 1;
  }
  if (we < se) {
    const tail = text.slice(end, we);
    const lastSp = tail.search(/\s\S*$/);
    if (lastSp >= 0) we = end + lastSp;
  }
  let q = text.slice(ws, we).replace(/\s+/g, " ").trim();
  if (q.length > max) q = cutAtWord(q, max);
  return q;
}

function cutAtWord(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.5 ? cut.slice(0, sp) : cut).trim();
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export interface TaxonomyHit extends ExtractedTag {
  index: number;
  matched: string;
}

/**
 * Character spans of link targets, image targets and bare URLs. A word inside a URL or file name
 * ("/collections/cooked-salumi", "cpg-sec-525750", "sausage-hero.jpg") is not a statement about the business.
 */
function urlSpans(text: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /\]\([^)\s]*\)|<?(?:https?:\/\/|www\.)[^\s)>\]"']+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/**
 * All taxonomy hits (first occurrence per kind+value outside URLs), with offsets. With `perEntry` > 1, up to that
 * many occurrences of each kind+value (extraction picks the one whose sentence actually affirms the claim, e.g. not
 * the line where the word is only part of the business's name).
 */
export function findTaxonomyHits(text: string, opts: { perEntry?: number } = {}): TaxonomyHit[] {
  const perEntry = Math.max(1, opts.perEntry ?? 1);
  if (!text) return [];
  const out: TaxonomyHit[] = [];
  const urls = /https?:\/\/|www\.|\]\(/.test(text) ? urlSpans(text) : [];
  const inUrl = (s: number) => urls.some(([a, b]) => s >= a && s < b);
  for (const { entry, re, exclude } of compile()) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let found = 0;
    while ((m = re.exec(text))) {
      const s = m.index;
      const e = s + m[0].length;
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      if (urls.length && inUrl(s)) continue;
      if (excluded(text, s, e, exclude)) continue;
      out.push({ kind: entry.kind, value: entry.value, quote: quoteAround(text, s, e), index: s, matched: m[0] });
      if (++found >= perEntry) break;
    }
  }
  return out.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind) || a.value.localeCompare(b.value));
}

/** Find taxonomy terms in text, each with a verbatim quote. One tag per (kind, value). */
export function matchTaxonomy(text: string): ExtractedTag[] {
  return findTaxonomyHits(text).map(({ kind, value, quote }) => ({ kind, value, quote }));
}

/**
 * lookupTerm's answers by term. TAXONOMY is a constant, so an answer never changes; a brief's peer scan asks for the
 * families of every product tag in the workspace once per brief (30 briefs x 1,000 sites in one revalidation pass).
 * Bounded: cleared when it outgrows LOOKUP_CACHE_MAX distinct terms.
 */
const lookupCache = new Map<string, TaxonomyEntry[]>();
const LOOKUP_CACHE_MAX = 10_000;

/** Entries whose canonical value or any synonym (incl. singular/plural variants) equals the term. */
export function lookupTerm(term: string): TaxonomyEntry[] {
  let hit = lookupCache.get(term);
  if (!hit) {
    if (lookupCache.size >= LOOKUP_CACHE_MAX) lookupCache.clear();
    hit = lookupTermUncached(term);
    lookupCache.set(term, hit);
  }
  // A new array per call, as before: a caller may change its copy.
  return [...hit];
}

function lookupTermUncached(term: string): TaxonomyEntry[] {
  const t = normalizeTerm(term).replace(/-/g, " ");
  if (!t) return [];
  const variants = new Set(phraseVariants(t).map((v) => v.replace(/-/g, " ")));
  const byValue = TAXONOMY.filter((e) => variants.has(normalizeTerm(e.value).replace(/-/g, " ")));
  if (byValue.length) return byValue;
  return TAXONOMY.filter((e) =>
    e.synonyms.some((s) => phraseVariants(s).some((v) => variants.has(v.replace(/-/g, " ")))),
  );
}

/** Canonical taxonomy values for a term (empty when the term is not in the vocabulary). */
export function canonicalValues(term: string): string[] {
  return [...new Set(lookupTerm(term).map((e) => e.value))];
}

/** Canonical values + synonyms for a list of terms (used to build discovery queries and match criteria). */
export function expandTerms(terms: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => {
    const n = normalizeTerm(s);
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  };
  for (const term of terms) {
    const entries = lookupTerm(term);
    if (!entries.length) {
      add(term);
      continue;
    }
    for (const e of entries) add(e.value);
    for (const e of entries) for (const s of e.synonyms) add(s);
  }
  return out;
}

/** Taxonomy families a set of canonical values belongs to. */
export function familiesOf(values: string[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    for (const e of lookupTerm(v)) {
      if (e.family && !out.includes(e.family)) out.push(e.family);
    }
  }
  return out;
}

/** Kind(s) a term belongs to, e.g. "bagging" -> ["work_step", "process"]. */
export function kindsOf(term: string): TagKind[] {
  return [...new Set(lookupTerm(term).map((e) => e.kind))];
}

/** Entries of one kind (e.g. the ChemE process filters). */
export function entriesOfKind(kind: TagKind): TaxonomyEntry[] {
  return TAXONOMY.filter((e) => e.kind === kind);
}
