"use client";
/**
 * Research history: saved searches, briefs and saved public records as compact, expandable lists below the
 * reference companies and the research tools. Each row reads name · count · date (R6): the date carries its
 * provenance only when it is not live research ("Saved public record · Nov 18, 2026"; fixtures always say so), a
 * status pill appears only when the run is not done (Setup needed, Live pending, Retry), and the original query sits
 * in a closed "Query" disclosure. Every row keeps its link (the lists render inside closed disclosures too). Counts
 * follow the credibility review once a search carries it ("2 eligible · 1 needs review").
 */
import Link from "next/link";
import type { ReactNode } from "react";
import type { BriefSummary, SavedSearchSummary } from "@/lib/api-types";
import type { Provenance } from "@/lib/types";
import { PROVENANCE_LABEL, QUERY_LABEL, TERRITORY_LABEL, editedFromLabel, fmtDateWithYear } from "@/lib/client/vocabulary";
import { ErrorNotice, InlineDisclosure, Spinner } from "@/components/ui";
import { briefHref, searchHref } from "./batchRows";
import { briefStatusLabel, briefTitle, displayQueryText, isDemoSearch, placeOf, searchStatusLabel } from "./labels";
import { matchCountsText } from "./matchFields";
import { StatusPill } from "./StateIcon";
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

function BriefRow({ b }: { b: BriefSummary }) {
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
        <span className={s.rowState}>{b.status !== "ready" ? <StatusPill status={briefStatusLabel(b.status)} /> : null}</span>
      </div>
    </li>
  );
}

/** One expandable history list: "Saved searches (3)". */
function HistoryGroup({
  id,
  title,
  count,
  defaultOpen,
  children,
}: {
  id: string;
  title: string;
  count: number | null;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details className={s.historyGroup} open={defaultOpen || undefined} id={id}>
      <summary>
        <span className={s.historyTitle}>
          {title}
          {count != null ? <span className={s.count}> ({count})</span> : null}
        </span>
      </summary>
      <div className={s.historyBody}>{children}</div>
    </details>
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
      <HistoryGroup id="history-searches" title="Saved searches" count={searches ? mine.length : null} defaultOpen={defaultOpen}>
        {error && !searches ? <ErrorNotice error={error} onRetry={onReload} /> : null}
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
  return (
    <HistoryGroup id="history-briefs" title="Briefs" count={briefs ? briefs.length : null} defaultOpen={defaultOpen}>
      {error && !briefs ? <ErrorNotice error={error} onRetry={onReload} /> : null}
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
