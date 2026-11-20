"use client";
/**
 * Queue column: YC-directory style rows (company, city, the one reason it is up next — same field, same
 * position), skip / reorder per row, collapsed Skipped and Done groups, then what is kept out of the queue
 * (upcoming callbacks, facilities held for review, facilities that need a number, Formic customers).
 * The server orders the queue: due callbacks first, then referrals, then new research-backed prospects.
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import {
  ArrowUp,
  ArrowDown,
  ArrowUpToLine,
  CalendarClock,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Clock,
  FlaskConical,
  Phone,
  RotateCcw,
  SkipForward,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import type { QueueItem, QueueView } from "@/lib/api-types";
import type { QueueBucket } from "@/lib/types";
import { EmptyState } from "@/components/ui";
import { CRM_LABEL, FACILITY_REVIEW_LABEL, NEEDS_NUMBER_LABEL, PROVENANCE_LABEL, UPCOMING_CALLBACK, UPCOMING_CALLBACKS_GROUP, referredByLabel, startWithCallbackLabel } from "@/lib/client/vocabulary";
import { fmtShortDate } from "@/lib/client/format";
import { ICON } from "@/components/ui/icons";
import { QUEUE_CHIPS, dueCallbacksNeedingNumber, groupQueue, matchesChip, notInQueueState, outcomeLabel, placeLabel, queueNow, type QueueChip, type QueueEmpty } from "./queue";
import { fmtCallbackWhen } from "./outcome";
import { isModifiedClick } from "./browser";
import { RowMenu } from "./RowMenu";
import s from "./calls.module.css";

export const BUCKET: Record<QueueBucket, { icon: LucideIcon; label: string }> = {
  due_callback: { icon: Clock, label: "Callback due" },
  warm: { icon: UserPlus, label: "Referral" },
  prospect: { icon: Phone, label: "Prospect" },
};

interface Props {
  queue: QueueView;
  chip: QueueChip;
  selectedId: string | null;
  busyId: string | null;
  autoScroll: boolean;
  /** Phone layout shows the useful remaining action here (the brief column is hidden in list view). */
  showEmptyAction: boolean;
  /** Empty state for the current filter (queueEmptyState); defaults to the chip's short text. */
  empty?: QueueEmpty | null;
  /** Clears the chip filter ("Show all" in a filtered empty state). */
  onShowAll?: () => void;
  /** Phone: replaces the list's empty message (a worked-through campaign's Calls start). */
  emptySlot?: ReactNode;
  /** The queue's clock, for the callback start button's day words. */
  now?: Date;
  hrefFor: (facilityId: string) => string;
  onSelect: (item: QueueItem) => void;
  onSkip: (item: QueueItem, undo?: boolean) => void;
  onMove: (item: QueueItem, delta: number | "top") => void;
}

export function QueuePanel({ queue, chip, selectedId, busyId, autoScroll, showEmptyAction, empty, onShowAll, emptySlot, now, hrefFor, onSelect, onSkip, onMove }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupQueue(queue.items), [queue.items]);
  const position = useMemo(() => new Map(groups.pending.map((it, i) => [it.facilityId, i + 1])), [groups.pending]);
  const pending = groups.pending.filter((i) => matchesChip(i, chip));
  const skipped = groups.skipped.filter((i) => matchesChip(i, chip));
  const done = groups.done.filter((i) => matchesChip(i, chip));
  const selectedGroup = groups.skipped.some((i) => i.facilityId === selectedId)
    ? "skipped"
    : groups.done.some((i) => i.facilityId === selectedId)
      ? "done"
      : "pending";

  // Keep the selected row visible when its brief opens (desktop: the queue column scrolls on its own).
  useEffect(() => {
    if (!autoScroll || !selectedId) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-row="${cssEscape(selectedId)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [autoScroll, selectedId, queue.generatedAt]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const target = e.target as HTMLElement;
    if (!target.matches("[data-qrow]")) return;
    const links = Array.from(rootRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-qrow]") ?? []).filter((a) => a.offsetParent !== null);
    const i = links.indexOf(target as HTMLAnchorElement);
    if (i < 0) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : e.key === "ArrowDown" ? Math.min(links.length - 1, i + 1) : Math.max(0, i - 1);
    links[next]?.focus();
  };

  // A filter that hides pending calls explains itself here at every width. Otherwise the full empty state shows
  // once: here on phone (the brief column is hidden), in the brief column on desktop.
  const filtered = chip !== "all" && groups.pending.length > 0;
  const fallback: QueueEmpty = {
    title: QUEUE_CHIPS.find((c) => c.id === chip)?.empty ?? "Nothing here",
    detail: null,
    action: chip !== "all" && onShowAll ? { label: "Show all", showAll: true } : null,
  };
  const shownEmpty: QueueEmpty = filtered || showEmptyAction ? (empty ?? fallback) : { title: "Nothing to call", detail: null, action: null };

  // Phone list: when the first call is a due callback, one button starts with it (K11).
  const first = pending[0] ?? null;
  const dueFirst = showEmptyAction && chip === "all" && first?.bucket === "due_callback" && first.dueFollowUp ? first : null;
  const clock = now ?? queueNow(queue);

  return (
    <div ref={rootRef} className={s.queue} onKeyDown={onKeyDown}>
      {dueFirst ? (
        <div className={s.startCallback}>
          <a
            href={hrefFor(dueFirst.facilityId)}
            className="btn btn-primary"
            data-action="start-with-callback"
            onClick={(e) => {
              if (isModifiedClick(e)) return;
              e.preventDefault();
              onSelect(dueFirst);
            }}
          >
            {startWithCallbackLabel(
              fmtCallbackWhen(dueFirst.dueFollowUp!.dueAt, dueFirst.dueFollowUp!.dueTimezone, clock),
              dueFirst.contact.name || dueFirst.facilityName || dueFirst.operatorName || "Unnamed facility",
            )}
          </a>
        </div>
      ) : null}
      {pending.length ? (
        <ol className={s.qlist} aria-label="To call">
          {pending.map((it) => (
            <Row
              key={it.facilityId}
              item={it}
              pos={position.get(it.facilityId) ?? null}
              selected={it.facilityId === selectedId}
              busy={busyId === it.facilityId}
              href={hrefFor(it.facilityId)}
              onSelect={onSelect}
              actions={
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={`Skip ${it.facilityName}`}
                    title="Skip"
                    disabled={busyId === it.facilityId || !queue.block}
                    onClick={() => onSkip(it)}
                  >
                    <SkipForward size={16} aria-hidden />
                  </button>
                  <RowMenu
                    label={`Move ${it.facilityName}`}
                    disabled={busyId === it.facilityId || !queue.block || groups.pending.length < 2}
                    items={[
                      { label: "Move up", icon: ArrowUp, onSelect: () => onMove(it, -1), disabled: position.get(it.facilityId) === 1 },
                      {
                        label: "Move down",
                        icon: ArrowDown,
                        onSelect: () => onMove(it, 1),
                        disabled: position.get(it.facilityId) === groups.pending.length,
                      },
                      { label: "Move to top", icon: ArrowUpToLine, onSelect: () => onMove(it, "top"), disabled: position.get(it.facilityId) === 1 },
                    ]}
                  />
                </>
              }
            />
          ))}
        </ol>
      ) : (
        <div className={s.qempty}>
          {showEmptyAction && emptySlot && !filtered ? emptySlot : <QueueEmptyState empty={shownEmpty} onShowAll={onShowAll} small />}
        </div>
      )}

      {skipped.length ? (
        <details className={s.group} open={selectedGroup === "skipped" || undefined}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            Skipped <span className="tnum">({skipped.length})</span>
          </summary>
          <ol className={s.qlist} aria-label="Skipped">
            {skipped.map((it) => (
              <Row
                key={it.facilityId}
                item={it}
                pos={null}
                selected={it.facilityId === selectedId}
                busy={busyId === it.facilityId}
                href={hrefFor(it.facilityId)}
                onSelect={onSelect}
                note={
                  <>
                    <SkipForward size={ICON} aria-hidden /> Skipped
                  </>
                }
                actions={
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={`Return ${it.facilityName} to queue`}
                    title="Return to queue"
                    disabled={busyId === it.facilityId || !queue.block}
                    onClick={() => onSkip(it, true)}
                  >
                    <RotateCcw size={16} aria-hidden />
                  </button>
                }
              />
            ))}
          </ol>
        </details>
      ) : null}

      {done.length ? (
        <details className={s.group} open={selectedGroup === "done" || undefined}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            Done <span className="tnum">({done.length})</span>
          </summary>
          <ol className={s.qlist} aria-label="Done">
            {done.map((it) => (
              <Row
                key={it.facilityId}
                item={it}
                pos={null}
                selected={it.facilityId === selectedId}
                busy={false}
                href={hrefFor(it.facilityId)}
                onSelect={onSelect}
                note={
                  <>
                    <CircleCheck size={ICON} aria-hidden /> Logged{it.lastTouch ? ` · ${outcomeLabel(it.lastTouch.outcome)}` : ""}
                  </>
                }
              />
            ))}
          </ol>
        </details>
      ) : null}

      <Excluded excluded={queue.excluded} now={queueNow(queue)} />
    </div>
  );
}

function Row({
  item,
  pos,
  selected,
  busy,
  href,
  onSelect,
  note,
  actions,
}: {
  item: QueueItem;
  pos: number | null;
  selected: boolean;
  busy: boolean;
  href: string;
  onSelect: (item: QueueItem) => void;
  note?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const b = BUCKET[item.bucket];
  const place = placeLabel(item.city, item.state);
  const name = item.facilityName || item.operatorName || "Unnamed facility";
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (isModifiedClick(e)) return;
    e.preventDefault();
    onSelect(item);
  };
  return (
    <li className={s.qrow} data-selected={selected || undefined} data-row={item.facilityId} aria-busy={busy || undefined}>
      <span className={s.qpos} aria-hidden>
        {pos ?? ""}
      </span>
      <a href={href} className={s.qmain} data-qrow="" aria-current={selected ? "true" : undefined} onClick={onClick}>
        <span className={s.qname}>{name}</span>
        <span className={s.qcity}>
          {place ? <span>{place}</span> : <span className="faint">City ?</span>}
          {item.provenance === "fixture" ? (
            <span className={s.tag}>
              <FlaskConical size={ICON} aria-hidden /> {PROVENANCE_LABEL.fixture}
            </span>
          ) : null}
        </span>
        <span className={s.qreason}>
          {note ?? (
            <>
              <b.icon size={ICON} aria-hidden />
              <span className="sr-only">{b.label}: </span>
              <span>{item.shortReason}</span>
            </>
          )}
        </span>
      </a>
      {actions ? <div className={s.qactions}>{actions}</div> : <span />}
    </li>
  );
}

/**
 * One message and one next action (queueEmptyState). Used in the queue column and the brief column; `page` renders it
 * as the page-level composition (heading at the h1's x) when the queue has nothing at all and no start view loaded.
 */
export function QueueEmptyState({ empty, onShowAll, small, page }: { empty: QueueEmpty; onShowAll?: () => void; small?: boolean; page?: boolean }) {
  const a = empty.action;
  let action: React.ReactNode = undefined;
  const cls = page ? "btn btn-primary" : `btn ${small ? "btn-sm" : ""}`;
  if (a && "href" in a) {
    action = (
      <Link href={a.href} className={cls}>
        {a.label}
      </Link>
    );
  } else if (a && onShowAll) {
    action = (
      <button type="button" className={cls} onClick={onShowAll}>
        {a.label}
      </button>
    );
  }
  if (page) {
    return (
      <EmptyState title={empty.title} action={action} state="queue">
        {empty.detail}
      </EmptyState>
    );
  }
  return (
    <EmptyState action={action}>
      <span className="empty-title">{empty.title}</span>
      {empty.detail ? (
        <>
          <br />
          <span className="small">{empty.detail}</span>
        </>
      ) : null}
    </EmptyState>
  );
}

const NEEDS_REVIEW = FACILITY_REVIEW_LABEL.needs_review;

/**
 * The selected facility (from the URL, a brief or a link) is not in this queue: say why, from what the server kept
 * out (a due callback with no working number, no number, held for review, a scheduled callback, a Formic customer),
 * with the one action that resolves it. Unknown reasons keep Open facility and Next call.
 */
export function NotInQueuePanel({
  queue,
  facilityId,
  onBack,
  onNext,
}: {
  queue: Pick<QueueView, "excluded" | "generatedAt">;
  facilityId: string | null;
  onBack?: (() => void) | null;
  onNext?: (() => void) | null;
}) {
  const now = queueNow(queue);
  const why = facilityId ? notInQueueState(queue.excluded, facilityId, (dueAt, tz) => fmtCallbackWhen(dueAt, tz, now)) : null;
  return (
    <div className="panel panel-pad stack" data-not-in-queue="">
      {onBack ? (
        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
            Back to queue
          </button>
        </div>
      ) : null}
      <p className="strong">Not in this queue</p>
      {why ? <p>{why.reason}</p> : null}
      <div className="inline">
        {why ? (
          <Link href={why.action.href} className="btn btn-primary">
            {why.action.label}
          </Link>
        ) : (
          <>
            {facilityId ? (
              <Link href={`/facilities/${facilityId}`} className="btn">
                Open facility
              </Link>
            ) : null}
            {onNext ? (
              <button type="button" className="btn btn-primary" onClick={onNext}>
                Next call
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/** What the server kept out of the queue, each with a link to the facility record. */
export function Excluded({ excluded, now = new Date() }: { excluded: QueueView["excluded"]; now?: Date }) {
  const when = (dueAt: string, tz: string) => fmtCallbackWhen(dueAt, tz, now);
  // A due callback waiting for a working number is opened by default, so it is seen next to the Callbacks due count.
  const heldDue = dueCallbacksNeedingNumber(excluded).length > 0;
  const counts: string[] = [];
  if (excluded.closed) counts.push(`Closed ${excluded.closed}`);
  if (excluded.dnc) counts.push(`Do not contact ${excluded.dnc}`);
  const needsReview = excluded.needsReview ?? [];
  const any = excluded.futureCallbacks.length || needsReview.length || excluded.needsContactRoute.length || excluded.customers.length || counts.length;
  if (!any) return null;
  return (
    <section className={s.excluded} aria-label="Not in the queue">
      {excluded.futureCallbacks.length ? (
        <details className={s.group}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            {UPCOMING_CALLBACKS_GROUP} <span className="tnum">({excluded.futureCallbacks.length})</span>
          </summary>
          <ul className={s.exList}>
            {excluded.futureCallbacks.map((fu) => (
              <li key={fu.id} data-field="upcoming-callback">
                <span className={s.exWhen}>
                  <CalendarClock size={ICON} aria-hidden />
                  <span className="sr-only">{UPCOMING_CALLBACK}: </span>
                  <time className="tnum" dateTime={fu.dueAt}>
                    {when(fu.dueAt, fu.dueTimezone)}
                  </time>
                  {fu.windowNote ? <span className="faint">· {fu.windowNote}</span> : null}
                </span>
                <Link href={`/facilities/${fu.facilityId}`} className={s.exName}>
                  {fu.facilityName}
                </Link>
                <span className="muted">{upcomingWho(fu)}</span>
                {fu.priorNotes ? <span className={s.exNote1}>{fu.priorNotes}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {needsReview.length ? (
        <details className={s.group} data-excluded="needs-review">
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            <CircleHelp size={ICON} aria-hidden />
            {NEEDS_REVIEW} <span className="tnum">({needsReview.length})</span>
          </summary>
          <p className={s.exNote}>
            Held out of new calls until someone confirms the site or identity. Due callbacks and referrals still appear above. Open a
            record to review it.
          </p>
          <ul className={s.exList}>
            {needsReview.map((n) => (
              <li key={n.facilityId}>
                <Link href={`/facilities/${n.facilityId}`} className={s.exName}>
                  {n.facilityName}
                </Link>
                <span className="muted">{n.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {excluded.needsContactRoute.length ? (
        <details className={s.group} open={heldDue || undefined} data-excluded="needs-number">
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            {NEEDS_NUMBER_LABEL} <span className="tnum">({excluded.needsContactRoute.length})</span>
          </summary>
          <ul className={s.exList}>
            {excluded.needsContactRoute.map((n) => (
              <li key={n.facilityId}>
                <Link href={`/facilities/${n.facilityId}`} className={s.exName}>
                  {n.facilityName}
                </Link>
                <span className="muted">
                  {n.dueCallback ? `Callback due ${when(n.dueCallback.dueAt, n.dueCallback.dueTimezone)} — find a working number` : n.nextAction}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {excluded.customers.length ? (
        <details className={s.group}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            {CRM_LABEL.customer}s <span className="tnum">({excluded.customers.length})</span>
          </summary>
          <ul className={s.exList}>
            {excluded.customers.map((c) => (
              <li key={c.facilityId}>
                <Link href={`/facilities/${c.facilityId}`} className={s.exName}>
                  {c.facilityName}
                </Link>
                <span className="muted">Account owner: {c.owner ?? <span className="missing">not recorded</span>}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {counts.length ? <p className={`${s.exCounts} tnum`}>{counts.join(" · ")}</p> : null}
    </section>
  );
}

/**
 * Who an upcoming callback is with, in the due banner's words: "Dana — Fulfillment lead · Referred by Maria on Nov 18 ·
 * Call back Dana" (person, referrer, agreed action).
 */
export function upcomingWho(fu: QueueView["excluded"]["futureCallbacks"][number]): string {
  const referrer = fu.referrer?.trim() ? referredByLabel(fu.referrer.trim(), fmtShortDate(fu.createdAt)) : null;
  return [fu.contactLabel, referrer, fu.action].filter(Boolean).join(" · ");
}

function cssEscape(v: string): string {
  return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : v.replace(/["\\]/g, "\\$&");
}
