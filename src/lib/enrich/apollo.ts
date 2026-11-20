/**
 * Apollo.io client (server-side only), per docs/vendor/apollo.md (verified 2026-11-18):
 * - People API Search: POST /mixed_people/api_search with every parameter in the QUERY STRING using bracketed
 *   array keys (person_titles[]=...). 0 credits. Returns obfuscated last names and has_* hints only.
 * - People Enrichment: POST /people/match?id=<id>&reveal_personal_emails=false; phone reveal only with
 *   reveal_phone_number=true&poll_only=true (no public webhook in a local pilot).
 * - Phone results: GET /webhook_result/<request_id_str>, only when phone_enrichment.status === "pending";
 *   numbers live under body.webhook_result.people[].phone_numbers[].
 * - Errors: 401 bodies are text/plain; otherwise branch on error_details.code (legacy error_code as fallback);
 *   403 = key scope; 429 = honor retry-after / retry_after_seconds.
 * The API key never leaves the server and only public identifiers (domain/name, titles, city/state, Apollo id) are sent.
 */

export const APOLLO_BASE_URL = "https://api.apollo.io/api/v1";

export type ApolloErrorKind = "auth" | "forbidden" | "rate_limit" | "validation" | "not_found" | "expired" | "network" | "timeout" | "bad_response";

export class ApolloError extends Error {
  constructor(
    message: string,
    public kind: ApolloErrorKind,
    public status: number | null = null,
    public code: string | null = null,
    public retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ApolloError";
  }
}

/* ------------------------------------------------------------------ */
/* Wire types (only the fields we read)                                */
/* ------------------------------------------------------------------ */

export interface ApolloSearchPerson {
  id: string;
  first_name?: string | null;
  last_name_obfuscated?: string | null;
  title?: string | null;
  last_refreshed_at?: string | null;
  has_email?: boolean | null;
  has_city?: boolean | null;
  has_state?: boolean | null;
  /** STRING: "Yes" or "Maybe: ..." (wording varies). */
  has_direct_phone?: string | boolean | null;
  organization?: { name?: string | null; has_phone?: boolean | null } | null;
}

export interface ApolloSearchResult {
  totalEntries: number;
  people: ApolloSearchPerson[];
}

export interface ApolloPerson {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  title?: string | null;
  headline?: string | null;
  linkedin_url?: string | null;
  email?: string | null;
  email_status?: string | null;
  match_confidence?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  organization_id?: string | null;
  organization?: { id?: string | null; name?: string | null; primary_domain?: string | null; website_url?: string | null } | null;
  employment_history?: { organization_name?: string | null; title?: string | null; current?: boolean | null }[] | null;
}

export interface ApolloPhoneNumber {
  raw_number?: string | null;
  sanitized_number?: string | null;
  type_cd?: string | null;
  status_cd?: string | null;
  dnc_status_cd?: string | null;
  confidence_cd?: string | null;
  position?: number | null;
}

export interface ApolloMatchResult {
  person: ApolloPerson | null;
  phoneEnrichment: { status: string; message: string | null } | null;
  /** Opaque string (may be negative). Never parsed as a number. */
  requestIdStr: string | null;
}

export interface ApolloPollResult {
  /** ready: result read · pending: still processing after the last allowed poll · gone: no job / expired / invalid id. */
  status: "ready" | "pending" | "gone";
  phones: ApolloPhoneNumber[];
  polls: number;
  message: string | null;
}

export interface ApolloSearchParams {
  titles: string[];
  domains?: string[];
  /** Person locations ("Oakland, California"): where the person lives, not where the employer or site is. */
  locations?: string[];
  keywords?: string | null;
  includeSimilarTitles?: boolean;
  perPage?: number;
  page?: number;
}

export interface ApolloClientOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  /** Injected for tests; defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Query string with literal bracketed array keys, as Apollo documents them (person_titles[]=sales%20director).
 * Values are percent-encoded (spaces as %20, never "+").
 */
export function buildQuery(pairs: [string, string | number | boolean][]): string {
  return pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
}

/** has_direct_phone is a string: "Yes" -> true, "Maybe: ..." -> null (unknown), anything else -> false. */
export function parseHasDirectPhone(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^yes/i.test(s)) return true;
  if (/^maybe/i.test(s)) return null;
  return s ? false : null;
}

/** Display name from search results: first name + obfuscated last name ("Andrew Hu***n"). */
export function searchPersonName(p: ApolloSearchPerson): string {
  return [p.first_name, p.last_name_obfuscated].map((x) => (x ?? "").trim()).filter(Boolean).join(" ") || "Name hidden by Apollo";
}

function clampSeconds(v: unknown, fallback: number, max: number): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(Math.max(n, 1), max);
}

interface WireResponse {
  status: number;
  headers: Headers;
  text: string;
  body: unknown;
}

function errorCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { error_details?: { code?: unknown }; error_code?: unknown };
  if (b.error_details && typeof b.error_details.code === "string") return b.error_details.code;
  if (typeof b.error_code === "string") return b.error_code;
  return null;
}

function errorMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { error_details?: { message?: unknown }; error?: unknown; message?: unknown };
  for (const m of [b.error_details?.message, b.error, b.message]) if (typeof m === "string" && m.trim()) return m.trim();
  return null;
}

function retryAfter(res: WireResponse): number | null {
  const h = res.headers.get("retry-after");
  if (h && Number.isFinite(Number(h))) return Number(h);
  const b = (res.body ?? {}) as { retry_after_seconds?: unknown; error_details?: { suggestions?: { retry_after_seconds?: unknown }[] } };
  if (typeof b.retry_after_seconds === "number") return b.retry_after_seconds;
  const s = b.error_details?.suggestions?.find((x) => typeof x?.retry_after_seconds === "number");
  return s ? (s.retry_after_seconds as number) : null;
}

/** Map an Apollo error response to an ApolloError. 401 bodies are text/plain. */
export function apolloErrorFrom(res: WireResponse, endpoint: string): ApolloError {
  const code = errorCode(res.body);
  const msg = errorMessage(res.body);
  switch (res.status) {
    case 401:
      return new ApolloError("Apollo rejected the API key (401). Check APOLLO_API_KEY.", "auth", 401, code);
    case 403:
      return new ApolloError(
        `This Apollo key cannot use ${endpoint} (403${code ? ` ${code}` : ""}). Enable that scope for the key.`,
        "forbidden",
        403,
        code,
      );
    case 429: {
      const wait = retryAfter(res);
      return new ApolloError(`Apollo rate limit reached${wait ? `; try again in ${wait} s` : ""}.`, "rate_limit", 429, code, wait);
    }
    case 400:
    case 422:
      return new ApolloError(`Apollo did not accept the request (${res.status}${code ? ` ${code}` : ""})${msg ? `: ${msg}` : ""}.`, "validation", res.status, code);
    case 404:
      return new ApolloError(`Apollo found no record (${code ?? "404"}).`, "not_found", 404, code);
    case 410:
      return new ApolloError("The Apollo result expired. Enrich the person again.", "expired", 410, code);
    default:
      return new ApolloError(`Apollo is unavailable (HTTP ${res.status}). Try again shortly.`, "bad_response", res.status, code);
  }
}

/* ------------------------------------------------------------------ */
/* Client                                                              */
/* ------------------------------------------------------------------ */

export class ApolloClient {
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(opts: ApolloClientOptions) {
    if (!opts.apiKey || !opts.apiKey.trim()) throw new Error("ApolloClient requires an API key");
    this.apiKey = opts.apiKey.trim();
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.baseUrl = (opts.baseUrl ?? APOLLO_BASE_URL).replace(/\/+$/, "");
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.timeoutMs = opts.timeoutMs ?? 20000;
  }

  private async request(method: "GET" | "POST", path: string, query: string): Promise<WireResponse> {
    const url = `${this.baseUrl}${path}${query ? `?${query}` : ""}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          "x-api-key": this.apiKey,
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
          accept: "application/json",
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw new ApolloError("Apollo did not respond in time. Try again.", "timeout");
      throw new ApolloError("Could not reach Apollo. Check the network and try again.", "network");
    }
    const text = await res.text().catch(() => "");
    let body: unknown = null;
    const ct = res.headers.get("content-type") ?? "";
    if (text && (/json/i.test(ct) || /^\s*[{[]/.test(text))) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: res.status, headers: res.headers, text, body };
  }

  /** People API Search (0 credits). */
  async searchPeople(p: ApolloSearchParams): Promise<ApolloSearchResult> {
    const pairs: [string, string | number | boolean][] = [];
    for (const t of p.titles) pairs.push(["person_titles[]", t]);
    pairs.push(["include_similar_titles", p.includeSimilarTitles ?? true]);
    for (const d of p.domains ?? []) pairs.push(["q_organization_domains_list[]", d]);
    for (const l of p.locations ?? []) pairs.push(["person_locations[]", l]);
    if (p.keywords) pairs.push(["q_keywords", p.keywords]);
    pairs.push(["per_page", Math.min(Math.max(p.perPage ?? 10, 1), 100)]);
    pairs.push(["page", Math.max(p.page ?? 1, 1)]);
    const res = await this.request("POST", "/mixed_people/api_search", buildQuery(pairs));
    if (res.status !== 200) throw apolloErrorFrom(res, "api/v1/mixed_people/api_search");
    const b = (res.body ?? {}) as { total_entries?: unknown; people?: unknown };
    if (!Array.isArray(b.people)) throw new ApolloError("Apollo returned an unexpected search response.", "bad_response", res.status);
    const people = (b.people as ApolloSearchPerson[]).filter((x) => x && typeof x.id === "string");
    return { totalEntries: typeof b.total_entries === "number" ? b.total_entries : people.length, people };
  }

  /**
   * People Enrichment for one person by Apollo id. Phone reveal is opt-in (poll_only, no webhook): mobile and
   * direct-dial numbers never come back synchronously.
   */
  async matchPerson(id: string, opts: { revealPhone?: boolean } = {}): Promise<ApolloMatchResult> {
    const pairs: [string, string | number | boolean][] = [
      ["id", id],
      ["reveal_personal_emails", false],
    ];
    if (opts.revealPhone) {
      pairs.push(["reveal_phone_number", true]);
      pairs.push(["poll_only", true]);
    }
    const res = await this.request("POST", "/people/match", buildQuery(pairs));
    if (res.status !== 200) throw apolloErrorFrom(res, "api/v1/people/match");
    const b = (res.body ?? {}) as { person?: unknown; phone_enrichment?: { status?: unknown; message?: unknown } | null };
    const person = b.person && typeof b.person === "object" && typeof (b.person as ApolloPerson).id === "string" ? (b.person as ApolloPerson) : null;
    const pe = b.phone_enrichment && typeof b.phone_enrichment.status === "string"
      ? { status: b.phone_enrichment.status, message: typeof b.phone_enrichment.message === "string" ? b.phone_enrichment.message : null }
      : null;
    // request_id_str can be a negative int64: read it from the raw text so no numeric parsing can round it.
    const m = res.text.match(/"request_id_str"\s*:\s*"?(-?\d+)"?/);
    return { person, phoneEnrichment: pe, requestIdStr: m ? m[1] : null };
  }

  /**
   * Poll GET /webhook_result/<request_id_str> for phone numbers, honoring retry_after_seconds / retry-after,
   * at most `maxPolls` requests. Reads body.webhook_result.people[] and matches people[].id to the person.
   */
  async pollPhones(requestIdStr: string, personId: string, opts: { maxPolls?: number; maxWaitSeconds?: number } = {}): Promise<ApolloPollResult> {
    const maxPolls = Math.max(1, opts.maxPolls ?? 3);
    const maxWait = opts.maxWaitSeconds ?? 15;
    for (let attempt = 1; attempt <= maxPolls; attempt++) {
      const res = await this.request("GET", `/webhook_result/${encodeURIComponent(requestIdStr)}`, "");
      if (res.status === 200) {
        const wr = ((res.body ?? {}) as { webhook_result?: { people?: unknown } | null }).webhook_result;
        const people = Array.isArray(wr?.people) ? (wr!.people as { id?: string; phone_numbers?: ApolloPhoneNumber[] }[]) : [];
        const match = people.find((p) => p?.id === personId) ?? (people.length === 1 ? people[0] : undefined);
        const phones = Array.isArray(match?.phone_numbers) ? [...match!.phone_numbers!].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)) : [];
        return { status: "ready", phones, polls: attempt, message: null };
      }
      const code = errorCode(res.body);
      if (res.status === 404 && code === "result_pending") {
        if (attempt === maxPolls) return { status: "pending", phones: [], polls: attempt, message: "Apollo is still processing the phone lookup." };
        await this.sleep(clampSeconds((res.body as { retry_after_seconds?: unknown })?.retry_after_seconds, 10, maxWait) * 1000);
        continue;
      }
      if (res.status === 429) {
        if (attempt === maxPolls) throw apolloErrorFrom(res, "api/v1/webhook_result/show");
        await this.sleep(clampSeconds(retryAfter(res), 10, maxWait) * 1000);
        continue;
      }
      if ((res.status === 404 && code !== "result_pending") || res.status === 410 || res.status === 400) {
        const why = res.status === 410 ? "The phone lookup expired." : "Apollo has no phone lookup for this request.";
        return { status: "gone", phones: [], polls: attempt, message: `${why}${code ? ` (${code})` : ""}` };
      }
      throw apolloErrorFrom(res, "api/v1/webhook_result/show");
    }
    return { status: "pending", phones: [], polls: maxPolls, message: "Apollo is still processing the phone lookup." };
  }
}
