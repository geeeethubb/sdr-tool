/** Shared builders for the UI helper tests (not a test file itself). */
import type { QueueItem } from "../src/lib/api-types";

export function queueItem(over: Partial<QueueItem> = {}): QueueItem {
  return {
    facilityId: "fac_1",
    bucket: "prospect",
    shortReason: "Coffee roaster · published line",
    reason: "Roasting plant with a published office line.",
    facilityName: "Peerless Coffee & Tea",
    operatorName: "Peerless Coffee Co",
    orgId: "org_1",
    city: "Oakland",
    state: "CA",
    timezone: "America/Los_Angeles",
    territoryStatus: "inside",
    isDemo: false,
    provenance: "saved",
    contact: { id: "con_1", name: null, title: null, targetRole: "Packaging lead" },
    route: {
      routeId: "rt_1",
      contactId: null,
      routeType: "facility_switchboard",
      label: "Office",
      phone: { id: "ph_1", e164: "+15107631763", display: "(510) 763-1763", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-11" },
      telUri: "tel:+15107631763",
      email: null,
      sourceDate: "2026-11-11",
      sourceUrl: "https://www.peerlesscoffee.com/contact/",
      provenance: "saved",
    },
    fallbackRoute: null,
    // The reception opener form (decision 6, src/lib/callprep.ts receptionOpener); the rep name matches ui-browser's stubbed sdrName.
    opener: "Hi, this is Sam Rep (Fixture) with Formic. I'm trying to reach whoever oversees packing at the Oakland plant. Are you the right person?",
    followUpQuestions: [],
    voicemail: null,
    lastTouch: null,
    dueFollowUp: null,
    referral: null,
    matchReasons: [],
    briefId: null,
    campaignIds: [],
    crm: { status: "unknown", owner: null },
    blockState: "pending",
    ...over,
  };
}
