/**
 * The real ClaudeWebResearch (scripted `send`, no network) through the real run executor and discovery orchestrator:
 *  - a research turn cut off at max_tokens / model_context_window_exceeded is a Retry with partial results, never a
 *    final "0 matches" (that needs a finished search and qualification pass);
 *  - the run's soft deadline stops Claude before the hard time limit, so the matches from earlier requests are saved
 *    instead of being discarded by the hard stop.
 * getResearchProvider is the only mock. Temp databases; the only key value is "test-key".
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";

const h = vi.hoisted(() => ({ research: null as null | import("@/lib/research/types").WebResearchProvider }));
vi.mock("@/lib/research/providers", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/research/providers")>();
  return { ...real, getResearchProvider: () => h.research };
});

import { openDb, type DB } from "@/lib/db";
import { createRun, executeRun, getRunDetail } from "@/lib/batch/runs";
import { ClaudeWebResearch, type ClaudeSend } from "@/lib/research/claude";
import { getSavedSearchView } from "@/lib/research/discovery";
import type { DiscoveryInput } from "@/lib/types";
import { fetchText, fetchUse, message, searchResults, searchUse, text, thinking, type BetaMessage } from "./helpers/claudeMessages";

const CRACKERS: DiscoveryInput = { query: "East Bay cracker bakeries bagging into cases", kind: "plain" };

const HARBOR_URL = "https://harborcrisp.example/contact";
const HARBOR_TEXT = [
  "Harbor Crisp Bakery",
  "Our production bakery bakes crackers for grocery stores.",
  "Crackers are bagged and packed into shipping cases.",
  "Wholesale and packaging questions go to the plant manager.",
  "Bakery: 500 Water Street, Oakland, CA 94607",
  "Main line: (510) 555-0190",
].join("\n");
/** Outside the territory: nothing qualifies from this page. */
const FRESNO_URL = "https://valleycrisp.example/plant";
const FRESNO_TEXT = [
  "Valley Crisp Crackers",
  "Our production bakery bakes crackers for grocery stores.",
  "Crackers are bagged and packed into shipping cases.",
  "Plant: 55 Test Road, Fresno, CA 93706",
].join("\n");

function readPage(id: string, url: string, title: string, body: string): BetaMessage["content"] {
  return [
    searchUse(`s_${id}`, `cracker bakery ${id}`),
    searchResults(`s_${id}`, [{ url, title, page_age: "March 1, 2026" }]),
    fetchUse(`f_${id}`, url),
    fetchText(`f_${id}`, url, { text: body, title, retrieved_at: "2026-11-19T17:02:00Z" }),
  ];
}

function tmpDb(): DB {
  // No workspace bootstrap: no saved records, so every match below comes from the live research.
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

function scriptedClaude(script: ((signal?: AbortSignal) => Promise<BetaMessage>)[], cfg: { minRequestMs?: number } = {}) {
  let n = 0;
  const send: ClaudeSend = (_params, opts) => {
    const next = script[n++];
    if (!next) throw new Error(`unexpected request #${n}`);
    return next(opts.signal);
  };
  return new ClaudeWebResearch({ apiKey: "test-key", send, ...cfg });
}

/** A request that never answers; it rejects the way the SDK does when its signal aborts. */
const hang = (signal?: AbortSignal) =>
  new Promise<BetaMessage>((_resolve, reject) => {
    if (signal?.aborted) reject(new Anthropic.APIUserAbortError());
    signal?.addEventListener("abort", () => reject(new Anthropic.APIUserAbortError()));
  });

const ENV_KEYS = ["SDR_RUN_TIMEOUT_MS", "GEOCODER"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
beforeAll(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.GEOCODER = "none";
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
beforeEach(() => {
  h.research = null;
  delete process.env.SDR_RUN_TIMEOUT_MS;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("a truncated research turn", () => {
  it("control: a finished turn where nothing qualified is a final '0 matches'", async () => {
    const db = tmpDb();
    h.research = scriptedClaude([async () => message([thinking(), ...readPage("fresno", FRESNO_URL, "Our Plant", FRESNO_TEXT), text("Nothing in the territory.")])]);
    const v = await executeRun(db, createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS }));
    expect(v.status).toBe("succeeded");
    expect(v.statusReason).toMatch(/^0 matches/);
  });

  it.each(["max_tokens", "model_context_window_exceeded"] as const)("%s is a Retry with what was gathered, never '0 matches'", async (stop) => {
    const db = tmpDb();
    h.research = scriptedClaude([
      async () => message([thinking(), ...readPage("fresno", FRESNO_URL, "Our Plant", FRESNO_TEXT), searchUse("s_more", "cracker bakery Alameda")], { stop_reason: stop }),
    ]);
    const id = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const v = await executeRun(db, id);
    expect(v.status).toBe("failed");
    expect(v.canRetry).toBe(true);
    expect(v.statusReason).toContain(`cut off before it finished (${stop})`);
    expect(`${v.statusReason} ${getSavedSearchView(db, v.savedSearchId!)!.searchedSummary}`).not.toMatch(/\b0 matches\b/);
    // The page that was read is kept as a source of the run.
    expect(getRunDetail(db, id)!.sources.map((s) => s.url)).toContain(FRESNO_URL);
  });
});

describe("the run's soft deadline", () => {
  it("with too little time left, Claude starts no continuation and the first request's match is saved (Retry)", async () => {
    const db = tmpDb();
    process.env.SDR_RUN_TIMEOUT_MS = "20000"; // soft deadline ~16 s away: under the 60 s needed to start a continuation
    h.research = scriptedClaude([async () => message([thinking(), ...readPage("oakland", HARBOR_URL, "Contact Us | Harbor Crisp Bakery", HARBOR_TEXT)], { stop_reason: "pause_turn" })]);
    const id = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const v = await executeRun(db, id);
    expect(v).toMatchObject({ status: "failed", canRetry: true });
    expect(v.statusReason).toBe("Time limit reached before Claude finished researching — partial results saved after 1 search");
    const search = getSavedSearchView(db, v.savedSearchId!)!;
    expect(search.results.map((r) => r.facility.name)).toEqual(["Harbor Crisp Bakery — Oakland site"]);
    expect(getRunDetail(db, id)!.sources.map((s) => s.url)).toContain(HARBOR_URL);
  });

  it("cuts a slow continuation before the hard limit and saves the earlier request's match instead of discarding it", async () => {
    const db = tmpDb();
    process.env.SDR_RUN_TIMEOUT_MS = "5000"; // soft deadline 1 s before the hard stop
    let continuationSignal: AbortSignal | undefined;
    h.research = scriptedClaude(
      [
        async () => message([thinking(), ...readPage("oakland", HARBOR_URL, "Contact Us | Harbor Crisp Bakery", HARBOR_TEXT)], { stop_reason: "pause_turn" }),
        (signal) => {
          continuationSignal = signal;
          return hang(signal);
        },
      ],
      { minRequestMs: 0 },
    );
    const id = createRun(db, { kind: "discovery", label: "Discover", input: CRACKERS });
    const v = await executeRun(db, id);
    expect(continuationSignal?.aborted).toBe(true);
    // Not the hard stop ("Research took longer than … and was stopped"), which would have saved nothing.
    expect(v.lastError ?? "").not.toMatch(/Timed out after/);
    expect(v).toMatchObject({ status: "failed", canRetry: true, mode: "live" });
    expect(v.statusReason).toBe("Time limit reached before Claude finished researching — partial results saved after 1 search");
    const search = getSavedSearchView(db, v.savedSearchId!)!;
    expect(search.status).toBe("failed");
    expect(search.results.map((r) => r.facility.name)).toEqual(["Harbor Crisp Bakery — Oakland site"]);
    expect(getRunDetail(db, id)!.sources.map((s) => s.url)).toContain(HARBOR_URL);
  });
});
