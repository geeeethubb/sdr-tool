# Anthropic Claude web search and web fetch — facts the app relies on

Live research uses Anthropic's Claude Messages API with the hosted **web search** and **web fetch** server tools,
through the official TypeScript SDK (`@anthropic-ai/sdk` 1.10). Code: `src/lib/research/claude.ts` (request, pause_turn
loop, response parsing, error mapping). Each fact below is from the official documentation (read 2026-11-19); when
the docs change, re-check the code paths named under it.

Docs used:
[Web search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) ·
[Web fetch tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool) ·
[Citations](https://platform.claude.com/docs/en/build-with-claude/citations) ·
[Stop reasons and fallback](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons)

## Request

| Fact | Source | Used in |
|---|---|---|
| Web search is a server tool: add `{type, name: "web_search"}` to `tools`; the API runs the searches inside the request and returns the results in the response (no client `tool_result`). Same for `web_fetch`. | [How web search works](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#how-web-search-works) · [How web fetch works](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#how-web-fetch-works) | `tools()` |
| `web_search_20260209` / `web_fetch_20260209` add dynamic filtering and need Claude 4.6 or later models; `web_search_20250305` / `web_fetch_20250910` are the basic versions for older models. | [Web search versions](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#dynamic-filtering) · [Web fetch](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool) | `modelCapabilities()`, `tools()` |
| On `_20260209` and later, `allowed_callers` defaults to `["code_execution_20260120"]` (dynamic filtering). `allowed_callers: ["direct"]` calls the tool directly, without dynamic filtering. Results of direct calls are always returned in full. The app calls both tools directly so every search result and fetched document reaches the response and each cited quote can be checked against the exact source text. | [Dynamic filtering](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#dynamic-filtering) · [Response inclusion](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#response-inclusion) | `tools()` |
| `max_uses` limits searches (or fetches) in one **turn**. Failed calls count. Going over returns a `max_uses_exceeded` error result. A turn can span several requests: continuations after `pause_turn` count against the same limit. Web fetch has no default limit. | [Web search max uses](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#max-uses) · [Web fetch max uses](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#max-uses) | `WebResearchJob.maxSearches` / `maxFetches` |
| `allowed_domains` or `blocked_domains`, not both (both → 400). Entries are bare domains without a scheme. | [Domain filtering](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#domain-filtering) | `blockedDomains()` (reference company's own domains in discovery) |
| `user_location`: `type: "approximate"` plus at least one of `city`, `region`, `country` (ISO 3166-1 alpha-2), `timezone` (IANA). | [Localization](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#localization) | discovery jobs (East Bay) |
| Web fetch citations are off by default; `citations: {enabled: true}` lets Claude cite passages of fetched documents. Web search citations are always on. | [Web fetch citations](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#citations) | `tools()` |
| `max_content_tokens` truncates fetched **text** content; it does not apply to PDFs. A PDF over the page/size limits returns `content_too_large`. | [Content limits](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#content-limits) | `maxFetchContentTokens` |
| Web fetch only fetches URLs that already appeared in the conversation: user messages, client tool results, earlier search or fetch results — not URLs only in Claude's output or only in the system prompt (`url_not_in_prior_context`). Seed URLs (operator pages, filings) therefore go in the **user message**. | [URL validation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#url-validation) | `userPrompt()` |
| Web fetch does not render JavaScript-only sites. | [How web fetch works](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#how-web-fetch-works) | a site Claude can't read stays unverified |
| An organization admin can turn web search or web fetch off in the [Claude Console → Settings → Capabilities](https://platform.claude.com/settings/capabilities). A request that includes a disabled tool fails with HTTP 400 `invalid_request_error` saying the tool is not enabled — not an in-band error. | [How to use web search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#how-to-use-web-search) · [How to use web fetch](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#how-to-use-web-fetch) | `toProviderError()` → **Setup needed** |

## Response

| Fact | Source | Used in |
|---|---|---|
| A search appears as a `server_tool_use` block (`name: "web_search"`, `input.query`) followed by a `web_search_tool_result` with the same `tool_use_id`. | [Response](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#response) | `ResearchCollector` |
| A successful search's `content` is a **list** of `web_search_result` (`url`, `title`, `page_age` — when the site was last updated, `encrypted_content`). A search that matches nothing returns an empty list, which is still a success. | [Search results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#search-results) · [Errors](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#errors) | evidence that a search executed; `page_age` → source date |
| Tool errors arrive inside an **HTTP 200** response: `content` is a single object `{type: "web_search_tool_result_error", error_code}` instead of a list. Codes: `too_many_requests`, `invalid_tool_input`, `max_uses_exceeded`, `query_too_long`, `request_too_large`, `unavailable`. A failed search is not billed. | [Errors](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#errors) · [Usage and pricing](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#usage-and-pricing) | a run with no successful search shows **Retry** |
| Web search citations are `web_search_result_location` with `url`, `title`, `encrypted_index` and `cited_text` (up to 150 characters). | [Citations](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#citations) | cited passages of sources that were not fetched |
| A fetch is a `web_fetch_tool_result` whose `content` is `{type: "web_fetch_result", url, content: document, retrieved_at}`. The document's `source` is `{type: "text", media_type: "text/plain", data}` for pages and `{type: "base64", media_type: "application/pdf", data}` for PDFs. | [Response](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#response) · [Fetch results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#fetch-results) | verbatim documents for extraction; `retrieved_at` → retrieval date |
| Web fetch results may come from Anthropic's cache, so content may not be the latest version (`use_cache: false` needs `web_fetch_20260309` or later). | [Fetch results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#fetch-results) | the retrieval date shown is `retrieved_at` |
| Fetch errors also arrive in HTTP 200: `{type: "web_fetch_tool_result_error", error_code}` with `invalid_tool_input`, `url_too_long`, `url_not_allowed`, `url_not_in_prior_context`, `url_not_accessible`, `too_many_requests`, `unsupported_content_type`, `content_too_large`, `max_uses_exceeded`, `unavailable`. Claude continues the turn. | [Web fetch errors](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#errors) | recorded per URL; the claim stays unverified |
| Citations to fetched documents: `char_location` (plain text: 0-indexed character range, exclusive end) or `page_location` (PDF: 1-indexed pages, exclusive end), each with `document_index` and `cited_text`. Document indices count every document block in the request, across all messages. `cited_text` does not count toward tokens. | [Citations](https://platform.claude.com/docs/en/build-with-claude/citations) | `docForCitation()` checks the quote against the document text |
| `usage.server_tool_use.web_search_requests` / `web_fetch_requests` count the tool calls of the response. | [Usage and pricing](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#usage-and-pricing) | run log / live verification |
| When outputs are shown to end users, citations to the original source must be included. | [Citations note](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#citations) | every factual line in the UI shows its source link |

## Stop reasons, continuation, errors

| Fact | Source | Used in |
|---|---|---|
| `pause_turn`: the server-side tool loop reached its iteration limit (default 10 per request). To continue, add the response `content` unchanged as an `assistant` message (including any `server_tool_use` without a result), send the same `tools`, and add **no** user message after it. | [pause_turn](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons#pause-turn) · [Retry logic for pause_turn](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons#implement-retry-logic-for-pause-turn) | `ClaudeWebResearch.research()` (continuation cap per job) |
| Search results must be sent back exactly as received, including `encrypted_content`; a missing or modified value fails with a 400. | [Search results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#search-results) | continuations resend `content` untouched |
| `refusal`: Claude declined; returned as a normal HTTP 200 with `stop_details` (null for every other stop reason). Some models can retry on a fallback model server-side. | [refusal](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons#refusal) · [Refusals and fallback](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback) | **Retry**; partial results kept |
| Stop reasons are successful responses; errors are HTTP 4xx/5xx. | [Stop reasons versus errors](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons#stop-reasons-versus-errors) | `toProviderError()`: 401/403/404/400-not-enabled → **Setup needed**; 429/5xx/network/timeout → **Retry** |
| With streaming, search and fetch results arrive as content blocks of the stream (with a pause while the tool runs). | [Streaming](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#streaming) | the SDK's `stream(...).finalMessage()` |

## Cost

Web search: **$10 per 1,000 searches** plus standard token costs; search results count as input tokens; each search
counts once regardless of result count; failed searches are not billed
([web search pricing](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#usage-and-pricing)).
Web fetch: no charge beyond the tokens of fetched content
([web fetch pricing](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#usage-and-pricing)).
Model token prices: [pricing](https://platform.claude.com/docs/en/about-claude/pricing).
