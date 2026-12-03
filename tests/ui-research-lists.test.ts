/**
 * Research tab rendered to static HTML: the lightly orange "Reference companies" section comes first, with one intro
 * sentence bound to the active territory and one shared provenance line; each reference row offers "Open brief" and the
 * shared match action ("View N eligible" with "M need review" beneath, "Review N held", "0 matches" + Edit this search);
 * the research tools follow, and the research history (saved searches, briefs, saved public records) sits last as
 * compact disclosures that keep every link, each row name · count · date. No numeric scores. TEST DATA only.
 */
import { describe, expect, it } from "vitest";
import type { BatchView, BriefSummary, RunView, SavedSearchSummary } from "@/lib/api-types";
import { buildRows, type RowContext } from "@/components/research/batchRows";
import { historyDateText, searchCountText } from "@/components/research/ResearchLists";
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

  // Pilot pass (R1, G2): one sentence bound to the active territory's name, which stands alone as a value.
  it("one intro sentence names the active territory (never a literal); neutral when unknown", () => {
    const t = text(home("ReferenceSection", { rows, territoryName: "Harbor District" }));
    expect(t).toContain("Use a reference company to find similar plants in the territory (Harbor District).");
    const unnamed = text(home("ReferenceSection", { rows, territoryName: null }));
    expect(unnamed).toContain("Use a reference company to find similar plants in the territory.");
    expect(unnamed).not.toMatch(/\byour\b/i);
  });

  it("the shortcuts beside the title: Find plants and Research a company, secondary links to the tools", () => {
    const html = home("ResearchShortcuts");
    expect(html).toMatch(/<nav aria-label="Start new research"[^>]*data-field="research-shortcuts"/);
    expect(html).toMatch(/<a href="#find-similar" class="btn [^"]*">Find plants<\/a>/);
    expect(html).toMatch(/<a href="#research-company" class="btn [^"]*">Research a company<\/a>/);
    expect(html).not.toContain("btn-primary");
  });
});

describe("reference rows", () => {
  const html = home("ReferenceSection", { rows, territoryName: "Harbor District" });
  const t = text(html);
  /** Text of the table row whose row header is `name` (link names repeat the company in sr-only text). */
  const rowText = (name: string) => text(html.split("<tr").find((tr) => tr.includes(`<th scope="row"`) && tr.includes(`>${name}<`)) ?? "");
  /** The opening <a …> tag whose href is exactly `href`. */
  const anchor = (href: string) => {
    const at = html.indexOf(`href="${href}"`);
    expect(at, href).toBeGreaterThan(-1);
    return html.slice(html.lastIndexOf("<a", at), html.indexOf(">", at) + 1);
  };

  it("one row per reference with its city, Open brief and View N eligible with 'M need review' beneath (R2)", () => {
    expect(rowText(NAMES[0])).toMatch(/Mary’s Gone Crackers \(Fixture\) Reno, NV .*Open brief .*View 2 eligible .*2 need review/);
    expect(rowText(NAMES[0])).not.toContain("2 eligible · 2 need review");
    expect(html).toMatch(/<a[^>]*href="\/research\/briefs\/brf_1"[^>]*>.*?Open brief<span class="sr-only"> — Mary’s Gone Crackers \(Fixture\) company brief<\/span>/s);
    expect(anchor("/research/searches/ss_4")).toContain('data-field="match-action"');
    expect(html).toMatch(/href="\/research\/searches\/ss_4"[^>]*>.*?View 2 eligible<span class="sr-only"> — Mary’s Gone Crackers \(Fixture\) matches/s);
    expect(anchor("/research/searches/ss_4#needs-review")).toContain('data-field="match-secondary"');
    expect(html).toMatch(/href="\/research\/searches\/ss_4#needs-review"[^>]*>2 need review<span class="sr-only">/);
  });

  it("nothing eligible: '0 matches' + Edit this search only when nothing is held; otherwise Review N held", () => {
    expect(rowText(NAMES[1])).toMatch(/0 matches .*Edit this search .*2 removed by validation/);
    expect(rowText(NAMES[1])).not.toMatch(/View \d/);
    expect(anchor("/research/searches/ss_5#edit-search")).toContain('data-field="match-action"');
    expect(anchor("/research?edit=ss_5#find-similar")).toContain('data-field="match-secondary"');
    expect(html).toMatch(/href="\/research\?edit=ss_5#find-similar"[^>]*>Edit this search/);
    expect(rowText(NAMES[2])).toMatch(/Review 3 held .*0 eligible/);
    expect(anchor("/research/searches/ss_6#needs-review")).toContain('data-field="match-action"');
    expect(rowText(NAMES[2])).not.toMatch(/\b0 matches\b/);
  });

  it("states the shared provenance once when every result shares it (R3), not on each cell", () => {
    // Its scope is the reference companies, never "all briefs": the rep's own research is listed apart (Your research).
    expect(t).toContain("Reference company briefs and searches · Fixture (test data)");
    expect(t).not.toContain("All briefs and searches");
    expect(t.split("Fixture (test data)")).toHaveLength(2);
    expect(html).toContain('data-field="shared-provenance"');
  });

  it("drops the decorative slot numbers, the column labels and the link icons; unfinished states keep words beside icons", () => {
    expect(html).not.toMatch(/class="[^"]*\bslot\b/);
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>).)*<svg/s);
    expect(t).not.toContain("East Bay");
    expect(html).toContain("<th scope=\"col\">Matches</th>");
    const pending = buildRows({ ...batch, runs: [run(1, { status: "queued", outputBriefId: null, mode: null })] }, ctx);
    expect(home("ReferenceSection", { rows: pending, territoryName: null })).toMatch(/<svg[^>]*aria-hidden="true"[^>]*>.*Queued/s);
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

  // Pilot pass (R6): name · count · date; provenance only when not live; a pill only when not done; query on expand.
  it("history rows read name, count and date; the query sits in a closed disclosure; pills only for unfinished runs", () => {
    const live = summary("ss_live", { provenance: "live", name: "Harbor snack plants (Fixture)", queryText: "Snack makers packing bags · from brief: crackers", resultCount: 3, eligibleCount: 2, reviewCount: 1 });
    const failed = summary("ss_fail", { provenance: "live", status: "failed", name: "Ridge bakeries (Fixture)", resultCount: 0 });
    const edited = summary("ss_edit", { provenance: "live", name: "Harbor snack plants (Fixture) v2", editedFromSearchId: "ss_live", editedFromName: "Harbor snack plants (Fixture)" });
    const html = lists("SavedSearchLists", { searches: [live, failed, edited, searches[3]], loading: false, error: null, onReload: () => {}, searchConfigured: true, defaultOpen: true });
    const item = (id: string) => {
      const start = html.indexOf(`href="/research/searches/${id}"`);
      return html.slice(html.lastIndexOf("<li", start), html.indexOf("</li>", start));
    };
    const liveRow = text(item("ss_live"));
    expect(liveRow).toMatch(/^Harbor snack plants \(Fixture\) 2 eligible · 1 needs review Nov 18, 2026 Query Snack makers packing bags · from brief: crackers$/);
    // A disclosure with the shared chevron (InlineDisclosure), not a bare grey "Query" label (B12).
    expect(item("ss_live")).toMatch(/<details class="disclosure-sm [^"]+"><summary><svg[^>]*lucide-chevron-right[^>]*>[\s\S]*?<\/svg>Query<\/summary>/);
    expect(item("ss_live")).not.toMatch(/<details[^>]*\sopen/);
    expect(liveRow).not.toContain("Live research");
    expect(item("ss_live")).not.toContain('class="pill');
    expect(text(item("ss_fail"))).toContain("Retry");
    expect(item("ss_fail")).toContain('class="pill');
    expect(text(item("ss_edit"))).toContain("Edited from Harbor snack plants (Fixture)");
    // Not live: the provenance leads the date (saved public records; fixtures always say so).
    expect(text(item("ss_demo"))).toContain("Saved public record · Nov 18, 2026");
    expect(historyDateText("fixture", "2026-11-18")).toBe("Fixture (test data) · Nov 18, 2026");
    expect(historyDateText("live", "2026-11-18")).toBe("Nov 18, 2026");
    // A ready brief carries no pill; one that needs a site does.
    const briefHtml = lists("BriefList", { briefs: [briefs[0], { ...briefs[1], status: "needs_site_selection" }], loading: false, error: null, onReload: () => {}, defaultOpen: true });
    expect(briefHtml.match(/class="pill/g)).toHaveLength(1);
    expect(text(briefHtml)).toContain("Pick a site");
  });
});

describe("no numeric lead scores", () => {
  it("the Research tab never prints a score or percentage", () => {
    const t = text(sections(true));
    expect(t).not.toMatch(/\bscore\b/i);
    expect(t).not.toMatch(/\d+\s*%|\b\d+\s*\/\s*(?:10|100)\b/);
  });
});
