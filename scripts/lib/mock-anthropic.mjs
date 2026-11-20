// Local mock of the Anthropic Messages API (POST /v1/messages) for end-to-end tests over the real
// @anthropic-ai/sdk. TEST DATA ONLY: every page it "searches" or "fetches" lives on a reserved *.fixture.example
// domain (scripts/lib/mock-anthropic-pages.mjs, copied from the fixture corpus), East Bay businesses are fictional
// "(Fixture)" names with 555-01xx numbers, and nothing here calls the network.
//
// What it emulates (per the official docs for web search, web fetch, citations and stop reasons):
//  - API key check (x-api-key header, or Authorization: Bearer as SDK 1.x sends it): missing key or "bad-key" →
//    401 {type:"error", error:{type:"authentication_error"}}.
//  - stream:true → SSE: message_start, ping, content_block_start/delta/stop per block (thinking + signature_delta,
//    text_delta + citations_delta, server_tool_use + input_json_delta, web_search_tool_result / web_fetch_tool_result
//    as full blocks in content_block_start), message_delta {stop_reason, usage incl. server_tool_use}, message_stop.
//    stream:false → the same message as JSON.
//  - Hosted tools: max_uses, blocked_domains, web fetch only of URLs already in the conversation, in-band tool
//    errors inside HTTP 200 (web_search_tool_result_error / web_fetch_tool_result_error).
//  - pause_turn: a continuation must resend every paused assistant message unchanged (thinking signatures,
//    encrypted_content) with no new user message; otherwise 400.
//
// The canned research is chosen by the job in the first user message (prompts.ts wording):
//   "Research “Mary's Gone Crackers” …" / World Pantry / True Story Foods   → company jobs
//   "Find operating facilities in the … territory that do work similar to X" → discovery jobs (snack / fulfillment / protein)
//
// Scenarios (POST /__scenario {scenario, scope?, only?, pauses?, failAttempts?, latencyMs?}, or startMockAnthropic({...})):
//   ok                 searches + fetches + cited answer, end_turn (default)
//   no_search          end_turn with prose only — no tool use at all
//   empty              searches succeed with [] results (default scope: discovery)
//   tool_error         every search returns web_search_tool_result_error too_many_requests
//   fetch_error        searches ok, every fetch returns url_not_accessible (facts cited from search results only)
//   pdf_filing         Mary's filing is read as a PDF (base64 document + page_location citations)
//   pause_turn         each turn is split over `pauses`+1 responses (stop_reason pause_turn), continuations checked
//   interrupt_then_ok  first `failAttempts` attempts of a job: partial results + pause_turn, then the continuation gets
//                      529 overloaded (every SDK retry); later attempts succeed (default scope: discovery)
//   overloaded         every request → 529
//   auth               every request → 401
//   observed           [OBSERVED-DEFECT TEST DATA] searches + fetches whose page SHAPES reproduce the credibility defects
//                      seen after a live batch (directory / map pages named as facilities, a same-domain duplicate,
//                      CPG-only peers, FAQ / nav-link / perk claims, malformed contact names) plus positive controls.
//                      Pages and plans: scripts/lib/mock-anthropic-observed.mjs (jobs it lacks fall back to "ok").
//                      Temp test workspaces only (scripts/acceptance/capture.mjs).
// `scope`: "all" | "company" | "discovery" limits which jobs get the scenario (others behave "ok").
// `only`: a job key ("discovery:fulfillment", "company:marys", …) limits it further.
//
// Inspection: GET /__requests (request log; the API key value is never recorded), GET /__scenario, POST /__reset.
//
// Standalone: node scripts/lib/mock-anthropic.mjs [--port 0] [--scenario ok]
import http from "node:http";
import { pathToFileURL } from "node:url";
import { MOCK_PAGE_BY_URL } from "./mock-anthropic-pages.mjs";
// TEST DATA reproducing observed defect shapes (scenario "observed"); never used outside temp test workspaces.
import { OBSERVED_PAGE_BY_URL, OBSERVED_PLANS } from "./mock-anthropic-observed.mjs";

export const SCENARIOS = ["ok", "no_search", "empty", "tool_error", "fetch_error", "pdf_filing", "pause_turn", "interrupt_then_ok", "overloaded", "auth", "observed"];
const DEFAULT_SCOPE = { empty: "discovery", interrupt_then_ok: "discovery" };
const KNOWN_MODELS = new Set([
  "claude-fable-5-2",
  "claude-mythos-5-2",
  "claude-fable-5-1",
  "claude-mythos-5-1",
  "claude-fable-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-opus-4-8",
  "claude-opus-4-7",
  "claude-opus-4-6",
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
  "claude-haiku-5-5",
  "claude-haiku-4-5",
]);
/** Models that reject disabled thinking / budget_tokens and forced tool_choice. */
const STRICT_THINKING_MODELS = new Set(["claude-opus-5-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"]);

/* ------------------------------------------------------------------ */
/* Canned research (test data)                                         */
/* ------------------------------------------------------------------ */

export const MOCK_URLS = {
  marys: "https://marys-gone-crackers.fixture.example/reno-plant",
  marysPdf: "https://marys-gone-crackers.fixture.example/goed-expansion-filing.pdf",
  worldPantry: "https://worldpantry.fixture.example/fulfillment",
  teapigs: "https://teapigs.fixture.example/wholesale-ordering-and-shipping-faqs",
  mariani: "https://mariani.fixture.example/satisfaction-guarantee",
  vero: "https://vero-foods.fixture.example/companies",
  courageProduction: "https://courage-production.fixture.example/production",
  courageContact: "https://courage-production.fixture.example/contact",
  bayline: "https://bayline-snack-works.fixture.example/about",
  estuary: "https://estuary-kitting.fixture.example/services",
  harbor: "https://harbor-provisions.fixture.example/",
  inland: "https://inland-crackers.fixture.example/plant",
  lakeshore: "https://lakeshore-snacks.fixture.example/about",
  marysDistributor: "https://east-bay-distributor.fixture.example/marys-gone-crackers",
  wpLogistics: "https://wp-logistics-crossdock.fixture.example/emeryville",
  eastshore: "https://eastshore-granola.fixture.example/shop",
  westside: "https://westside-kombucha.fixture.example/brewery",
};
const U = MOCK_URLS;

function pageFor(url) {
  if (url === U.marysPdf) {
    const p = MOCK_PAGE_BY_URL.get(U.marys);
    return { ...p, url: U.marysPdf, title: "Mary's Gone Crackers, Inc. — Nevada GOED board packet (fixture PDF copy of public facts)", pdf: true };
  }
  // Observed-defect pages (scenario "observed") live on their own map so the fixture-corpus copy stays exact.
  const p = MOCK_PAGE_BY_URL.get(url) ?? OBSERVED_PAGE_BY_URL.get(url);
  return p ? { ...p, pdf: false } : null;
}

/** Step types: {say, cite?: [url, quote, via?][]} · {search, results} · {fetch} · {fetchSeed: RegExp}. */
const PLANS = {
  "company:marys": [
    { say: "I'll start with the Nevada expansion filing listed in the task." },
    { fetchSeed: /goed\.nv\.gov/i },
    { say: "I couldn't read that link directly, so I'll search for the filing and the plant." },
    { search: "Mary's Gone Crackers Reno Nevada plant filing", results: [U.marys] },
    { fetch: U.marys },
    { search: "Mary's Gone Crackers Dare Foods Rosseau acquisition Reno", results: [U.marys] },
    { say: "Here is what the sources support.\n\n" },
    { say: "Mary's Gone Crackers makes crackers in Reno: the filing lists its Nevada operations as cookie and cracker manufacturing.", cite: [[U.marys, "DESCRIPTION OF COMPANY'S NEVADA OPERATIONS Cookie and Cracker Manufacturing"]] },
    { say: " The facility address is 9480 N Virginia St., Reno, NV 89506.", cite: [[U.marys, "Facility address: 9480 N Virginia St., Reno, NV 89506"]] },
    { say: " Rosseau Inc., a Dare Foods subsidiary, has acquired the Reno operations.", cite: [[U.marys, "Rosseau Inc., a subsidiary of Dare Foods, has since acquired these operations"]] },
    { say: " The company is headquartered in Reno and runs its primary manufacturing facility there.", cite: [[U.marys, "Mary's Gone Crackers is headquartered, and operates its primary manufacturing facility, in Reno.", "search"]] },
    { say: " In 2016 it consolidated manufacturing, R&D and administration in a 420,000-square-foot Reno facility.", cite: [[U.marys, "In 2016, the company consolidated its operations by moving into a 420,000-square-foot facility in Reno's North Valleys Commerce Center, bringing together manufacturing, research and development, and administrative functions under one roof.", "search"]] },
    { say: " Planned hires include a plant manager and a maintenance manager.", cite: [[U.marys, "These positions will include a plant manager, a maintenance manager"]] },
    { say: " The filing's contact is Dan Robinson, Director, Engineering and Supply Network Optimization at Dare Foods.", cite: [[U.marys, "Dan Robinson, Director, Engineering and Supply Network Optimization"]] },
    { say: "\n\nStill unknown: who at the Reno plant owns the step from packaged crackers to shipping cases." },
  ],
  "company:worldpantry": [
    { say: "I'll look for World Pantry's own fulfillment pages and the brands that ship through it." },
    { search: "World Pantry fulfillment kitting Newark CA", results: [U.worldPantry, U.teapigs, U.mariani] },
    { fetch: U.worldPantry },
    { fetch: U.teapigs },
    { search: "WP Logistics WorldPantry.com returns center", results: [U.mariani, U.worldPantry] },
    { fetch: U.mariani },
    { say: "Here is what the sources support.\n\n" },
    { say: "World Pantry provides ecommerce fulfillment for CPG brands and supports kitting for variety packs, custom kits and gifting.", cite: [[U.worldPantry, "Flexibility - Support kitting for variety packs, custom kits and gifting"]] },
    { say: " Its warehouses are open-case operations that pick individual items to build custom products.", cite: [[U.worldPantry, "Our warehouses are open-case operations where we can easily pick individual items to create custom products"]] },
    { say: " teapigs, a tea brand that sells wholesale through WorldPantry, ships wholesale orders F.O.B. Newark, CA — that is the brand's shipping term, not evidence that World Pantry makes tea.", cite: [[U.teapigs, "Freight and handling are F.O.B. Newark, CA, Kansas City, MO, or Camp Hill, PA."]] },
    { say: " The WorldPantry Wholesale Department's published number is (516) 518-4781.", cite: [[U.teapigs, "please call the WorldPantry Wholesale Department at: (516)518-4781"]] },
    { say: " Mariani returns go to a WorldPantry.com returns address at 2917 Whipple Road, Union City, CA 94587.", cite: [[U.mariani, "WorldPantry.com®/Mariani Returns"], [U.mariani, "2917 Whipple Road"]] },
    { say: "\n\nStill unknown: the street address of the Newark operation and who runs kitting there." },
  ],
  "company:truestory": [
    { say: "I'll check the parent company's pages and the plant that makes products for the brand." },
    { search: "True Story Foods Vero Foods Courage Production", results: [U.vero, U.courageProduction] },
    { fetch: U.vero },
    { fetch: U.courageProduction },
    { search: "Courage Production Fairfield CA plant contact", results: [U.courageContact, U.courageProduction] },
    { fetch: U.courageContact },
    { say: "Here is what the sources support.\n\n" },
    { say: "True Story Foods is a Vero Foods brand of organic deli meats, hot dogs, sausages and fresh pork.", cite: [[U.vero, "True Story Foods - A brand of delicious, organic bulk and sliced deli meats, hot dogs, sausages, and fresh pork"]] },
    { say: " Courage Production, another Vero Foods company, is an artisan facility making bulk and sliced deli meats, hot dogs and sausages.", cite: [[U.vero, "Courage Production - An artisan facility creating bulk and sliced deli meats, hot dogs, and sausages."]] },
    { say: " Courage produces sausages, hot dogs and deli meats for several brands.", cite: [[U.courageProduction, "Courage produces fine sausages, hot dogs, and deli meats for some of the most recognized brands in the nation."]] },
    { say: " Courage Production's address is 2475 Courage Drive, Fairfield, CA 94533; no source says which brands' products run there.", cite: [[U.courageContact, "2475 Courage Drive"], [U.courageContact, "Fairfield, CA 94533"]] },
    { say: " The contact page lists 800-400-6454.", cite: [[U.courageContact, "800-400-6454"]] },
    { say: "\n\nStill unknown: whether True Story products are packed at the Fairfield plant." },
  ],
  "discovery:snack": [
    { say: "I'll look for bakeries and snack plants in Oakland, Alameda, Emeryville and Berkeley." },
    { search: "cracker bakery bagging case packing Oakland CA", results: [U.bayline, U.inland, U.marysDistributor, U.lakeshore] },
    { search: "pretzel snack production Alameda Emeryville Berkeley CA", results: [U.bayline, U.lakeshore] },
    { fetch: U.bayline },
    { fetch: U.inland },
    { fetch: U.marysDistributor },
    { fetch: U.lakeshore },
    { say: "Here is what I found.\n\n" },
    { say: "Bayline Snack Works (Fixture) is a pretzel and cracker bakery near Jack London Square in Oakland.", cite: [[U.bayline, "Bayline Snack Works (Fixture) is a pretzel and cracker bakery near Jack London Square in Oakland."]] },
    { say: " Its bakery is at 1200 Embarcadero Fixture Way, Oakland, CA 94607.", cite: [[U.bayline, "1200 Embarcadero Fixture Way"], [U.bayline, "Oakland, CA 94607"]] },
    { say: " Crackers are bagged on a vertical bagging line and the bags are packed into shipping cases by hand.", cite: [[U.bayline, "Finished crackers are bagged on a vertical bagging line."], [U.bayline, "The bags are packed into shipping cases by hand at the end of the line."]] },
    { say: " The main office number is (510) 555-0101.", cite: [[U.bayline, "Main office: (510) 555-0101"]] },
    { say: " Inland Crackers (Fixture) does similar work but its plant is in Fresno, outside the territory.", cite: [[U.inland, "Plant address: 55 Test Road, Fresno, CA 93706"]] },
    { say: " The Oakland listing at 400 Fixture Blvd is a Mary's Gone Crackers sales office, so it is the reference company itself.", cite: [[U.marysDistributor, "Mary's Gone Crackers sales office (Fixture listing)"]] },
    { say: " Lakeshore Snacks HQ (Fixture) publishes only a headquarters city, not a facility address.", cite: [[U.lakeshore, "Lakeshore Snacks HQ (Fixture) is headquartered in Oakland, California."]] },
    { say: "\n\nStill unknown: how many lines Bayline runs and who owns end-of-line packing." },
  ],
  "discovery:fulfillment": [
    { say: "I'll look for fulfillment, kitting and co-packing sites in Oakland, Alameda, Emeryville and Berkeley." },
    { search: "3PL kitting variety packs fulfillment center Alameda CA", results: [U.estuary, U.wpLogistics, U.eastshore] },
    { fetch: U.estuary },
    { search: "gift kit assembly co-packer Emeryville Oakland CA", results: [U.harbor, U.wpLogistics] },
    { fetch: U.harbor },
    { fetch: U.wpLogistics },
    { fetch: U.eastshore },
    { say: "Here is what I found.\n\n" },
    { say: "Estuary Kitting Co. (Fixture) is a 3PL fulfillment center for CPG brands on the Alameda waterfront.", cite: [[U.estuary, "Estuary Kitting Co. (Fixture) is a 3PL fulfillment center for CPG brands on the Alameda waterfront."]] },
    { say: " Its team builds recurring variety packs with kitting and bundling at 2100 Example Avenue, Alameda, CA 94501.", cite: [[U.estuary, "Every month our team builds recurring variety packs for subscription programs, with kitting and bundling on dedicated benches."], [U.estuary, "Warehouse: 2100 Example Avenue, Alameda, CA 94501"]] },
    { say: " Harbor Provisions (Fixture) assembles holiday variety packs and gift kits at its plant at 300 Sample Street, Emeryville.", cite: [[U.harbor, "Each holiday season our kitting team assembles variety packs and gift kits that pair our sausages with specialty foods."], [U.harbor, "Plant: 300 Sample Street, Emeryville, CA 94608"]] },
    { say: " The Emeryville cross-dock is run by WP Logistics, a World Pantry name, so it is the reference company itself.", cite: [[U.wpLogistics, "WP Logistics runs kitting and variety pack assembly for specialty food brands at this Emeryville cross-dock."]] },
    { say: " Eastshore Granola (Fixture) only sells online; a fulfillment partner packs its orders.", cite: [[U.eastshore, "Orders are packed and shipped by our fulfillment partner."]] },
    { say: "\n\nStill unknown: order volumes and who schedules kitting at each site." },
  ],
  "discovery:protein": [
    { say: "I'll look for meat processors and sealed-pack producers in Oakland, Alameda, Emeryville and Berkeley." },
    { search: "sausage deli meat plant Emeryville Oakland CA", results: [U.harbor, U.westside] },
    { fetch: U.harbor },
    { fetch: U.westside },
    { search: "USDA inspected meat processor Berkeley Alameda CA", results: [U.harbor] },
    { say: "Here is what I found.\n\n" },
    { say: "Harbor Provisions (Fixture) makes sausages and deli meats at a USDA-inspected plant in Emeryville.", cite: [[U.harbor, "Harbor Provisions (Fixture) makes sausages and deli meats at its USDA-inspected plant in Emeryville."]] },
    { say: " Sliced deli meats and sausages are vacuum-sealed into retail packs at 300 Sample Street, Emeryville, CA 94608.", cite: [[U.harbor, "Sliced deli meats and sausages are vacuum-sealed into retail packs for grocery stores and shipped by refrigerated truck."], [U.harbor, "Plant: 300 Sample Street, Emeryville, CA 94608"]] },
    { say: " The main line is (510) 555-0103.", cite: [[U.harbor, "Main line: (510) 555-0103"]] },
    { say: " Westside Kombucha (Fixture) bottles kombucha in West Berkeley; nothing there involves meat or sealed retail packs.", cite: [[U.westside, "Our bottling line fills glass bottles for cafes and grocery stores across the East Bay."]] },
    { say: "\n\nStill unknown: how Harbor packs cases at the end of its sealing line." },
  ],
};

function unknownPlan(job) {
  const subject = job.name || job.reference || "this request";
  return [
    { say: `I'll search for ${subject}.` },
    { search: `${subject} facility address`.slice(0, 120), results: [] },
    { say: `I found no sources about ${subject}, so I have nothing to report.` },
  ];
}

/** Plan for a scenario: the canned plan, or a reduced one (searches only + a closing line). */
function planFor(job, scenario) {
  let base = (scenario === "observed" ? OBSERVED_PLANS[job.key] : null) ?? PLANS[job.key] ?? unknownPlan(job);
  if (scenario === "pdf_filing" && job.key === "company:marys") {
    base = base.map((s) => {
      if (s.search) return { ...s, results: [U.marysPdf] };
      if (s.fetch === U.marys) return { fetch: U.marysPdf };
      if (s.cite) return { ...s, cite: s.cite.map(([u, q, via]) => [u === U.marys ? U.marysPdf : u, q, via]) };
      return s;
    });
  }
  const searchesOnly = base.filter((s) => s.search || s.fetchSeed);
  if (scenario === "empty") {
    return [...searchesOnly, { say: "None of these searches returned a facility in the territory, so I have no facilities to report." }];
  }
  if (scenario === "tool_error") {
    return [...searchesOnly, { say: "Web search was unavailable (rate limited), so I could not verify anything." }];
  }
  if (scenario === "no_search") {
    // Prose only — the dangerous case: facts stated without any search having run.
    return base.filter((s) => s.say).map((s) => ({ say: s.say }));
  }
  return base;
}

/* ------------------------------------------------------------------ */
/* Job routing                                                         */
/* ------------------------------------------------------------------ */

function firstUserText(messages) {
  const m = messages.find((x) => x.role === "user");
  if (!m) return "";
  if (typeof m.content === "string") return m.content;
  return (m.content ?? []).filter((b) => b?.type === "text").map((b) => b.text).join("\n");
}

const COMPANY_KEYS = [
  ["company:marys", /mary.?s gone crackers|rosseau|dare foods/i],
  ["company:worldpantry", /world ?pantry|wp logistics/i],
  ["company:truestory", /true story|vero foods|courage production/i],
];
const DISCOVERY_REF = [
  ["discovery:snack", /mary.?s gone crackers|rosseau|dare foods/i],
  ["discovery:fulfillment", /world ?pantry|wp logistics/i],
  ["discovery:protein", /true story|vero foods|courage production/i],
];
const DISCOVERY_WORDS = {
  "discovery:snack": /cracker|pretzel|snack|baker|bakes|baking|cookie/gi,
  "discovery:fulfillment": /fulfil|kitting|variety pack|3pl|co-?pack|bundl|gift/gi,
  "discovery:protein": /sausage|deli meat|hot dog|pork|usda|meat/gi,
};

export function classifyJob(prompt) {
  const company = prompt.match(/^Research [“"](.+?)[”"]/m);
  if (company) {
    const name = company[1];
    const hit = COMPANY_KEYS.find(([, re]) => re.test(name));
    return { kind: "company", key: hit ? hit[0] : "company:unknown", name, reference: null };
  }
  const disc = prompt.match(/Find operating facilities in the (.+?) territory that do work(?: similar to (.+?))?:/);
  if (disc) {
    const reference = disc[2] ?? null;
    let key = reference ? DISCOVERY_REF.find(([, re]) => re.test(reference))?.[0] : undefined;
    if (!key) {
      const scores = Object.entries(DISCOVERY_WORDS).map(([k, re]) => [k, (prompt.match(re) ?? []).length]).sort((a, b) => b[1] - a[1]);
      key = scores[0][1] > 0 && scores[0][1] > scores[1][1] ? scores[0][0] : "discovery:unknown";
    }
    return { kind: "discovery", key, name: null, reference, territory: disc[1] };
  }
  return { kind: "other", key: "other:unknown", name: prompt.split("\n")[0].slice(0, 60), reference: null };
}

/* ------------------------------------------------------------------ */
/* Rendering a plan into content blocks                                */
/* ------------------------------------------------------------------ */

function hostOf(u) {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return "";
  }
}
function domainListed(url, list) {
  const h = hostOf(url);
  return !!h && (list ?? []).some((d) => {
    const dom = String(d).toLowerCase().split("/")[0].replace(/^www\./, "");
    return h === dom || h.endsWith(`.${dom}`) || h === `www.${dom}`;
  });
}

function toolInfo(body) {
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const ws = tools.find((t) => t?.name === "web_search" || String(t?.type ?? "").startsWith("web_search_"));
  const wf = tools.find((t) => t?.name === "web_fetch" || String(t?.type ?? "").startsWith("web_fetch_"));
  return {
    search: ws ? { type: ws.type, maxUses: ws.max_uses ?? Infinity, blocked: ws.blocked_domains ?? [], allowed: ws.allowed_domains ?? null } : null,
    fetch: wf ? { type: wf.type, maxUses: wf.max_uses ?? Infinity, blocked: wf.blocked_domains ?? [], allowed: wf.allowed_domains ?? null, citations: !!wf.citations?.enabled } : null,
  };
}

function formatPageAge(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

const b64 = (s) => Buffer.from(s, "utf8").toString("base64");

/** Executes a plan against the request's tools and scenario. Returns blocks (without per-response thinking) + stats. */
function renderPlan({ plan, job, tools, scenario, prompt, attemptId }) {
  const blocks = [];
  const searches = [];
  const fetches = [];
  const docs = []; // fetched documents in conversation order (citation document_index)
  const results = new Map(); // url -> title (search results seen)
  const inContext = new Set((prompt.match(/https?:\/\/[^\s)>"']+/g) ?? []).map((u) => u.replace(/[.,;]+$/, "")));
  let searchUses = 0;
  let fetchUses = 0;
  let n = 0;
  const toolId = () => `srvtoolu_mock${attemptId}_${String(++n).padStart(2, "0")}`;

  const fetchUrl = (url) => {
    if (!tools.fetch || scenario === "no_search") return;
    if (!inContext.has(url)) return; // Claude only fetches URLs already in the conversation
    const id = toolId();
    blocks.push({ type: "server_tool_use", id, name: "web_fetch", input: { url }, caller: { type: "direct" } });
    const fail = (code) => {
      fetches.push({ url, ok: false, errorCode: code, blockIndex: blocks.length });
      blocks.push({ type: "web_fetch_tool_result", tool_use_id: id, content: { type: "web_fetch_tool_result_error", error_code: code }, caller: { type: "direct" } });
    };
    if (fetchUses >= tools.fetch.maxUses) return fail("max_uses_exceeded");
    fetchUses++;
    if (domainListed(url, tools.fetch.blocked) || (tools.fetch.allowed && !domainListed(url, tools.fetch.allowed))) return fail("url_not_allowed");
    if (scenario === "fetch_error") return fail("url_not_accessible");
    const page = pageFor(url);
    if (!page) return fail("url_not_accessible");
    const retrievedAt = new Date().toISOString();
    const document = page.pdf
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(`%PDF-1.4\n% FIXTURE TEST DATA (mock)\n${page.text}\n%%EOF\n`) }, title: page.title, citations: tools.fetch.citations ? { enabled: true } : null }
      : { type: "document", source: { type: "text", media_type: "text/plain", data: page.text }, title: page.title, citations: tools.fetch.citations ? { enabled: true } : null };
    docs.push({ url, page, index: docs.length });
    fetches.push({ url, ok: true, errorCode: null, blockIndex: blocks.length });
    blocks.push({ type: "web_fetch_tool_result", tool_use_id: id, content: { type: "web_fetch_result", url, content: document, retrieved_at: retrievedAt }, caller: { type: "direct" } });
  };

  for (const step of plan) {
    if (step.search != null) {
      if (!tools.search || scenario === "no_search") continue;
      const id = toolId();
      blocks.push({ type: "server_tool_use", id, name: "web_search", input: { query: step.search }, caller: { type: "direct" } });
      const fail = (code) => {
        searches.push({ query: step.search, ok: false, errorCode: code, resultCount: 0, blockIndex: blocks.length });
        blocks.push({ type: "web_search_tool_result", tool_use_id: id, content: { type: "web_search_tool_result_error", error_code: code }, caller: { type: "direct" } });
      };
      if (searchUses >= tools.search.maxUses) {
        fail("max_uses_exceeded");
        continue;
      }
      searchUses++;
      if (scenario === "tool_error") {
        fail("too_many_requests");
        continue;
      }
      const urls = (scenario === "empty" ? [] : step.results).filter(
        (u) => !domainListed(u, tools.search.blocked) && (!tools.search.allowed || domainListed(u, tools.search.allowed)),
      );
      const content = urls.map((u) => {
        const p = pageFor(u);
        results.set(u, p.title);
        inContext.add(u);
        return { type: "web_search_result", url: u, title: p.title, encrypted_content: b64(`mock-encrypted|${attemptId}|${u}`), page_age: formatPageAge(p.publishedAt) };
      });
      searches.push({ query: step.search, ok: true, errorCode: null, resultCount: content.length, blockIndex: blocks.length });
      blocks.push({ type: "web_search_tool_result", tool_use_id: id, content, caller: { type: "direct" } });
      continue;
    }
    if (step.fetch) {
      fetchUrl(step.fetch);
      continue;
    }
    if (step.fetchSeed) {
      const seed = [...inContext].find((u) => step.fetchSeed.test(u));
      if (seed) fetchUrl(seed);
      continue;
    }
    if (step.say != null) {
      const citations = [];
      for (const [url, quote, via] of step.cite ?? []) {
        const doc = docs.find((d) => d.url === url);
        if (doc && via !== "search" && tools.fetch?.citations) {
          const start = doc.page.text.indexOf(quote);
          if (start < 0) throw new Error(`mock plan bug: quote not in ${url}: ${quote}`);
          if (doc.page.pdf) {
            citations.push({ type: "page_location", cited_text: quote, document_index: doc.index, document_title: doc.page.title, start_page_number: 1, end_page_number: 2, file_id: null });
          } else {
            citations.push({ type: "char_location", cited_text: quote, document_index: doc.index, document_title: doc.page.title, start_char_index: start, end_char_index: start + quote.length, file_id: null });
          }
        } else if (results.has(url)) {
          // Web search cited_text: up to 150 characters, marked "..." when cut (as in the API docs example).
          const cited = quote.length > 150 ? `${quote.slice(0, 150)}...` : quote;
          citations.push({ type: "web_search_result_location", url, title: results.get(url), encrypted_index: b64(`mock-index|${attemptId}|${url}|${quote.slice(0, 24)}`), cited_text: cited });
        }
      }
      blocks.push({ type: "text", text: step.say, citations: citations.length ? citations : null });
    }
  }
  return { blocks, searches, fetches, docs: docs.map((d) => d.url) };
}

/** Indices where a response may end with pause_turn (right after a tool result, before more content). */
function splitCandidates(blocks) {
  const out = [];
  for (let i = 1; i < blocks.length; i++) {
    if (/_tool_result$/.test(blocks[i - 1].type)) out.push(i);
  }
  return out;
}

/** Split for interrupt: after the first fetch result that follows a successful search (else after the first search). */
function interruptSplit(blocks) {
  let sawSearch = false;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) sawSearch = true;
    if (sawSearch && b.type === "web_fetch_tool_result" && b.content?.type === "web_fetch_result" && i + 1 < blocks.length) return i + 1;
  }
  return splitCandidates(blocks)[0] ?? null;
}

/* ------------------------------------------------------------------ */
/* Request validation helpers                                          */
/* ------------------------------------------------------------------ */

function norm(v) {
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v).sort()) {
      if (v[k] === null || v[k] === undefined) continue;
      o[k] = norm(v[k]);
    }
    return o;
  }
  return v;
}

function diffContent(sent, issued) {
  const s = Array.isArray(sent) ? sent : [{ type: "text", text: String(sent ?? "") }];
  if (s.length !== issued.length) return `has ${s.length} content blocks, the paused response had ${issued.length}`;
  for (let i = 0; i < issued.length; i++) {
    const a = JSON.stringify(norm(s[i]));
    const b = JSON.stringify(norm(issued[i]));
    if (a === b) continue;
    const t = issued[i].type;
    if (t === "web_search_tool_result" && JSON.stringify(norm(s[i]?.content)) !== JSON.stringify(norm(issued[i].content))) return `block ${i} (web_search_tool_result): encrypted_content or results were modified`;
    if (t === "thinking") return `block ${i} (thinking): signature or text was modified`;
    return `block ${i} (${t}) differs from the paused response`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* SSE / JSON output                                                   */
/* ------------------------------------------------------------------ */

function chunks(s, size) {
  const out = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out.length ? out : [""];
}

function usageFor(part, bodyText) {
  const outChars = part.content.reduce((n, b) => n + (b.type === "text" ? b.text.length : 0) + (b.type === "server_tool_use" ? JSON.stringify(b.input).length : 0), 0);
  return {
    input_tokens: Math.ceil(bodyText.length / 4),
    output_tokens: Math.ceil(outChars / 4) + 40,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    server_tool_use: { web_search_requests: part.searchRequests, web_fetch_requests: part.fetchRequests },
  };
}

function messageObject(id, model, part, stopReason, usage) {
  return {
    id,
    type: "message",
    role: "assistant",
    model,
    content: part.content,
    stop_reason: stopReason,
    stop_sequence: null,
    stop_details: null,
    container: null,
    context_management: null,
    diagnostics: null,
    usage: { ...usage, cache_creation: null, inference_geo: null, iterations: null, fallback_credit: null, output_tokens_details: null, service_tier: "standard", speed: "standard" },
  };
}

function writeSSE(res, id, model, part, stopReason, usage) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "request-id": `req_${id}` });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const start = messageObject(id, model, { content: [] }, null, { ...usage, output_tokens: 1, server_tool_use: null });
  ev("message_start", { message: start });
  ev("ping", {});
  part.content.forEach((block, index) => {
    switch (block.type) {
      case "thinking":
        ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
        ev("content_block_delta", { index, delta: { type: "signature_delta", signature: block.signature } });
        break;
      case "text":
        ev("content_block_start", { index, content_block: { type: "text", text: "", citations: null } });
        for (const citation of block.citations ?? []) ev("content_block_delta", { index, delta: { type: "citations_delta", citation } });
        for (const text of chunks(block.text, 24)) ev("content_block_delta", { index, delta: { type: "text_delta", text } });
        break;
      case "server_tool_use": {
        ev("content_block_start", { index, content_block: { type: "server_tool_use", id: block.id, name: block.name, input: {}, caller: block.caller } });
        const json = JSON.stringify(block.input);
        const cut = Math.max(1, Math.floor(json.length / 2));
        ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: json.slice(0, cut) } });
        ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: json.slice(cut) } });
        break;
      }
      default:
        ev("content_block_start", { index, content_block: block });
    }
    ev("content_block_stop", { index });
  });
  ev("message_delta", { delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null }, usage, context_management: null });
  ev("message_stop", {});
  res.end();
}

function sendError(res, status, type, message, headers = {}) {
  const requestId = `req_mock_err_${Date.now().toString(36)}`;
  res.writeHead(status, { "content-type": "application/json", "request-id": requestId, ...headers });
  res.end(JSON.stringify({ type: "error", error: { type, message }, request_id: requestId }));
}

function sendJson(res, status, data) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data, null, 2));
}

async function readBody(req) {
  const parts = [];
  for await (const c of req) parts.push(c);
  return Buffer.concat(parts).toString("utf8");
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

/**
 * Start the mock. Returns { url, port, setScenario(opts), scenario(), requests(), reset(), close() }.
 * @param {{ port?: number, scenario?: string, scope?: string, only?: string|null, pauses?: number, failAttempts?: number, log?: (m: string) => void }} [opts]
 */
export async function startMockAnthropic(opts = {}) {
  const log = opts.log ?? (() => {});
  let state;
  let records = [];
  let seq = 0;
  let attemptSeq = 0;
  const attempts = new Map(); // attemptId -> attempt
  const bySignature = new Map(); // thinking signature -> { attemptId, part }
  let jobAttempts = new Map(); // job key -> fresh attempts under the current scenario

  function setScenario(o = {}) {
    const scenario = o.scenario ?? "ok";
    if (!SCENARIOS.includes(scenario)) throw new Error(`unknown mock scenario "${scenario}" (one of ${SCENARIOS.join(", ")})`);
    state = {
      scenario,
      scope: o.scope ?? DEFAULT_SCOPE[scenario] ?? "all",
      only: o.only ?? null,
      pauses: Math.max(1, Number(o.pauses ?? 1)),
      failAttempts: Math.max(0, Number(o.failAttempts ?? 1)),
      // Delay before answering each /v1/messages request (lets a browser test see a batch while it is running).
      latencyMs: Math.max(0, Math.min(30000, Number(o.latencyMs ?? 0))),
    };
    jobAttempts = new Map();
    log(`mock-anthropic: scenario ${JSON.stringify(state)}`);
    return { ...state };
  }
  setScenario({ scenario: opts.scenario ?? process.env.MOCK_ANTHROPIC_SCENARIO ?? "ok", scope: opts.scope, only: opts.only, pauses: opts.pauses, failAttempts: opts.failAttempts, latencyMs: opts.latencyMs });

  function scenarioFor(job) {
    const inScope = state.scope === "all" || state.scope === job.kind;
    const matches = !state.only || state.only === job.key;
    return inScope && matches ? state.scenario : "ok";
  }

  function issue(res, rec, attempt, partIndex, stream, model, bodyText) {
    const [a, b] = attempt.parts[partIndex];
    const blocks = attempt.blocks.slice(a, b);
    const signature = `mock-sig.${attempt.id}.${partIndex}.${b64(`${attempt.key}|${partIndex}`).replace(/=+$/, "")}`;
    bySignature.set(signature, { attemptId: attempt.id, part: partIndex });
    const content = [{ type: "thinking", thinking: "", signature }, ...blocks];
    const last = partIndex === attempt.parts.length - 1;
    const stopReason = last ? "end_turn" : "pause_turn";
    const inPart = (x) => x.blockIndex >= a && x.blockIndex < b;
    const partSearches = attempt.searches.filter(inPart);
    const partFetches = attempt.fetches.filter(inPart);
    const part = {
      content,
      searchRequests: partSearches.filter((s) => s.ok).length,
      fetchRequests: partFetches.filter((f) => f.ok).length,
    };
    attempt.issued[partIndex] = content;
    const id = `msg_mock_${String(++seq).padStart(4, "0")}`;
    const usage = usageFor(part, bodyText);
    Object.assign(rec, {
      status: 200,
      messageId: id,
      stopReason,
      part: partIndex,
      parts: attempt.parts.length,
      searches: partSearches.map(({ query, ok, errorCode, resultCount }) => ({ query, ok, errorCode, resultCount })),
      fetches: partFetches.map(({ url, ok, errorCode }) => ({ url, ok, errorCode })),
    });
    if (stream) writeSSE(res, id, model, part, stopReason, usage);
    else sendJson(res, 200, messageObject(id, model, part, stopReason, usage));
  }

  async function handleMessages(req, res, url) {
    const rec = { seq: records.length + 1, at: new Date().toISOString(), path: url.pathname + url.search, scenario: state.scenario, status: null };
    records.push(rec);
    // The API accepts the key as `x-api-key` or as `Authorization: Bearer <key>` (what SDK 1.x sends for apiKey).
    const bearer = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ""))?.[1]?.trim();
    const key = typeof req.headers["x-api-key"] === "string" && req.headers["x-api-key"] ? req.headers["x-api-key"] : bearer;
    rec.apiKeyPresent = typeof key === "string" && key.length > 0;
    rec.authScheme = req.headers["x-api-key"] ? "x-api-key" : bearer ? "bearer" : null;
    rec.anthropicVersion = req.headers["anthropic-version"] ?? null;
    rec.betaHeader = req.headers["anthropic-beta"] ?? null;
    const fail = (status, type, message, headers) => {
      rec.status = status;
      rec.error = { type, message };
      sendError(res, status, type, message, headers);
    };
    const bodyText = await readBody(req);
    if (!rec.apiKeyPresent) return fail(401, "authentication_error", "x-api-key header is required");
    if (key === "bad-key") return fail(401, "authentication_error", "invalid x-api-key");
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return fail(400, "invalid_request_error", "Request body is not valid JSON");
    }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    rec.model = body.model ?? null;
    rec.stream = body.stream === true;
    rec.maxTokens = body.max_tokens ?? null;
    rec.thinking = body.thinking ?? null;
    rec.effort = body.output_config?.effort ?? null;
    rec.fallbacks = body.fallbacks ?? null;
    rec.tools = (Array.isArray(body.tools) ? body.tools : []).map((t) => ({
      type: t.type,
      name: t.name,
      max_uses: t.max_uses ?? null,
      allowed_callers: t.allowed_callers ?? null,
      blocked_domains: t.blocked_domains ?? null,
      allowed_domains: t.allowed_domains ?? null,
      citations: t.citations ?? null,
      user_location: t.user_location ?? null,
    }));
    rec.messageRoles = messages.map((m) => m.role);
    const prompt = firstUserText(messages);
    const job = classifyJob(prompt);
    Object.assign(rec, { jobKind: job.kind, jobKey: job.key, jobName: job.name, reference: job.reference ?? null, promptHead: prompt.slice(0, 200) });

    // --- Request validation (mirrors API 400/404 rules relevant to this app) ---
    if (typeof body.model !== "string" || !body.model) return fail(400, "invalid_request_error", "model: Field required");
    if (!KNOWN_MODELS.has(body.model)) return fail(404, "not_found_error", `model: ${body.model}`);
    if (typeof body.max_tokens !== "number") return fail(400, "invalid_request_error", "max_tokens: Field required");
    if (!messages.length || messages[0].role !== "user") return fail(400, "invalid_request_error", "messages: first message must use the \"user\" role");
    if (STRICT_THINKING_MODELS.has(body.model) && body.thinking && body.thinking.type !== "adaptive")
      return fail(400, "invalid_request_error", `thinking.type "${body.thinking.type}" is not supported for this model; use adaptive thinking and output_config.effort`);
    if (STRICT_THINKING_MODELS.has(body.model) && (body.tool_choice?.type === "any" || body.tool_choice?.type === "tool"))
      return fail(400, "invalid_request_error", 'tool_choice: type "tool" and "any" are not supported for this model.');
    if (rec.anthropicVersion >= "2026-10-21" && ["temperature", "top_p", "top_k"].some((k) => k in body))
      return fail(400, "invalid_request_error", "temperature, top_p and top_k are not supported in this API version");
    if (body.fallbacks != null && !String(rec.betaHeader ?? "").includes("server-side-fallback-2026-07-01"))
      return fail(400, "invalid_request_error", "fallbacks: requires the server-side-fallback-2026-07-01 beta");
    for (const t of body.tools ?? []) {
      if (t.allowed_domains && t.blocked_domains) return fail(400, "invalid_request_error", `tools.${t.name}: use either allowed_domains or blocked_domains, not both`);
      if (t.allowed_callers && !/_20260209$|_2026\d{4}$/.test(String(t.type))) return fail(400, "invalid_request_error", `tools.${t.name}: allowed_callers requires a 2026 tool version`);
    }

    const stream = body.stream === true;
    const firstAssistant = messages.findIndex((m) => m.role === "assistant");

    // --- Fresh request: a new research attempt ---
    if (firstAssistant === -1) {
      rec.fresh = true;
      const scenario = scenarioFor(job);
      rec.scenario = scenario;
      if (scenario === "auth") return fail(401, "authentication_error", "invalid x-api-key");
      if (scenario === "overloaded") return fail(529, "overloaded_error", "Overloaded (mock)", { "retry-after-ms": "20" });
      const attemptNo = (jobAttempts.get(job.key) ?? 0) + 1;
      jobAttempts.set(job.key, attemptNo);
      const id = ++attemptSeq;
      const rendered = renderPlan({ plan: planFor(job, scenario), job, tools: toolInfo(body), scenario, prompt, attemptId: id });
      const n = rendered.blocks.length;
      let cuts = [];
      let interrupt = false;
      if (scenario === "pause_turn") {
        const cand = splitCandidates(rendered.blocks);
        for (let k = 1; k <= state.pauses; k++) {
          const c = cand[Math.min(cand.length - 1, Math.floor((k * cand.length) / (state.pauses + 1)))];
          if (c != null && !cuts.includes(c)) cuts.push(c);
        }
        cuts.sort((x, y) => x - y);
      } else if (scenario === "interrupt_then_ok" && attemptNo <= state.failAttempts) {
        const c = interruptSplit(rendered.blocks);
        if (c != null) {
          cuts = [c];
          interrupt = true;
        }
      }
      const bounds = [0, ...cuts, n];
      const parts = bounds.slice(0, -1).map((a, i) => [a, bounds[i + 1]]);
      const attempt = { id, key: job.key, attemptNo, scenario, interrupt, parts, issued: [], ...rendered };
      attempts.set(id, attempt);
      Object.assign(rec, { attemptId: id, attemptNo });
      log(`mock-anthropic: ${job.key} attempt ${attemptNo} (${scenario}) → ${parts.length} part(s)`);
      return issue(res, rec, attempt, 0, stream, body.model, bodyText);
    }

    // --- Continuation of a paused turn ---
    rec.fresh = false;
    const tail = messages.slice(firstAssistant);
    const problems = [];
    if (tail.some((m) => m.role !== "assistant")) problems.push("a new user message was added after the paused assistant turn (send the paused content back with no new user message)");
    const assistants = tail.filter((m) => m.role === "assistant");
    let attempt = null;
    assistants.forEach((m, i) => {
      const blocks = Array.isArray(m.content) ? m.content : [];
      const sig = blocks.find((x) => x?.type === "thinking")?.signature;
      const ref = sig ? bySignature.get(sig) : null;
      if (!ref) {
        problems.push(`assistant message ${i + 1}: not a paused response from this server (thinking block missing or changed)`);
        return;
      }
      const a = attempts.get(ref.attemptId);
      if (attempt && attempt !== a) problems.push(`assistant message ${i + 1} belongs to a different research turn`);
      attempt = a;
      if (ref.part !== i) problems.push(`assistant message ${i + 1} is paused part ${ref.part + 1} (out of order)`);
      const d = diffContent(m.content, a.issued[ref.part] ?? []);
      if (d) problems.push(`assistant message ${i + 1}: ${d}`);
    });
    rec.continuation = { assistantMessages: assistants.length, extraUserMessage: tail.some((m) => m.role !== "assistant"), problems };
    if (!attempt) return fail(400, "invalid_request_error", `messages: ${problems.join("; ") || "unknown assistant content"}`);
    Object.assign(rec, { attemptId: attempt.id, attemptNo: attempt.attemptNo, scenario: attempt.scenario });
    if (problems.length) return fail(400, "invalid_request_error", `messages: ${problems.join("; ")}`);
    const next = assistants.length;
    if (attempt.interrupt) return fail(529, "overloaded_error", "Overloaded (mock interrupt after partial results)", { "retry-after-ms": "20" });
    if (next >= attempt.parts.length) return fail(400, "invalid_request_error", "messages: the final assistant turn already ended (end_turn); nothing to continue");
    return issue(res, rec, attempt, next, stream, body.model, bodyText);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    try {
      if (req.method === "POST" && url.pathname === "/v1/messages") {
        if (state.latencyMs) await new Promise((r) => setTimeout(r, state.latencyMs));
        return await handleMessages(req, res, url);
      }
      if (req.method === "GET" && url.pathname === "/__requests") return sendJson(res, 200, records);
      if (req.method === "GET" && url.pathname === "/__scenario") return sendJson(res, 200, state);
      if (req.method === "GET" && url.pathname === "/__health") return sendJson(res, 200, { ok: true, testData: true });
      if (req.method === "POST" && url.pathname === "/__scenario") {
        const text = await readBody(req);
        try {
          return sendJson(res, 200, setScenario(text ? JSON.parse(text) : {}));
        } catch (e) {
          return sendJson(res, 400, { error: String(e?.message ?? e) });
        }
      }
      if (req.method === "POST" && url.pathname === "/__reset") {
        await readBody(req);
        records = [];
        attempts.clear();
        bySignature.clear();
        return sendJson(res, 200, setScenario({ scenario: "ok" }));
      }
      return sendError(res, 404, "not_found_error", `Not found: ${req.method} ${url.pathname}`);
    } catch (e) {
      log(`mock-anthropic: internal error ${e?.stack ?? e}`);
      if (!res.headersSent) sendError(res, 500, "api_error", `mock internal error: ${String(e?.message ?? e)}`);
      else res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  return {
    url: base,
    port,
    setScenario,
    scenario: () => ({ ...state }),
    /** Recorded requests (never includes the API key value). */
    requests: () => records.map((r) => ({ ...r })),
    reset() {
      records = [];
      attempts.clear();
      bySignature.clear();
      setScenario({ scenario: "ok" });
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

/** Searches the mock executed for one job key, in order (optionally one attempt only). */
export function executedSearches(requests, jobKey, attemptNo = null) {
  return requests
    .filter((r) => r.jobKey === jobKey && r.status === 200 && (attemptNo == null || r.attemptNo === attemptNo))
    .flatMap((r) => (r.searches ?? []).map((s) => s.query));
}

// Standalone mode.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const mock = await startMockAnthropic({ port: Number(arg("--port") ?? 0), scenario: arg("--scenario"), log: (m) => console.log(m) });
  console.log(`Mock Anthropic API (TEST DATA) listening on ${mock.url} — set ANTHROPIC_BASE_URL=${mock.url} and ANTHROPIC_API_KEY=test-key`);
}
