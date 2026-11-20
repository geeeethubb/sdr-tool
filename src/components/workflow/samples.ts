/**
 * Fictional values used only inside the Workflow tab's illustrations. Nothing here is a real company, person or
 * number: companies are "Example … Co.", the person is the placeholder "Jane Doe", roles are generic, and the
 * phone number is in the 555-0100…0199 block reserved for fiction. Previews are labeled "Example".
 */
import { buildTalkTrack } from "@/lib/talktrack";

export const SAMPLE = {
  referenceCompany: "Example Crackers Co.",
  matchCompany: "Example Kitting Co.",
  matchCity: "Oakland",
  bakeryCompany: "Example Bakery Co.",
  bakeryCity: "Alameda",
  roasteryCompany: "Example Roastery Co.",
  roasteryCity: "Emeryville",
  territory: "In territory",
  sharedWorkflow: "Recurring variety-pack assembly",
  matchReason: "builds mixed cases for several brands.",
  whatHappens: "Assembles variety packs for several brands at this site.",
  sourceDomain: "example.com",
  /** Source dates always carry their kind and year. */
  sourceDates: "Dated Mar 3, 2026 · Retrieved Nov 18, 2026",
  askFor: "Fulfillment lead",
  targetRole: "Packaging lead",
  /** 555-01xx: reserved for fictional use, never dialable. */
  phone: "(510) 555-0100",
  routeType: "Facility switchboard",
  routeBasis: "Published Nov 18, 2026",
  campaignName: "Example East Bay calls",
  referredName: "Jane Doe",
  referredRole: "Fulfillment lead",
  referrer: "Receptionist",
  callbackDay: "Thursday",
  callbackTime: "10:00 AM",
  callbackZone: "Pacific (PT)",
  callbackReason: "Callback · 10:00 AM PT",
  priorNote: "Front desk suggested Thursday after 10.",
  meeting: "Fri 2:00 PM PT",
  territoryRep: "Territory rep",
  matchCount: 2,
} as const;

/** The opener comes from the same talk-track builder the call screen uses (switchboard variant). */
export const SAMPLE_OPENER = buildTalkTrack({ sdrName: "Nick", city: SAMPLE.bakeryCity, facilityType: "production_plant" }).switchboardOpener;
