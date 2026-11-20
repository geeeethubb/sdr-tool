/**
 * One wording for the same date fact (wave 2 P2): route summaries, next actions, match reasons and brief lines use the
 * evidence-chip words lowercased ("dated Feb 27, 2024", "documented in 2022", "page date unknown, retrieved …",
 * "confirmed by rep …"), never "published <date>". Stored text written with the older words is rewritten once by the
 * revalidation passes; a second run is still a no-op (nothing is bumped). TEST DATA ONLY: the labeled fixture corpus
 * run through the real research modules in fixture mode; every database is a temp file, never ./data.
 */
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { FixtureFetcher, FixtureSearchProvider } from "@/lib/research/fixtureProvider";
import { FIXTURE_LABEL } from "@/lib/research/fixtures/corpus";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import { executeCompanyResearch } from "@/lib/research/company";
import { executeDiscovery, getSavedSearchView } from "@/lib/research/discovery";
import { getBriefView } from "@/lib/research/briefStore";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { createRun } from "@/lib/batch/runs";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import type { CompanyResearchInput, DiscoveryInput } from "@/lib/types";
import type { ResearchContext } from "@/lib/research/context";
import { reviewDb } from "./helpers/review";

const NOW = new Date("2026-11-18T18:00:00.000Z");
const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";
/** The older words: a bare "published <date>" / "fixture <date>" in a route line. */
const OLD_WORDS = new RegExp(`\\b(?:published|fixture) ${MONTH} \\d`);
/** A source parenthetical with a bare date: "(example.com, Mar 1, 2026)". */
const BARE_PAREN_DATE = new RegExp(`, ${MONTH} \\d{1,2}, \\d{4}\\)`);
const KIND_DATE = new RegExp(`(?:dated ${MONTH} \\d{1,2}, \\d{4}|page date unknown(?:, retrieved ${MONTH} \\d{1,2}, \\d{4})?|documented in \\d{4}|confirmed (?:by rep|on a call) ${MONTH} \\d{1,2}, \\d{4})`);

function ctx(runId: string): ResearchContext {
  return {
    runId,
    research: new SearchFetchResearch(new FixtureSearchProvider(), new FixtureFetcher(() => NOW), FIXTURE_LABEL),
    geocoder: null,
    territory: DEFAULT_TERRITORY,
    now: NOW,
    log: () => {},
  };
}

let db: DB;
let cleanup: () => void;
const briefIds: string[] = [];
const searchIds: string[] = [];

beforeAll(async () => {
  ({ db, cleanup } = reviewDb());
  const company: Record<number, string> = {};
  for (const def of FIRST_BATCH.filter((d) => d.kind === "company_research")) {
    const runId = createRun(db, { kind: "company_research", label: def.label, input: def.input });
    const res = await executeCompanyResearch(db, def.input as CompanyResearchInput, ctx(runId));
    if (res.briefId) {
      company[def.slot] = res.briefId;
      briefIds.push(res.briefId);
    }
  }
  for (const def of FIRST_BATCH.filter((d) => d.kind === "discovery")) {
    const runId = createRun(db, { kind: "discovery", label: def.label, input: def.input });
    const input: DiscoveryInput = { ...(def.input as DiscoveryInput), referenceBriefId: company[def.dependsOnSlot!] };
    const res = await executeDiscovery(db, input, ctx(runId));
    if (res.savedSearchId) searchIds.push(res.savedSearchId);
  }
}, 120000);

afterAll(() => cleanup());

function storedResults(): { id: string; next_action: string | null; match_reason: string }[] {
  return db.prepare(`SELECT id, next_action, match_reason FROM search_results ORDER BY id`).all() as { id: string; next_action: string | null; match_reason: string }[];
}

describe("date wording in stored research text", () => {
  it("route lines, next actions, match reasons and brief lines name the kind of date with its year", () => {
    revalidateWorkspace(db, NOW);
    const rows = storedResults();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.next_action ?? "").not.toMatch(OLD_WORDS);
      expect(r.match_reason).not.toMatch(BARE_PAREN_DATE);
    }
    const routeLines = rows.map((r) => r.next_action ?? "").filter((t) => / · /.test(t) && /\d{4}/.test(t));
    expect(routeLines.length).toBeGreaterThan(0);
    for (const t of routeLines) expect(t).toMatch(KIND_DATE);
    // The read model shows the same text.
    for (const id of searchIds) for (const r of getSavedSearchView(db, id)?.results ?? []) expect(r.nextAction ?? "").not.toMatch(OLD_WORDS);
    // Brief route lines and cited lines.
    let summaries = 0;
    for (const id of briefIds) {
      const b = getBriefView(db, id);
      const summary = b?.content.whoKnowsTheWork.bestRoute?.summary ?? null;
      if (summary) {
        summaries++;
        expect(summary).not.toMatch(OLD_WORDS);
        if (/\d{4}/.test(summary)) expect(summary).toMatch(KIND_DATE);
      }
      expect(JSON.stringify(b?.content ?? {})).not.toMatch(BARE_PAREN_DATE);
    }
    expect(summaries).toBeGreaterThan(0);
  });

  it("a second revalidation is a no-op; text in the older words is rewritten once (its original kept), then no-op again", () => {
    revalidateWorkspace(db, NOW);
    expect(revalidateWorkspace(db, NOW).total).toBe(0);

    const target = storedResults().find((r) => / · (?:fixture · )?dated /.test(r.next_action ?? ""));
    expect(target).toBeTruthy();
    const legacy = target!.next_action!.replace(/ · (?:fixture · )?dated /, (m) => (m.includes("fixture") ? " · fixture " : " · published "));
    expect(legacy).toMatch(OLD_WORDS);
    db.prepare(`UPDATE search_results SET next_action = ? WHERE id = ?`).run(legacy, target!.id);
    const before = db.prepare(`SELECT original_json FROM search_results WHERE id = ?`).get(target!.id) as { original_json: string | null };

    const first = revalidateWorkspace(db, NOW);
    expect(first.searchResults).toBeGreaterThan(0);
    const after = db.prepare(`SELECT next_action, original_json FROM search_results WHERE id = ?`).get(target!.id) as { next_action: string; original_json: string | null };
    expect(after.next_action).toBe(target!.next_action);
    // original_json is written the first time anything changes and never overwritten afterwards.
    if (before.original_json) expect(after.original_json).toBe(before.original_json);
    else expect(JSON.parse(after.original_json!).next_action).toBe(legacy);

    expect(revalidateWorkspace(db, NOW).total).toBe(0);
  });
});
