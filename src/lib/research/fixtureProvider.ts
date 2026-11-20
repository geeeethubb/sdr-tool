/**
 * Offline fixture providers (SEARCH_PROVIDER=fixture). TEST DATA ONLY: every hit, page and coordinate
 * comes from src/lib/research/fixtures/corpus.ts and is labeled "fixture" by the orchestrators.
 *
 * Search is deterministic token-overlap scoring between the query and each page's keywords, title and
 * text. Stopwords are ignored and a page must share at least one meaningful (non-place, non-generic)
 * token with the query — a place name alone never makes a hit.
 */
import { normalizeStreet } from "../util/text";
import { FIXTURE_PAGES, type FixturePage } from "./fixtures/corpus";
import { ProviderError, type FetchedPage, type GeocodeResult, type Geocoder, type PageFetcher, type SearchHit, type SearchProvider } from "./types";

/* ------------------------------------------------------------------ */
/* Tokenizing                                                          */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can do does for from has have how i if in into is it its like near nearby " +
    "of on or our out over so such than that the their them then there these they this those to up us was we were " +
    "what when where which who whom why will with within without you your other others find finding looking look " +
    "list lists search show me any all some more most also about around than via vs versus etc inc llc ltd co corp " +
    "company companies www com http https"
  ).split(" "),
);

/** Place tokens: they add a little weight but never make a hit on their own. */
const PLACE_TOKENS = new Set(
  (
    "east bay west north south northern southern oakland alameda emeryville berkeley point jack london square " +
    "waterfront estuary california ca nevada nv reno fairfield newark fresno union city usa us america area " +
    "san francisco district embarcadero fruitvale jingletown marina village gilman fourth ocean view aquatic park " +
    "hollis kennedy tract brooklyn basin port valley central county washoe kansa camp hill pa mo street avenue " +
    "road industrial block blocks corridor pablo"
  ).split(" "),
);

/** Generic words: weak signal, never enough on their own. */
const GENERIC_TOKENS = new Set(
  (
    "plant facility site business manufacturer maker food product local operation comparable similar " +
    "service brand team page contact fixture test data shop store online order"
  ).split(" "),
);

function stem(t: string): string {
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us")) return t.slice(0, -1);
  return t;
}

export function fixtureTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stem)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

interface ParsedQuery {
  tokens: string[];
  sites: string[];
  excluded: string[];
}

function parseQuery(q: string): ParsedQuery {
  const sites: string[] = [];
  const excluded: string[] = [];
  const rest: string[] = [];
  for (const raw of q.split(/\s+/)) {
    const part = raw.replace(/^"+|"+$/g, "");
    if (!part) continue;
    const site = part.match(/^site:(.+)$/i);
    if (site) {
      sites.push(site[1].toLowerCase().replace(/^\*\./, "").replace(/\/.*$/, ""));
      continue;
    }
    if (/^-\w/.test(part)) {
      excluded.push(...fixtureTokens(part.slice(1)));
      continue;
    }
    if (part === "OR" || part === "AND") continue;
    rest.push(part.replace(/^(?:intitle|inurl|intext|inbody):/i, ""));
  }
  return { tokens: [...new Set(fixtureTokens(rest.join(" ")))], sites, excluded };
}

interface IndexedPage {
  page: FixturePage;
  host: string;
  keywords: Set<string>;
  title: Set<string>;
  text: Set<string>;
  sentences: { text: string; tokens: Set<string> }[];
}

let index: IndexedPage[] | null = null;

function sentencesOf(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (!l || /^FIXTURE TEST DATA/.test(l)) continue;
    for (const s of l.split(/(?<=[.!?])\s+(?=[A-Z0-9“"])/)) if (s.trim()) out.push(s.trim());
  }
  return out;
}

function buildIndex(): IndexedPage[] {
  if (index) return index;
  index = FIXTURE_PAGES.map((page) => ({
    page,
    host: new URL(page.url).hostname.toLowerCase(),
    keywords: new Set(fixtureTokens(page.keywords.join(" "))),
    title: new Set(fixtureTokens(page.title)),
    text: new Set(fixtureTokens(page.text)),
    sentences: sentencesOf(page.text).map((s) => ({ text: s, tokens: new Set(fixtureTokens(s)) })),
  }));
  return index;
}

function weight(t: string): number {
  if (PLACE_TOKENS.has(t)) return 0.25;
  if (GENERIC_TOKENS.has(t)) return 0.5;
  return 1;
}

function isStrong(t: string): boolean {
  return !PLACE_TOKENS.has(t) && !GENERIC_TOKENS.has(t);
}

function snippetFor(p: IndexedPage, tokens: string[]): { snippet: string; extra: string[] } {
  const scored = p.sentences
    .map((s, i) => ({ s, i, score: tokens.reduce((acc, t) => acc + (s.tokens.has(t) ? weight(t) : 0), 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const clip = (s: string) => (s.length > 300 ? s.slice(0, 297).replace(/\s+\S*$/, "") + "…" : s);
  if (!scored.length) return { snippet: clip(p.sentences[0]?.text ?? p.page.title), extra: [] };
  return { snippet: clip(scored[0].s.text), extra: scored.slice(1, 3).map((x) => clip(x.s.text)) };
}

/** Score every fixture page for a query (exported for tests and debugging). */
export function scoreFixturePages(query: string): { url: string; score: number }[] {
  const { tokens, sites, excluded } = parseQuery(query);
  if (!tokens.some(isStrong)) return [];
  const out: { url: string; score: number }[] = [];
  for (const p of buildIndex()) {
    if (sites.length && !sites.some((s) => p.host === s || p.host.endsWith(`.${s}`))) continue;
    if (excluded.some((t) => p.text.has(t) || p.title.has(t) || p.keywords.has(t))) continue;
    let score = 0;
    let strong = false;
    for (const t of tokens) {
      const w = weight(t);
      let s = 0;
      if (p.keywords.has(t)) s += 3 * w;
      if (p.title.has(t)) s += 2 * w;
      if (p.text.has(t)) s += 1 * w;
      if (s > 0 && isStrong(t)) strong = true;
      score += s;
    }
    if (strong && score > 0) out.push({ url: p.page.url, score: Math.round(score * 100) / 100 });
  }
  return out.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
}

/* ------------------------------------------------------------------ */
/* Search provider                                                     */
/* ------------------------------------------------------------------ */

export class FixtureSearchProvider implements SearchProvider {
  readonly name = "fixture" as const;

  async search(query: string, opts: { count?: number; signal?: AbortSignal } = {}): Promise<SearchHit[]> {
    if (opts.signal?.aborted) throw new ProviderError("Search cancelled", "timeout");
    const q = (query ?? "").replace(/\s+/g, " ").trim();
    if (!q) throw new ProviderError("Empty search query", "bad_response");
    const count = Math.min(20, Math.max(1, Math.floor(opts.count ?? 10)));
    const { tokens } = parseQuery(q);
    const byUrl = new Map(buildIndex().map((p) => [p.page.url, p]));
    return scoreFixturePages(q)
      .slice(0, count)
      .map((r, i) => {
        const p = byUrl.get(r.url)!;
        const { snippet, extra } = snippetFor(p, tokens);
        return {
          url: p.page.url,
          title: p.page.title,
          snippet,
          extraSnippets: extra,
          pageAge: p.page.publishedAt,
          age: null,
          rank: i + 1,
          query: q,
        };
      });
  }
}

/* ------------------------------------------------------------------ */
/* Page fetcher                                                        */
/* ------------------------------------------------------------------ */

export function normalizeFixtureUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
    return u.toString();
  } catch {
    return null;
  }
}

export function getFixturePage(url: string): FixturePage | null {
  const n = normalizeFixtureUrl(url);
  if (!n) return null;
  return FIXTURE_PAGES.find((p) => normalizeFixtureUrl(p.url) === n) ?? null;
}

export class FixtureFetcher implements PageFetcher {
  readonly name = "fixture" as const;
  constructor(private readonly now: () => Date = () => new Date()) {}

  async fetch(url: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<FetchedPage> {
    if (opts.signal?.aborted) throw new ProviderError("Page fetch cancelled", "timeout");
    const page = getFixturePage(url);
    if (!page) {
      throw new ProviderError(
        `Fixture mode serves only the offline test corpus (*.fixture.example); no fixture page for ${url.length > 120 ? url.slice(0, 117) + "…" : url}`,
        "bad_response",
        404,
      );
    }
    return {
      url,
      finalUrl: page.url,
      title: page.title,
      text: page.text,
      contentType: "text/html",
      fetchedAt: this.now().toISOString(),
      publishedAt: page.publishedAt,
    };
  }
}

/* ------------------------------------------------------------------ */
/* Geocoder (tests only)                                               */
/* ------------------------------------------------------------------ */

/**
 * Approximate coordinates for the fixture addresses and the saved East Bay sample sites. Used by tests
 * that exercise the geocode → polygon path without network access. Unknown addresses return null.
 */
export const FIXTURE_COORDINATES: { line: string; zip: string; lat: number; lng: number }[] = [
  { line: "1200 Embarcadero Fixture Way", zip: "94607", lat: 37.7935, lng: -122.275 },
  { line: "2100 Example Avenue", zip: "94501", lat: 37.785, lng: -122.29 },
  { line: "300 Sample Street", zip: "94608", lat: 37.84, lng: -122.29 },
  { line: "55 Test Road", zip: "93706", lat: 36.73, lng: -119.8 },
  { line: "400 Fixture Blvd", zip: "94607", lat: 37.8, lng: -122.29 },
  { line: "50 Alias Street", zip: "94608", lat: 37.838, lng: -122.295 },
  { line: "900 Gilman Fixture St", zip: "94710", lat: 37.875, lng: -122.3 },
  // Saved East Bay sample sites (approximate)
  { line: "260 Oak Street", zip: "94607", lat: 37.7956, lng: -122.266 },
  { line: "707 W. Tower Avenue, Suite A", zip: "94501", lat: 37.784, lng: -122.301 },
  { line: "651 W. Tower Ave.", zip: "94501", lat: 37.7836, lng: -122.303 },
  { line: "6355 Hollis St", zip: "94608", lat: 37.8455, lng: -122.2903 },
  { line: "3100 San Pablo Avenue, Suite 170", zip: "94702", lat: 37.853, lng: -122.288 },
  // Named-company sites outside the territory (approximate)
  { line: "9480 N Virginia St.", zip: "89506", lat: 39.651, lng: -119.874 },
  { line: "2475 Courage Drive", zip: "94533", lat: 38.25, lng: -122.04 },
];

export class FixtureGeocoder implements Geocoder {
  readonly name = "fixture" as const;
  async geocode(addr: { line: string; city?: string | null; state?: string | null; zip?: string | null }): Promise<GeocodeResult | null> {
    if (!addr.line) return null;
    const line = normalizeStreet(addr.line);
    const zip = (addr.zip ?? "").slice(0, 5);
    const hit = FIXTURE_COORDINATES.find((c) => normalizeStreet(c.line) === line && (!zip || c.zip === zip));
    if (!hit) return null;
    return {
      lat: hit.lat,
      lng: hit.lng,
      matchedAddress: [addr.line, addr.city, [addr.state, addr.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "),
      provider: "fixture",
    };
  }
}
