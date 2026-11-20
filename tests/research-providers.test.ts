/**
 * Provider selection from the server environment: Claude web search (ANTHROPIC_API_KEY) is the only live research
 * provider; SEARCH_PROVIDER=fixture swaps in the labeled offline corpus; nothing else (Brave, OpenAI) turns research on.
 * No network: constructing a provider makes no request.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANTHROPIC_KEY_PLACEHOLDER,
  getProviderStatus,
  getResearchProvider,
  MALFORMED_ANTHROPIC_KEY_LABEL,
  researchModel,
  resetProviderCache,
  SEARCH_NOT_CONFIGURED_REASON,
} from "@/lib/research/providers";
import { ClaudeWebResearch, DEFAULT_CLAUDE_MODEL } from "@/lib/research/claude";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import { ProviderError, type FetchedPage, type PageFetcher, type SearchHit, type SearchProvider, type WebResearchJob } from "@/lib/research/types";
import { FIXTURE_LABEL } from "@/lib/research/fixtures/corpus";
import { CENSUS_GEOCODER_URL, CensusGeocoder, getGeocoder, oneLineAddress } from "@/lib/research/geocode";

const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;
const KEY = "test-key";

afterEach(() => {
  resetProviderCache();
  vi.restoreAllMocks();
});

describe("getResearchProvider", () => {
  it("is null without ANTHROPIC_API_KEY, with a blank key or the .env.example placeholder, or when SEARCH_PROVIDER=none", () => {
    expect(getResearchProvider(env({}))).toBeNull();
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: "   " }))).toBeNull();
    expect(ANTHROPIC_KEY_PLACEHOLDER).toBe("your-anthropic-api-key");
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: "your-anthropic-api-key" }))).toBeNull();
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: KEY, SEARCH_PROVIDER: "none" }))).toBeNull();
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: KEY, SEARCH_PROVIDER: "off" }))).toBeNull();
  });

  it("other vendors' keys never turn live research on (no Brave, no OpenAI)", () => {
    expect(getResearchProvider(env({ BRAVE_API_KEY: "test-key" }))).toBeNull();
    expect(getResearchProvider(env({ OPENAI_API_KEY: "test-key" }))).toBeNull();
    expect(getResearchProvider(env({ BRAVE_API_KEY: "test-key", OPENAI_API_KEY: "test-key", SEARCH_PROVIDER: "brave" }))).toBeNull();
  });

  it("returns Claude web research with a real key, on the documented default model", () => {
    const p = getResearchProvider(env({ ANTHROPIC_API_KEY: KEY }));
    expect(p).toBeInstanceOf(ClaudeWebResearch);
    expect(p?.name).toBe("claude");
    expect(DEFAULT_CLAUDE_MODEL).toBe("claude-opus-5-5");
    expect((p as ClaudeWebResearch).model).toBe("claude-opus-5-5");
    expect(p?.label).toBe("Claude web search · claude-opus-5-5");
    expect(researchModel(env({}))).toBe("claude-opus-5-5");
    // The key stays inside the SDK client: never on the provider object, its label or its JSON.
    expect(JSON.stringify(p)).not.toContain(KEY);
    expect(p?.label).not.toContain(KEY);
  });

  it("ANTHROPIC_MODEL overrides the model; instances are cached per configuration", () => {
    const a = getResearchProvider(env({ ANTHROPIC_API_KEY: KEY }));
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: ` ${KEY} ` }))).toBe(a);
    const other = getResearchProvider(env({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_MODEL: "claude-sonnet-5-5" }));
    expect(other).not.toBe(a);
    expect((other as ClaudeWebResearch).model).toBe("claude-sonnet-5-5");
    expect(other?.label).toBe("Claude web search · claude-sonnet-5-5");
    expect(researchModel(env({ ANTHROPIC_MODEL: "  claude-sonnet-5-5 " }))).toBe("claude-sonnet-5-5");
    expect(researchModel(env({ ANTHROPIC_MODEL: "  " }))).toBe("claude-opus-5-5");
  });

  it("returns the labeled fixture corpus in fixture mode (with or without a key)", () => {
    const p = getResearchProvider(env({ SEARCH_PROVIDER: "fixture" }));
    expect(p).toBeInstanceOf(SearchFetchResearch);
    expect(p?.name).toBe("fixture");
    expect(p?.label).toBe(FIXTURE_LABEL);
    expect(getResearchProvider(env({ SEARCH_PROVIDER: "FIXTURE", ANTHROPIC_API_KEY: KEY }))?.name).toBe("fixture");
  });
});

describe("SearchFetchResearch soft deadline (deadlineAt)", () => {
  const hit = (url: string, query: string): SearchHit => ({ url, title: url, snippet: "", extraSnippets: [], pageAge: null, age: null, rank: 1, query });
  const page = (url: string): FetchedPage => ({ url, finalUrl: url, title: url, text: "text", contentType: "text/plain", fetchedAt: "2026-11-19T00:00:00Z", publishedAt: null });
  const job = (over: Partial<WebResearchJob> = {}): WebResearchJob => ({
    kind: "discovery",
    task: "test",
    queries: ["q1", "q2"],
    seedUrls: [],
    excludeDomains: [],
    maxSearches: 5,
    maxFetches: 5,
    ...over,
  });
  /** Resolves after `ms`, or rejects as soon as the signal aborts (like a real request). */
  const slow = <T>(ms: number, value: T, signal?: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => resolve(value), ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(new ProviderError("aborted", "timeout"));
      });
    });

  it("starts nothing after the deadline: no search ran, so the job fails as a Retry", async () => {
    const search: SearchProvider = { name: "fixture", search: vi.fn(async (q: string) => [hit(`https://${q}.example/`, q)]) };
    const fetcher: PageFetcher = { name: "fixture", fetch: vi.fn(async (u: string) => page(u)) };
    const p = new SearchFetchResearch(search, fetcher, "test");
    const err = await p.research(job(), { deadlineAt: Date.now() - 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe("timeout");
    expect(search.search).not.toHaveBeenCalled();
  });

  it("cuts a slow page read at the deadline and returns the searches already run as an interrupted outcome", async () => {
    const search: SearchProvider = { name: "fixture", search: async (q: string) => [hit(`https://${q}.example/`, q)] };
    const fetcher: PageFetcher = { name: "fixture", fetch: (u: string, o?: { signal?: AbortSignal }) => slow(10_000, page(u), o?.signal) };
    const run = new AbortController();
    const started = Date.now();
    const out = await new SearchFetchResearch(search, fetcher, "test").research(job(), { signal: run.signal, deadlineAt: Date.now() + 80 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(run.signal.aborted).toBe(false);
    expect(out.searches.map((s) => s.query)).toEqual(["q1", "q2"]);
    expect(out.fetches).toEqual([]); // the cut read is not recorded as an unreadable page
    expect(out.interruption?.kind).toBe("timeout");
    expect(out.interruption?.message).toMatch(/Time limit reached.*partial results saved/);
  });

  it("cuts a slow search at the deadline, keeping the searches already run and reading nothing more", async () => {
    const search: SearchProvider = {
      name: "fixture",
      search: (q: string, o?: { signal?: AbortSignal }) => (q === "q1" ? Promise.resolve([hit("https://a.example/", q)]) : slow(10_000, [], o?.signal)),
    };
    const fetcher: PageFetcher = { name: "fixture", fetch: async (u: string) => page(u) };
    const out = await new SearchFetchResearch(search, fetcher, "test").research(job(), { deadlineAt: Date.now() + 80 });
    expect(out.searches.map((s) => [s.query, s.ok])).toEqual([["q1", true]]);
    expect(out.interruption?.kind).toBe("timeout");
    expect(out.fetches).toEqual([]);
  });
});

describe("getProviderStatus", () => {
  it("reports the missing ANTHROPIC_API_KEY without exposing values", () => {
    const s = getProviderStatus(env({}));
    expect(s).toEqual({
      search: { provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: "claude-opus-5-5" },
      apollo: { configured: false, missing: "APOLLO_API_KEY" },
      geocoder: { provider: "none", configured: false },
      sdrName: "Nick",
      callbackNumber: null,
    });
    expect(SEARCH_NOT_CONFIGURED_REASON).toContain("ANTHROPIC_API_KEY");
    expect(SEARCH_NOT_CONFIGURED_REASON).not.toMatch(/brave/i);
    const placeholders = getProviderStatus(env({ ANTHROPIC_API_KEY: "your-anthropic-api-key", APOLLO_API_KEY: "your-apollo-api-key" }));
    expect(placeholders.search).toMatchObject({ provider: "none", configured: false, missing: "ANTHROPIC_API_KEY" });
    expect(placeholders.apollo).toEqual({ configured: false, missing: "APOLLO_API_KEY" });
  });

  it("BRAVE_API_KEY or OPENAI_API_KEY alone leave live research not configured", () => {
    const others: Record<string, string>[] = [{ BRAVE_API_KEY: "test-key" }, { OPENAI_API_KEY: "test-key" }, { BRAVE_API_KEY: "test-key", OPENAI_API_KEY: "test-key" }];
    for (const e of others) {
      const s = getProviderStatus(env(e));
      expect(s.search).toEqual({ provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: "claude-opus-5-5" });
    }
  });

  it("reports Claude (with its model), Apollo, Census and SDR settings when configured — never the keys", () => {
    const s = getProviderStatus(
      env({ ANTHROPIC_API_KEY: KEY, APOLLO_API_KEY: "apollo-test-key", GEOCODER: "census", SDR_NAME: "Nicholas", SDR_CALLBACK_NUMBER: "510.555.0142" }),
    );
    expect(s.search).toEqual({ provider: "claude", configured: true, label: "Claude web search · claude-opus-5-5", model: "claude-opus-5-5" });
    expect(s.apollo).toEqual({ configured: true });
    expect(s.geocoder).toEqual({ provider: "census", configured: true });
    expect(s.sdrName).toBe("Nicholas");
    expect(s.callbackNumber).toBe("(510) 555-0142");
    const json = JSON.stringify(s);
    expect(json).not.toContain(KEY);
    expect(json).not.toContain("apollo-test-key");
    expect(getProviderStatus(env({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_MODEL: "claude-sonnet-5-5" })).search).toMatchObject({
      provider: "claude",
      model: "claude-sonnet-5-5",
      label: "Claude web search · claude-sonnet-5-5",
    });
  });

  it("a malformed ANTHROPIC_API_KEY (line break, inner space, NUL, non-ASCII) is Setup needed and is never used or shown", () => {
    const bad = [
      "sk-ant-api03-PARTONE\nPARTTWO", // a key wrapped across two lines inside quotes in .env.local
      "sk-ant-api03-PARTONE\r\nPARTTWO",
      "sk-ant-api03-PARTONE PARTTWO",
      "sk-ant-api03-PARTONE\0PARTTWO",
      "sk-ant-api03-PARTONE—PARTTWO",
    ];
    for (const k of bad) {
      expect(getResearchProvider(env({ ANTHROPIC_API_KEY: k }))).toBeNull();
      const s = getProviderStatus(env({ ANTHROPIC_API_KEY: k }));
      expect(s.search).toEqual({ provider: "none", configured: false, label: MALFORMED_ANTHROPIC_KEY_LABEL, missing: "ANTHROPIC_API_KEY", model: "claude-opus-5-5" });
      expect(JSON.stringify(s)).not.toMatch(/PARTONE|PARTTWO/);
    }
    expect(MALFORMED_ANTHROPIC_KEY_LABEL).toMatch(/ANTHROPIC_API_KEY/);
    // Surrounding whitespace (a trailing newline from the env file) is not a malformed key.
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: `  ${KEY}\n` }))).toBeInstanceOf(ClaudeWebResearch);
    expect(getProviderStatus(env({ ANTHROPIC_API_KEY: `${KEY}\n` })).search).toMatchObject({ provider: "claude", configured: true });
  });

  it("labels fixture mode as offline test data and an explicitly disabled provider", () => {
    expect(getProviderStatus(env({ SEARCH_PROVIDER: "fixture" })).search).toEqual({
      provider: "fixture",
      configured: true,
      label: FIXTURE_LABEL,
      model: null,
    });
    expect(getProviderStatus(env({ SEARCH_PROVIDER: "none", ANTHROPIC_API_KEY: KEY })).search).toMatchObject({ provider: "none", configured: false });
    expect(JSON.stringify(getProviderStatus(env({ SEARCH_PROVIDER: "none", ANTHROPIC_API_KEY: KEY })))).not.toContain(KEY);
    expect(getProviderStatus(env({ SDR_CALLBACK_NUMBER: "ask front desk" })).callbackNumber).toBe("ask front desk");
  });
});

describe("Census geocoder", () => {
  it("getGeocoder is only enabled with GEOCODER=census", () => {
    expect(getGeocoder(env({}))).toBeNull();
    expect(getGeocoder(env({ GEOCODER: "none" }))).toBeNull();
    const g = getGeocoder(env({ GEOCODER: "census" }));
    expect(g?.name).toBe("census");
    expect(getGeocoder(env({ GEOCODER: "CENSUS" }))).toBe(g);
  });

  it("geocodes a one-line address and maps x/y to lng/lat", async () => {
    const fetchImpl = vi.fn(async (_url: string) =>
      new Response(
        JSON.stringify({
          result: {
            input: {},
            addressMatches: [{ matchedAddress: "6355 HOLLIS ST, EMERYVILLE, CA, 94608", coordinates: { x: -122.2903, y: 37.8455 } }],
          },
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    const g = new CensusGeocoder({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const r = await g.geocode({ line: "6355 Hollis St", city: "Emeryville", state: "CA", zip: "94608" });
    expect(r).toEqual({ lat: 37.8455, lng: -122.2903, matchedAddress: "6355 HOLLIS ST, EMERYVILLE, CA, 94608", provider: "census" });
    const u = new URL(fetchImpl.mock.calls[0][0]);
    expect(`${u.origin}${u.pathname}`).toBe(CENSUS_GEOCODER_URL);
    expect(u.searchParams.get("address")).toBe("6355 Hollis St, Emeryville, CA 94608");
    expect(u.searchParams.get("benchmark")).toBe("Public_AR_Current");
    expect(u.searchParams.get("format")).toBe("json");
  });

  it("returns null for no match, HTTP errors, network errors and timeouts (with a warning)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const addr = { line: "1 Nowhere Rd", city: "Oakland", state: "CA", zip: "94607" };
    const none = new CensusGeocoder({ fetchImpl: (async () => new Response(JSON.stringify({ result: { addressMatches: [] } }))) as unknown as typeof fetch });
    expect(await none.geocode(addr)).toBeNull();
    const http = new CensusGeocoder({ fetchImpl: (async () => new Response("err", { status: 502 })) as unknown as typeof fetch });
    expect(await http.geocode(addr)).toBeNull();
    const net = new CensusGeocoder({
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    expect(await net.geocode(addr)).toBeNull();
    const slow = new CensusGeocoder({
      timeoutMs: 20,
      fetchImpl: ((_u: string, init?: RequestInit) =>
        new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as unknown as typeof fetch,
    });
    expect(await slow.geocode(addr)).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it("never geocodes a city alone", async () => {
    const fetchImpl = vi.fn();
    const g = new CensusGeocoder({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await g.geocode({ line: "", city: "Oakland", state: "CA" })).toBeNull();
    expect(await g.geocode({ line: "Jack London Square", city: "Oakland", state: "CA" })).toBeNull();
    expect(await g.geocode({ line: "260 Oak Street" })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(oneLineAddress({ line: "260 Oak Street", city: "Oakland", state: "CA", zip: "94607" })).toBe("260 Oak Street, Oakland, CA 94607");
    expect(oneLineAddress({ line: "260 Oak Street", city: null, state: "CA", zip: null })).toBe("260 Oak Street, CA");
  });
});
