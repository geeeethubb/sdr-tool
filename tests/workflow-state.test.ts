/**
 * The Quick start's first step follows the workspace (src/components/workflow/researchState.ts): a fresh workspace
 * keeps DESIGN.md's "Run the research" copy; once the batch has run the step is one short instruction naming the label
 * the rep will see on Research beside the first reference ("View N eligible", or the saved versions while live
 * research needs setup, with why in a small note under the links); a running batch and a batch that needs the rep
 * (retry, pick a site, setup) get their own instruction. Pure fixtures; the real saved-corpus workspace is exercised
 * in tests/workflow-facts.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { BatchView, BriefSummary, ProviderStatus, RunView, SavedSearchSummary } from "@/lib/api-types";
import { FRESH_STATE, cellLink, firstStep, quickStartSteps, researchState } from "@/components/workflow/researchState";
import { WORKFLOW_STEPS, instructionMarkdown, instructionText } from "@/components/workflow/steps";

const NAMES = ["Mary’s Gone Crackers", "World Pantry", "True Story Foods"];
const NOW = new Date("2026-11-19T17:00:00.000Z");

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
    status: "defined",
    statusReason: null,
    mode: null,
    provider: null,
    queries: [],
    criteria: null,
    referenceBriefId: null,
    outputBriefId: null,
    savedSearchId: null,
    resultCount: null,
    attemptCount: 0,
    lastError: null,
    startedAt: null,
    finishedAt: null,
    updatedAt: "2026-11-18T17:00:00.000Z",
    hasSavedOutput: false,
    canRetry: false,
    ...over,
  };
}

function batch(runs: RunView[], over: Partial<BatchView> = {}): BatchView {
  return { id: "batch_1", name: "First research batch", status: "defined", launchedAt: null, finishedAt: null, runs, ...over };
}

function providers(configured: boolean): ProviderStatus {
  return {
    search: configured
      ? { provider: "claude", configured: true, label: "Claude web search", model: "claude-test" }
      : { provider: "none", configured: false, label: "Claude web search", missing: "ANTHROPIC_API_KEY" },
    apollo: { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: { provider: "none", configured: false },
    sdrName: "Nick",
    callbackNumber: null,
  };
}

function brief(id: string, org: string): BriefSummary {
  return {
    id,
    runId: null,
    query: org,
    orgName: org,
    facilityId: null,
    facilityName: null,
    city: null,
    state: null,
    territoryStatus: "outside",
    status: "ready",
    provenance: "live",
    asOf: "2026-11-18T17:00:00.000Z",
    headline: "",
    updatedAt: "2026-11-18T17:00:00.000Z",
  };
}

function search(id: string, over: Partial<SavedSearchSummary> = {}): SavedSearchSummary {
  return {
    id,
    name: "East Bay snack & bakery plants",
    queryText: "q",
    inputKind: "reference_brief",
    isDemo: false,
    runId: "run_4",
    status: "succeeded",
    resultCount: 4,
    provenance: "live",
    executedAt: "2026-11-18T17:00:00.000Z",
    createdAt: "2026-11-18T17:00:00.000Z",
    ...over,
  } as SavedSearchSummary;
}

const LAUNCHED = "2026-11-18T16:00:00.000Z";

describe("researchState", () => {
  it("fresh: no batch launched (or no batch at all) → the DESIGN.md first step", () => {
    const fresh = researchState({ batch: batch([1, 2, 3, 4, 5, 6].map((n) => run(n))), briefs: [], searches: [], providers: providers(true), now: NOW });
    expect(fresh.phase).toBe("fresh");
    expect(fresh.primary).toBe("Run first research batch");
    expect(researchState({ batch: null, briefs: [], searches: [], providers: null }).phase).toBe("fresh");
    expect(firstStep(fresh)).toBe(WORKFLOW_STEPS[0]);
    expect(quickStartSteps(FRESH_STATE)).toEqual([...WORKFLOW_STEPS]);
  });

  it("ready after a live run: names View N eligible beside the first reference, with a direct link to its matches", () => {
    const runs = [
      run(1, { status: "succeeded", mode: "live", outputBriefId: "brief_1" }),
      run(2, { status: "succeeded", mode: "live", outputBriefId: "brief_2" }),
      run(3, { status: "succeeded", mode: "live", outputBriefId: "brief_3" }),
      run(4, { status: "succeeded", mode: "live", savedSearchId: "ss_1", resultCount: 4, eligibleCount: 3, reviewCount: 1 }),
      run(5, { status: "succeeded", mode: "live", savedSearchId: "ss_2", resultCount: 0, eligibleCount: 0, reviewCount: 0 }),
      run(6, { status: "succeeded", mode: "live", savedSearchId: "ss_3", resultCount: 2, eligibleCount: 2, reviewCount: 0 }),
    ];
    const st = researchState({
      batch: batch(runs, { launchedAt: LAUNCHED, status: "completed" }),
      briefs: [brief("brief_1", NAMES[0]), brief("brief_2", NAMES[1]), brief("brief_3", NAMES[2])],
      searches: [search("ss_1"), search("ss_2", { resultCount: 0 }), search("ss_3")],
      providers: providers(true),
      now: NOW,
    });
    expect(st.phase).toBe("ready");
    expect(st.primary).toBeNull();
    expect(st.example).toMatchObject({
      company: "Mary’s Gone Crackers",
      brief: { label: "Open brief", href: "/research/briefs/brief_1" },
      matches: { label: "View 3 eligible", href: "/research/searches/ss_1" },
    });
    const step = firstStep(st);
    expect(step.title).toBe("1. Reopen the research");
    expect(instructionMarkdown(step.instruction)).toBe("On **Research**, choose **View 3 eligible** beside Mary’s Gone Crackers.");
    expect(instructionText(step.instruction)).not.toContain("Run first research batch");
    expect(step.note).toBeUndefined();
    expect(step.links).toEqual([
      { href: "/research", label: "Open Research" },
      { href: "/research/searches/ss_1", label: "Open Mary’s Gone Crackers matches" },
    ]);
    expect(step.preview).toBe("reopen");
    expect(step.previewData).toEqual({ brief: "Open brief", matches: "View 3 eligible", briefOpens: true, matchesOpens: true, progress: null });
    expect(step.previewLabel).toContain("the matches cell reads View 3 eligible");
    expect(step.previewLabel).toContain("Reference company, Company brief and Matches");
    // Steps 2–6 stay DESIGN.md's.
    expect(quickStartSteps(st).slice(1)).toEqual(WORKFLOW_STEPS.slice(1));
  });

  it("ready on saved research while live research needs setup: names the saved links and says why", () => {
    const runs = [
      run(1, { status: "pending", mode: "saved", outputBriefId: "brief_1", hasSavedOutput: true }),
      run(2, { status: "pending", mode: "saved", outputBriefId: "brief_2", hasSavedOutput: true }),
      run(3, { status: "pending", mode: "saved", outputBriefId: "brief_3", hasSavedOutput: true }),
      run(4, { status: "partial", mode: "saved", savedSearchId: "ss_1", resultCount: 2, eligibleCount: 2, reviewCount: 0, hasSavedOutput: true }),
      run(5, { status: "partial", mode: "saved", savedSearchId: "ss_2", resultCount: 0, hasSavedOutput: true }),
      run(6, { status: "partial", mode: "saved", savedSearchId: "ss_3", resultCount: 0, hasSavedOutput: true }),
    ];
    const savedBrief = { ...brief("brief_1", NAMES[0]), provenance: "saved" as const, asOf: "2026-11-18" };
    const st = researchState({
      batch: batch(runs, { launchedAt: LAUNCHED, status: "attention" }),
      briefs: [savedBrief, brief("brief_2", NAMES[1]), brief("brief_3", NAMES[2])],
      searches: [search("ss_1", { status: "partial", provenance: "saved", resultCount: 2 })],
      providers: providers(false),
      now: NOW,
    });
    expect(st.phase).toBe("ready");
    expect(st.setupNeeded).toBe(true);
    expect(st.example?.brief).toEqual({ label: "Saved brief · Nov 18, 2026", href: "/research/briefs/brief_1" });
    expect(st.example?.matches).toEqual({ label: "2 saved matches", href: "/research/searches/ss_1" });
    expect(instructionText(firstStep(st).instruction)).toBe("On Research, choose 2 saved matches beside Mary’s Gone Crackers.");
    expect(firstStep(st).note).toBe("Live research needs setup, so these are the saved versions until it runs.");
  });

  it("saved research while live research needs setup: the illustration leads the brief cell with Setup needed and keeps the saved link beneath, as Research does", () => {
    const runs = [
      run(1, { status: "pending", mode: "saved", outputBriefId: "brief_1", hasSavedOutput: true }),
      run(2, { status: "pending", mode: "saved", outputBriefId: "brief_2", hasSavedOutput: true }),
      run(3, { status: "pending", mode: "saved", outputBriefId: "brief_3", hasSavedOutput: true }),
      run(4, { status: "partial", mode: "saved", savedSearchId: "ss_1", resultCount: 2, eligibleCount: 2, reviewCount: 0, hasSavedOutput: true }),
      run(5, { status: "partial", mode: "saved", savedSearchId: "ss_2", resultCount: 0, hasSavedOutput: true }),
      run(6, { status: "partial", mode: "saved", savedSearchId: "ss_3", resultCount: 0, hasSavedOutput: true }),
    ];
    const savedBrief = { ...brief("brief_1", NAMES[0]), provenance: "saved" as const, asOf: "2026-11-18" };
    const st = researchState({
      batch: batch(runs, { launchedAt: LAUNCHED, status: "attention" }),
      briefs: [savedBrief, brief("brief_2", NAMES[1]), brief("brief_3", NAMES[2])],
      searches: [search("ss_1", { status: "partial", provenance: "saved", resultCount: 2 })],
      providers: providers(false),
      now: NOW,
    });
    expect(st.example).toMatchObject({ briefPlace: "beneath", matchesPlace: "cell", savedResearch: true, briefState: "Setup needed" });
    const step = firstStep(st);
    // The brief cell's main text is its state; the saved brief is the small link beneath it (BatchTable's layout).
    expect(step.previewData).toEqual({
      brief: "Setup needed",
      briefOpens: false,
      briefBeneath: "Saved brief · Nov 18, 2026",
      matches: "2 saved matches",
      matchesOpens: true,
      progress: null,
    });
    expect(step.previewLabel).toContain("the brief cell reads Setup needed, with the link Saved brief · Nov 18, 2026 beneath it");
  });

  it("live results while live research needs setup again (a key removed or failing): never called the saved versions", () => {
    const runs = [
      run(1, { status: "succeeded", mode: "live", outputBriefId: "brief_1" }),
      run(2, { status: "succeeded", mode: "live", outputBriefId: "brief_2" }),
      run(3, { status: "succeeded", mode: "live", outputBriefId: "brief_3" }),
      run(4, { status: "succeeded", mode: "live", savedSearchId: "ss_1", resultCount: 2, eligibleCount: 2, reviewCount: 0 }),
      run(5, { status: "succeeded", mode: "live", savedSearchId: "ss_2", resultCount: 0, eligibleCount: 0, reviewCount: 0 }),
      run(6, { status: "succeeded", mode: "live", savedSearchId: "ss_3", resultCount: 1, eligibleCount: 1, reviewCount: 0 }),
    ];
    const st = researchState({
      batch: batch(runs, { launchedAt: LAUNCHED, status: "completed" }),
      briefs: [brief("brief_1", NAMES[0]), brief("brief_2", NAMES[1]), brief("brief_3", NAMES[2])],
      searches: [search("ss_1", { resultCount: 2 }), search("ss_2", { resultCount: 0 }), search("ss_3", { resultCount: 1 })],
      providers: providers(false),
      now: NOW,
    });
    expect(st.setupNeeded).toBe(true);
    expect(st.example).toMatchObject({ brief: { label: "Open brief" }, matches: { label: "View 2 eligible" }, savedResearch: false });
    const step = firstStep(st);
    expect(instructionText(step.instruction)).toBe("On Research, choose View 2 eligible beside Mary’s Gone Crackers.");
    expect(step.note).not.toMatch(/saved versions/);
    expect(step.note).toBe("Live research needs setup before new runs; these results stay open meanwhile.");
  });

  it("live results kept from an interrupted run (Partial brief) are not saved research either", () => {
    const runs = [
      run(1, { status: "failed", mode: "live", outputBriefId: "brief_1", canRetry: true }),
      run(2, { status: "failed", canRetry: true }),
      run(3, { status: "failed", canRetry: true }),
      run(4),
      run(5),
      run(6),
    ];
    const st = researchState({ batch: batch(runs, { launchedAt: LAUNCHED, status: "attention" }), briefs: [brief("brief_1", NAMES[0])], searches: [], providers: providers(false), now: NOW });
    expect(st.example?.brief).toEqual({ label: "Partial brief", href: "/research/briefs/brief_1" });
    expect(st.example).toMatchObject({ briefPlace: "beneath", savedResearch: false });
    expect(instructionText(firstStep(st).instruction)).toBe("On Research, choose Partial brief beside Mary’s Gone Crackers.");
    expect(firstStep(st).note ?? "").not.toMatch(/saved versions/);
  });

  it("running: Queued / Running until a brief is ready, with the progress in the illustration", () => {
    const runs = [run(1, { status: "running" }), run(2, { status: "queued" }), run(3, { status: "queued" }), run(4, { status: "queued" }), run(5, { status: "queued" }), run(6, { status: "queued" })];
    const st = researchState({ batch: batch(runs, { launchedAt: LAUNCHED, status: "running" }), briefs: [], searches: [], providers: providers(true), now: NOW });
    expect(st.phase).toBe("running");
    expect(st.progress).toEqual({ done: 0, total: 6 });
    const step = firstStep(st);
    expect(step.title).toBe("1. Let the research run");
    expect(instructionMarkdown(step.instruction)).toBe("On **Research**, each reference company shows **Queued** or **Running** until its brief is ready, then **Open brief**.");
    expect(step.previewData).toMatchObject({ brief: "Running", briefOpens: false, progress: "Running · 0 of 6" });
  });

  it("attention: nothing opens until the rep acts → names the action under the title", () => {
    const runs = [
      run(1, { status: "failed", canRetry: true, lastError: "Timed out" }),
      run(2, { status: "failed", canRetry: true }),
      run(3, { status: "failed", canRetry: true }),
      run(4),
      run(5),
      run(6),
    ];
    const st = researchState({ batch: batch(runs, { launchedAt: LAUNCHED, status: "attention" }), briefs: [], searches: [], providers: providers(true), now: NOW });
    expect(st.phase).toBe("attention");
    expect(st.primary).toBe("Retry Mary’s Gone Crackers brief");
    const step = firstStep(st);
    expect(step.title).toBe("1. Check the research");
    expect(instructionMarkdown(step.instruction)).toBe("On **Research**, choose **Retry Mary’s Gone Crackers brief**; **Why** in each row says what it waits for.");
  });

  it("cellLink opens only real results (never the Settings link of a Setup needed cell)", () => {
    expect(cellLink({ label: "Setup needed", icon: "setup", tone: "warn", href: "/settings", detail: null, reason: null, retryRunId: null, saved: null, busy: false })).toBeNull();
    expect(cellLink({ label: "Pick a site", icon: "pick", tone: "accent", href: "/research/briefs/b", detail: null, reason: null, retryRunId: null, saved: null, busy: false })).toEqual({
      label: "Pick a site",
      href: "/research/briefs/b",
    });
  });
});
