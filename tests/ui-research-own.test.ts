/**
 * The rep's own research on the Research home (pilot report: a company researched by name, "Creative Werks", waited on
 * a site choice, yet back on /research the rep saw "just the 3 initial runs"). Briefs the reference batch did not
 * produce (ownBriefs) are listed under "Your research" right after the reference companies, newest first, each with
 * its status pill and a link to the brief, plus "See all briefs" (→ the Briefs group of Research history). When the
 * batch needs nothing, a brief of the rep's own that waits on a site choice is the one action under the title on
 * Research ("Pick a site · <company>", truncated on one line, never wider than the bar) — but never in the Workflow
 * tab's first step, which stays about the reference batch. The rep's own runs without a brief yet (GET /api/runs) come
 * first in Your research ("Researching…", "Failed" with its reason and Retry). The shared provenance line names the
 * reference companies as its scope. Research history opens Briefs by itself while a brief needs a site, and a list
 * that failed to load shows its error and Retry outside the closed group. Pure fixtures, static HTML; TEST DATA only.
 * (The mounted page: tests/ui-research-own-runs-dom.test.ts and the browser case in tests/ui-research-layout.test.ts.)
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { BatchView, BriefSummary, ProviderStatus, RunView, SavedSearchSummary } from "@/lib/api-types";
import { buildRows, ownBriefs, ownPickAction, ownRunCompany, ownRunLocation, ownRunState, primaryAction, type RowContext } from "@/components/research/batchRows";
import { needsSite } from "@/components/research/ResearchLists";
import { firstStep, researchState } from "@/components/workflow/researchState";
import { quickStartControl } from "@/components/workflow/guide";
import { instructionMarkdown } from "@/components/workflow/steps";
import { REFERENCE_BRIEFS_AND_SEARCHES, SEE_ALL_BRIEFS, YOUR_RESEARCH, sharedProvenanceLabel } from "@/lib/client/vocabulary";
import { tsxRenderer } from "./workflow-render-tsx";

const home = tsxRenderer("src/components/research/ResearchHome.tsx");
const lists = tsxRenderer("src/components/research/ResearchLists.tsx");

const NAMES = ["Harbor Crackers (Fixture)", "Delta Pantry (Fixture)", "Ridge Foods (Fixture)"];
const NOW = new Date("2026-12-03T17:00:00.000Z");

function run(slot: number, over: Partial<RunView> = {}): RunView {
  const company = slot <= 3;
  const name = NAMES[(slot - 1) % 3];
  return {
    id: `run_${slot}`,
    batchId: "batch_1",
    slot,
    kind: company ? "company_research" : "discovery",
    label: company ? `${name} — company brief` : `Local plants like ${name}`,
    input: company ? { query: name } : { query: "Local plants", kind: "reference_brief" },
    dependsOnRunId: company ? null : `run_${slot - 3}`,
    status: "succeeded",
    statusReason: null,
    mode: "live",
    provider: "claude",
    queries: [],
    criteria: null,
    referenceBriefId: null,
    outputBriefId: company ? `brf_${slot}` : null,
    savedSearchId: company ? null : `ss_${slot}`,
    resultCount: 2,
    attemptCount: 1,
    lastError: null,
    startedAt: "2026-11-20T17:00:00.000Z",
    finishedAt: "2026-11-20T17:01:00.000Z",
    updatedAt: "2026-11-20T17:01:00.000Z",
    hasSavedOutput: false,
    canRetry: false,
    ...over,
  };
}

function batch(runs: RunView[] = [1, 2, 3, 4, 5, 6].map((n) => run(n)), over: Partial<BatchView> = {}): BatchView {
  return { id: "batch_1", name: "First research batch", status: "completed", launchedAt: "2026-11-20T17:00:00.000Z", finishedAt: "2026-11-20T17:02:00.000Z", runs, ...over };
}

function brief(id: string, over: Partial<BriefSummary> = {}): BriefSummary {
  return {
    id,
    runId: null,
    query: id,
    orgName: id,
    facilityId: null,
    facilityName: null,
    city: null,
    state: null,
    territoryStatus: null,
    status: "ready",
    provenance: "live",
    asOf: "2026-11-20",
    headline: "",
    updatedAt: "2026-11-20T17:00:00.000Z",
    ...over,
  };
}

/** The reference batch's three briefs (their runs are batch runs). */
const batchBriefs: BriefSummary[] = [1, 2, 3].map((n) =>
  brief(`brf_${n}`, { runId: `run_${n}`, query: NAMES[n - 1], orgName: NAMES[n - 1], city: "Reno", state: "NV", territoryStatus: "outside" }),
);

/** The pilot report's shape: an ad-hoc "Research a company" run that found several sites (newest first, as GET /api/briefs). */
const creative = brief("brf_cw", {
  runId: "run_adhoc_cw",
  query: "Creative Werks (Fixture)",
  orgName: "Creative Werks (Fixture)",
  status: "needs_site_selection",
  headline: "Creative Werks (Fixture): 3 possible sites — select the plant to brief",
  asOf: "2026-12-03",
  updatedAt: "2026-12-03T16:00:00.000Z",
});
const olderOwn = brief("brf_old", {
  runId: "run_adhoc_old",
  query: "Bay Bakery (Fixture)",
  orgName: "Bay Bakery (Fixture)",
  facilityName: "Bay Bakery (Fixture) — Oakland site",
  city: "Oakland",
  state: "CA",
  territoryStatus: "inside",
  asOf: "2026-11-25",
  updatedAt: "2026-11-25T16:00:00.000Z",
});
const allBriefs = [creative, olderOwn, ...batchBriefs];

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

function ctx(over: Partial<RowContext> = {}): RowContext {
  return { launched: true, searchConfigured: true, briefs: new Map(allBriefs.map((b) => [b.id, b])), searches: new Map(), now: NOW, ...over };
}

describe("ownBriefs: the briefs the reference batch did not produce", () => {
  it("keeps ad-hoc briefs (and briefs without a run) in the order given, and drops every batch brief", () => {
    const own = ownBriefs(batch(), allBriefs);
    expect(own.map((b) => b.id)).toEqual(["brf_cw", "brf_old"]);
    const noRun = brief("brf_norun", { runId: null });
    expect(ownBriefs(batch(), [noRun, ...batchBriefs]).map((b) => b.id)).toEqual(["brf_norun"]);
  });

  it("drops a batch output even when its brief row carries no run id", () => {
    const orphan = { ...batchBriefs[0], runId: null };
    expect(ownBriefs(batch(), [orphan, creative]).map((b) => b.id)).toEqual(["brf_cw"]);
  });

  it("is empty until both the batch and the briefs are known (a reference brief cannot be told apart before)", () => {
    expect(ownBriefs(null, allBriefs)).toEqual([]);
    expect(ownBriefs(batch(), null)).toEqual([]);
    expect(ownBriefs(batch(), [])).toEqual([]);
  });
});

describe("the one action under the title: an ad-hoc brief waiting on a site", () => {
  it("offers Pick a site · <company> linking to the newest ad-hoc brief that needs a site when the batch needs nothing", () => {
    const b = batch();
    const rows = buildRows(b, ctx());
    expect(primaryAction(b, rows, ctx())).toBeNull(); // without the briefs: the batch alone needs nothing
    expect(primaryAction(b, rows, ctx(), allBriefs)).toEqual({
      kind: "pick",
      label: "Pick a site · Creative Werks (Fixture)",
      href: "/research/briefs/brf_cw",
      runId: "run_adhoc_cw",
    });
    // Newest first: of two waiting briefs, the first in GET /api/briefs order.
    const newer = brief("brf_new", { runId: "run_adhoc_new", orgName: "Newer Co (Fixture)", status: "needs_site_selection" });
    expect(ownPickAction(b, [newer, ...allBriefs])?.label).toBe("Pick a site · Newer Co (Fixture)");
    // Falls back to the query when the organization has no name yet.
    expect(ownPickAction(b, [{ ...creative, orgName: null, query: "creative-werks.example" }])?.label).toBe("Pick a site · creative-werks.example");
  });

  it("nothing when no ad-hoc brief waits on a site (ready, draft, saved only)", () => {
    const b = batch();
    for (const status of ["ready", "draft", "saved_only"] as const) {
      expect(primaryAction(b, buildRows(b, ctx()), ctx(), [{ ...creative, status }, ...batchBriefs])).toBeNull();
    }
  });

  it("the batch's own action always wins: launch, its own pick, a retry, pending research", () => {
    const fresh = batch([1, 2, 3, 4, 5, 6].map((n) => run(n, { status: "defined", outputBriefId: null, savedSearchId: null })), { launchedAt: null, status: "defined" });
    expect(primaryAction(fresh, buildRows(fresh, ctx({ launched: false })), ctx(), allBriefs)?.kind).toBe("launch");

    const pick = batch([run(1), run(2, { status: "needs_selection" }), run(3), run(4), run(5), run(6)]);
    expect(primaryAction(pick, buildRows(pick, ctx()), ctx(), allBriefs)).toMatchObject({ kind: "pick", href: "/research/briefs/brf_2", runId: "run_2" });

    const failed = batch([run(1, { status: "failed", canRetry: true }), run(2), run(3), run(4), run(5), run(6)]);
    expect(primaryAction(failed, buildRows(failed, ctx()), ctx(), allBriefs)?.kind).toBe("retry");

    const pending = batch([run(1), run(2), run(3), run(4, { status: "pending" }), run(5), run(6)]);
    expect(primaryAction(pending, buildRows(pending, ctx()), ctx(), allBriefs)?.kind).toBe("relaunch");
  });

  it("a batch brief that needs a site is never offered twice through the briefs list", () => {
    const b = batch();
    const waitingBatchBrief = { ...batchBriefs[1], status: "needs_site_selection" as const };
    expect(ownPickAction(b, [waitingBatchBrief, batchBriefs[0], batchBriefs[2]])).toBeNull();
  });
});

describe("Your research section", () => {
  it("lists the rep's own briefs newest first with a link, status pill and date, then See all briefs → #history-briefs", () => {
    const html = lists("OwnResearch", { briefs: ownBriefs(batch(), allBriefs) });
    const t = text(html);
    expect(html).toMatch(/<section class="[^"]*own[^"]*" aria-labelledby="own-h" data-field="own-research"><div[^>]*><h2 id="own-h"[^>]*>Your research<\/h2>/);
    expect(t.indexOf("Creative Werks (Fixture)")).toBeLessThan(t.indexOf("Bay Bakery (Fixture)"));
    expect(html).toContain('href="/research/briefs/brf_cw"');
    expect(html).toContain('href="/research/briefs/brf_old"');
    // Never a reference brief: those are the rows of Reference companies.
    for (const id of ["brf_1", "brf_2", "brf_3"]) expect(html).not.toContain(`/research/briefs/${id}"`);
    // Every row carries its state, the ready one too (this list mixes waiting and ready briefs).
    expect(html.match(/class="pill/g)).toHaveLength(2);
    expect(t).toMatch(/Creative Werks \(Fixture\) Creative Werks \(Fixture\): 3 possible sites — select the plant to brief Site \? Dec 3, 2026 Pick a site/);
    expect(t).toMatch(/Bay Bakery \(Fixture\) Bay Bakery \(Fixture\) — Oakland site Oakland, CA · In territory Nov 25, 2026 Ready/);
    expect(html).toMatch(/<a href="#history-briefs" class="[^"]*metaLink[^"]*" data-field="see-all-briefs">See all briefs<\/a>/);
    expect(t).toContain(YOUR_RESEARCH);
    expect(t).toContain(SEE_ALL_BRIEFS);
  });

  it("shows at most five rows (See all briefs opens the rest)", () => {
    const many = Array.from({ length: 8 }, (_, i) => brief(`brf_own_${i}`, { runId: `run_adhoc_${i}`, orgName: `Own Co ${i} (Fixture)` }));
    const html = lists("OwnResearch", { briefs: many });
    expect(html.match(/<li /g)).toHaveLength(5);
    expect(html).toContain('href="/research/briefs/brf_own_0"');
    expect(html).not.toContain('href="/research/briefs/brf_own_5"');
    expect(html).toContain('href="#history-briefs"');
  });

  it("renders nothing while there are none, and while the briefs or the batch are still loading", () => {
    expect(lists("OwnResearch", { briefs: [] })).toBe("");
    expect(lists("OwnResearch", { briefs: null })).toBe("");
    expect(lists("OwnResearch", { briefs: ownBriefs(null, allBriefs) })).toBe("");
    expect(lists("OwnResearch", { briefs: ownBriefs(batch(), batchBriefs) })).toBe("");
  });

  it("sits right after Reference companies and before the research tools and the history", () => {
    const shell = home("ResearchSections", { reference: "@@REF@@", own: "@@OWN@@", tools: "@@TOOLS@@", history: "@@HIST@@" });
    const at = (m: string) => shell.indexOf(m);
    expect(at("@@REF@@")).toBeGreaterThan(-1);
    expect(at("@@REF@@")).toBeLessThan(at("@@OWN@@"));
    expect(at("@@OWN@@")).toBeLessThan(at("@@TOOLS@@"));
    expect(at("@@TOOLS@@")).toBeLessThan(at("@@HIST@@"));
    // Callers that pass no own section keep the previous order.
    expect(home("ResearchSections", { reference: "@@REF@@", tools: "@@TOOLS@@", history: "@@HIST@@" })).not.toContain("@@OWN@@");
  });
});

/** An ad-hoc "Research a company" run (no batch) as GET /api/runs lists it. */
function adhocRun(id: string, over: Partial<RunView> = {}): RunView {
  return run(1, {
    id,
    batchId: null,
    slot: null,
    label: "Research: Creative Werks (Fixture) — 1350 Munger Rd, Bartlett, IL 60103",
    input: {
      query: "Creative Werks (Fixture)",
      hints: { locationSource: "rep", expectedStreet: "1350 Munger Rd", expectedCity: "Bartlett", expectedState: "IL", expectedZip: "60103" },
    },
    status: "running",
    outputBriefId: null,
    savedSearchId: null,
    finishedAt: null,
    startedAt: "2026-12-03T15:58:00.000Z",
    ...over,
  });
}

describe("Your research: the rep's own runs without a brief yet (GET /api/runs)", () => {
  it("names the company and the plant asked for", () => {
    expect(ownRunCompany(adhocRun("r1"))).toBe("Creative Werks (Fixture)");
    expect(ownRunLocation(adhocRun("r1"))).toBe("1350 Munger Rd, Bartlett, IL 60103");
    expect(ownRunLocation(adhocRun("r2", { input: { query: "Creative Werks (Fixture)", hints: { expectedCity: "Bartlett", expectedState: "IL" } } }))).toBe("Bartlett, IL");
    expect(ownRunLocation(adhocRun("r3", { input: { query: "Creative Werks (Fixture)" } }))).toBeNull();
    // An older run without a query falls back to its label.
    expect(ownRunCompany(adhocRun("r4", { input: { query: "" }, label: "Research: Bay Bakery (Fixture)" }))).toBe("Bay Bakery (Fixture)");
  });

  it("states: Researching… and Queued poll; Failed says why with Retry; setup needed says so without Retry", () => {
    expect(ownRunState(adhocRun("r", { status: "running" }), true)).toMatchObject({ label: "Researching…", active: true, reason: null, retry: false });
    expect(ownRunState(adhocRun("r", { status: "queued" }), true)).toMatchObject({ label: "Queued", active: true, retry: false });
    expect(ownRunState(adhocRun("r", { status: "failed", canRetry: true, lastError: "Overloaded (Fixture)" }), true)).toMatchObject({
      label: "Failed",
      active: false,
      reason: "Overloaded (Fixture)",
      retry: true,
    });
    expect(ownRunState(adhocRun("r", { status: "failed", canRetry: true, statusReason: "Timed out (Fixture)", lastError: "x" }), true).reason).toBe("Timed out (Fixture)");
    expect(ownRunState(adhocRun("r", { status: "failed", canRetry: true }), true).reason).toBe("Research failed.");
    expect(ownRunState(adhocRun("r", { status: "pending", canRetry: true, statusReason: "Waiting on live research (Fixture)" }), false)).toMatchObject({
      label: "Setup needed",
      reason: "Waiting on live research (Fixture)",
      retry: false,
    });
    expect(ownRunState(adhocRun("r", { status: "pending", canRetry: true }), true)).toMatchObject({ label: "Pending", retry: true });
  });

  it("runs come first in Your research, the running one with a spinner, the failed one with its reason and Retry", () => {
    const html = lists("OwnResearch", {
      briefs: [olderOwn],
      runs: [adhocRun("run_live"), adhocRun("run_bad", { status: "failed", canRetry: true, lastError: "Claude web search failed: overloaded (Fixture)", input: { query: "Delta Foods (Fixture)" }, label: "Research: Delta Foods (Fixture)" })],
    });
    const t = text(html);
    expect(t.indexOf("Creative Werks (Fixture)")).toBeLessThan(t.indexOf("Delta Foods (Fixture)"));
    expect(t.indexOf("Delta Foods (Fixture)")).toBeLessThan(t.indexOf("Bay Bakery (Fixture)"));
    expect(t).toMatch(/Creative Werks \(Fixture\) 1350 Munger Rd, Bartlett, IL 60103 Researching… Dec 3, 2026/);
    expect(t).toMatch(/Delta Foods \(Fixture\) Failed Dec 3, 2026 Retry Claude web search failed: overloaded \(Fixture\)/);
    expect(html).toContain('aria-label="Retry Delta Foods (Fixture)"');
    expect(html.match(/data-field="own-run"/g)).toHaveLength(2);
    expect(html).toContain('role="status"'); // the running state is announced as it changes
    expect(html).toMatch(/class="[^"]*\bspin\b/);
    // Nothing to open yet: neither run links anywhere; the brief row still does.
    expect(html.match(/href="\/research\/briefs\//g)).toHaveLength(1);
  });

  it("a run waiting on setup links its Setup needed to Settings, as the reference cells do; Pending does not", () => {
    const waiting = adhocRun("run_setup", { status: "pending", canRetry: true, statusReason: "Live research: Setup needed (Fixture)" });
    const html = lists("OwnResearch", { briefs: [], runs: [waiting], searchConfigured: false });
    const link = html.match(/<a [^>]*href="\/settings"[^>]*>([\s\S]*?)<\/a>/);
    expect(link).not.toBeNull();
    expect(link![0]).toContain('data-field="own-run-setup"');
    expect(text(link![1])).toBe("Creative Werks (Fixture): Setup needed"); // the company in front is for screen readers only
    expect(link![1]).toMatch(/class="sr-only">Creative Werks \(Fixture\): </);
    expect(text(html)).toContain("Live research: Setup needed (Fixture)");
    expect(html).not.toContain("Retry");
    // Live research can run now: the run reads Pending with Retry, and nothing links to Settings.
    const ready = lists("OwnResearch", { briefs: [], runs: [waiting], searchConfigured: true });
    expect(ready).not.toContain('href="/settings"');
    expect(text(ready)).toContain("Pending");
  });

  it("a run that already saved a brief links to it, and that brief is not listed again below", () => {
    const html = lists("OwnResearch", { briefs: [creative, olderOwn], runs: [adhocRun("run_adhoc_cw", { status: "failed", canRetry: true, outputBriefId: "brf_cw" })] });
    expect(html.match(/href="\/research\/briefs\/brf_cw"/g)).toHaveLength(1);
    expect(html).toContain('href="/research/briefs/brf_old"');
    expect(html.match(/<li /g)).toHaveLength(2);
  });

  it("the section shows for runs alone, and renders nothing with neither runs nor briefs", () => {
    expect(text(lists("OwnResearch", { briefs: [], runs: [adhocRun("r1")] }))).toContain("Your research");
    expect(lists("OwnResearch", { briefs: [], runs: [] })).toBe("");
    expect(lists("OwnResearch", { briefs: null, runs: null })).toBe("");
  });
});

describe("the action bar's Pick a site · <company> never overflows (the company can be 200 characters typed by the rep)", () => {
  const LONG = `Creative Werks Contract Packaging and Co-Manufacturing ${"of Northern Illinois ".repeat(8)}(Fixture)`.trim();

  it("keeps the whole label as the link's text and title, inside a truncating span", () => {
    const label = `Pick a site · ${LONG}`;
    const html = home("PickSiteLink", { href: "/research/briefs/brf_cw", label });
    const a = /<a ([^>]*)>([\s\S]*)<\/a>/.exec(html)!;
    expect(a[1]).toMatch(/class="btn btn-primary btn-lg [^"]*primaryPick[^"]*"/);
    expect(a[1]).toContain(`title="${label}"`);
    expect(a[1]).toContain('href="/research/briefs/brf_cw"');
    expect(a[2]).toMatch(new RegExp(`<span class="[^"]*primaryLabel[^"]*">${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</span>`));
  });

  it("the link is capped at the bar's width and the label ends in an ellipsis on one line", () => {
    const css = fs.readFileSync(path.join(__dirname, "..", "src", "components", "research", "research.module.css"), "utf8");
    const rule = (sel: string) => new RegExp(`\\.${sel}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    expect(rule("primaryPick")).toMatch(/max-width:\s*100%/);
    expect(rule("primaryPick")).toMatch(/min-width:\s*0/);
    expect(rule("primaryLabel")).toMatch(/overflow:\s*hidden/);
    expect(rule("primaryLabel")).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule("primaryLabel")).toMatch(/white-space:\s*nowrap/);
    expect(rule("primaryLabel")).toMatch(/min-width:\s*0/);
  });
});

describe("shared provenance line: scoped to the reference companies", () => {
  it("names the reference companies, never all briefs", () => {
    expect(sharedProvenanceLabel("Live research · Nov 20, 2026")).toBe("Reference company briefs and searches · Live research · Nov 20, 2026");
    expect(REFERENCE_BRIEFS_AND_SEARCHES).not.toMatch(/^All\b/);
  });
});

describe("Research history: a brief that needs a site, and a list that failed to load, are never hidden", () => {
  const searches: SavedSearchSummary[] = [];

  it("opens Briefs by itself while a brief waits on a site choice; stays compact otherwise", () => {
    expect(needsSite(creative)).toBe(true);
    expect(needsSite(olderOwn)).toBe(false);
    const waiting = lists("ResearchHistory", { searches, briefs: allBriefs, searchConfigured: true, defaultOpen: false });
    expect(waiting).toMatch(/<details class="[^"]*historyGroup[^"]*" open="" id="history-briefs">/);
    expect(waiting).toMatch(/<details class="[^"]*historyGroup[^"]*" id="history-searches">/);
    const settled = lists("ResearchHistory", { searches, briefs: [olderOwn, ...batchBriefs], searchConfigured: true, defaultOpen: false });
    expect(settled).not.toMatch(/<details[^>]*\sopen/);
  });

  it("a failed briefs list shows its error and Retry under the closed group, not inside it", () => {
    const html = lists("ResearchHistory", {
      searches,
      briefs: null,
      briefsError: { message: "Could not load briefs (Fixture)." },
      searchConfigured: true,
      defaultOpen: false,
    });
    const open = html.indexOf('id="history-briefs"');
    const close = html.indexOf("</details>", open);
    const err = html.indexOf("Could not load briefs (Fixture).");
    expect(open).toBeGreaterThan(-1);
    expect(html).not.toMatch(/<details[^>]*\sopen[^>]*id="history-briefs"/);
    expect(err).toBeGreaterThan(close);
    const alert = html.slice(html.lastIndexOf("<div", html.lastIndexOf('role="alert"', err)), html.indexOf("</button>", err));
    expect(html).toContain('data-field="history-briefs-error"');
    expect(alert).toContain('role="alert"');
    expect(text(alert)).toContain("Retry");
  });

  it("a failed saved-searches list does the same", () => {
    const html = lists("ResearchHistory", {
      searches: null,
      briefs: allBriefs,
      searchesError: { message: "Could not load searches (Fixture)." },
      searchConfigured: true,
      defaultOpen: false,
    });
    const close = html.indexOf("</details>", html.indexOf('id="history-searches"'));
    expect(html.indexOf("Could not load searches (Fixture).")).toBeGreaterThan(close);
    expect(html).toContain('data-field="history-searches-error"');
  });
});

describe("Workflow tab: step 1 stays about the reference batch", () => {
  function providers(configured = true): ProviderStatus {
    return {
      search: configured
        ? { provider: "claude", configured: true, label: "Claude web search", model: "claude-test" }
        : { provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: null },
      apollo: { configured: false, missing: "APOLLO_API_KEY" },
      geocoder: { provider: "none", configured: false },
      sdrName: "Nick",
      callbackNumber: null,
    };
  }

  it("primary is the batch's action only: an ad-hoc brief waiting on a site never takes the slot", () => {
    // Research itself offers it under the title (primaryAction with the briefs) …
    const b = batch();
    expect(primaryAction(b, buildRows(b, ctx()), ctx(), allBriefs)?.label).toBe("Pick a site · Creative Werks (Fixture)");
    // … but the Workflow tab's step 1 is about the reference rows: nothing, with or without that brief.
    expect(researchState({ batch: b, briefs: allBriefs, searches: [], providers: providers(), now: NOW }).primary).toBeNull();
    expect(researchState({ batch: b, briefs: batchBriefs, searches: [], providers: providers(), now: NOW }).primary).toBeNull();
    // The batch's own action still shows, whatever the briefs say.
    const failed = batch([run(1, { status: "failed", canRetry: true, outputBriefId: null }), run(2), run(3), run(4), run(5), run(6)]);
    expect(researchState({ batch: failed, briefs: [creative, ...batchBriefs], searches: [], providers: providers(), now: NOW }).primary).toBe(
      "Retry Harbor Crackers (Fixture) brief",
    );
  });

  it("attention phase with setup needed keeps 'Setup needed opens Settings' and never names the ad-hoc company", () => {
    const runs = [1, 2, 3, 4, 5, 6].map((n) => run(n, { status: "pending", outputBriefId: null, savedSearchId: null, resultCount: null }));
    const st = researchState({ batch: batch(runs, { status: "attention" }), briefs: [creative], searches: [], providers: providers(false), now: NOW });
    expect(st.phase).toBe("attention");
    expect(st.setupNeeded).toBe(true);
    expect(st.primary).toBeNull();
    const md = instructionMarkdown(firstStep(st).instruction);
    expect(md).toBe("On **Research**, each row says what it waits for: **Why** explains it and **Setup needed** opens Settings.");
    expect(md).not.toContain("Creative Werks");
  });

  it("attention phase with a blocked batch: the same batch copy, the ad-hoc pick is not swapped in", () => {
    const runs = [1, 2, 3].map((n) => run(n, { status: "blocked", outputBriefId: null })).concat([4, 5, 6].map((n) => run(n, { status: "blocked", savedSearchId: null })));
    const withOwn = researchState({ batch: batch(runs), briefs: [creative], searches: [], providers: providers(), now: NOW });
    const without = researchState({ batch: batch(runs), briefs: [], searches: [], providers: providers(), now: NOW });
    expect(withOwn.phase).toBe("attention");
    expect(withOwn).toEqual(without);
    expect(instructionMarkdown(firstStep(withOwn).instruction)).not.toContain("Pick a site");
  });

  it("the guide still maps a 'Pick a site · <company>' label to Research's Pick a site control", () => {
    expect(quickStartControl("Pick a site · Creative Werks (Fixture)")?.label).toBe("Pick a site");
  });
});
