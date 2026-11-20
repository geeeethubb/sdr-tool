/**
 * The real SDK path (no injected `send`): ClaudeWebResearch builds the official @anthropic-ai/sdk client and streams
 * POST /v1/messages; a mocked fetch answers with recorded-shape Server-Sent Events or HTTP errors. Never calls the
 * real API; the only key is the obvious "test-key".
 */
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { buildRequest, ClaudeWebResearch, type ClaudeResearchConfig } from "@/lib/research/claude";
import { getResearchProvider, resetProviderCache } from "@/lib/research/providers";
import { isSetupError, ProviderError, type WebResearchJob } from "@/lib/research/types";
import {
  charCite,
  fetchError,
  fetchPdf,
  fetchText,
  fetchUse,
  message,
  pageCite,
  researchJob,
  searchError,
  searchResults,
  searchUse,
  snapshot,
  text,
  thinking,
  usage,
  webCite,
  type BetaMessage,
} from "./helpers/claudeMessages";
import { errorResponse, messageToSse, midStreamErrorSse, sseResponse } from "./helpers/claudeSse";

const KEY = "test-key";
const BASE = "https://api.test.example";

interface Captured {
  url: URL;
  method: string;
  headers: Headers;
  body: Record<string, unknown> & { messages: { role: string; content: unknown }[]; tools: Record<string, unknown>[] };
}

type Reply = () => Response | Promise<Response>;

/** A fetch that records each request and answers with the next reply (the last one repeats). */
function mockFetch(replies: Reply[]) {
  const requests: Captured[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    requests.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : null });
    const reply = replies[Math.min(requests.length, replies.length) - 1];
    return reply();
  });
  return { fetch, requests };
}

const sse = (m: BetaMessage): Reply => () => sseResponse(messageToSse(m));

/**
 * The credential the request carried. SDK 1.10 sends `apiKey` as `Authorization: Bearer <key>` (see
 * ClientOptions.apiKey); older SDKs used `x-api-key`. Either way it is the server-side ANTHROPIC_API_KEY value.
 */
function sentKey(h: Headers): string | null {
  return h.get("x-api-key") ?? h.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
}

function provider(fetch: ClaudeResearchConfig["fetch"], over: Partial<ClaudeResearchConfig> = {}) {
  return new ClaudeWebResearch({ apiKey: KEY, fetch, baseURL: BASE, maxRetries: 0, ...over });
}

async function rejection(p: Promise<unknown>): Promise<ProviderError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ProviderError);
    return e as ProviderError;
  }
  throw new Error("expected the research job to fail");
}

let consoleSpies: MockInstance[] = [];

beforeEach(() => {
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});

afterEach(() => {
  // Whatever the SDK or the provider logged, the key never appears.
  for (const spy of consoleSpies) {
    for (const call of spy.mock.calls) expect(call.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(" ")).not.toContain(KEY);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetProviderCache();
});

/* ------------------------------------------------------------------ */
/* Canned responses (test data: example domains, invented facts)        */
/* ------------------------------------------------------------------ */

const PAGE_URL = "https://crackers.example/locations";
const NEWS_URL = "https://news.example.org/plant";
const PDF_URL = "https://records.example.gov/filing.pdf";
const PAGE_TEXT = "Locations\nOur bakery at 1 Test Way, Reno, NV 89502 bakes and case packs every cracker we sell.\nMain line: (775) 555-0100.";
const PAGE_QUOTE = "Our bakery at 1 Test Way, Reno, NV 89502 bakes and case packs every cracker we sell.";
const NEWS_QUOTE = "Example Crackers added a robotic palletizing line at its Reno plant.";
const PDF_QUOTE = "The expansion adds two case packing lines.";

function researchMessage(): BetaMessage {
  return message(
    [
      thinking(),
      text("Searching for the operator's pages."),
      searchUse("srvtoolu_s1", "Example Crackers Reno bakery"),
      searchResults("srvtoolu_s1", [
        { url: PAGE_URL, title: "Locations", page_age: "April 30, 2025" },
        { url: NEWS_URL, title: "Plant news", page_age: "March 3, 2026" },
        { url: PDF_URL, title: "Expansion filing", page_age: null },
      ]),
      searchUse("srvtoolu_s2", "Example Crackers Sparks warehouse"),
      searchError("srvtoolu_s2", "max_uses_exceeded"),
      fetchUse("srvtoolu_f1", PDF_URL),
      fetchPdf("srvtoolu_f1", PDF_URL, { title: "Expansion filing", retrieved_at: "2026-11-18T20:00:00Z" }),
      fetchUse("srvtoolu_f2", PAGE_URL),
      fetchText("srvtoolu_f2", PAGE_URL, { text: PAGE_TEXT, title: "Locations", retrieved_at: "2026-11-18T20:01:00Z" }),
      fetchUse("srvtoolu_f3", "https://blocked.example/"),
      fetchError("srvtoolu_f3", "url_not_allowed"),
      text("The bakery case packs crackers ", [charCite(1, PAGE_QUOTE, PAGE_TEXT, "Locations")]),
      text("and the filing adds packing lines; ", [pageCite(0, PDF_QUOTE, 4, "Expansion filing")]),
      text("news reports a palletizing line.", [webCite(NEWS_URL, "Plant news", NEWS_QUOTE)]),
    ],
    { usage: usage({ input: 900, cacheCreate: 100, cacheRead: 0, output: 321, searches: 2, fetches: 3 }) },
  );
}

function pausedMessage(): BetaMessage {
  return message(
    [thinking(), searchUse("srvtoolu_p1", "Example Crackers plant"), searchResults("srvtoolu_p1", [{ url: PAGE_URL, title: "Locations" }]), searchUse("srvtoolu_p2", "Example Crackers co-packer")],
    { stop_reason: "pause_turn", usage: usage({ input: 120, output: 12, searches: 1 }) },
  );
}

function resumedMessage(): BetaMessage {
  return message(
    [
      searchResults("srvtoolu_p2", [{ url: NEWS_URL, title: "Plant news" }]),
      text("A palletizing line was added.", [webCite(NEWS_URL, "Plant news", NEWS_QUOTE)]),
    ],
    { usage: usage({ input: 240, output: 24, searches: 1 }) },
  );
}

/* ------------------------------------------------------------------ */
/* SSE fidelity                                                         */
/* ------------------------------------------------------------------ */

describe("messageToSse", () => {
  it("round-trips through the SDK's stream accumulator to the same message", async () => {
    for (const canned of [researchMessage(), pausedMessage(), resumedMessage()]) {
      const { fetch } = mockFetch([sse(canned)]);
      const client = new Anthropic({ apiKey: KEY, fetch, baseURL: BASE, maxRetries: 0 });
      const params = buildRequest(researchJob(), "claude-opus-5-5", [{ role: "user", content: "task" }]);
      const final = await client.beta.messages.stream(params).finalMessage();
      const { parsed_output, ...streamed } = final; // the SDK's structured-output slot (null without a format)
      expect(parsed_output).toBeNull();
      expect(snapshot(streamed)).toEqual(snapshot(canned));
    }
  });
});

/* ------------------------------------------------------------------ */
/* Successful streamed research                                         */
/* ------------------------------------------------------------------ */

describe("streamed research through the official SDK", () => {
  it("sends the documented request and parses the streamed outcome exactly like the injected path", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T18:00:00Z"));
    const job: WebResearchJob = researchJob({ maxSearches: 5, maxFetches: 9, excludeDomains: ["ref.example"] });
    const { fetch, requests } = mockFetch([sse(researchMessage())]);
    const out = await provider(fetch).research(job);

    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req.method).toBe("POST");
    expect(req.url.origin).toBe(BASE);
    expect(req.url.pathname).toBe("/v1/messages");
    expect(sentKey(req.headers)).toBe(KEY);
    expect(req.headers.get("anthropic-version")).toBeTruthy();
    expect(req.headers.get("anthropic-beta")?.split(",").map((s) => s.trim())).toContain("server-side-fallback-2026-07-01");
    expect(req.body.stream).toBe(true);
    expect(req.body.model).toBe("claude-opus-5-5");
    expect(req.body.fallbacks).toBe("default");
    expect(req.body).not.toHaveProperty("betas"); // betas travel as the header, not in the body
    expect(req.body.thinking).toEqual({ type: "adaptive" });
    expect(req.body.output_config).toEqual({ effort: "high" });
    expect(req.body.tools).toEqual([
      { type: "web_search_20260209", name: "web_search", max_uses: 5, allowed_callers: ["direct"], blocked_domains: ["ref.example"] },
      {
        type: "web_fetch_20260209",
        name: "web_fetch",
        max_uses: 9,
        allowed_callers: ["direct"],
        citations: { enabled: true },
        max_content_tokens: 25000,
        blocked_domains: ["ref.example"],
      },
    ]);
    expect(req.body.messages).toHaveLength(1);
    expect(req.body.messages[0].role).toBe("user");
    expect(String(req.body.messages[0].content)).toContain(job.seedUrls[0]);
    expect(JSON.stringify(req.body)).not.toContain(KEY);

    // Parsed outcome.
    expect(out.provider).toBe("claude");
    expect(out.model).toBe("claude-opus-5-5");
    expect(out.searches).toEqual([
      { query: "Example Crackers Reno bakery", ok: true, errorCode: null, resultCount: 3 },
      { query: "Example Crackers Sparks warehouse", ok: false, errorCode: "max_uses_exceeded", resultCount: 0 },
    ]);
    expect(out.fetches).toEqual([
      { url: PDF_URL, ok: true, errorCode: null },
      { url: PAGE_URL, ok: true, errorCode: null },
      { url: "https://blocked.example/", ok: false, errorCode: "url_not_allowed" },
    ]);
    expect(out.toolErrors).toEqual([
      { tool: "web_search", code: "max_uses_exceeded" },
      { tool: "web_fetch", code: "url_not_allowed" },
    ]);
    expect(out.hits.map((h) => [h.url, h.pageAge])).toEqual([
      [PAGE_URL, "2025-04-30"],
      [NEWS_URL, "2026-03-03"],
      [PDF_URL, null],
    ]);
    expect(out.documents.map((d) => [d.url, d.origin, d.text])).toEqual([
      [PDF_URL, "cited", PDF_QUOTE],
      [PAGE_URL, "fetched", PAGE_TEXT],
      [NEWS_URL, "cited", NEWS_QUOTE],
    ]);
    expect(out.claims.map((c) => c.citations.map((x) => [x.url, x.kind]))).toEqual([
      [[PAGE_URL, "char_location"]],
      [[PDF_URL, "page_location"]],
      [[NEWS_URL, "web_search_result_location"]],
    ]);
    expect(out.usage).toEqual({ inputTokens: 1000, outputTokens: 321, webSearchRequests: 2, webFetchRequests: 3 });
    expect(out.requests).toBe(1);
    expect(out.interruption).toBeNull();

    // The streamed path and the injected path agree on every field.
    const injected = await new ClaudeWebResearch({ apiKey: KEY, send: async () => researchMessage() }).research(job);
    expect(out).toEqual(injected);
  });

  it("continues a pause_turn by resending the streamed assistant content unchanged", async () => {
    const { fetch, requests } = mockFetch([sse(pausedMessage()), sse(resumedMessage())]);
    const out = await provider(fetch).research(researchJob());

    expect(requests).toHaveLength(2);
    expect(requests[1].body.messages).toHaveLength(2);
    expect(requests[1].body.messages[0]).toEqual(requests[0].body.messages[0]);
    expect(requests[1].body.messages[1]).toEqual({ role: "assistant", content: snapshot(pausedMessage().content) });
    expect(requests[1].body.tools).toEqual(requests[0].body.tools);
    expect(requests[1].headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");

    expect(out.requests).toBe(2);
    expect(out.searches.map((s) => [s.query, s.ok, s.resultCount])).toEqual([
      ["Example Crackers plant", true, 1],
      ["Example Crackers co-packer", true, 1],
    ]);
    expect(out.documents.map((d) => d.url)).toEqual([NEWS_URL]);
    expect(out.usage).toEqual({ inputTokens: 360, outputTokens: 36, webSearchRequests: 2, webFetchRequests: 0 });
  });

  it("uses ANTHROPIC_MODEL from the environment through getResearchProvider (basic tools, no fallbacks for claude-haiku-4-5)", async () => {
    const { fetch, requests } = mockFetch([sse(message([searchUse("s1", "q"), searchResults("s1", [{ url: PAGE_URL, title: "Locations" }])], { model: "claude-haiku-4-5" }))]);
    vi.stubGlobal("fetch", fetch);
    resetProviderCache();
    const p = getResearchProvider({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_MODEL: "claude-haiku-4-5" } as unknown as NodeJS.ProcessEnv);
    expect(p).toBeInstanceOf(ClaudeWebResearch);
    const out = await p!.research(researchJob());
    expect(out.model).toBe("claude-haiku-4-5");
    expect(requests).toHaveLength(1);
    const body = requests[0].body;
    expect(body.model).toBe("claude-haiku-4-5");
    expect(body.tools.map((t) => t.type)).toEqual(["web_search_20250305", "web_fetch_20250910"]);
    expect(body).not.toHaveProperty("fallbacks");
    expect(body).not.toHaveProperty("thinking");
    expect(body).not.toHaveProperty("output_config");
    expect(requests[0].headers.get("anthropic-beta") ?? "").not.toContain("server-side-fallback");
    expect(sentKey(requests[0].headers)).toBe(KEY);
  });

  it("defaults to claude-opus-5-5 through getResearchProvider", async () => {
    const { fetch, requests } = mockFetch([sse(message([searchUse("s1", "q"), searchResults("s1", [])]))]);
    vi.stubGlobal("fetch", fetch);
    resetProviderCache();
    const out = await getResearchProvider({ ANTHROPIC_API_KEY: KEY } as unknown as NodeJS.ProcessEnv)!.research(researchJob());
    expect(requests[0].body.model).toBe("claude-opus-5-5");
    expect(out.searches).toEqual([{ query: "q", ok: true, errorCode: null, resultCount: 0 }]);
  });
});

/* ------------------------------------------------------------------ */
/* HTTP and stream errors                                               */
/* ------------------------------------------------------------------ */

describe("errors from the real SDK path", () => {
  const cases: {
    name: string;
    reply: Reply;
    kind: ProviderError["kind"];
    setup: boolean;
    maxRetries: number;
    calls: number;
    message?: RegExp;
  }[] = [
    { name: "401 rejected key", reply: () => errorResponse(401, "authentication_error", "invalid x-api-key"), kind: "auth", setup: true, maxRetries: 1, calls: 1, message: /ANTHROPIC_API_KEY/ },
    { name: "403 permission", reply: () => errorResponse(403, "permission_error", "Your API key does not have permission"), kind: "permission", setup: true, maxRetries: 1, calls: 1 },
    { name: "404 unknown model", reply: () => errorResponse(404, "not_found_error", "model: claude-opus-5-5"), kind: "permission", setup: true, maxRetries: 1, calls: 1, message: /ANTHROPIC_MODEL/ },
    {
      name: "400 web search not enabled",
      reply: () => errorResponse(400, "invalid_request_error", "Web search is not enabled for this organization"),
      kind: "permission",
      setup: true,
      maxRetries: 1,
      calls: 1,
      message: /Claude Console/,
    },
    {
      name: "400 other request error",
      reply: () => errorResponse(400, "invalid_request_error", "max_tokens: too large"),
      kind: "bad_response",
      setup: false,
      maxRetries: 1,
      calls: 1,
      message: /max_tokens: too large/,
    },
    {
      name: "429 spend cap",
      reply: () => errorResponse(429, "rate_limit_error", "spend limit reached", { errorCode: "enforced_spend_limit_reached", headers: { "x-should-retry": "false" } }),
      kind: "permission",
      setup: true,
      maxRetries: 1,
      calls: 1,
    },
    {
      name: "429 rate limit (after an SDK retry)",
      reply: () => errorResponse(429, "rate_limit_error", "Number of request tokens has exceeded your per-minute rate limit", { headers: { "retry-after-ms": "1" } }),
      kind: "rate_limit",
      setup: false,
      maxRetries: 1,
      calls: 2,
    },
    {
      name: "529 overloaded (after an SDK retry)",
      reply: () => errorResponse(529, "overloaded_error", "Overloaded", { headers: { "retry-after-ms": "1" } }),
      kind: "network",
      setup: false,
      maxRetries: 1,
      calls: 2,
    },
    { name: "529 overloaded (no retries)", reply: () => errorResponse(529, "overloaded_error", "Overloaded"), kind: "network", setup: false, maxRetries: 0, calls: 1 },
    {
      name: "overloaded error event mid-stream (HTTP 200)",
      reply: () => sseResponse(midStreamErrorSse(message([]), { type: "overloaded_error", message: "Overloaded" })),
      kind: "network",
      setup: false,
      maxRetries: 0,
      calls: 1,
    },
    {
      name: "connection failure",
      reply: () => Promise.reject(new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND api.test.example") })),
      kind: "network",
      setup: false,
      maxRetries: 0,
      calls: 1,
    },
    {
      name: "connect timeout",
      reply: () => Promise.reject(new TypeError("fetch failed", { cause: new Error("Connect Timeout Error") })),
      kind: "timeout",
      setup: false,
      maxRetries: 0,
      calls: 1,
    },
  ];

  it.each(cases)("$name → $kind", async ({ reply, kind, setup, maxRetries, calls, message: msg }) => {
    const { fetch, requests } = mockFetch([reply]);
    const logs: string[] = [];
    const err = await rejection(provider(fetch, { maxRetries }).research(researchJob(), { log: (m) => logs.push(m) }));
    expect(err.kind).toBe(kind);
    expect(isSetupError(err)).toBe(setup);
    expect(requests).toHaveLength(calls);
    if (msg) expect(err.message).toMatch(msg);
    // The key never appears in what Nick or the logs see.
    expect(err.message).not.toContain(KEY);
    expect(err.stack ?? "").not.toContain(KEY);
    expect(JSON.stringify(err)).not.toContain(KEY);
    expect(logs.join("\n")).not.toContain(KEY);
  });

  it("keeps the first request's results when the pause_turn continuation fails", async () => {
    const { fetch, requests } = mockFetch([sse(pausedMessage()), () => errorResponse(529, "overloaded_error", "Overloaded")]);
    const out = await provider(fetch).research(researchJob());
    expect(requests).toHaveLength(2);
    expect(out.requests).toBe(1);
    expect(out.interruption?.kind).toBe("network");
    expect(isSetupError(out.interruption!)).toBe(false);
    expect(out.interruption?.message).not.toContain(KEY);
    expect(out.searches).toEqual([{ query: "Example Crackers plant", ok: true, errorCode: null, resultCount: 1 }]);
    expect(out.hits.map((h) => h.url)).toEqual([PAGE_URL]);
  });

  it("cuts a slow continuation at the run's soft deadline and keeps the first request's results", async () => {
    let calls = 0;
    let continuationSignal: AbortSignal | null | undefined;
    // First request: the paused turn. Second: never answers; like real fetch, it rejects when its signal aborts.
    const fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      calls++;
      if (calls === 1) return sseResponse(messageToSse(pausedMessage()));
      continuationSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const fail = () => reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }));
        if (init?.signal?.aborted) fail();
        else init?.signal?.addEventListener("abort", fail);
      });
    });
    const run = new AbortController();
    const out = await provider(fetch, { minRequestMs: 0, timeoutMs: 60_000 }).research(researchJob(), { signal: run.signal, deadlineAt: Date.now() + 150 });
    expect(calls).toBe(2);
    expect(continuationSignal?.aborted).toBe(true);
    expect(run.signal.aborted).toBe(false);
    expect(out.requests).toBe(1);
    expect(out.interruption?.kind).toBe("timeout");
    expect(out.interruption?.message).toBe("Time limit reached before Claude finished researching — partial results saved after 1 search");
    expect(out.searches).toEqual([{ query: "Example Crackers plant", ok: true, errorCode: null, resultCount: 1 }]);
  });

  it("never echoes a key with a line break (the runtime rejects the auth header and quotes its value)", async () => {
    // e.g. a key wrapped across two lines inside quotes in .env.local. providers.ts refuses such a key (Setup needed);
    // this is the backstop if one reaches the SDK anyway.
    const wrapped = "sk-ant-api03-TESTSECRETPART1\nTESTSECRETPART2";
    const { fetch, requests } = mockFetch([sse(researchMessage())]);
    const logs: string[] = [];
    const err = await rejection(provider(fetch, { apiKey: wrapped }).research(researchJob(), { log: (m) => logs.push(m) }));
    expect(requests).toHaveLength(0); // failed while building the request
    expect(isSetupError(err)).toBe(false);
    for (const text of [err.message, err.stack ?? "", JSON.stringify(err), logs.join("\n")]) {
      expect(text).not.toMatch(/TESTSECRETPART|sk-ant/);
    }
    for (const spy of consoleSpies) expect(JSON.stringify(spy.mock.calls.map((c) => c.map(String)))).not.toMatch(/TESTSECRETPART/);
  });

  it("maps an aborted request (time limit) to a Retry timeout", async () => {
    const { fetch } = mockFetch([sse(researchMessage())]);
    const ctrl = new AbortController();
    ctrl.abort();
    const err = await rejection(provider(fetch).research(researchJob(), { signal: ctrl.signal }));
    expect(err.kind).toBe("timeout");
    expect(isSetupError(err)).toBe(false);
  });
});
