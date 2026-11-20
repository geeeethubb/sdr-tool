/**
 * Deterministic, speakable talk-track text. No invented facts: every phrase is built from stored facility
 * attributes (city, product, work step) or from a supplied operating question. Unknowns stay generic.
 *
 * Site verification first (docs/audit/analysis/U1-credibility.md §2.8): when the physical site is unresolved (no
 * street address, an unverified type, or an identity under review) the opener asks who operates the location and
 * what work happens there — never "who oversees packaging" at a site nobody has confirmed. The operating question
 * moves to the follow-ups.
 *
 * Questions never presuppose an unconfirmed step (docs/pilot/IMPLEMENTATION_PLAN.md decision 6): a supplied operating
 * question is used only when usableQuestion() passes against what the site confirms; otherwise the question comes
 * from confirmed steps or asks openly (src/lib/questions.ts). The reception opener is callprep.receptionOpener(), the
 * same words as Calls and the facility page.
 */
import type { FacilityType } from "./types";
import { generatedQuestion, usableQuestion } from "./questions";
import { packingNote, receptionOpener, siteNoun, sitePhrase } from "./callprep";

export interface TalkTrackInput {
  sdrName: string; // the configured rep name (SDR_NAME)
  callbackNumber?: string | null; // spoken in voicemail if configured
  city?: string | null;
  facilityType?: FacilityType;
  /** Stored facility name; its " — " suffix names the site in the opener ("Alameda Point bakery"). */
  facilityName?: string | null;
  operatorName?: string | null;
  products?: string[]; // e.g. ["crackers"] — confirmed (verified + accepted) evidence only
  packFormats?: string[]; // e.g. ["bags", "shipping cases"] — confirmed only
  workSteps?: string[]; // e.g. ["case packing"] — confirmed only
  /**
   * Every value the site confirms (canonical values of acceptedFacilityTags). Defaults to products + workSteps +
   * packFormats. A supplied or generated question may name only these.
   */
  confirmed?: string[];
  /** Steps on record at the site that no source confirms there ("bagging"): they keep the packing caveat. */
  unconfirmed?: string[];
  /** "wholesale orders" when the site's evidence mentions wholesale (questions.packingChannel); default "shipping". */
  channel?: "wholesale orders" | "shipping";
  targetRole?: string | null; // e.g. "packaging lead"
  operatingQuestion?: string | null; // stored / hint question, used only when it passes the presupposition guard
  /**
   * The site is unresolved: verify it first. `observation` states what a source shows ("I saw Newark listed as a
   * shipping point for Example Pantry."), `questionThere` follows it in the opener, `question` stands alone.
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
  /** PACKING_UNCONFIRMED when a packing step on record is unconfirmed, or none is confirmed (callprep.packingNote); else null. */
  unconfirmedNote?: string | null;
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
  const steps = i.workSteps ?? [];
  const area = roleFor(i.facilityType, steps);
  const product = i.products?.[0] ?? null;
  const plural = product ? isPluralNoun(product) : false;
  const cb = i.callbackNumber ? ` You can reach me at ${i.callbackNumber}.` : "";
  // What the site confirms (verified + accepted). Callers that know more than the products and steps they pass
  // (the brief: every accepted tag) pass it explicitly; the guard never sees anything else.
  const confirmed = (i.confirmed ?? [...(i.products ?? []), ...steps, ...(i.packFormats ?? [])]).map((v) => v.toLowerCase().trim()).filter(Boolean);
  const unconfirmedNote = packingNote({ confirmed, unconfirmed: i.unconfirmed ?? [] });
  // A stored or hint question is used only when it presupposes nothing the site does not confirm (decision 6).
  const usable = usableQuestion(i.operatingQuestion, confirmed);

  if (i.site && !i.site.verified) {
    const place = i.site.place ?? i.city ?? null;
    const about = place ? `the ${place} location` : "your location";
    const followUps: string[] = [];
    if (usable) followUps.push(usable);
    followUps.push("Who would know what work happens at that site day to day?");
    return {
      switchboardOpener: `Hi, this is ${i.sdrName} with Formic. ${i.site.observation} ${i.site.questionThere}`,
      operatorOpener: `Hi, this is ${i.sdrName} with Formic — quick question about ${about}. ${i.site.question}`,
      followUps: followUps.slice(0, 2),
      voicemail: `Hi, this is ${i.sdrName} with Formic. I'm trying to confirm who operates ${about} and what work happens there — we help plants automate repetitive packing and palletizing work.${cb} Thanks.`,
      question: i.site.question,
      siteVerified: false,
      verifyQuestion: i.site.question,
      unconfirmedNote,
    };
  }

  // The reception line names the site in the same words as Calls and the facility page (src/lib/callprep.ts).
  const site = sitePhrase({ facilityName: i.facilityName ?? null, city: i.city ?? null, noun: siteNoun({ facilityType: i.facilityType ?? null, confirmedTags: confirmed }) });
  const where = `the ${site}`;
  const switchboardOpener = receptionOpener(i.sdrName, site);

  // Questions about a case, kit or pallet step only for a CONFIRMED step; otherwise the open packing question.
  const question =
    usable ??
    generatedQuestion({ confirmed, steps, product, plural, channel: i.channel ?? "shipping" });

  const operatorOpener = `Hi, this is ${i.sdrName} with Formic — quick question about ${where}. ${question}`;

  const followUps: string[] = [];
  followUps.push("Is that step done by hand today, or is there equipment on it?");
  followUps.push(
    i.facilityType === "fulfillment_center" || i.facilityType === "distribution_center"
      ? "Who would be the right person to talk to about packing throughput?"
      : "Who owns that part of the line if I wanted to compare notes with them?",
  );

  const voicemail = `Hi, this is ${i.sdrName} with Formic. I'm trying to reach whoever handles ${area} at ${where} — we help plants automate repetitive packing and palletizing work.${cb} Thanks.`;

  return { switchboardOpener, operatorOpener, followUps: followUps.slice(0, 2), voicemail, question, unconfirmedNote };
}
