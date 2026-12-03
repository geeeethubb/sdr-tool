/**
 * Contract between retrieval/extraction (providers, fetch, extract, taxonomy, territory, geocode) and the
 * research orchestrators (company research, discovery, batch). Implementations must keep these signatures.
 */
import type { FacilityType, PhoneKind, RoleCategory, TagKind, TerritoryConfig } from "../types";

/* ---------------- Search results ---------------- */

export interface SearchHit {
  url: string;
  title: string;
  /** Verbatim text from the result: for Claude, the passages it cited from this URL (web search gives no snippet). */
  snippet: string;
  extraSnippets: string[];
  /** Date the provider reports for the page (Claude `page_age`, normalized to ISO when parseable), if any. */
  pageAge: string | null;
  /** Provider's human age string, if any. */
  age: string | null;
  rank: number; // 1-based within the query
  query: string;
}

/** Per-query search (used by the labeled fixture corpus; Claude web research implements WebResearchProvider). */
export interface SearchProvider {
  readonly name: "fixture";
  search(query: string, opts?: { count?: number; signal?: AbortSignal }): Promise<SearchHit[]>;
}

/**
 * Setup problems (`not_configured`, `auth`, `permission`) show **Setup needed**; everything else shows **Retry**.
 * `no_search`: the model finished without a successful web search, so there is no live evidence to save.
 * `refused`: the model declined the request.
 */
export type ProviderErrorKind =
  | "not_configured"
  | "auth"
  | "permission"
  | "rate_limit"
  | "network"
  | "timeout"
  | "bad_response"
  | "blocked"
  | "no_search"
  | "refused";

export class ProviderError extends Error {
  /** Searches the researcher attempted before failing (all unsuccessful), so a failed run still shows what was tried. */
  attempted: string[] = [];

  constructor(
    message: string,
    public kind: ProviderErrorKind,
    public status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** Errors Nick fixes in configuration (Setup needed) rather than by retrying. */
export function isSetupError(e: ProviderError): boolean {
  return e.kind === "not_configured" || e.kind === "auth" || e.kind === "permission";
}

/* ---------------- Page documents ---------------- */

export interface FetchedPage {
  url: string;
  finalUrl: string;
  title: string | null;
  /** Verbatim source text (untrusted data). Empty when the source could not be read as text (e.g. a PDF fetched by the fixture fetcher). */
  text: string;
  contentType: string;
  fetchedAt: string;
  /** Publication / modified date found in page metadata, if any. */
  publishedAt: string | null;
  /**
   * fetched: the full page (or PDF) text the provider retrieved · cited: only the verbatim passages the model cited
   * from this source (web search results and PDFs) · page: fixture page.
   */
  origin?: "fetched" | "cited" | "page";
}

/** Fixture page reader (the live path reads pages through Claude's hosted web fetch). */
export interface PageFetcher {
  readonly name: "fixture";
  fetch(url: string, opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<FetchedPage>; // throws ProviderError
}

/* ---------------- Web research (one job = one company brief or one discovery search) ---------------- */

export interface WebResearchJob {
  kind: "company" | "discovery";
  /** Plain-language task: what to find and how to attribute it. Built by the orchestrator from the seed or brief. */
  task: string;
  /** Planned starting queries (the fixture provider runs exactly these; Claude may refine them). */
  queries: string[];
  /** URLs the researcher may read directly (README source links, operator pages). */
  seedUrls: string[];
  /** Domains never to read or treat as results (the reference company's own domains in a discovery search). */
  excludeDomains: string[];
  /** Localize searches (discovery); omitted for nationwide named lookups. */
  location?: { city: string; region: string; country: string; timezone: string } | null;
  maxSearches: number;
  maxFetches: number;
  /** Orchestrator's page picker over search hits. The fixture provider uses it; Claude chooses pages itself. */
  selectPages?: (hits: SearchHit[]) => string[];
}

export interface ResearchCitation {
  url: string | null;
  title: string | null;
  /** Verbatim text from the source (web search: up to 150 characters). */
  citedText: string;
  kind: "web_search_result_location" | "char_location" | "page_location" | "other";
}

/** A sentence the researcher wrote, with the sources it cited. Research notes only: facts come from verbatim documents. */
export interface ResearchClaim {
  text: string;
  citations: ResearchCitation[];
}

export interface ResearchSearchRecord {
  query: string;
  ok: boolean;
  errorCode: string | null;
  resultCount: number;
}

export interface ResearchFetchRecord {
  url: string;
  ok: boolean;
  errorCode: string | null;
}

export interface WebResearchOutcome {
  provider: "claude" | "fixture";
  model: string | null;
  /** Every search the researcher ran, in order, including failed ones. */
  searches: ResearchSearchRecord[];
  fetches: ResearchFetchRecord[];
  /** Results of successful searches. */
  hits: SearchHit[];
  /** Verbatim text to extract facts from: fetched pages and PDFs, plus cited passages of sources that were not fetched. */
  documents: FetchedPage[];
  claims: ResearchClaim[];
  /** Tool errors returned inside HTTP 200 responses (`web_search_tool_result_error`, `web_fetch_tool_result_error`). */
  toolErrors: { tool: "web_search" | "web_fetch"; code: string }[];
  /**
   * A failure after some progress (rate limit, overload, network, refusal, continuation limit). The results above
   * are kept; the run shows Retry and a retry replaces them without duplicating records.
   */
  interruption: ProviderError | null;
  stopReason: string | null;
  /** API requests used: 1 + pause_turn continuations. */
  requests: number;
  usage: { inputTokens: number; outputTokens: number; webSearchRequests: number; webFetchRequests: number };
}

export interface WebResearchProvider {
  readonly name: "claude" | "fixture";
  /** Human label, e.g. "Claude web search · claude-opus-5-5". */
  readonly label: string;
  /**
   * Run one research job. Throws ProviderError when nothing could be gathered: setup problems (missing key,
   * rejected key, web search disabled, unknown model), a transient failure before any search ran, or a model
   * response that skipped search entirely (`no_search`). After partial progress it returns the partial outcome
   * with `interruption` set instead of throwing.
   */
  research(job: WebResearchJob, opts?: { signal?: AbortSignal; log?: (message: string) => void; deadlineAt?: number }): Promise<WebResearchOutcome>;
}

/* ---------------- Geocoding ---------------- */

export interface GeocodeResult {
  lat: number;
  lng: number;
  matchedAddress: string;
  provider: "census" | "fixture";
}

export interface Geocoder {
  readonly name: "census" | "fixture";
  geocode(addr: { line: string; city?: string | null; state?: string | null; zip?: string | null }): Promise<GeocodeResult | null>;
}

/* ---------------- Extraction ---------------- */

export interface ExtractedAddress {
  line: string; // "6355 Hollis St"
  city: string;
  state: string; // 2-letter
  zip: string | null;
  quote: string; // verbatim surrounding text
  index: number; // char offset in the text
}

export interface ExtractedPhone {
  e164: string;
  display: string;
  extension: string | null;
  kind: PhoneKind; // guessed from context: "main"/"office" -> switchboard, toll-free -> toll_free, "direct" -> direct
  label: string | null; // context label e.g. "Main office", "Plant"
  isFax: boolean; // fax numbers are never routes
  quote: string;
  index: number;
}

export interface ExtractedPerson {
  fullName: string; // only when printed next to a title in the text
  title: string;
  roleCategory: RoleCategory;
  quote: string;
}

export interface ExtractedRole {
  title: string; // role mentioned without a name, e.g. "plant manager"
  roleCategory: RoleCategory;
  quote: string;
}

export interface ExtractedTag {
  kind: TagKind;
  value: string; // canonical taxonomy value, e.g. "case packing"
  quote: string;
}

export interface ExtractedFacilityType {
  type: FacilityType;
  quote: string;
  /** Char offset of the type word itself (the quote starts at its sentence); absent on facts built elsewhere. */
  index?: number;
}

export interface ExtractedRelationship {
  relation: "brand_of" | "operated_by" | "subsidiary_of" | "parent_of" | "manufactured_by" | "fulfilled_by" | "acquired_by" | "related";
  subject: string; // org name as written
  object: string; // org name as written
  quote: string;
}

export interface ExtractedFacts {
  url: string;
  title: string | null;
  addresses: ExtractedAddress[];
  phones: ExtractedPhone[];
  emails: { email: string; quote: string }[];
  people: ExtractedPerson[];
  roles: ExtractedRole[];
  tags: ExtractedTag[];
  facilityTypes: ExtractedFacilityType[];
  relationships: ExtractedRelationship[];
  /** Organization names noticed in the text that match the context names (for alias resolution). */
  mentionedOrgs: string[];
}

export interface ExtractContext {
  /** Known names of the subject (query + aliases); helps relationship and alias detection. */
  orgNames?: string[];
}

/* ---------------- Territory ---------------- */

export interface AddressLike {
  line?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export type { TerritoryConfig };
