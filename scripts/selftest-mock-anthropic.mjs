// Self-test for the mock Anthropic API (scripts/lib/mock-anthropic.mjs) through the official @anthropic-ai/sdk.
// No build, no app server, no network: everything talks to the local mock on 127.0.0.1.
//
//   node scripts/selftest-mock-anthropic.mjs
//
// Part 1 drives client.beta.messages.stream(...).finalMessage() (and one non-streaming create) for every scenario
//        and checks the blocks the SDK parsed from the mock's SSE.
// Part 2 runs the app's own provider (src/lib/research/claude.ts, loaded with tsx) against the mock, so the
//        ResearchCollector, pause_turn loop and error mapping are exercised over the real SDK.
// Part 3 checks the mock's copied page texts still match src/lib/research/fixtures/corpus.ts.
import Anthropic from "@anthropic-ai/sdk";
import { tsImport } from "tsx/esm/api";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, Checks } from "./lib/server.mjs";
import { MOCK_URLS as U, startMockAnthropic } from "./lib/mock-anthropic.mjs";
import { MOCK_PAGES, MOCK_PAGE_BY_URL } from "./lib/mock-anthropic-pages.mjs";
import { OBSERVED_PAGES, OBSERVED_PAGE_BY_URL, OBSERVED_URLS } from "./lib/mock-anthropic-observed.mjs";

const MODEL = "claude-opus-5-5";
const SEED_PDF = "https://goed.nv.gov/wp-content/uploads/2025/08/6-B.-Marys-Gone-Crackers-Inc.-Board-Packet.pdf";
const c = new Checks("mock Anthropic API self-test");

const COMPANY_TASK = `Research “Mary's Gone Crackers” wherever its relevant operations are located (a site outside the San Francisco East Bay is fine — it serves as a benchmark).\n\nAnswer: what does this company actually do at its facilities?\n\nStart by reading these sources (verify them; do not assume they are right):\n- ${SEED_PDF}`;
const discoveryTask = (ref, words) =>
  `Find operating facilities in the East Bay waterfront territory that do work similar to ${ref}: ${words}\n\nTerritory: Oakland, CA; Alameda, CA; Emeryville, CA; Berkeley, CA.`;

function tools({ maxSearches = 6, maxFetches = 8, blocked = null } = {}) {
  const b = blocked ? { blocked_domains: blocked } : {};
  return [
    { type: "web_search_20260209", name: "web_search", max_uses: maxSearches, allowed_callers: ["direct"], ...b },
    { type: "web_fetch_20260209", name: "web_fetch", max_uses: maxFetches, allowed_callers: ["direct"], citations: { enabled: true }, max_content_tokens: 25000, ...b },
  ];
}

function params(task, extra = {}) {
  return {
    model: MODEL,
    max_tokens: 64000,
    system: "You research facilities (mock self-test).",
    messages: [{ role: "user", content: task }],
    tools: tools(extra),
    thinking: { type: "adaptive" },
    output_config: { effort: "high" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    ...(extra.messages ? { messages: extra.messages } : {}),
  };
}

const byType = (msg, t) => msg.content.filter((b) => b.type === t);
const citationsOf = (msg) => byType(msg, "text").flatMap((b) => b.citations ?? []);
/** Fetched documents in conversation order (document_index), from one or more messages. */
const docsOf = (...msgs) =>
  msgs.flatMap((m) => byType(m, "web_fetch_tool_result")).filter((b) => b.content.type === "web_fetch_result").map((b) => b.content);

async function expectError(promise, Cls, status) {
  try {
    await promise;
    return { ok: false, detail: "no error thrown" };
  } catch (e) {
    return { ok: e instanceof Cls && (status == null || e.status === status), detail: `${e?.constructor?.name} ${e?.status} ${e?.message}`, error: e };
  }
}

const mock = await startMockAnthropic();
const client = new Anthropic({ apiKey: "test-key", baseURL: mock.url, maxRetries: 2 });
const stream = (p, opts) => client.beta.messages.stream(p, opts).finalMessage();

try {
  /* ---------------- Part 1: raw SDK over SSE ---------------- */
  const sdkVersion = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules", "@anthropic-ai", "sdk", "package.json"), "utf8")).version;
  console.log(`\n=== Part 1 · @anthropic-ai/sdk ${sdkVersion} against the mock at ${mock.url} ===`);

  // ok · company (Mary's)
  mock.setScenario({ scenario: "ok" });
  {
    const m = await stream(params(COMPANY_TASK));
    c.ok("ok/company: stop_reason end_turn, starts with a signed thinking block", m.stop_reason === "end_turn" && m.content[0]?.type === "thinking" && /^mock-sig\./.test(m.content[0].signature), m.content[0]);
    const uses = byType(m, "server_tool_use");
    c.ok("ok/company: server_tool_use inputs parsed from input_json_delta", uses[0]?.name === "web_fetch" && uses[0].input.url === SEED_PDF && uses.some((u) => u.name === "web_search" && typeof u.input.query === "string" && u.input.query.length > 5), uses.map((u) => [u.name, u.input]));
    const fetchResults = byType(m, "web_fetch_tool_result");
    c.ok("ok/company: unreadable filing seed arrives as an in-band fetch error (HTTP 200)", fetchResults[0]?.content?.type === "web_fetch_tool_result_error" && fetchResults[0].content.error_code === "url_not_accessible", fetchResults[0]);
    const sr = byType(m, "web_search_tool_result");
    c.ok(
      "ok/company: web_search_tool_result is a full block with url/title/encrypted_content/page_age",
      sr.length === 2 && sr[0].content[0]?.url === U.marys && !!sr[0].content[0].encrypted_content && sr[0].content[0].page_age === "August 7, 2025" && sr[0].caller?.type === "direct",
      sr[0],
    );
    const docs = docsOf(m);
    c.ok("ok/company: fetched document is the verbatim fixture page text", docs.length === 1 && docs[0].url === U.marys && docs[0].content.source.data === MOCK_PAGE_BY_URL.get(U.marys).text && !!docs[0].retrieved_at, docs.map((d) => d.url));
    const cits = citationsOf(m);
    const charCits = cits.filter((x) => x.type === "char_location");
    const okIdx = charCits.every((x) => docs[x.document_index]?.content.source.data.slice(x.start_char_index, x.end_char_index) === x.cited_text);
    c.ok("ok/company: citations_delta assembled into char_location citations that index the fetched text exactly", charCits.length >= 4 && okIdx, charCits.slice(0, 2));
    const searchCits = cits.filter((x) => x.type === "web_search_result_location");
    c.ok("ok/company: web_search_result_location citations present (cited_text ≤150 chars, cut ones marked ...)", searchCits.length >= 2 && searchCits.every((x) => x.url === U.marys && !!x.encrypted_index && (x.cited_text.length <= 150 || (x.cited_text.length === 153 && x.cited_text.endsWith("...")))) && searchCits.some((x) => x.cited_text.endsWith("...")), searchCits.map((x) => x.cited_text.length));
    c.ok("ok/company: usage counts executed server tools", m.usage.server_tool_use?.web_search_requests === 2 && m.usage.server_tool_use?.web_fetch_requests === 1, m.usage);
    const rec = mock.requests().at(-1);
    c.ok("ok/company: request log records the call without the key value", rec.apiKeyPresent === true && !JSON.stringify(mock.requests()).includes("test-key") && rec.betaHeader?.includes("server-side-fallback-2026-07-01") && rec.anthropicVersion === "2026-10-21", rec);
    c.ok("ok/company: job routed by the user prompt", rec.jobKey === "company:marys" && rec.stream === true && rec.tools[0].allowed_callers?.[0] === "direct", rec);
  }

  // ok · discovery (World Pantry → fulfillment), max_uses and blocked_domains
  {
    const m = await stream(params(discoveryTask("World Pantry", "kitting, variety packs and fulfillment")));
    const docs = docsOf(m);
    c.ok("ok/discovery: four East Bay fixture pages fetched", docs.map((d) => d.url).join() === [U.estuary, U.harbor, U.wpLogistics, U.eastshore].join(), docs.map((d) => d.url));
    const cits = citationsOf(m).filter((x) => x.type === "char_location");
    c.ok("ok/discovery: citations point at the right document_index", cits.length >= 5 && cits.every((x) => docs[x.document_index].content.source.data.includes(x.cited_text)), cits.map((x) => [x.document_index, x.cited_text.slice(0, 30)]));
    c.ok("ok/discovery: routed as discovery:fulfillment", mock.requests().at(-1).jobKey === "discovery:fulfillment" && mock.requests().at(-1).reference === "World Pantry");

    const capped = await stream(params(discoveryTask("World Pantry", "kitting"), { maxSearches: 1, maxFetches: 1 }));
    const errs = byType(capped, "web_search_tool_result").map((b) => (Array.isArray(b.content) ? "ok" : b.content.error_code));
    const ferrs = byType(capped, "web_fetch_tool_result").map((b) => (b.content.type === "web_fetch_result" ? "ok" : b.content.error_code));
    c.ok("max_uses: extra searches/fetches return max_uses_exceeded in-band", errs.join() === "ok,max_uses_exceeded" && ferrs[0] === "ok" && ferrs.slice(1).every((x) => x === "max_uses_exceeded"), { errs, ferrs });

    const blocked = await stream(params(discoveryTask("World Pantry", "kitting"), { blocked: ["wp-logistics-crossdock.fixture.example"] }));
    const urls = byType(blocked, "web_search_tool_result").flatMap((b) => b.content.map((r) => r.url));
    c.ok("blocked_domains: excluded domain never appears in results or fetches", !urls.includes(U.wpLogistics) && !docsOf(blocked).some((d) => d.url === U.wpLogistics), urls);

    const snack = await stream(params(discoveryTask("Mary's Gone Crackers", "crackers, bagging, case packing")));
    const protein = await stream(params(discoveryTask("True Story Foods", "sausages, deli meats, vacuum sealing")));
    c.ok("ok/discovery: snack and protein jobs fetch their pages", docsOf(snack)[0]?.url === U.bayline && docsOf(protein)[0]?.url === U.harbor, [docsOf(snack).map((d) => d.url), docsOf(protein).map((d) => d.url)]);
  }

  // Non-streaming request returns the same message shape
  {
    const m = await client.beta.messages.create({ ...params(COMPANY_TASK), stream: false, max_tokens: 16000 });
    c.ok("stream:false returns the message as JSON", m.stop_reason === "end_turn" && byType(m, "web_search_tool_result").length === 2 && citationsOf(m).length >= 5, m.stop_reason);
  }

  // no_search
  mock.setScenario({ scenario: "no_search" });
  {
    const m = await stream(params(discoveryTask("World Pantry", "kitting")));
    c.ok("no_search: end_turn with prose only, no tool use, no citations", m.stop_reason === "end_turn" && m.content.every((b) => b.type === "text" || b.type === "thinking") && citationsOf(m).length === 0 && m.usage.server_tool_use?.web_search_requests === 0, m.content.map((b) => b.type));
  }

  // empty
  mock.setScenario({ scenario: "empty" });
  {
    const m = await stream(params(discoveryTask("World Pantry", "kitting")));
    const sr = byType(m, "web_search_tool_result");
    c.ok("empty: discovery searches succeed with [] results and nothing is fetched", sr.length === 2 && sr.every((b) => Array.isArray(b.content) && b.content.length === 0) && docsOf(m).length === 0 && m.usage.server_tool_use.web_search_requests === 2, sr);
    const co = await stream(params(COMPANY_TASK));
    c.ok("empty: company jobs are out of scope (behave ok)", docsOf(co).length === 1, docsOf(co).map((d) => d.url));
  }

  // tool_error
  mock.setScenario({ scenario: "tool_error" });
  {
    const m = await stream(params(discoveryTask("World Pantry", "kitting")));
    const sr = byType(m, "web_search_tool_result");
    c.ok("tool_error: web_search_tool_result_error too_many_requests inside HTTP 200", sr.length === 2 && sr.every((b) => b.content.type === "web_search_tool_result_error" && b.content.error_code === "too_many_requests") && m.stop_reason === "end_turn", sr);
  }

  // fetch_error
  mock.setScenario({ scenario: "fetch_error" });
  {
    const m = await stream(params(COMPANY_TASK));
    const fr = byType(m, "web_fetch_tool_result");
    const cits = citationsOf(m);
    c.ok("fetch_error: fetches fail in-band; facts cite search results only", fr.every((b) => b.content.error_code === "url_not_accessible") && cits.length > 0 && cits.every((x) => x.type === "web_search_result_location"), cits.map((x) => x.type));
  }

  // pdf_filing
  mock.setScenario({ scenario: "pdf_filing" });
  {
    const m = await stream(params(COMPANY_TASK));
    const doc = docsOf(m)[0];
    const cits = citationsOf(m).filter((x) => x.type === "page_location");
    c.ok("pdf_filing: filing arrives as a base64 PDF document with page_location citations", doc?.url === U.marysPdf && doc.content.source.type === "base64" && doc.content.source.media_type === "application/pdf" && cits.length >= 4 && cits.every((x) => x.document_index === 0 && x.start_page_number === 1), { url: doc?.url, n: cits.length });
  }

  // pause_turn
  mock.setScenario({ scenario: "pause_turn" });
  {
    const task = discoveryTask("Mary's Gone Crackers", "crackers");
    const first = await stream(params(task));
    c.ok("pause_turn: first response stops with pause_turn after tool results", first.stop_reason === "pause_turn" && /_tool_result$/.test(first.content.at(-1).type), first.content.map((b) => b.type));
    const msgs = [{ role: "user", content: task }, { role: "assistant", content: first.content }];
    const second = await stream(params(task, { messages: msgs }));
    const rec = mock.requests().at(-1);
    c.ok("pause_turn: continuation (assistant content resent, no new user message) completes the turn", second.stop_reason === "end_turn" && rec.fresh === false && rec.continuation?.problems?.length === 0 && rec.continuation.extraUserMessage === false && rec.part === 1, rec.continuation);
    const allSearches = [first, second].flatMap((m) => byType(m, "web_search_tool_result"));
    c.ok("pause_turn: searches spread over both responses, citations index the whole conversation", allSearches.length === 2 && citationsOf(second).filter((x) => x.type === "char_location").every((x) => docsOf(first, second)[x.document_index]?.content.source.data.includes(x.cited_text)), { searches: allSearches.length });

    const extraUser = await expectError(stream(params(task, { messages: [...msgs, { role: "user", content: "continue" }] })), Anthropic.BadRequestError, 400);
    c.ok("pause_turn: an extra user message after the paused turn is rejected (400)", extraUser.ok && /new user message/.test(extraUser.detail), extraUser.detail);
    const tampered = structuredClone(first.content);
    const sr = tampered.find((b) => b.type === "web_search_tool_result");
    sr.content[0].encrypted_content = "tampered";
    const bad = await expectError(stream(params(task, { messages: [{ role: "user", content: task }, { role: "assistant", content: tampered }] })), Anthropic.BadRequestError, 400);
    c.ok("pause_turn: modified encrypted_content is rejected (400)", bad.ok && /encrypted_content/.test(bad.detail), bad.detail);
    const done = await expectError(stream(params(task, { messages: [...msgs, { role: "assistant", content: second.content }] })), Anthropic.BadRequestError, 400);
    c.ok("pause_turn: continuing a finished turn is rejected (400)", done.ok, done.detail);
  }

  // interrupt_then_ok
  mock.setScenario({ scenario: "interrupt_then_ok", only: "discovery:fulfillment" });
  {
    const task = discoveryTask("World Pantry", "kitting");
    const first = await stream(params(task));
    c.ok("interrupt: first attempt returns partial results with pause_turn", first.stop_reason === "pause_turn" && docsOf(first).map((d) => d.url).join() === U.estuary && byType(first, "web_search_tool_result").length === 1, docsOf(first).map((d) => d.url));
    const before = mock.requests().length;
    const cont = await expectError(stream(params(task, { messages: [{ role: "user", content: task }, { role: "assistant", content: first.content }] })), Anthropic.InternalServerError, 529);
    const retries = mock.requests().slice(before);
    c.ok("interrupt: continuation gets 529 overloaded on every SDK retry", cont.ok && retries.length === 3 && retries.every((r) => r.status === 529 && r.continuation?.problems?.length === 0), { detail: cont.detail, statuses: retries.map((r) => r.status) });
    const again = await stream(params(task));
    c.ok("interrupt: the next attempt of the job succeeds in full", again.stop_reason === "end_turn" && docsOf(again).length === 4 && mock.requests().at(-1).attemptNo === 2, docsOf(again).map((d) => d.url));
    const other = await stream(params(discoveryTask("True Story Foods", "sausages")));
    c.ok("interrupt: `only` limits the scenario to one job", other.stop_reason === "end_turn", other.stop_reason);
  }

  // overloaded / auth / validation
  mock.setScenario({ scenario: "overloaded" });
  {
    const quick = new Anthropic({ apiKey: "test-key", baseURL: mock.url, maxRetries: 0 });
    const r = await expectError(quick.beta.messages.stream(params(COMPANY_TASK)).finalMessage(), Anthropic.InternalServerError, 529);
    c.ok("overloaded: 529 overloaded_error", r.ok && r.error?.error?.error?.type === "overloaded_error", r.detail);
  }
  mock.setScenario({ scenario: "auth" });
  {
    const r = await expectError(stream(params(COMPANY_TASK)), Anthropic.AuthenticationError, 401);
    c.ok("auth: every request → 401 authentication_error", r.ok && r.error?.error?.error?.type === "authentication_error", r.detail);
  }
  mock.setScenario({ scenario: "ok" });
  {
    const bad = new Anthropic({ apiKey: "bad-key", baseURL: mock.url, maxRetries: 0 });
    const r = await expectError(bad.beta.messages.stream(params(COMPANY_TASK)).finalMessage(), Anthropic.AuthenticationError, 401);
    c.ok('auth: x-api-key "bad-key" → 401 in any scenario', r.ok, r.detail);
    const nf = await expectError(stream({ ...params(COMPANY_TASK), model: "claude-not-a-model" }), Anthropic.NotFoundError, 404);
    c.ok("unknown model → 404 not_found_error", nf.ok, nf.detail);
    const td = await expectError(stream({ ...params(COMPANY_TASK), thinking: { type: "disabled" } }), Anthropic.BadRequestError, 400);
    c.ok("disabled thinking on claude-opus-5-5 → 400", td.ok, td.detail);
    const res = await fetch(`${mock.url}/__scenario`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scenario: "empty" }) });
    const st = await res.json();
    c.ok("control endpoint POST /__scenario sets scenario and default scope", st.scenario === "empty" && st.scope === "discovery", st);
    const log = await (await fetch(`${mock.url}/__requests`)).json();
    c.ok("GET /__requests exposes the request log without key values", Array.isArray(log) && log.length === mock.requests().length && !JSON.stringify(log).includes("test-key") && !JSON.stringify(log).includes("bad-key"), log.length);
  }

  // observed (TEST DATA reproducing observed defect shapes): every job's plan renders over SSE, routes to its job, reads
  // its pages, and cites only text that is in the documents it fetched.
  mock.setScenario({ scenario: "observed" });
  {
    const wpTask = `Research “World Pantry” wherever its relevant operations are located.\n\nStart by reading these sources (verify them; do not assume they are right):\n- ${OBSERVED_URLS.wpFulfillment}\n- ${OBSERVED_URLS.teapigsFaq}\n- ${OBSERVED_URLS.marianiGuarantee}`;
    const jobs = [
      ["company:marys", COMPANY_TASK],
      ["company:worldpantry", wpTask],
      ["discovery:snack", discoveryTask("Mary's Gone Crackers", "crackers and snacks packed into cases")],
      ["discovery:fulfillment", discoveryTask("World Pantry", "kitting and variety packs")],
      ["discovery:protein", discoveryTask("True Story Foods", "sausages and deli meats")],
    ];
    for (const [key, task] of jobs) {
      const m = await stream(params(task));
      const req = mock.requests().at(-1);
      const docs = docsOf(m);
      const bad = citationsOf(m).filter((ct) => ct.type === "char_location" && docs[ct.document_index]?.content.source.data.slice(ct.start_char_index, ct.end_char_index) !== ct.cited_text);
      c.ok(
        `observed/${key}: routed, end_turn, reads observed pages, citations verbatim`,
        req.jobKey === key && req.scenario === "observed" && m.stop_reason === "end_turn" && docs.length >= 1 && docs.some((d) => OBSERVED_PAGE_BY_URL.has(d.url)) && bad.length === 0,
        { jobKey: req.jobKey, scenario: req.scenario, stop: m.stop_reason, docs: docs.map((d) => d.url), bad },
      );
    }
    const truestory = await stream(params(`Research “True Story Foods” wherever its relevant operations are located.`));
    c.ok("observed/company:truestory: no observed plan → falls back to the ok plan", docsOf(truestory).some((d) => d.url === U.vero), docsOf(truestory).map((d) => d.url));
    c.ok("observed pages are kept apart from the fixture-corpus copy", OBSERVED_PAGES.every((p) => !MOCK_PAGE_BY_URL.has(p.url)));
  }

  /* ---------------- Part 2: the app's provider (claude.ts) over the SDK ---------------- */
  console.log("\n=== Part 2 · src/lib/research/claude.ts (ClaudeWebResearch) against the mock ===");
  process.env.ANTHROPIC_BASE_URL = mock.url; // the SDK reads it when the provider builds its client
  const imp = (p) => tsImport(pathToFileURL(path.join(ROOT, p)).href, import.meta.url);
  let claude;
  let prompts;
  try {
    claude = await imp("src/lib/research/claude.ts");
    prompts = await imp("src/lib/research/prompts.ts");
  } catch (e) {
    c.ok("load claude.ts / prompts.ts with tsx", false, String(e?.stack ?? e));
  }
  if (claude && prompts) {
    const provider = () => new claude.ClaudeWebResearch({ apiKey: "test-key", maxRetries: 2 });
    const companyJob = {
      kind: "company",
      task: prompts.companyTask({ name: "Mary's Gone Crackers", expectedCity: "Reno", expectedState: "NV", relatedNames: ["Dare Foods"] }),
      queries: ["Mary's Gone Crackers Reno Nevada plant"],
      seedUrls: [SEED_PDF],
      excludeDomains: [],
      location: null,
      maxSearches: 6,
      maxFetches: 8,
    };
    const discoveryJob = (referenceName, extra = {}) => ({
      kind: "discovery",
      task: prompts.discoveryTask({
        referenceName,
        description: "facilities that pack finished goods into shipping cases or assemble kits",
        facts: [],
        productTerms: ["variety packs"],
        workSteps: ["kitting", "case packing"],
        territoryName: "East Bay waterfront",
        places: ["Oakland, CA", "Alameda, CA", "Emeryville, CA", "Berkeley, CA"],
        zips: ["94607", "94501", "94608", "94710"],
        neighborhoods: [],
        maxFacilities: 10,
      }),
      queries: ["planned query that the mock does not run"],
      seedUrls: [],
      excludeDomains: [],
      location: { city: "Oakland", region: "California", country: "US", timezone: "America/Los_Angeles" },
      maxSearches: 6,
      maxFetches: 10,
      ...extra,
    });
    const rejects = async (p) => {
      try {
        await p;
        return null;
      } catch (e) {
        return e;
      }
    };

    mock.reset();
    {
      const o = await provider().research(companyJob);
      const doc = o.documents.find((d) => d.url === U.marys);
      c.ok("provider ok/company: provider claude, default model, 1 request, no interruption", o.provider === "claude" && o.model === MODEL && o.requests === 1 && o.interruption === null && o.stopReason === "end_turn", { provider: o.provider, model: o.model, requests: o.requests });
      c.ok("provider ok/company: executed searches recorded (not the planned ones)", o.searches.length === 2 && o.searches.every((s) => s.ok) && !o.searches.some((s) => s.query === companyJob.queries[0]), o.searches);
      c.ok("provider ok/company: fetched page kept verbatim with origin fetched + page date", doc?.origin === "fetched" && doc.text === MOCK_PAGE_BY_URL.get(U.marys).text && /^2025-08-07/.test(doc.publishedAt ?? ""), doc && { origin: doc.origin, publishedAt: doc.publishedAt });
      c.ok("provider ok/company: in-band fetch error recorded, not fatal", o.toolErrors.some((t) => t.tool === "web_fetch" && t.code === "url_not_accessible") && o.fetches.some((f) => !f.ok && f.url === SEED_PDF), o.toolErrors);
      c.ok("provider ok/company: cited claims map to source URLs", o.claims.length >= 5 && o.claims.every((cl) => cl.citations.every((x) => x.url === U.marys)), o.claims.slice(0, 2));
      c.ok("provider ok/company: usage from message_delta", o.usage.webSearchRequests === 2 && o.usage.webFetchRequests === 1, o.usage);
    }
    {
      const o = await provider().research(discoveryJob("World Pantry"));
      c.ok("provider ok/discovery: four documents, hits keep the page date", o.documents.length === 4 && o.hits.length === 5 && o.hits.every((h) => /^\d{4}-\d{2}-\d{2}/.test(h.pageAge ?? "")), { docs: o.documents.map((d) => d.url), hits: o.hits.length });
      const req = mock.requests().at(-1);
      const ws = req.tools.find((t) => t.name === "web_search");
      c.ok("provider request: web_search_20260209 with max_uses, allowed_callers direct, user_location; streaming", ws?.type === "web_search_20260209" && ws.max_uses === 6 && ws.allowed_callers?.join() === "direct" && ws.user_location?.city === "Oakland" && req.stream === true && req.model === MODEL, req.tools);
    }
    mock.setScenario({ scenario: "pause_turn" });
    {
      const o = await provider().research(discoveryJob("Mary's Gone Crackers"));
      const recs = mock.requests().filter((r) => r.jobKey === "discovery:snack");
      c.ok("provider pause_turn: two requests, continuation accepted, full results", o.requests === 2 && o.interruption === null && o.documents.length === 4 && recs.at(-1).continuation?.problems.length === 0, { requests: o.requests, problems: recs.at(-1).continuation });
    }
    mock.setScenario({ scenario: "pause_turn", pauses: 8 });
    {
      const o = await provider().research(discoveryJob("Mary's Gone Crackers"));
      c.ok("provider continuation cap: stops after the cap with partial results kept", o.interruption?.kind === "timeout" && o.requests === 5 && o.searches.length >= 1, { requests: o.requests, interruption: o.interruption?.message });
    }
    mock.setScenario({ scenario: "interrupt_then_ok", only: "discovery:fulfillment" });
    {
      const o = await provider().research(discoveryJob("World Pantry"));
      c.ok("provider interrupt: partial outcome with interruption (Retry), partial documents kept", o.interruption?.kind === "network" && o.interruption.status === 529 && o.documents.map((d) => d.url).join() === U.estuary && o.searches.length === 1, { interruption: o.interruption?.message, docs: o.documents.map((d) => d.url) });
      const o2 = await provider().research(discoveryJob("World Pantry"));
      c.ok("provider interrupt: next attempt succeeds", o2.interruption === null && o2.documents.length === 4, o2.documents.map((d) => d.url));
    }
    mock.setScenario({ scenario: "no_search" });
    {
      const e = await rejects(provider().research(discoveryJob("World Pantry")));
      c.ok("provider no_search: throws ProviderError no_search (Retry, never 0 matches)", e?.name === "ProviderError" && e.kind === "no_search", e && `${e.kind}: ${e.message}`);
    }
    mock.setScenario({ scenario: "tool_error" });
    {
      const e = await rejects(provider().research(discoveryJob("World Pantry")));
      c.ok("provider tool_error: throws rate_limit from in-band search errors", e?.kind === "rate_limit", e && `${e.kind}: ${e.message}`);
    }
    mock.setScenario({ scenario: "empty" });
    {
      const o = await provider().research(discoveryJob("World Pantry"));
      c.ok("provider empty: successful searches with 0 results return an outcome (a real 0)", o.searches.length === 2 && o.searches.every((s) => s.ok && s.resultCount === 0) && o.documents.length === 0 && o.interruption === null, o.searches);
    }
    mock.setScenario({ scenario: "fetch_error" });
    {
      const o = await provider().research(companyJob);
      const d = o.documents.find((x) => x.url === U.marys);
      c.ok("provider fetch_error: cited passages kept as a 'cited' document", d?.origin === "cited" && d.text.length > 0 && MOCK_PAGE_BY_URL.get(U.marys).text.includes(d.text.split("\n\n")[0]), d);
    }
    mock.setScenario({ scenario: "pdf_filing" });
    {
      const o = await provider().research(companyJob);
      const d = o.documents.find((x) => x.url === U.marysPdf);
      c.ok("provider pdf_filing: PDF document kept as its cited passages", d?.contentType === "application/pdf" && d.origin === "cited" && d.text.includes("9480 N Virginia St."), d && { origin: d.origin, contentType: d.contentType });
    }
    mock.setScenario({ scenario: "auth" });
    {
      const e = await rejects(provider().research(companyJob));
      c.ok("provider auth: ProviderError auth (Setup needed), message without the key", e?.kind === "auth" && !String(e.message).includes("test-key"), e && `${e.kind}: ${e.message}`);
    }
    mock.setScenario({ scenario: "overloaded" });
    {
      const e = await rejects(new claude.ClaudeWebResearch({ apiKey: "test-key", maxRetries: 0 }).research(companyJob));
      c.ok("provider overloaded: transient error before any search → ProviderError (Retry)", e?.kind === "network" && e.status === 529, e && `${e.kind}: ${e.message}`);
    }
  }

  /* ---------------- Part 3: mock pages stay in sync with the fixture corpus ---------------- */
  console.log("\n=== Part 3 · mock pages vs src/lib/research/fixtures/corpus.ts ===");
  try {
    const corpus = await tsImport(pathToFileURL(path.join(ROOT, "src/lib/research/fixtures/corpus.ts")).href, import.meta.url);
    const diffs = corpus.FIXTURE_PAGES.filter((p) => {
      const m = MOCK_PAGE_BY_URL.get(p.url);
      return !m || m.text !== p.text || m.title !== p.title || m.publishedAt !== p.publishedAt;
    }).map((p) => p.url);
    c.ok("mock page copies match the fixture corpus", diffs.length === 0 && MOCK_PAGES.length === corpus.FIXTURE_PAGES.length, diffs);
    c.ok("every mock page is on a *.fixture.example domain", MOCK_PAGES.every((p) => new URL(p.url).hostname.endsWith(".fixture.example")));
  } catch (e) {
    c.ok("load fixture corpus with tsx", false, String(e?.stack ?? e));
  }
} catch (e) {
  c.ok("self-test completed without exceptions", false, String(e?.stack ?? e));
} finally {
  await mock.close();
}

const failed = c.failed;
console.log(`\n${c.results.length - failed.length}/${c.results.length} checks passed`);
if (failed.length) {
  console.log("Failed:\n- " + failed.map((f) => f.name).join("\n- "));
  process.exit(1);
}
