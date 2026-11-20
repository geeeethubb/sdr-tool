/**
 * Encodes a canned beta Message as the Server-Sent Events body POST /v1/messages returns with `stream: true`
 * (build-with-claude/streaming, web-search-tool#streaming, web-fetch-tool#streaming, citations#streaming-support):
 *
 *   message_start (empty content, stop_reason null)
 *   per block: content_block_start → deltas → content_block_stop
 *     text             → text_delta (+ one citations_delta per citation)
 *     thinking         → thinking_delta + signature_delta
 *     server_tool_use  → input_json_delta (the query / URL, streamed in two chunks)
 *     *_tool_result and anything else → the full block in content_block_start
 *   message_delta {stop_reason, stop_details, usage} → message_stop
 *
 * Feeding this to the official SDK's stream accumulator must reproduce the canned message exactly.
 */
import type { BetaContentBlock, BetaMessage } from "./claudeMessages";

type Event = { type: string } & Record<string, unknown>;

function sse(event: Event): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function blockEvents(block: BetaContentBlock, index: number): Event[] {
  const out: Event[] = [];
  switch (block.type) {
    case "text": {
      out.push({ type: "content_block_start", index, content_block: { type: "text", text: "", citations: null } });
      for (const citation of block.citations ?? []) out.push({ type: "content_block_delta", index, delta: { type: "citations_delta", citation } });
      if (block.text) out.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
      break;
    }
    case "thinking": {
      out.push({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      if (block.thinking) out.push({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: block.thinking } });
      out.push({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: block.signature } });
      break;
    }
    case "server_tool_use": {
      const { input, ...rest } = block;
      out.push({ type: "content_block_start", index, content_block: { ...rest, input: {} } });
      const json = JSON.stringify(input ?? {});
      const mid = Math.floor(json.length / 2);
      for (const partial_json of [json.slice(0, mid), json.slice(mid)]) {
        if (partial_json) out.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json } });
      }
      break;
    }
    default:
      // Tool results (web_search_tool_result, web_fetch_tool_result) and other blocks arrive whole.
      out.push({ type: "content_block_start", index, content_block: block });
  }
  out.push({ type: "content_block_stop", index });
  return out;
}

export function messageToEvents(message: BetaMessage): Event[] {
  const { usage } = message;
  const events: Event[] = [
    {
      type: "message_start",
      message: { ...message, content: [], stop_reason: null, stop_sequence: null, stop_details: null, usage: { ...usage, output_tokens: 0 } },
    },
  ];
  message.content.forEach((block, i) => events.push(...blockEvents(block, i)));
  events.push({
    type: "message_delta",
    delta: { stop_reason: message.stop_reason, stop_sequence: message.stop_sequence, stop_details: message.stop_details, container: null },
    usage: {
      output_tokens: usage.output_tokens,
      input_tokens: usage.input_tokens,
      cache_creation_input_tokens: usage.cache_creation_input_tokens,
      cache_read_input_tokens: usage.cache_read_input_tokens,
      server_tool_use: usage.server_tool_use,
      iterations: null,
      fallback_credit: null,
      output_tokens_details: null,
    },
    context_management: null,
  });
  events.push({ type: "message_stop" });
  return events;
}

/** The SSE body for one streamed response. */
export function messageToSse(message: BetaMessage): string {
  return messageToEvents(message).map(sse).join("");
}

/** An SSE body that starts a message and then fails mid-stream with an `error` event (HTTP status stays 200). */
export function midStreamErrorSse(message: BetaMessage, error: { type: string; message: string }): string {
  const start = messageToEvents({ ...message, content: [] }).slice(0, 1);
  return start.map(sse).join("") + `event: error\ndata: ${JSON.stringify({ type: "error", error })}\n\n`;
}

/** A fetch Response carrying an SSE body, as the Messages API sends it. */
export function sseResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "request-id": "req_test_stream", ...headers } });
}

/** A JSON error response, as the Messages API sends it for HTTP errors. */
export function errorResponse(status: number, type: string, message: string, extra: { headers?: Record<string, string>; errorCode?: string } = {}): Response {
  const error: Record<string, unknown> = { type, message };
  if (extra.errorCode) error.details = { error_code: extra.errorCode };
  return new Response(JSON.stringify({ type: "error", error, request_id: "req_test_error" }), {
    status,
    headers: { "content-type": "application/json", "request-id": "req_test_error", ...(extra.headers ?? {}) },
  });
}
