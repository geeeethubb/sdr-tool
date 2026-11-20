/**
 * Fictional values used only inside the Workflow tab's illustrations. Nothing here is a real company, person or
 * number: companies are "Example … Co.", people are placeholders ("Jane Doe"), roles are generic, and the phone number
 * is in the 555-0100…0199 block reserved for fiction. Previews are labeled "Example".
 *
 * The call-prep lines come from the same pure builders the product uses (src/lib/callprep.ts, src/lib/questions.ts),
 * so the illustration reads exactly like Calls: the reception opener names the configured rep (SDR_NAME) when the page
 * passes it, else a labeled example name; the question presupposes no packing step (decision 6).
 */
import { receptionOpener, routingInstruction, sitePhrase } from "@/lib/callprep";
import { packingQuestion } from "@/lib/questions";

export const SAMPLE = {
  referenceCompany: "Example Crackers Co.",
  matchCompany: "Example Kitting Co.",
  matchCity: "Oakland",
  bakeryCompany: "Example Bakery Co.",
  bakeryCity: "Alameda",
  bakerySite: "Example Bakery Co. — Alameda plant",
  roasteryCompany: "Example Roastery Co.",
  roasteryCity: "Emeryville",
  /** The search a selection comes from; also the prefilled campaign name. */
  searchName: "Example bakery plants",
  /** One fit sentence with the year of its document (decision 6 form). */
  fit: "Baking documented here in 2024.",
  sharedWorkflow: "Recurring variety-pack assembly",
  sourceDomain: "example.com",
  /** Source dates always carry their kind and year. */
  sourceDates: "Dated Mar 3, 2026 · Retrieved Nov 18, 2026",
  askFor: "the production or packing manager",
  /** 555-01xx: reserved for fictional use, never dialable. */
  phone: "(510) 555-0100",
  campaignName: "Example bakery calls",
  /** A labeled example caller, used only when the page has no configured rep name. */
  exampleRep: "Sam Example",
  referredName: "Jane Doe",
  referredRole: "Fulfillment lead",
  referrer: "Receptionist",
  referredOn: "Nov 18",
  callbackDay: "Thursday",
  callbackTime: "10:00 AM",
  callbackZone: "Pacific (PT)",
  callbackDue: "Callback due · Thu 10:00 AM PT",
  callbackReason: "Callback · 10:00 AM PT",
  priorNote: "Front desk suggested Thursday after 10.",
  matchCount: 2,
} as const;

/** "Alameda plant": the site words the opener and the routing line use (the name's " — " suffix). */
const SITE = sitePhrase({ facilityName: SAMPLE.bakerySite, city: SAMPLE.bakeryCity, noun: "plant" });

/** "Company line · Ask for the Alameda plant, then the production or packing manager" (the call form, as in Calls). */
export const SAMPLE_ROUTE_LINE = routingInstruction({ routeType: "company_line", askFor: { text: SAMPLE.askFor, kind: "role" }, site: SITE }, "call");

/** "How do finished loaves get packed for wholesale orders today?": asks openly, names no unconfirmed step. */
export const SAMPLE_QUESTION = packingQuestion({ product: "loaves", plural: true, channel: "wholesale orders" });

/** The reception opener with the configured rep name, else the labeled example caller. */
export function sampleOpener(sdrName?: string | null): string {
  return receptionOpener(sdrName?.trim() || SAMPLE.exampleRep, SITE);
}

/** The opener with the example caller (tests; the page passes the configured name). */
export const SAMPLE_OPENER = sampleOpener(null);
