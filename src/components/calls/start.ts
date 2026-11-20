/**
 * Calls start (docs/pilot/IMPLEMENTATION_PLAN.md decision 4, UC1): what an empty Calls screen, an empty campaign and
 * empty Campaigns offer, decided from data. Pure (no React) so every case is unit-tested. Opening anything here never
 * adds a facility to a campaign or dials anyone (K12): every action is a link to a list, a search or a campaign.
 *
 * Case order (callbacks first):
 *   1. callbacks_due     Calls is scoped to a campaign with nothing pending, and another campaign has due callbacks
 *                        → "Resume N callbacks due" (the campaign with the most), "All due callbacks" when several.
 *   2. campaign_finished the scoped campaign's queue was worked through → "Call another campaign" (up to 3 with a
 *                        callable member) or "Choose a campaign".
 *   3. filter_empty      a chip filter hides pending calls → "Show all".
 *   4. eligible_research saved research in scope has eligible facilities → "Review N eligible in <search name>".
 *   5. no_eligible       research exists but nothing is eligible → "Review N held in <search name>" or Edit this search.
 *   6. no_research       → Find plants, Research a company.
 */
import type { CallsStartSource, CallsStartView, CampaignSummary, QueueView } from "@/lib/api-types";
import {
  ALL_DUE_CALLBACKS,
  BUILD_FIRST_CALL_LIST,
  CALLBACKS_DUE_ELSEWHERE,
  CALLS_START_SENTENCE,
  CALL_ANOTHER_CAMPAIGN,
  CAMPAIGNS_EMPTY_SENTENCE,
  CHOOSE_A_CAMPAIGN,
  EDIT_THIS_SEARCH,
  FIND_OTHER_PLANTS,
  FIND_PLANTS,
  NO_CAMPAIGNS_YET,
  NO_ELIGIBLE_SENTENCE,
  NO_ELIGIBLE_YET,
  NO_RESEARCH_SENTENCE,
  QUEUE_CLEAR,
  RESEARCH_A_COMPANY,
  addFacilitiesToLabel,
  callsShortcutLabel,
  campaignCallableLabel,
  matchActionHref,
  noResearchLabel,
  resumeCallbacksLabel,
  reviewHeldInLabel,
} from "@/lib/client/vocabulary";
import { excludedSummary, groupQueue, matchesChip, type QueueChip } from "./queue";

export type CallsStartCase = "callbacks_due" | "campaign_finished" | "filter_empty" | "eligible_research" | "no_eligible" | "no_research";

export interface StartLink {
  label: string;
  href: string;
  /** data-action on the element (resume-callbacks, calls-start-primary, …). */
  action?: string;
  campaignId?: string;
}

export interface CallsStartModel {
  /** → data-state on the EmptyState root. */
  state: CallsStartCase;
  title: string;
  /** At most one sentence. */
  sentence: string | null;
  /** The one filled action. `showAll` clears the chip filter instead of navigating. */
  primary: (StartLink & { showAll?: false }) | { label: string; showAll: true; action?: string } | null;
  /** The source behind the primary shortcut (its provenance is shown beside it). */
  primarySource: CallsStartSource | null;
  /** Up to 3 other saved lists, each with its counts and provenance. */
  otherSources: CallsStartSource[];
  /** Case 2: other campaigns with something to call, each "{name} · N callable" (the first is the primary). */
  campaignLinks: StartLink[];
  /** Case 2: the words before the campaign links (CALL_ANOTHER_CAMPAIGN). */
  campaignLead: string | null;
  /** Plain secondary links (All due callbacks, Find other plants, Research a company, …). */
  secondary: StartLink[];
}

/** No items, nothing held out, no future callback: the queue has nothing at all to show (K1). */
export function queueIsEntirelyEmpty(queue: Pick<QueueView, "items" | "excluded">): boolean {
  return queue.items.length === 0 && excludedSummary(queue.excluded) === null && queue.excluded.futureCallbacks.length === 0;
}

/**
 * The queue to show for the current scope, or null while the right one loads. A queue loaded for another scope is
 * never shown under the new one (switching the scope select must not flash the previous campaign's items, K38).
 */
export function queueForScope<Q>(loaded: { scopeId: string | null; queue: Q } | null, scopeId: string | null): Q | null {
  if (!loaded) return null;
  return (loaded.scopeId ?? null) === (scopeId ?? null) ? loaded.queue : null;
}

export interface CallsStartInput {
  queue: Pick<QueueView, "items" | "excluded"> | null;
  chip?: QueueChip;
  /** The campaign Calls is scoped to (campaign page or ?campaign=), else null. */
  scopeId: string | null;
  scopeName?: string | null;
  /** Members of the scoped campaign, when known. */
  memberCount?: number | null;
  /** /api/campaigns (null while it loads). */
  campaigns: Pick<CampaignSummary, "id" | "name" | "status" | "callableCount" | "memberCount">[] | null;
  /** /api/calls/start (null when not loaded or unavailable). */
  start: CallsStartView | null;
  /** "campaigns": empty Campaigns page (title and sentence differ; no queue). */
  surface?: "calls" | "campaigns";
  /** The queue's own supporting line (next callback, skipped), kept when a worked campaign offers another (K9). */
  detail?: string | null;
}

const SOURCE_LIMIT = 3;
const CAMPAIGN_LIMIT = 3;

/** The source for the primary shortcut: the first eligible list not yet in a campaign, else the first eligible list. */
export function primaryEligibleSource(sources: readonly CallsStartSource[]): CallsStartSource | null {
  const eligible = sources.filter((s) => s.eligibleCount > 0);
  return eligible.find((s) => s.notInCampaignCount > 0) ?? eligible[0] ?? null;
}

/**
 * The eligible lists in the order Calls start shows them: the primary first, then the other lists in server (B1) order.
 * The primary need not be the server's first list (that list may be all in a campaign already), and the server counts
 * overlap in its own ranking, so each list's overlapCount is recounted here from facilityIds against the lists shown
 * above it: "M also in the list above" always refers to what is on screen and a facility is never counted twice (K3,
 * C12). When the primary is the server's first list the recount equals the server's counts.
 */
export function shownEligibleSources(sources: readonly CallsStartSource[]): CallsStartSource[] {
  const primary = primaryEligibleSource(sources);
  if (!primary) return [];
  const ordered = [primary, ...sources.filter((s) => s.searchId !== primary.searchId && s.eligibleCount > 0)];
  const above = new Set<string>();
  return ordered.map((s) => {
    const overlapCount = s.facilityIds.filter((id) => above.has(id)).length;
    for (const id of s.facilityIds) above.add(id);
    return overlapCount === s.overlapCount ? s : { ...s, overlapCount };
  });
}

/**
 * What empty Calls (or empty Campaigns) offers. Returns null when nothing applies (the queue has pending calls in
 * view, or the data it needs has not loaded).
 */
export function callsStartModel(input: CallsStartInput): CallsStartModel | null {
  const { queue, scopeId, start } = input;
  const chip = input.chip ?? "all";
  const surface = input.surface ?? "calls";
  const groups = queue ? groupQueue(queue.items) : { pending: [], skipped: [], done: [] };
  const pending = groups.pending;
  const inView = pending.filter((i) => matchesChip(i, chip));
  const filterHides = chip !== "all" && pending.length > 0 && inView.length === 0;
  const showAll: StartLink = { label: "Show all", href: "#", action: "show-all" };
  const worked = groups.skipped.length + groups.done.length > 0;
  const scopeName = input.scopeName?.trim() || null;
  const base = { primarySource: null, otherSources: [], campaignLinks: [], campaignLead: null, secondary: [] } as Pick<
    CallsStartModel,
    "primarySource" | "otherSources" | "campaignLinks" | "campaignLead" | "secondary"
  >;

  // 1. Callbacks due in another campaign while this one has nothing pending in view (a filter that hides calls keeps
  //    its Show all as a secondary action).
  if (surface === "calls" && scopeId && inView.length === 0 && start) {
    const elsewhere = start.dueByCampaign.filter((d) => d.id !== scopeId && d.count > 0);
    if (elsewhere.length) {
      const top = elsewhere[0];
      return {
        ...base,
        state: "callbacks_due",
        title: scopedTitle(input, worked, scopeName),
        sentence: CALLBACKS_DUE_ELSEWHERE,
        primary: { label: resumeCallbacksLabel(top.count), href: `/campaigns/${encodeURIComponent(top.id)}`, action: "resume-callbacks", campaignId: top.id },
        secondary: [
          ...(elsewhere.length > 1 ? [{ label: ALL_DUE_CALLBACKS, href: "/calls", action: "all-due-callbacks" }] : []),
          ...(filterHides ? [showAll] : []),
        ],
      };
    }
  }

  // 2. The scoped campaign was worked through: another campaign with something to call.
  if (surface === "calls" && scopeId && pending.length === 0 && worked && input.campaigns) {
    const others = input.campaigns
      .filter((c) => c.id !== scopeId && c.status === "active" && c.callableCount > 0)
      .slice()
      .sort((a, b) => b.callableCount - a.callableCount || a.name.localeCompare(b.name))
      .slice(0, CAMPAIGN_LIMIT);
    const links: StartLink[] = others.map((c) => ({
      label: campaignCallableLabel(c.name, c.callableCount),
      href: `/campaigns/${encodeURIComponent(c.id)}`,
      action: "call-another-campaign",
      campaignId: c.id,
    }));
    return {
      ...base,
      state: "campaign_finished",
      title: scopedTitle(input, worked, scopeName),
      sentence: input.detail ?? null,
      primary: links.length ? null : { label: CHOOSE_A_CAMPAIGN, href: "/campaigns", action: "choose-campaign" },
      campaignLinks: links,
      campaignLead: links.length ? CALL_ANOTHER_CAMPAIGN : null,
    };
  }

  // 3. A chip filter hides pending calls.
  if (surface === "calls" && filterHides) {
    return { ...base, state: "filter_empty", title: QUEUE_CLEAR, sentence: null, primary: { label: "Show all", showAll: true, action: "show-all" } };
  }

  if (surface === "calls" && pending.length > 0) return null;
  if (!start) return null;

  const sources = start.sources;
  const territory = start.territory?.name ?? null;
  const campaignsWithMembers = start.campaigns.withMembers;
  const emptyScoped = surface === "calls" && !!scopeId && (input.memberCount ?? 0) === 0;
  const eligibleTitle =
    surface === "campaigns"
      ? NO_CAMPAIGNS_YET
      : emptyScoped && scopeName
        ? addFacilitiesToLabel(scopeName)
        : scopeId
          ? scopedTitle(input, worked, scopeName)
          : campaignsWithMembers === 0
            ? BUILD_FIRST_CALL_LIST
            : QUEUE_CLEAR;

  // 4. Eligible saved research: the primary list, then up to 3 others, each overlap counted against the lists above.
  const [primarySource, ...rest] = shownEligibleSources(sources);
  if (primarySource) {
    const others = rest.slice(0, SOURCE_LIMIT);
    return {
      ...base,
      state: "eligible_research",
      title: eligibleTitle,
      sentence: surface === "campaigns" ? CAMPAIGNS_EMPTY_SENTENCE : CALLS_START_SENTENCE,
      primary: {
        label: callsShortcutLabel(primarySource.eligibleCount, primarySource.name),
        href: matchActionHref(primarySource.searchId, "matches", surface === "calls" ? "calls" : undefined),
        action: "calls-start-primary",
      },
      primarySource,
      otherSources: others,
      secondary: [{ label: FIND_OTHER_PLANTS, href: "/research#find-similar", action: "find-other-plants" }],
    };
  }

  // 5. Research exists, nothing eligible: review the held list, or edit a search that found nothing.
  const held = sources.find((s) => s.reviewCount > 0) ?? null;
  const zero = sources.find((s) => s.kind === "discovery" && s.eligibleCount === 0 && s.reviewCount === 0 && (s.status === "succeeded" || s.status === "partial")) ?? null;
  if (held || zero) {
    const primary: StartLink = held
      ? { label: reviewHeldInLabel(held.reviewCount, held.name), href: matchActionHref(held.searchId, "needs-review", surface === "calls" ? "calls" : undefined), action: "calls-start-primary" }
      : { label: EDIT_THIS_SEARCH, href: matchActionHref(zero!.searchId, "edit-form"), action: "calls-start-primary" };
    return {
      ...base,
      state: "no_eligible",
      title: surface === "campaigns" ? NO_CAMPAIGNS_YET : emptyScoped && scopeName ? addFacilitiesToLabel(scopeName) : NO_ELIGIBLE_YET,
      sentence: surface === "campaigns" ? CAMPAIGNS_EMPTY_SENTENCE : NO_ELIGIBLE_SENTENCE,
      primary,
      primarySource: held ?? zero,
      secondary: [{ label: FIND_OTHER_PLANTS, href: "/research#find-similar", action: "find-other-plants" }],
    };
  }

  // 6. No research in scope: a scoped search.
  return {
    ...base,
    state: "no_research",
    title: surface === "campaigns" ? NO_CAMPAIGNS_YET : emptyScoped && scopeName ? addFacilitiesToLabel(scopeName) : noResearchLabel(territory),
    sentence: surface === "campaigns" ? CAMPAIGNS_EMPTY_SENTENCE : NO_RESEARCH_SENTENCE,
    primary: { label: FIND_PLANTS, href: "/research#find-similar", action: "calls-start-primary" },
    secondary: [{ label: RESEARCH_A_COMPANY, href: "/research#research-company", action: "research-a-company" }],
  };
}

/** Title for a scoped campaign with nothing pending: empty, worked through, or everything held out. */
function scopedTitle(input: CallsStartInput, worked: boolean, scopeName: string | null): string {
  if ((input.memberCount ?? null) === 0 && scopeName) return addFacilitiesToLabel(scopeName);
  if (worked) return "Queue clear for this block";
  return "Nothing to call in this campaign";
}

/**
 * Members view and empty campaign: the way back to research. The search most members were added from ("Add more from
 * <search>"), else the top Calls start source, else Find plants.
 */
export function addMoreTarget(
  members: readonly { addedFromSearch: { id: string; name: string } | null }[],
  start: Pick<CallsStartView, "sources"> | null,
  labels: { addMoreFrom: (name: string) => string; fallback: string },
): { label: string; href: string } {
  const tally = new Map<string, { id: string; name: string; n: number; first: number }>();
  members.forEach((m, i) => {
    const s = m.addedFromSearch;
    if (!s) return;
    const t = tally.get(s.id) ?? { id: s.id, name: s.name, n: 0, first: i };
    t.n++;
    tally.set(s.id, t);
  });
  const top = [...tally.values()].sort((a, b) => b.n - a.n || a.first - b.first)[0];
  if (top) return { label: labels.addMoreFrom(top.name), href: matchActionHref(top.id, "matches") };
  const src = start ? primaryEligibleSource(start.sources) : null;
  if (src) return { label: labels.addMoreFrom(src.name), href: matchActionHref(src.searchId, "matches") };
  return { label: labels.fallback, href: "/research#find-similar" };
}
