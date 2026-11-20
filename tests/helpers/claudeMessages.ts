/**
 * Canned Claude Messages API responses (beta Messages, hosted web search + web fetch) shaped like the official docs:
 * agents-and-tools/tool-use/web-search-tool, web-fetch-tool, build-with-claude/citations and handling-stop-reasons.
 * Test data only: every URL is on an example domain and every fact is invented.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { WebResearchJob } from "@/lib/research/types";

export type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
export type BetaContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
export type BetaTextCitation = Anthropic.Beta.Messages.BetaTextCitation;
export type BetaUsage = Anthropic.Beta.Messages.BetaUsage;
export type BetaStopReason = Anthropic.Beta.Messages.BetaStopReason;
export type BetaRefusalStopDetails = Anthropic.Beta.Messages.BetaRefusalStopDetails;
export type ClaudeParams = import("@/lib/research/claude").ClaudeStreamParams;

export const TEST_MODEL = "claude-opus-5-5";

export function usage(u: { input?: number; output?: number; cacheCreate?: number; cacheRead?: number; searches?: number; fetches?: number } = {}): BetaUsage {
  return {
    cache_creation: null,
    cache_creation_input_tokens: u.cacheCreate ?? null,
    cache_read_input_tokens: u.cacheRead ?? null,
    fallback_credit: null,
    inference_geo: null,
    input_tokens: u.input ?? 0,
    iterations: null,
    output_tokens: u.output ?? 0,
    output_tokens_details: null,
    server_tool_use: u.searches != null || u.fetches != null ? { web_search_requests: u.searches ?? 0, web_fetch_requests: u.fetches ?? 0 } : null,
    service_tier: "standard",
    speed: null,
  };
}

let msgSeq = 0;

export function message(
  content: BetaContentBlock[],
  opts: { stop_reason?: BetaStopReason | null; usage?: BetaUsage; stop_details?: BetaRefusalStopDetails | null; model?: string; id?: string } = {},
): BetaMessage {
  return {
    id: opts.id ?? `msg_test_${++msgSeq}`,
    type: "message",
    role: "assistant",
    model: opts.model ?? TEST_MODEL,
    container: null,
    context_management: null,
    diagnostics: null,
    content,
    stop_reason: opts.stop_reason === undefined ? "end_turn" : opts.stop_reason,
    stop_sequence: null,
    stop_details: opts.stop_details ?? null,
    usage: opts.usage ?? usage({ input: 10, output: 5 }),
  };
}

export function refusalDetails(explanation: string | null = "This request was declined by a safety classifier."): BetaRefusalStopDetails {
  return { type: "refusal", category: "cyber", explanation, fallback_credit_token: null, fallback_has_prefill_claim: null, recommended_model: null };
}

/* ---------------- Content blocks ---------------- */

export function thinking(): BetaContentBlock {
  // Opus 5.5 omits the thinking text by default; the signature must be sent back unchanged.
  return { type: "thinking", thinking: "", signature: "sig-test-thinking" };
}

export function text(t: string, citations: BetaTextCitation[] | null = null): BetaContentBlock {
  return { type: "text", text: t, citations };
}

export function searchUse(id: string, query: string): BetaContentBlock {
  return { type: "server_tool_use", id, name: "web_search", input: { query }, caller: { type: "direct" } };
}

export function fetchUse(id: string, url: string): BetaContentBlock {
  return { type: "server_tool_use", id, name: "web_fetch", input: { url }, caller: { type: "direct" } };
}

export interface CannedResult {
  url: string;
  title: string;
  page_age?: string | null;
}

export function searchResults(toolUseId: string, results: CannedResult[]): BetaContentBlock {
  return {
    type: "web_search_tool_result",
    tool_use_id: toolUseId,
    caller: { type: "direct" },
    content: results.map((r, i) => ({
      type: "web_search_result" as const,
      url: r.url,
      title: r.title,
      page_age: r.page_age ?? null,
      encrypted_content: `enc-test-${toolUseId}-${i}`,
    })),
  };
}

export type SearchErrorCode = Anthropic.Beta.Messages.BetaWebSearchToolResultErrorCode;
export type FetchErrorCode = Anthropic.Beta.Messages.BetaWebFetchToolResultErrorCode;

/** A tool error inside an HTTP 200 response: `content` is a single error object, not a list. */
export function searchError(toolUseId: string, code: SearchErrorCode): BetaContentBlock {
  return { type: "web_search_tool_result", tool_use_id: toolUseId, caller: { type: "direct" }, content: { type: "web_search_tool_result_error", error_code: code } };
}

export function fetchText(toolUseId: string, url: string, doc: { text: string; title?: string | null; retrieved_at?: string | null }): BetaContentBlock {
  return {
    type: "web_fetch_tool_result",
    tool_use_id: toolUseId,
    caller: { type: "direct" },
    content: {
      type: "web_fetch_result",
      url,
      content: { type: "document", source: { type: "text", media_type: "text/plain", data: doc.text }, title: doc.title ?? null, citations: { enabled: true } },
      retrieved_at: doc.retrieved_at ?? null,
    },
  };
}

/** A fetched PDF: the API returns base64 data, so there is no text to read back (only cited passages). */
export function fetchPdf(toolUseId: string, url: string, doc: { title?: string | null; retrieved_at?: string | null } = {}): BetaContentBlock {
  return {
    type: "web_fetch_tool_result",
    tool_use_id: toolUseId,
    caller: { type: "direct" },
    content: {
      type: "web_fetch_result",
      url,
      content: { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0xLjQKJcOkw7zDtsOfCjIgMCBvYmo=" }, title: doc.title ?? null, citations: { enabled: true } },
      retrieved_at: doc.retrieved_at ?? null,
    },
  };
}

export function fetchError(toolUseId: string, code: FetchErrorCode): BetaContentBlock {
  return { type: "web_fetch_tool_result", tool_use_id: toolUseId, caller: { type: "direct" }, content: { type: "web_fetch_tool_result_error", error_code: code } };
}

/* ---------------- Citations ---------------- */

export function webCite(url: string, title: string | null, citedText: string): BetaTextCitation {
  return { type: "web_search_result_location", url, title, cited_text: citedText, encrypted_index: `enc-idx-${url.length}` };
}

/** char_location over a fetched text document; indices computed from `source` when it contains the quote. */
export function charCite(documentIndex: number, citedText: string, source?: string, title: string | null = null): BetaTextCitation {
  const start = source ? Math.max(0, source.indexOf(citedText)) : 0;
  return {
    type: "char_location",
    document_index: documentIndex,
    document_title: title,
    start_char_index: start,
    end_char_index: start + citedText.length,
    cited_text: citedText,
    file_id: null,
  };
}

export function pageCite(documentIndex: number, citedText: string, startPage: number, title: string | null = null): BetaTextCitation {
  return {
    type: "page_location",
    document_index: documentIndex,
    document_title: title,
    start_page_number: startPage,
    end_page_number: startPage + 1,
    cited_text: citedText,
    file_id: null,
  };
}

/* ---------------- Jobs ---------------- */

export function researchJob(over: Partial<WebResearchJob> = {}): WebResearchJob {
  return {
    kind: "company",
    task: "Research “Example Crackers” (test data). Answer: what does this company actually do at its facilities?",
    queries: ["Example Crackers bakery address", "Example Crackers case packing"],
    seedUrls: ["https://crackers.example/locations"],
    excludeDomains: [],
    location: null,
    maxSearches: 6,
    maxFetches: 8,
    ...over,
  };
}

/** Deep copy of what a request carried at send time (the research loop keeps appending to its own arrays). */
export function snapshot<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
