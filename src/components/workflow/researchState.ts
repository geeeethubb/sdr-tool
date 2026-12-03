/**
 * Where the workspace stands with the reference research, so the Workflow tab's first step names what the rep will
 * actually see on Research (pure, unit-tested). Uses the Research tab's own row model (batchRows.ts), so the labels
 * here are the labels on screen: "Run first research batch" in a fresh workspace; "View 2 eligible" / "Review 3 held"
 * / "Open brief" (or the saved versions, "2 saved matches" / "Saved brief · Nov 18, 2026", while live research needs
 * setup) once the batch has run.
 */
import type { BatchView, BriefSummary, ProviderStatus, RunView, SavedSearchSummary } from "@/lib/api-types";
import { batchActive, batchProgress, buildRows, primaryAction, type CellState, type RowContext } from "@/components/research/batchRows";
import { liveResearchState } from "@/components/research/liveResearch";
import { MATCHES_COLUMN } from "@/lib/client/vocabulary";
import { WORKFLOW_STEPS, type CopyPart, type ReopenPreviewData, type WorkflowLink, type WorkflowStep } from "./steps";

/** fresh: the batch has not been launched · running: launched, nothing to open yet · ready: a brief or match list
 * opens · attention: launched and settled, but nothing opens until the rep acts (retry, pick a site, setup). */
export type ResearchPhase = "fresh" | "running" | "ready" | "attention";

export interface CellLink {
  /** The visible link text on Research ("Open brief", "View 2 eligible", "Saved brief · Nov 18, 2026"). */
  label: string;
  href: string;
}

/**
 * Where a cell's link sits (BatchTable's layout): "cell" is the cell's own action or state ("Open brief",
 * "2 saved matches", "Pick a site"); "beneath" is the small link kept under a state that opens nothing
 * ("Saved brief · Nov 18, 2026" under "Setup needed").
 */
export type CellLinkPlace = "cell" | "beneath";

export interface ResearchState {
  phase: ResearchPhase;
  /** Finished runs of the launched batch ("Running · 2 of 6"). */
  progress: { done: number; total: number } | null;
  /** First reference company with something to open (ready), else the first row (running / attention). */
  example: {
    company: string;
    brief: CellLink | null;
    matches: CellLink | null;
    /** What each cell shows when it opens nothing yet ("Queued", "Setup needed", "Waiting on brief"). */
    briefState: string;
    matchesState: string;
    /** Where each link sits in its cell (null: the cell has no link). */
    briefPlace?: CellLinkPlace | null;
    matchesPlace?: CellLinkPlace | null;
    /**
     * Every link the example names opens saved research (a saved-mode run, or one carrying the saved records), not a
     * live run's results.
     */
    savedResearch?: boolean;
  } | null;
  /**
   * The reference batch's one action under the Research title ("Run first research batch", "Retry World Pantry
   * brief"), if any. Batch-only on purpose: step 1 is about the reference rows, so a brief of the rep's own waiting on a
   * site choice (which Research may offer under its title when the batch needs nothing) never takes this slot or
   * replaces the batch's setup guidance.
   */
  primary: string | null;
  /** Live research needs setup; saved research is shown meanwhile. */
  setupNeeded: boolean;
}

export const FRESH_STATE: ResearchState = { phase: "fresh", progress: null, example: null, primary: "Run first research batch", setupNeeded: false };

/** What a Research cell lets the rep open, with its visible text; null when it opens nothing (or only Settings). */
export function cellLink(cell: CellState): CellLink | null {
  if (cell.href && cell.actionLabel) return { label: cell.actionLabel, href: cell.href };
  if (cell.href && (cell.icon === "partial" || cell.icon === "pick")) return { label: cell.label, href: cell.href };
  if (cell.saved) return { label: cell.saved.label, href: cell.saved.href };
  return null;
}

/** Where cellLink() finds the link: in the cell itself, or beneath a state that opens nothing. */
export function cellLinkPlace(cell: CellState): CellLinkPlace | null {
  if (cell.href && (cell.actionLabel || cell.icon === "partial" || cell.icon === "pick")) return "cell";
  return cell.saved ? "beneath" : null;
}

/** The run behind a cell is saved research (saved mode, or output kept from the saved records), not a live run. */
function savedRun(run: Pick<RunView, "mode" | "hasSavedOutput"> | null | undefined): boolean {
  return !!run && (run.mode === "saved" || !!run.hasSavedOutput);
}

export interface ResearchInput {
  batch: BatchView | null;
  briefs: BriefSummary[];
  searches: SavedSearchSummary[];
  providers: ProviderStatus | null;
  now?: Date;
}

/** The research state from the same reads the Research tab makes (GET /api/workspace, /api/briefs, /api/searches). */
export function researchState({ batch, briefs, searches, providers, now }: ResearchInput): ResearchState {
  if (!batch) return FRESH_STATE;
  const live = liveResearchState(providers);
  const ctx: RowContext = {
    launched: !!batch.launchedAt,
    searchConfigured: providers?.search.configured ?? false,
    setupNeeded: live.setupNeeded,
    briefs: new Map(briefs.map((b) => [b.id, b])),
    searches: new Map(searches.map((x) => [x.id, x])),
    now,
  };
  if (!batch.launchedAt) return { ...FRESH_STATE, setupNeeded: live.setupNeeded };
  const rows = buildRows(batch, ctx);
  const withLinks = rows.map((r) => ({ row: r, brief: cellLink(r.brief), matches: cellLink(r.matches) }));
  const pick = withLinks.find((x) => x.brief || x.matches) ?? withLinks[0] ?? null;
  const progress = batchProgress(batch);
  const opens = !!pick && !!(pick.brief || pick.matches);
  // "The saved versions" only when every link named opens saved research. A live run's results (or what a live run
  // kept part-way: "Partial brief", "3 matches so far") stay live even when live research needs setup again later.
  const savedResearch = opens && (!pick.brief || savedRun(pick.row.company)) && (!pick.matches || savedRun(pick.row.discovery));
  return {
    phase: opens ? "ready" : batchActive(batch) ? "running" : "attention",
    progress: { done: progress.done, total: progress.total },
    example: pick
      ? {
          company: pick.row.name,
          brief: pick.brief,
          matches: pick.matches,
          briefState: pick.row.brief.label,
          matchesState: pick.row.matches.label,
          briefPlace: cellLinkPlace(pick.row.brief),
          matchesPlace: cellLinkPlace(pick.row.matches),
          savedResearch,
        }
      : null,
    primary: primaryAction(batch, rows, ctx)?.label ?? null,
    setupNeeded: live.setupNeeded,
  };
}

/* ------------------------------------------------------------------ */
/* Quick start: the first step follows the workspace                   */
/* ------------------------------------------------------------------ */

const RESEARCH: WorkflowLink = { href: "/research", label: "Open Research" };

export type AdaptedStep = WorkflowStep;

/**
 * The illustration's cells, laid out as BatchTable lays them out: a link that is the cell's own action or state reads
 * as the cell; a link kept beneath a state ("Saved brief · Nov 18, 2026" under "Setup needed") stays small beneath it.
 */
function reopenPreview(st: ResearchState): ReopenPreviewData {
  const ex = st.example;
  // Without a place (older callers), a link reads as the cell, as before.
  const inCell = (link: CellLink | null | undefined, place: CellLinkPlace | null | undefined) => !!link && place !== "beneath";
  const briefIn = inCell(ex?.brief, ex?.briefPlace);
  const matchesIn = inCell(ex?.matches, ex?.matchesPlace);
  const data: ReopenPreviewData = {
    brief: (briefIn ? ex?.brief?.label : null) ?? ex?.briefState ?? "Queued",
    matches: (matchesIn ? ex?.matches?.label : null) ?? ex?.matchesState ?? "Waiting on brief",
    briefOpens: briefIn,
    matchesOpens: matchesIn,
    progress: st.phase === "running" && st.progress ? `Running · ${st.progress.done} of ${st.progress.total}` : null,
  };
  if (ex?.brief && !briefIn) data.briefBeneath = ex.brief.label;
  if (ex?.matches && !matchesIn) data.matchesBeneath = ex.matches.label;
  return data;
}

/** A cell of the illustration in words: its state, plus the small link beneath it when there is one. */
function cellWords(state: string, beneath: string | undefined): string {
  return beneath ? `${state}, with the link ${beneath} beneath it` : state;
}

/** Words for the illustration's description: the columns as Research shows them. */
const REFERENCE_COLUMNS = `Reference company, Company brief and ${MATCHES_COLUMN}`;

/**
 * Step 1 for a workspace whose batch has been launched (the fresh-workspace copy is DESIGN.md's, unchanged). One short
 * instruction (decision 11) naming the label the rep will see beside the first reference company: its matches when they
 * open (View N eligible, Review N held, N saved matches …), else its brief. Why saved research is shown while live
 * research needs setup is a small note under the links, not part of the instruction.
 */
export function firstStep(st: ResearchState): AdaptedStep {
  const fresh = WORKFLOW_STEPS[0];
  if (st.phase === "fresh") return fresh;
  const data = reopenPreview(st);
  const ex = st.example;
  const base = { n: 1, preview: "reopen" as const, previewData: data };
  const describe = `Example of one row of the Reference companies section, with the columns ${REFERENCE_COLUMNS}; the brief cell reads ${cellWords(data.brief, data.briefBeneath)} and the matches cell reads ${cellWords(data.matches, data.matchesBeneath)}.`;

  if (st.phase === "ready" && ex) {
    const lead = ex.matches ?? ex.brief!;
    const instruction: CopyPart[] = ["On ", { b: "Research" }, ", choose ", { b: lead.label }, ` beside ${ex.company}.`];
    const direct: WorkflowLink = ex.matches ? { href: ex.matches.href, label: `Open ${ex.company} matches` } : { href: ex.brief!.href, label: `Open ${ex.company} brief` };
    const step: AdaptedStep = { ...base, title: "1. Reopen the research", instruction, links: [RESEARCH, direct], previewLabel: describe };
    if (st.setupNeeded) {
      // Only saved research is "the saved versions"; live results stay labeled Live research on Research.
      step.note =
        ex.savedResearch !== false
          ? "Live research needs setup, so these are the saved versions until it runs."
          : "Live research needs setup before new runs; these results stay open meanwhile.";
    }
    return step;
  }

  if (st.phase === "running") {
    return {
      ...base,
      title: "1. Let the research run",
      instruction: ["On ", { b: "Research" }, ", each reference company shows ", { b: "Queued" }, " or ", { b: "Running" }, " until its brief is ready, then ", { b: "Open brief" }, "."],
      links: [RESEARCH],
      previewLabel: describe,
    };
  }

  // attention: launched and settled, nothing to open until the rep acts.
  const instruction: CopyPart[] = st.primary
    ? ["On ", { b: "Research" }, ", choose ", { b: st.primary }, "; ", { b: "Why" }, " in each row says what it waits for."]
    : ["On ", { b: "Research" }, ", each row says what it waits for: ", { b: "Why" }, " explains it and ", { b: "Setup needed" }, " opens Settings."];
  return { ...base, title: "1. Check the research", instruction, links: [RESEARCH], previewLabel: describe };
}

/** The six Quick start steps for this workspace: step 1 adapted, steps 2–6 as DESIGN.md writes them. */
export function quickStartSteps(st: ResearchState): AdaptedStep[] {
  return [firstStep(st), ...WORKFLOW_STEPS.slice(1)];
}
