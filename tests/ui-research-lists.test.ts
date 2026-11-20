/**
 * Research tab rendered to static HTML: the lightly orange "Reference companies" section comes first, each reference
 * row offers "Open brief" and "View N matches" with eligible vs needs-review counts in words, the territory in the
 * explanation comes from the saved searches, the research tools follow, and the research history (saved searches,
 * briefs, saved public records) sits last as compact disclosures that keep every link. No numeric scores.
 * TEST DATA only.
 */
import { describe, expect, it } from "vitest";
import type { BatchView, BriefSummary, RunView, SavedSearchSummary } from "@/lib/api-types";
import { buildRows, type RowContext } from "@/components/research/batchRows";
import { searchCountText } from "@/components/research/ResearchLists";
import { tsxRenderer } from "./workflow-render-tsx";
import { NOW } from "./ui-research-matches-fixtures";

const home = tsxRenderer("src/components/research/ResearchHome.tsx");
const lists = tsxRenderer("src/components/research/ResearchLists.tsx");

const NAMES = ["Mary’s Gone Crackers (Fixture)", "World Pantry (Fixture)", "True Story Foods (Fixture)"];

function run(slot: number, over: Partial<RunView> = {}): RunView {
  const company = slot <= 3;
  const name = NAMES[(slot - 1) % 3];
  return {
    id: `run_${slot}`,
    batchId: "batch_1",
    slot,
    kind: company ? "company_research" : "discovery",
    label: company ? `${name} — company brief` : `East Bay plants like ${name}`,
    input: company ? { query: name } : { query: "East Bay plants", kind: "reference_brief" },
    dependsOnRunId: company ? null : `run_${slot - 3}`,
    status: "succeeded",
    statusReason: null,
    mode: "fixture",
    provider: "fixture",
    queries: [],
    criteria: null,
    referenceBriefId: null,
    outputBriefId: company ? `brf_${slot}` : null,
    savedSearchId: company ? null : `ss_${slot}`,
    resultCount: null,
    attemptCount: 1,
    lastError: null,
    startedAt: "2026-11-18T17:00:00.000Z",
    finishedAt: "2026-11-18T17:01:00.000Z",
    updatedAt: "2026-11-18T17:01:00.000Z",
    hasSavedOutput: false,
    canRetry: false,
    ...over,
  };
}

function summary(id: string, over: Partial<SavedSearchSummary> = {}): SavedSearchSummary {
  return {
    id,
    runId: `run_${id.split("_")[1]}`,
    name: `Search ${id} (Fixture)`,
    queryText: "East Bay plants",
    inputKind: "reference_brief",
    referenceBriefId: null,
    referenceOrgName: null,
    status: "succeeded",
    provenance: "fixture",
    isDemo: false,
    resultCount: 0,
    searchedSummary: null,
    executedAt: "2026-11-18T17:00:00.000Z",
    createdAt: "2026-11-18T17:00:00.000Z",
    territoryName: "East Bay waterfront",
    ...over,
  };
}

const searches: SavedSearchSummary[] = [
  summary("ss_4", { resultCount: 5, eligibleCount: 2, reviewCount: 2, removedCount: 1 }),
  summary("ss_5", { resultCount: 2, eligibleCount: 0, reviewCount: 0, removedCount: 2 }),
  summary("ss_6", { resultCount: 8, eligibleCount: 0, reviewCount: 3, removedCount: 5 }),
  summary("ss_demo", { runId: null, inputKind: "saved_records", isDemo: true, provenance: "saved", name: "Saved public records (Fixture)", resultCount: 5, eligibleCount: 5, reviewCount: 0 }),
];

const briefs: BriefSummary[] = [1, 2, 3].map((n) => ({
  id: `brf_${n}`,
  runId: `run_${n}`,
  query: NAMES[n - 1],
  orgName: NAMES[n - 1],
  facilityId: null,
  facilityName: null,
  city: ["Reno", "Newark", "Fairfield"][n - 1],
  state: n === 1 ? "NV" : "CA",
  territoryStatus: "outside",
  status: "ready",
  provenance: "fixture",
  asOf: "2026-11-18",
  headline: "",
  updatedAt: "2026-11-18T17:00:00.000Z",
}));

const batch: BatchView = {
  id: "batch_1",
  name: "First research batch",
  status: "completed",
  launchedAt: "2026-11-18T17:00:00.000Z",
  finishedAt: "2026-11-18T17:02:00.000Z",
  runs: [1, 2, 3, 4, 5, 6].map((n) => run(n)),
};

const ctx: RowContext = {
  launched: true,
  searchConfigured: true,
  briefs: new Map(briefs.map((b) => [b.id, b])),
  searches: new Map(searches.map((x) => [x.id, x])),
  now: NOW,
};
const rows = buildRows(batch, ctx);

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&rsquo;/g, "’")
    .replace(/\s+/g, " ")
    .trim();

/** ResearchSections with real children, rendered through a tiny wrapper module. */
function sections(defaultOpen: boolean): string {
  const ref = home("ReferenceSection", { rows, territoryName: "East Bay waterfront" });
  const hist = lists("ResearchHistory", { searches, briefs, searchConfigured: true, defaultOpen });
  // ResearchSections only orders its three slots; render it with markers, then splice the real sections in.
  const shell = home("ResearchSections", { reference: "@@REF@@", tools: "@@TOOLS@@", history: "@@HIST@@" });
  return shell.replace("@@REF@@", ref).replace("@@TOOLS@@", '<section id="tools-slot"><h2>Research a company</h2><h2>Find similar plants</h2></section>').replace("@@HIST@@", hist);
}

describe("Research tab order", () => {
  it("puts the tinted Reference companies section first, then the tools, then the research history", () => {
    const html = sections(false);
    const t = text(html);
    const ref = t.indexOf("Reference companies");
    const tools = t.indexOf("Research a company");
    const hist = t.indexOf("Research history");
    expect(ref).toBeGreaterThan(-1);
    expect(ref).toBeLessThan(tools);
    expect(tools).toBeLessThan(hist);
    expect(html).toMatch(/<section class="[^"]*refSection[^"]*" aria-labelledby="ref-h"><h2 id="ref-h"[^>]*>Reference companies<\/h2>/);
    // Every reference row's links come before any history link (the e2e flow clicks the first search link).
    expect(html.indexOf('href="/research/searches/ss_4"')).toBeLessThan(html.indexOf('id="history-h"'));
  });

  it("explains once how an out-of-territory reference seeds local searches, naming the configured territory", () => {
    const t = text(home("ReferenceSection", { rows, territoryName: "East Bay waterfront" }));
    expect(t).toContain("seeds a search for similar plants in the East Bay waterfront territory. A reference can sit outside the territory");
    const unnamed = text(home("ReferenceSection", { rows, territoryName: null }));
    expect(unnamed).toContain("similar plants in the configured territory");
  });
});

describe("reference rows", () => {
  const html = home("ReferenceSection", { rows, territoryName: "East Bay waterfront" });
  const t = text(html);
  /** Text of the table row whose row header is `name` (link names repeat the company in sr-only text). */
  const rowText = (name: string) => text(html.split("<tr").find((tr) => tr.includes(`<th scope="row"`) && tr.includes(`>${name}<`)) ?? "");

  it("one row per reference with its city, Open brief and View N matches (N = eligible facilities)", () => {
    expect(rowText(NAMES[0])).toMatch(/Mary’s Gone Crackers \(Fixture\) Reno, NV .*Open brief .*View 2 matches .*2 eligible · 2 need review/);
    expect(html).toMatch(/<a[^>]*href="\/research\/briefs\/brf_1"[^>]*>.*?Open brief<span class="sr-only"> — Mary’s Gone Crackers \(Fixture\) company brief<\/span>/s);
    expect(html).toMatch(/<a[^>]*href="\/research\/searches\/ss_4"[^>]*>.*?View 2 matches<span class="sr-only">/s);
  });

  it("nothing eligible: 0 matches only when nothing waits for review; otherwise Review N matches", () => {
    expect(rowText(NAMES[1])).toMatch(/Open search .*0 matches/);
    expect(rowText(NAMES[1])).not.toMatch(/View \d/);
    expect(rowText(NAMES[2])).toMatch(/Review 3 matches .*0 eligible · 3 need review/);
    expect(rowText(NAMES[2])).not.toMatch(/\b0 matches\b/);
  });

  it("labels the provenance of each finished result with the shared vocabulary", () => {
    expect(t).toContain("Fixture (test data)");
  });

  it("drops the decorative slot numbers; statuses keep words beside icons", () => {
    expect(html).not.toMatch(/class="[^"]*\bslot\b/);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"[^>]*>/);
  });

  it("keeps failed / pending states and their actions", () => {
    const pending = buildRows(
      { ...batch, runs: [run(1, { status: "pending", outputBriefId: null, mode: null }), run(4, { status: "pending", savedSearchId: null, mode: null })] },
      { ...ctx, searchConfigured: false },
    );
    const p = text(home("ReferenceSection", { rows: pending, territoryName: null }));
    expect(p).toContain("Setup needed");
    expect(p).not.toMatch(/\b0 match/);
    const failed = buildRows({ ...batch, runs: [run(1, { status: "failed", canRetry: true, outputBriefId: null })] }, ctx);
    expect(home("ReferenceSection", { rows: failed, territoryName: null, onRetry: () => {} })).toMatch(/aria-label="Retry Mary’s Gone Crackers \(Fixture\) company brief"/);
  });
});

describe("research history", () => {
  it("is compact once the batch has run: closed disclosures with counts, every link still present", () => {
    const html = lists("ResearchHistory", { searches, briefs, searchConfigured: true, defaultOpen: false });
    const t = text(html);
    expect(t).toContain("Research history");
    expect(t).toContain("Saved searches (3)");
    expect(t).toContain("Briefs (3)");
    expect(t).toContain("Saved public records (1)");
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    for (const id of ["ss_4", "ss_5", "ss_6", "ss_demo"]) expect(html).toContain(`href="/research/searches/${id}"`);
    for (const id of ["brf_1", "brf_2", "brf_3"]) expect(html).toContain(`href="/research/briefs/${id}"`);
    expect(t).toContain("Saved public record");
    expect(t).not.toContain("Saved demo records");
  });

  it("is open in a fresh workspace", () => {
    const html = lists("ResearchHistory", { searches: [], briefs: [], searchConfigured: true, defaultOpen: true });
    expect(html).toMatch(/<details[^>]*\sopen/);
    expect(text(html)).toContain("No saved searches yet.");
  });

  it("saved search rows count eligible vs review once computed; 0 matches only after success", () => {
    expect(searchCountText(searches[0])).toBe("2 eligible · 2 need review");
    expect(searchCountText(searches[1])).toBe("0 matches");
    expect(searchCountText(summary("ss_x", { status: "failed", resultCount: 0 }))).toBeNull();
    expect(searchCountText(summary("ss_y", { resultCount: 4 }))).toBe("4 matches");
  });
});

describe("no numeric lead scores", () => {
  it("the Research tab never prints a score or percentage", () => {
    const t = text(sections(true));
    expect(t).not.toMatch(/\bscore\b/i);
    expect(t).not.toMatch(/\d+\s*%|\b\d+\s*\/\s*(?:10|100)\b/);
  });
});
