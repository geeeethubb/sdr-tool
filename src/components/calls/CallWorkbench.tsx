"use client";
/**
 * Daily calling surface: queue on the left, the selected facility's call brief on the right, the outcome
 * form beside the call context. URL state: ?campaign= (scope, /calls only) and ?f= (selected facility), so
 * reload and back keep the selection. Phone layout is list → brief → outcome with the list scroll restored.
 * When the queue is entirely empty, one Calls start (CallsStart) spans the page instead of the two columns, with its
 * one action derived from GET /api/calls/start (fetched only then; read-only, it never adds or dials).
 */
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { CallsStartView, CampaignSummary, QueueItem, QueueView, ReorderRequest, SaveCallResponse, SkipRequest, StartBlockRequest } from "@/lib/api-types";
import { api, ApiClientError, useApi } from "@/lib/client/api";
import { ErrorNotice, Spinner, useToast } from "@/components/ui";
import { NotInQueuePanel, QueueEmptyState, QueuePanel } from "./QueuePanel";
import { CallsStart } from "./CallsStart";
import { callsStartModel, queueForScope, queueIsEntirelyEmpty, type CallsStartModel } from "./start";
import { FacilityBriefPanel } from "./FacilityBriefPanel";
import { hasStoredDraft } from "./OutcomeForm";
import { QUEUE_CHIPS, chipCounts, groupQueue, listSelectionId, moveInOrder, queueEmptyState, queueNow, resolveSelection, type QueueChip, type QueueEmpty } from "./queue";
import { savedToast, type OutcomeDraft } from "./outcome";
import { MOBILE_QUERY, sessionGet, sessionSet, updateSearch, useMediaQuery } from "./browser";
import s from "./calls.module.css";

interface Props {
  /** Fixed campaign scope (campaign page); null = Calls tab with a scope select. */
  campaignId: string | null;
  title?: ReactNode;
  /** Extra controls on the title row (campaign page: Calls / Members toggle). */
  headerSlot?: ReactNode;
  /** Small navigation above the title (campaign page: back to Campaigns). */
  kicker?: ReactNode;
  /** Members in the fixed campaign (campaign page), so an empty campaign reads differently from a cleared queue. */
  memberCount?: number | null;
}

/** useSearchParams needs a Suspense boundary; pages can render this directly. */
export function CallWorkbench(props: Props) {
  return (
    <Suspense fallback={<Spinner label="Loading queue" />}>
      <Workbench {...props} />
    </Suspense>
  );
}

function asErr(e: unknown): ApiClientError {
  return e instanceof ApiClientError ? e : new ApiClientError(e instanceof Error ? e.message : String(e), 0);
}

function Workbench({ campaignId, title = "Calls", headerSlot, kicker, memberCount }: Props) {
  const sp = useSearchParams();
  const pathname = usePathname() ?? "/calls";
  const selectedParam = sp.get("f") || null;
  const scopeParam = campaignId === null ? sp.get("campaign") || null : null;
  const scopeId = campaignId ?? scopeParam;
  const isMobile = useMediaQuery(MOBILE_QUERY);

  // The queue is stored with the scope it was loaded for, so a scope switch never shows the previous scope's items.
  const [loaded, setLoaded] = useState<{ scopeId: string | null; queue: QueueView } | null>(null);
  const queue = queueForScope(loaded, scopeId);
  const scopeRef = useRef(scopeId);
  scopeRef.current = scopeId;
  const setQueue = useCallback((q: QueueView | null) => setLoaded(q ? { scopeId: scopeRef.current, queue: q } : null), []);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [chip, setChip] = useState<QueueChip>("all");
  const [formFor, setFormFor] = useState<{ id: string; focus: boolean } | null>(null);
  const [toast, notify] = useToast();
  const seq = useRef(0);
  const pushed = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);

  // Campaign pages load the list too: a worked-through campaign offers another one (Calls start, case 2).
  const campaigns = useApi<CampaignSummary[]>("/api/campaigns");

  /* ---------------- queue loading ---------------- */

  const startBlock = useCallback(async () => {
    const my = ++seq.current;
    setLoadError(null);
    try {
      const body: StartBlockRequest = { campaignId: scopeId };
      const q = await api<QueueView>("/api/queue/block", { method: "POST", json: body });
      if (my === seq.current) setLoaded({ scopeId, queue: q });
    } catch (e) {
      if (my === seq.current) setLoadError(asErr(e));
    }
  }, [scopeId]);

  useEffect(() => {
    setLoaded(null);
    void startBlock();
  }, [startBlock]);

  /** Mutations always win over refreshes that were in flight when they started. */
  const applyQueue = useCallback(
    (q: QueueView) => {
      seq.current++;
      setQueue(q);
    },
    [setQueue],
  );

  // Keep the queue fresh when the rep comes back from the dialer and as callbacks come due.
  const refresh = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    const my = ++seq.current;
    try {
      const q = await api<QueueView>(`/api/queue${scopeId ? `?campaignId=${encodeURIComponent(scopeId)}` : ""}`);
      if (my !== seq.current) return;
      if (!q.block) void startBlock();
      else setLoaded({ scopeId, queue: q });
    } catch {
      /* keep the queue we have; the next refresh or action will retry */
    }
  }, [scopeId, startBlock]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    const t = setInterval(() => void refresh(), 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(t);
    };
  }, [refresh]);

  /* ---------------- selection ---------------- */

  const { item: selected, missing } = resolveSelection(queue, selectedParam, !isMobile);
  // Phone: the facility the rep last opened stays marked in the list after Back (state from the previous render).
  const [lastViewed, setLastViewed] = useState<string | null>(selectedParam);
  if (selectedParam && selectedParam !== lastViewed) setLastViewed(selectedParam);

  // Desktop: pin the shown item in the URL so a refresh never swaps the brief mid-call and reload keeps it.
  useEffect(() => {
    if (!queue || isMobile || selectedParam) return;
    if (queue.current) updateSearch({ f: queue.current.facilityId }, "replace");
  }, [queue, isMobile, selectedParam]);

  useEffect(() => {
    if (!selectedParam) pushed.current = false;
  }, [selectedParam]);

  const scrollKey = `sdr:calls-scroll:${pathname}`;

  const select = useCallback(
    (item: QueueItem) => {
      if (isMobile) {
        sessionSet(scrollKey, window.scrollY);
        // The tapped row is about to be hidden with the list: land on the brief heading instead of <body>.
        focusHeading.current = true;
        updateSearch({ f: item.facilityId }, "push");
        pushed.current = true;
      } else {
        updateSearch({ f: item.facilityId }, "replace");
      }
    },
    [isMobile, scrollKey],
  );

  const goToList = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else {
      updateSearch({ f: null }, "replace");
    }
  }, []);

  /** After a save or skip: show the next call once (or the list / empty state when the queue is clear). */
  const advanceTo = useCallback(
    (next: QueueItem | null) => {
      focusHeading.current = true;
      if (next) updateSearch({ f: next.facilityId }, "replace");
      else if (isMobile) goToList();
      else updateSearch({ f: null }, "replace");
    },
    [isMobile, goToList],
  );

  // Phone layout: brief opens at the top; returning to the list restores where the rep was.
  const prevSelected = useRef<string | null>(selectedParam);
  useLayoutEffect(() => {
    const prev = prevSelected.current;
    prevSelected.current = selectedParam;
    if (!isMobile || prev === selectedParam) return;
    if (selectedParam) {
      window.scrollTo(0, 0);
    } else if (prev) {
      const y = sessionGet<number>(scrollKey);
      if (typeof y === "number") {
        window.scrollTo(0, y);
        requestAnimationFrame(() => window.scrollTo(0, y));
      }
      // The Queue button just disappeared with the brief: return focus to the row the rep came from.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-row="${CSS.escape(prev)}"] a[data-qrow]`)?.focus({ preventScroll: true }),
      );
    }
  }, [isMobile, selectedParam, scrollKey]);

  // Move focus to the new brief after Save & next / Skip so screen readers land on it.
  useEffect(() => {
    if (!focusHeading.current || !selected) return;
    focusHeading.current = false;
    headingRef.current?.focus({ preventScroll: true });
  }, [selected]);

  /* ---------------- actions ---------------- */

  const skip = useCallback(
    async (item: QueueItem, undo = false) => {
      const block = queue?.block;
      if (!block) return;
      setBusyId(item.facilityId);
      setActionError(null);
      try {
        const body: SkipRequest = { facilityId: item.facilityId, undo };
        const q = await api<QueueView>(`/api/queue/block/${encodeURIComponent(block.id)}/skip`, { method: "POST", json: body });
        applyQueue(q);
        if (!undo && item.facilityId === selected?.facilityId) {
          setFormFor(null);
          window.scrollTo(0, 0);
          advanceTo(q.current);
        }
      } catch (e) {
        setActionError(`${undo ? "Could not return it to the queue" : "Skip failed"}: ${asErr(e).message}`);
      } finally {
        setBusyId(null);
      }
    },
    [queue?.block, selected?.facilityId, applyQueue, advanceTo],
  );

  const move = useCallback(
    async (item: QueueItem, delta: number | "top") => {
      const block = queue?.block;
      if (!block || !queue) return;
      const order = moveInOrder(
        groupQueue(queue.items).pending.map((i) => i.facilityId),
        item.facilityId,
        delta,
      );
      if (!order) return;
      setBusyId(item.facilityId);
      setActionError(null);
      try {
        const body: ReorderRequest = { facilityIds: order };
        const q = await api<QueueView>(`/api/queue/block/${encodeURIComponent(block.id)}/reorder`, { method: "POST", json: body });
        applyQueue(q);
        requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>(`[data-row="${CSS.escape(item.facilityId)}"] [data-menu-trigger]`);
          el?.focus();
        });
      } catch (e) {
        setActionError(`Move failed: ${asErr(e).message}`);
      } finally {
        setBusyId(null);
      }
    },
    [queue, applyQueue],
  );

  const onSaved = useCallback(
    (res: SaveCallResponse, draft: OutcomeDraft) => {
      applyQueue(res.queue);
      setFormFor(null);
      notify(savedToast(res, draft));
      window.scrollTo(0, 0);
      advanceTo(res.queue.current);
    },
    [applyQueue, notify, advanceTo],
  );

  /* ---------------- render ---------------- */

  const counts = useMemo(() => chipCounts(queue?.items ?? [], queue?.excluded), [queue?.items, queue?.excluded]);
  // Day words for callbacks use the server's clock for this queue, so they match its own labels.
  const now = queueNow(queue);
  const hrefFor = useCallback(
    (facilityId: string) => {
      const q = new URLSearchParams(sp.toString());
      q.set("f", facilityId);
      return `${pathname}?${q.toString()}`;
    },
    [sp, pathname],
  );

  const formOpen = !!selected && (formFor?.id === selected.facilityId || hasStoredDraft(selected.facilityId));
  const view = isMobile && selectedParam ? "brief" : "list";
  const scopeOptions = (campaigns.data ?? []).filter((c) => c.status === "active" || c.id === scopeId);
  const scopeKnown = !scopeId || scopeOptions.some((c) => c.id === scopeId);
  const nextItem = queue?.current && queue.current.facilityId !== selected?.facilityId ? queue.current : null;
  const scopedSummary = scopeId ? (campaigns.data?.find((c) => c.id === scopeId) ?? null) : null;
  const scopedMembers = memberCount ?? scopedSummary?.memberCount ?? null;
  const empty = queue
    ? queueEmptyState({
        queue,
        chip,
        campaignId: scopeId,
        memberCount: scopedMembers,
        campaignCount: campaigns.data ? campaigns.data.length : null,
        now,
      })
    : null;

  // Calls start: fetched only when nothing is pending (an entirely empty queue, or a worked-through campaign).
  const entirelyEmpty = !!queue && queueIsEntirelyEmpty(queue);
  const nothingPending = !!queue && groupQueue(queue.items).pending.length === 0;
  const start = useApi<CallsStartView>(nothingPending ? "/api/calls/start" : null);
  const startReady = !!campaigns.data && (!!start.data || !!start.error);
  const startModel =
    queue && startReady
      ? callsStartModel({
          queue,
          chip,
          scopeId,
          scopeName: queue.scope.campaignName ?? scopedSummary?.name ?? null,
          memberCount: scopedMembers,
          campaigns: campaigns.data,
          start: start.data ?? null,
          detail: empty?.detail ?? null,
        })
      : null;
  // A worked-through campaign: callbacks due elsewhere, or another campaign to call (cases 1–2), replace the brief
  // column's empty state.
  const finishedStart = !entirelyEmpty && startModel && (startModel.state === "callbacks_due" || startModel.state === "campaign_finished") ? startModel : null;
  // Scope select and chips only when a campaign exists or the queue has anything (K13).
  const showControls = (campaigns.data?.length ?? 0) > 0 || (!!queue && !entirelyEmpty);

  return (
    <div className={s.wb} data-view={view}>
      <div className={s.head}>
        {kicker}
        <div className={s.titleRow}>
          <h1>{title}</h1>
          {headerSlot}
        </div>
        {showControls ? (
        <div className={s.controls}>
          {campaignId === null ? (
            <>
              <label htmlFor="calls-scope" className="sr-only">
                Campaign
              </label>
              <select
                id="calls-scope"
                className={`select ${s.scope}`}
                value={scopeId ?? ""}
                onChange={(e) => updateSearch({ campaign: e.target.value || null, f: null }, "replace")}
              >
                <option value="">All campaigns</option>
                {!scopeKnown && scopeId ? <option value={scopeId}>{queue?.scope.campaignName ?? "Selected campaign"}</option> : null}
                {scopeOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <div className="chips" role="group" aria-label="Filter queue">
            {QUEUE_CHIPS.map((c) => (
              <button key={c.id} type="button" className="chip" aria-pressed={chip === c.id} onClick={() => setChip(c.id)}>
                {/* The space keeps the accessible name "Callbacks due 2" (not "Callbacks due2"). */}
                {c.label} <span className="count">{queue ? counts[c.id] : "–"}</span>
              </button>
            ))}
          </div>
        </div>
        ) : null}
      </div>

      {loadError ? (
        <div className="stack">
          <ErrorNotice error={loadError.status === 404 ? "Campaign not found." : loadError.message} onRetry={() => void startBlock()} />
          {loadError.status === 404 && campaignId === null && scopeParam ? (
            <div>
              <button type="button" className="btn" onClick={() => updateSearch({ campaign: null, f: null }, "replace")}>
                All campaigns
              </button>
            </div>
          ) : null}
        </div>
      ) : entirelyEmpty ? (
        <EntirelyEmpty model={startModel} ready={startReady} fallback={empty} onShowAll={() => setChip("all")} />
      ) : (
        <div className={s.grid}>
          <section className={s.queueCol} aria-label="Queue">
            {actionError ? (
              <div style={{ padding: 8 }}>
                <ErrorNotice error={actionError} />
              </div>
            ) : null}
            {queue ? (
              <QueuePanel
                queue={queue}
                chip={chip}
                selectedId={listSelectionId(selected?.facilityId ?? null, lastViewed, isMobile)}
                busyId={busyId}
                autoScroll={!isMobile}
                showEmptyAction={isMobile}
                empty={empty}
                emptySlot={finishedStart ? <CallsStart model={finishedStart} onShowAll={() => setChip("all")} /> : null}
                now={now}
                onShowAll={() => setChip("all")}
                hrefFor={hrefFor}
                onSelect={select}
                onSkip={(it, undo) => void skip(it, undo)}
                onMove={(it, d) => void move(it, d)}
              />
            ) : (
              <div className={s.loading}>
                <Spinner label="Loading queue" />
              </div>
            )}
          </section>

          <section className={s.briefCol} aria-label="Selected facility">
            {!queue ? null : selected ? (
              <FacilityBriefPanel
                key={selected.facilityId}
                item={selected}
                blockId={queue.block?.id ?? null}
                campaignId={scopeId}
                formOpen={formOpen}
                formAutoFocus={!!formFor?.focus}
                busy={busyId === selected.facilityId}
                headingRef={headingRef}
                onOpenForm={(focus) => setFormFor({ id: selected.facilityId, focus })}
                onCloseForm={() => setFormFor(null)}
                onSaved={onSaved}
                onSkip={() => void skip(selected)}
                onUndoSkip={() => void skip(selected, true)}
                onNext={nextItem ? () => advanceTo(nextItem) : null}
                onBack={isMobile ? goToList : null}
                notify={notify}
                helpFrom={hrefFor(selected.facilityId)}
                now={now}
              />
            ) : missing ? (
              <NotInQueuePanel
                queue={queue}
                facilityId={selectedParam}
                onBack={isMobile ? goToList : null}
                onNext={queue.current ? () => advanceTo(queue.current) : null}
              />
            ) : finishedStart ? (
              <div className={s.briefStart}>
                <CallsStart model={finishedStart} onShowAll={() => setChip("all")} />
              </div>
            ) : empty ? (
              <div className="panel" data-empty-state="">
                <QueueEmptyState empty={empty} onShowAll={() => setChip("all")} />
              </div>
            ) : null}
          </section>
        </div>
      )}
      {toast}
    </div>
  );
}

/**
 * The queue has nothing at all: one Calls start spanning the page, aligned with the h1. Nothing renders until
 * /api/campaigns and /api/calls/start have answered (no flicker from "Queue clear" to the start state); if the start
 * view is unavailable, the queue's own empty state shows in the same composition.
 */
function EntirelyEmpty({
  model,
  ready,
  fallback,
  onShowAll,
}: {
  model: CallsStartModel | null;
  ready: boolean;
  fallback: QueueEmpty | null;
  onShowAll: () => void;
}) {
  if (!ready) {
    return (
      <div className={s.loading}>
        <Spinner label="Loading" />
      </div>
    );
  }
  if (model) return <CallsStart model={model} onShowAll={onShowAll} />;
  if (!fallback) return null;
  return <QueueEmptyState empty={fallback} onShowAll={onShowAll} page />;
}
