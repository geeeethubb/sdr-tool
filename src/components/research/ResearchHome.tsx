"use client";
/**
 * Research tab, in reading order: the title with two secondary shortcuts (Find plants, Research a company) and the one
 * batch action, then the lightly orange "Reference companies" section (one sentence bound to the active territory, one
 * shared provenance line when every result shares it, one row per reference: Open brief · View N eligible / Review N
 * held / 0 matches), then the white research tools (Research a company, Find similar plants), then compact, expandable
 * research history. Polls GET /api/batch every 2 s while any run is queued or running.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { FlaskConical, KeyRound, LoaderCircle, MapPin, Play, RotateCcw } from "lucide-react";
import type { BatchView, BriefSummary, ProviderStatus, RunView, SavedSearchSummary, WorkspaceView } from "@/lib/api-types";
import { FIND_PLANTS, RESEARCH_A_COMPANY, START_NEW_RESEARCH, researchIntroText } from "@/lib/client/vocabulary";
import { api, useApi } from "@/lib/client/api";
import { ErrorNotice, Pill, Spinner } from "@/components/ui";
import { ICON, ICON_LG } from "@/components/ui/icons";
import { batchActive, batchProgress, batchTerritoryName, buildRows, primaryAction, sharedProvenance, withRun, type ResearchRow, type RowContext } from "./batchRows";
import { BatchTable } from "./BatchTable";
import { liveResearchState, setupLine } from "./liveResearch";
import { ResearchHistory } from "./ResearchLists";
import { DiscoverTool, ResearchCompanyTool } from "./ResearchTools";
import s from "./research.module.css";

/** The two research tools the header shortcuts open (B10: /research#find-similar, /research#research-company). */
const TOOL_IDS = ["find-similar", "research-company"] as const;

/** Scroll a research tool into view and focus its first field. False when the tool is not on the page. */
export function focusTool(id: string): boolean {
  if (typeof document === "undefined") return false;
  const el = document.getElementById(id);
  if (!el) return false;
  el.scrollIntoView({ block: "start", behavior: "auto" });
  const first = el.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), select, textarea");
  first?.focus({ preventScroll: true });
  return true;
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

/** Page sections below the action bar, in reading order (DOM order = visual order at every width). */
export function ResearchSections({ reference, tools, history }: { reference: ReactNode; tools: ReactNode; history: ReactNode }) {
  return (
    <>
      {reference}
      <div className={s.secondary}>{tools}</div>
      {history}
    </>
  );
}

const POLL_MS = 2000;

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function ResearchHome() {
  const ws = useApi<WorkspaceView>("/api/workspace");
  const briefsQ = useApi<BriefSummary[]>("/api/briefs");
  const searchesQ = useApi<SavedSearchSummary[]>("/api/searches");

  const [batch, setBatch] = useState<BatchView | null>(null);
  const [launching, setLaunching] = useState(false);
  const [retrying, setRetrying] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);

  // Seed from the workspace (which also resumes an interrupted batch); later updates come from polling/actions.
  useEffect(() => {
    if (ws.data) setBatch((prev) => prev ?? ws.data!.batch);
  }, [ws.data]);

  // B10: /research#find-similar and #research-company land on the tool with its first field focused — once the
  // workspace has loaded (so the reference section above no longer moves the page), and on every later hash change.
  const landed = useRef(false);
  const settled = !ws.loading;
  useEffect(() => {
    if (!settled || typeof window === "undefined") return;
    const land = () => {
      const id = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      if ((TOOL_IDS as readonly string[]).includes(id)) focusTool(id);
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
  const primary = batch ? primaryAction(batch, rows, ctx) : null;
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
      primaryNode = (
        <Link href={primary.href} className="btn btn-primary btn-lg">
          <MapPin size={ICON_LG} aria-hidden />
          {primary.label}
        </Link>
      );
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
