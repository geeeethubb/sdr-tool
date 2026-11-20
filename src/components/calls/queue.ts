/**
 * Pure queue helpers for the Calls workbench (no React): filter chips, grouping and manual ordering.
 * The queue order itself is computed server-side; these helpers only slice what the API returned.
 */
import type { QueueItem, QueueRoute, QueueView } from "@/lib/api-types";
import type { CallOutcome } from "@/lib/types";
import { CALL_OUTCOMES } from "@/lib/types";
import { fmtShortDate, relativeDays, routeBasisOf } from "@/lib/client/format";
import { CRM_LABEL, FACILITY_REVIEW_LABEL, NEEDS_NUMBER_LABEL, ROUTE_BASIS_LABEL, evidenceDates, fmtDateWithYear } from "@/lib/client/vocabulary";
import { fmtCallbackWhen } from "./outcome";

export type QueueChip = "all" | "callbacks" | "referrals" | "new";

/** Filters named after real attributes of a queue item. `empty` is the short empty state for that filter. */
export const QUEUE_CHIPS: { id: QueueChip; label: string; empty: string }[] = [
  { id: "all", label: "All", empty: "Queue clear" },
  { id: "callbacks", label: "Callbacks due", empty: "No callbacks due" },
  { id: "referrals", label: "Referrals", empty: "No referrals waiting" },
  { id: "new", label: "New", empty: "No new facilities" },
];

export function matchesChip(item: QueueItem, chip: QueueChip): boolean {
  switch (chip) {
    case "all":
      return true;
    case "callbacks":
      return item.bucket === "due_callback";
    case "referrals":
      return item.bucket === "warm";
    case "new":
      return !item.lastTouch;
  }
}

export interface QueueGroups {
  pending: QueueItem[];
  skipped: QueueItem[];
  done: QueueItem[];
}

/** Split items by their state in the current call block, keeping the server's order inside each group. */
export function groupQueue(items: QueueItem[]): QueueGroups {
  const g: QueueGroups = { pending: [], skipped: [], done: [] };
  for (const it of items) {
    if (it.blockState === "skipped") g.skipped.push(it);
    else if (it.blockState === "done") g.done.push(it);
    else g.pending.push(it);
  }
  return g;
}

/**
 * Counts per chip over the pending (still-to-call) items. "Callbacks due" also counts due callbacks the server held
 * out because no working number is left (`excluded`), so a due callback never reads as "Callbacks due 0"; the
 * filtered view then says which callback needs a number (queueEmptyState).
 */
export function chipCounts(items: QueueItem[], excluded?: Pick<QueueView["excluded"], "needsContactRoute"> | null): Record<QueueChip, number> {
  const pending = items.filter((i) => i.blockState === "pending");
  const out = { all: 0, callbacks: 0, referrals: 0, new: 0 } as Record<QueueChip, number>;
  for (const c of QUEUE_CHIPS) out[c.id] = pending.filter((i) => matchesChip(i, c.id)).length;
  out.callbacks += dueCallbacksNeedingNumber(excluded).length;
  return out;
}

/** Facilities with a due callback that the server held out of the queue because no working number is left. */
export function dueCallbacksNeedingNumber(
  excluded: Pick<QueueView["excluded"], "needsContactRoute"> | null | undefined,
): (QueueView["excluded"]["needsContactRoute"][number] & { dueCallback: { dueAt: string; dueTimezone: string } })[] {
  return (excluded?.needsContactRoute ?? []).filter((n): n is typeof n & { dueCallback: { dueAt: string; dueTimezone: string } } => !!n.dueCallback);
}

/** The reference "now" for a queue: the server's clock when it built the queue (so day words match its labels). */
export function queueNow(queue: Partial<Pick<QueueView, "generatedAt">> | null | undefined): Date {
  const d = queue?.generatedAt ? new Date(queue.generatedAt) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/**
 * The route's origin and its dates with their kind, in the words the brief and match rows use:
 * "Published · Page date unknown · Retrieved Nov 18, 2026", "Published · Dated Feb 27, 2024 · Retrieved …",
 * "Rep-confirmed · Confirmed by rep Nov 20, 2026". A bare stored date of unknown kind reads "Source date …", never
 * "Published <date>" (it is often the retrieval date).
 */
export function routeDatesLine(route: Pick<QueueRoute, "provenance" | "sourceDate" | "dates"> & { phone?: { sourceDate?: string | null } | null }): string {
  const basis = routeBasisOf(route.provenance);
  const label = ROUTE_BASIS_LABEL[basis];
  let dates = route.dates?.trim() || null;
  if (!dates) {
    const raw = route.sourceDate ?? route.phone?.sourceDate ?? null;
    if (raw && (basis === "rep_confirmed" || basis === "call_confirmed")) {
      dates = evidenceDates({ confirmedAt: raw, confirmedBy: basis === "call_confirmed" ? "call" : "rep" }).checked;
    } else if (raw) {
      const d = fmtDateWithYear(raw);
      dates = d ? `Source date ${d}` : null;
    }
  }
  return dates ? `${label} · ${dates}` : `${label} · date unknown`;
}

/**
 * Move `id` within `ids` by `delta` positions (negative = up). `"top"` moves it first.
 * Returns null when the move is a no-op (unknown id, already at the edge).
 */
export function moveInOrder(ids: string[], id: string, delta: number | "top"): string[] | null {
  const from = ids.indexOf(id);
  if (from < 0) return null;
  const to = delta === "top" ? 0 : Math.max(0, Math.min(ids.length - 1, from + delta));
  if (to === from) return null;
  const next = ids.slice();
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** Item to show in the brief: the URL selection when it is in the queue, else (desktop) the current item. */
export function resolveSelection(
  queue: Pick<QueueView, "items" | "current"> | null,
  selectedId: string | null,
  fallbackToCurrent: boolean,
): { item: QueueItem | null; missing: boolean } {
  if (!queue) return { item: null, missing: false };
  if (selectedId) {
    const hit = queue.items.find((i) => i.facilityId === selectedId) ?? null;
    if (hit) return { item: hit, missing: false };
    if (queue.current?.facilityId === selectedId) return { item: queue.current, missing: false };
    return { item: null, missing: true };
  }
  return { item: fallbackToCurrent ? queue.current : null, missing: false };
}

/**
 * Queue row to mark as selected: the facility in the brief, or on phone (list and brief are separate views, so
 * nothing is "shown" while the list is up) the facility the rep last opened, so Back keeps their place.
 */
export function listSelectionId(shownId: string | null, lastViewedId: string | null, isMobile: boolean): string | null {
  return shownId ?? (isMobile ? lastViewedId : null);
}

/**
 * Short date plus how long ago, e.g. { date: "Nov 18", age: "today" }. `age` is null when relativeDays() would
 * only repeat the date (30+ days old), so callers never print "Oct 1 · Oct 1".
 */
export function dateWithAge(iso: string, now: Date = new Date()): { date: string; age: string | null } {
  const date = fmtShortDate(iso);
  const age = relativeDays(iso, now);
  return { date, age: age && age !== date ? age : null };
}

export function outcomeLabel(o: CallOutcome): string {
  return CALL_OUTCOMES.find((x) => x.value === o)?.label ?? o;
}

/** "Oakland, CA" — blank when neither is known (never guessed). */
export function placeLabel(city: string | null | undefined, state: string | null | undefined): string {
  return [city, state].filter((x) => x && x.trim()).join(", ");
}

/* ------------------------------------------------------------------ */
/* Empty states: one message and one next action for the situation    */
/* ------------------------------------------------------------------ */

export interface QueueEmpty {
  /** Short headline, e.g. "This campaign has no facilities". */
  title: string;
  /** One supporting line (next callback time, what is held out of the queue), or null. */
  detail: string | null;
  /** The single next action: a link, or "show all" to clear the chip filter. */
  action: { label: string; href: string } | { label: string; showAll: true } | null;
}

/** "2 need review · 1 needs a number · 1 closed" from what the server kept out of the queue. */
export function excludedSummary(ex: QueueView["excluded"]): string | null {
  const parts: string[] = [];
  const review = ex.needsReview?.length ?? 0;
  if (review) parts.push(`${review} need${review === 1 ? "s" : ""} review`);
  if (ex.needsContactRoute.length) parts.push(`${ex.needsContactRoute.length} need${ex.needsContactRoute.length === 1 ? "s" : ""} a number`);
  if (ex.customers.length) parts.push(`${ex.customers.length} Formic customer${ex.customers.length === 1 ? "" : "s"}`);
  if (ex.dnc) parts.push(`${ex.dnc} do not contact`);
  if (ex.closed) parts.push(`${ex.closed} closed`);
  return parts.length ? parts.join(" · ") : null;
}

const ADD_NUMBER = "Add a number on the facility page";
const facilityHref = (id: string) => `/facilities/${encodeURIComponent(id)}`;

/**
 * What to show when nothing is left to call under the current filter. Distinguishes a filter that hides pending
 * calls, a due callback waiting for a working number, an empty campaign, a block that was worked through, facilities
 * held out of the queue, and a fresh workspace — each with one title, one supporting line and exactly one next action
 * that matches the text. Built from the queue's structured facts (items, excluded, block state); the server's
 * free-text `emptyAction` is not shown (its instructions could contradict the single action).
 */
export function queueEmptyState(opts: {
  queue: Pick<QueueView, "items" | "excluded" | "emptyAction" | "scope"> & Partial<Pick<QueueView, "generatedAt">>;
  chip: QueueChip;
  /** Campaign in scope (campaign page or ?campaign=). */
  campaignId: string | null;
  /** Members in the scoped campaign, when known. */
  memberCount?: number | null;
  /** Campaigns in the workspace, when known (unscoped Calls tab). */
  campaignCount?: number | null;
  /** Callback time wording; defaults to fmtCallbackWhen against the queue's own clock. */
  formatCallback?: (dueAt: string, tz: string) => string;
  now?: Date;
}): QueueEmpty {
  const { queue, chip, campaignId } = opts;
  const groups = groupQueue(queue.items);
  const now = opts.now ?? queueNow(queue);
  const fmt = opts.formatCallback ?? ((dueAt: string, tz: string) => fmtCallbackWhen(dueAt, tz, now));
  const membersAction = campaignId ? { label: "Open members", href: `/campaigns/${encodeURIComponent(campaignId)}?view=members` } : null;

  // A due callback that lost its last working number leads: it must not be missed.
  const heldDue = dueCallbacksNeedingNumber(queue.excluded);
  const heldDueLine =
    heldDue.length === 1
      ? `${heldDue[0].facilityName} · callback due ${fmt(heldDue[0].dueCallback.dueAt, heldDue[0].dueCallback.dueTimezone)} — find a working number`
      : heldDue.length > 1
        ? `${heldDue.length} due callbacks are listed under ${NEEDS_NUMBER_LABEL} — find a working number for each`
        : null;
  const heldDueAction = heldDue.length === 1 ? { label: ADD_NUMBER, href: facilityHref(heldDue[0].facilityId) } : membersAction;
  const callableDue = groups.pending.some((i) => matchesChip(i, "callbacks"));
  if (chip === "callbacks" && heldDue.length && !callableDue) {
    return {
      title: heldDue.length === 1 ? "1 due callback needs a number" : `${heldDue.length} due callbacks need a number`,
      detail: heldDueLine,
      action: heldDueAction ?? (groups.pending.length ? { label: "Show all", showAll: true } : null),
    };
  }
  if (chip !== "all" && groups.pending.length > 0) {
    return { title: QUEUE_CHIPS.find((c) => c.id === chip)?.empty ?? "Nothing here", detail: null, action: { label: "Show all", showAll: true } };
  }
  if (campaignId && opts.memberCount === 0) {
    return { title: "This campaign has no facilities", detail: null, action: { label: "Add from Research", href: "/research" } };
  }

  const next = queue.excluded.futureCallbacks[0] ?? null;
  const nextLine = next ? `Next callback ${fmt(next.dueAt, next.dueTimezone)} · ${next.facilityName}` : null;
  const held = excludedSummary(queue.excluded);
  const heldLine = held ? `Not in the queue: ${held}` : null;
  const research = { label: "Find facilities in Research", href: "/research" };
  const worked = groups.skipped.length + groups.done.length > 0;

  if (!worked && !heldDue.length && !campaignId && opts.campaignCount === 0 && queue.items.length === 0 && !next && !held) {
    return { title: "No campaigns yet", detail: null, action: research };
  }
  const title = worked ? "Queue clear for this block" : campaignId ? "Nothing to call in this campaign" : "Queue clear";
  const skippedLine = groups.skipped.length ? `${groups.skipped.length} skipped — reopen them below` : null;
  const detail = heldDueLine ?? nextLine ?? (worked ? skippedLine : null) ?? heldLine;
  let action: QueueEmpty["action"];
  if (heldDue.length) action = heldDueAction;
  else if (worked) action = nextLine || skippedLine ? null : research;
  else if (membersAction) action = membersAction;
  else action = nextLine ? null : research;
  return { title, detail, action };
}

/**
 * Why a facility the rep opened (from a brief, a link or the URL) is not in this queue, from what the server kept out:
 * a due callback with no working number, no number, held for review, a scheduled callback, or a Formic customer —
 * with the one action that resolves it. Null when the queue does not know the facility.
 */
export function notInQueueState(
  excluded: QueueView["excluded"],
  facilityId: string,
  formatCallback: (dueAt: string, tz: string) => string,
): { reason: string; action: { label: string; href: string } } | null {
  const href = facilityHref(facilityId);
  const needs = excluded.needsContactRoute.find((n) => n.facilityId === facilityId);
  if (needs) {
    const due = needs.dueCallback;
    const what = due ? `Callback due ${formatCallback(due.dueAt, due.dueTimezone)} — find a working number` : needs.nextAction;
    return { reason: `${NEEDS_NUMBER_LABEL}: ${what}`, action: { label: ADD_NUMBER, href } };
  }
  const review = excluded.needsReview?.find((n) => n.facilityId === facilityId);
  if (review) return { reason: `${FACILITY_REVIEW_LABEL.needs_review}: ${review.reason}`, action: { label: "Review it on the facility page", href } };
  const future = excluded.futureCallbacks.find((f) => f.facilityId === facilityId);
  if (future) {
    const what = [future.contactLabel, future.action].filter(Boolean).join(" · ");
    return { reason: `Next callback ${formatCallback(future.dueAt, future.dueTimezone)}${what ? ` · ${what}` : ""}`, action: { label: "Open facility", href } };
  }
  const customer = excluded.customers.find((c) => c.facilityId === facilityId);
  if (customer) {
    return {
      reason: `${CRM_LABEL.customer}: route through the account owner${customer.owner ? ` (${customer.owner})` : ""}`,
      action: { label: "Open facility", href },
    };
  }
  return null;
}

/** Who to ask for, from what the queue item knows. Unknown stays "?". */
export function contactLine(c: QueueItem["contact"]): { primary: string; secondary: string | null; known: boolean } {
  if (c.name) return { primary: c.name, secondary: c.title ?? c.targetRole ?? null, known: true };
  if (c.targetRole) return { primary: c.targetRole, secondary: c.title && c.title !== c.targetRole ? c.title : null, known: true };
  if (c.title) return { primary: c.title, secondary: null, known: true };
  return { primary: "?", secondary: null, known: false };
}
