"use client";
/**
 * /research/searches/[id] — the match list. Reading order (decision 8): the title, one scope line (counts · territory
 * · reference · provenance, with "N need a number" when some eligible facilities have no phone route), one help row
 * ("Match criteria" and "Match types" disclosures, closed at rest, and the guide link), the compact filter toolbar,
 * then the facilities on one shared grid (checkbox · facility · why it fits · contact route · Evidence & details).
 *
 * Rows read facility → one fit sentence → number and routing line (MatchRows.tsx); the rep opens Evidence & details for
 * the address, sources, opener and memberships, or the facility record by its name. Eligible rows (inside the
 * territory, not do not contact: the same set the counts use) are selectable; rows held for review follow under "Needs
 * review (N)": named businesses first with their missing fact and the question to ask, then "Sources needing a business
 * name" (directory, map and job pages). When nothing is eligible but some are held, the held list comes first. Rows that
 * are do not contact or not inside the territory follow under their label with no checkbox; rows removed by validation,
 * and rows a rep rejected, sit in collapsed disclosures at the end, one per site. A finished search with nothing
 * eligible or held leads with "0 matches", why, and "Edit this search" (a new run from the Research form; this search
 * and its history stay).
 *
 * Filters, selection and the scroll position survive a trip to a facility and back (sessionStorage per tab, per search;
 * the scroll position is restored once, after the list has rendered). The selection bar is
 * one compact line — "{n} selected" (a disclosure with the names, Remove and Clear selection), how many the filters
 * hide with "Show them", and Add to campaign — that never covers the last row or keyboard focus. Opening the page never
 * writes anything.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ArrowLeft, ChevronDown, KeyRound, LoaderCircle, RotateCcw, ShieldBan } from "lucide-react";
import type { AddMembersResponse, ProviderStatus, RunView, SavedSearchView as SavedSearchData, SearchResultView } from "@/lib/api-types";
import { FACILITY_TYPE_LABEL, type MatchKind } from "@/lib/types";
import {
  BACK_TO_CALLS,
  BACK_TO_RESEARCH,
  CLEAR,
  CLEAR_FILTERS,
  CLEAR_SELECTION,
  CONTACT_ROUTE,
  EDIT_THIS_SEARCH,
  FILTER_MATCHES,
  HOW_TO_EVALUATE,
  MATCH_CRITERIA,
  MATCH_DEFINITIONS,
  MATCH_KIND_HELP,
  MATCH_KIND_LABEL,
  MATCH_TYPES,
  NOTHING_ELIGIBLE_CONFIRM_FIRST,
  SEE_WHAT_WAS_REMOVED,
  SELECTED_FACILITIES,
  SHOW_HIDDEN,
  SOURCES_NEEDING_NAME,
  SOURCES_NEEDING_NAME_NOTE,
  WHY_IT_FITS,
  ZERO_MATCHES,
  editedFromLabel,
  facilityColumnLabel,
  filtersLabel,
  hiddenByFiltersLabel,
  matchActionHref,
  needNumberLabel,
  selectedCountLabel,
  zeroResultReason,
} from "@/lib/client/vocabulary";
import { api, useApi } from "@/lib/client/api";
import { EmptyState, ErrorNotice, ProvenanceBadge, Spinner } from "@/components/ui";
import { ICON, ICON_LG } from "@/components/ui/icons";
import { openHashTarget, useHashTarget } from "@/components/ui/hashTarget";
import { AddResultNote, AddToCampaign } from "@/components/campaigns/AddToCampaign";
import { guideHref } from "@/components/workflow/guideNav";
import { briefHref, isRunActive, searchHref } from "./batchRows";
import { displayQueryText, searchStatusLabel } from "./labels";
import { liveResearchState, setupLine } from "./liveResearch";
import { emptyResultsText, firstScreenMessage, matchCounts, matchCountsText, noVerifiedPeersNote } from "./matchFields";
import { RemovedRow, ResultRow, ReviewRow, SourceRow } from "./MatchRows";
import {
  EMPTY_FILTERS,
  activeFilterCount,
  applyFilters,
  blockedGroupNote,
  blockedGroupTitle,
  contactBlock,
  filterOptions,
  groupResults,
  hasActiveFilters,
  hiddenSelectionText,
  isCallable,
  parseFilterState,
  selectAllLabel,
  selectionSummary,
  splitHeld,
  toggle,
  type SearchFilterState,
} from "./searchFilters";
import { StatusPill } from "./StateIcon";
import s from "./research.module.css";

export { ResultRow, ReviewRow, RemovedRow, SourceRow } from "./MatchRows";

const storageKey = (id: string) => `sdr:search:${id}`;

/** The three kinds the rep must tell apart; always explained under Match types. */
const CORE_HELP_KINDS: MatchKind[] = ["company_peer", "workflow_comparison", "product_comparison"];

interface StoredState {
  filters: SearchFilterState;
  selected: string[];
  last: string | null;
  /** window.scrollY when the rep opened a facility from this list; restored once on return, then dropped. */
  scrollY?: number | null;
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
      scrollY: typeof o.scrollY === "number" && Number.isFinite(o.scrollY) && o.scrollY > 0 ? o.scrollY : null,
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

/** "Harbor Crackers, Ridge Bakery and 2 more". */
export function selectionNames(names: string[], max = 2): string {
  if (names.length <= max) return names.length === 2 ? `${names[0]} and ${names[1]}` : (names[0] ?? "");
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/** Items joined by a quiet middle dot (decorative: screen readers hear the words only). */
function Dotted({ items }: { items: ReactNode[] }) {
  const shown = items.filter((x) => x != null && x !== false && x !== "");
  return (
    <>
      {shown.map((item, i) => (
        <span key={i} className={s.scopeItem}>
          {i ? (
            <span className={s.sep} aria-hidden="true">
              ·
            </span>
          ) : null}
          {item}
        </span>
      ))}
    </>
  );
}

export interface MatchesBodyProps {
  data: SavedSearchData;
  providers: ProviderStatus | null;
  filters: SearchFilterState;
  onFilters: (next: SearchFilterState) => void;
  selected: ReadonlySet<string>;
  onSelected: (next: Set<string>) => void;
  /** Facility the rep last opened from this list (marked on its row with "Last opened"). */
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
  /** Where the rep came from: "calls" → the back link reads "← Calls" (B10 ?from=calls). */
  from?: "calls" | null;
  now?: Date;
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
  from = null,
  now,
}: MatchesBodyProps) {
  // Help panels are closed at rest (decision 8: glossary closed); the filter panel opens on demand on a phone.
  const [criteriaOpen, setCriteriaOpen] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectionOpen, setSelectionOpen] = useState(false);
  const selectionToggle = useRef<HTMLButtonElement>(null);
  const results = data.results ?? [];
  const groups = useMemo(() => groupResults(results), [results]);
  const held = useMemo(() => splitHeld(groups.review), [groups.review]);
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

  const allVisibleSelected = visible.length > 0 && visible.every((r) => selected.has(r.facility.id));
  const someVisibleSelected = visible.some((r) => selected.has(r.facility.id));
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected;
  }, [someVisibleSelected, allVisibleSelected]);
  useEffect(() => {
    if (selected.size === 0) setSelectionOpen(false);
  }, [selected.size]);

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
  const clearChips = () => setFilters({ ...EMPTY_FILTERS, text: filters.text });
  // Escape closes the selection panel and returns focus to its toggle.
  const onBarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && selectionOpen) {
      e.stopPropagation();
      setSelectionOpen(false);
      selectionToggle.current?.focus();
    }
  };

  // Until the provider status loads, assume live research is ready (no false Setup needed flash).
  const liveReady = providers ? !liveResearchState(providers).setupNeeded : true;
  const setup = setupLine(providers);
  const run = data.run;
  // The search's own territory snapshot (B3 source table).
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
  // The count, provenance and notices already say "done" / "failed" / "setup needed"; the pill only adds information
  // while live work is pending with a configured provider.
  const showStatusPill = liveWorkPending && !setupNotice;
  const dateFallback = data.executedAt ?? data.createdAt;
  const counts = matchCounts(data, results);
  const countText = matchCountsText(data.status, data.resultCount, data.status === "partial" ? "saved" : data.provenance, counts);
  // R24: eligible vs callable — the eligible facilities with no phone route yet.
  const callable = data.callableCount ?? groups.eligible.filter((r) => isCallable(r)).length;
  const noNumber = counts && counts.eligible > 0 ? Math.max(0, counts.eligible - callable) : 0;

  const reviewOnly = groups.eligible.length === 0 && groups.review.length > 0;
  // A finished search with nothing eligible and nothing held: "0 matches", why, and Edit this search first.
  const zero = data.status === "succeeded" && groups.eligible.length === 0 && groups.review.length === 0 && (!counts || counts.eligible + counts.review === 0);
  const removedCount = results.length ? groups.removed.length : Math.max(0, data.removedCount ?? 0);
  // Edit this search needs the run's input; a saved public-records list (editDraft null) has none.
  const editable = data.editDraft !== null && data.inputKind !== "saved_records";
  // The first-screen message for the other cases without an eligible row (live work pending, failed, removed-only).
  const message =
    results.length && !zero && !reviewOnly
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
  // Match kinds explained once, under Match types: peer vs workflow comparison vs product comparison always (the
  // distinction is the point, even when one kind is absent), plus any other kind present in this search.
  const helpKinds = (Object.keys(MATCH_KIND_LABEL) as MatchKind[]).filter(
    (k) => CORE_HELP_KINDS.includes(k) || [...groups.eligible, ...groups.blocked, ...groups.review].some((r) => r.matchKind === k),
  );
  const chipCount = activeFilterCount(filters);
  const hasChips = options.kinds.length > 1 || filters.kinds.length > 0 || options.route.length > 0 || options.processes.length > 0;
  const backHref = from === "calls" ? "/calls" : "/research";

  const scopeItems: ReactNode[] = [
    countText ? (
      <span className={s.bigCount} data-field="match-counts">
        {countText}
        {noNumber > 0 ? ` · ${needNumberLabel(noNumber)}` : ""}
      </span>
    ) : null,
    territoryName ? <span data-field="match-territory">{territoryName}</span> : null,
    data.referenceBriefId ? (
      <span>
        Reference:{" "}
        <Link href={briefHref(data.referenceBriefId)} className={s.metaLink}>
          {data.referenceOrgName ?? "brief"}
        </Link>
      </span>
    ) : data.referenceOrgName ? (
      <span>Reference: {data.referenceOrgName}</span>
    ) : null,
    <ProvenanceBadge key="prov" provenance={data.provenance} date={data.executedAt ?? data.createdAt} demo={data.isDemo} />,
    data.editedFromSearchId && data.editedFromName ? (
      <Link href={searchHref(data.editedFromSearchId)} className={s.metaLink}>
        {editedFromLabel(data.editedFromName)}
      </Link>
    ) : null,
  ];

  const heldSection = groups.review.length ? (
    <section id="needs-review" className={s.group} aria-labelledby="needs-review-h">
      <h2 id="needs-review-h" className={s.groupTitle}>
        Needs review ({groups.review.length})
      </h2>
      {reviewOnly ? (
        <p className={s.reviewOnlyLine} role="status" data-field="review-only">
          {NOTHING_ELIGIBLE_CONFIRM_FIRST}
        </p>
      ) : null}
      <p className={s.groupNote}>Held out of eligible counts and campaigns until the site and the evidence are confirmed. Open a record to confirm or reject it.</p>
      {held.named.length ? (
        <div className={s.results} data-field="held-named">
          <ul className={s.resultList} aria-label="Needs review">
            {held.named.map((r) => (
              <ReviewRow key={r.id} r={r} searchId={data.id} dateFallback={dateFallback} onRemember={() => onRemember(r.facility.id)} linked={groups.linkedOn.get(r.facility.id)} now={now} />
            ))}
          </ul>
        </div>
      ) : null}
      {held.sources.length ? (
        <div className={s.subGroup} data-field="held-sources">
          <h3 id="sources-needing-name" className={s.subGroupTitle}>
            {SOURCES_NEEDING_NAME} ({held.sources.length})
          </h3>
          <p className={s.groupNote}>{SOURCES_NEEDING_NAME_NOTE}</p>
          <div className={s.results}>
            <ul className={s.resultList} aria-label={SOURCES_NEEDING_NAME}>
              {held.sources.map((r) => (
                <SourceRow key={r.id} r={r} searchId={data.id} dateFallback={dateFallback} onRemember={() => onRemember(r.facility.id)} linked={groups.linkedOn.get(r.facility.id)} now={now} />
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </section>
  ) : null;

  return (
    <main className={`app-main ${s.matchesMain}`}>
      <Link href={backHref} className={s.back}>
        <ArrowLeft size={ICON} aria-hidden />
        {from === "calls" ? BACK_TO_CALLS : BACK_TO_RESEARCH}
      </Link>

      <header className={s.searchHead}>
        <h1>{data.name}</h1>
        <div className={s.metaRow}>
          <Dotted items={scopeItems} />
          {showStatusPill ? <StatusPill status={searchStatusLabel(data.status, liveReady)} title={run?.statusReason ?? undefined} /> : null}
          {run?.status === "running" || run?.status === "queued" ? <Spinner label={run.status === "queued" ? "Queued" : "Running"} /> : null}
          {run?.status === "failed" && run.canRetry && onRetry ? (
            <button type="button" className="btn btn-sm" onClick={() => onRetry(run)} disabled={retrying}>
              {retrying ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : <RotateCcw size={ICON} aria-hidden />}
              Retry
            </button>
          ) : null}
        </div>

        {/* One help row: the criteria and the match-type definitions, closed at rest, and the guide chapter. */}
        <div className={s.helpRow} data-field="help-row">
          <button type="button" className={s.helpToggle} aria-expanded={criteriaOpen} aria-controls="match-criteria" onClick={() => setCriteriaOpen((v) => !v)}>
            {MATCH_CRITERIA}
            <ChevronDown size={ICON} aria-hidden className={s.helpChevron} />
          </button>
          <button type="button" className={s.helpToggle} aria-expanded={typesOpen} aria-controls="match-types" onClick={() => setTypesOpen((v) => !v)}>
            {MATCH_TYPES}
            <ChevronDown size={ICON} aria-hidden className={s.helpChevron} />
          </button>
          {/* Operating guide chapter; ?from brings the rep back to this search (filters and selection are kept per tab). */}
          <Link href={guideHref("evaluate-matches", `/research/searches/${encodeURIComponent(data.id)}`)} className={s.metaLink}>
            {HOW_TO_EVALUATE}
          </Link>
        </div>

        <div id="match-criteria" className={s.helpPanel} hidden={!criteriaOpen} data-field="match-criteria">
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

        {/* One glossary, kept in the DOM while closed so the Match kind filter's aria-describedby resolves. */}
        <div id="match-types" className={s.helpPanel} hidden={!typesOpen} data-field="match-types">
          <dl className={s.kindHelp} data-field="match-definitions">
            {MATCH_DEFINITIONS.map((d) => (
              <div key={d.term}>
                <dt>{d.term}</dt>
                <dd>{d.text}</dd>
              </div>
            ))}
          </dl>
          <dl id="match-kind-help" className={s.kindHelp}>
            {helpKinds.map((k) => (
              <div key={k}>
                <dt>{MATCH_KIND_LABEL[k]}</dt>
                <dd>{MATCH_KIND_HELP[k]}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      {setupNotice ? (
        <div className={`notice notice-warn ${s.notice}`} role="status">
          <KeyRound size={ICON} aria-hidden style={{ flex: "none", marginTop: 2 }} />
          <Link href="/settings">{setup}</Link>
        </div>
      ) : null}
      {run?.status === "failed" ? <ErrorNotice error={run.statusReason ?? run.lastError ?? "Search failed."} /> : null}
      {run?.status === "blocked" && run.statusReason ? <div className={`notice notice-warn ${s.notice}`}>{run.statusReason}</div> : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}

      {zero ? (
        // Zero-result recovery (B10 #edit-search): why it is empty, Edit this search, then what was removed.
        <section id="edit-search" className={s.editSearch} aria-labelledby="edit-search-h">
          <h2 id="edit-search-h" className={s.emptyTitle}>
            {ZERO_MATCHES}
          </h2>
          <p className={s.emptyText}>{zeroResultReason(removedCount)}</p>
          {groups.blocked.length ? <p className="small muted">{blockedGroupNote(groups.blocked)}</p> : null}
          {data.searchedSummary ? <p className="small muted">{data.searchedSummary}</p> : null}
          {territoryName ? <p className="small muted">Territory: {territoryName}</p> : null}
          <div className={s.editActions}>
            {editable ? (
              <Link href={matchActionHref(data.id, "edit-form")} className="btn btn-primary" data-field="edit-search">
                {EDIT_THIS_SEARCH}
              </Link>
            ) : (
              <Link href="/research#find-similar" className="btn">
                Find similar plants
              </Link>
            )}
            {removedCount > 0 && groups.removed.length ? (
              <a href="#removed-by-validation" className={s.metaLink} onClick={() => openHashTarget("removed-by-validation")}>
                {SEE_WHAT_WAS_REMOVED}
              </a>
            ) : null}
            {groups.blocked.length ? (
              <a href="#not-eligible" className={s.metaLink}>
                See them
              </a>
            ) : null}
            {groups.rejected.length ? (
              <a href="#rejected-by-rep" className={s.metaLink} onClick={() => openHashTarget("rejected-by-rep")}>
                See what was rejected
              </a>
            ) : null}
          </div>
        </section>
      ) : results.length === 0 ? (
        <div className={s.emptyBlock} data-field="empty">
          <p className={s.emptyTitle}>{emptyResultsText(data.status)}</p>
          {data.searchedSummary ? <p className="small muted">{data.searchedSummary}</p> : null}
          {territoryName ? <p className="small muted">Territory: {territoryName}</p> : null}
        </div>
      ) : null}

      {results.length ? (
        <>
          {/* Nothing eligible but some held: the held list comes first, straight under the header. */}
          {reviewOnly ? heldSection : null}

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
                  <a href="#removed-by-validation" className={s.metaLink} onClick={() => openHashTarget("removed-by-validation")}>
                    {SEE_WHAT_WAS_REMOVED}
                  </a>
                </p>
              ) : message.jump === "rejected" ? (
                <p>
                  <a href="#rejected-by-rep" className={s.metaLink} onClick={() => openHashTarget("rejected-by-rep")}>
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
                  aria-label={FILTER_MATCHES}
                  value={filters.text}
                  onChange={(e) => setFilters({ ...filters, text: e.target.value })}
                />
                {hasChips ? (
                  <button
                    type="button"
                    className={`btn btn-sm ${s.filtersToggle}`}
                    aria-expanded={filtersOpen}
                    aria-controls="filter-panel"
                    data-field="filters-toggle"
                    onClick={() => setFiltersOpen((v) => !v)}
                  >
                    {filtersLabel(chipCount)}
                    <ChevronDown size={ICON} aria-hidden className={s.helpChevron} />
                  </button>
                ) : null}
                {chipCount > 0 ? (
                  <button type="button" className={`btn btn-ghost btn-sm ${s.filtersClear}`} onClick={clearChips}>
                    {CLEAR}
                  </button>
                ) : null}
                {hasChips || hasActiveFilters(filters) ? (
                  <div id="filter-panel" className={s.filterPanel} data-open={filtersOpen || undefined}>
                    {options.kinds.length > 1 || filters.kinds.length ? (
                      <div className={s.filterGroup} role="group" aria-label="Match kind" aria-describedby="match-kind-help">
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
                          <ChevronDown size={ICON} aria-hidden className={s.criteriaChevron} />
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
                        {CLEAR_FILTERS}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* One shared grid (--cols): the header labels sit on the same tracks as every row's cells. */}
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
                  <span className={`${s.colLabel} ${s.colFacility} tnum`} data-col="facility">
                    {facilityColumnLabel(visible.length, groups.eligible.length)}
                  </span>
                  <span className={s.colLabel} data-col="why">
                    {WHY_IT_FITS}
                  </span>
                  <span className={s.colLabel} data-col="route">
                    {CONTACT_ROUTE}
                  </span>
                  <span className={s.colLabel} data-col="details" aria-hidden="true" />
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
                      listProvenance={data.provenance}
                      now={now}
                    />
                  ))}
                </ul>
              </div>
              {visible.length === 0 ? (
                <EmptyState
                  action={
                    <button type="button" className="btn btn-sm" onClick={() => setFilters(EMPTY_FILTERS)}>
                      {CLEAR_FILTERS}
                    </button>
                  }
                >
                  No matches for these filters.
                  {sel.hidden.length ? ` ${hiddenSelectionText(sel.hidden.length)}.` : ""}
                </EmptyState>
              ) : null}
            </>
          ) : null}

          {!reviewOnly ? heldSection : null}

          {groups.blocked.length ? (
            <section id="not-eligible" className={s.group} aria-labelledby="not-eligible-h">
              <h2 id="not-eligible-h" className={s.groupTitle}>
                <ShieldBan size={ICON_LG} aria-hidden />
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
                      listProvenance={data.provenance}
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
              <summary>Removed by validation ({groups.removed.length})</summary>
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
              <summary>Rejected by a rep ({groups.rejected.length})</summary>
              <p className={s.groupNote}>Kept for the record, not counted: a rep rejected these matches or their sites. Their sources, notes and history are kept.</p>
              <ul className={s.removedList}>
                {groups.rejected.map((r) => (
                  <RemovedRow key={r.id} r={r} searchId={data.id} linked={groups.linkedOn.get(r.facility.id)} />
                ))}
              </ul>
            </details>
          ) : null}

          {selected.size > 0 || addResult ? (
            <div className={s.selectionBar} role="region" aria-label="Selection" ref={selectionBarRef} data-field="selection-bar" onKeyDown={onBarKey}>
              {selected.size > 0 ? (
                <>
                  {/* The selected names, Remove and Clear selection, behind the "{n} selected" toggle. */}
                  <div id="selection-panel" className={s.selectionPanel} hidden={!selectionOpen} data-field="selection-panel">
                    <ul className={s.selectionList} aria-label={SELECTED_FACILITIES}>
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
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSelected(new Set())}>
                      {CLEAR_SELECTION}
                    </button>
                  </div>
                  <div className={s.selectionLine}>
                    <button
                      ref={selectionToggle}
                      type="button"
                      className={`btn btn-ghost btn-sm ${s.selectionToggle}`}
                      aria-expanded={selectionOpen}
                      aria-controls="selection-panel"
                      data-action="selection-toggle"
                      onClick={() => setSelectionOpen((v) => !v)}
                    >
                      <span className="tnum">{selectedCountLabel(selected.size)}</span>
                      <ChevronDown size={ICON} aria-hidden className={s.helpChevron} />
                    </button>
                    {sel.hidden.length ? (
                      <span className={s.hiddenNote} data-field="hidden-selection">
                        · {hiddenByFiltersLabel(sel.hidden.length)}
                        {onRevealSelected ? (
                          <>
                            {" "}
                            <button type="button" className="text-button" onClick={() => onRevealSelected(true)}>
                              {SHOW_HIDDEN}
                            </button>
                          </>
                        ) : null}
                      </span>
                    ) : null}
                    <span className={s.barActions}>
                      {/* The add result (added / already there / held for review, Open call queue) is shown once, below. */}
                      <AddToCampaign
                        facilityIds={[...selected]}
                        fromSearchId={data.id}
                        suggestedName={data.name}
                        trigger="compact"
                        size="sm"
                        onAdded={onAdded}
                        resultPlacement="none"
                      />
                    </span>
                  </div>
                </>
              ) : null}
              {/* What the server actually did: added / already there / held for review (with each reason) / same-site
                  records counted once, and Open call queue for that campaign. */}
              {addResult ? <AddResultNote result={addResult} onDismiss={onDismissAddResult} /> : null}
            </div>
          ) : null}
        </>
      ) : null}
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
  const [from, setFrom] = useState<"calls" | null>(null);
  const restored = useRef(false);
  const pendingScroll = useRef<number | null>(null);
  /** Set when the rep opens a facility; the persist effect keeps it so the re-render from setLast doesn't drop it. */
  const leaveScroll = useRef<number | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [addResult, setAddResult] = useState<AddMembersResponse | null>(null);

  const runActive = !!data?.run && isRunActive(data.run);
  useEffect(() => setPoll(runActive), [runActive]);

  // ?from=calls: the back link returns to Calls (B10). Read once from the URL; the page stays read-only on load.
  useEffect(() => {
    setFrom(new URLSearchParams(window.location.search).get("from") === "calls" ? "calls" : null);
  }, []);

  // Restore filters/selection when the rep comes back from a facility (per tab, per search).
  useEffect(() => {
    const st = readStored(id);
    if (st) {
      setFilters(st.filters);
      setSelected(new Set(st.selected));
      setLast(st.last);
      pendingScroll.current = st.scrollY ?? null;
    }
    restored.current = true;
  }, [id]);
  // Back from a facility: once the list has rendered (with the restored filters), return to where the rep was. A hash
  // target (#needs-review …) wins. The saved position is used once: the persist effect stores only `leaveScroll`.
  const listReady = !!data;
  useEffect(() => {
    if (!listReady || pendingScroll.current == null) return;
    const y = pendingScroll.current;
    if (window.location.hash) {
      pendingScroll.current = null;
      return;
    }
    // Two frames: the restored filters and the rows commit and lay out first. Cleared inside, so a re-run is a no-op.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (pendingScroll.current !== y) return;
        pendingScroll.current = null;
        window.scrollTo(0, y);
      }),
    );
  }, [listReady]);
  useEffect(() => {
    if (!restored.current) return;
    writeStored(id, { filters, selected: [...selected], last, scrollY: leaveScroll.current });
  }, [id, filters, selected, last]);

  // #needs-review, #sources-needing-name, #edit-search, #removed-by-validation: open, scroll below the header, focus.
  useHashTarget(!!data);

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
    leaveScroll.current = Math.round(window.scrollY);
    setLast(fid);
    writeStored(id, { filters, selected: [...selected], last: fid, scrollY: leaveScroll.current });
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
    const backHref = from === "calls" ? "/calls" : "/research";
    return (
      <main className="app-main">
        <Link href={backHref} className={s.back}>
          <ArrowLeft size={ICON} aria-hidden />
          {from === "calls" ? BACK_TO_CALLS : BACK_TO_RESEARCH}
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
      from={from}
    />
  );
}
