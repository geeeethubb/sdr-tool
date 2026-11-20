// Live verification of the first research batch against the REAL Anthropic API (Claude + hosted web search).
// This bills the Anthropic account for model tokens and web searches. It never prints the key.
//
//   npm run build
//   ANTHROPIC_API_KEY=sk-ant-... npm run verify:live            # or put the key in .env.local
//   npm run verify:live -- --timeout-min 120                    # longer wait for slow runs
//
// What it does:
//  - refuses to run without ANTHROPIC_API_KEY (from the shell or .env.local); ANTHROPIC_MODEL is passed through when set
//  - starts the production server on an isolated temporary database (./data is never touched) with only the Anthropic
//    key: BRAVE_* and other vendors' keys, APOLLO_API_KEY and SEARCH_PROVIDER are unset; ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN
//    are forced empty, also over .env.local (real API only)
//  - launches the first batch (Mary's Gone Crackers, World Pantry, True Story Foods → three East Bay searches), waits
//  - prints per seed: whether a live search ran (searches executed), brief status, qualified East Bay facility count
//    (split into matches from this live search and saved public research already loaded), and one cited match from
//    the live search (facility, operator, address + source + date, what happens + source + quote, reason, who to ask
//    for, opening question); saved records are never shown as the example
//  - writes test-results/live-batch.json (and the server log, both with the key redacted)
// Exit code: 0 when every seed ran a live search and every run finished as succeeded/partial/needs_selection
// (discovery: succeeded, 0 matches allowed only after a search); 1 otherwise; 2 when it refused to run.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT, makeClient, startServer, tempDir } from "./lib/server.mjs";
import { liveServerEnv, qualifiedLine, splitMatches } from "./lib/live-verify.mjs";

const require = createRequire(import.meta.url);
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const TIMEOUT_MIN = Number(arg("--timeout-min", "90"));
const PLACEHOLDERS = new Set(["", "your-anthropic-api-key", "test-key", "bad-key"]);

/* ---------------- Key (never printed) ---------------- */
function resolveKey() {
  let key = (process.env.ANTHROPIC_API_KEY ?? "").trim();
  let model = (process.env.ANTHROPIC_MODEL ?? "").trim();
  let from = "environment";
  if (!key) {
    try {
      const { loadEnvConfig } = require("@next/env");
      const { combinedEnv } = loadEnvConfig(ROOT, false, { info() {}, error() {}, warn() {} });
      key = String(combinedEnv.ANTHROPIC_API_KEY ?? "").trim();
      model = model || String(combinedEnv.ANTHROPIC_MODEL ?? "").trim();
      from = ".env.local";
    } catch {
      /* no env files */
    }
  }
  return { key, model, from };
}

const { key: KEY, model: MODEL_OVERRIDE, from: KEY_FROM } = resolveKey();
const redact = (s) => (KEY ? String(s).split(KEY).join("[redacted]") : String(s));
const out = (...a) => console.log(redact(a.join(" ")));

if (PLACEHOLDERS.has(KEY)) {
  console.error(
    "verify:live needs a real ANTHROPIC_API_KEY (Claude Messages API with web search enabled for the organization).\n" +
      "Set it in the shell or in .env.local, then run: npm run build && npm run verify:live\n" +
      "Nothing was run.",
  );
  process.exit(2);
}
if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
  console.error("No production build found. Run `npm run build` first. Nothing was run.");
  process.exit(2);
}

/* ---------------- Server on an isolated database ---------------- */
const dir = tempDir("live-batch");
const dbPath = path.join(dir, "sdr.sqlite");
out(`Live batch verification — real Anthropic API (billed). Key from ${KEY_FROM} (not shown).`);
out(`Temporary database: ${dbPath}`);
const srv = await startServer({
  dbPath,
  label: "live",
  // ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN are "" (not removed), so .env.local cannot point the key at a mock.
  env: liveServerEnv({ key: KEY, model: MODEL_OVERRIDE }),
});
const api = makeClient(srv.url);
const terminal = new Set(["succeeded", "partial", "pending", "blocked", "failed", "needs_selection"]);
const report = { startedAt: new Date().toISOString(), dbPath, model: null, runs: [], seeds: [], verdict: null };
let exitCode = 1;

function short(s, n = 160) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}
const dateOf = (iso) => (iso ? String(iso).slice(0, 10) : "date unknown");

try {
  const ws = (await api("GET", "/api/workspace")).data;
  const ps = ws?.providers?.search;
  report.model = ps?.model ?? null;
  out(`Research provider: ${ps?.label ?? "unknown"}`);
  if (ps?.provider !== "claude") throw new Error(`The server did not select Claude for research (provider ${ps?.provider}); check ANTHROPIC_API_KEY.`);

  await api("POST", "/api/batch/launch");
  out(`Launched the first batch. Waiting up to ${TIMEOUT_MIN} min (each run is time-limited by SDR_RUN_TIMEOUT_MS)…`);
  const t0 = Date.now();
  let batch = null;
  let last = "";
  while (Date.now() - t0 < TIMEOUT_MIN * 60000) {
    batch = (await api("GET", "/api/batch")).data;
    const line = (batch?.runs ?? []).map((r) => `${r.slot}:${r.status}`).join("  ");
    if (line !== last) {
      out(`  [${Math.round((Date.now() - t0) / 1000)}s] ${line}`);
      last = line;
    }
    if ((batch?.runs ?? []).length === 6 && batch.runs.every((r) => terminal.has(r.status))) break;
    await new Promise((r) => setTimeout(r, 15000));
  }
  const runs = batch?.runs ?? [];
  if (!(runs.length === 6 && runs.every((r) => terminal.has(r.status)))) out("Timed out before every run finished; reporting what is done.");
  const bySlot = Object.fromEntries(runs.map((r) => [r.slot, r]));

  const problems = [];
  for (const s of [1, 2, 3]) {
    const company = (await api("GET", `/api/runs/${bySlot[s]?.id}`)).data ?? bySlot[s] ?? {};
    const lastAttempt = (company.attempts ?? []).at(-1) ?? null;
    const executed = company.queries?.length ? company.queries : (lastAttempt?.queries ?? []);
    const brief = company.outputBriefId ? (await api("GET", `/api/briefs/${company.outputBriefId}`)).data : null;
    const disc = (await api("GET", `/api/runs/${bySlot[s + 3]?.id}`)).data ?? bySlot[s + 3] ?? {};
    const search = disc.savedSearchId ? (await api("GET", `/api/searches/${disc.savedSearchId}`)).data : null;
    const results = search?.results ?? [];
    // Saved public research already loaded for the territory is listed too: only live matches count as live proof.
    const split = splitMatches(results);
    const cited = split.cited;
    const liveSearch = company.mode === "live" && executed.length > 0;
    const discSearches = disc.queries ?? [];

    const seed = {
      slot: s,
      label: company.label,
      company: {
        status: company.status,
        statusReason: company.statusReason ?? null,
        provider: company.provider ?? null,
        mode: company.mode ?? null,
        liveSearchRan: liveSearch,
        searchesExecuted: executed,
        attempts: (company.attempts ?? []).map((a) => ({ attemptNo: a.attemptNo, status: a.status, searches: a.queries?.length ?? 0, error: a.error })),
        brief: brief && {
          id: brief.id,
          status: brief.status,
          provenance: brief.provenance,
          asOf: brief.asOf,
          headline: brief.headline,
          facility: brief.facilityName,
          city: brief.city,
          state: brief.state,
          territoryStatus: brief.territoryStatus,
          whatHappensHere: brief.content?.site?.whatHappensHere?.text ?? null,
          keyUnknown: brief.content?.keyUnknown ?? null,
          liveSources: [...new Set((brief.evidence ?? []).filter((e) => e.provenance === "live" && e.source?.url).map((e) => e.source.url))],
        },
      },
      discovery: {
        status: disc.status,
        statusReason: disc.statusReason ?? null,
        mode: disc.mode ?? null,
        searchesExecuted: discSearches,
        qualifiedFacilities: search?.resultCount ?? disc.resultCount ?? null,
        qualifiedFromLiveSearch: search ? split.live : null,
        qualifiedFromSaved: search ? split.saved : null,
        searchedSummary: search?.searchedSummary ?? null,
        matches: results.map((r) => ({
          facility: r.facility.name,
          operator: r.facility.operatorName,
          city: r.facility.city,
          territory: r.facility.territoryStatus,
          provenance: r.provenance,
        })),
        example: cited && {
          provenance: cited.provenance,
          facility: cited.facility.name,
          operator: cited.facility.operatorName,
          address: cited.addressClaim && { text: cited.addressClaim.text, quote: cited.addressClaim.quote, source: cited.addressClaim.source?.url ?? null, retrievedAt: (cited.addressClaim.retrievedAt ?? cited.addressClaim.source?.retrievedAt) ?? null, publishedAt: cited.addressClaim.source?.publishedAt ?? null },
          whatHappens: cited.whatHappens && { text: cited.whatHappens.text, quote: cited.whatHappens.quote, source: cited.whatHappens.source?.url ?? null, retrievedAt: (cited.whatHappens.retrievedAt ?? cited.whatHappens.source?.retrievedAt) ?? null },
          reason: cited.matchReason,
          askFor: cited.askFor,
          openingQuestion: cited.openingQuestion,
          phone: cited.facility.bestPhone?.display ?? null,
        },
      },
    };
    report.seeds.push(seed);

    out(`\n── ${s}. ${company.label ?? `Seed ${s}`}`);
    out(`   Live search ran: ${liveSearch ? `yes — ${executed.length} search${executed.length === 1 ? "" : "es"} executed` : "NO"}${executed.length ? ` (e.g. “${short(executed[0], 80)}”)` : ""}`);
    out(`   Brief: ${company.status}${company.statusReason ? ` — ${short(company.statusReason)}` : ""}`);
    if (brief) out(`          ${short(brief.headline)} [${brief.provenance}, ${brief.city ?? "?"}, ${brief.state ?? "?"}, territory ${brief.territoryStatus ?? "?"}]`);
    const qualified = search ? qualifiedLine(split) : `qualified facilities: ${disc.resultCount ?? "—"}`;
    out(`   East Bay search: ${disc.status}${disc.statusReason ? ` — ${short(disc.statusReason)}` : ""}; ${discSearches.length} search${discSearches.length === 1 ? "" : "es"} executed; ${qualified}`);
    if (cited) {
      out(`   Example match: ${cited.facility.name}${cited.facility.operatorName ? ` (operator: ${cited.facility.operatorName})` : ""} [${cited.provenance}]`);
      if (cited.addressClaim) out(`     Address: ${short(cited.addressClaim.text)} — ${cited.addressClaim.source?.url ?? "no source"} (retrieved ${dateOf(cited.addressClaim.retrievedAt ?? cited.addressClaim.source?.retrievedAt)})`);
      if (cited.whatHappens) {
        out(`     What happens: ${short(cited.whatHappens.text)} — ${cited.whatHappens.source?.url ?? "no source"} (retrieved ${dateOf(cited.whatHappens.retrievedAt ?? cited.whatHappens.source?.retrievedAt)})`);
        if (cited.whatHappens.quote) out(`       Quote: “${short(cited.whatHappens.quote, 200)}”`);
      }
      out(`     Reason: ${short(cited.matchReason)}`);
      out(`     Ask for: ${cited.askFor ?? "—"}`);
      out(`     Opening question: ${cited.openingQuestion ?? "—"}`);
    } else if (split.saved > 0) {
      out(`   No live-qualified match (saved matches only: ${split.saved}).`);
    } else if (disc.status === "succeeded") {
      out(`   No qualified East Bay facility. ${short(search?.searchedSummary ?? "", 220)}`);
    }

    if (!liveSearch) problems.push(`seed ${s}: no live search executed`);
    if (!["succeeded", "partial", "needs_selection"].includes(company.status)) problems.push(`seed ${s}: brief ${company.status}`);
    if (disc.status !== "succeeded") problems.push(`seed ${s}: East Bay search ${disc.status}`);
    if (disc.status === "succeeded" && discSearches.length === 0) problems.push(`seed ${s}: East Bay search reported without an executed search`);
  }

  report.runs = runs.map((r) => ({ slot: r.slot, label: r.label, status: r.status, statusReason: r.statusReason, mode: r.mode, provider: r.provider, queries: r.queries, resultCount: r.resultCount, attemptCount: r.attemptCount }));
  const after = (await api("GET", "/api/workspace")).data;
  report.lastSetupError = after?.providers?.search?.lastSetupError ?? null;
  if (report.lastSetupError) out(`\nSetup needed: ${report.lastSetupError.message}`);
  report.verdict = problems.length ? { ok: false, problems } : { ok: true, problems: [] };
  out(`\n${problems.length ? `NOT VERIFIED:\n- ${problems.join("\n- ")}` : "VERIFIED: every seed ran a live search; briefs and East Bay searches finished."}`);
  exitCode = problems.length ? 1 : 0;
} catch (e) {
  report.verdict = { ok: false, problems: [String(e?.message ?? e)] };
  out(`\nERROR: ${e?.message ?? e}`);
  exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  await srv.stop();
  fs.mkdirSync(path.join(ROOT, "test-results"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "test-results", "live-batch.json"), redact(JSON.stringify(report, null, 2)));
  fs.writeFileSync(path.join(ROOT, "test-results", "live-batch-server.log"), redact(srv.log()));
  out(`\nWrote test-results/live-batch.json and test-results/live-batch-server.log. Workspace kept at ${dbPath}`);
  out(`(open it with SDR_DB_PATH="${dbPath}" npm start)`);
}
process.exit(exitCode);
