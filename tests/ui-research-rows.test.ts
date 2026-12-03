import { describe, expect, it } from "vitest";
import type { BatchView, RunView } from "@/lib/api-types";
import type { RunStatus } from "@/lib/types";
import {
  batchActive,
  batchProgress,
  briefCell,
  buildRows,
  matchesCell,
  pairRuns,
  primaryAction,
  referenceName,
  withRun,
  batchTerritoryName,
  eligibilityText,
  sharedProvenance,
  type RowContext,
} from "@/components/research/batchRows";

const NAMES = ["Mary’s Gone Crackers", "World Pantry", "True Story Foods"];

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

const NOW = new Date("2026-11-19T17:00:00.000Z");

function ctx(over: Partial<RowContext> = {}): RowContext {
  return { launched: true, searchConfigured: true, briefs: new Map(), searches: new Map(), ...over };
}

const allDefined = () => [1, 2, 3, 4, 5, 6].map((n) => run(n));

describe("pairRuns", () => {
  it("pairs slot n with the discovery run that depends on it, in slot order", () => {
    // Shuffled input order must not matter.
    const runs = [run(6), run(2), run(4), run(1), run(5), run(3)];
    const pairs = pairRuns(runs);
    expect(pairs.map((p) => [p.company.slot, p.discovery?.slot])).toEqual([
      [1, 4],
      [2, 5],
      [3, 6],
    ]);
  });

  it("uses dependsOnRunId over slot arithmetic", () => {
    const runs = [run(1), run(2), run(3), run(4, { dependsOnRunId: "run_2" }), run(5, { dependsOnRunId: "run_1" }), run(6)];
    const pairs = pairRuns(runs);
    expect(pairs[0].discovery?.id).toBe("run_5");
    expect(pairs[1].discovery?.id).toBe("run_4");
    expect(pairs[2].discovery?.id).toBe("run_6");
  });

  it("falls back to slot n + 3 when dependsOnRunId is missing", () => {
    const runs = [run(1), run(4, { dependsOnRunId: null })];
    expect(pairRuns(runs)[0].discovery?.id).toBe("run_4");
  });

  it("leaves a company without a discovery run unpaired", () => {
    expect(pairRuns([run(1)])[0].discovery).toBeNull();
  });
});

describe("referenceName", () => {
  it("takes the name before the em dash", () => {
    expect(referenceName(run(1))).toBe("Mary’s Gone Crackers");
  });
  it("falls back to the query", () => {
    expect(referenceName(run(1, { label: "" }))).toBe("Mary’s Gone Crackers");
  });
});

describe("briefCell", () => {
  it("shows Ready before launch with nothing to open", () => {
    const c = briefCell(run(1), ctx({ launched: false }));
    expect(c).toMatchObject({ label: "Ready", icon: "ready", href: null, busy: false });
  });

  it.each<[RunStatus, string, string]>([
    ["queued", "Queued", "queued"],
    ["running", "Running", "running"],
  ])("%s -> %s", (status, label, icon) => {
    const c = briefCell(run(1, { status }), ctx());
    expect(c.label).toBe(label);
    expect(c.icon).toBe(icon);
    expect(c.busy).toBe(status === "running");
  });

  // Deliberate change (audit): the finished cell's link reads as the action ("Open brief"); `label` stays the state.
  // Pilot pass (R3): the provenance has its own field ("Live research", "Saved public record", "Fixture (test data)"),
  // apart from other qualifiers, so the reference section can state it once when every cell shares it.
  it("opens the brief when it succeeded and labels its provenance", () => {
    const live = briefCell(run(1, { status: "succeeded", mode: "live", outputBriefId: "brf_1" }), ctx());
    expect(live).toMatchObject({ label: "Ready", actionLabel: "Open brief", icon: "brief", href: "/research/briefs/brf_1", provenance: "Live research", detail: null });
    const liveDated = briefCell(
      run(1, { status: "succeeded", mode: "live", outputBriefId: "brf_1" }),
      ctx({ now: NOW, briefs: new Map([["brf_1", { asOf: "2026-11-19", provenance: "live", city: null, state: null, orgName: null }]]) }),
    );
    expect(liveDated.provenance).toBe("Live research · Nov 19, 2026");
    const fixture = briefCell(run(1, { status: "succeeded", mode: "fixture", outputBriefId: "brf_1" }), ctx());
    expect(fixture.provenance).toBe("Fixture (test data)");
    // Nothing to open: no action.
    expect(briefCell(run(1, { status: "succeeded", mode: "live" }), ctx()).actionLabel).toBeNull();
  });

  it("shows the saved date for saved-mode briefs, always with its year (the same text in any later year)", () => {
    const at = (asOf: string, now: Date = NOW) =>
      briefCell(
        run(1, { status: "succeeded", mode: "saved", outputBriefId: "brf_1" }),
        ctx({ now, briefs: new Map([["brf_1", { asOf, provenance: "saved", city: "Reno", state: "NV", orgName: "Mary's" }]]) }),
      );
    expect(at("2026-11-18").provenance).toBe("Saved public record · Nov 18, 2026");
    expect(at("2026-11-18", new Date("2027-02-01T12:00:00Z")).provenance).toBe("Saved public record · Nov 18, 2026");
    expect(at("2022-09-20").provenance).toBe("Saved public record · Sep 20, 2022");
  });

  it("a partial brief still opens as Open brief, labeled with its gaps", () => {
    const c = briefCell(run(1, { status: "partial", outputBriefId: "brf_1" }), ctx());
    expect(c).toMatchObject({ label: "Ready", actionLabel: "Open brief", detail: "Gaps" });
  });

  it("asks Nick to pick a site and links to the brief", () => {
    const c = briefCell(run(2, { status: "needs_selection", outputBriefId: "brf_2" }), ctx());
    expect(c).toMatchObject({ label: "Pick a site", icon: "pick", href: "/research/briefs/brf_2" });
  });

  it("pending without a key: Setup needed + saved brief link with its date", () => {
    const c = briefCell(
      run(1, { status: "pending", outputBriefId: "brf_1", hasSavedOutput: true, statusReason: "Live research needs ANTHROPIC_API_KEY (Claude web search)" }),
      ctx({ searchConfigured: false, briefs: new Map([["brf_1", { asOf: "2026-11-18", provenance: "saved", city: null, state: null, orgName: null }]]) }),
    );
    expect(c.label).toBe("Setup needed");
    expect(c.icon).toBe("setup");
    expect(c.href).toBe("/settings");
    expect(c.saved).toEqual({ label: "Saved brief · Nov 18, 2026", href: "/research/briefs/brf_1" });
    expect(c.reason).toContain("ANTHROPIC_API_KEY");
  });

  it("pending with a configured provider is Pending, not Setup needed", () => {
    const c = briefCell(run(1, { status: "pending" }), ctx({ searchConfigured: true }));
    expect(c.label).toBe("Pending");
    expect(c.saved).toBeNull();
  });

  it("pending after a setup error (key set but rejected / web search off) is Setup needed, linking to Settings", () => {
    const c = briefCell(
      run(1, { status: "pending", statusReason: "Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local" }),
      ctx({ searchConfigured: true, setupNeeded: true }),
    );
    expect(c).toMatchObject({ label: "Setup needed", icon: "setup", href: "/settings" });
    expect(c.reason).toContain("rejected");
  });

  it("failed: Retry on that run only, reason from statusReason then lastError", () => {
    const c = briefCell(run(3, { status: "failed", canRetry: true, statusReason: null, lastError: "HTTP 429" }), ctx());
    expect(c).toMatchObject({ label: "Retry", icon: "retry", retryRunId: "run_3", reason: "HTTP 429" });
    const noRetry = briefCell(run(3, { status: "failed", canRetry: false }), ctx());
    expect(noRetry.retryRunId).toBeNull();
  });

  it("failed after partial live progress links to the partial brief; 'Saved brief · date' only for saved research", () => {
    const briefs = new Map([["brf_3", { asOf: "2026-11-19", provenance: "live" as const, city: null, state: null, orgName: null }]]);
    const live = briefCell(run(3, { status: "failed", canRetry: true, outputBriefId: "brf_3", hasSavedOutput: false, statusReason: "HTTP 529" }), ctx({ briefs }));
    expect(live).toMatchObject({ label: "Retry", retryRunId: "run_3" });
    expect(live.saved).toEqual({ label: "Partial brief", href: "/research/briefs/brf_3" });
    const saved = briefCell(
      run(3, { status: "failed", canRetry: true, outputBriefId: "brf_3", hasSavedOutput: true }),
      ctx({ briefs: new Map([["brf_3", { asOf: "2026-11-18", provenance: "saved", city: null, state: null, orgName: null }]]) }),
    );
    expect(saved.saved).toEqual({ label: "Saved brief · Nov 18, 2026", href: "/research/briefs/brf_3" });
    // A pending run that kept an earlier live brief still links to it, without calling it saved.
    const pending = briefCell(run(3, { status: "pending", outputBriefId: "brf_3", hasSavedOutput: false }), ctx({ searchConfigured: false, briefs }));
    expect(pending).toMatchObject({ label: "Setup needed", saved: { label: "Partial brief", href: "/research/briefs/brf_3" } });
    // Nothing to open without a brief.
    expect(briefCell(run(3, { status: "failed", canRetry: true }), ctx()).saved).toBeNull();
  });

  it("blocked shows its reason", () => {
    const c = briefCell(run(1, { status: "blocked", statusReason: "Insufficient evidence" }), ctx());
    expect(c).toMatchObject({ label: "Blocked", reason: "Insufficient evidence" });
  });

  it("partial briefs still open, flagged with gaps", () => {
    const c = briefCell(run(1, { status: "partial", outputBriefId: "brf_1", statusReason: "No phone route found" }), ctx());
    expect(c).toMatchObject({ label: "Ready", detail: "Gaps", href: "/research/briefs/brf_1", reason: "No phone route found" });
  });
});

describe("matchesCell", () => {
  it("Ready before launch", () => {
    expect(matchesCell(run(4), run(1), ctx({ launched: false })).label).toBe("Ready");
  });

  it("Waiting on brief while the dependency is still working", () => {
    for (const s of ["defined", "queued", "running"] as RunStatus[]) {
      expect(matchesCell(run(4, { status: "queued" }), run(1, { status: s }), ctx()).label).toBe("Waiting on brief");
    }
    expect(matchesCell(run(4), run(1, { status: "running" }), ctx()).label).toBe("Waiting on brief");
  });

  it("explains why it waits when the brief needs a site or failed", () => {
    expect(matchesCell(run(5, { status: "queued" }), run(2, { status: "needs_selection" }), ctx()).reason).toMatch(/Pick a site/);
    expect(matchesCell(run(5, { status: "queued" }), run(2, { status: "failed" }), ctx()).reason).toMatch(/Retry/);
  });

  it("Queued once the brief is done", () => {
    expect(matchesCell(run(4, { status: "queued" }), run(1, { status: "succeeded" }), ctx()).label).toBe("Queued");
  });

  // Pilot pass (decision 2, R2): the action follows the shared count builder (vocabulary researchMatchAction) and
  // lands where it says — the list, the held list (#needs-review) or the zero-result block (#edit-search).
  it("uses the real result count, including zero, until eligibility is computed", () => {
    const three = matchesCell(run(4, { status: "succeeded", resultCount: 3, savedSearchId: "ss_4", mode: "live" }), run(1), ctx());
    expect(three).toMatchObject({ label: "3 matches", actionLabel: "View 3 matches", icon: "matches", href: "/research/searches/ss_4", secondary: null });
    const one = matchesCell(run(4, { status: "succeeded", resultCount: 1, savedSearchId: "ss_4" }), run(1), ctx());
    expect(one.label).toBe("1 match");
    expect(one.actionLabel).toBe("View 1 match");
    const zero = matchesCell(run(4, { status: "succeeded", resultCount: 0, savedSearchId: "ss_4" }), run(1), ctx());
    expect(zero).toMatchObject({
      label: "0 matches",
      actionLabel: "0 matches",
      icon: "empty",
      href: "/research/searches/ss_4#edit-search",
      secondary: { label: "Edit this search", href: "/research?edit=ss_4#find-similar" },
    });
  });

  it("once reviewed: View N eligible with 'M need review' beneath, linking to the held list", () => {
    const c = matchesCell(run(4, { status: "succeeded", resultCount: 7, eligibleCount: 2, reviewCount: 2, savedSearchId: "ss_4", mode: "live" }), run(1), ctx());
    expect(c).toMatchObject({
      label: "2 eligible · 2 need review",
      actionLabel: "View 2 eligible",
      tone: "ok",
      href: "/research/searches/ss_4",
      secondary: { label: "2 need review", href: "/research/searches/ss_4#needs-review" },
      beneath: null,
    });
    // The counts are not repeated under the action.
    expect(c.counts ?? null).toBeNull();
    const one = matchesCell(run(4, { status: "succeeded", resultCount: 2, eligibleCount: 1, reviewCount: 1, savedSearchId: "ss_4" }), run(1), ctx());
    expect(one).toMatchObject({ actionLabel: "View 1 eligible", secondary: { label: "1 needs review" } });
    const noneHeld = matchesCell(run(4, { status: "succeeded", resultCount: 3, eligibleCount: 3, reviewCount: 0, savedSearchId: "ss_4" }), run(1), ctx());
    expect(noneHeld).toMatchObject({ actionLabel: "View 3 eligible", secondary: null });
  });

  it("once reviewed: nothing eligible but some held reads Review N held → the held list, never View 0", () => {
    const c = matchesCell(run(6, { status: "succeeded", resultCount: 8, eligibleCount: 0, reviewCount: 3, savedSearchId: "ss_6" }), run(3), ctx());
    expect(c).toMatchObject({ label: "0 eligible · 3 need review", actionLabel: "Review 3 held", beneath: "0 eligible", href: "/research/searches/ss_6#needs-review", tone: "warn" });
    expect(c.actionLabel).not.toMatch(/View 0/);
  });

  it("once reviewed: 0 matches only when eligible and review are both 0 after success (removed rows don't count)", () => {
    const c = matchesCell(
      run(5, { status: "succeeded", resultCount: 2, eligibleCount: 0, reviewCount: 0, savedSearchId: "ss_5" }),
      run(2),
      ctx({ searches: new Map([["ss_5", { resultCount: 2, executedAt: null, provenance: "live", status: "succeeded", eligibleCount: 0, reviewCount: 0, removedCount: 2 }]]) }),
    );
    expect(c).toMatchObject({
      label: "0 matches",
      actionLabel: "0 matches",
      beneath: "2 removed by validation",
      icon: "empty",
      href: "/research/searches/ss_5#edit-search",
      secondary: { label: "Edit this search", href: "/research?edit=ss_5#find-similar" },
    });
    // Not succeeded: never a 0 count, even with eligibility computed.
    const pending = matchesCell(run(5, { status: "pending", resultCount: 0, eligibleCount: 0, reviewCount: 0, savedSearchId: "ss_5" }), run(2), ctx({ searchConfigured: false }));
    expect(`${pending.label} ${pending.counts ?? ""} ${pending.saved?.label ?? ""}`).not.toMatch(/\b0 (saved )?match/);
  });

  it("reads eligibility from the saved search when the run does not carry it", () => {
    const c = matchesCell(
      run(4, { status: "succeeded", resultCount: 5, savedSearchId: "ss_4" }),
      run(1),
      ctx({ searches: new Map([["ss_4", { resultCount: 5, executedAt: null, provenance: "live", status: "succeeded", eligibleCount: 2, reviewCount: 2 }]]) }),
    );
    expect(c).toMatchObject({ actionLabel: "View 2 eligible", label: "2 eligible · 2 need review", secondary: { label: "2 need review" } });
  });

  it("a blocked search whose brief exists offers that brief as its next step (R7)", () => {
    const c = matchesCell(run(6, { status: "blocked", statusReason: "No verified operating evidence" }), run(3, { status: "succeeded", outputBriefId: "brf_3" }), ctx());
    expect(c).toMatchObject({ label: "Blocked", actionLabel: "Open brief to confirm evidence", href: "/research/briefs/brf_3", reason: "No verified operating evidence" });
    expect(matchesCell(run(6, { status: "blocked" }), run(3), ctx()).href).toBeNull();
  });

  it("partial saved matches keep their state label and add the eligibility counts", () => {
    const c = matchesCell(run(5, { status: "partial", resultCount: 3, eligibleCount: 2, reviewCount: 1, savedSearchId: "ss_5" }), run(2), ctx({ searchConfigured: false }));
    expect(c).toMatchObject({ label: "3 saved matches", detail: "Setup needed", counts: "2 eligible · 1 needs review" });
  });

  it("never shows a numeric score: labels carry counts of facilities only", () => {
    const c = matchesCell(run(4, { status: "succeeded", resultCount: 5, eligibleCount: 2, reviewCount: 2, savedSearchId: "ss_4" }), run(1), ctx());
    expect(`${c.label} ${c.actionLabel} ${c.counts} ${c.detail ?? ""}`).not.toMatch(/score|%|\/\s*10|\b\d+\.\d+\b/i);
  });

  it("eligibilityText reads counts in words", () => {
    expect(eligibilityText(4, 2)).toBe("4 eligible · 2 need review");
    expect(eligibilityText(0, 1)).toBe("0 eligible · 1 needs review");
    expect(eligibilityText(3, 0)).toBe("3 eligible");
    expect(eligibilityText(null, null)).toBeNull();
  });

  it("falls back to the saved search's count when the run has none", () => {
    const c = matchesCell(
      run(4, { status: "succeeded", resultCount: null, savedSearchId: "ss_4" }),
      run(1),
      ctx({ searches: new Map([["ss_4", { resultCount: 2, executedAt: null, provenance: "live", status: "succeeded" }]]) }),
    );
    expect(c.label).toBe("2 matches");
  });

  it("partial without a key: N saved matches · Setup needed", () => {
    const c = matchesCell(run(5, { status: "partial", resultCount: 2, savedSearchId: "ss_5", hasSavedOutput: true }), run(2), ctx({ searchConfigured: false }));
    expect(c).toMatchObject({ label: "2 saved matches", detail: "Setup needed", icon: "partial", href: "/research/searches/ss_5" });
    const one = matchesCell(run(5, { status: "partial", resultCount: 1, savedSearchId: "ss_5" }), run(2), ctx({ searchConfigured: false }));
    expect(one.label).toBe("1 saved match");
  });

  it("pending with saved matches behaves like partial; without any shows Setup needed, never a 0 count", () => {
    const withSaved = matchesCell(run(6, { status: "pending", resultCount: 2, savedSearchId: "ss_6", hasSavedOutput: true }), run(3), ctx({ searchConfigured: false }));
    expect(withSaved).toMatchObject({ label: "2 saved matches", detail: "Setup needed" });
    const zeroSaved = matchesCell(run(6, { status: "pending", resultCount: 0, savedSearchId: "ss_6", hasSavedOutput: true }), run(3), ctx({ searchConfigured: false }));
    expect(zeroSaved).toMatchObject({ label: "Setup needed", icon: "setup", href: "/settings" });
    expect(zeroSaved.saved).toEqual({ label: "Saved records searched", href: "/research/searches/ss_6" });
    const none = matchesCell(run(6, { status: "pending" }), run(3), ctx({ searchConfigured: false }));
    expect(none).toMatchObject({ label: "Setup needed", href: "/settings" });
  });

  it("0 matches appears only for a succeeded run", () => {
    const statuses: RunStatus[] = ["defined", "queued", "running", "partial", "pending", "blocked", "failed", "needs_selection"];
    for (const status of statuses) {
      for (const configured of [true, false]) {
        for (const hasSavedOutput of [true, false]) {
          const c = matchesCell(
            run(4, { status, resultCount: 0, savedSearchId: "ss_4", hasSavedOutput, canRetry: true }),
            run(1, { status: "succeeded" }),
            ctx({ searchConfigured: configured }),
          );
          expect(`${c.label} ${c.detail ?? ""} ${c.saved?.label ?? ""}`).not.toMatch(/\b0 (saved )?match/);
        }
      }
    }
    expect(matchesCell(run(4, { status: "succeeded", resultCount: 0, savedSearchId: "ss_4" }), run(1), ctx()).label).toBe("0 matches");
  });

  it("partial with a configured key but a setup error shows Setup needed, not Live pending", () => {
    const c = matchesCell(run(5, { status: "partial", resultCount: 2, savedSearchId: "ss_5" }), run(2), ctx({ searchConfigured: true, setupNeeded: true }));
    expect(c).toMatchObject({ label: "2 saved matches", detail: "Setup needed" });
    const ok = matchesCell(run(5, { status: "partial", resultCount: 2, savedSearchId: "ss_5" }), run(2), ctx({ searchConfigured: true }));
    expect(ok.detail).toBe("Live pending");
  });

  it("failed keeps partial results as a saved link with their count", () => {
    const c = matchesCell(run(6, { status: "failed", canRetry: true, resultCount: 3, savedSearchId: "ss_6", hasSavedOutput: true }), run(3), ctx());
    expect(c).toMatchObject({ label: "Retry", retryRunId: "run_6" });
    expect(c.saved).toEqual({ label: "3 saved matches", href: "/research/searches/ss_6" });
  });

  it("failed after an interrupted live search links to its partial results: 'N matches so far', never '0 …'", () => {
    // Interrupted live discovery: the saved search keeps provenance "live", so hasSavedOutput is false.
    const c = matchesCell(run(6, { status: "failed", canRetry: true, resultCount: 3, savedSearchId: "ss_6", hasSavedOutput: false, mode: "live" }), run(3), ctx());
    expect(c).toMatchObject({ label: "Retry", retryRunId: "run_6", href: null });
    expect(c.saved).toEqual({ label: "3 matches so far", href: "/research/searches/ss_6" });
    const one = matchesCell(run(6, { status: "failed", canRetry: true, resultCount: 1, savedSearchId: "ss_6" }), run(3), ctx());
    expect(one.saved?.label).toBe("1 match so far");
    const none = matchesCell(run(6, { status: "failed", canRetry: true, resultCount: 0, savedSearchId: "ss_6" }), run(3), ctx());
    expect(none.saved).toEqual({ label: "Partial search", href: "/research/searches/ss_6" });
    expect(`${none.label} ${none.saved?.label}`).not.toMatch(/\b0\b/);
    // Saved research keeps its "saved" wording; no search → nothing to open.
    expect(matchesCell(run(6, { status: "failed", canRetry: true, resultCount: 2, savedSearchId: "ss_6", hasSavedOutput: true }), run(3), ctx()).saved?.label).toBe(
      "2 saved matches",
    );
    expect(matchesCell(run(6, { status: "failed", canRetry: true }), run(3), ctx()).saved).toBeNull();
    // A pending run that kept live partial results links to them too.
    const pending = matchesCell(run(6, { status: "pending", resultCount: 2, savedSearchId: "ss_6", hasSavedOutput: false }), run(3), ctx({ searchConfigured: false }));
    expect(pending).toMatchObject({ label: "Setup needed", saved: { label: "2 matches so far", href: "/research/searches/ss_6" } });
  });

  it("blocked and failed are distinguishable", () => {
    const blocked = matchesCell(run(6, { status: "blocked", statusReason: "Brief lacks verified operating evidence" }), run(3), ctx());
    expect(blocked).toMatchObject({ label: "Blocked", icon: "blocked" });
    const failed = matchesCell(run(6, { status: "failed", canRetry: true, statusReason: "Timeout" }), run(3), ctx());
    expect(failed).toMatchObject({ label: "Retry", icon: "retry", retryRunId: "run_6", reason: "Timeout" });
    expect(blocked.icon).not.toBe(failed.icon);
  });

  it("blocked keeps its label and offers retry only when the server allows it", () => {
    const allowed = matchesCell(run(6, { status: "blocked", canRetry: true, statusReason: "No verified operating evidence" }), run(3), ctx());
    expect(allowed).toMatchObject({ label: "Blocked", retryRunId: "run_6" });
    expect(matchesCell(run(6, { status: "blocked", canRetry: false }), run(3), ctx()).retryRunId).toBeNull();
  });

  it("handles a missing discovery run", () => {
    expect(matchesCell(null, run(1), ctx()).label).toBe("Not defined");
  });
});

describe("buildRows / primaryAction / progress", () => {
  it("keeps Mary’s, World Pantry, True Story order with both cells", () => {
    const rows = buildRows(batch(allDefined()), ctx({ launched: false }));
    expect(rows.map((r) => r.name)).toEqual(NAMES);
    expect(rows.every((r) => r.brief.label === "Ready" && r.matches.label === "Ready")).toBe(true);
  });

  it("shows the verified place from the brief", () => {
    const runs = allDefined();
    runs[0] = run(1, { status: "succeeded", outputBriefId: "brf_1" });
    const rows = buildRows(
      batch(runs, { launchedAt: "2026-11-18T17:00:00Z" }),
      ctx({ briefs: new Map([["brf_1", { asOf: "2026-11-18", provenance: "live", city: "Reno", state: "NV", orgName: null }]]) }),
    );
    expect(rows[0].place).toBe("Reno, NV");
    expect(rows[1].place).toBeNull();
  });

  it("offers Run first research batch only before launch", () => {
    const b = batch(allDefined());
    expect(primaryAction(b, buildRows(b, ctx({ launched: false })), ctx())).toEqual({ kind: "launch", label: "Run first research batch" });
    const launched = batch(
      allDefined().map((r) => ({ ...r, status: "succeeded" as const })),
      { launchedAt: "2026-11-18T17:00:00Z" },
    );
    expect(primaryAction(launched, buildRows(launched, ctx()), ctx())).toBeNull();
  });

  it("after launch, orange only when something needs action: site pick first, then retry", () => {
    const runs = allDefined().map((r) => ({ ...r, status: "succeeded" as RunStatus }));
    runs[5] = { ...runs[5], status: "failed", canRetry: true };
    runs[1] = { ...runs[1], status: "needs_selection", outputBriefId: "brf_2" };
    const b = batch(runs, { launchedAt: "x" });
    const a = primaryAction(b, buildRows(b, ctx()), ctx());
    expect(a).toEqual({ kind: "pick", label: "Pick a site · World Pantry", href: "/research/briefs/brf_2", runId: "run_2" });
    runs[1] = { ...runs[1], status: "succeeded" };
    const b2 = batch(runs, { launchedAt: "x" });
    expect(primaryAction(b2, buildRows(b2, ctx()), ctx())).toEqual({ kind: "retry", label: "Retry True Story Foods matches", runId: "run_6" });
  });

  it("re-runs pending work once search is configured, but not while it is missing", () => {
    const runs = allDefined().map((r) => ({ ...r, status: "pending" as RunStatus }));
    const b = batch(runs, { launchedAt: "x" });
    expect(primaryAction(b, buildRows(b, ctx({ searchConfigured: false })), { searchConfigured: false })).toBeNull();
    expect(primaryAction(b, buildRows(b, ctx()), { searchConfigured: true })?.kind).toBe("relaunch");
  });

  it("tracks activity and progress", () => {
    const runs = allDefined();
    runs[0] = { ...runs[0], status: "succeeded" };
    runs[1] = { ...runs[1], status: "running" };
    runs[3] = { ...runs[3], status: "queued" };
    const b = batch(runs, { launchedAt: "x" });
    expect(batchActive(b)).toBe(true);
    expect(batchProgress(b)).toEqual({ done: 1, total: 6, active: true });
    expect(batchActive(batch(allDefined()))).toBe(false);
    expect(batchActive(null)).toBe(false);
  });

  it("names the territory from the batch's saved searches (configurable, never hard-coded)", () => {
    const runs = allDefined();
    runs[3] = run(4, { savedSearchId: "ss_4" });
    const searches: RowContext["searches"] = new Map([["ss_4", { resultCount: 0, executedAt: null, provenance: "live", status: "succeeded", territoryName: "Harbor District" }]]);
    expect(batchTerritoryName(batch(runs), searches)).toBe("Harbor District");
    expect(batchTerritoryName(batch(allDefined()), new Map())).toBeNull();
  });

  it("sharedProvenance: one line when every finished cell shares provenance and date; otherwise per cell", () => {
    const done = allDefined().map((r) => ({
      ...r,
      status: "succeeded" as RunStatus,
      mode: "live" as const,
      outputBriefId: r.slot! <= 3 ? `brf_${r.slot}` : null,
      savedSearchId: r.slot! > 3 ? `ss_${r.slot}` : null,
      resultCount: 2,
    }));
    const briefs: RowContext["briefs"] = new Map([1, 2, 3].map((n) => [`brf_${n}`, { asOf: "2026-11-19", provenance: "live" as const, city: null, state: null, orgName: null }]));
    // A search executed that evening in the workspace zone is the same calendar day as the briefs.
    const searches: RowContext["searches"] = new Map(
      [4, 5, 6].map((n) => [`ss_${n}`, { resultCount: 2, executedAt: "2026-11-20T02:00:00.000Z", provenance: "live" as const, status: "succeeded" as const }]),
    );
    const rows = buildRows(batch(done, { launchedAt: "x" }), ctx({ briefs, searches }));
    const shared = sharedProvenance(rows);
    // Scoped to the reference companies (the rep's own research is listed apart, under Your research).
    expect(shared.line).toBe("Reference company briefs and searches · Live research · Nov 19, 2026");
    expect(shared.rows.every((r) => !r.brief.provenance && !r.matches.provenance)).toBe(true);
    // The input rows are not mutated.
    expect(rows[0].brief.provenance).toBe("Live research · Nov 19, 2026");

    // One cell from another day (or saved research): each cell keeps its own line.
    const mixed = new Map(searches);
    mixed.set("ss_6", { resultCount: 2, executedAt: "2026-11-18T17:00:00.000Z", provenance: "live", status: "succeeded" });
    const per = sharedProvenance(buildRows(batch(done, { launchedAt: "x" }), ctx({ briefs, searches: mixed })));
    expect(per.line).toBeNull();
    expect(per.rows[2].matches.provenance).toBe("Live research · Nov 18, 2026");

    // Unfinished cells are never covered, and their qualifiers stay; one finished cell is not "shared".
    const partial = done.map((r) => (r.slot === 6 ? { ...r, status: "pending" as RunStatus, mode: null } : r));
    const p = sharedProvenance(buildRows(batch(partial, { launchedAt: "x" }), ctx({ briefs, searches, searchConfigured: false })));
    expect(p.line).toBe("Reference company briefs and searches · Live research · Nov 19, 2026");
    expect(p.rows[2].matches.label).toBe("Setup needed");
    expect(p.rows[2].matches.provenance ?? null).toBeNull();
    const lone = sharedProvenance(buildRows(batch([done[0]], { launchedAt: "x" }), ctx({ briefs })));
    expect(lone.line).toBeNull();
  });

  it("withRun replaces exactly one run", () => {
    const b = batch(allDefined());
    const next = withRun(b, run(6, { status: "queued" }));
    expect(next.runs.find((r) => r.id === "run_6")?.status).toBe("queued");
    expect(next.runs.filter((r) => r.status === "defined")).toHaveLength(5);
    expect(b.runs.find((r) => r.id === "run_6")?.status).toBe("defined");
  });
});
