"use client";
/**
 * /research/searches/[id] — East Bay Matches. The first screen is the title, territory, reference, counts
 * ("3 eligible · 2 need review"), the filters with one line explaining each match kind, and the first eligible
 * facility. The reference query and the brief facts it was derived from are folded into "Match criteria".
 *
 * Rows read facility → why it fits → route and next step (MatchRows.tsx); the rep expands Details for the address,
 * sources, opener and memberships, or opens the facility record by its name. Eligible rows (inside the territory,
 * not do not contact: the same set the counts use) are selectable; rows held for review follow under "Needs review
 * (N)" with their reason; rows that are do not contact or not inside the territory follow under their label with no
 * checkbox; rows removed by validation, and rows a rep rejected, sit in collapsed disclosures at the end, one per site.
 * "0 matches" appears only when nothing is eligible and nothing waits for review after a successful search.
 *
 * Filters and selection survive a trip to a facility and back (sessionStorage per tab, per search). When filters
 * hide selected rows the selection bar says how many and offers "Show them"; it always states what Add to
 * campaign will add, never covers the last row or keyboard focus, and reports facilities the server held for
 * review.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { ArrowLeft, ChevronRight, CircleAlert, KeyRound, LoaderCircle, MapPinned, RotateCcw, ShieldBan, X } from "lucide-react";
import type { AddMembersResponse, ProviderStatus, RunView, SavedSearchView as SavedSearchData, SearchResultView } from "@/lib/api-types";
import { FACILITY_TYPE_LABEL, type MatchKind } from "@/lib/types";
import { MATCH_KIND_HELP, MATCH_KIND_LABEL } from "@/lib/client/vocabulary";
import { api, useApi } from "@/lib/client/api";
import { plural } from "@/lib/client/format";
import { EmptyState, ErrorNotice, ProvenanceBadge, Spinner } from "@/components/ui";
import { AddResultNote, AddToCampaign } from "@/components/campaigns/AddToCampaign";
import { guideHref } from "@/components/workflow/guideNav";
import { briefHref, isRunActive } from "./batchRows";
import { displayQueryText, searchStatusLabel } from "./labels";
import { liveResearchState, setupLine } from "./liveResearch";
import { emptyResultsText, firstScreenMessage, matchCounts, matchCountsText, noVerifiedPeersNote } from "./matchFields";
import { RemovedRow, ResultRow, ReviewRow } from "./MatchRows";
import {
  EMPTY_FILTERS,
  applyFilters,
  blockedGroupNote,
  blockedGroupTitle,
  contactBlock,
  filterOptions,
  groupResults,
  hasActiveFilters,
  heldKindText,
  heldReason,
  hiddenSelectionText,
  selectAllLabel,
  parseFilterState,
  selectionSummary,
  toggle,
  type SearchFilterState,
} from "./searchFilters";
import { StatusPill } from "./StateIcon";
import s from "./research.module.css";

export { ResultRow, ReviewRow, RemovedRow } from "./MatchRows";

const storageKey = (id: string) => `sdr:search:${id}`;

/** The three kinds the rep must tell apart; always explained beside the filters. */
const CORE_HELP_KINDS: MatchKind[] = ["company_peer", "workflow_comparison", "product_comparison"];

interface StoredState {
  filters: SearchFilterState;
  selected: string[];
  last: string | null;
}

function readStored(id: string): StoredState | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(id));
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<StoredState>;
    return {
      filters: parseFilterState(o.filters),
      selected: Array.isArray(o.selected) ? o.selected.filter((x): x is string => typeof x === "string") : [],
      last: typeof o.last === "string" ? o.last : null,
    };
  } catch {
    return null;
  }
}

function writeStored(id: string, st: StoredState) {
  try {
    window.sessionStorage.setItem(storageKey(id), JSON.stringify(st));
  } catch {
    /* private mode / blocked storage: state just isn't remembered */
  }
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** "Firebrand Artisan Breads, TCHO Chocolate and 2 more". */
export function selectionNames(names: string[], max = 2): string {
  if (names.length <= max) return names.length === 2 ? `${names[0]} and ${names[1]}` : (names[0] ?? "");
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

export interface MatchesBodyProps {
  data: SavedSearchData;
  providers: ProviderStatus | null;
  filters: SearchFilterState;
  onFilters: (next: SearchFilterState) => void;
  selected: ReadonlySet<string>;
  onSelected: (next: Set<string>) => void;
  /** Facility the rep last opened from this list (marked on its row). */
  last: string | null;
  onRemember: (facilityId: string) => void;
  /** Show selected rows the filters would hide ("Show them"). */
  revealSelected?: boolean;
  onRevealSelected?: (on: boolean) => void;
  retrying?: boolean;
  onRetry?: (run: RunView) => void;
  actionError?: string | null;
  onAdded?: (res: AddMembersResponse) => void;
  /** The last Add to campaign answer, for the facilities held for review or mapped to their same-site record. */
  addResult?: AddMembersResponse | null;
  onDismissAddResult?: () => void;
  /** Ref to the sticky selection bar (its height reserves space so it never covers rows or focus). */
  selectionBarRef?: Ref<HTMLDivElement>;
  now?: Date;
}

/** Open a closed <details> before jumping to it (a fragment link alone may not expand it). */
function openTarget(id: string) {
  const el = typeof document !== "undefined" ? document.getElementById(id) : null;
  if (el instanceof HTMLDetailsElement) el.open = true;
}

export function MatchesBody({
  data,
  providers,
  filters,
  onFilters,
  selected,
  onSelected,
  last,
  onRemember,
  revealSelected = false,
  onRevealSelected,
  retrying = false,
  onRetry,
  actionError = null,
  onAdded,
  addResult = null,
  onDismissAddResult,
  selectionBarRef,
  now,
}: MatchesBodyProps) {
  const [reviewOpen, setReviewOpen] = useState(false);
  // The match-type definitions sit open beside the filters; on a phone they fold so the first facility stays in view.
  const [helpOpen, setHelpOpen] = useState(true);
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 720px)").matches) setHelpOpen(false);
  }, []);
  const results = data.results ?? [];
  const groups = useMemo(() => groupResults(results), [results]);
  const options = useMemo(() => filterOptions(groups.eligible), [groups.eligible]);
  const filtered = useMemo(() => applyFilters(groups.eligible, filters), [groups.eligible, filters]);
  // "Show them": selected rows the filters hide are listed too, in their original order, marked as outside.
  const visible = useMemo(() => {
    if (!revealSelected) return filtered;
    const shown = new Set(filtered.map((r) => r.id));
    return groups.eligible.filter((r) => shown.has(r.id) || selected.has(r.facility.id));
  }, [revealSelected, filtered, groups.eligible, selected]);
  const filteredIds = useMemo(() => new Set(filtered.map((r) => r.id)), [filtered]);
  const sel = selectionSummary(selected, visible);
  const nameOf = useMemo(() => new Map(results.map((r) => [r.facility.id, r.facility.name] as const)), [results]);
  const selectedNames = [...selected].map((id) => nameOf.get(id) ?? id);

  const allVisibleSelected = visible.length > 0 && visible.every((r) => selected.has(r.facility.id));
  const someVisibleSelected = visible.some((r) => selected.has(r.facility.id));
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected;
  }, [someVisibleSelected, allVisibleSelected]);

  const toggleOne = (fid: string) => {
    const next = new Set(selected);
    if (next.has(fid)) next.delete(fid);
    else next.add(fid);
    onSelected(next);
  };
  const toggleAllVisible = () => {
    const next = new Set(selected);
    if (allVisibleSelected) visible.forEach((r) => next.delete(r.facility.id));
    else visible.forEach((r) => next.add(r.facility.id));
    onSelected(next);
  };
  const setFilters = (f: SearchFilterState) => {
    onRevealSelected?.(false);
    onFilters(f);
  };

  // Until the provider status loads, assume live research is ready (no false Setup needed flash).
  const liveReady = providers ? !liveResearchState(providers).setupNeeded : true;
  const setup = setupLine(providers);
  const run = data.run;
  const territoryName = data.territoryName ?? data.territory?.name ?? null;
  // Stored criteria come back as saved (older or demo searches may omit fields): normalize before use.
  const crit = {
    description: data.criteria?.description ?? "",
    productTerms: data.criteria?.productTerms ?? [],
    workSteps: data.criteria?.workSteps ?? [],
    facilityTypes: (data.criteria?.facilityTypes ?? []).filter((t) => t in FACILITY_TYPE_LABEL),
    excludeNames: data.criteria?.excludeNames ?? [],
  };
  const facts = data.criteria?.derivedFrom?.facts ?? [];
  // The facts are listed inside Match criteria; the quoted query drops its generated " · from brief: …" tail.
  const queryText = displayQueryText(data.queryText, facts.length > 0);
  const liveWorkPending = data.status === "pending" || data.status === "partial";
  const setupNotice = liveWorkPending && !!setup;
  // The count, provenance badge and notices already say "done" / "failed" / "setup needed"; the pill only adds
  // information while live work is pending with a configured provider.
  const showStatusPill = liveWorkPending && !setupNotice;
  const dateFallback = data.executedAt ?? data.createdAt;
  const counts = matchCounts(data, results);
  const countText = matchCountsText(data.status, data.resultCount, data.status === "partial" ? "saved" : data.provenance, counts);
  // The first-screen message counts the same distinct-facility sets the lists show (and the header counts).
  const message = results.length
    ? firstScreenMessage(data.status, {
        eligible: groups.eligible.length,
        review: groups.review.length,
        removed: groups.removed.length,
        rejected: groups.rejected.length,
        blocked: groups.blocked.length,
      })
    : null;
  // Eligible rows exist but none is a verified peer (all product comparisons, customers or introductions): say so.
  const peersNote = !message && groups.eligible.length ? noVerifiedPeersNote(groups.eligible.map((r) => r.matchKind)) : null;
  // Criteria the review no longer uses (the reference's only support failed validation), with the reason.
  const dropped = data.criteriaDropped ?? [];
  // Held rows that still show a (qualified) kind tag: an identity hold shows none.
  const heldWithKind = groups.review.filter((r) => heldKindText(r, heldReason(r)));
  // Match kinds explained once, wherever kind tags are shown (beside the filters, or above the held rows when nothing
  // is eligible): peer vs workflow comparison vs product comparison always (the distinction is the point, even when
  // one kind is absent), plus any other kind present in this search.
  const helpKinds = (Object.keys(MATCH_KIND_LABEL) as MatchKind[]).filter(
    (k) => CORE_HELP_KINDS.includes(k) || [...groups.eligible, ...groups.blocked, ...heldWithKind].some((r) => r.matchKind === k),
  );
  const kindTagsShown = groups.eligible.length + groups.blocked.length + heldWithKind.length > 0;
  const kindHelp = helpKinds.length ? (
    <details className={s.kindHelpBox} open={helpOpen} onToggle={(e) => setHelpOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight size={14} aria-hidden className={s.criteriaChevron} />
        What the match types mean
      </summary>
      <dl id="match-kind-help" className={s.kindHelp}>
        {helpKinds.map((k) => (
          <div key={k}>
            <dt>{MATCH_KIND_LABEL[k]}</dt>
            <dd>{MATCH_KIND_HELP[k]}</dd>
          </div>
        ))}
      </dl>
    </details>
  ) : null;

  return (
    <main className={`app-main ${s.matchesMain}`}>
      <Link href="/research" className={s.back}>
        <ArrowLeft size={15} aria-hidden />
        Research
      </Link>

      <header className={s.searchHead}>
        <h1>{data.name}</h1>
        <div className={s.metaRow}>
          {countText ? <span className={s.bigCount}>{countText}</span> : null}
          {territoryName ? (
            <span className="inline" style={{ gap: 4 }}>
              <MapPinned size={14} aria-hidden />
              {territoryName}
            </span>
          ) : null}
          {data.referenceBriefId ? (
            <span>
              Reference:{" "}
              <Link href={briefHref(data.referenceBriefId)} className={s.metaLink}>
                {data.referenceOrgName ?? "brief"}
              </Link>
            </span>
          ) : data.referenceOrgName ? (
            <span>Reference: {data.referenceOrgName}</span>
          ) : null}
          {showStatusPill ? <StatusPill status={searchStatusLabel(data.status, liveReady)} title={run?.statusReason ?? undefined} /> : null}
          <ProvenanceBadge provenance={data.provenance} date={data.executedAt ?? data.createdAt} demo={data.isDemo} />
          {run?.status === "running" || run?.status === "queued" ? <Spinner label={run.status === "queued" ? "Queued" : "Running"} /> : null}
          {run?.status === "failed" && run.canRetry && onRetry ? (
            <button type="button" className="btn btn-sm" onClick={() => onRetry(run)} disabled={retrying}>
              {retrying ? <LoaderCircle size={14} className="spin" aria-hidden /> : <RotateCcw size={14} aria-hidden />}
              Retry
            </button>
          ) : null}
          {/* Operating guide chapter; ?from brings the rep back to this search (filters and selection are kept per tab). */}
          <Link href={guideHref("evaluate-matches", `/research/searches/${encodeURIComponent(data.id)}`)} className={s.metaLink}>
            How to evaluate matches
          </Link>
        </div>

        <details className={s.criteria}>
          <summary>
            <ChevronRight size={15} aria-hidden className={s.criteriaChevron} />
            Match criteria
          </summary>
          <div className={s.criteriaBody}>
            {queryText ? <p className={s.queryText}>“{queryText}”</p> : null}
            {facts.length ? (
              <>
                <p className={s.detailLabel}>From the brief</p>
                <ul className={s.plainList}>
                  {facts.map((fact, i) => (
                    <li key={i}>{fact}</li>
                  ))}
                </ul>
              </>
            ) : null}
            <dl className={s.kv}>
              {crit.description ? (
                <>
                  <dt>Looking for</dt>
                  <dd>{crit.description}</dd>
                </>
              ) : null}
              {crit.productTerms.length ? (
                <>
                  <dt>Products</dt>
                  <dd>{crit.productTerms.join(", ")}</dd>
                </>
              ) : null}
              {crit.workSteps.length ? (
                <>
                  <dt>Work steps</dt>
                  <dd>{crit.workSteps.join(", ")}</dd>
                </>
              ) : null}
              {crit.facilityTypes.length ? (
                <>
                  <dt>Site types</dt>
                  <dd>{crit.facilityTypes.map((t) => FACILITY_TYPE_LABEL[t]).join(", ")}</dd>
                </>
              ) : null}
              {crit.excludeNames.length ? (
                <>
                  <dt>Excluded</dt>
                  <dd>{crit.excludeNames.join(", ")}</dd>
                </>
              ) : null}
              {data.territory?.zones.length ? (
                <>
                  <dt>Zones</dt>
                  <dd>{data.territory.zones.map((z) => z.name).join(", ")}</dd>
                </>
              ) : null}
              {run?.queries.length ? (
                <>
                  <dt>Queries</dt>
                  <dd>
                    <ul className={s.plainList}>
                      {run.queries.map((qq, i) => (
                        <li key={i} className="mono">
                          {qq}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              ) : null}
            </dl>
            {dropped.length ? (
              <div data-field="criteria-dropped">
                <p className={s.detailLabel}>No longer used ({dropped.length})</p>
                <ul className={s.plainList}>
                  {dropped.map((d, i) => (
                    <li key={i}>
                      {d.text}
                      <span className="small muted"> — {d.reason.replace(/^No longer used\s*[—-]\s*/, "")}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </details>
      </header>

      {setupNotice ? (
        <div className={`notice notice-warn ${s.notice}`} role="status">
          <KeyRound size={16} aria-hidden style={{ flex: "none", marginTop: 2 }} />
          <Link href="/settings">{setup}</Link>
        </div>
      ) : null}
      {run?.status === "failed" ? <ErrorNotice error={run.statusReason ?? run.lastError ?? "Search failed."} /> : null}
      {run?.status === "blocked" && run.statusReason ? <div className={`notice notice-warn ${s.notice}`}>{run.statusReason}</div> : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}

      {results.length === 0 ? (
        <div className={s.emptyBlock} data-field="empty">
          <p className={s.emptyTitle}>{emptyResultsText(data.status)}</p>
          {data.searchedSummary ? <p className="small muted">{data.searchedSummary}</p> : null}
          {territoryName ? <p className="small muted">Territory: {territoryName}</p> : null}
          {data.status === "succeeded" ? (
            <p>
              <Link href="/research#find-similar" className={s.metaLink}>
                Find similar plants
              </Link>
            </p>
          ) : null}
        </div>
      ) : (
        <>
          {message ? (
            <div className={s.emptyBlock} role="status" data-field="first-screen-message">
              <p className={s.emptyTitle}>{message.title}</p>
              {message.detail ? <p className="small muted">{message.detail}</p> : null}
              {message.jump === "review" ? (
                <p>
                  <a href="#needs-review" className={s.metaLink}>
                    Review them
                  </a>
                </p>
              ) : message.jump === "blocked" ? (
                <p>
                  <a href="#not-eligible" className={s.metaLink}>
                    See them
                  </a>
                </p>
              ) : message.jump === "removed" ? (
                <p>
                  <a href="#removed-by-validation" className={s.metaLink} onClick={() => openTarget("removed-by-validation")}>
                    See what was removed
                  </a>
                </p>
              ) : message.jump === "rejected" ? (
                <p>
                  <a href="#rejected-by-rep" className={s.metaLink} onClick={() => openTarget("rejected-by-rep")}>
                    See what was rejected
                  </a>
                </p>
              ) : message.jump === "find" ? (
                <p>
                  <Link href="/research#find-similar" className={s.metaLink}>
                    Find similar plants
                  </Link>
                </p>
              ) : null}
            </div>
          ) : null}
          {peersNote ? (
            <div className={s.emptyBlock} role="status" data-field="no-verified-peers">
              <p className={s.emptyTitle}>{peersNote.title}</p>
              <p className="small muted">{peersNote.detail}</p>
            </div>
          ) : null}

          {groups.eligible.length ? (
            <>
              <div className={s.filterBar} role="group" aria-label="Filters">
                <input
                  type="search"
                  className={`input ${s.searchInput}`}
                  placeholder="Filter by name, city, workflow"
                  aria-label="Filter matches"
                  value={filters.text}
                  onChange={(e) => setFilters({ ...filters, text: e.target.value })}
                />
                {options.kinds.length > 1 || filters.kinds.length ? (
                  <div className={s.filterGroup} role="group" aria-label="Match kind" aria-describedby={helpKinds.length ? "match-kind-help" : undefined}>
                    {options.kinds.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className="chip"
                        aria-pressed={filters.kinds.includes(o.value)}
                        onClick={() => setFilters({ ...filters, kinds: toggle(filters.kinds, o.value) })}
                      >
                        {o.label} <span className="count">{o.count}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {options.route.length ? (
                  <div className={s.filterGroup} role="group" aria-label="Phone route">
                    {options.route.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className="chip"
                        aria-pressed={filters.route.includes(o.value)}
                        onClick={() => setFilters({ ...filters, route: toggle(filters.route, o.value) })}
                      >
                        {o.label} <span className="count">{o.count}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {options.processes.length ? (
                  <details className={s.processFilter}>
                    <summary>
                      Process{filters.processes.length ? ` · ${filters.processes.length} on` : ""}
                      <ChevronRight size={14} aria-hidden className={s.criteriaChevron} />
                    </summary>
                    <div className={s.filterGroup} role="group" aria-label="Process">
                      {options.processes.map((o) => (
                        <button
                          key={o.value}
                          type="button"
                          className="chip"
                          aria-pressed={filters.processes.includes(o.value)}
                          onClick={() => setFilters({ ...filters, processes: toggle(filters.processes, o.value) })}
                        >
                          {o.label} <span className="count">{o.count}</span>
                        </button>
                      ))}
                    </div>
                  </details>
                ) : null}
                {hasActiveFilters(filters) ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilters(EMPTY_FILTERS)}>
                    <X size={14} aria-hidden />
                    Clear filters
                  </button>
                ) : null}
              </div>
              {kindHelp}

              <div className={s.results}>
                <div className={s.resultsHead}>
                  <label className={s.checkCell}>
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      aria-label={selectAllLabel(visible.length, allVisibleSelected)}
                      disabled={visible.length === 0}
                    />
                  </label>
                  <span>
                    Facility{" "}
                    <span className="tnum">· {visible.length === groups.eligible.length ? groups.eligible.length : `${visible.length} of ${groups.eligible.length}`}</span>
                  </span>
                  <span className={s.colLabel}>Why it fits</span>
                  <span className={s.colLabel}>Route and next step</span>
                </div>
                <ul className={s.resultList} aria-label="Matches">
                  {visible.map((r) => (
                    <ResultRow
                      key={r.id}
                      r={r}
                      selected={selected.has(r.facility.id)}
                      isLast={last === r.facility.id}
                      onToggle={() => toggleOne(r.facility.id)}
                      onRemember={() => onRemember(r.facility.id)}
                      dateFallback={dateFallback}
                      searchId={data.id}
                      linked={groups.linkedOn.get(r.facility.id)}
                      outsideFilters={revealSelected && !filteredIds.has(r.id)}
                      now={now}
                    />
                  ))}
                </ul>
              </div>
              {visible.length === 0 ? (
                <EmptyState
                  action={
                    <button type="button" className="btn btn-sm" onClick={() => setFilters(EMPTY_FILTERS)}>
                      Clear filters
                    </button>
                  }
                >
                  No matches for these filters.
                  {sel.hidden.length ? ` ${hiddenSelectionText(sel.hidden.length)}.` : ""}
                </EmptyState>
              ) : null}
            </>
          ) : kindTagsShown ? (
            // Nothing eligible, but held or blocked rows still carry kind tags: the definitions sit right above them.
            kindHelp
          ) : null}

          {groups.review.length ? (
            <section id="needs-review" className={s.group} aria-labelledby="needs-review-h">
              <h2 id="needs-review-h" className={s.groupTitle}>
                <CircleAlert size={18} aria-hidden />
                Needs review ({groups.review.length})
              </h2>
              <p className={s.groupNote}>Held out of eligible counts and campaigns until the site and the evidence are confirmed. Open a record to confirm or reject it.</p>
              <div className={s.results}>
                <ul className={s.resultList} aria-label="Needs review">
                  {groups.review.map((r) => (
                    <ReviewRow key={r.id} r={r} searchId={data.id} dateFallback={dateFallback} onRemember={() => onRemember(r.facility.id)} linked={groups.linkedOn.get(r.facility.id)} now={now} />
                  ))}
                </ul>
              </div>
            </section>
          ) : null}

          {groups.blocked.length ? (
            <section id="not-eligible" className={s.group} aria-labelledby="not-eligible-h">
              <h2 id="not-eligible-h" className={s.groupTitle}>
                <ShieldBan size={18} aria-hidden />
                {blockedGroupTitle(groups.blocked)}
              </h2>
              <p className={s.groupNote}>{blockedGroupNote(groups.blocked)}</p>
              <div className={s.results}>
                <ul className={s.resultList} aria-label={blockedGroupTitle(groups.blocked).replace(/\s*\(\d+\)$/, "")}>
                  {groups.blocked.map((r) => (
                    <ResultRow
                      key={r.id}
                      r={r}
                      selected={false}
                      isLast={last === r.facility.id}
                      onToggle={() => {}}
                      onRemember={() => onRemember(r.facility.id)}
                      dateFallback={dateFallback}
                      searchId={data.id}
                      linked={groups.linkedOn.get(r.facility.id)}
                      block={contactBlock(r)}
                      now={now}
                    />
                  ))}
                </ul>
              </div>
            </section>
          ) : null}

          {/* One row per site (a same-site record is named on its row), so the count is distinct facilities. */}
          {groups.removed.length ? (
            <details id="removed-by-validation" className={s.removed}>
              <summary>
                <ChevronRight size={15} aria-hidden className={s.criteriaChevron} />
                Removed by validation ({groups.removed.length})
              </summary>
              <p className={s.groupNote}>Kept for the record, not counted: the only evidence for these matches did not hold up.</p>
              <ul className={s.removedList}>
                {groups.removed.map((r) => (
                  <RemovedRow key={r.id} r={r} searchId={data.id} linked={groups.linkedOn.get(r.facility.id)} />
                ))}
              </ul>
            </details>
          ) : null}

          {groups.rejected.length ? (
            <details id="rejected-by-rep" className={s.removed}>
              <summary>
                <ChevronRight size={15} aria-hidden className={s.criteriaChevron} />
                Rejected by a rep ({groups.rejected.length})
              </summary>
              <p className={s.groupNote}>Kept for the record, not counted: a rep rejected these matches or their sites. Their sources, notes and history are kept.</p>
              <ul className={s.removedList}>
                {groups.rejected.map((r) => (
                  <RemovedRow key={r.id} r={r} searchId={data.id} linked={groups.linkedOn.get(r.facility.id)} />
                ))}
              </ul>
            </details>
          ) : null}

          {selected.size > 0 || addResult ? (
            <div className={s.selectionBar} role="region" aria-label="Selection" ref={selectionBarRef}>
              {selected.size > 0 ? (
                <>
                  <div className={s.selectionLine}>
                    <span className="strong tnum">{selected.size} selected</span>
                    {sel.hidden.length ? (
                      <>
                        <span className={s.hiddenNote} data-field="hidden-selection">
                          · {hiddenSelectionText(sel.hidden.length)}
                        </span>
                        {onRevealSelected ? (
                          <button type="button" className="btn btn-sm" onClick={() => onRevealSelected(true)}>
                            Show them
                          </button>
                        ) : null}
                      </>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-expanded={reviewOpen}
                      aria-controls="selection-review"
                      onClick={() => setReviewOpen((v) => !v)}
                    >
                      Review selection
                    </button>
                    <span className={s.barActions}>
                      {/* The add result (added / already there / held for review, Open call queue) is shown once, below. */}
                      <AddToCampaign facilityIds={[...selected]} fromSearchId={data.id} onAdded={onAdded} resultPlacement="none" />
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSelected(new Set())}>
                        Clear selection
                      </button>
                    </span>
                  </div>
                  <p className={s.willAdd} data-field="will-add">
                    Add to campaign adds {plural(selected.size, "facility", "facilities")}: {selectionNames(selectedNames)}
                    {sel.hidden.length ? ` (${sel.hidden.length} hidden by filters)` : ""}.
                  </p>
                  {reviewOpen ? (
                    <ul id="selection-review" className={s.selectionList} aria-label="Selected facilities">
                      {[...selected].map((fid) => (
                        <li key={fid}>
                          <span>{nameOf.get(fid) ?? fid}</span>
                          {sel.hidden.includes(fid) ? <span className="small muted"> · hidden by filters</span> : null}
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleOne(fid)}>
                            Remove<span className="sr-only"> {nameOf.get(fid) ?? fid}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
              {/* What the server actually did: added / already there / held for review (with each reason) / same-site
                  records counted once, and Open call queue for that campaign. */}
              {addResult ? <AddResultNote result={addResult} onDismiss={onDismissAddResult} /> : null}
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}

/** Keep `--selbar-h` and the page's scroll padding equal to the sticky bar's height, so it never hides rows or focus. */
function useBarSpace(active: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback((el: HTMLDivElement | null) => {
    ref.current = el;
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const el = ref.current;
    if (!active || !el) {
      root.style.removeProperty("--selbar-h");
      root.style.removeProperty("scroll-padding-bottom");
      return;
    }
    const apply = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      root.style.setProperty("--selbar-h", `${h}px`);
      root.style.setProperty("scroll-padding-bottom", `${h + 16}px`);
    };
    apply();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(apply) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      root.style.removeProperty("--selbar-h");
      root.style.removeProperty("scroll-padding-bottom");
    };
  }, [active]);
  return setRef;
}

export function SavedSearchView({ id }: { id: string }) {
  const path = `/api/searches/${encodeURIComponent(id)}`;
  const [poll, setPoll] = useState(false);
  const q = useApi<SavedSearchData>(path, { refreshMs: poll ? 2000 : undefined });
  const providers = useApi<ProviderStatus>("/api/settings/providers");
  const data = q.data;

  const [filters, setFilters] = useState<SearchFilterState>(EMPTY_FILTERS);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [last, setLast] = useState<string | null>(null);
  const [revealSelected, setRevealSelected] = useState(false);
  const restored = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [addResult, setAddResult] = useState<AddMembersResponse | null>(null);

  const runActive = !!data?.run && isRunActive(data.run);
  useEffect(() => setPoll(runActive), [runActive]);

  // Restore filters/selection when Nick comes back from a facility (per tab, per search).
  useEffect(() => {
    const st = readStored(id);
    if (st) {
      setFilters(st.filters);
      setSelected(new Set(st.selected));
      setLast(st.last);
    }
    restored.current = true;
  }, [id]);
  useEffect(() => {
    if (!restored.current) return;
    writeStored(id, { filters, selected: [...selected], last });
  }, [id, filters, selected, last]);

  // Only eligible rows can be selected: drop selections that left the result set or are now held for review.
  const selectable = useMemo(() => new Set(groupResults(data?.results ?? []).eligible.map((r: SearchResultView) => r.facility.id)), [data?.results]);
  useEffect(() => {
    if (!data) return;
    setSelected((prev) => {
      const next = new Set([...prev].filter((x) => selectable.has(x)));
      return next.size === prev.size ? prev : next;
    });
  }, [data, selectable]);

  const barRef = useBarSpace((selected.size > 0 || !!addResult) && !!data?.results.length);

  const rememberFacility = (fid: string) => {
    setLast(fid);
    writeStored(id, { filters, selected: [...selected], last: fid });
  };

  const retryRun = async (run: RunView) => {
    setRetrying(true);
    setActionError(null);
    try {
      await api<RunView>(`/api/runs/${encodeURIComponent(run.id)}/retry`, { method: "POST" });
      setPoll(true);
      await q.reload();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setRetrying(false);
    }
  };

  // AddToCampaign confirms with its own message; keep the selection (and the bar) so the same picks can go to
  // another campaign, show any facilities the server held for review, and reload so rows show their membership.
  const onAdded = (res: AddMembersResponse) => {
    setAddResult(res);
    void q.reload();
  };

  if (!data) {
    return (
      <main className="app-main">
        <Link href="/research" className={s.back}>
          <ArrowLeft size={15} aria-hidden />
          Research
        </Link>
        {q.error ? (
          q.error.status === 404 ? (
            <EmptyState action={<Link href="/research">Back to Research</Link>}>Saved search not found.</EmptyState>
          ) : (
            <ErrorNotice error={q.error} onRetry={() => void q.reload()} />
          )
        ) : (
          <Spinner label="Loading matches" />
        )}
      </main>
    );
  }

  return (
    <MatchesBody
      data={data}
      providers={providers.data ?? null}
      filters={filters}
      onFilters={setFilters}
      selected={selected}
      onSelected={setSelected}
      last={last}
      onRemember={rememberFacility}
      revealSelected={revealSelected}
      onRevealSelected={setRevealSelected}
      retrying={retrying}
      onRetry={(run) => void retryRun(run)}
      actionError={actionError}
      onAdded={onAdded}
      addResult={addResult}
      onDismissAddResult={() => setAddResult(null)}
      selectionBarRef={barRef}
    />
  );
}
