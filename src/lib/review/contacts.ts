/**
 * Contact-name review (docs/audit/analysis/U1-credibility.md §2.5). An extracted phrase is not a verified person:
 *   - a name starting with a closed-class word ("Before Dana Ruiz") → needs_review, with the remaining words as a
 *     suggestion; never recommended until a rep confirms it;
 *   - a place name (the facility's city, or "<name>, <State>" in the excerpt) or a site label ("X — Y site") → rejected;
 *   - one token → first_name_only; no name → role_only ("Role to ask for … (no name published)");
 *   - names a rep entered or a call confirmed are never downgraded.
 * The stored full_name is never changed: the review writes only name_status / suggested_name / name_review_reason.
 */
import type { ContactNameStatus, Provenance } from "../types";

const FUNCTION_WORDS = new Set(
  "before after when while since until as because during then meanwhile according per by with for from at in on of the a an and or but if so to into over under about via thanks welcome meet".split(" "),
);

const STATE_NAMES =
  "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";

/**
 * Words that make a "name" a site, company or page label rather than a person: a spaced dash ("Acme — Oakland
 * site"), a lowercase site noun ("Camp Hill site", "Oakland plant"), a business noun that is never a surname, or a
 * corporate suffix. Title-case "Plant" / "Office" stay possible surnames ("Robert Plant").
 */
const SITE_LABEL = /\s[—–-]\s|\b(?:site|plant|facility|office|team|location)\b/;
const BUSINESS_LABEL = /\b(?:factory|warehouse|bakery|roastery|brewery|headquarters|department|foods|company|inc|llc|ltd|corp)\b/i;

export interface ContactNameInput {
  fullName: string | null;
  title?: string | null;
  targetRole?: string | null;
  provenance: Provenance;
  /** Status of the contact's supporting evidence (rep_confirmed / call_confirmed never downgrade). */
  evidenceStatus?: string | null;
  /** Verbatim excerpt the name was taken from. */
  quote?: string | null;
  /** City of the contact's facility (a person is never named after the site's own city). */
  facilityCity?: string | null;
}

export interface ContactNameCheck {
  status: ContactNameStatus;
  suggestedName: string | null;
  reason: string | null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkContactName(c: ContactNameInput): ContactNameCheck {
  if (!c.fullName || !c.fullName.trim()) {
    const role = c.targetRole ?? c.title ?? null;
    return { status: "role_only", suggestedName: null, reason: role ? `Role to ask for: ${role} (no name published)` : "No name published" };
  }
  const name = c.fullName.replace(/\s+/g, " ").trim();
  const words = name.split(" ");
  const trusted = c.provenance === "manual" || c.provenance === "call" || c.evidenceStatus === "rep_confirmed" || c.evidenceStatus === "call_confirmed";
  if (trusted) return words.length === 1 ? { status: "first_name_only", suggestedName: null, reason: null } : { status: "ok", suggestedName: null, reason: null };

  if (FUNCTION_WORDS.has(words[0].toLowerCase())) {
    const rest = words.slice(1).join(" ");
    return {
      status: "needs_review",
      suggestedName: words.length >= 3 ? rest : null,
      reason: `The name looks malformed: it starts with “${words[0]}”, which is not part of a name`,
    };
  }
  if (SITE_LABEL.test(name) || BUSINESS_LABEL.test(name)) return { status: "rejected", suggestedName: null, reason: `“${name}” is a site or company label, not a person` };
  const city = (c.facilityCity ?? "").trim().toLowerCase();
  const placeInQuote = !!c.quote && new RegExp(`${escapeRe(name)}\\s*,\\s*(?:${STATE_NAMES})\\b`).test(c.quote);
  if ((city && name.toLowerCase() === city) || placeInQuote) return { status: "rejected", suggestedName: null, reason: `“${name}” is a place name, not a person` };
  if (words.length === 1) return { status: "first_name_only", suggestedName: null, reason: null };
  return { status: "ok", suggestedName: null, reason: null };
}

/** Display label for a contact in a brief or call sheet, with its name status in words. */
export function contactDisplayLabel(
  c: { full_name: string | null; title: string | null; target_role: string | null },
  check: ContactNameCheck,
): string {
  if (!c.full_name) return `${c.target_role ?? c.title ?? "Unknown role"} (role to ask for; no name published)`;
  // A name a rep set ("Use this name") is stored as the suggestion with status ok; the stored full_name never changes.
  const name = check.status === "ok" && check.suggestedName ? check.suggestedName : c.full_name;
  const title = c.title ? ` — ${c.title}` : "";
  if (check.status === "first_name_only") return `${name} (first name only)${title}`;
  if (check.status === "needs_review") return `Name needs review: ${name}${check.suggestedName ? ` (suggested: ${check.suggestedName})` : ""}${title}`;
  return `${name}${title}`;
}
