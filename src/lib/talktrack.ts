/**
 * Deterministic, speakable talk-track text. No invented facts: every phrase is built from stored facility
 * attributes (city, product, work step) or from a supplied operating question. Unknowns stay generic.
 *
 * Site verification first (docs/audit/analysis/U1-credibility.md §2.8): when the physical site is unresolved (no
 * street address, an unverified type, or an identity under review) the opener asks who operates the location and
 * what work happens there — never "who oversees packaging" at a site nobody has confirmed. The operating question
 * moves to the follow-ups.
 */
import type { FacilityType } from "./types";

export interface TalkTrackInput {
  sdrName: string; // "Nick"
  callbackNumber?: string | null; // spoken in voicemail if configured
  city?: string | null;
  facilityType?: FacilityType;
  operatorName?: string | null;
  products?: string[]; // e.g. ["crackers"] — accepted evidence only
  packFormats?: string[]; // e.g. ["bags", "shipping cases"]
  workSteps?: string[]; // e.g. ["case packing"]
  targetRole?: string | null; // e.g. "packaging lead"
  operatingQuestion?: string | null; // README/batch question, used verbatim when present
  /**
   * The site is unresolved: verify it first. `observation` states what a source shows ("I saw Newark listed as a
   * shipping point for World Pantry."), `questionThere` follows it in the opener, `question` stands alone.
   * Omitted (or verified: true) = the site is verified and the usual packaging opener applies.
   */
  site?: { verified: boolean; observation: string; questionThere: string; question: string; place?: string | null };
}

export interface TalkTrack {
  switchboardOpener: string;
  operatorOpener: string;
  followUps: string[];
  voicemail: string;
  question: string;
  /** false when the opener verifies the site first. */
  siteVerified?: boolean;
  /** The site-verification question (set when siteVerified is false). */
  verifyQuestion?: string | null;
}

/**
 * Opening question for a match row whose site identity is under review (a directory or map page, a returns address,
 * an unresolved operator): confirm who is at the address before any packing question. A suggested name is asked
 * about, never asserted.
 */
export function identityQuestion(a: { suggestedName?: string | null; street?: string | null; city?: string | null }): string {
  const where = a.street ? `${a.street}${a.city ? ` in ${a.city}` : ""}` : a.city ? `the ${a.city} location` : "this address";
  if (a.suggestedName && a.suggestedName.trim()) return `Is this ${a.suggestedName.trim()} at ${where}?`;
  return a.street ? `Who operates the site at ${where}, and what work happens there?` : `Who operates ${where}, and what work happens there?`;
}

const SITE_WORD: Record<FacilityType, string> = {
  production_plant: "plant",
  co_packer: "plant",
  distribution_center: "distribution center",
  fulfillment_center: "fulfillment center",
  brand_office: "office",
  unconfirmed: "site",
};

function roleFor(t: FacilityType | undefined, workSteps: string[]): string {
  if (t === "fulfillment_center" || t === "distribution_center") return "fulfillment and packing";
  if (workSteps.some((w) => /pallet/.test(w))) return "end-of-line packaging and palletizing";
  return "packaging";
}

/** Words ending in "s" that take a singular verb ("the hummus is packed"). */
const SINGULAR_S = new Set(["hummus", "molasses", "couscous", "asparagus", "citrus", "glass", "swiss", "gas", "grass"]);

/**
 * Verb agreement for a product noun: "the crackers come off the line" but "the chocolate comes off the line".
 * A noun phrase is plural when its last word ends in "s" (not "ss" / a known singular "-s" word).
 */
export function isPluralNoun(phrase: string): boolean {
  const last = (phrase.trim().split(/\s+/).pop() ?? "").toLowerCase();
  if (!last.endsWith("s") || last.endsWith("ss") || SINGULAR_S.has(last)) return false;
  return true;
}

export function buildTalkTrack(i: TalkTrackInput): TalkTrack {
  const site = SITE_WORD[i.facilityType ?? "unconfirmed"];
  const where = i.city ? `the ${i.city} ${site}` : `your ${site}`;
  const steps = i.workSteps ?? [];
  const area = roleFor(i.facilityType, steps);
  const product = i.products?.[0] ?? null;
  const plural = product ? isPluralNoun(product) : true;
  const cb = i.callbackNumber ? ` You can reach me at ${i.callbackNumber}.` : "";

  if (i.site && !i.site.verified) {
    const place = i.site.place ?? i.city ?? null;
    const about = place ? `the ${place} location` : "your location";
    const followUps: string[] = [];
    if (i.operatingQuestion && i.operatingQuestion.trim()) followUps.push(i.operatingQuestion.trim());
    followUps.push("Who would know what work happens at that site day to day?");
    return {
      switchboardOpener: `Hi, this is ${i.sdrName} with Formic. ${i.site.observation} ${i.site.questionThere}`,
      operatorOpener: `Hi, this is ${i.sdrName} with Formic — quick question about ${about}. ${i.site.question}`,
      followUps: followUps.slice(0, 2),
      voicemail: `Hi, this is ${i.sdrName} with Formic. I'm trying to confirm who operates ${about} and what work happens there — we help plants automate repetitive packing and palletizing work.${cb} Thanks.`,
      question: i.site.question,
      siteVerified: false,
      verifyQuestion: i.site.question,
    };
  }

  const switchboardOpener = `Hi, this is ${i.sdrName} with Formic. Who oversees ${area} at ${where}?`;

  let question: string;
  if (i.operatingQuestion && i.operatingQuestion.trim()) {
    question = i.operatingQuestion.trim();
  } else if (product && steps.some((s) => /case|carton/.test(s))) {
    question = `Once the ${product} ${plural ? "are" : "is"} packed, how ${plural ? "do they" : "does it"} get into shipping cases?`;
  } else if (steps.some((s) => /kit|bundl|variety/.test(s))) {
    question = "Who oversees packing when the same assortment runs for several customers?";
  } else if (steps.some((s) => /pallet/.test(s))) {
    question = "How do finished cases get onto pallets at the end of the line today?";
  } else if (product) {
    question = `Once the ${product} ${plural ? "come" : "comes"} off the line, how ${plural ? "do they" : "does it"} get into shipping cases?`;
  } else {
    question = "What happens to finished product between the end of the line and the shipping dock?";
  }

  const operatorOpener = `Hi, this is ${i.sdrName} with Formic — quick question about ${where}. ${question}`;

  const followUps: string[] = [];
  followUps.push("Is that step done by hand today, or is there equipment on it?");
  followUps.push(
    i.facilityType === "fulfillment_center" || i.facilityType === "distribution_center"
      ? "Who would be the right person to talk to about packing throughput?"
      : "Who owns that part of the line if I wanted to compare notes with them?",
  );

  const voicemail = `Hi, this is ${i.sdrName} with Formic. I'm trying to reach whoever handles ${area} at ${where} — we help plants automate repetitive packing and palletizing work.${cb} Thanks.`;

  return { switchboardOpener, operatorOpener, followUps: followUps.slice(0, 2), voicemail, question };
}
