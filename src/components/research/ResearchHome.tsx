"use client";
/**
 * Research tab, in reading order: the title with two secondary shortcuts (Find plants, Research a company) and the one
 * batch action, then the lightly orange "Reference companies" section (one sentence bound to the active territory, one
 * shared provenance line when every reference result shares it, one row per reference: Open brief · View N eligible /
 * Review N held / 0 matches), then "Your research" (the rep's own runs that have no brief yet — still going, or stopped
 * short with Retry — then the rep's own briefs, newest first; hidden when there are none), then the white research
 * tools (Research a company, Find similar plants), then compact, expandable research history. The one action under the
 * title is the batch's; when the batch needs nothing, a brief of the rep's own that waits on a site choice gets it
 * ("Pick a site · <company>"). Polls GET /api/batch every 2 s while any batch run is queued or running, and GET
 * /api/runs every 2 s while a run of the rep's own is; when one settles the briefs are read again, so it moves into
 * the brief rows.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { FlaskConical, KeyRound, LoaderCircle, MapPin, Play, RotateCcw } from "lucide-react";
import type { BatchView, BriefSummary, OwnRunsView, ProviderStatus, RunView, SavedSearchSummary, WorkspaceView } from "@/lib/api-types";
import { FIND_PLANTS, RESEARCH_A_COMPANY, START_NEW_RESEARCH, researchIntroText } from "@/lib/client/vocabulary";
import { api, useApi } from "@/lib/client/api";
import { ErrorNotice, Pill, Spinner } from "@/components/ui";
import { ICON, ICON_LG } from "@/components/ui/icons";
import { focusFirstField, openHashTarget } from "@/components/ui/hashTarget";
import {
  batchActive,
  batchProgress,
  batchTerritoryName,
  buildRows,
  isRunActive,
  ownBriefs,
  primaryAction,
  sharedProvenance,
  withRun,
  type ResearchRow,
  type RowContext,
} from "./batchRows";
import { BatchTable } from "./BatchTable";
import { liveResearchState, setupLine } from "./liveResearch";
import { OwnResearch, ResearchHistory } from "./ResearchLists";
import { DiscoverTool, ResearchCompanyTool } from "./ResearchTools";
import s from "./research.module.css";

/** The two research tools the header shortcuts open (B10: /research#find-similar, /research#research-company). */
const TOOL_IDS = ["find-similar", "research-company"] as const;

/** Scroll a research tool into view and focus its first field. False when the tool is not on the page. */
export function focusTool(id: string): boolean {
  return focusFirstField(id);
}

/**
 * "Find plants" and "Research a company" beside the title: secondary (never filled; the batch action stays the one
 * primary), they scroll to the tool and focus its first field. Real links, so they also work before scripts run.
 */
export function ResearchShortcuts() {
  const go = (id: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (focusTool(id)) e.preventDefault();
  };
  return (
    <nav aria-label={START_NEW_RESEARCH} className={s.shortcuts} data-field="research-shortcuts">
      <a href="#find-similar" className={`btn ${s.shortcut}`} onClick={go("find-similar")}>
        {FIND_PLANTS}
      </a>
      <a href="#research-company" className={`btn ${s.shortcut}`} onClick={go("research-company")}>
        {RESEARCH_A_COMPANY}
      </a>
    </nav>
  );
}

/**
 * "Reference companies": the tinted starting point. One sentence names the active territory (configurable in Settings,
 * never hard-coded); when every finished brief and search shares its provenance and date, it is said once here.
 */
export function ReferenceSection({
  rows,
  territoryName,
  loading = false,
  onRetry = () => {},
  retrying = new Set<string>(),
}: {
  rows: ResearchRow[] | null;
  territoryName: string | null;
  loading?: boolean;
  onRetry?: (runId: string) => void;
  retrying?: Set<string>;
}) {
  const shared = rows ? sharedProvenance(rows) : null;
  return (
    <section className={s.refSection} aria-labelledby="ref-h">
      <h2 id="ref-h" className={s.sectionTitle}>
        Reference companies
      </h2>
      <p className={s.refNote}>{researchIntroText(territoryName)}</p>
      {shared?.line ? (
        <p className={s.sharedProvenance} data-field="shared-provenance">
          {shared.line}
        </p>
      ) : null}
      {shared ? <BatchTable rows={shared.rows} onRetry={onRetry} retrying={retrying} /> : loading ? <Spinner label="Loading reference companies" /> : null}
    </section>
  );
}

/**
 * Page sections below the action bar, in reading order (DOM order = visual order at every width): the reference
 * companies, the rep's own research (Your research), the tools, the history.
 */
export function ResearchSections({ reference, own = null, tools, history }: { reference: ReactNode; own?: ReactNode; tools: ReactNode; history: ReactNode }) {
  return (
    <>
      {reference}
      {own}
      <div className={s.secondary}>{tools}</div>
      {history}
    </>
  );
}

/**
 * "Pick a site · <company>" under the title. The company may be what the rep typed (up to 200 characters), so the link
 * never grows wider than the action bar: the label ends in an ellipsis on one line, while the link's text (its
 * accessible name) and title keep the whole label.
 */
export function PickSiteLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className={`btn btn-primary btn-lg ${s.primaryPick}`} title={label}>
      <MapPin size={ICON_LG} aria-hidden />
      <span className={s.primaryLabel}>{label}</span>
    </Link>
  );
}

/** Research history groups a link can land on (/research#history-briefs opens the Briefs group). */
const HISTORY_IDS = ["history-searches", "history-briefs", "history-saved-records"] as const;

const POLL_MS = 2000;

/**
 * Orders GET /api/runs polls against Retry. Each poll takes a ticket when it is sent (`send`); when a Retry is
 * answered, `barrier` raises the floor, and a poll answer whose ticket is at or below it is stale (`fresh` is false):
 * it was sent before the retried run was requeued, so it may still carry the run's old "failed" row, which would
 * overwrite the retried run and stop the polling.
 */
export function createRequestOrder() {
  let seq = 0;
  let floor = 0;
  return {
    send: (): number => ++seq,
    barrier: (): void => {
      floor = seq;
    },
    fresh: (ticket: number): boolean => ticket > floor,
  };
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function ResearchHome() {
  const ws = useApi<WorkspaceView>("/api/workspace");
  const briefsQ = useApi<BriefSummary[]>("/api/briefs");
  const searchesQ = useApi<SavedSearchSummary[]>("/api/searches");
  // The rep's own runs that have no brief row yet (still going, or stopped short): the top of Your research.
  const runsQ = useApi<OwnRunsView>("/api/runs");

  const [batch, setBatch] = useState<BatchView | null>(null);
  const [launching, setLaunching] = useState(false);
  const [retrying, setRetrying] = useState<Set<string>>(() => new Set());
  const [ownRetrying, setOwnRetrying] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);

  // Seed from the workspace (which also resumes an interrupted batch); later updates come from polling/actions.
  useEffect(() => {
    if (ws.data) setBatch((prev) => prev ?? ws.data!.batch);
  }, [ws.data]);

  // B10: /research#find-similar and #research-company land on the tool with its first field focused — once the batch
  // (or the workspace's error) is in, and the briefs and the rep's own runs have loaded, so neither the reference
  // section nor Your research above can be inserted and move the page after the field took focus — and on every later
  // hash change. (`batch` is set by the effect above one render after ws.data arrives, so ws.loading alone is too
  // early.) #history-briefs (See all briefs) opens that history group.
  // A same-page soft navigation to /research?edit=… or ?reference=… fires no hashchange; DiscoverTool follows those
  // through the router's search params and focuses its own form.
  const landed = useRef(false);
  const settled = (!!batch || (!ws.loading && !!ws.error)) && !briefsQ.loading && !runsQ.loading;
  useEffect(() => {
    if (!settled || typeof window === "undefined") return;
    const land = () => {
      const id = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      if ((TOOL_IDS as readonly string[]).includes(id)) focusTool(id);
      else if ((HISTORY_IDS as readonly string[]).includes(id)) openHashTarget(id);
    };
    if (!landed.current) {
      landed.current = true;
      land();
    }
    window.addEventListener("hashchange", land);
    return () => window.removeEventListener("hashchange", land);
  }, [settled]);

  const polling = batchActive(batch) || launching || retrying.size > 0;
  useEffect(() => {
    if (!polling) return;
    let stopped = false;
    const t = setInterval(async () => {
      try {
        const b = await api<BatchView>("/api/batch");
        if (!stopped) setBatch(b);
      } catch {
        /* transient; keep polling */
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [polling]);

  // When a run produces new output (brief, saved search, status), refresh the lists that carry its dates/counts.
  const signature = batch?.runs.map((r) => `${r.id}:${r.status}:${r.outputBriefId ?? ""}:${r.savedSearchId ?? ""}:${r.resultCount ?? ""}`).join("|");
  const lastSig = useRef<string | undefined>(undefined);
  const { reload: reloadBriefs } = briefsQ;
  const { reload: reloadSearches } = searchesQ;
  // Provider status is re-read when a run settles: a run can record a setup error (rejected key, web search off).
  const [statusPath, setStatusPath] = useState<string | null>(null);
  const providersQ = useApi<ProviderStatus>(statusPath);
  const { reload: reloadProviders } = providersQ;
  useEffect(() => {
    if (signature === undefined) return;
    if (lastSig.current !== undefined && lastSig.current !== signature) {
      void reloadBriefs();
      void reloadSearches();
      if (statusPath) void reloadProviders();
      else setStatusPath("/api/settings/providers");
    }
    lastSig.current = signature;
  }, [signature, reloadBriefs, reloadSearches, reloadProviders, statusPath]);

  // The rep's own runs: GET /api/runs every 2 s while one is queued or running. A run leaves that list once it has a
  // settled brief, so whenever the list changes the briefs are read again and it moves into the brief rows. A poll
  // sent before a Retry was answered is dropped when it answers late (runsOrder), so the retried run keeps its new
  // state and the polling goes on.
  const ownRuns = runsQ.data;
  const { mutate: setOwnRuns } = runsQ;
  const [runsOrder] = useState(createRequestOrder);
  const ownRunsActive = !!ownRuns?.some(isRunActive) || ownRetrying.size > 0;
  useEffect(() => {
    if (!ownRunsActive) return;
    let stopped = false;
    const t = setInterval(async () => {
      const ticket = runsOrder.send();
      try {
        const list = await api<OwnRunsView>("/api/runs");
        if (!stopped && runsOrder.fresh(ticket)) setOwnRuns(list);
      } catch {
        /* transient; keep polling */
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [ownRunsActive, runsOrder, setOwnRuns]);
  const ownSignature = ownRuns?.map((r) => `${r.id}:${r.status}:${r.outputBriefId ?? ""}`).join("|");
  const lastOwnSig = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (ownSignature === undefined) return;
    if (lastOwnSig.current !== undefined && lastOwnSig.current !== ownSignature) {
      void reloadBriefs();
      if (statusPath) void reloadProviders();
      else setStatusPath("/api/settings/providers");
    }
    lastOwnSig.current = ownSignature;
  }, [ownSignature, reloadBriefs, reloadProviders, statusPath]);

  const providers = providersQ.data ?? ws.data?.providers ?? null;
  const searchConfigured = providers?.search.configured ?? false;
  // Missing key, rejected key, web search turned off …: one actionable line that links to Settings.
  const setup = setupLine(providers);
  const setupNeeded = liveResearchState(providers).setupNeeded;

  const ctx: RowContext = useMemo(
    () => ({
      launched: !!batch?.launchedAt,
      searchConfigured,
      setupNeeded,
      briefs: new Map((briefsQ.data ?? []).map((b) => [b.id, b])),
      searches: new Map((searchesQ.data ?? []).map((x) => [x.id, x])),
    }),
    [batch?.launchedAt, searchConfigured, setupNeeded, briefsQ.data, searchesQ.data],
  );
  const rows = useMemo(() => (batch ? buildRows(batch, ctx) : []), [batch, ctx]);
  // The active territory (WorkspaceView.territory, B3 source table); the batch's search snapshots only as a fallback.
  const activeTerritory = ws.data?.territory ?? null;
  const territoryName = useMemo(() => activeTerritory?.name?.trim() || batchTerritoryName(batch, ctx.searches), [activeTerritory, batch, ctx.searches]);
  // The rep's own research: briefs the reference batch did not produce (GET /api/briefs order, newest first).
  const own = useMemo(() => ownBriefs(batch, briefsQ.data), [batch, briefsQ.data]);
  const primary = batch ? primaryAction(batch, rows, ctx, own) : null;
  // Your research lists those briefs once the reference batch has launched. Before that, Research history is open
  // and already lists every brief right below, so it would only repeat them; the runs without a brief, which history
  // never shows, are listed either way (once the batch is in, so the section never jumps in ahead of it).
  const ownListed = batch?.launchedAt ? own : [];
  const ownRunsListed = batch ? (ownRuns ?? []) : [];

  const retryOwn = useCallback(
    async (runId: string) => {
      setOwnRetrying((prev) => new Set(prev).add(runId));
      setActionError(null);
      try {
        const run = await api<RunView>(`/api/runs/${encodeURIComponent(runId)}/retry`, { method: "POST" });
        // Polls already sent may have been read before the run was requeued: their answers no longer count.
        runsOrder.barrier();
        setOwnRuns((list) => (list ? list.map((r) => (r.id === run.id ? run : r)) : list));
      } catch (e) {
        setActionError(errMsg(e));
      } finally {
        setOwnRetrying((prev) => {
          const next = new Set(prev);
          next.delete(runId);
          return next;
        });
      }
    },
    [setOwnRuns, runsOrder],
  );
  const progress = batch ? batchProgress(batch) : null;

  const launch = useCallback(async () => {
    setLaunching(true);
    setActionError(null);
    try {
      const b = await api<BatchView>("/api/batch/launch", { method: "POST" });
      setBatch(b);
    } catch (e) {
      setActionError(errMsg(e));
      try {
        setBatch(await api<BatchView>("/api/batch"));
      } catch {
        /* keep current view */
      }
    } finally {
      setLaunching(false);
    }
  }, []);

  const retry = useCallback(async (runId: string) => {
    setRetrying((prev) => new Set(prev).add(runId));
    setActionError(null);
    try {
      const run = await api<RunView>(`/api/runs/${encodeURIComponent(runId)}/retry`, { method: "POST" });
      setBatch((b) => (b ? withRun(b, run) : b));
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setRetrying((prev) => {
        const next = new Set(prev);
        next.delete(runId);
        return next;
      });
    }
  }, []);

  let primaryNode: ReactNode = null;
  if (primary) {
    if (primary.kind === "pick") {
      primaryNode = <PickSiteLink href={primary.href} label={primary.label} />;
    } else {
      const busy = primary.kind === "retry" ? retrying.has(primary.runId) : launching;
      const onClick = primary.kind === "retry" ? () => void retry(primary.runId) : () => void launch();
      const Icon = primary.kind === "retry" ? RotateCcw : Play;
      primaryNode = (
        <button type="button" className="btn btn-primary btn-lg" onClick={onClick} disabled={busy} aria-busy={busy || undefined}>
          {busy ? <LoaderCircle size={ICON_LG} className="spin" aria-hidden /> : <Icon size={ICON_LG} aria-hidden />}
          {primary.label}
        </button>
      );
    }
  }

  const fixtureSearch = providers?.search.provider === "fixture";
  // Controls sit directly under the title; when nothing needs the rep the bar collapses instead of leaving a gap.
  const showBar = (!batch && ws.loading) || !!primaryNode || !!progress?.active || !!setup || fixtureSearch;

  return (
    <main className="app-main">
      <div className={s.titleRow}>
        <h1 className={s.head}>Research</h1>
        <ResearchShortcuts />
      </div>
      {showBar ? (
        <div className={s.actionBar}>
          {primaryNode}
          {progress?.active ? (
            <span className={s.progress}>
              <LoaderCircle size={ICON} className="spin" aria-hidden />
              Running · <span className="tnum">{progress.done} of {progress.total}</span>
            </span>
          ) : null}
          {setup ? (
            <Link href="/settings" className={s.setupLink}>
              <KeyRound size={ICON} aria-hidden />
              {setup}
            </Link>
          ) : null}
          {fixtureSearch ? (
            <Pill tone="warn" icon={FlaskConical}>
              Fixture search
            </Pill>
          ) : null}
        </div>
      ) : (
        <div className={s.barSpacer} />
      )}
      <p className="sr-only" aria-live="polite">
        {progress?.active ? `Research running, ${progress.done} of ${progress.total} runs finished.` : ""}
      </p>

      {ws.error && !batch ? <ErrorNotice error={ws.error} onRetry={() => void ws.reload()} /> : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}

      <ResearchSections
        reference={
          batch || ws.loading ? (
            <ReferenceSection
              rows={batch ? rows : null}
              territoryName={territoryName}
              loading={!batch && ws.loading}
              onRetry={(id) => void retry(id)}
              retrying={retrying}
            />
          ) : null
        }
        own={
          <OwnResearch
            briefs={ownListed}
            runs={ownRunsListed}
            searchConfigured={searchConfigured && !setupNeeded}
            onRetry={(id) => void retryOwn(id)}
            retrying={ownRetrying}
          />
        }
        tools={
          <>
            <ResearchCompanyTool setupLine={setup} />
            <DiscoverTool briefs={briefsQ.data ?? []} setupLine={setup} activeTerritory={activeTerritory} />
          </>
        }
        history={
          <ResearchHistory
            searches={searchesQ.data}
            briefs={briefsQ.data}
            searchesLoading={searchesQ.loading}
            briefsLoading={briefsQ.loading}
            searchesError={searchesQ.error}
            briefsError={briefsQ.error}
            onReloadSearches={() => void searchesQ.reload()}
            onReloadBriefs={() => void briefsQ.reload()}
            searchConfigured={searchConfigured && !setupNeeded}
            // Open in a fresh workspace; once the reference batch has run, history stays compact until asked for.
            defaultOpen={batch ? !batch.launchedAt : false}
          />
        }
      />
    </main>
  );
}
