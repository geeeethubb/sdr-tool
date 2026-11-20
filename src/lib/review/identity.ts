/**
 * Facility identity — credibility rules I0–I9 (docs/audit/analysis/U1-credibility.md §2.1).
 *
 * A page title, an address and a phone are never enough on their own to establish a facility. An identity resolves to
 * an operator or site name through one of these bases, checked in order:
 *   I0 rep / call confirmed      → eligible (never re-evaluated)
 *   I1 curated saved / CRM record → eligible; without a street address → needs review (site unverified)
 *   I2 list, directory or map page → needs review (a suggested name is offered, never applied)
 *   I3 returns / policy page address, I4 social post / event address, I5 another source names a different employer
 *                                  → needs review
 *   I6 single-business listing on a platform → eligible
 *   I7 the page's own site names the business → eligible
 *   I8 generic page label, bare domain label or tagline → resolved through an org with the same domain (domain_org) or
 *      a name printed on the page that matches the domain (page_text); otherwise needs review
 *   I9 a third-party page printing the business name with the address → eligible
 * No rule names a company. Rep decisions (review_decisions: confirm / reject / rename) always win.
 *
 * Everything here is a pure function of stored records: facilities.name is never changed (a resolved or rep-chosen name
 * goes in display_name), and the evaluation never writes. The revalidation pass (revalidate.ts) writes the result.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { FacilityReviewStatus, IdentityBasis, Provenance, ReviewReason } from "../types";
import { normalizeOrgName, squish, truncate } from "../util/text";
import { domainIs, domainMatchesName, namesMentioned, urlDomain } from "../research/researchUtil";

/* ------------------------------------------------------------------ */
/* Patterns (general; no company names)                                */
/* ------------------------------------------------------------------ */

/** Aggregators, directories, social networks and job boards: the domain owner is never the business. */
export const PLATFORM_DOMAIN =
  /(?:^|\.)(?:yelp|linkedin|facebook|instagram|twitter|x|youtube|wikipedia|mapquest|yellowpages|bbb|manta|zoominfo|crunchbase|glassdoor|indeed|google|tripadvisor|foursquare|nextdoor|bizapedia|opencorporates|dnb|bloomberg|buzzfile|rocketreach|leadiq|wiza|jobvite|greenhouse|lever|ziprecruiter|dandb|chamberofcommerce|superpages|citysearch|whitepages|angi|thumbtack|alignable)\.[a-z.]+$/i;
const SOCIAL_DOMAIN = /(?:^|\.)(?:linkedin|facebook|instagram|twitter|x|threads|tiktok|youtube)\.[a-z.]+$/i;
/** Job boards: a posting's work location is where a hire reports, not a listing of the site or of who operates it. */
const JOB_BOARD_DOMAIN = /(?:^|\.)(?:jobvite|greenhouse|lever|indeed|glassdoor|ziprecruiter|smartrecruiters|icims|myworkdayjobs|workable)\.[a-z.]+$/i;
/** List / directory / map page titles ("Best 30 … with Reviews", "Interactive Properties Map", "Companies in …"). */
export const LIST_TITLE =
  /^(?:the\s+)?(?:best|top)\s+\d+\b|\bwith reviews\b|\bnear (?:me|you)\b|\bdirectory\b|\blistings?\b|\b(?:interactive|properties|property|site)\s+map\b|\bmap of\b|\bcompanies in\b|\bbusinesses in\b/i;
/** Platform paths that show one business ("/mip/…-184181", "/biz/…", "/business/…", "/company/<slug>"). */
export const SINGLE_PROFILE_PATH = /\/mip\/|\/biz\/|\/business\/|\/company-profile|\/profile\/|-\d{5,}(?:[/?#.]|$)|\/company\/[^/?#]+\/?(?:[?#]|$)/i;
/** Returns / refund / shipping-policy / terms pages: a printed address is where goods go, not proof of a site. */
export const POLICY_PATH =
  /\/(?:pages\/|policies\/)?(?:satisfaction-guarantee|returns?(?:-policy)?|refunds?(?:-policy)?|shipping(?:-(?:policy|info|returns?))?|warranty|polic(?:y|ies)|terms(?:-of-(?:use|service))?|privacy(?:-policy)?)(?:\.html?)?(?:[/?#]|$)/i;
/** Page labels that name a page, not a business. */
export const GENERIC_LABEL =
  /^(?:home(?: ?page)?|welcome|connect|contact(?: us)?|about(?: us)?|our (?:story|factory|company|team|products?)|locations?|visit(?: us)?|faqs?|shop|products?|careers|team|news|blog|press|wholesale|order online|menu|hours|services)$/i;
/** Tagline-shaped titles ("The Tofu Everyone Raves About"); only tested on titles of ≥4 words that no domain matches. */
export const TAGLINE = /^(?:the|a|an|our|we|your)\b|\b(?:everyone|raves?|best|delicious|love|welcome|taste|finest|favorite)\b/i;
const EVENT_SIGNAL = /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\bfree\b|\bfirst come\b|\bjoin us\b|\bgiveaway\b/i;

export function isPlatformDomain(domain: string | null | undefined): boolean {
  return !!domain && PLATFORM_DOMAIN.test(domain);
}

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

/** Markdown → plain text: link and image text kept, URLs / list and heading markers / title: prefixes removed. */
export function stripMarkdown(q: string): string {
  return q
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<?https?:\/\/[^\s)>]+>?/g, " ")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/\*\*|__/g, "")
    .replace(/^\s*(?:title|meta-[a-z:_-]+)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const VERB_HINT =
  /\b(?:is|are|was|were|be|been|has|have|had|makes?|made|produc\w+|bakes?|baked|roasts?|crafts?|creat\w+|offers?|operat\w+|runs?|ships?|packs?|support\w*|employ\w*|deliver\w*|seal\w*|wrap\w*|serving|call|visit|open|closed)\b/i;

/** A short Title-Case line with no verb: a heading or a business / product name, not a statement. */
export function isHeadingLike(t: string): boolean {
  const words = t.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  if (!words.length || words.length > 10) return false;
  const connectors = /^(?:of|and|for|with|in|the|a|an|&|to|at|on|by)$/i;
  const content = words.filter((w) => !connectors.test(w));
  if (!content.length) return false;
  const caps = content.filter((w) => /^[A-Z0-9]/.test(w.replace(/^[("'“]+/, ""))).length;
  return caps / content.length >= 0.85 && !VERB_HINT.test(t);
}

/** The business part of a facility name ("Hodo — Oakland site" → "Hodo"). */
export function namePrefix(name: string): string {
  return squish(String(name ?? "").split(" — ")[0] ?? "");
}

/** The site part of a facility name ("… — Oakland site"), else "{city} site". */
export function siteSuffix(name: string, city: string | null): string | null {
  const parts = String(name ?? "").split(" — ");
  if (parts.length > 1) return squish(parts.slice(1).join(" — "));
  return city ? `${city} site` : null;
}

/** "Hodo" + "Hodo — Oakland site" style display name, keeping the stored site suffix. */
export function displayNameFor(resolved: string, originalName: string, city: string | null): string {
  const r = squish(resolved);
  if (r.includes(" — ")) return r;
  const suffix = siteSuffix(originalName, city);
  return suffix ? `${r} — ${suffix}` : r;
}

function domainLabel(domain: string | null): string {
  return (domain ?? "").toLowerCase().split(".").slice(0, -1).join(".");
}

function compactLabel(domain: string | null): string {
  return (domain ?? "").toLowerCase().split(".").slice(0, -1).join("").replace(/[^a-z0-9]/g, "");
}

/**
 * A name printed on the page whose compact form equals the page's domain label, or prefixes it (≥4 characters) and
 * appears at least twice ("Fra' Mani" on framani.com, "Hodo" ×2 on hodofoods.com).
 */
export function nameFromPageText(quotes: string[], domain: string | null): string | null {
  const label = compactLabel(domain);
  if (!label) return null;
  const cands = new Map<string, number>();
  for (const q of quotes) {
    const plain = stripMarkdown(q ?? "").replace(/[’‘`]/g, "'");
    const re = /\b([A-Z][\w']*(?:\s+[A-Z][\w']*){0,3})/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(plain))) {
      // Every contiguous span of the capitalized run ("Visit Kiri" → "Kiri"); the best one counts once.
      const words = m[1].split(/\s+/);
      let best: { cand: string; score: number } | null = null;
      for (let i = 0; i < words.length; i++)
        for (let n = words.length; n > i; n--) {
          const cand = words.slice(i, n).join(" ").replace(/'s$/, "");
          const compact = normalizeOrgName(cand).replace(/ /g, "");
          if (compact.length < 4) continue;
          if (compact === label || label.startsWith(compact)) {
            const score = compact === label ? 10 : 1;
            if (!best || score > best.score || (score === best.score && cand.length > best.cand.length)) best = { cand, score };
          }
        }
      if (best) cands.set(best.cand, (cands.get(best.cand) ?? 0) + best.score);
    }
  }
  const best = [...cands.entries()]
    .filter(([c, n]) => n >= 2 || normalizeOrgName(c).replace(/ /g, "") === label)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))[0];
  return best ? best[0] : null;
}

/**
 * A list page's own heading naming a category and a place ("Wholesale Bakeries in Oakland, CA", "Bakeries near
 * Berkeley, CA"): it names what the list is about, not one of the businesses on it.
 */
export const PLACE_HEADING = /\s(?:in|near|around)\s+[A-Z][\w.'’-]*(?:\s+[A-Z][\w.'’-]*)*,\s*[A-Z]{2}$/;

/** A Title-Case business name printed on a list page ("Fortune Cookie Factory"): offered for review, never applied. */
export function suggestedNameFrom(quotes: string[]): string | null {
  for (const q of quotes) {
    const t = stripMarkdown(q ?? "");
    if (!t || /\d/.test(t)) continue;
    if (t.split(/\s+/).length > 5) continue;
    if (PLACE_HEADING.test(t)) continue;
    if (isHeadingLike(t) && !LIST_TITLE.test(t) && !GENERIC_LABEL.test(t)) return truncate(t, 80);
  }
  return null;
}

const TITLE_SPLIT = /\s+[|–—]\s+|\s+-\s+|\s+:\s+/;

/**
 * Another title segment that names a business printed with the street address while `name` is not printed there
 * ("Westbrae Kitchen opens on Gilman | East Bay News" → the page is about Westbrae Kitchen). Null when the title has
 * no such segment. A segment counts as a business name when it is a short Title-Case name (≥2 words) that is not a
 * page label, a list title, a place heading or the city.
 */
export function otherBusinessAtAddress(title: string | null, name: string, addressLine: string | null, quotes: string[], city: string | null): string | null {
  const segs = squish(title ?? "")
    .split(TITLE_SPLIT)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3 && s.length <= 80);
  if (segs.length < 2) return null;
  const num = (addressLine ?? "").match(/^\s*(\d+)/)?.[1] ?? null;
  const withAddress = quotes.filter((q) => !!q && (!num || new RegExp(`\\b${num}[A-Za-z]?\\b`).test(q)));
  if (!withAddress.length) return null;
  const self = normalizeOrgName(name);
  for (const s of segs) {
    if (normalizeOrgName(s) === self) continue;
    // "Westbrae Kitchen opens on Gilman" → the business words before the first verb-like word.
    const lead = s.split(/\s+(?=(?:opens?|opening|moves?|expands?|announces?|launch(?:es)?|debuts?|is|are|to|at|in|on|celebrates?|adds?|hires?)\b)/)[0].trim();
    const cand = lead.split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length >= 2 ? lead : null;
    if (!cand || GENERIC_LABEL.test(cand) || LIST_TITLE.test(cand) || PLACE_HEADING.test(cand) || !isHeadingLike(cand)) continue;
    if (city && normalizeOrgName(cand) === normalizeOrgName(city)) continue;
    if (withAddress.some((q) => namesMentioned(q, [cand]).length > 0 && namesMentioned(q, [name]).length === 0)) return cand;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Pure rule                                                           */
/* ------------------------------------------------------------------ */

export interface IdentitySource {
  title: string | null;
  url: string | null;
  domain: string | null;
}

export interface IdentityOrg {
  id: string;
  name: string;
  domain: string | null;
  aliases?: string[];
}

export interface IdentityInput {
  /** Stored facility name (never changed). */
  name: string;
  city: string | null;
  addressLine: string | null;
  hasPoint: boolean;
  provenance: Provenance;
  website: string | null;
  operatorOrgId: string | null;
  operatorName: string | null;
  /** I0: manual/call record, a reached-person call, rep-confirmed route / contact / evidence. */
  repConfirmed: boolean;
  /** I1: curated saved record (hand-checked quotes) or a CRM import. */
  curated: boolean;
  /** Source of the address evidence that names the site (own-domain source first), null when none is stored. */
  primary: IdentitySource | null;
  /** Other sources that state this address (I5). */
  otherSources: IdentitySource[];
  /** Quotes stored from the primary source for this facility (address, phone, products…). */
  primaryQuotes: string[];
  /** Every quote stored for this facility. */
  allQuotes: string[];
  /** Organizations with a domain (I8-i) and names (I5). */
  orgs: IdentityOrg[];
  /** Latest rep decision for the facility. */
  decision?: { kind: "confirm" | "reject" | "rename"; name?: string | null } | null;
}

export interface IdentityVerdict {
  status: Exclude<FacilityReviewStatus, "linked">;
  basis: IdentityBasis | null;
  reasons: ReviewReason[];
  /** Resolved business name (prefix only) when it differs from the page-derived name. */
  resolvedName: string | null;
  /** Operator the identity resolved to (may differ from facilities.operator_org_id, which is never changed). */
  resolvedOperatorOrgId: string | null;
  /** Shown for review on list pages; never applied automatically. */
  suggestedName: string | null;
  /** The basis the page rules alone give (before rep decisions / confirmations). */
  ruleBasis?: IdentityBasis | null;
  /** The page only names its publisher (rule "publisher_page"): that domain is not the site's own. */
  publisherDomain?: string | null;
}

const SITE_UNVERIFIED: ReviewReason = {
  code: "site_unverified",
  text: "Site unverified: no street address is documented for this location, so who operates it and what happens there are not confirmed.",
};

function verdict(
  status: IdentityVerdict["status"],
  basis: IdentityBasis | null,
  reasons: ReviewReason[] = [],
  extra: Partial<Pick<IdentityVerdict, "resolvedName" | "resolvedOperatorOrgId" | "suggestedName">> = {},
): IdentityVerdict {
  return {
    status,
    basis,
    reasons,
    resolvedName: extra.resolvedName ?? null,
    resolvedOperatorOrgId: extra.resolvedOperatorOrgId ?? null,
    suggestedName: extra.suggestedName ?? null,
  };
}

function pathOf(url: string | null): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

/**
 * Rules I0–I9 for one facility. Pure: the same input always yields the same verdict. Rep decisions and I0 set the
 * status and basis; the name / operator the rules resolve from the page is kept (a rep rename replaces the name).
 */
export function classifyIdentity(input: IdentityInput): IdentityVerdict {
  const rules = classifyByRules(input);
  const op = rules.resolvedOperatorOrgId ?? input.operatorOrgId;
  const keep = { resolvedName: rules.resolvedName, resolvedOperatorOrgId: op, ruleBasis: rules.basis };
  const pub = { ruleBasis: rules.basis, publisherDomain: rules.publisherDomain ?? null };
  if (input.decision?.kind === "reject") {
    return { ...verdict("needs_review", "unresolved", [{ code: "rep_rejected", text: "A rep marked this record as not a real site." }], keep), ...pub };
  }
  if (input.decision?.kind === "rename" && input.decision.name) {
    return { ...verdict("eligible", "rep_confirmed", [], { ...keep, resolvedName: squish(input.decision.name) }), ...pub };
  }
  if (input.decision?.kind === "confirm" || input.repConfirmed) return { ...verdict("eligible", "rep_confirmed", [], keep), ...pub };
  return { ...rules, ...pub };
}

/** I1–I9 (no rep input). */
function classifyByRules(input: IdentityInput): IdentityVerdict {
  const name = namePrefix(input.name);
  const located = !!input.addressLine || input.hasPoint;
  const op = input.operatorOrgId;
  // I1
  if (input.curated) {
    return located ? verdict("eligible", "curated", [], { resolvedOperatorOrgId: op }) : verdict("needs_review", "curated", [SITE_UNVERIFIED], { resolvedOperatorOrgId: op });
  }
  if (!located) return verdict("needs_review", "unresolved", [SITE_UNVERIFIED], { resolvedOperatorOrgId: op });
  // No page states the address: the record was not named from a page title (imported or entered elsewhere).
  if (!input.primary) return verdict("eligible", null, [], { resolvedOperatorOrgId: op });

  const { title, url } = input.primary;
  const domain = input.primary.domain ?? urlDomain(url);
  const platform = isPlatformDomain(domain);
  const path = pathOf(url);

  // I2: list, directory or map pages never name a facility.
  if (LIST_TITLE.test(title ?? "") || (platform && !SINGLE_PROFILE_PATH.test(path))) {
    if (!LIST_TITLE.test(title ?? "") && domain && JOB_BOARD_DOMAIN.test(domain)) {
      // A job posting on a job board: the address is a work location, the page is not a site listing.
      return verdict("needs_review", "unresolved", [
        {
          code: "job_posting_address",
          text: `Address from a job posting on ${domain}, not a site listing: the posting does not show who operates this location or what work happens there. The source is kept for review.`,
        },
      ]);
    }
    const kind = /map\b/i.test(title ?? "") ? "map" : "directory or list";
    return verdict(
      "needs_review",
      "unresolved",
      [
        {
          code: "directory_or_map_page",
          text: `Identity unresolved: "${truncate(title ?? name, 90)}" (${domain ?? "source"}) is a ${kind} page, not one business. The source is kept for review.`,
        },
      ],
      { suggestedName: suggestedNameFrom(input.primaryQuotes) },
    );
  }

  const reasons: ReviewReason[] = [];
  // I3: returns / policy page.
  if (POLICY_PATH.test(path)) {
    reasons.push({
      code: "returns_or_policy_address",
      text: `Address printed on a returns or policy page (${domain ?? "source"}${path.split("?")[0]}); the page owner is not shown to operate this site.`,
    });
  }
  // I4: social post / event.
  if (domain && SOCIAL_DOMAIN.test(domain) && input.primaryQuotes.some((q) => EVENT_SIGNAL.test(q ?? ""))) {
    reasons.push({ code: "event_or_post_address", text: "Address taken from a social post or event announcement, not a site listing." });
  }
  // I5: another source for this address names a different employer, and not the operator.
  if (input.operatorName) {
    for (const s of input.otherSources) {
      const t = s.title ?? "";
      if (!t) continue;
      const named = input.orgs.filter((o) => o.id !== op && namesMentioned(t, [o.name, ...(o.aliases ?? [])]).length > 0);
      if (named.length && !namesMentioned(t, [input.operatorName]).length) {
        reasons.push({
          code: "operator_conflict",
          text: `Another source for this address (${s.domain ?? "source"}) names ${named.map((o) => o.name).join(", ")}, not ${input.operatorName}.`,
        });
        break;
      }
    }
  }
  if (reasons.length) return verdict("needs_review", "unresolved", reasons);

  // I6: one business on a platform.
  if (platform) return verdict("eligible", "single_listing", [], { resolvedOperatorOrgId: op });

  // I7: the page's own site names the business (a bare lowercase domain label is not a name: see I8).
  const label = domainLabel(domain);
  if (domain && name !== label && domainMatchesName(domain, name)) {
    // …unless the site is only the page's publisher: a news or event page titled "<Business> … | <Publisher>" that
    // prints <Business> with the address, not the publisher's name, is about another business (third-party page).
    const subject = otherBusinessAtAddress(title, name, input.addressLine, input.primaryQuotes, input.city);
    if (subject) {
      return {
        ...verdict(
          "needs_review",
          "unresolved",
          [
            {
              code: "publisher_page",
              text: `Identity unresolved: "${truncate(name, 60)}" publishes this page (${domain}); the page prints ${truncate(subject, 60)} at this address, not ${truncate(name, 60)}. Confirm who operates the site.`,
            },
          ],
          { suggestedName: subject },
        ),
        publisherDomain: domain,
      };
    }
    return verdict("eligible", "own_site", [], { resolvedOperatorOrgId: op });
  }

  // I8: generic page label, bare domain label or tagline.
  const generic = GENERIC_LABEL.test(name) || name === label;
  const tagline = !generic && name.split(/\s+/).length >= 4 && TAGLINE.test(name);
  if (generic || tagline) {
    const what = generic ? "page label" : "tagline";
    if (domain) {
      const byDomain = input.orgs
        .filter(
          (o) =>
            !!o.domain &&
            domainIs(domain, o.domain) &&
            !GENERIC_LABEL.test(o.name) &&
            normalizeOrgName(o.name) !== normalizeOrgName(name) &&
            o.name.toLowerCase() !== label &&
            !(TAGLINE.test(o.name) && o.name.split(/\s+/).length >= 4),
        )
        .sort((a, b) => (b.domain ?? "").length - (a.domain ?? "").length || Number(b.id === op) - Number(a.id === op) || a.id.localeCompare(b.id))[0];
      if (byDomain) return verdict("eligible", "domain_org", [], { resolvedName: byDomain.name, resolvedOperatorOrgId: byDomain.id });
      const fromText = nameFromPageText(input.allQuotes, domain);
      if (fromText && normalizeOrgName(fromText) !== normalizeOrgName(name)) return verdict("eligible", "page_text", [], { resolvedName: fromText, resolvedOperatorOrgId: op });
    }
    return verdict("needs_review", "unresolved", [
      { code: generic ? "generic_page_title" : "tagline_title", text: `Identity unresolved: "${truncate(name, 80)}" is a ${what}, not a business name tied to this address.` },
    ]);
  }

  // I9: a third-party page that prints the business name with the address.
  if (name.length >= 3 && input.primaryQuotes.some((q) => namesMentioned(q ?? "", [name]).length > 0)) {
    return verdict("eligible", "named_with_address", [], { resolvedOperatorOrgId: op });
  }
  // The facility's own website is the page's domain.
  const site = urlDomain(input.website);
  if (domain && site && (domainIs(domain, site) || domainIs(site, domain))) return verdict("eligible", "own_site", [], { resolvedOperatorOrgId: op });

  return verdict("needs_review", "unresolved", [
    { code: "unresolved_identity", text: `Identity unresolved: "${truncate(name, 80)}" is not tied to an operator by its own site, a single listing or the page text.` },
  ]);
}

/* ------------------------------------------------------------------ */
/* Loading stored records                                              */
/* ------------------------------------------------------------------ */

interface FacRow {
  id: string;
  name: string;
  operator_org_id: string | null;
  address_line: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  website: string | null;
  provenance: Provenance;
  created_at: string;
}

interface EvRow {
  subject_id: string;
  field: string;
  quote: string | null;
  source_id: string | null;
  provenance: Provenance;
  run_id: string | null;
  s_title: string | null;
  s_url: string | null;
  s_domain: string | null;
}

export interface FacilityDecision {
  kind: "confirm" | "reject" | "rename";
  name: string | null;
  decidedAt: string;
}

/** Latest confirm / reject / rename decision per facility (a rename also confirms the identity). */
export function facilityDecisions(db: DB): Map<string, FacilityDecision> {
  const rows = db
    .prepare(
      `SELECT subject_key, decision, value_json, decided_at FROM review_decisions
       WHERE subject_type = 'facility' AND decision IN ('confirm','reject','rename') ORDER BY decided_at, id`,
    )
    .all() as { subject_key: string; decision: "confirm" | "reject" | "rename"; value_json: string | null; decided_at: string }[];
  const out = new Map<string, FacilityDecision>();
  const renames = new Map<string, string>();
  for (const r of rows) {
    const name = parseJson<{ name?: string } | null>(r.value_json, null)?.name ?? null;
    if (r.decision === "rename" && name) renames.set(r.subject_key, name);
    out.set(r.subject_key, { kind: r.decision, name: r.decision === "rename" ? name : null, decidedAt: r.decided_at });
  }
  // A later confirm keeps an earlier rename's name.
  for (const [k, d] of out) if (d.kind === "confirm" && renames.has(k)) out.set(k, { ...d, kind: "rename", name: renames.get(k)! });
  return out;
}

export interface IdentityEvaluation extends IdentityVerdict {
  facilityId: string;
  /** Full display name ("Hodo — Oakland site") when it differs from the stored name; null = the stored name. */
  displayName: string | null;
  /** Domains the facility's own identity rests on (website, operator, resolved operator, own address pages). */
  ownDomains: string[];
}

/** Evaluate identity for every facility (or the given ids) from stored records. Never writes. */
export function evaluateIdentities(db: DB, facilityIds: string[] | null = null): Map<string, IdentityEvaluation> {
  const facs = (db.prepare(`SELECT id, name, operator_org_id, address_line, city, lat, lng, website, provenance, created_at FROM facilities ORDER BY created_at, id`).all() as FacRow[]).filter(
    (f) => !facilityIds || facilityIds.includes(f.id),
  );
  const out = new Map<string, IdentityEvaluation>();
  if (!facs.length) return out;

  const orgRows = db.prepare(`SELECT id, name, domain FROM organizations`).all() as { id: string; name: string; domain: string | null }[];
  const aliasRows = db.prepare(`SELECT org_id, alias FROM org_aliases`).all() as { org_id: string; alias: string }[];
  const aliasesBy = new Map<string, string[]>();
  for (const a of aliasRows) aliasesBy.set(a.org_id, [...(aliasesBy.get(a.org_id) ?? []), a.alias]);
  const orgs: IdentityOrg[] = orgRows.map((o) => ({ id: o.id, name: o.name, domain: o.domain, aliases: aliasesBy.get(o.id) ?? [] }));
  const orgById = new Map(orgs.map((o) => [o.id, o]));

  const evRows = db
    .prepare(
      `SELECT e.subject_id, e.field, e.quote, e.source_id, e.provenance, e.run_id, s.title AS s_title, s.url AS s_url, s.domain AS s_domain
       FROM evidence e LEFT JOIN sources s ON s.id = e.source_id
       WHERE e.subject_type = 'facility' ORDER BY e.created_at, e.id`,
    )
    .all() as EvRow[];
  const evBy = new Map<string, EvRow[]>();
  for (const e of evRows) evBy.set(e.subject_id, [...(evBy.get(e.subject_id) ?? []), e]);

  const confirmed = new Set(
    (
      db
        .prepare(
          `SELECT facility_id AS id FROM call_activities WHERE reached_person = 1
           UNION SELECT facility_id FROM contact_routes WHERE provenance IN ('manual','call')
           UNION SELECT facility_id FROM contacts WHERE facility_id IS NOT NULL AND provenance IN ('manual','call')
           UNION SELECT subject_id FROM evidence WHERE subject_type = 'facility' AND status IN ('rep_confirmed','call_confirmed')`,
        )
        .all() as { id: string }[]
    ).map((r) => r.id),
  );
  const crmLinked = new Set((db.prepare(`SELECT DISTINCT facility_id AS id FROM import_rows WHERE facility_id IS NOT NULL`).all() as { id: string }[]).map((r) => r.id));
  const decisions = facilityDecisions(db);

  for (const f of facs) {
    const evs = evBy.get(f.id) ?? [];
    const addressEvs = evs.filter((e) => e.field === "address");
    const prefix = namePrefix(f.name);
    const site = urlDomain(f.website);
    const op = f.operator_org_id ? orgById.get(f.operator_org_id) ?? null : null;
    // Address sources, the site's own pages first, then non-platform pages, then the rest (each source once).
    const seen = new Set<string>();
    const sources: (IdentitySource & { id: string })[] = [];
    for (const e of addressEvs) {
      if (!e.source_id || seen.has(e.source_id)) continue;
      seen.add(e.source_id);
      sources.push({ id: e.source_id, title: e.s_title, url: e.s_url, domain: e.s_domain ?? urlDomain(e.s_url) });
    }
    const ownSource = (s: IdentitySource) =>
      !!s.domain && !isPlatformDomain(s.domain) && ((!!site && domainIs(s.domain, site)) || (!!op?.domain && domainIs(s.domain, op.domain)) || domainMatchesName(s.domain, prefix));
    const score = (s: IdentitySource) => (ownSource(s) ? 2 : 0) + (isPlatformDomain(s.domain) ? 0 : 1);
    const ranked = sources
      .map((s, i) => ({ s, i }))
      .sort((a, b) => score(b.s) - score(a.s) || a.i - b.i)
      .map((x) => x.s);
    const primary = ranked[0] ?? null;
    const curated = f.provenance === "saved" || f.provenance === "import" || crmLinked.has(f.id) || addressEvs.some((e) => e.provenance === "saved" && !e.run_id);
    const repConfirmed = f.provenance === "manual" || f.provenance === "call" || confirmed.has(f.id);
    const d = decisions.get(f.id) ?? null;
    const v = classifyIdentity({
      name: f.name,
      city: f.city,
      addressLine: f.address_line,
      hasPoint: f.lat != null && f.lng != null,
      provenance: f.provenance,
      website: f.website,
      operatorOrgId: f.operator_org_id,
      operatorName: op?.name ?? null,
      repConfirmed,
      curated,
      primary,
      otherSources: ranked.slice(1),
      primaryQuotes: primary ? evs.filter((e) => e.source_id === primary.id && e.quote).map((e) => e.quote as string) : [],
      allQuotes: evs.filter((e) => e.quote).map((e) => e.quote as string),
      orgs,
      decision: d ? { kind: d.kind, name: d.name } : null,
    });
    const display = v.resolvedName ? displayNameFor(v.resolvedName, f.name, f.city) : null;
    const resolvedOp = v.resolvedOperatorOrgId ? orgById.get(v.resolvedOperatorOrgId) ?? null : null;
    const ownDomains = new Set<string>();
    if (site && !isPlatformDomain(site)) ownDomains.add(site);
    for (const o of [op, resolvedOp]) if (o?.domain && !isPlatformDomain(o.domain)) ownDomains.add(o.domain);
    const rb = v.ruleBasis ?? v.basis;
    if (primary?.domain && !isPlatformDomain(primary.domain) && (rb === "own_site" || rb === "domain_org" || rb === "page_text" || ownSource(primary)))
      ownDomains.add(primary.domain);
    // A publisher's domain (and the website / operator research derived from it) is not the site's own.
    if (v.publisherDomain) for (const d of [...ownDomains]) if (domainIs(d, v.publisherDomain) || domainIs(v.publisherDomain, d)) ownDomains.delete(d);
    out.set(f.id, {
      ...v,
      facilityId: f.id,
      displayName: display && display !== f.name ? display : null,
      ownDomains: [...ownDomains],
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Pass: write the identity columns                                    */
/* ------------------------------------------------------------------ */

export interface IdentityPassResult {
  /** Facilities whose identity_basis / display_name / suggested_name changed. */
  changed: number;
  changedIds: string[];
  identities: Map<string, IdentityEvaluation>;
}

/**
 * Evaluate every facility and write identity_basis, display_name and suggested_name where they differ (never
 * facilities.name). The review status itself is written by the duplicates pass, which combines identity and duplicates.
 */
export function runIdentityPass(db: DB, precomputed?: Map<string, IdentityEvaluation> | null): IdentityPassResult {
  // The evaluation reads names, addresses, quotes, sources, decisions and confirmations — never evidence acceptance — so
  // an evaluation made just before the evidence pass is still current here.
  const identities = precomputed ?? evaluateIdentities(db);
  const cur = new Map(
    (db.prepare(`SELECT id, identity_basis, display_name, suggested_name FROM facilities`).all() as {
      id: string;
      identity_basis: string | null;
      display_name: string | null;
      suggested_name: string | null;
    }[]).map((r) => [r.id, r]),
  );
  const upd = db.prepare(`UPDATE facilities SET identity_basis = ?, display_name = ?, suggested_name = ? WHERE id = ?`);
  const changedIds: string[] = [];
  for (const [id, v] of identities) {
    const c = cur.get(id);
    if (!c) continue;
    if (c.identity_basis === v.basis && c.display_name === v.displayName && c.suggested_name === v.suggestedName) continue;
    upd.run(v.basis, v.displayName, v.suggestedName, id);
    changedIds.push(id);
  }
  return { changed: changedIds.length, changedIds, identities };
}

/* ------------------------------------------------------------------ */
/* Write path: identity of a page before its organization is stored    */
/* ------------------------------------------------------------------ */

export interface PageIdentity {
  /** directory: a list / map page, or a third-party page whose domain-matching title segment is only its publisher (no
   * organization is created from its title); domain_org: an existing organization owns
   * the page's domain; page_text: a name printed on the page matches the domain; named: anything else (current rules). */
  kind: "directory" | "domain_org" | "page_text" | "named";
  orgId: string | null;
  name: string;
}

/**
 * Identity of a fetched page before discovery stores a site from it (U1 §2.1 "new runs"): a directory or map title
 * never becomes an organization, and a generic label / bare domain label / tagline resolves to the organization that
 * owns the domain or to the name printed on the page. The facility itself is still stored (with its source) and the
 * revalidation pass decides its review status.
 */
export function pageIdentity(db: DB, page: { title: string | null; url: string; domain: string | null; text: string }, business: string): PageIdentity {
  const domain = page.domain ?? urlDomain(page.url);
  const path = pathOf(page.url);
  if (LIST_TITLE.test(page.title ?? "") || (isPlatformDomain(domain) && !SINGLE_PROFILE_PATH.test(path))) return { kind: "directory", orgId: null, name: business };
  if (!domain || isPlatformDomain(domain)) return { kind: "named", orgId: null, name: business };
  const label = domainLabel(domain);
  if (business !== label && domainMatchesName(domain, business)) {
    // The domain-matching title segment is only the publisher when another segment names the business the page prints
    // with a street address ("<Business> opens on … | <Publisher>"): the publisher never becomes the site's operator.
    const addressLines = page.text.split(/\n+/).filter((l) => /\b\d{2,6}[A-Za-z]?\s+(?:[NSEW]\.?\s+)?[A-Z0-9][A-Za-z]/.test(l));
    if (otherBusinessAtAddress(page.title, business, null, addressLines, null)) return { kind: "directory", orgId: null, name: business };
    return { kind: "named", orgId: null, name: business };
  }
  const generic = GENERIC_LABEL.test(business) || business === label;
  const tagline = !generic && business.split(/\s+/).length >= 4 && TAGLINE.test(business);
  if (!generic && !tagline) return { kind: "named", orgId: null, name: business };
  const orgs = db.prepare(`SELECT id, name, domain FROM organizations WHERE domain IS NOT NULL`).all() as { id: string; name: string; domain: string }[];
  const owner = orgs
    .filter((o) => domainIs(domain, o.domain) && !GENERIC_LABEL.test(o.name) && normalizeOrgName(o.name) !== normalizeOrgName(business) && o.name.toLowerCase() !== label)
    .sort((a, b) => b.domain.length - a.domain.length || a.id.localeCompare(b.id))[0];
  if (owner) return { kind: "domain_org", orgId: owner.id, name: owner.name };
  const fromText = nameFromPageText(page.text.split(/\n+/), domain);
  if (fromText && normalizeOrgName(fromText) !== normalizeOrgName(business)) return { kind: "page_text", orgId: null, name: fromText };
  return { kind: "named", orgId: null, name: business };
}
