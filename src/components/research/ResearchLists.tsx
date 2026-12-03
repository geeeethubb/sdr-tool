"use client";
/**
 * Research history: saved searches, briefs and saved public records as compact, expandable lists below the
 * reference companies and the research tools. Each row reads name · count · date (R6): the date carries its
 * provenance only when it is not live research ("Saved public record · Nov 18, 2026"; fixtures always say so), a
 * status pill appears only when the run is not done (Setup needed, Live pending, Retry), and the original query sits
 * in a closed "Query" disclosure. Every row keeps its link (the lists render inside closed disclosures too). Counts
 * follow the credibility review once a search carries it ("2 eligible · 1 needs review"). A list that failed to load
 * says so (with Retry) under its closed group, never only inside it; the Briefs group opens by itself while a brief
 * waits on a site choice. The rep's own briefs are also listed near the top, under Your research (OwnResearch), below
 * the rep's own runs that have no brief yet (still going, or stopped short with Retry).
 */
import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import { LoaderCircle, RotateCcw } from "lucide-react";
import type { BriefSummary, RunView, SavedSearchSummary } from "@/lib/api-types";
import type { Provenance } from "@/lib/types";
import { PROVENANCE_LABEL, QUERY_LABEL, SEE_ALL_BRIEFS, TERRITORY_LABEL, YOUR_RESEARCH, editedFromLabel, fmtDateWithYear } from "@/lib/client/vocabulary";
import { ErrorNotice, InlineDisclosure, Spinner } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { openHashTarget } from "@/components/ui/hashTarget";
import { briefHref, ownRunCompany, ownRunLocation, ownRunState, searchHref } from "./batchRows";
import { briefStatusLabel, briefTitle, displayQueryText, isDemoSearch, placeOf, searchStatusLabel } from "./labels";
import { matchCountsText } from "./matchFields";
import { StateIcon, StatusPill } from "./StateIcon";
import s from "./research.module.css";

/** Counts line for a saved search: eligible vs needs review once computed, else the plain result count. */
export function searchCountText(sr: SavedSearchSummary): string | null {
  const counts =
    sr.eligibleCount != null || sr.reviewCount != null
      ? { eligible: sr.eligibleCount ?? 0, review: sr.reviewCount ?? 0, removed: sr.removedCount ?? 0 }
      : null;
  // "0 matches" only for a succeeded search; pending / failed searches without results show just their state.
  return matchCountsText(sr.status, sr.resultCount, sr.status === "partial" ? "saved" : sr.provenance, counts);
}

/**
 * A history row's date: "Nov 19, 2026" for live research (the reference section already names it), else with its
 * provenance in front ("Saved public record · Nov 18, 2026", "Fixture (test data) · Nov 18, 2026").
 */
export function historyDateText(provenance: Provenance, date: string | null | undefined): string | null {
  const d = fmtDateWithYear(date);
  if (provenance === "live") return d;
  const p = PROVENANCE_LABEL[provenance] ?? provenance;
  return d ? `${p} · ${d}` : p;
}

function SearchRow({ sr, searchConfigured }: { sr: SavedSearchSummary; searchConfigured: boolean }) {
  const count = searchCountText(sr);
  const date = historyDateText(sr.provenance, sr.executedAt ?? sr.createdAt);
  const query = displayQueryText(sr.queryText, false).trim();
  return (
    <li className={s.historyItem}>
      <div className={s.listRow}>
        <span className={s.rowName}>
          <Link href={searchHref(sr.id)} className={s.rowTitle}>
            {sr.name}
          </Link>
          {sr.editedFromName ? <span className={s.rowSub}>{editedFromLabel(sr.editedFromName)}</span> : null}
        </span>
        <span className={s.rowCount}>{count ?? <span className="faint" aria-hidden="true">—</span>}</span>
        <span className={s.rowDate}>{date}</span>
        <span className={s.rowState}>{sr.status !== "succeeded" ? <StatusPill status={searchStatusLabel(sr.status, searchConfigured)} /> : null}</span>
      </div>
      {query ? (
        <InlineDisclosure summary={QUERY_LABEL} className={s.queryDisclosure}>
          <p className={s.queryText}>{query}</p>
        </InlineDisclosure>
      ) : null}
    </li>
  );
}

/**
 * One brief: name (its site or headline beneath) · place · date · state. History shows the state pill only while the
 * brief is not ready; Your research always shows it (`alwaysPill`), since its rows mix ready and waiting briefs.
 */
function BriefRow({ b, alwaysPill = false }: { b: BriefSummary; alwaysPill?: boolean }) {
  const place = placeOf(b.city, b.state);
  const date = historyDateText(b.provenance, b.asOf);
  return (
    <li className={s.historyItem}>
      <div className={s.listRow}>
        <span className={s.rowName}>
          <Link href={briefHref(b.id)} className={s.rowTitle}>
            {briefTitle(b)}
          </Link>
          <span className={s.rowSub}>{b.facilityName ?? b.headline}</span>
        </span>
        <span className="small">
          {place ?? <span className="faint">Site ?</span>}
          {b.territoryStatus ? <span className="faint"> · {TERRITORY_LABEL[b.territoryStatus]}</span> : null}
        </span>
        <span className={s.rowDate}>{date}</span>
        <span className={s.rowState}>{alwaysPill || b.status !== "ready" ? <StatusPill status={briefStatusLabel(b.status)} /> : null}</span>
      </div>
    </li>
  );
}

/**
 * One expandable history list: "Saved searches (3)". `alert` (a load error with its Retry) renders right under the
 * group, outside the disclosure, so a list that failed to load is visible while the group is closed.
 */
function HistoryGroup({
  id,
  title,
  count,
  defaultOpen,
  alert,
  children,
}: {
  id: string;
  title: string;
  count: number | null;
  defaultOpen?: boolean;
  alert?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <details className={s.historyGroup} open={defaultOpen || undefined} id={id}>
        <summary>
          <span className={s.historyTitle}>
            {title}
            {count != null ? <span className={s.count}> ({count})</span> : null}
          </span>
        </summary>
        <div className={s.historyBody}>{children}</div>
      </details>
      {alert ? (
        <div className={s.historyAlert} data-field={`${id}-error`}>
          {alert}
        </div>
      ) : null}
    </>
  );
}

export function SavedSearchLists({
  searches,
  loading,
  error,
  onReload,
  searchConfigured,
  defaultOpen = true,
}: {
  searches: SavedSearchSummary[] | null;
  loading: boolean;
  error: { message: string } | null;
  onReload: () => void;
  /** Live research can run now (key set, no outstanding setup error). */
  searchConfigured: boolean;
  /** Expanded on first render (a fresh workspace); collapsed once the reference batch has run. */
  defaultOpen?: boolean;
}) {
  const all = searches ?? [];
  const mine = all.filter((x) => !isDemoSearch(x));
  const demo = all.filter(isDemoSearch);
  return (
    <>
      <HistoryGroup
        id="history-searches"
        title="Saved searches"
        count={searches ? mine.length : null}
        defaultOpen={defaultOpen}
        alert={error && !searches ? <ErrorNotice error={error} onRetry={onReload} /> : null}
      >
        {loading && !searches ? <Spinner /> : null}
        {searches && mine.length === 0 ? <p className="small muted">No saved searches yet.</p> : null}
        {mine.length ? (
          <ul className={s.listRows}>
            {mine.map((sr) => (
              <SearchRow key={sr.id} sr={sr} searchConfigured={searchConfigured} />
            ))}
          </ul>
        ) : null}
      </HistoryGroup>
      {demo.length ? (
        <HistoryGroup id="history-saved-records" title="Saved public records" count={demo.length} defaultOpen={defaultOpen}>
          <p className={s.historyNote}>Curated earlier from public sources; each row shows its original date.</p>
          <ul className={s.listRows}>
            {demo.map((sr) => (
              <SearchRow key={sr.id} sr={sr} searchConfigured={searchConfigured} />
            ))}
          </ul>
        </HistoryGroup>
      ) : null}
    </>
  );
}

/** A brief that waits on the rep: the research found several sites and one must be picked. */
export function needsSite(b: Pick<BriefSummary, "status">): boolean {
  return b.status === "needs_site_selection";
}

/**
 * The Briefs group of Research history. Closed once the reference batch has run (`defaultOpen`), except while a brief
 * waits on a site choice: then it opens by itself, so that brief's Pick a site is in sight.
 */
export function BriefList({
  briefs,
  loading,
  error,
  onReload,
  defaultOpen = true,
}: {
  briefs: BriefSummary[] | null;
  loading: boolean;
  error: { message: string } | null;
  onReload: () => void;
  defaultOpen?: boolean;
}) {
  const open = defaultOpen || !!briefs?.some(needsSite);
  return (
    <HistoryGroup
      id="history-briefs"
      title="Briefs"
      count={briefs ? briefs.length : null}
      defaultOpen={open}
      alert={error && !briefs ? <ErrorNotice error={error} onRetry={onReload} /> : null}
    >
      {loading && !briefs ? <Spinner /> : null}
      {briefs && briefs.length === 0 ? <p className="small muted">No briefs yet.</p> : null}
      {briefs && briefs.length ? (
        <ul className={s.listRows}>
          {briefs.map((b) => (
            <BriefRow key={b.id} b={b} />
          ))}
        </ul>
      ) : null}
    </HistoryGroup>
  );
}

/** How many of the rep's own briefs Your research lists before See all briefs. */
export const OWN_RESEARCH_LIMIT = 5;

/** "See all briefs": open the Briefs group of Research history in place (a plain #history-briefs link without scripts). */
function openAllBriefs(e: MouseEvent<HTMLAnchorElement>) {
  if (openHashTarget("history-briefs")) e.preventDefault();
}

/**
 * One run of the rep's own that has no brief row yet (GET /api/runs): company (the plant location asked for beneath)
 * · state · started · Retry. "Researching…" spins while it runs; a failed run says why beneath the row and offers
 * Retry (POST /api/runs/<id>/retry); "Setup needed" links to Settings. The company links to the brief only when the run
 * already saved one.
 */
function OwnRunRow({
  run,
  searchConfigured,
  onRetry,
  retrying,
}: {
  run: RunView;
  searchConfigured: boolean;
  onRetry: (runId: string) => void;
  retrying: boolean;
}) {
  const company = ownRunCompany(run);
  const location = ownRunLocation(run);
  const st = ownRunState(run, searchConfigured);
  const date = fmtDateWithYear(run.startedAt ?? run.updatedAt);
  return (
    <li className={s.historyItem} data-field="own-run" data-status={run.status}>
      <div className={s.listRow}>
        <span className={s.rowName}>
          {run.outputBriefId ? (
            <Link href={briefHref(run.outputBriefId)} className={s.rowTitle}>
              {company}
            </Link>
          ) : (
            <span className={s.ownRunName}>{company}</span>
          )}
          {location ? <span className={s.rowSub}>{location}</span> : null}
        </span>
        {st.icon === "setup" ? (
          // Setup needed opens Settings, as it does on the reference cells; the company names the link for a reader.
          <Link href="/settings" className={`${s.ownRunState} ${s.stateLink}`} data-field="own-run-setup">
            <StateIcon icon={st.icon} tone={st.tone} size={ICON} />
            <span className={s.stateLabel}>
              <span className="sr-only">{company}: </span>
              {st.label}
            </span>
          </Link>
        ) : (
          <span className={s.ownRunState} role={st.active ? "status" : undefined}>
            <StateIcon icon={st.icon} tone={st.tone} size={ICON} />
            {st.label}
          </span>
        )}
        <span className={s.rowDate}>{date}</span>
        <span className={s.rowState}>
          {st.retry ? (
            <button type="button" className="btn btn-sm" onClick={() => onRetry(run.id)} disabled={retrying} aria-busy={retrying || undefined} aria-label={`Retry ${company}`}>
              {retrying ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : <RotateCcw size={ICON} aria-hidden />}
              Retry
            </button>
          ) : null}
        </span>
      </div>
      {st.reason ? <p className={s.ownRunReason}>{st.reason}</p> : null}
    </li>
  );
}

/**
 * "Your research": the rep's own research, between the reference companies and the research tools, so a company
 * researched by name is in sight when the rep comes back to Research instead of only inside the closed Briefs group.
 * First its runs that have no brief row yet (`runs`, GET /api/runs: still going, or stopped short with Retry), then
 * its briefs (ownBriefs in batchRows.ts: not produced by the reference batch), newest first — the history's brief rows
 * (name · place · date) with their status pill always shown ("Pick a site", "Ready", "Draft", "Saved only"); at most
 * `limit` briefs, then See all briefs opens the full list in Research history. Renders nothing while there are
 * neither, and while the lists (or the batch that tells reference briefs apart) are still loading, so it never flashes.
 */
export function OwnResearch({
  briefs,
  runs = null,
  limit = OWN_RESEARCH_LIMIT,
  searchConfigured = true,
  onRetry = () => {},
  retrying = new Set<string>(),
}: {
  briefs: BriefSummary[] | null;
  runs?: RunView[] | null;
  limit?: number;
  /** Live research can run now (a pending run then reads Pending, else Setup needed). */
  searchConfigured?: boolean;
  onRetry?: (runId: string) => void;
  retrying?: ReadonlySet<string>;
}) {
  const going = runs ?? [];
  // A brief whose run is listed above (retried, failed or waiting on setup after saving it) is reached through that
  // run's row, which links to it: never two rows for one company.
  const runIds = new Set(going.map((r) => r.id));
  const rows = (briefs ?? []).filter((b) => !b.runId || !runIds.has(b.runId));
  if (!rows.length && !going.length) return null;
  return (
    <section className={s.own} aria-labelledby="own-h" data-field="own-research">
      <div className={s.ownHead}>
        <h2 id="own-h" className={s.sectionTitle}>
          {YOUR_RESEARCH}
        </h2>
        <a href="#history-briefs" className={s.metaLink} onClick={openAllBriefs} data-field="see-all-briefs">
          {SEE_ALL_BRIEFS}
        </a>
      </div>
      <ul className={s.listRows}>
        {going.map((r) => (
          <OwnRunRow key={r.id} run={r} searchConfigured={searchConfigured} onRetry={onRetry} retrying={retrying.has(r.id)} />
        ))}
        {rows.slice(0, Math.max(1, limit)).map((b) => (
          <BriefRow key={b.id} b={b} alwaysPill />
        ))}
      </ul>
    </section>
  );
}

/** "Research history": the saved searches, briefs and saved public records, quieter than the starting points. */
export function ResearchHistory({
  searches,
  briefs,
  searchesLoading = false,
  briefsLoading = false,
  searchesError = null,
  briefsError = null,
  onReloadSearches = () => {},
  onReloadBriefs = () => {},
  searchConfigured,
  defaultOpen,
}: {
  searches: SavedSearchSummary[] | null;
  briefs: BriefSummary[] | null;
  searchesLoading?: boolean;
  briefsLoading?: boolean;
  searchesError?: { message: string } | null;
  briefsError?: { message: string } | null;
  onReloadSearches?: () => void;
  onReloadBriefs?: () => void;
  searchConfigured: boolean;
  defaultOpen: boolean;
}) {
  return (
    <section className={s.history} aria-labelledby="history-h">
      <h2 id="history-h" className={s.sectionTitle}>
        Research history
      </h2>
      <SavedSearchLists
        searches={searches}
        loading={searchesLoading}
        error={searchesError}
        onReload={onReloadSearches}
        searchConfigured={searchConfigured}
        defaultOpen={defaultOpen}
      />
      <BriefList briefs={briefs} loading={briefsLoading} error={briefsError} onReload={onReloadBriefs} defaultOpen={defaultOpen} />
    </section>
  );
}
