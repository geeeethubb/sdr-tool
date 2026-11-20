/**
 * Evidence sources for display (docs/pilot/IMPLEMENTATION_PLAN.md B6, decision 9). Pure and client-safe.
 *
 * - readableExcerpt: scraped Markdown links, page metadata and headings read as words in the summary; the stored quote
 *   is never edited (`original` is byte-for-byte the input) and stays available as the exact source text.
 * - sourceIndex: one entry per document (identical URLs grouped), each claim keeping its exact excerpt, research notes
 *   (stored questions) kept apart and never shown as an excerpt.
 * - claimAttribution: "Publisher · year" (document year, never a retrieval year) that focuses the excerpt.
 */
import type { EvidenceView, SourceView } from "../api-types";
import type { EvidenceAcceptance, EvidenceScope, Provenance } from "../types";
import { normalizeOrgName } from "../util/text";
import { EXCERPT_KIND_LABEL, UNDATED, fmtDateWithYear } from "./vocabulary";

export type ExcerptKind = "plain" | "list_link" | "email_link" | "page_meta" | "page_description" | "heading" | "image" | "markdown";

export interface ReadableExcerpt {
  kind: ExcerptKind;
  /** EXCERPT_KIND_LABEL[kind], or null for plain text. */
  label: string | null;
  /** Readable description; for plain text, the quote unchanged. */
  text: string;
  links: { text: string; url: string }[];
  /** true when text !== original. */
  changed: boolean;
  /** Always byte-for-byte the stored quote. */
  original: string;
}

/* ------------------------------------------------------------------ */
/* Readable excerpts                                                   */
/* ------------------------------------------------------------------ */

const q = (s: string) => `“${s}”`;

/** "host/path" without scheme, www., query or trailing slash: the readable form of a link target. */
function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}`;
  } catch {
    return url.replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  }
}

/** Strip emphasis markers (**x**, __x__, *x*, _x_, `x`) from a fragment. */
function stripEmphasis(s: string): string {
  return s
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, "$1$2")
    .replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1");
}

const LINK_RE = /(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function metaLabel(key: string): string {
  return key
    .replace(/^(?:og|twitter|article|product|book|profile|fb|al):/i, "")
    .replace(/[_:.-]+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Readable form of a stored quote. Families: "- [Text](url)" / "* [Text](url)" (list_link), "[x](mailto:…)"
 * (email_link), "meta-og:site_name: X" (page_meta), "meta-description: X" / "meta-og:description: X"
 * (page_description), "# Heading" (heading), "![alt](url)" (image), inline links or emphasis inside a sentence
 * (markdown: plain text + links). Anything else is plain and unchanged. Never edits `original`.
 */
export function readableExcerpt(quote: string): ReadableExcerpt {
  const original = quote;
  const s = quote.trim();
  const make = (kind: ExcerptKind, text: string, links: { text: string; url: string }[] = []): ReadableExcerpt => ({
    kind,
    label: kind === "plain" ? null : EXCERPT_KIND_LABEL[kind] || null,
    text,
    links,
    changed: text !== original,
    original,
  });

  // Page metadata: "meta-og:site_name: X", "meta-description: X", "meta-twitter:description: X".
  const meta = /^meta-([A-Za-z0-9_:.-]+?)\s*:\s+([\s\S]+)$/.exec(s);
  if (meta) {
    const key = meta[1];
    const value = stripEmphasis(meta[2].trim());
    if (/(^|:)description$/i.test(key)) return make("page_description", `${EXCERPT_KIND_LABEL.page_description}: ${q(value)}`);
    return make("page_meta", `${EXCERPT_KIND_LABEL.page_meta} (${metaLabel(key) || "tag"}): ${q(value)}`);
  }

  // A heading line: "# Title" … "###### Title".
  const heading = /^#{1,6}\s+([^\n]+?)\s*#*$/.exec(s);
  if (heading) {
    const text = stripEmphasis(heading[1].replace(LINK_RE, (_m, _b, t) => t).trim());
    return make("heading", `${EXCERPT_KIND_LABEL.heading}: ${q(text)}`);
  }

  // A single image: "![alt](url)".
  const image = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(s);
  if (image) {
    const alt = stripEmphasis(image[1].trim());
    return make("image", `${EXCERPT_KIND_LABEL.image}: ${alt ? q(alt) : "no description"}`, [{ text: alt, url: image[2] }]);
  }

  // A single link, optionally a list item: "- [Text](url)", "* [Text](url)", "[Text](url)".
  const single = /^(?:[-*+]\s+|\d+[.)]\s+)?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(s);
  if (single) {
    const text = stripEmphasis(single[1].trim());
    const url = single[2];
    if (/^mailto:/i.test(url)) {
      const addr = url.replace(/^mailto:/i, "").split("?")[0];
      return make("email_link", `${EXCERPT_KIND_LABEL.email_link}: ${q(text || addr)}${text && text !== addr ? ` (${addr})` : ""}`, [{ text, url }]);
    }
    const isList = /^(?:[-*+]\s+|\d+[.)]\s+)/.test(s);
    if (isList) return make("list_link", `${EXCERPT_KIND_LABEL.list_link}: ${q(text)} (${shortUrl(url)})`, [{ text, url }]);
    return make("markdown", `${text} (${shortUrl(url)})`, [{ text, url }]);
  }

  // Inline formatting inside a sentence: links become their text, emphasis is dropped.
  const links: { text: string; url: string }[] = [];
  let hasFormatting = false;
  let text = s.replace(LINK_RE, (_m, _bang: string, t: string, url: string) => {
    hasFormatting = true;
    const label = stripEmphasis(t.trim());
    links.push({ text: label, url });
    return label;
  });
  const stripped = stripEmphasis(text);
  if (stripped !== text) hasFormatting = true;
  text = stripped;
  if (hasFormatting) return make("markdown", text.replace(/\s{2,}/g, " ").trim(), links);
  return make("plain", original);
}

/* ------------------------------------------------------------------ */
/* Keys, anchors, publisher, year                                      */
/* ------------------------------------------------------------------ */

/** Lowercased host without www., no fragment, no utm_*\/fbclid, no trailing "/" or "index.html". Never merges by title. */
export function sourceKey(url: string): string {
  const raw = (url ?? "").trim();
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const params = [...u.searchParams.entries()].filter(([k]) => !/^utm_/i.test(k) && k.toLowerCase() !== "fbclid");
    const query = params.length ? `?${params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}` : "";
    const path = u.pathname.replace(/\/index\.html?$/i, "").replace(/\/+$/, "");
    return `${host}${u.port ? `:${u.port}` : ""}${path}${query}`;
  } catch {
    return raw.toLowerCase().replace(/#.*$/, "").replace(/\/index\.html?$/i, "").replace(/\/+$/, "");
  }
}

/** FNV-1a 32-bit hash of a string as 8 hex characters. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** "src-" + 8 hex (FNV-1a of the key). */
export function sourceAnchorId(key: string): string {
  return `src-${fnv1a(key)}`;
}
/** "ex-" + evidenceId. */
export function excerptAnchorId(evidenceId: string): string {
  return `ex-${evidenceId}`;
}
/** "claim-" + n. */
export function claimAnchorId(n: number): string {
  return `claim-${n}`;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Spaced separators between a page name and a site name: "Page — Site", "Page | Site", "Page – Site", "Page - Site". */
const TITLE_SEPARATOR = /\s+[—|–]\s+|\s+-\s+/;
/** The separators B6 reads by position (" — ", " | ", " – "); a positional publisher never contains one. */
const B6_SEPARATOR = /\s[—|–]\s/;
/** Trailing parentheticals of a title segment: "File #2022-0001 (… loan)", "board packet (tax abatement)". */
const TRAILING_PARENS = /(?:\s*\([^()]*\))+\s*$/;
/** "City of Springfield", "The Harbor": the name the host carries follows the prefix. */
const ORG_PREFIX = /^(?:the|(?:city|county|town|village|state|port|district)\s+of)\s+/i;
/** The same prefix run into a host label: "cityofspringfield" also names "springfield". */
const HOST_ORG_PREFIX = /^(?:city|county|town|village|state|port|district)of(?=[a-z0-9]{3})/;
/** Second-level suffixes of two-letter country domains ("example.co.uk"). */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu", "ltd", "plc"]);
/** Host labels that never name a site. */
const GENERIC_HOST_LABELS = new Set(["www", "www2", "shop", "store", "blog", "news", "app", "web", "info", "home", "pages", "online", "site", "portal", "secure", "mail"]);
/**
 * Subdomains that name a section of a site, never its publisher: "investors.acme.com", "support.acme.com". (A city
 * or agency subdomain such as "springfield.legistar.com" or "econdev.ts.gov" does name the publisher and is kept.)
 */
const SECTION_HOST_LABELS = new Set([
  "investors", "investor", "support", "help", "helpdesk", "press", "newsroom", "media", "docs", "doc", "data", "developer",
  "developers", "dev", "api", "cdn", "static", "assets", "files", "images", "img", "mobile", "careers", "jobs", "about",
  "corporate", "corp", "global", "account", "accounts", "login", "community", "forum", "forums", "events", "status",
  "learn", "library", "kb", "knowledge", "apps", "admin", "ecommerce", "checkout", "cart", "go", "get", "my",
]);
const MAX_PUBLISHER = 40;

function foldName(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}
function compactName(s: string): string {
  return foldName(s).replace(/[^a-z0-9]/g, "");
}
function isGenericTitle(s: string): boolean {
  return GENERIC_TITLES.has(s.trim().toLowerCase());
}

/**
 * The labels of a host that name its site: "acme.com" → ["acme"], "springfield.legistar.com" → ["springfield",
 * "legistar"], "springfield-il.gov" → ["springfieldil", "springfield"] (the first word of a hyphenated label too),
 * "cityofspringfield.gov" → ["cityofspringfield", "springfield"]. Section subdomains ("investors.", "support.") are
 * left out.
 */
function siteLabels(host: string | null): string[] {
  if (!host) return [];
  const parts = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (parts.length > 1) {
    const tld = parts.pop() ?? "";
    if (tld.length === 2 && parts.length > 1 && SECOND_LEVEL.has(parts[parts.length - 1])) parts.pop();
  }
  const out = new Set<string>();
  parts.forEach((part, i) => {
    const whole = compactName(part);
    if (i < parts.length - 1 && SECTION_HOST_LABELS.has(whole)) return;
    const first = compactName(part.split("-")[0] ?? "");
    for (const label of [whole, first, whole.replace(HOST_ORG_PREFIX, "")]) {
      if (label.length >= 3 && !/^\d+$/.test(label) && !GENERIC_HOST_LABELS.has(label)) out.add(label);
    }
  });
  return [...out];
}

/**
 * The whole label of a host that is one organization's own domain: "acme.com", "www.acme.com", "investors.acme.com",
 * "acme.co.uk" → "acme". Null when a subdomain names a site of its own on it ("springfield.legistar.com",
 * "econdev.ts.gov") and for a government domain (".gov", ".mil", "gov.uk"), which is never a company's own.
 */
function ownSiteLabel(host: string | null): string | null {
  if (!host) return null;
  const parts = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (parts.length < 2) return null;
  const tld = parts.pop() ?? "";
  let second: string | null = null;
  if (tld.length === 2 && parts.length > 1 && SECOND_LEVEL.has(parts[parts.length - 1])) second = parts.pop() ?? null;
  if (tld === "gov" || tld === "mil" || second === "gov") return null;
  const own = compactName(parts.pop() ?? "");
  const subdomainSite = parts.some((p) => {
    const c = compactName(p);
    return !GENERIC_HOST_LABELS.has(c) && !SECTION_HOST_LABELS.has(c);
  });
  return !subdomainSite && own.length >= 3 && !/^\d+$/.test(own) ? own : null;
}

/**
 * true when `label` is spelled by leading parts of `words`, starting with the first word and in order, other words
 * skipped: "harborbread" ← Harbor (Artisan) Bread·s, "ncgazette" ← N·orth C·ounty Gazette.
 */
function spellsLabel(label: string, words: readonly string[]): boolean {
  const failed = new Set<string>();
  const go = (li: number, wi: number): boolean => {
    if (li === label.length) return true;
    const key = `${li}:${wi}`;
    if (failed.has(key)) return false;
    for (let w = wi; w < words.length; w++) {
      const word = words[w];
      for (let k = Math.min(word.length, label.length - li); k >= 1; k--) {
        if (label.startsWith(word.slice(0, k), li) && go(li + k, w + 1)) return true;
      }
      if (li === 0) break; // anchored at the first word
    }
    failed.add(key);
    return false;
  };
  return words.length > 0 && go(0, 0);
}

/**
 * How plainly a title segment names the page's host: 3 it is the host's name ("Harbor Beer Co." on harborbeer.com,
 * "Acme Foods" on acmefoods.com, "City of Springfield" on springfield.legistar.com or cityofspringfield.gov), 2 it
 * starts with or spells it ("Acme Chocolate" on acme.com, "Springfield Planning Commission" on springfield-il.gov),
 * 1 one of its words is a host label ("State ECONDEV board packet" on econdev.ts.gov), 0 it does not.
 * Corporate suffixes (Inc., LLC, Co.) are ignored, as in normalizeOrgName.
 */
function hostScore(name: string, labels: readonly string[]): number {
  if (!labels.length) return 0;
  const full = compactName(name);
  const org = normalizeOrgName(name.replace(ORG_PREFIX, ""));
  const bare = org.replace(/ /g, "");
  const bareWords = org.split(" ").filter(Boolean);
  const words = foldName(name).split(/[^a-z0-9]+/).filter(Boolean);
  let best = 0;
  for (const label of labels) {
    if (full === label || (bare && (bare === label || (bare.length >= 3 && label.startsWith(bare))))) return 3;
    if ((bare && bare.startsWith(label)) || spellsLabel(label, bareWords)) best = Math.max(best, 2);
    else if (words.includes(label)) best = Math.max(best, 1);
  }
  return best;
}

/** A title's segments between spaced separators (TITLE_SEPARATOR), each with its offset in the title. */
function titleParts(title: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  const sep = new RegExp(TITLE_SEPARATOR.source, "g");
  let from = 0;
  for (let m = sep.exec(title); m; m = sep.exec(title)) {
    out.push({ text: title.slice(from, m.index).trim(), at: from });
    from = m.index + m[0].length;
  }
  out.push({ text: title.slice(from).trim(), at: from });
  return out.filter((p) => !!p.text);
}

/**
 * The title segment that names the page's host most plainly (with its hostScore and offset): "Our Factory — Acme
 * Chocolate" on acmechocolate.com → "Acme Chocolate", "… Agreement — City of Springfield / Harbor Breads (Exhibit 1)"
 * on springfield.legistar.com → "City of Springfield". Page labels ("Contact", "Our Factory") never count. Equal
 * scores give the later segment, the site of a "Page — Site" title (any separator). Null when none names it.
 */
function siteSegment(title: string, labels: readonly string[]): { text: string; score: number; at: number } | null {
  if (!labels.length) return null;
  const parts = titleParts(title);
  if (parts.length < 2) return null;
  const found: { text: string; score: number; at: number }[] = [];
  for (const part of parts) {
    const base = part.text.replace(TRAILING_PARENS, "").trim();
    // "City of Springfield / Harbor Breads": each party is a candidate too.
    const names = base.includes(" / ") ? [base, ...base.split(" / ").map((x) => x.trim())] : [base];
    for (const text of names) {
      if (!text || text.length > MAX_PUBLISHER || isGenericTitle(text)) continue;
      const score = hostScore(text, labels);
      if (score > 0) found.push({ text, score, at: part.at });
    }
  }
  found.sort((a, b) => b.score - a.score || b.at - a.at || a.text.length - b.text.length);
  return found[0] ?? null;
}

/**
 * The B6 publisher, read by position (with its offset in the title): the segment before the first " — " ("Example
 * State board packet — Company"), else the segment after the last " | " or " – " ("Our story | Harbor Roasters"); each
 * ≤ 40 characters. A page label is never the publisher: "Contact — Harbor Bakery" gives the other side, "Harbor
 * Roasters | Our story" the side before it.
 */
function positionalPublisher(title: string): { text: string; at: number } | null {
  const fits = (x: string) => !!x && x.length <= MAX_PUBLISHER && !isGenericTitle(x) && !B6_SEPARATOR.test(x);
  const dash = title.indexOf(" — ");
  if (dash > 0) {
    const head = title.slice(0, dash).trim();
    const tail = title.slice(dash + 3).trim();
    if (fits(head)) return { text: head, at: 0 };
    if (isGenericTitle(head) && fits(tail)) return { text: tail, at: dash + 3 };
  }
  const cut = Math.max(title.lastIndexOf(" | "), title.lastIndexOf(" – "));
  if (cut >= 0) {
    const head = title.slice(0, cut).trim();
    const tail = title.slice(cut + 3).trim();
    if (fits(tail)) return { text: tail, at: cut + 3 };
    if (isGenericTitle(tail) && fits(head)) return { text: head, at: 0 };
  }
  return null;
}

/**
 * Readable publisher (decision 9, B6), the site part of a title and never its page part:
 * 1. source.publisher;
 * 2. the B6 segment (positionalPublisher): before " — ", else after the last " | " or " – ", never a page label —
 *    unless another segment names the page's host more plainly: it is the host's name while the B6 segment is not
 *    ("Taproom Tours — Harbor Beer Co." on harborbeer.com → "Harbor Beer Co."), or it starts with or spells the host
 *    while the B6 segment does not name the host at all. So "X board packet — Company" stays "X board packet" whether
 *    or not X shares a word with the host (only a copy hosted on the company's own site names the company), and a
 *    subject whose name merely starts with a host word never displaces it;
 * 3. a tie on the company's own domain (ownSiteLabel): when a later segment names the host exactly as plainly as the
 *    B6 segment does, both at least start with or spell it, and the later one names the domain itself, the later one
 *    is the site of a "Page — Site" title ("Acme Factory Tours — Acme Chocolate" on acme.com → "Acme Chocolate",
 *    "Acme — Acme Foods" on acmefoods.com → "Acme Foods"). A tie on one shared word, or on an agency's or a
 *    platform's host ("State board packet — State Snacks Inc" on econdev.state.gov), keeps the B6 segment, so a
 *    board packet stays the packet;
 * 4. with no B6 segment (a " - " title, a long head, a page label alone), the segment that names the host
 *    ("Our Story - Harbor Coffee" on harborcoffee.com → "Harbor Coffee");
 * 5. else the domain without www.
 */
export function publisherOf(s: { publisher?: string | null; title: string | null; domain: string | null; url: string }): string {
  const given = s.publisher?.trim();
  if (given) return given;
  const host = s.domain?.trim().toLowerCase().replace(/^www\./, "") || hostOf(s.url);
  const title = s.title?.trim() ?? "";
  if (title) {
    const labels = siteLabels(host);
    const pick = positionalPublisher(title);
    const named = siteSegment(title, labels);
    if (named && named.text !== pick?.text) {
      if (pick === null) return named.text;
      const pickScore = hostScore(pick.text, labels);
      if ((named.score === 3 && pickScore < 3) || (named.score === 2 && pickScore === 0)) return named.text;
      const own = ownSiteLabel(host);
      if (named.score >= 2 && named.score === pickScore && named.at > pick.at && own && hostScore(named.text, [own]) >= 2) return named.text;
    }
    if (pick) return pick.text;
  }
  return host || s.url;
}

/** Year of a document (publication) date; null when missing or unreadable. */
export function documentYear(publishedAt: string | null | undefined): number | null {
  if (!publishedAt) return null;
  const m = /^(\d{4})(?:-|$)/.exec(publishedAt.trim());
  if (m) return Number(m[1]);
  const d = new Date(publishedAt);
  return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
}

/** true for field "question" or kind "research_note": a research note, never a source excerpt. */
export function isResearchNote(e: Pick<EvidenceView, "field"> & { kind?: EvidenceView["kind"] }): boolean {
  return e.field === "question" || e.kind === "research_note";
}

/* ------------------------------------------------------------------ */
/* Source index                                                        */
/* ------------------------------------------------------------------ */

export interface SourceExcerpt {
  anchor: string;
  quote: string;
  readable: ReadableExcerpt;
  rows: EvidenceView[];
}
export interface SourceIndexEntry {
  key: string;
  anchor: string;
  url: string;
  title: string | null;
  /** Generic titles ("Contact", "FAQ") read "Contact page · domain". */
  displayTitle: string;
  publisher: string;
  domain: string | null;
  publishedAt: string | null;
  retrievedAt: string[];
  /**
   * When each row was read, oldest first: the row's own retrieval date (a live re-read), else its source's first
   * retrieval, with the row's provenance. The same day and provenance once.
   */
  retrievals: { at: string; provenance: Provenance }[];
  provenance: Provenance[];
  /** Distinct quotes. */
  excerptCount: number;
  /** Field labels, first 3 + "+k more". */
  supports: string[];
  excerpts: SourceExcerpt[];
  allRejected: boolean;
}
export interface SourceIndex {
  /** Ordered: cited by frontPageIds first, then best acceptance, site scope, newest document date, title. */
  sources: SourceIndexEntry[];
  /** Every row rejected → "Not used as support (n)". */
  notUsed: SourceIndexEntry[];
  /** isResearchNote rows, never inside a source. */
  researchNotes: EvidenceView[];
  /** Evidence id → excerpt anchor. */
  anchorOf: Map<string, string>;
}

/** Page labels: they name a page, never a publisher ("Our Factory — Acme Chocolate"). */
const GENERIC_TITLES = new Set([
  "contact",
  "contact us",
  "faq",
  "faqs",
  "home",
  "homepage",
  "home page",
  "welcome",
  "about",
  "about us",
  "location",
  "locations",
  "visit",
  "visit us",
  "our story",
  "our factory",
  "our company",
  "our team",
  "our product",
  "our products",
  "careers",
  "jobs",
  "product",
  "products",
  "shop",
  "news",
  "blog",
]);

function fieldLabel(field: string): string {
  const t = field.replace(/_/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Claim";
}

const ACCEPTANCE_RANK: Record<EvidenceAcceptance | "none", number> = { accepted: 0, none: 1, weak: 2, rejected: 3 };
const SCOPE_RANK: Record<EvidenceScope | "none", number> = { site: 0, historical: 1, none: 2, company: 3, unverified: 4 };

function displayTitleOf(title: string | null, domain: string | null, url: string): string {
  const t = title?.trim();
  const where = (domain || hostOf(url) || url).replace(/^www\./i, "");
  if (!t) return where;
  if (GENERIC_TITLES.has(t.toLowerCase())) return `${t} page · ${where}`;
  return t;
}

/** One entry per document; the claim-to-excerpt relationship of every row is kept (decision 9). */
export function sourceIndex(evidence: readonly EvidenceView[], opts: { frontPageIds?: ReadonlySet<string> } = {}): SourceIndex {
  const researchNotes: EvidenceView[] = [];
  const anchorOf = new Map<string, string>();
  const groups = new Map<string, { source: SourceView | null; rows: EvidenceView[] }>();
  for (const e of evidence) {
    if (isResearchNote(e)) {
      researchNotes.push(e);
      continue;
    }
    const key = e.source?.url ? sourceKey(e.source.url) : "";
    const g = groups.get(key);
    if (g) {
      g.rows.push(e);
      if (!g.source && e.source) g.source = e.source;
    } else groups.set(key, { source: e.source, rows: [e] });
  }

  const front = opts.frontPageIds;
  const entries: (SourceIndexEntry & { _front: boolean; _acc: number; _scope: number; _date: string })[] = [];
  for (const [key, g] of groups) {
    const src = g.source;
    const sources = g.rows.map((r) => r.source).filter((x): x is SourceView => !!x);
    const url = src?.url ?? "";
    const title = sources.map((x) => x.title?.trim()).find((x) => !!x) ?? null;
    const domain = sources.map((x) => x.domain).find((x) => !!x) ?? (url ? hostOf(url) : null);
    const publishedAt = sources.map((x) => x.publishedAt).find((x) => !!x) ?? null;
    const publisher = url || title || domain
      ? publisherOf({ publisher: sources.map((x) => x.publisher).find((x) => !!x) ?? null, title, domain, url })
      : "Source not recorded";
    const retrievedAt = [...new Set([...sources.map((x) => x.retrievedAt), ...g.rows.map((r) => r.retrievedAt)].filter((x): x is string => !!x))].sort();
    const provenance = [...new Set(g.rows.map((r) => r.provenance))];
    const seenRead = new Set<string>();
    const retrievals: { at: string; provenance: Provenance }[] = [];
    for (const r of g.rows) {
      const at = r.retrievedAt || r.source?.retrievedAt || null;
      if (!at) continue;
      const k = `${at.slice(0, 10)}|${r.provenance}`;
      if (seenRead.has(k)) continue;
      seenRead.add(k);
      retrievals.push({ at, provenance: r.provenance });
    }
    retrievals.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const anchor = sourceAnchorId(key || "no-source");

    const byQuote = new Map<string, SourceExcerpt>();
    for (const r of g.rows) {
      const quote = r.quote ?? "";
      // The same excerpt saved by two runs (spacing or case aside) is one excerpt; every row stays in it.
      const qk = quote.replace(/\s+/g, " ").trim().toLowerCase();
      let ex = byQuote.get(qk);
      if (!ex) {
        ex = { anchor: excerptAnchorId(r.id), quote, readable: readableExcerpt(quote), rows: [] };
        byQuote.set(qk, ex);
      }
      ex.rows.push(r);
      anchorOf.set(r.id, ex.anchor);
    }
    const excerpts = [...byQuote.values()];
    const fields = [...new Set(g.rows.map((r) => fieldLabel(r.field)))];
    const supports = fields.length > 3 ? [...fields.slice(0, 3), `+${fields.length - 3} more`] : fields;
    const allRejected = g.rows.every((r) => r.acceptance === "rejected");
    entries.push({
      key,
      anchor,
      url,
      title,
      displayTitle: url || title ? displayTitleOf(title, domain, url) : "Source not recorded",
      publisher,
      domain,
      publishedAt,
      retrievedAt,
      retrievals,
      provenance,
      excerptCount: excerpts.filter((x) => x.quote.trim()).length,
      supports,
      excerpts,
      allRejected,
      _front: !!front && g.rows.some((r) => front.has(r.id)),
      _acc: Math.min(...g.rows.map((r) => ACCEPTANCE_RANK[r.acceptance ?? "none"])),
      _scope: Math.min(...g.rows.map((r) => SCOPE_RANK[r.scope ?? "none"])),
      _date: publishedAt ?? "",
    });
  }

  entries.sort(
    (a, b) =>
      Number(b._front) - Number(a._front) ||
      a._acc - b._acc ||
      a._scope - b._scope ||
      (a._date === b._date ? 0 : a._date < b._date ? 1 : -1) ||
      a.displayTitle.localeCompare(b.displayTitle),
  );
  const strip = ({ _front, _acc, _scope, _date, ...rest }: (typeof entries)[number]): SourceIndexEntry => {
    void _front;
    void _acc;
    void _scope;
    void _date;
    return rest;
  };
  return {
    sources: entries.filter((e) => !e.allRejected).map(strip),
    notUsed: entries.filter((e) => e.allRejected).map(strip),
    researchNotes,
    anchorOf,
  };
}

/**
 * "Example State board packet · 2025" | "… · undated" for the first of `evidenceIds` that has an excerpt in the index. `title`
 * carries both date kinds ("Published Sep 20, 2022 · Retrieved Nov 18, 2026"); `anchor` is the excerpt to focus (the
 * first row of its excerpt group). Null when no id is in the index.
 */
export function claimAttribution(evidenceIds: readonly string[], index: SourceIndex): { text: string; title: string; anchor: string } | null {
  for (const id of evidenceIds) {
    const anchor = index.anchorOf.get(id);
    if (!anchor) continue;
    const entry = [...index.sources, ...index.notUsed].find((s) => s.excerpts.some((x) => x.anchor === anchor));
    if (!entry) continue;
    const year = documentYear(entry.publishedAt);
    const published = entry.publishedAt ? `Published ${fmtDateWithYear(entry.publishedAt)}` : "Page date unknown";
    // The newest read of the page: a claim's own live re-read wins over the source row's first retrieval.
    const newest = entry.retrievals.length ? entry.retrievals[entry.retrievals.length - 1].at : entry.retrievedAt[entry.retrievedAt.length - 1] ?? null;
    const retrieved = newest ? `Retrieved ${fmtDateWithYear(newest)}` : null;
    return {
      text: `${entry.publisher} · ${year ?? UNDATED}`,
      title: [entry.displayTitle, published, retrieved].filter(Boolean).join(" · "),
      anchor,
    };
  }
  return null;
}
