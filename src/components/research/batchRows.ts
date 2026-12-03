/**
 * Pure view model for the Research tab's reference-company rows (no React, unit-tested).
 *
 * Row n pairs company-research slot n with the discovery run that depends on it (slot n + 3).
 * Each cell is an icon + short state that stays recognizable without color, and opens its target:
 * the brief cell -> /research/briefs/[outputBriefId], the matches cell -> /research/searches/[savedSearchId].
 * When a cell opens something it also carries the action ("Open brief", "View 2 eligible"); `label` stays the state.
 * Once the credibility review has run, the matches action follows the shared count builder (vocabulary
 * researchMatchAction, decision 2): "View N eligible" with "M need review" beneath, "Review M held" (lands on the held
 * list), or "0 matches" with "Edit this search" — "0 matches" only when nothing is eligible or held after a successful
 * run. A finished cell's provenance ("Live research · Nov 19, 2026") is kept apart from its other qualifiers, so the
 * reference section can say it once when every finished cell shares it (sharedProvenance). Briefs the batch did not
 * produce are the rep's own research (ownBriefs), listed under Your research and offered by primaryAction when one
 * waits on a site choice; the rep's own runs that have no brief row yet (GET /api/runs) are listed above them
 * (ownRunCompany, ownRunLocation, ownRunState).
 */
import type { BatchView, BriefSummary, RunView, SavedSearchSummary } from "@/lib/api-types";
import type { RunStatus } from "@/lib/types";
import {
  OPEN_BRIEF_TO_CONFIRM,
  PROVENANCE_LABEL,
  RESEARCHING,
  RESEARCH_FAILED,
  ZERO_MATCHES,
  matchActionHref,
  pickASiteLabel,
  researchMatchAction,
  sharedProvenanceLabel,
} from "@/lib/client/vocabulary";
import { briefTitle, shortDate } from "./labels";

export type CellTone = "ok" | "warn" | "bad" | "info" | "neutral" | "accent" | "outline";
export type CellIcon =
  | "ready" // defined, before launch
  | "queued"
  | "running"
  | "brief" // brief ready to open
  | "pick" // several sites matched
  | "setup" // waiting on credentials
  | "pending" // provider configured, not run yet
  | "retry" // failed
  | "waiting" // discovery waiting on its brief
  | "blocked"
  | "matches" // N > 0 matches
  | "empty" // 0 matches
  | "partial"; // saved matches, live search pending

export interface CellState {
  /** Short state of the run, e.g. "Ready", "3 matches", "4 eligible · 2 need review", "Setup needed". */
  label: string;
  /**
   * Visible text of the cell's link when the cell opens a finished result: "Open brief", "View 2 eligible",
   * "Review 3 held", "0 matches". Absent: the state itself is the link text ("Pick a site", "Setup needed").
   */
  actionLabel?: string | null;
  /** Eligible vs needs-review counts in words for saved matches while live work waits ("2 eligible · 1 needs review"). */
  counts?: string | null;
  /** Plain line under the action: "0 eligible", "2 removed by validation". */
  beneath?: string | null;
  /** Second link under the action: "2 need review" (→ the held list) or "Edit this search" (→ the edit form). */
  secondary?: { label: string; href: string } | null;
  /**
   * Where a finished result came from, with its date: "Live research · Nov 19, 2026", "Saved public record · Nov 18,
   * 2026", "Fixture (test data)". Null once the reference section states it for every cell (sharedProvenance).
   */
  provenance?: string | null;
  /** Optional short qualifier, e.g. "Setup needed", "Gaps", "Live pending". */
  detail: string | null;
  icon: CellIcon;
  tone: CellTone;
  /** What the cell opens; null when there is nothing to open yet. */
  href: string | null;
  /** Why the run is in this state (failed / blocked / pending / partial), shown in an expander. */
  reason: string | null;
  /** Run to retry from this cell (failed runs that allow retry). */
  retryRunId: string | null;
  /**
   * Material kept while live work is pending or failed: saved research ("Saved brief · Nov 18", "2 saved matches")
   * or live results from an interrupted run ("Partial brief", "3 matches so far").
   */
  saved: { label: string; href: string } | null;
  /** Work in progress (spinner). */
  busy: boolean;
}

export interface RowContext {
  /** Batch has been launched (launchedAt set). */
  launched: boolean;
  /** Live research configured: ANTHROPIC_API_KEY set (or fixture mode). */
  searchConfigured: boolean;
  /**
   * Live research needs setup even though a key is set (rejected key, web search turned off, unknown model):
   * pending runs show Setup needed instead of Pending.
   */
  setupNeeded?: boolean;
  briefs: Map<string, Pick<BriefSummary, "asOf" | "provenance" | "city" | "state" | "orgName">>;
  searches: Map<
    string,
    Pick<SavedSearchSummary, "resultCount" | "executedAt" | "provenance" | "status"> &
      Partial<Pick<SavedSearchSummary, "eligibleCount" | "reviewCount" | "removedCount" | "territoryName">>
  >;
  /** Clock for date labels (a date outside the current year shows its year). Defaults to now. */
  now?: Date;
}

export interface ResearchRow {
  slot: number;
  /** Reference company name, e.g. "Harbor Crackers". */
  name: string;
  /** Verified place of the brief's site when known ("Reno, NV"), else null. */
  place: string | null;
  company: RunView;
  discovery: RunView | null;
  brief: CellState;
  matches: CellState;
}

const ACTIVE: RunStatus[] = ["queued", "running"];

export function isRunActive(run: Pick<RunView, "status">): boolean {
  return ACTIVE.includes(run.status);
}

/** True while any run in the batch is queued or running (the Research tab polls every 2 s meanwhile). */
export function batchActive(batch: Pick<BatchView, "runs"> | null | undefined): boolean {
  return !!batch?.runs.some(isRunActive);
}

/** Reference company name from a run label ("Harbor Crackers — company brief") or its query. */
export function referenceName(run: Pick<RunView, "label" | "input">): string {
  const fromLabel = run.label.split(" — ")[0]?.trim();
  if (fromLabel) return fromLabel;
  return run.input.query;
}

/**
 * Pair each company-research run (slots 1–3, in slot order) with the discovery run that depends on it.
 * Falls back to slot n + 3 when dependsOnRunId is missing.
 */
export function pairRuns(runs: RunView[]): { company: RunView; discovery: RunView | null }[] {
  const bySlot = [...runs].sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
  const companies = bySlot.filter((r) => r.kind === "company_research");
  const discoveries = bySlot.filter((r) => r.kind === "discovery");
  const used = new Set<string>();
  return companies.map((company) => {
    let discovery =
      discoveries.find((d) => !used.has(d.id) && d.dependsOnRunId === company.id) ??
      (company.slot != null ? discoveries.find((d) => !used.has(d.id) && d.dependsOnRunId == null && d.slot === company.slot! + 3) : undefined) ??
      null;
    if (discovery) used.add(discovery.id);
    return { company, discovery };
  });
}

function cell(partial: Partial<CellState> & Pick<CellState, "label" | "icon">): CellState {
  return {
    detail: null,
    tone: "neutral",
    href: null,
    reason: null,
    retryRunId: null,
    saved: null,
    busy: false,
    ...partial,
  };
}

function dateOrNull(iso: string | null | undefined, now?: Date): string | null {
  return shortDate(iso, now);
}

/**
 * Where the finished result came from (provenance, vocabulary.ts): fixtures are always labeled test data; saved
 * research shows its original date; a live run shows when it ran.
 */
function modeDetail(mode: RunView["mode"], date: string | null): string | null {
  if (mode === "fixture") return PROVENANCE_LABEL.fixture;
  if (mode === "saved") return date ? `${PROVENANCE_LABEL.saved} · ${date}` : PROVENANCE_LABEL.saved;
  if (mode === "live") return date ? `${PROVENANCE_LABEL.live} · ${date}` : PROVENANCE_LABEL.live;
  return null;
}

/**
 * Eligible vs needs-review counts in words: "4 eligible · 2 need review", "0 eligible · 1 needs review",
 * "3 eligible". Null when the credibility review has not produced counts yet.
 */
export function eligibilityText(eligible: number | null | undefined, review: number | null | undefined): string | null {
  if (eligible == null && review == null) return null;
  const e = Math.max(0, eligible ?? 0);
  const r = Math.max(0, review ?? 0);
  return r > 0 ? `${e} eligible · ${r} ${r === 1 ? "needs" : "need"} review` : `${e} eligible`;
}

function reasonOf(run: RunView): string | null {
  return run.statusReason ?? run.lastError ?? null;
}

/** Live research can run now: configured and no outstanding setup problem. */
function liveReady(ctx: Pick<RowContext, "searchConfigured" | "setupNeeded">): boolean {
  return ctx.searchConfigured && !ctx.setupNeeded;
}

export function briefHref(id: string): string {
  return `/research/briefs/${encodeURIComponent(id)}`;
}
export function searchHref(id: string): string {
  return `/research/searches/${encodeURIComponent(id)}`;
}

/** State of the "Company brief" cell for a company-research run. */
export function briefCell(run: RunView, ctx: RowContext): CellState {
  const href = run.outputBriefId ? briefHref(run.outputBriefId) : null;
  const info = run.outputBriefId ? ctx.briefs.get(run.outputBriefId) : undefined;
  const asOf = dateOrNull(info?.asOf, ctx.now);
  // "Saved brief · date" only for saved research; a live brief kept from an interrupted run is a partial brief.
  const savedLink = href ? (run.hasSavedOutput ? { label: asOf ? `Saved brief · ${asOf}` : "Saved brief", href } : { label: "Partial brief", href }) : null;
  const openBrief = href ? "Open brief" : null;

  switch (run.status) {
    case "defined":
      return cell({ label: "Ready", icon: "ready" });
    case "queued":
      return cell({ label: "Queued", icon: "queued", tone: "info" });
    case "running":
      return cell({ label: "Running", icon: "running", tone: "info", busy: true });
    case "succeeded":
      return cell({ label: "Ready", actionLabel: openBrief, icon: "brief", tone: "ok", href, provenance: modeDetail(run.mode, asOf) });
    case "partial":
      return cell({ label: "Ready", actionLabel: openBrief, icon: "brief", tone: "warn", href, detail: "Gaps", reason: reasonOf(run) });
    case "needs_selection":
      return cell({ label: "Pick a site", icon: "pick", tone: "accent", href });
    case "pending":
      return liveReady(ctx)
        ? cell({ label: "Pending", icon: "pending", tone: "info", reason: reasonOf(run), saved: savedLink })
        : cell({ label: "Setup needed", icon: "setup", tone: "warn", href: "/settings", reason: reasonOf(run), saved: savedLink });
    case "blocked":
      return cell({
        label: "Blocked",
        icon: "blocked",
        tone: "bad",
        reason: reasonOf(run),
        saved: run.hasSavedOutput ? savedLink : null,
        retryRunId: run.canRetry ? run.id : null,
      });
    case "failed":
      return cell({
        label: "Retry",
        icon: "retry",
        tone: "bad",
        reason: reasonOf(run),
        retryRunId: run.canRetry ? run.id : null,
        saved: savedLink,
      });
  }
}

function countLabel(n: number, saved = false): string {
  const noun = n === 1 ? "match" : "matches";
  return saved ? `${n} saved ${noun}` : `${n} ${noun}`;
}

/** State of the "Matches" cell for a discovery run, given the brief run it depends on. */
export function matchesCell(run: RunView | null, dep: RunView | null, ctx: RowContext): CellState {
  if (!run) return cell({ label: "Not defined", icon: "blocked" });
  const href = run.savedSearchId ? searchHref(run.savedSearchId) : null;
  const info = run.savedSearchId ? ctx.searches.get(run.savedSearchId) : undefined;
  const count = run.resultCount ?? info?.resultCount ?? 0;
  const date = dateOrNull(info?.executedAt ?? run.finishedAt, ctx.now);
  // Distinct facilities after the credibility review (absent until computed → the plain result count).
  const eligible = run.eligibleCount ?? info?.eligibleCount ?? null;
  const review = run.reviewCount ?? info?.reviewCount ?? null;
  const removed = info?.removedCount ?? null;
  const reviewed = eligible != null || review != null;

  const depStatus = dep?.status ?? null;
  const depNotDone = depStatus != null && ["defined", "queued", "running", "needs_selection", "failed"].includes(depStatus);
  const waitingReason =
    depStatus === "needs_selection" ? "Pick a site for the brief first." : depStatus === "failed" ? "The brief failed. Retry it first." : null;
  const waiting = () => cell({ label: "Waiting on brief", icon: "waiting", reason: waitingReason });

  const ready = liveReady(ctx);
  const notReady = (reason: string | null, saved: CellState["saved"] = null) =>
    ready
      ? cell({ label: "Pending", icon: "pending", tone: "info", reason, saved })
      : cell({ label: "Setup needed", icon: "setup", tone: "warn", href: "/settings", reason, saved });
  // Live results kept from an interrupted search (not saved research): "N matches so far", never a "0 …" count.
  const partialLink: CellState["saved"] = href ? { label: count > 0 ? `${countLabel(count)} so far` : "Partial search", href } : null;
  // Saved matches found while live search waits. With none, the cell says what blocks live search instead of
  // "0 …": "0 matches" is reserved for a successful search and qualification pass.
  const savedPartial = (reason: string | null) =>
    count > 0
      ? cell({
          label: countLabel(count, true),
          counts: reviewed ? eligibilityText(eligible, review) : null,
          detail: ready ? "Live pending" : "Setup needed",
          icon: "partial",
          tone: "warn",
          href,
          reason,
        })
      : notReady(reason, href ? { label: "Saved records searched", href } : null);

  switch (run.status) {
    case "defined":
      return ctx.launched && depNotDone ? waiting() : cell({ label: "Ready", icon: "ready" });
    case "queued":
      return depNotDone ? waiting() : cell({ label: "Queued", icon: "queued", tone: "info" });
    case "running":
      return cell({ label: "Running", icon: "running", tone: "info", busy: true });
    case "succeeded": {
      // One builder for the action words and where they land (decision 2), so Research, the brief and Calls agree.
      // "0 matches" only when nothing is eligible and nothing waits for review after a successful run.
      const action = researchMatchAction({ eligible, review, removed, resultCount: count, status: "succeeded" });
      const e = Math.max(0, eligible ?? 0);
      const r = Math.max(0, review ?? 0);
      const empty = action.label === ZERO_MATCHES;
      const id = run.savedSearchId;
      return cell({
        label: empty ? ZERO_MATCHES : reviewed ? eligibilityText(e, r)! : countLabel(count),
        actionLabel: id ? action.label : null,
        beneath: id ? action.beneath : null,
        secondary: id && action.secondary ? { label: action.secondary.label, href: matchActionHref(id, action.secondary.target) } : null,
        icon: empty ? "empty" : "matches",
        tone: empty ? "neutral" : !reviewed || e > 0 ? "ok" : "warn",
        href: id ? matchActionHref(id, action.target) : null,
        provenance: modeDetail(run.mode, date),
      });
    }
    case "partial":
      return savedPartial(reasonOf(run));
    case "pending":
      if (run.hasSavedOutput && href) return savedPartial(reasonOf(run));
      return notReady(reasonOf(run), partialLink);
    case "blocked": {
      // Its next step (R7): the brief whose evidence the search needs, when that brief exists.
      const briefId = dep?.outputBriefId ?? null;
      return cell({
        label: "Blocked",
        icon: "blocked",
        tone: "bad",
        reason: reasonOf(run),
        retryRunId: run.canRetry ? run.id : null,
        href: briefId ? briefHref(briefId) : null,
        actionLabel: briefId ? OPEN_BRIEF_TO_CONFIRM : null,
      });
    }
    case "failed":
      return cell({
        label: "Retry",
        icon: "retry",
        tone: "bad",
        reason: reasonOf(run),
        retryRunId: run.canRetry ? run.id : null,
        // Partial results kept from the interrupted search (never a "0 …" count on a failed run): saved research
        // reads "N saved matches", live results "N matches so far".
        saved: run.hasSavedOutput ? (href ? { label: count > 0 ? countLabel(count, true) : "Saved search", href } : null) : partialLink,
      });
    case "needs_selection":
      return cell({ label: "Pick a site", icon: "pick", tone: "accent", href });
  }
}

/**
 * Territory named in the batch's searches (their territory snapshot): the fallback for the intro line when the
 * workspace does not name the active territory. Null when no search carries one (the line then says "the territory").
 */
export function batchTerritoryName(batch: Pick<BatchView, "runs"> | null | undefined, searches: RowContext["searches"]): string | null {
  for (const r of batch?.runs ?? []) {
    const name = r.savedSearchId ? searches.get(r.savedSearchId)?.territoryName : null;
    if (name?.trim()) return name.trim();
  }
  for (const s of searches.values()) if (s.territoryName?.trim()) return s.territoryName.trim();
  return null;
}

export function buildRows(batch: BatchView, ctx: RowContext): ResearchRow[] {
  return pairRuns(batch.runs).map(({ company, discovery }) => {
    const info = company.outputBriefId ? ctx.briefs.get(company.outputBriefId) : undefined;
    const place = info?.city ? [info.city, info.state].filter(Boolean).join(", ") : null;
    return {
      slot: company.slot ?? 0,
      name: referenceName(company),
      place,
      company,
      discovery,
      brief: briefCell(company, ctx),
      matches: matchesCell(discovery, company, ctx),
    };
  });
}

export type PrimaryAction =
  | { kind: "launch"; label: string }
  /** runId: the run that found the sites; null for a brief of the rep's own saved without one. */
  | { kind: "pick"; label: string; href: string; runId: string | null }
  | { kind: "retry"; label: string; runId: string }
  | { kind: "relaunch"; label: string };

/** What the rep's own research needs from a brief summary (GET /api/briefs). */
export type OwnBriefInfo = Pick<BriefSummary, "id" | "runId" | "status" | "orgName" | "query">;

/**
 * The rep's own research: the briefs the reference batch did not produce — "Research a company" runs (their run has
 * no batch) and any brief saved without a run. The reference rows only ever show the first batch's runs, so these
 * would otherwise appear only inside the closed Briefs group of Research history. Keeps the order given (GET
 * /api/briefs lists the most recently updated first). Empty while the batch or the briefs are not loaded yet: without
 * the batch, a reference brief cannot be told apart.
 */
export function ownBriefs<T extends Pick<BriefSummary, "id" | "runId">>(
  batch: Pick<BatchView, "runs"> | null | undefined,
  briefs: readonly T[] | null | undefined,
): T[] {
  if (!batch || !briefs) return [];
  const batchRuns = new Set(batch.runs.map((r) => r.id));
  const batchBriefs = new Set(batch.runs.map((r) => r.outputBriefId).filter((id): id is string => !!id));
  return briefs.filter((b) => !(b.runId && batchRuns.has(b.runId)) && !batchBriefs.has(b.id));
}

/**
 * "Pick a site · Creative Werks": the newest brief of the rep's own that waits on a site choice (the research found
 * several plants), else null. The reference batch's own picks are primaryAction's first case.
 */
export function ownPickAction(batch: Pick<BatchView, "runs"> | null | undefined, briefs: readonly OwnBriefInfo[] | null | undefined): PrimaryAction | null {
  const b = ownBriefs(batch, briefs).find((x) => x.status === "needs_site_selection");
  return b ? { kind: "pick", label: pickASiteLabel(briefTitle(b)), href: briefHref(b.id), runId: b.runId } : null;
}

/* ---------- The rep's own runs without a brief row yet (GET /api/runs) ---------- */

/** The company a run of the rep's own researches: its query (the company part), else its label without "Research: ". */
export function ownRunCompany(run: Pick<RunView, "input" | "label">): string {
  return run.input.query?.trim() || run.label.replace(/^Research:\s*/, "").trim() || run.label;
}

/** The plant location the rep asked for ("1350 Munger Rd, Bartlett, IL 60103"), from the run's hints; null without one. */
export function ownRunLocation(run: Pick<RunView, "input">): string | null {
  const h = "hints" in run.input ? run.input.hints : undefined;
  if (!h) return null;
  const has = (x: string | undefined): x is string => !!x && !!x.trim();
  const tail = [h.expectedState, h.expectedZip].filter(has).map((x) => x.trim()).join(" ");
  const text = [h.expectedStreet, h.expectedCity, tail].filter(has).map((x) => x.trim()).join(", ");
  return text || null;
}

/** What a run of the rep's own shows while it has no brief row: its state, why (when it stopped short), and Retry. */
export interface OwnRunState {
  label: string;
  icon: CellIcon;
  tone: CellTone;
  /** Queued or running: Research home polls GET /api/runs every 2 s meanwhile. */
  active: boolean;
  /** Why it stopped short (failed, setup needed, blocked …); null while it runs. */
  reason: string | null;
  /** A Retry button (POST /api/runs/<id>/retry) is offered. */
  retry: boolean;
}

/**
 * "Researching…" (running), "Queued", "Failed" with its reason and Retry, "Setup needed" / "Pending" (live research
 * cannot run yet) with the reason; anything else keeps its run state and reason. `searchConfigured`: live research
 * can run now.
 */
export function ownRunState(run: Pick<RunView, "status" | "statusReason" | "lastError" | "canRetry">, searchConfigured: boolean): OwnRunState {
  const reason = run.statusReason?.trim() || run.lastError?.trim() || null;
  switch (run.status) {
    case "running":
      return { label: RESEARCHING, icon: "running", tone: "info", active: true, reason: null, retry: false };
    case "queued":
      return { label: "Queued", icon: "queued", tone: "info", active: true, reason: null, retry: false };
    case "failed":
      return { label: "Failed", icon: "retry", tone: "bad", active: false, reason: reason ?? RESEARCH_FAILED, retry: run.canRetry };
    case "pending":
      return searchConfigured
        ? { label: "Pending", icon: "pending", tone: "info", active: false, reason, retry: run.canRetry }
        : { label: "Setup needed", icon: "setup", tone: "warn", active: false, reason, retry: false };
    case "blocked":
      return { label: "Blocked", icon: "blocked", tone: "bad", active: false, reason, retry: run.canRetry };
    default:
      return { label: "Nothing to open", icon: "empty", tone: "neutral", active: false, reason, retry: run.canRetry };
  }
}

/**
 * The one orange action under the Research title. Before launch: "Run first research batch". Afterwards only
 * when something needs the rep: pick a site, retry a failed run, or run work left pending once search is configured.
 * When the batch needs nothing, a brief of the rep's own that waits on a site choice gets it ("Pick a site ·
 * <company>", newest first; `briefs` is GET /api/briefs, see ownPickAction).
 */
export function primaryAction(
  batch: BatchView,
  rows: ResearchRow[],
  ctx: Pick<RowContext, "searchConfigured">,
  briefs: readonly OwnBriefInfo[] = [],
): PrimaryAction | null {
  if (!batch.launchedAt) return { kind: "launch", label: "Run first research batch" };
  for (const row of rows) {
    if (row.company.status === "needs_selection" && row.company.outputBriefId) {
      return { kind: "pick", label: pickASiteLabel(row.name), href: briefHref(row.company.outputBriefId), runId: row.company.id };
    }
  }
  for (const row of rows) {
    if (row.company.status === "failed" && row.company.canRetry) return { kind: "retry", label: `Retry ${row.name} brief`, runId: row.company.id };
    if (row.discovery?.status === "failed" && row.discovery.canRetry) return { kind: "retry", label: `Retry ${row.name} matches`, runId: row.discovery.id };
  }
  if (ctx.searchConfigured && batch.runs.some((r) => r.status === "pending")) return { kind: "relaunch", label: "Run pending research" };
  return ownPickAction(batch, briefs);
}

/** Progress summary for the status line under the title once the batch is launched. */
export function batchProgress(batch: BatchView): { done: number; total: number; active: boolean } {
  const doneStates: RunStatus[] = ["succeeded", "partial", "pending", "blocked", "failed", "needs_selection"];
  return {
    done: batch.runs.filter((r) => doneStates.includes(r.status)).length,
    total: batch.runs.length,
    active: batchActive(batch),
  };
}

/**
 * R3: when every finished cell (brief and matches) states the same provenance and date, the reference section says it
 * once ("Reference company briefs and searches · Live research · Nov 19, 2026": its scope is the reference rows, never
 * the rep's own research listed under Your research) and the cells drop it; otherwise each cell keeps its
 * own. Qualifiers that are not provenance ("Gaps", "Setup needed", "Live pending") stay on their cells either way, and
 * unfinished cells are never covered by the shared line. Needs at least two finished cells.
 */
export function sharedProvenance(rows: ResearchRow[]): { line: string | null; rows: ResearchRow[] } {
  const values = rows.flatMap((r) => [r.brief.provenance, r.matches.provenance]).filter((p): p is string => !!p);
  if (values.length < 2 || new Set(values).size !== 1) return { line: null, rows };
  const strip = (c: CellState): CellState => (c.provenance ? { ...c, provenance: null } : c);
  return { line: sharedProvenanceLabel(values[0]), rows: rows.map((r) => ({ ...r, brief: strip(r.brief), matches: strip(r.matches) })) };
}

/** Replace one run inside a batch (after a retry returns its RunView). */
export function withRun(batch: BatchView, run: RunView): BatchView {
  return { ...batch, runs: batch.runs.map((r) => (r.id === run.id ? run : r)) };
}
