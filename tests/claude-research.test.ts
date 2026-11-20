/**
 * ClaudeWebResearch (Claude Messages API + hosted web search/fetch) against canned responses shaped like the official
 * docs, through the injected `send` seam: no network, no API key beyond the obvious "test-key".
 */
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blockedDomains,
  buildRequest,
  ClaudeWebResearch,
  DEFAULT_CLAUDE_MODEL,
  normalizePageAge,
  pausedTurnMessages,
  redactSecrets,
  RESEARCH_SYSTEM_PROMPT,
  toProviderError,
  verbatimPassage,
  type ClaudeSend,
} from "@/lib/research/claude";
import {
  ANTHROPIC_KEY_PLACEHOLDER,
  getProviderStatus,
  getResearchProvider,
  researchModel,
  resetProviderCache,
  SEARCH_NOT_CONFIGURED_REASON,
} from "@/lib/research/providers";
import { isSetupError, ProviderError, type WebResearchOutcome } from "@/lib/research/types";
import {
  charCite,
  fetchError,
  fetchPdf,
  fetchText,
  fetchUse,
  message,
  pageCite,
  refusalDetails,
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
  type ClaudeParams,
} from "./helpers/claudeMessages";

const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;

afterEach(() => resetProviderCache());

/** A provider whose requests are answered from `script` in order (a function entry may throw). */
function scripted(script: (BetaMessage | ((params: ClaudeParams) => BetaMessage))[], cfg: { maxContinuations?: number; model?: string; minRequestMs?: number } = {}) {
  const calls: ClaudeParams[] = [];
  const send: ClaudeSend = async (params) => {
    calls.push(snapshot(params));
    const next = script[calls.length - 1];
    if (!next) throw new Error(`unexpected request #${calls.length}`);
    return typeof next === "function" ? next(params) : next;
  };
  const provider = new ClaudeWebResearch({ apiKey: "test-key", send, ...cfg });
  return { provider, calls };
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

/* ------------------------------------------------------------------ */
/* Canned sources (test data: example domains, invented facts)          */
/* ------------------------------------------------------------------ */

const LOCATIONS_URL = "https://crackers.example/locations";
const NEWS_URL = "https://news.example.org/plant-expansion";
const DIRECTORY_URL = "https://directory.example.net/example-crackers";
const FILING_URL = "https://records.example.gov/filings/expansion.pdf";
const LOCATIONS_TEXT = [
  "Locations",
  "Our bakery at 1 Test Way, Reno, NV 89502 bakes and case packs every cracker we sell.",
  "Main line: (775) 555-0100.",
  "Plant manager: Jordan Example.",
].join("\n");
const ADDRESS_QUOTE = "Our bakery at 1 Test Way, Reno, NV 89502 bakes and case packs every cracker we sell.";
const NEWS_QUOTE = "Example Crackers added a robotic palletizing line at its Reno plant, the company said.";

function citedSearchMessage(): BetaMessage {
  return message(
    [
      thinking(),
      text("I'll look for the operator's own facility pages."),
      searchUse("srvtoolu_s1", "Example Crackers bakery address"),
      searchResults("srvtoolu_s1", [
        { url: LOCATIONS_URL, title: "Locations | Example Crackers", page_age: "April 30, 2025" },
        { url: NEWS_URL, title: "Example Crackers expands plant", page_age: "March 3, 2026" },
        { url: DIRECTORY_URL, title: "Example Crackers — directory listing", page_age: null },
      ]),
      fetchUse("srvtoolu_f1", LOCATIONS_URL),
      fetchText("srvtoolu_f1", LOCATIONS_URL, { text: LOCATIONS_TEXT, title: "Locations | Example Crackers", retrieved_at: "2026-11-18T21:04:00Z" }),
      text("Based on the operator's page, "),
      text("Example Crackers bakes and case packs crackers at 1 Test Way, Reno, NV.", [charCite(0, ADDRESS_QUOTE, LOCATIONS_TEXT, "Locations | Example Crackers")]),
      text(" A news report says "),
      text("the Reno plant added a palletizing line.", [webCite(NEWS_URL, "Example Crackers expands plant", NEWS_QUOTE)]),
      text(" Unknown: who owns end-of-line packaging."),
    ],
    { usage: usage({ input: 1200, cacheCreate: 300, cacheRead: 500, output: 400, searches: 1, fetches: 1 }) },
  );
}

/* ------------------------------------------------------------------ */
/* (a) cited search                                                     */
/* ------------------------------------------------------------------ */

describe("a cited search response", () => {
  it("records the search, hits with normalized dates, fetched and cited-only documents, claims and usage", async () => {
    const logs: string[] = [];
    const { provider, calls } = scripted([citedSearchMessage()]);
    const out = await provider.research(researchJob(), { log: (m) => logs.push(m) });

    expect(calls).toHaveLength(1);
    expect(out.provider).toBe("claude");
    expect(out.model).toBe(DEFAULT_CLAUDE_MODEL);
    expect(out.requests).toBe(1);
    expect(out.stopReason).toBe("end_turn");
    expect(out.interruption).toBeNull();
    expect(out.searches).toEqual([{ query: "Example Crackers bakery address", ok: true, errorCode: null, resultCount: 3 }]);
    expect(out.toolErrors).toEqual([]);
    expect(out.fetches).toEqual([{ url: LOCATIONS_URL, ok: true, errorCode: null }]);

    // Hits keep rank, query and the provider's original age string; page_age becomes a calendar date.
    expect(out.hits.map((h) => [h.url, h.rank, h.pageAge, h.age, h.query])).toEqual([
      [LOCATIONS_URL, 1, "2025-04-30", "April 30, 2025", "Example Crackers bakery address"],
      [NEWS_URL, 2, "2026-03-03", "March 3, 2026", "Example Crackers bakery address"],
      [DIRECTORY_URL, 3, null, null, "Example Crackers bakery address"],
    ]);
    // Web search returns no snippet; a hit's snippet is only what Claude quoted from it.
    expect(out.hits[1].snippet).toBe(NEWS_QUOTE);
    expect(out.hits[0].snippet).toBe("");
    expect(out.hits[2].snippet).toBe("");

    // Documents: the fetched page in full, plus the cited (not fetched) news passage. The uncited directory result is
    // not evidence.
    expect(out.documents).toHaveLength(2);
    const page = out.documents.find((d) => d.url === LOCATIONS_URL)!;
    expect(page).toEqual({
      url: LOCATIONS_URL,
      finalUrl: LOCATIONS_URL,
      title: "Locations | Example Crackers",
      text: LOCATIONS_TEXT,
      contentType: "text/plain",
      fetchedAt: "2026-11-18T21:04:00Z",
      publishedAt: "2025-04-30",
      origin: "fetched",
    });
    const news = out.documents.find((d) => d.url === NEWS_URL)!;
    expect(news).toMatchObject({ title: "Example Crackers expands plant", text: NEWS_QUOTE, origin: "cited", publishedAt: "2026-03-03", contentType: "text/plain" });
    expect(Date.parse(news.fetchedAt)).not.toBeNaN();
    expect(out.documents.some((d) => d.url === DIRECTORY_URL)).toBe(false);

    // Claims: only cited sentences, each with its source.
    expect(out.claims).toEqual([
      {
        text: "Example Crackers bakes and case packs crackers at 1 Test Way, Reno, NV.",
        citations: [{ url: LOCATIONS_URL, title: "Locations | Example Crackers", citedText: ADDRESS_QUOTE, kind: "char_location" }],
      },
      {
        text: "the Reno plant added a palletizing line.",
        citations: [{ url: NEWS_URL, title: "Example Crackers expands plant", citedText: NEWS_QUOTE, kind: "web_search_result_location" }],
      },
    ]);

    // Usage sums uncached + cache write + cache read input tokens.
    expect(out.usage).toEqual({ inputTokens: 2000, outputTokens: 400, webSearchRequests: 1, webFetchRequests: 1 });
    expect(logs.some((l) => l.includes("Example Crackers bakery address") && l.includes("3 results"))).toBe(true);
    expect(logs.join("\n")).not.toContain("test-key");
  });

  it("keeps only the verbatim part of a truncated web search quote", async () => {
    const long = "Example Crackers runs case packing and palletizing at its Reno plant under a state permit that covers mixing, baking and i...";
    const { provider } = scripted([
      message([
        searchUse("s1", "Example Crackers permit"),
        searchResults("s1", [{ url: NEWS_URL, title: "Permit notice" }]),
        text("A permit notice covers the plant.", [webCite(NEWS_URL, "Permit notice", long)]),
      ]),
    ]);
    const out = await provider.research(researchJob());
    const doc = out.documents.find((d) => d.url === NEWS_URL)!;
    expect(doc.text).toBe("Example Crackers runs case packing and palletizing at its Reno plant under a state permit that covers mixing, baking and");
    expect(doc.text).not.toContain("...");
    expect(out.hits[0].snippet).toBe(doc.text);
    // The claim keeps the API's cited_text as returned (it is a research note, shown with its link).
    expect(out.claims[0].citations[0].citedText).toBe(long);
  });

  it("normalizes page ages to calendar dates without a time-zone shift", () => {
    expect(normalizePageAge("April 30, 2025")).toBe("2025-04-30");
    expect(normalizePageAge("2025-04-30")).toBe("2025-04-30");
    expect(normalizePageAge("Dec 31, 2025")).toBe("2025-12-31");
    expect(normalizePageAge("2025-04-30T10:15:00Z")).toBe("2025-04-30T10:15:00.000Z");
    expect(normalizePageAge("3 days ago")).toBeNull();
    expect(normalizePageAge("")).toBeNull();
    expect(normalizePageAge(null)).toBeNull();
    expect(verbatimPassage("plain quote")).toBe("plain quote");
    expect(verbatimPassage("cut mid wo…")).toBe("cut mid");
  });

  it("gives the same calendar date in any server time zone", () => {
    const saved = process.env.TZ;
    try {
      for (const tz of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Los_Angeles", "UTC"]) {
        process.env.TZ = tz;
        expect(normalizePageAge("April 30, 2025"), tz).toBe("2025-04-30");
        expect(normalizePageAge("2025-04-30"), tz).toBe("2025-04-30");
      }
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });
});

/* ------------------------------------------------------------------ */
/* (b) skipped search, (c) genuine empty result                         */
/* ------------------------------------------------------------------ */

describe("search evidence", () => {
  it("throws no_search when the model answered without searching (end_turn, text only)", async () => {
    const { provider } = scripted([message([thinking(), text("Example Crackers is a cracker company in Nevada.")])]);
    const err = await rejection(provider.research(researchJob()));
    expect(err.kind).toBe("no_search");
    expect(isSetupError(err)).toBe(false); // Retry, not Setup needed
  });

  it("treats an empty result list as a successful search with 0 results", async () => {
    const { provider } = scripted([
      message([searchUse("s1", "cracker co-packer Emeryville case packing"), searchResults("s1", []), text("I found no matching facilities.")], {
        usage: usage({ input: 50, output: 20, searches: 1 }),
      }),
    ]);
    const out = await provider.research(researchJob({ kind: "discovery" }));
    expect(out.searches).toEqual([{ query: "cracker co-packer Emeryville case packing", ok: true, errorCode: null, resultCount: 0 }]);
    expect(out.hits).toEqual([]);
    expect(out.documents).toEqual([]);
    expect(out.claims).toEqual([]);
    expect(out.toolErrors).toEqual([]);
    expect(out.interruption).toBeNull();
    expect(out.usage.webSearchRequests).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* (d) tool errors inside HTTP 200                                      */
/* ------------------------------------------------------------------ */

describe("tool errors inside a 200 response", () => {
  it.each([
    ["too_many_requests", "rate_limit"],
    ["unavailable", "network"],
    ["max_uses_exceeded", "bad_response"],
  ] as const)("a lone web_search_tool_result_error %s fails the job as %s (Retry)", async (code, kind) => {
    const { provider } = scripted([message([searchUse("s1", "Example Crackers plant"), searchError("s1", code), text("The search failed.")])]);
    const err = await rejection(provider.research(researchJob()));
    expect(err.kind).toBe(kind);
    expect(isSetupError(err)).toBe(false);
  });

  it("keeps successful results when other searches and fetches fail, recording each tool error", async () => {
    const { provider } = scripted([
      message([
        searchUse("s1", "Example Crackers Reno"),
        searchResults("s1", [{ url: LOCATIONS_URL, title: "Locations" }]),
        searchUse("s2", "Example Crackers Sparks"),
        searchError("s2", "max_uses_exceeded"),
        fetchUse("f1", LOCATIONS_URL),
        fetchError("f1", "url_not_accessible"),
        text("I could not read the locations page."),
      ]),
    ]);
    const out = await provider.research(researchJob());
    expect(out.interruption).toBeNull();
    expect(out.searches).toEqual([
      { query: "Example Crackers Reno", ok: true, errorCode: null, resultCount: 1 },
      { query: "Example Crackers Sparks", ok: false, errorCode: "max_uses_exceeded", resultCount: 0 },
    ]);
    expect(out.fetches).toEqual([{ url: LOCATIONS_URL, ok: false, errorCode: "url_not_accessible" }]);
    expect(out.toolErrors).toEqual([
      { tool: "web_search", code: "max_uses_exceeded" },
      { tool: "web_fetch", code: "url_not_accessible" },
    ]);
    expect(out.hits.map((h) => h.url)).toEqual([LOCATIONS_URL]);
    expect(out.documents).toEqual([]); // a search hit alone is not a document
  });
});

/* ------------------------------------------------------------------ */
/* (e) missing credentials                                              */
/* ------------------------------------------------------------------ */

describe("credentials", () => {
  it("has no live provider without ANTHROPIC_API_KEY and says what to set", () => {
    expect(getResearchProvider(env({}))).toBeNull();
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: "   " }))).toBeNull();
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: ANTHROPIC_KEY_PLACEHOLDER }))).toBeNull();
    // No other provider's key enables live research.
    expect(getResearchProvider(env({ BRAVE_API_KEY: "test-key", OPENAI_API_KEY: "test-key" }))).toBeNull();
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: "test-key", SEARCH_PROVIDER: "none" }))).toBeNull();

    const status = getProviderStatus(env({}));
    expect(status.search).toMatchObject({ provider: "none", configured: false, missing: "ANTHROPIC_API_KEY" });
    expect(SEARCH_NOT_CONFIGURED_REASON).toContain("ANTHROPIC_API_KEY");
    expect(getProviderStatus(env({ BRAVE_API_KEY: "test-key" })).search.missing).toBe("ANTHROPIC_API_KEY");
  });

  it("reports Claude with the default model, or ANTHROPIC_MODEL, without exposing the key", () => {
    const s = getProviderStatus(env({ ANTHROPIC_API_KEY: "test-key" }));
    expect(s.search).toMatchObject({ provider: "claude", configured: true, model: "claude-opus-5-5", label: "Claude web search · claude-opus-5-5" });
    expect(JSON.stringify(s)).not.toContain("test-key");
    expect(getProviderStatus(env({ ANTHROPIC_API_KEY: "test-key", ANTHROPIC_MODEL: "claude-haiku-4-5" })).search.model).toBe("claude-haiku-4-5");
    expect(researchModel(env({}))).toBe(DEFAULT_CLAUDE_MODEL);
  });

  it("refuses to build the SDK client without a key (not_configured → Setup needed)", () => {
    let err: unknown;
    try {
      new ClaudeWebResearch({ apiKey: "" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe("not_configured");
    expect(isSetupError(err as ProviderError)).toBe(true);
  });

  it("builds a cached Claude provider from the key, honoring ANTHROPIC_MODEL", () => {
    const a = getResearchProvider(env({ ANTHROPIC_API_KEY: "test-key" }));
    expect(a).toBeInstanceOf(ClaudeWebResearch);
    expect(a?.name).toBe("claude");
    expect((a as ClaudeWebResearch).model).toBe("claude-opus-5-5");
    expect(getResearchProvider(env({ ANTHROPIC_API_KEY: "test-key" }))).toBe(a);
    const haiku = getResearchProvider(env({ ANTHROPIC_API_KEY: "test-key", ANTHROPIC_MODEL: " claude-haiku-4-5 " }));
    expect(haiku).not.toBe(a);
    expect((haiku as ClaudeWebResearch).model).toBe("claude-haiku-4-5");
    expect(haiku?.label).toBe("Claude web search · claude-haiku-4-5");
  });
});

/* ------------------------------------------------------------------ */
/* (f) HTTP error mapping with the SDK's error classes                  */
/* ------------------------------------------------------------------ */

function body(type: string, msg: string, errorCode?: string) {
  return { type: "error", error: { type, message: msg, ...(errorCode ? { details: { error_code: errorCode } } : {}) }, request_id: "req_test" };
}
const H = () => new Headers({ "request-id": "req_test" });

const SDK_ERRORS: { name: string; kind: ProviderError["kind"]; setup: boolean; make: () => unknown }[] = [
  { name: "401 authentication", kind: "auth", setup: true, make: () => new Anthropic.AuthenticationError(401, body("authentication_error", "invalid x-api-key"), undefined, H()) },
  { name: "403 permission", kind: "permission", setup: true, make: () => new Anthropic.PermissionDeniedError(403, body("permission_error", "not allowed"), undefined, H()) },
  { name: "404 model", kind: "permission", setup: true, make: () => new Anthropic.NotFoundError(404, body("not_found_error", "model: claude-opus-5-5"), undefined, H()) },
  {
    name: "400 web search disabled",
    kind: "permission",
    setup: true,
    make: () => new Anthropic.BadRequestError(400, body("invalid_request_error", "Web search is not enabled for this organization."), undefined, H()),
  },
  {
    name: "400 web fetch disabled",
    kind: "permission",
    setup: true,
    make: () => new Anthropic.BadRequestError(400, body("invalid_request_error", "web fetch is disabled"), undefined, H()),
  },
  { name: "402 billing", kind: "permission", setup: true, make: () => new Anthropic.PaymentRequiredError(402, body("billing_error", "billing problem"), undefined, H()) },
  {
    name: "429 spend cap",
    kind: "permission",
    setup: true,
    make: () => new Anthropic.RateLimitError(429, body("rate_limit_error", "spend limit reached", "enforced_spend_limit_reached"), undefined, H()),
  },
  {
    name: "400 other",
    kind: "bad_response",
    setup: false,
    make: () => new Anthropic.BadRequestError(400, body("invalid_request_error", "messages: roles must alternate"), undefined, H()),
  },
  { name: "429 rate limit", kind: "rate_limit", setup: false, make: () => new Anthropic.RateLimitError(429, body("rate_limit_error", "rate limited"), undefined, H()) },
  { name: "529 overloaded", kind: "network", setup: false, make: () => new Anthropic.OverloadedError(529, body("overloaded_error", "Overloaded"), undefined, H()) },
  { name: "500 api error", kind: "network", setup: false, make: () => new Anthropic.InternalServerError(500, body("api_error", "Internal"), undefined, H()) },
  {
    name: "mid-stream overloaded event",
    kind: "network",
    setup: false,
    make: () => new Anthropic.APIError(undefined, body("overloaded_error", "Overloaded"), undefined, H(), "overloaded_error"),
  },
  { name: "connection error", kind: "network", setup: false, make: () => new Anthropic.APIConnectionError({ message: "Connection error." }) },
  { name: "connection timeout", kind: "timeout", setup: false, make: () => new Anthropic.APIConnectionTimeoutError() },
  { name: "aborted", kind: "timeout", setup: false, make: () => new Anthropic.APIUserAbortError() },
  { name: "unknown error", kind: "bad_response", setup: false, make: () => new Error("boom") },
];

describe("SDK error mapping", () => {
  it.each(SDK_ERRORS)("$name → $kind (Setup needed: $setup)", async ({ make, kind, setup }) => {
    const { provider } = scripted([
      () => {
        throw make();
      },
    ]);
    const err = await rejection(provider.research(researchJob()));
    expect(err.kind).toBe(kind);
    expect(isSetupError(err)).toBe(setup);
    expect(err.message).not.toContain("test-key");
    expect(err.message).not.toMatch(/\{"type"/); // readable, not a raw JSON body
  });

  it("explains a disabled web search with where to turn it on", async () => {
    const { provider } = scripted([
      () => {
        throw new Anthropic.BadRequestError(400, body("invalid_request_error", "Web search is not enabled for this organization."), undefined, H());
      },
    ]);
    const err = await rejection(provider.research(researchJob()));
    expect(err.message).toMatch(/Claude Console/);
    expect(err.status).toBe(400);
  });
});

/* ------------------------------------------------------------------ */
/* (g) pause_turn, (h) failure after progress                           */
/* ------------------------------------------------------------------ */

describe("pause_turn continuation", () => {
  const first = () =>
    message(
      [
        thinking(),
        searchUse("s1", "Example Crackers Reno bakery"),
        searchResults("s1", [{ url: LOCATIONS_URL, title: "Locations", page_age: "April 30, 2025" }]),
        // The paused turn may end on a tool call whose result arrives in the continuation.
        searchUse("s2", "Example Crackers co-packer"),
      ],
      { stop_reason: "pause_turn", usage: usage({ input: 100, output: 10, searches: 1 }) },
    );
  const second = () =>
    message(
      [
        searchResults("s2", [{ url: NEWS_URL, title: "Co-packer news", page_age: "March 3, 2026" }]),
        fetchUse("f1", LOCATIONS_URL),
        fetchText("f1", LOCATIONS_URL, { text: LOCATIONS_TEXT, title: "Locations", retrieved_at: "2026-11-18T21:04:00Z" }),
        text("Example Crackers bakes at 1 Test Way.", [charCite(0, ADDRESS_QUOTE, LOCATIONS_TEXT, "Locations")]),
      ],
      { usage: usage({ input: 200, output: 30, searches: 1, fetches: 1 }) },
    );

  it("sends the paused assistant content back unchanged with no extra user message, and merges both requests", async () => {
    const p1 = first();
    const { provider, calls } = scripted([p1, second()]);
    const logs: string[] = [];
    const out = await provider.research(researchJob(), { log: (m) => logs.push(m) });

    expect(calls).toHaveLength(2);
    expect(calls[0].messages).toHaveLength(1);
    expect(calls[1].messages).toHaveLength(2);
    expect(calls[1].messages[0]).toEqual(calls[0].messages[0]);
    expect(calls[1].messages[1]).toEqual({ role: "assistant", content: snapshot(p1.content) });
    // Same tools, system prompt and model on the continuation.
    expect(calls[1].tools).toEqual(calls[0].tools);
    expect(calls[1].system).toBe(calls[0].system);
    expect(calls[1].model).toBe(calls[0].model);

    expect(out.requests).toBe(2);
    expect(out.stopReason).toBe("end_turn");
    expect(out.interruption).toBeNull();
    // The second search's query comes from the first response (its result arrived after the pause).
    expect(out.searches).toEqual([
      { query: "Example Crackers Reno bakery", ok: true, errorCode: null, resultCount: 1 },
      { query: "Example Crackers co-packer", ok: true, errorCode: null, resultCount: 1 },
    ]);
    expect(out.hits.map((h) => [h.url, h.query])).toEqual([
      [LOCATIONS_URL, "Example Crackers Reno bakery"],
      [NEWS_URL, "Example Crackers co-packer"],
    ]);
    expect(out.documents.map((d) => [d.url, d.origin])).toEqual([[LOCATIONS_URL, "fetched"]]);
    expect(out.claims[0].citations[0].url).toBe(LOCATIONS_URL);
    expect(out.usage).toEqual({ inputTokens: 300, outputTokens: 40, webSearchRequests: 2, webFetchRequests: 1 });
    expect(logs.some((l) => /paused/i.test(l))).toBe(true);
  });

  it("stops at the continuation cap with partial results kept and a Retry interruption", async () => {
    let n = 0;
    const paused = () => {
      n++;
      return message([searchUse(`s${n}`, `query ${n}`), searchResults(`s${n}`, [{ url: `https://site${n}.example/`, title: `Site ${n}` }])], {
        stop_reason: "pause_turn",
      });
    };
    const { provider, calls } = scripted([paused, paused, paused], { maxContinuations: 1 });
    const out = await provider.research(researchJob());
    expect(calls).toHaveLength(2);
    expect(out.requests).toBe(2);
    expect(out.stopReason).toBe("pause_turn");
    expect(out.interruption).toBeInstanceOf(ProviderError);
    expect(out.interruption?.kind).toBe("timeout");
    expect(isSetupError(out.interruption!)).toBe(false);
    expect(out.interruption?.message).toMatch(/partial results saved/);
    expect(out.searches.map((s) => s.query)).toEqual(["query 1", "query 2"]);
    expect(out.hits).toHaveLength(2);
    // Each continuation appends one assistant turn; never a user message.
    expect(calls[1].messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("keeps the first request's results when the continuation fails (h)", async () => {
    const { provider, calls } = scripted([
      first(),
      () => {
        throw new Anthropic.OverloadedError(529, body("overloaded_error", "Overloaded"), undefined, H());
      },
    ]);
    const out: WebResearchOutcome = await provider.research(researchJob());
    expect(calls).toHaveLength(2);
    expect(out.requests).toBe(1);
    expect(out.interruption?.kind).toBe("network");
    expect(out.interruption?.message).toMatch(/partial results saved after 1 search/);
    expect(out.searches).toEqual([{ query: "Example Crackers Reno bakery", ok: true, errorCode: null, resultCount: 1 }]);
    expect(out.hits.map((h) => h.url)).toEqual([LOCATIONS_URL]);
  });

  it("still fails when nothing usable was gathered before the error", async () => {
    const { provider } = scripted([
      message([searchUse("s1", "q"), searchError("s1", "unavailable")], { stop_reason: "pause_turn" }),
      () => {
        throw new Anthropic.RateLimitError(429, body("rate_limit_error", "rate limited"), undefined, H());
      },
    ]);
    const err = await rejection(provider.research(researchJob()));
    expect(err.kind).toBe("rate_limit");
  });
});

/* ------------------------------------------------------------------ */
/* (i) refusal                                                          */
/* ------------------------------------------------------------------ */

describe("refusal", () => {
  it("throws refused when Claude declines before any search", async () => {
    const { provider } = scripted([message([], { stop_reason: "refusal", stop_details: refusalDetails("Declined by a classifier.") })]);
    const err = await rejection(provider.research(researchJob()));
    expect(err.kind).toBe("refused");
    expect(err.message).toContain("Declined by a classifier.");
    expect(isSetupError(err)).toBe(false);
  });

  it("keeps searched results when the refusal comes after a search", async () => {
    const { provider } = scripted([
      message([searchUse("s1", "q"), searchResults("s1", [{ url: LOCATIONS_URL, title: "Locations" }])], {
        stop_reason: "refusal",
        stop_details: refusalDetails(null),
      }),
    ]);
    const out = await provider.research(researchJob());
    expect(out.interruption?.kind).toBe("refused");
    expect(out.hits).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* (j) request shape                                                    */
/* ------------------------------------------------------------------ */

describe("request shape", () => {
  const user = { role: "user" as const, content: "task" };

  it("uses the documented defaults for claude-opus-5-5", () => {
    const job = researchJob({ maxSearches: 4, maxFetches: 7, excludeDomains: ["crackers.example", "https://www.crackers.example/about", "localhost", "10.0.0.1"] });
    const req = buildRequest(job, "claude-opus-5-5", [user]);
    expect(req.model).toBe("claude-opus-5-5");
    expect(req.max_tokens).toBe(128000); // streamed, so the full 128K output budget is safe
    expect(req.thinking).toEqual({ type: "adaptive" });
    expect(req.output_config).toEqual({ effort: "high" });
    expect(req.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(req.fallbacks).toBe("default");
    expect(req.system).toBe(RESEARCH_SYSTEM_PROMPT);
    expect(req.messages).toEqual([user]);
    expect(req.tools).toEqual([
      {
        type: "web_search_20260209",
        name: "web_search",
        max_uses: 4,
        allowed_callers: ["direct"],
        blocked_domains: ["crackers.example", "www.crackers.example"],
      },
      {
        type: "web_fetch_20260209",
        name: "web_fetch",
        max_uses: 7,
        allowed_callers: ["direct"],
        citations: { enabled: true },
        max_content_tokens: 25000,
        blocked_domains: ["crackers.example", "www.crackers.example"],
      },
    ]);
  });

  it("localizes searches only when the job has a location", () => {
    const location = { city: "Oakland", region: "California", country: "US", timezone: "America/Los_Angeles" };
    const withLoc = buildRequest(researchJob({ location }), "claude-opus-5-5", [user]);
    expect((withLoc.tools![0] as { user_location?: unknown }).user_location).toEqual({ type: "approximate", ...location });
    expect(withLoc.tools![1]).not.toHaveProperty("user_location");
    const without = buildRequest(researchJob(), "claude-opus-5-5", [user]);
    expect(without.tools![0]).not.toHaveProperty("user_location");
    expect(without.tools![0]).not.toHaveProperty("blocked_domains");
  });

  it("uses the basic tool versions and no fallbacks, adaptive thinking or effort for claude-haiku-4-5", () => {
    const req = buildRequest(researchJob({ maxSearches: 3, maxFetches: 2 }), "claude-haiku-4-5", [user]);
    expect(req.tools!.map((t) => (t as { type: string }).type)).toEqual(["web_search_20250305", "web_fetch_20250910"]);
    expect(req.max_tokens).toBe(64000); // older models top out lower
    expect(req.tools![0]).toMatchObject({ max_uses: 3 });
    expect(req.tools![1]).toMatchObject({ max_uses: 2, citations: { enabled: true } });
    expect(req).not.toHaveProperty("fallbacks");
    expect(req).not.toHaveProperty("betas");
    expect(req).not.toHaveProperty("thinking");
    expect(req).not.toHaveProperty("output_config");
  });

  it("keeps the system prompt stable: no dates, nothing job-specific", () => {
    expect(RESEARCH_SYSTEM_PROMPT).not.toMatch(/\b(19|20)\d{2}\b/);
    expect(RESEARCH_SYSTEM_PROMPT).not.toMatch(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/);
    expect(RESEARCH_SYSTEM_PROMPT).not.toMatch(/\btoday\b|\bcurrent date\b/i);
    const a = buildRequest(researchJob({ task: "Job A" }), "claude-opus-5-5", [user]);
    const b = buildRequest(researchJob({ task: "Job B", kind: "discovery" }), "claude-opus-5-5", [user]);
    expect(a.system).toBe(b.system);
  });

  it("puts the task, seed URLs (fetchable only when they appear in a user message) and queries in the first user message", async () => {
    const { provider, calls } = scripted([citedSearchMessage()]);
    await provider.research(researchJob({ seedUrls: [LOCATIONS_URL, FILING_URL], excludeDomains: ["ref.example"] }));
    const content = calls[0].messages[0].content as string;
    expect(calls[0].messages[0].role).toBe("user");
    expect(content).toContain("Example Crackers");
    expect(content).toContain(LOCATIONS_URL);
    expect(content).toContain(FILING_URL);
    expect(content).toContain("Example Crackers case packing");
    expect(content).toContain("ref.example");
    expect(calls[0].model).toBe(DEFAULT_CLAUDE_MODEL);
  });

  it("keeps only plain hostnames in blocked_domains", () => {
    expect(blockedDomains(["Example.COM", "http://a.example/path?q=1", "b.example:8443", "localhost", "192.168.1.1", ".c.example.", "example.com"])).toEqual([
      "example.com",
      "a.example",
      "b.example",
      "c.example",
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* (k) PDF page citations and quote verification                        */
/* ------------------------------------------------------------------ */

describe("citation attribution", () => {
  const FILING_QUOTE = "Example Crackers will expand its Reno bakery and packaging operations.";
  const FILING_QUOTE_2 = "The expansion adds two case packing lines.";
  const PALLET_QUOTE = "Plant manager: Jordan Example.";

  it("turns PDF page citations into the PDF's text and verifies char quotes against the fetched text", async () => {
    const { provider } = scripted([
      message([
        searchUse("s1", "Example Crackers state filing"),
        searchResults("s1", [
          { url: FILING_URL, title: "Expansion filing", page_age: "October 5, 2025" },
          { url: LOCATIONS_URL, title: "Locations" },
        ]),
        fetchUse("f1", FILING_URL),
        fetchPdf("f1", FILING_URL, { title: "Expansion filing", retrieved_at: "2026-11-18T21:00:00Z" }), // document 0
        fetchUse("f2", LOCATIONS_URL),
        fetchText("f2", LOCATIONS_URL, { text: LOCATIONS_TEXT, title: "Locations | Example Crackers", retrieved_at: "2026-11-18T21:01:00Z" }), // document 1
        text("The filing describes an expansion.", [pageCite(0, FILING_QUOTE, 2, "Expansion filing"), pageCite(0, FILING_QUOTE_2, 3, "Expansion filing")]),
        // Correct index.
        text("The bakery case packs crackers.", [charCite(1, ADDRESS_QUOTE, LOCATIONS_TEXT, "Locations | Example Crackers")]),
        // Wrong index (points at the PDF): re-attributed to the text document that contains the quote.
        text("A plant manager is listed.", [charCite(0, PALLET_QUOTE, LOCATIONS_TEXT, "Expansion filing")]),
        // A quote no fetched document contains: kept as a note without a source, never added to a document.
        text("An invented claim.", [charCite(1, "Example Crackers operates a plant in Alameda, CA.", undefined, "Locations | Example Crackers")]),
      ]),
    ]);
    const out = await provider.research(researchJob());

    const pdf = out.documents.find((d) => d.url === FILING_URL)!;
    expect(pdf).toEqual({
      url: FILING_URL,
      finalUrl: FILING_URL,
      title: "Expansion filing",
      text: `${FILING_QUOTE}\n\n${FILING_QUOTE_2}`,
      contentType: "application/pdf",
      fetchedAt: "2026-11-18T21:00:00Z",
      publishedAt: "2025-10-05",
      origin: "cited",
    });
    const page = out.documents.find((d) => d.url === LOCATIONS_URL)!;
    expect(page.text).toBe(LOCATIONS_TEXT);
    expect(page.origin).toBe("fetched");
    expect(out.documents).toHaveLength(2);
    expect(out.documents.some((d) => d.text.includes("Alameda"))).toBe(false);

    const [filing, bakery, manager, invented] = out.claims;
    expect(filing.citations.map((c) => [c.url, c.kind])).toEqual([
      [FILING_URL, "page_location"],
      [FILING_URL, "page_location"],
    ]);
    expect(bakery.citations[0]).toEqual({ url: LOCATIONS_URL, title: "Locations | Example Crackers", citedText: ADDRESS_QUOTE, kind: "char_location" });
    expect(manager.citations[0]).toMatchObject({ url: LOCATIONS_URL, title: "Locations | Example Crackers", citedText: PALLET_QUOTE });
    expect(invented.citations[0]).toEqual({ url: null, title: null, citedText: "Example Crackers operates a plant in Alameda, CA.", kind: "char_location" });
  });

  it("does not attach a web search quote from one URL to another URL's document", async () => {
    const { provider } = scripted([
      message([
        searchUse("s1", "q"),
        searchResults("s1", [
          { url: LOCATIONS_URL, title: "Locations" },
          { url: NEWS_URL, title: "News" },
        ]),
        fetchUse("f1", LOCATIONS_URL),
        fetchText("f1", LOCATIONS_URL, { text: LOCATIONS_TEXT, title: "Locations" }),
        text("News says the plant palletizes.", [webCite(NEWS_URL, "News", NEWS_QUOTE)]),
      ]),
    ]);
    const out = await provider.research(researchJob());
    expect(out.documents.find((d) => d.url === LOCATIONS_URL)!.text).toBe(LOCATIONS_TEXT);
    expect(out.documents.find((d) => d.url === NEWS_URL)!.text).toBe(NEWS_QUOTE);
    // A fetched document without a retrieved_at falls back to the research time.
    expect(Date.parse(out.documents.find((d) => d.url === LOCATIONS_URL)!.fetchedAt)).not.toBeNaN();
  });
});

/* ------------------------------------------------------------------ */
/* (l) truncated turns: max_tokens / model_context_window_exceeded      */
/* ------------------------------------------------------------------ */

describe("a research turn cut off before it finished", () => {
  const truncated = (stop_reason: "max_tokens" | "model_context_window_exceeded") =>
    message(
      [
        thinking(),
        searchUse("s1", "Example Crackers Reno bakery"),
        searchResults("s1", [{ url: LOCATIONS_URL, title: "Locations" }]),
        fetchUse("f1", LOCATIONS_URL),
        fetchText("f1", LOCATIONS_URL, { text: LOCATIONS_TEXT, title: "Locations" }),
        // Claude meant to keep searching and reading; the output limit covers the whole server-tool loop.
        searchUse("s2", "Example Crackers co-packer"),
      ],
      { stop_reason },
    );

  it.each(["max_tokens", "model_context_window_exceeded"] as const)(
    "%s after a successful search is a Retry interruption with the gathered results kept, not a finished pass",
    async (stop) => {
      const logs: string[] = [];
      const { provider, calls } = scripted([truncated(stop)]);
      const out = await provider.research(researchJob(), { log: (m) => logs.push(m) });
      expect(calls).toHaveLength(1); // a truncated turn cannot be resumed with a prefill on current models
      expect(out.stopReason).toBe(stop);
      expect(out.interruption).toBeInstanceOf(ProviderError);
      expect(out.interruption?.kind).toBe("timeout");
      expect(isSetupError(out.interruption!)).toBe(false);
      expect(out.interruption?.message).toBe(`Claude's research turn was cut off before it finished (${stop}) — partial results saved after 1 search`);
      // What was gathered is kept.
      expect(out.searches).toEqual([{ query: "Example Crackers Reno bakery", ok: true, errorCode: null, resultCount: 1 }]);
      expect(out.documents.map((d) => [d.url, d.origin])).toEqual([[LOCATIONS_URL, "fetched"]]);
      expect(logs.some((l) => l.includes(stop))).toBe(true);
    },
  );

  it("a turn cut off before any successful search fails as a Retry (never no_search, never Setup needed)", async () => {
    const { provider } = scripted([message([thinking(), searchUse("s1", "q")], { stop_reason: "max_tokens" })]);
    const err = await rejection(provider.research(researchJob()));
    expect(err.kind).toBe("timeout");
    expect(isSetupError(err)).toBe(false);
    expect(err.message).toBe("Claude's research turn was cut off before it finished (max_tokens) — retry");
  });

  it("a truncated continuation keeps the results of every request", async () => {
    const { provider, calls } = scripted([
      message([searchUse("s1", "q1"), searchResults("s1", [{ url: LOCATIONS_URL, title: "Locations" }])], { stop_reason: "pause_turn" }),
      message([searchUse("s2", "q2"), searchResults("s2", [{ url: NEWS_URL, title: "News" }])], { stop_reason: "model_context_window_exceeded" }),
    ]);
    const out = await provider.research(researchJob());
    expect(calls).toHaveLength(2);
    expect(out.requests).toBe(2);
    expect(out.interruption?.message).toMatch(/cut off .*model_context_window_exceeded.*partial results saved after 2 searches/);
    expect(out.hits.map((h) => h.url)).toEqual([LOCATIONS_URL, NEWS_URL]);
  });
});

/* ------------------------------------------------------------------ */
/* (m) pause_turn after a mid-output refusal fallback                   */
/* ------------------------------------------------------------------ */

function fallbackBlock(): BetaMessage["content"][number] {
  return { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-5" }, trigger: { type: "refusal", category: "cyber" } };
}

describe("continuing a paused turn after a mid-output fallback", () => {
  it("leaves out the declined model's thinking and unpaired tool calls before the final fallback block, keeping the block in place", async () => {
    const paused = message(
      [
        thinking(), // declined model: omitted
        text("Looking for the operator's pages."), // text before the boundary: kept
        searchUse("s1", "Example Crackers Reno bakery"), // paired: kept
        searchResults("s1", [{ url: LOCATIONS_URL, title: "Locations" }]),
        searchUse("s_unpaired", "never answered"), // no result anywhere in the turn: omitted
        { type: "redacted_thinking", data: "redacted-test" }, // omitted
        fallbackBlock(),
        thinking(), // fallback model: kept
        text("Continuing on the fallback model."),
        searchUse("s2", "Example Crackers co-packer"), // after the boundary: kept even though its result comes later
      ],
      { stop_reason: "pause_turn" },
    );
    const done = message([searchResults("s2", [{ url: NEWS_URL, title: "News" }]), text("Done.")]);
    const { provider, calls } = scripted([paused, done]);
    const out = await provider.research(researchJob());

    expect(calls).toHaveLength(2);
    const echoed = calls[1].messages[1];
    expect(echoed.role).toBe("assistant");
    const types = (echoed.content as { type: string }[]).map((b) => b.type);
    expect(types).toEqual(["text", "server_tool_use", "web_search_tool_result", "fallback", "thinking", "text", "server_tool_use"]);
    const kept = snapshot(paused.content);
    expect(echoed.content).toEqual([kept[1], kept[2], kept[3], kept[6], kept[7], kept[8], kept[9]]);
    expect(out.interruption).toBeNull();
    expect(out.searches.filter((s) => s.ok).map((s) => s.query)).toEqual(["Example Crackers Reno bakery", "Example Crackers co-packer"]);
  });

  it("applies the rule across the whole turn: a later fallback boundary drops earlier pre-boundary thinking too", () => {
    const r1 = message([thinking(), searchUse("a", "q"), searchResults("a", []), text("one")], { stop_reason: "pause_turn" }).content;
    const r2 = message([thinking(), fallbackBlock(), thinking(), text("two")], { stop_reason: "pause_turn" }).content;
    const msgs = pausedTurnMessages([r1, r2]);
    expect(msgs.map((m) => (m.content as { type: string }[]).map((b) => b.type))).toEqual([
      ["server_tool_use", "web_search_tool_result", "text"],
      ["fallback", "thinking", "text"],
    ]);
    // Without a fallback block the paused content goes back unchanged.
    expect(pausedTurnMessages([r1])).toEqual([{ role: "assistant", content: r1 }]);
  });
});

/* ------------------------------------------------------------------ */
/* (n) the run's soft deadline                                          */
/* ------------------------------------------------------------------ */

describe("soft deadline (deadlineAt)", () => {
  const paused = () =>
    message([searchUse("s1", "Example Crackers Reno bakery"), searchResults("s1", [{ url: LOCATIONS_URL, title: "Locations" }])], { stop_reason: "pause_turn" });

  it("starts no continuation too close to the deadline and returns the partial results (Retry)", async () => {
    const { provider, calls } = scripted([paused, paused]); // default: no continuation starts with < 60 s left
    const out = await provider.research(researchJob(), { deadlineAt: Date.now() + 30_000 });
    expect(calls).toHaveLength(1);
    expect(out.requests).toBe(1);
    expect(out.interruption?.kind).toBe("timeout");
    expect(isSetupError(out.interruption!)).toBe(false);
    expect(out.interruption?.message).toBe("Time limit reached before Claude finished researching — partial results saved after 1 search");
    expect(out.hits.map((h) => h.url)).toEqual([LOCATIONS_URL]);
  });

  it("cuts an in-flight request at the deadline and keeps the earlier request's results", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const caller = new AbortController();
    const send: ClaudeSend = (_params, opts) => {
      signals.push(opts.signal);
      if (signals.length === 1) return Promise.resolve(paused());
      // A slow continuation: settles only when its signal aborts (as the SDK does).
      return new Promise((_resolve, reject) => opts.signal?.addEventListener("abort", () => reject(new Anthropic.APIUserAbortError())));
    };
    const provider = new ClaudeWebResearch({ apiKey: "test-key", send, minRequestMs: 0 });
    const started = Date.now();
    const out = await provider.research(researchJob(), { signal: caller.signal, deadlineAt: Date.now() + 80 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(true);
    expect(caller.signal.aborted).toBe(false); // the run's own (hard) signal is untouched
    expect(out.requests).toBe(1);
    expect(out.interruption?.kind).toBe("timeout");
    expect(out.interruption?.message).toBe("Time limit reached before Claude finished researching — partial results saved after 1 search");
    expect(out.searches.map((s) => s.query)).toEqual(["Example Crackers Reno bakery"]);
  });

  it("the caller's own abort keeps its usual meaning", async () => {
    const caller = new AbortController();
    const send: ClaudeSend = (_params, opts) =>
      new Promise((_resolve, reject) => opts.signal?.addEventListener("abort", () => reject(new Anthropic.APIUserAbortError())));
    const provider = new ClaudeWebResearch({ apiKey: "test-key", send, minRequestMs: 0 });
    setTimeout(() => caller.abort(), 20);
    const err = await rejection(provider.research(researchJob(), { signal: caller.signal, deadlineAt: Date.now() + 60_000 }));
    expect(err.kind).toBe("timeout");
    expect(err.message).toBe("Research stopped before Claude finished (time limit reached)");
  });

  it("sends nothing once the deadline has passed", async () => {
    const send = vi.fn<ClaudeSend>(async () => paused());
    const provider = new ClaudeWebResearch({ apiKey: "test-key", send });
    const err = await rejection(provider.research(researchJob(), { deadlineAt: Date.now() - 1 }));
    expect(send).not.toHaveBeenCalled();
    expect(err.kind).toBe("timeout");
    expect(isSetupError(err)).toBe(false);
  });

  it("without a deadline the caller's signal is passed through unchanged", async () => {
    const caller = new AbortController();
    const seen: (AbortSignal | undefined)[] = [];
    const provider = new ClaudeWebResearch({
      apiKey: "test-key",
      send: async (_p, opts) => {
        seen.push(opts.signal);
        return citedSearchMessage();
      },
    });
    await provider.research(researchJob(), { signal: caller.signal });
    expect(seen).toEqual([caller.signal]);
  });
});

/* ------------------------------------------------------------------ */
/* (o) errors that did not come from the API never echo the key         */
/* ------------------------------------------------------------------ */

describe("key redaction in non-API errors", () => {
  const KEY = "sk-ant-api03-SECRETPART1\nSECRETPART2";

  it("removes every piece of the configured key, Bearer tokens and sk-ant keys from the text", () => {
    const headerError = new TypeError(`Headers.append: "Bearer ${KEY}" is an invalid header value.`);
    const err = toProviderError(headerError, "claude-opus-5-5", KEY);
    expect(err.kind).toBe("bad_response");
    expect(err.message).not.toContain("SECRETPART1");
    expect(err.message).not.toContain("SECRETPART2");
    expect(err.message).not.toContain("sk-ant");
    expect(err.message).toContain("is an invalid header value");
    // Without the configured key, the header value and key shapes are still removed.
    const anon = toProviderError(headerError, "claude-opus-5-5");
    expect(anon.message).not.toMatch(/SECRETPART|sk-ant/);
    expect(redactSecrets("authorization: Bearer abc.def-ghi then sk-ant-admin01-XYZ")).not.toMatch(/abc\.def|XYZ/);
    expect(redactSecrets("x-api-key=plainsecretvalue")).not.toContain("plainsecretvalue");
    // A fragment of the key quoted anywhere else.
    expect(redactSecrets("failed near SECRETPART2 in header", KEY)).toBe("failed near [redacted] in header");
  });

  it("an injected sender's non-API error is redacted with the provider's own key, which never sits on the provider object", async () => {
    const provider = new ClaudeWebResearch({
      apiKey: KEY,
      send: async () => {
        throw new Error(`could not use key ${KEY}`);
      },
    });
    expect(JSON.stringify(provider)).not.toContain("SECRETPART");
    const err = await rejection(provider.research(researchJob()));
    expect(err.message).not.toMatch(/SECRETPART|sk-ant/);
    expect(err.stack ?? "").not.toMatch(/SECRETPART|sk-ant/);
  });
});
