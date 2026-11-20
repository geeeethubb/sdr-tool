/** Builders for the daily-workflow UI tests (Calls, Campaigns, Handoffs, Metrics, Settings). Not a test file. */
import type { CampaignMemberView, CampaignView, FacilityCard, FollowUpView, HandoffView, MetricsView, QueueView, TerritorySettings } from "../src/lib/api-types";
import { HANDOFF_FIELD_LABELS, type HandoffFields, type TerritoryConfig } from "../src/lib/types";
import { queueItem } from "./ui-fixtures";

export const NOW = new Date("2026-11-18T17:00:00Z");

export function queueView(over: Partial<QueueView> = {}, excluded: Partial<QueueView["excluded"]> = {}): QueueView {
  return {
    block: { id: "blk_1", campaignId: null, campaignName: null, startedAt: NOW.toISOString() },
    scope: { campaignId: null, campaignName: null },
    items: [],
    current: null,
    excluded: { futureCallbacks: [], needsContactRoute: [], closed: 0, dnc: 0, customers: [], ...excluded },
    emptyAction: null,
    generatedAt: NOW.toISOString(),
    ...over,
  };
}

export function followUp(over: Partial<FollowUpView> = {}): FollowUpView {
  return {
    id: "fu_1",
    facilityId: "fac_cb",
    facilityName: "Harbor Provisions (Fixture) — Emeryville site",
    contactId: null,
    contactLabel: "Dana — Fulfillment lead",
    kind: "callback",
    dueAt: "2026-11-19T18:00:00.000Z",
    dueTimezone: "America/Los_Angeles",
    dueLocal: "2026-11-19T10:00",
    windowNote: null,
    owner: "Nick",
    action: "Call back Dana",
    status: "open",
    attempts: 0,
    isDue: false,
    priorNotes: null,
    referrer: null,
    createdAt: NOW.toISOString(),
    ...over,
  };
}

export { queueItem };

export function card(over: Partial<FacilityCard> = {}): FacilityCard {
  return {
    id: "fac_1",
    name: "Bayline Snack Works (Fixture) — Oakland site",
    operatorName: "Bayline Snack Works (Fixture)",
    brandName: null,
    addressLine: "1 Embarcadero W",
    city: "Oakland",
    state: "CA",
    zip: "94607",
    facilityType: "production_plant",
    territoryStatus: "inside",
    provenance: "fixture",
    isDemo: false,
    crmStatus: "unknown",
    accountOwner: null,
    dnc: false,
    leadStatus: "new",
    bestPhone: null,
    callable: false,
    ...over,
  };
}

export function member(f: FacilityCard, position = 1): CampaignMemberView {
  return { id: `m_${f.id}`, position, facility: f, addedFromSearch: null, addedAt: NOW.toISOString(), lastTouch: null, openFollowUp: null };
}

export function campaignView(members: CampaignMemberView[], over: Partial<CampaignView> = {}): CampaignView {
  return {
    id: "c1",
    name: "East Bay snacks",
    description: null,
    status: "active",
    memberCount: members.length,
    callableCount: 0,
    attemptCount: 0,
    lastActivityAt: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    members,
    ...over,
  };
}

export function blankHandoffFields(over: Partial<HandoffFields> = {}): HandoffFields {
  const blank = Object.fromEntries(Object.keys(HANDOFF_FIELD_LABELS).map((k) => [k, ""])) as unknown as HandoffFields;
  return { ...blank, ...over };
}

export function handoff(id: string, facilityName: string, fields: Partial<HandoffFields> = {}): HandoffView {
  return {
    id,
    activityId: `act_${id}`,
    facilityId: `fac_${id}`,
    facilityName,
    status: "draft",
    fields: blankHandoffFields(fields),
    copyText: "",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };
}

export function metrics(over: Partial<MetricsView> = {}): MetricsView {
  const r = (count: number, denominator: number) => ({ count, denominator, label: "of completed attempts" });
  return {
    from: null,
    to: null,
    completedAttempts: 0,
    reachedPerson: r(0, 0),
    openedNextStep: r(0, 0),
    namedReferrals: r(0, 0),
    agreedFollowUps: r(0, 0),
    meetingsBooked: r(0, 0),
    dialsOpened: 0,
    researchToFirstDial: { facilitiesMeasured: 0, medianMinutes: null, samples: [] },
    byOutcome: [],
    ...over,
  };
}

/** Four zones, like the configured East Bay waterfront territory (sample data). */
export const TERRITORY: TerritoryConfig = {
  id: "east-bay-waterfront",
  name: "East Bay waterfront",
  state: "CA",
  searchPlaces: ["Oakland, CA", "Alameda, CA", "Emeryville, CA", "Berkeley, CA"],
  zones: [
    {
      id: "oakland-alameda-estuary",
      name: "Oakland–Alameda estuary",
      zips: ["94607", "94606", "94612", "94601"],
      cities: ["Oakland"],
      neighborhoods: ["Jack London Square"],
      polygon: [
        [37.8, -122.29],
        [37.78, -122.25],
        [37.76, -122.27],
      ],
    },
    { id: "alameda-point", name: "Alameda Point", zips: ["94501"], cities: ["Alameda"], neighborhoods: ["Alameda Point"], notes: "Former NAS" },
    { id: "emeryville-west-oakland", name: "Emeryville and West Oakland", zips: ["94608"], cities: ["Emeryville", "Oakland"], neighborhoods: [] },
    { id: "west-berkeley", name: "West Berkeley", zips: ["94710"], cities: ["Berkeley"], neighborhoods: ["West Berkeley"] },
  ],
};

export const TERRITORY_SETTINGS: TerritorySettings = { territory: TERRITORY, updatedAt: NOW.toISOString() };
