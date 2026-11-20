/**
 * U1 — READ-ONLY simulation of the proposed credibility rules against the snapshot of the real workspace.
 *
 *   cd c:/Users/zuyua/Formic/sdr_tool && node_modules/.bin/tsx <this file>
 *
 * Opens the snapshot with { readonly: true } + PRAGMA query_only. Never touches ./data. Imports the app's own pure
 * modules (taxonomy, matcher, operating-fact collection, org sets) so the "after" pass runs the existing pipeline
 * with the new acceptance / identity / duplicate / classification rules layered on top. No company names are
 * hard-coded in any rule; the only names below are inside the clearly labeled synthetic CONTROLS section.
 */
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const ROOT = "c:/Users/zuyua/Formic/sdr_tool";
const SNAP = "C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/realdb/snapshot.sqlite";
const LENIENT = process.env.U1_POLICY === "lenient";
const OUT = "C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/audit/" + (LENIENT ? "U1-simulation-lenient.json" : "U1-simulation.json");
const AS_OF = "2026-11-19";

const require = createRequire(path.join(ROOT, "package.json"));
const Database = require("better-sqlite3");
const imp = (p: string) => import(pathToFileURL(path.join(ROOT, p)).href);

const db = new Database(SNAP, { readonly: true, fileMustExist: true });
db.pragma("query_only = ON");

const tax = await imp("src/lib/research/taxonomy.ts");
const matching = await imp("src/lib/research/matching.ts");
const briefMod = await imp("src/lib/research/brief.ts");
const orgset = await imp("src/lib/research/orgset.ts");
const rutil = await imp("src/lib/research/researchUtil.ts");
const text = await imp("src/lib/util/text.ts");
const readMod = await imp("src/lib/read.ts");
const defs = await imp("src/lib/batch/definitions.ts");

type Row = Record<string, any>;
const all = (sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as Row[];
const one = (sql: string, ...p: unknown[]) => db.prepare(sql).get(...p) as Row | undefined;

/* ------------------------------------------------------------------ */
/* Load                                                                */
/* ------------------------------------------------------------------ */

const facilities = all(`SELECT * FROM facilities ORDER BY created_at, id`);
const facById = new Map(facilities.map((f) => [f.id, f]));
const orgs = all(`SELECT * FROM organizations`);
const orgById = new Map(orgs.map((o) => [o.id, o]));
const aliases = all(`SELECT org_id, alias FROM org_aliases`);
const sources = all(`SELECT * FROM sources`);
const srcById = new Map(sources.map((s) => [s.id, s]));
const evidence = all(`SELECT * FROM evidence ORDER BY created_at, id`);
const evById = new Map(evidence.map((e) => [e.id, e]));
const tags = all(`SELECT * FROM facility_tags ORDER BY rowid`);
const contacts = all(`SELECT * FROM contacts ORDER BY created_at, id`);
const routes = all(
  `SELECT r.*, p.e164, p.display, p.kind AS phone_kind FROM contact_routes r LEFT JOIN phone_numbers p ON p.id = r.phone_id ORDER BY r.created_at, r.id`,
);
const searches = all(`SELECT s.*, r.slot FROM saved_searches s LEFT JOIN runs r ON r.id = s.run_id ORDER BY s.created_at, s.id`);
const results = all(`SELECT * FROM search_results ORDER BY saved_search_id, rank`);
const briefs = all(`SELECT b.*, r.slot FROM briefs b LEFT JOIN runs r ON r.id = b.run_id ORDER BY r.slot`);

const prefixOf = (name: string) => String(name).split(" — ")[0];
const domainOf = (u: string | null | undefined) => rutil.urlDomain(u ?? null) as string | null;
const PLATFORM =
  /(?:^|\.)(?:yelp|linkedin|facebook|instagram|twitter|x|youtube|wikipedia|mapquest|yellowpages|bbb|manta|zoominfo|crunchbase|glassdoor|indeed|google|tripadvisor|foursquare|nextdoor|bizapedia|opencorporates|dnb|bloomberg|buzzfile|rocketreach|leadiq|wiza|jobvite|greenhouse|lever)\.[a-z.]+$/i;

/** Domains that are the subject's own (facility website, operator / brand / parent domains, subdomains included). */
function ownDomainsForFacility(f: Row): string[] {
  const out = [domainOf(f.website)];
  for (const e of evidence.filter((x) => x.subject_type === "facility" && x.subject_id === f.id && x.field === "address")) {
    const d = srcById.get(e.source_id)?.domain;
    if (d && !PLATFORM.test(d)) out.push(d);
  }
  for (const id of [f.operator_org_id, f.brand_org_id, f.parent_org_id]) if (id) out.push(orgById.get(id)?.domain ?? null);
  return [...new Set(out.filter((d): d is string => !!d))];
}
function ownDomainsForOrg(orgId: string): string[] {
  const d = orgById.get(orgId)?.domain;
  return d ? [d] : [];
}
const isOwn = (domain: string | null, owns: string[]) => !!domain && owns.some((o) => rutil.domainIs(domain, o));

/* ------------------------------------------------------------------ */
/* 1. EVIDENCE ACCEPTANCE                                               */
/* ------------------------------------------------------------------ */

type Verdict = "accepted" | "weak" | "rejected";
interface EvVerdict {
  verdict: Verdict;
  reason: string;
}
const OPERATING = new Set(["product", "work_step", "pack_format", "process", "facility_type"]);

/** Markdown → plain text the matcher should see: link text kept, URLs / image targets / list + heading markers removed. */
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

const FT_RE: Record<string, RegExp> = {
  production_plant: /\b(?:plants?|factor(?:y|ies)|bakery|bakeries|roaster(?:y|ies)|brewery|creamery|facility|facilities|production|manufactur\w*|processing)\b/i,
  distribution_center: /\b(?:warehouses?|distribution|cross-?docks?)\b/i,
  fulfillment_center: /\b(?:fulfil+ment|3pl)\b/i,
  co_packer: /\bco-?pack\w*|co-?manufactur\w*|contract (?:pack|manufactur)\w*/i,
};

/** First index of the claimed value in the text (taxonomy-aware), or -1. */
function termIndex(t: string, field: string, value: string): number {
  if (!t) return -1;
  if (field === "facility_type") {
    const re = FT_RE[value];
    if (!re) return -2; // non-standard value: not checked
    const m = re.exec(t);
    return m ? m.index : -1;
  }
  const hit = (tax.findTaxonomyHits(t) as { kind: string; value: string; index: number }[]).find((h) => h.value === value);
  return hit ? hit.index : -1;
}

const ALLERGENS = /\b(?:peanuts?|tree nuts|nuts|milk|dairy|eggs?|wheat|soy|fish|shellfish|crustaceans?|sesame|gluten|mustard|sulfites|sulphites)\b/gi;
const NAV_WORDS = /\b(?:careers|tours|shop|contact|about|faq|login|cart|blog|menu|home|events|wholesale|account|search)\b/gi;
const SERVICE_VERB = /\b(?:ship(?:s|ping|ped)?|handl\w*|stor(?:e|es|ing|age)|fulfil\w*|manag\w*|deliver\w*|webstores?|partner\w*|for (?:brands|clients|customers))\b/i;
const VERB_HINT =
  /\b(?:is|are|was|were|be|been|has|have|had|makes?|made|produc\w+|bakes?|baked|roasts?|crafts?|creat\w+|offers?|operat\w+|runs?|ships?|packs?|support\w*|employ\w*|deliver\w*|seal\w*|wrap\w*|deposit\w*|loaded|pumped|takes?|added|features?|expects?|could|will|can|we|our)\b/i;

function nameSpansRemoved(t: string, extraNames: string[]): string {
  let s = t.replace(/[’‘`]/g, "'").replace(/'s'/g, "'s");
  const names = [
    ...orgs.map((o) => o.name),
    ...aliases.map((a) => a.alias),
    ...facilities.map((f) => prefixOf(f.name)),
    ...extraNames,
  ]
    .filter((n) => n && n.length >= 4)
    .map((n) => String(n).replace(/[’‘`]/g, "'"))
    .sort((a, b) => b.length - a.length);
  for (const n of names) s = s.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  // Title-Case spans that end in a corporate suffix ("Engelhart Gourmet Foods, Inc.") are names, not claims.
  s = s.replace(/\b(?:[A-Z][\w'&.-]*\s+){0,5}(?:Inc\.?|LLC|Co\.|Company|Corp\.?|Foods|Limited|Ltd\.?)(?=[\s,.;:)]|$)(?:,?\s*(?:Inc\.?|LLC))?/g, " ");
  return s;
}

function isHeadingLike(t: string): boolean {
  const words = t.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  if (!words.length || words.length > 10) return false;
  const connectors = /^(?:of|and|for|with|in|the|a|an|&|to|at|on|by)$/i;
  const content = words.filter((w) => !connectors.test(w));
  if (!content.length) return false;
  const caps = content.filter((w) => /^[A-Z0-9]/.test(w.replace(/^[("'“]+/, ""))).length;
  return caps / content.length >= 0.85 && !VERB_HINT.test(t.replace(/\b[A-Z][a-z]+\b/g, (w) => (/^(Is|Are|We|Our)$/.test(w) ? w : "")));
}

export function classifyEvidence(e: Row, ownDomains: string[], sourceDomainOverride: string | null = null): EvVerdict {
  if (!OPERATING.has(e.field)) return { verdict: "accepted", reason: "not an operating claim (unchanged)" };
  if (!e.value) return { verdict: "accepted", reason: "no value (unchanged)" };
  const raw: string = (e.quote ?? "").trim();
  if (!raw) return { verdict: e.status === "hypothesis" ? "weak" : "accepted", reason: "no quote (status kept)" };
  const src = e.source_id ? srcById.get(e.source_id) : null;
  const sd = sourceDomainOverride ?? src?.domain ?? domainOf(src?.url);
  const own = isOwn(sd, ownDomains);
  const t = stripMarkdown(raw);
  const value: string = String(e.value).toLowerCase().trim();
  const urlWords = raw.replace(/https?:\/\/[^\s)"]+/g, (u) => " " + u.replace(/^https?:\/\/[^/]+/, "").replace(/[\/\-_.:?=&#]+/g, " ") + " ");
  const iRaw = termIndex(stripMarkdown(urlWords.replace(/\]\(([^)]*)\)/g, "] $1 ")), e.field, value); // URL words kept as text
  const i = termIndex(t, e.field, value);
  if (/\b(?:built with|powered by|all rights reserved|©|cookie policy|privacy policy|terms of (?:use|service))\b/i.test(raw))
    return { verdict: "rejected", reason: "site boilerplate / footer" };
  if (i === -2) return { verdict: "accepted", reason: "non-standard facility type (unchanged)" };
  if (i === -1 && iRaw >= 0) return { verdict: "rejected", reason: "term only inside a URL / image file name" };
  if (/^\s*(?:[-*+]\s*)?\[[^\]]+\]\([^)]+\)\s*$/.test(raw))
    return own ? { verdict: LENIENT && e.field === "product" ? "accepted" : "weak", reason: "site menu link on own domain (catalog hint only)" } : { verdict: "rejected", reason: "navigation link" };
  if (/^\s*!\[/.test(raw)) return own ? { verdict: "weak", reason: "image caption on own domain" } : { verdict: "rejected", reason: "image caption" };
  if (i === -1)
    return e.provenance === "saved" && !e.run_id
      ? { verdict: "accepted", reason: "curated paraphrase of the quote (saved record)" }
      : { verdict: "weak", reason: "claim term not found in the excerpt" };
  const sent = t;
  const before = sent.slice(Math.max(0, i - 30), i);
  const after = sent.slice(i, i + 60);
  if (/\b(?:no|not|never|without|non|cannot|can't|don't|doesn't|do not|does not|isn't|aren't)[\s\w,'’-]{0,25}$/i.test(before) || /\bno-$/i.test(before))
    return { verdict: "rejected", reason: "negated" };
  if (/^[\w\s-]{0,30}\b(?:is|are)\s+not\s+(?:allowed|accepted|available|permitted|offered)\b/i.test(after)) return { verdict: "rejected", reason: "negated" };
  const allergens = new Set((sent.match(ALLERGENS) ?? []).map((x) => x.toLowerCase()));
  if (allergens.size >= 3 && (e.field === "product" || e.field === "process")) {
    const span = sent.search(ALLERGENS);
    if (span >= 0 && i >= span - 15) return { verdict: "rejected", reason: "allergen / ingredient list" };
  }
  if (/\b(?:contains|may contain|ingredients?)\b[^.]{0,40}$/i.test(before)) return { verdict: "rejected", reason: "allergen / ingredient list" };
  if (/\b(?:more|less|grams? of|high in|low in|rich in|source of|packed with)\s+$/i.test(before) && /^(?:protein|fiber|fat|sugar)/i.test(after))
    return { verdict: "rejected", reason: "nutrient claim, not a product line" };
  if (/\b(?:discount|perks?|benefits?|401\s?\(?k\)?|paid time off|pto|bonus(?:es)?|skills|certifications?|qualifications?|requirements?|forklift|pallet jack)\b/i.test(sent))
    return { verdict: "rejected", reason: "job-posting perk / requirement" };
  if (/\b(?:issue of|excerpt from|reprinted from|published in|magazine|journal)\b/i.test(sent.slice(0, i)) && /^[A-Z]/.test(sent.slice(i)))
    return { verdict: "rejected", reason: "publication / magazine title" };
  if (/^[\w\s&]{0,25}\b(?:hall of fame|association|award|society|council)\b/i.test(sent.slice(i)) && /^[A-Z]/.test(sent.slice(i)))
    return { verdict: "rejected", reason: "award / association name" };
  if (/^(?:enclose|include|wrap|pack|ship|return|send|place|print|attach|mail|label|tape)\b/i.test(sent)) return { verdict: "rejected", reason: "instruction to the reader (returns / shipping policy)" };
  if (e.field === "product" && SERVICE_VERB.test(sent) && /(?:\be\.g\.|\bsuch as\b|\bincluding\b|\bfor example\b|\blike\b)[^.]{0,80}$/i.test(sent.slice(0, i)))
    return { verdict: "rejected", reason: "client / handled-goods example, not the company's own product" };
  if (/\s(?:elevator|conveyor|loader|truck|lift)\b/i.test(after.slice(0, 25)) && (e.field === "pack_format" || e.field === "product"))
    return { verdict: "rejected", reason: "equipment compound noun, not a pack format" };
  if (e.field === "facility_type" && /\b(?:made from|grown|green|house|power)\s+plants?\b|plants?[\s-]based/i.test(sent)) return { verdict: "rejected", reason: "botanical / power plant, not a production plant" };
  // Weak tiers: true but not an affirmative statement about operations at this scope.
  if (termIndex(nameSpansRemoved(t, []), e.field, value) === -1) return { verdict: LENIENT && e.field === "product" && e.subject_type === "facility" ? "accepted" : "weak", reason: "term only in a business / brand name" };
  if (/\$\s?\d[\d,]*/.test(sent) && /\b(?:wrapper|slicer|mixer|oven|filler|bagger|cartoner|palletizer|sealer|machine|line)\b/i.test(sent))
    return { verdict: "accepted", reason: "equipment inventory line (dated record)" };
  if (/\b[A-Z']{2,}(?:\s+[A-Z'/]{2,}){2,}\b/.test(raw) && !/[a-z]/.test(raw.split(/\b[A-Z][a-z]/)[0] ?? "")) {
    // ALL-CAPS form label followed by its value ("DESCRIPTION OF COMPANY'S NEVADA OPERATIONS Cookie and Cracker Manufacturing").
    return { verdict: "accepted", reason: "form field in a filing" };
  }
  if (/^\s*title\s*:/i.test(raw)) return { verdict: "weak", reason: "page title only" };
  const navHits = (t.match(NAV_WORDS) ?? []).length;
  if (navHits >= 2 && t.split(/\s+/).length <= 8) return { verdict: "weak", reason: "navigation fragment" };
  if (isHeadingLike(t))
    return {
      verdict: "weak",
      reason:
        e.field === "product"
          ? "heading / product name only"
          : e.field === "facility_type"
            ? "heading / name only"
            : /\b(?:sliced|roasted|baked|smoked|cooked|oven)\b/i.test(t)
              ? "product-name descriptor, not a process statement"
              : "heading / title text only",
    };
  if (/\?\s*$/.test(t)) return { verdict: "weak", reason: "question without an answer" };
  if (/\b\d{1,2}\s?(?:am|pm)\s*[-–]\s*\d{1,2}\s?(?:am|pm)\b|\bfirst come\b|\bgiveaway\b/i.test(t)) return { verdict: "weak", reason: "event / promotion post" };
  if (/\b(?:is|are) an?\b[^.]{0,60}\b(?:company|brand|business|provider)\b/i.test(t) && e.subject_type === "facility")
    return { verdict: "weak", reason: "company description, not a statement about this site" };
  return { verdict: "accepted", reason: "affirmative excerpt" };
}

const evVerdict = new Map<string, EvVerdict>();
for (const e of evidence) {
  let owns: string[] = [];
  if (e.subject_type === "facility") owns = facById.get(e.subject_id) ? ownDomainsForFacility(facById.get(e.subject_id)!) : [];
  else if (e.subject_type === "organization") owns = ownDomainsForOrg(e.subject_id);
  evVerdict.set(e.id, classifyEvidence({ ...e }, owns));
}

/* ------------------------------------------------------------------ */
/* 2. FACILITY IDENTITY                                                 */
/* ------------------------------------------------------------------ */

const GENERIC_LABEL =
  /^(?:home(?: ?page)?|welcome|connect|contact(?: us)?|about(?: us)?|our (?:story|factory|company|team|products?)|locations?|visit(?: us)?|faqs?|shop|products?|careers|team|news|blog|press|wholesale|order online|menu|hours|services)$/i;
const LIST_TITLE = /^(?:best|top)\s+\d+\b|\bwith reviews\b|\bnear (?:me|you)\b|\bdirectory\b|\blistings?\b|\b(?:interactive|properties|property|site)\s+map\b|\bmap of\b|\bcompanies in\b/i;
const SINGLE_PROFILE_PATH = /\/mip\/|\/biz\/|\/business\/|\/company-profile|\/profile\/|-\d{5,}(?:[/?#]|$)/i;
const POLICY_PATH = /\/(?:pages\/)?(?:satisfaction-guarantee|returns?|shipping|refund|warranty|polic(?:y|ies)|terms)\b/i;
const TAGLINE = /^(?:the|a|an|our|we|your)\b|\b(?:everyone|raves?|best|delicious|love|welcome|taste|finest|favorite)\b/i;

interface Identity {
  status: "eligible" | "needs_review";
  basis: string;
  reasons: string[];
  resolvedName: string | null;
  resolvedOperatorOrgId: string | null;
  suggestion: string | null;
}

function addrEvidence(f: Row): Row[] {
  return evidence.filter((e) => e.subject_type === "facility" && e.subject_id === f.id && e.field === "address");
}
function curated(f: Row): boolean {
  return f.provenance === "saved" || addrEvidence(f).some((e) => e.provenance === "saved" && !e.run_id);
}

/** A name printed in the page text whose compact form equals (or prefixes, ≥4 chars) the page's domain label. */
function nameFromContent(quotes: string[], domain: string | null): string | null {
  if (!domain) return null;
  const label = domain.toLowerCase().split(".").slice(0, -1).join("").replace(/[^a-z0-9]/g, "");
  const cands = new Map<string, number>();
  for (const q of quotes) {
    const plain = stripMarkdown(q);
    const re = /\b([A-Z][\w']*(?:\s+[A-Z][\w']*){0,3})/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(plain))) {
      const words = m[1].split(/\s+/);
      for (let n = words.length; n >= 1; n--) {
        const cand = words.slice(0, n).join(" ");
        const compact = text.normalizeOrgName(cand).replace(/ /g, "");
        if (compact.length < 4) continue;
        if (compact === label || (label.startsWith(compact) && compact.length >= 4)) {
          cands.set(cand, (cands.get(cand) ?? 0) + (compact === label ? 10 : 1));
          break;
        }
      }
    }
  }
  const best = [...cands.entries()]
    .filter(([c, n]) => n >= 2 || text.normalizeOrgName(c).replace(/ /g, "") === label)
    .sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}

function identityOf(f: Row): Identity {
  const name = prefixOf(f.name);
  const reasons: string[] = [];
  const evs = addrEvidence(f);
  if (curated(f)) {
    if (!f.address_line) return { status: "needs_review", basis: "curated saved record", reasons: ["site unverified: no street address; operator at this site not stated"], resolvedName: null, resolvedOperatorOrgId: f.operator_org_id, suggestion: null };
    return { status: "eligible", basis: "curated saved record (hand-checked quotes)", reasons: [], resolvedName: null, resolvedOperatorOrgId: f.operator_org_id, suggestion: null };
  }
  const srcs = evs.map((e) => srcById.get(e.source_id)).filter(Boolean) as Row[];
  const primary = srcs[0];
  const title: string = primary?.title ?? "";
  const domain = primary?.domain ?? domainOf(primary?.url);
  const url: string = primary?.url ?? "";
  const quotes = evidence.filter((e) => e.subject_type === "facility" && e.subject_id === f.id && e.source_id === primary?.id).map((e) => e.quote ?? "");
  const platform = !!domain && PLATFORM.test(domain);
  // A. Directory / list / map pages never name a facility.
  if (LIST_TITLE.test(title) || (platform && !SINGLE_PROFILE_PATH.test(url) && !/\/company\/[^/]+\/?$/.test(url))) {
    const sugg = quotes.map((q) => stripMarkdown(q)).find((q) => isHeadingLike(q) && q.split(/\s+/).length <= 5 && !/\d/.test(q)) ?? null;
    return { status: "needs_review", basis: "directory / list / map page", reasons: [`identity unresolved: "${title}" (${domain}) is a ${/map/i.test(title) ? "map" : "directory / list"} page, not one business`], resolvedName: null, resolvedOperatorOrgId: null, suggestion: sugg };
  }
  // B. Return / shipping-policy addresses on a partner page.
  if (POLICY_PATH.test(url)) reasons.push(`address printed on a returns / policy page (${domain}${new URL(url).pathname}); the domain owner is not shown to operate it`);
  // C. Event / post addresses on social profiles.
  if (platform && /linkedin|facebook|instagram|x\./i.test(domain ?? "") && quotes.some((q) => /\b\d{1,2}\s?(?:am|pm)\b|\bfree\b|\bfirst come\b|\bjoin us\b/i.test(q)))
    reasons.push("address taken from a social post / event announcement, not a site listing");
  // D. Other address sources that name a different employer.
  const opName = f.operator_org_id ? orgById.get(f.operator_org_id)?.name : null;
  for (const s of srcs.slice(1)) {
    const t = `${s.title ?? ""}`;
    const named = orgs.filter((o) => o.id !== f.operator_org_id && rutil.namesMentioned(t, [o.name, ...aliases.filter((a) => a.org_id === o.id).map((a) => a.alias)]).length);
    if (named.length && opName && !rutil.namesMentioned(t, [opName]).length) reasons.push(`another source for this address (${s.domain}) names ${named.map((o) => o.name).join(", ")}, not ${opName}`);
  }
  if (reasons.length) return { status: "needs_review", basis: "operator unresolved", reasons, resolvedName: null, resolvedOperatorOrgId: null, suggestion: null };
  // E. Valid single-business listing on a platform.
  if (platform) return { status: "eligible", basis: `single-business listing (${domain})`, reasons: [], resolvedName: null, resolvedOperatorOrgId: f.operator_org_id, suggestion: null };
  // F. Own-site title that names the business (a bare lowercase domain label is not a name: see G).
  const domLabel = (domain ?? "").split(".").slice(0, -1).join(".");
  if (domain && name !== domLabel && rutil.domainMatchesName(domain, name)) return { status: "eligible", basis: "own-site title names the business", reasons: [], resolvedName: null, resolvedOperatorOrgId: f.operator_org_id, suggestion: null };
  // G. Generic page label / bare domain label / tagline → resolve from domain or page content, else review.
  const label = (domain ?? "").split(".").slice(0, -1).join(".");
  const generic = GENERIC_LABEL.test(name) || name === label;
  const tagline = !generic && name.split(/\s+/).length >= 4 && TAGLINE.test(name);
  if (generic || tagline) {
    const byDomain = domain ? orgs.find((o) => o.id !== f.operator_org_id && o.domain && rutil.domainIs(domain, o.domain)) : null;
    if (byDomain) return { status: "eligible", basis: `${generic ? "generic page title" : "tagline title"} → operator resolved by domain (${domain})`, reasons: [], resolvedName: byDomain.name, resolvedOperatorOrgId: byDomain.id, suggestion: null };
    const allQuotes = evidence.filter((e) => e.subject_type === "facility" && e.subject_id === f.id).map((e) => e.quote ?? "");
    const fromText = nameFromContent(allQuotes, domain);
    if (fromText) return { status: "eligible", basis: `${generic ? "generic page title / domain label" : "tagline title"} → operator name printed on the page and matching ${domain}`, reasons: [], resolvedName: fromText, resolvedOperatorOrgId: null, suggestion: null };
    return { status: "needs_review", basis: generic ? "generic page title" : "tagline title", reasons: [`identity unresolved: "${name}" is a ${generic ? "page label" : "tagline"}`], resolvedName: null, resolvedOperatorOrgId: null, suggestion: null };
  }
  if (domain && f.website) return { status: "eligible", basis: "own site", reasons: [], resolvedName: null, resolvedOperatorOrgId: f.operator_org_id, suggestion: null };
  return { status: "needs_review", basis: "unresolved", reasons: [`identity unresolved: "${name}" is not tied to an operator by domain, listing or page text`], resolvedName: null, resolvedOperatorOrgId: null, suggestion: null };
}

const identity = new Map<string, Identity>(facilities.map((f) => [f.id, identityOf(f)]));

/* ------------------------------------------------------------------ */
/* 3. DUPLICATES                                                       */
/* ------------------------------------------------------------------ */

const ORDINAL: Record<string, string> = { first: "1st", second: "2nd", third: "3rd", fourth: "4th", fifth: "5th", sixth: "6th", seventh: "7th", eighth: "8th", ninth: "9th", tenth: "10th" };
export function baseAddress(line: string | null): { base: string; num: number | null; street: string } | null {
  if (!line) return null;
  let rawLine = String(line).replace(/\s+-\s+.*$/, "");
  for (let k = 0; k < 3; k++)
    rawLine = rawLine.replace(/(?:,?\s*)(?:#|suite\b|ste\b\.?|unit\b|bldg\b\.?|building\b|fl\b\.?|floor\b|apt\b\.?|rm\b|room\b|pillar\b)\s*[\w-]+\s*$/i, "");
  let s = text.normalizeStreet(rawLine);
  s = s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ORDINAL[w] ?? w)
    .join(" ");
  const m = s.match(/^(\d+)[a-z]?\s+(.*)$/);
  if (!m) return { base: s.trim(), num: null, street: s.trim() };
  return { base: `${m[1]} ${m[2].trim()}`, num: Number(m[1]), street: m[2].trim() };
}
function effOperator(f: Row): string | null {
  return identity.get(f.id)?.resolvedOperatorOrgId ?? f.operator_org_id ?? null;
}
function facDomains(f: Row): string[] {
  const out = new Set(ownDomainsForFacility(f));
  const op = effOperator(f);
  if (op && orgById.get(op)?.domain) out.add(orgById.get(op)!.domain);
  for (const e of addrEvidence(f)) {
    const d = srcById.get(e.source_id)?.domain;
    if (d && !PLATFORM.test(d)) out.add(d);
  }
  return [...out];
}
function related(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return orgset.resolveOrgSet(db, a).ids.includes(b) || orgset.resolveOrgSet(db, b).ids.includes(a);
}
interface Link {
  a: string;
  b: string;
  outcome: "same_site" | "ambiguous" | "distinct";
  signals: string[];
}
const links: Link[] = [];
for (let i = 0; i < facilities.length; i++) {
  for (let j = i + 1; j < facilities.length; j++) {
    const A = facilities[i];
    const B = facilities[j];
    const sameArea = (A.zip && B.zip && A.zip.slice(0, 5) === B.zip.slice(0, 5)) || (A.city && B.city && A.city.toLowerCase() === B.city.toLowerCase() && (A.state ?? "") === (B.state ?? ""));
    if (!sameArea) continue;
    const ba = baseAddress(A.address_line);
    const bb = baseAddress(B.address_line);
    const dA = facDomains(A);
    const dB = facDomains(B);
    const sharedDomain = dA.some((d) => dB.some((e) => rutil.domainIs(d, e) || rutil.domainIs(e, d)));
    const opRel = related(effOperator(A), effOperator(B));
    const signals: string[] = [];
    if (sharedDomain) signals.push("shared domain");
    if (opRel) signals.push(effOperator(A) === effOperator(B) ? "same operator" : "related operators");
    const nameSim = (() => {
      const ta = new Set(text.normalizeOrgName(prefixOf(identity.get(A.id)?.resolvedName ?? A.name)).split(" "));
      const tb = new Set(text.normalizeOrgName(prefixOf(identity.get(B.id)?.resolvedName ?? B.name)).split(" "));
      const inter = [...ta].filter((x) => tb.has(x)).length;
      return inter / Math.max(1, new Set([...ta, ...tb]).size);
    })();
    if (nameSim >= 0.5) signals.push(`name similarity ${nameSim.toFixed(2)}`);
    const distinctDomains = dA.length > 0 && dB.length > 0 && !sharedDomain;
    if (ba && bb && ba.base === bb.base) {
      signals.unshift(`same base address "${ba.base}"${A.address_line !== B.address_line ? ` (lines differ: "${A.address_line}" vs "${B.address_line}")` : ""}`);
      if (sharedDomain || opRel) links.push({ a: A.id, b: B.id, outcome: "same_site", signals });
      else if (distinctDomains && !opRel) links.push({ a: A.id, b: B.id, outcome: "distinct", signals: [...signals, "different operators with their own domains (co-located tenants)"] });
      else links.push({ a: A.id, b: B.id, outcome: "ambiguous", signals });
    } else if (ba && bb && ba.street === bb.street && ba.num != null && bb.num != null && Math.abs(ba.num - bb.num) <= 100) {
      signals.unshift(`same street "${ba.street}", house numbers ${ba.num} / ${bb.num}`);
      if (opRel || sharedDomain) links.push({ a: A.id, b: B.id, outcome: "ambiguous", signals });
      else links.push({ a: A.id, b: B.id, outcome: "distinct", signals: [...signals, distinctDomains ? "different operators with their own domains (neighbors)" : "no shared operator / domain"] });
    } else if ((!A.address_line || !B.address_line) && opRel && effOperator(A) === effOperator(B)) {
      links.push({ a: A.id, b: B.id, outcome: "ambiguous", signals: ["same operator, same city, one record has no street address", ...signals] });
    }
  }
}
function evidenceCount(id: string) {
  return evidence.filter((e) => e.subject_type === "facility" && e.subject_id === id).length;
}
const canonicalOf = new Map<string, string>(); // linked facility -> canonical
const reviewByDup = new Map<string, string[]>();
for (const l of links) {
  const A = facById.get(l.a)!;
  const B = facById.get(l.b)!;
  // Canonical: curated record first, then more evidence, then older.
  const rank = (f: Row) => (curated(f) ? 1000 : 0) + evidenceCount(f.id);
  const [canon, other] = rank(A) >= rank(B) ? [A, B] : [B, A];
  if (l.outcome === "same_site") canonicalOf.set(other.id, canon.id);
  if (l.outcome === "ambiguous") {
    // The newer / uncurated record goes to review; a curated record keeps its status and gets a note.
    reviewByDup.set(other.id, [...(reviewByDup.get(other.id) ?? []), `possible duplicate of "${canon.name}" (${l.signals.join("; ")})`]);
  }
}

type FacStatus = "eligible" | "needs_review" | "linked";
const facStatus = new Map<string, { status: FacStatus; reasons: string[]; display: string; canonical: string | null }>();
for (const f of facilities) {
  const idn = identity.get(f.id)!;
  const canon = canonicalOf.get(f.id) ?? null;
  const reasons = [...idn.reasons, ...(reviewByDup.get(f.id) ?? [])];
  let status: FacStatus = canon ? "linked" : reasons.length ? "needs_review" : "eligible";
  if (idn.status === "needs_review" && !canon) status = "needs_review";
  const display = idn.resolvedName ? `${idn.resolvedName} — ${f.name.split(" — ")[1] ?? f.city + " site"}` : f.name;
  facStatus.set(f.id, { status, reasons: canon ? [`same site as "${facById.get(canon)!.name}"`, ...reasons] : reasons, display, canonical: canon });
}

/* ------------------------------------------------------------------ */
/* 4. CONTACT NAMES                                                    */
/* ------------------------------------------------------------------ */

const FUNCTION_WORDS = new Set("before after when while since until as because during then meanwhile according per by with for from at in on of the a an and or but if so to into over under about".split(" "));
const STATE_NAMES = /\b(?:Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|[A-Z]{2})\b/;
export function contactCheck(c: Row, quote: string | null, facilityCity: string | null): { status: string; label: string; suggestion: string | null } {
  if (!c.full_name) return { status: "role_only", label: `Role to ask for: ${c.target_role ?? c.title} (no name published)`, suggestion: null };
  const name = String(c.full_name).trim();
  const words = name.split(/\s+/);
  if (FUNCTION_WORDS.has(words[0].toLowerCase())) {
    const rest = words.slice(1).join(" ");
    return { status: "needs_review", label: `Name looks malformed ("${name}": starts with "${words[0]}")`, suggestion: words.length >= 3 ? rest : null };
  }
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if ((facilityCity && name.toLowerCase() === String(facilityCity).toLowerCase()) || (quote && new RegExp(`${esc}\\s*,\\s*${STATE_NAMES.source}`).test(quote)))
    return { status: "rejected", label: `"${name}" is a place name, not a person`, suggestion: null };
  if (words.length === 1) return { status: "eligible", label: `${name} (first name only)`, suggestion: null };
  return { status: "eligible", label: `${name}${c.title ? ` — ${c.title}` : ""}`, suggestion: null };
}

/* ------------------------------------------------------------------ */
/* 5. ROUTE TYPES                                                      */
/* ------------------------------------------------------------------ */

const COMPANY_LABEL = /\b(?:footer|company (?:number|line|phone)|general|customer service|wholesale|sales|orders?|main number|no site stated)\b/i;
const CORPORATE_LABEL = /\b(?:corporate|headquarters|head office|hq)\b/i;
const SITE_LABEL = /\b(?:plant|factory|facility|warehouse|bakery|roastery|brewery|taproom|office phone|front desk|reception)\b/i;
export function routeCheck(r: Row): { before: string; after: string; why: string; callableHeld: boolean } {
  const before = r.route_type;
  const f = facById.get(r.facility_id)!;
  const fs = facStatus.get(f.id)!;
  const held = fs.status !== "eligible";
  if (!r.phone_id) return { before, after: before, why: "email / web route (unchanged)", callableHeld: held };
  if (r.provenance === "manual" || r.provenance === "call") return { before, after: before, why: "rep / call confirmed: never downgraded", callableHeld: held };
  if (before === "direct_line" || before === "referral") return { before, after: before, why: "named person's line (unchanged)", callableHeld: held };
  const label: string = r.label ?? "";
  const tollFree = /^\+18(?:00|33|44|55|66|77|88)/.test(r.e164 ?? "");
  const ev = r.evidence_id ? evById.get(r.evidence_id) : null;
  const sameSourceAddr = !!ev && evidence.some((e) => e.subject_type === "facility" && e.subject_id === f.id && e.field === "address" && e.source_id === ev.source_id);
  const quoteHasStreet = !!ev?.quote && !!f.address_line && String(ev.quote).toLowerCase().includes(String(f.address_line).split(/\s+/).slice(0, 2).join(" ").toLowerCase());
  const srcDomain = ev ? srcById.get(ev.source_id)?.domain : null;
  if (CORPORATE_LABEL.test(label)) return { before, after: "corporate_office", why: `label says corporate ("${label}")`, callableHeld: held };
  if (COMPANY_LABEL.test(label) && !SITE_LABEL.test(label)) return { before, after: "company_line", why: `label says company / general line ("${label}")`, callableHeld: held };
  if (tollFree && !SITE_LABEL.test(label)) return { before, after: "company_line", why: "toll-free number with no site label", callableHeld: held };
  if (srcDomain && PLATFORM.test(srcDomain)) return { before, after: "company_line", why: `listed on ${srcDomain}; the listing does not say it rings at this site`, callableHeld: held };
  if (sameSourceAddr && (quoteHasStreet || SITE_LABEL.test(label) || /contact|about/i.test(srcById.get(ev!.source_id)?.url ?? "")))
    return { before, after: before === "corporate_office" ? "company_line" : "facility_switchboard", why: "printed with this site's street address on the operator's own page", callableHeld: held };
  return { before, after: "company_line", why: "no evidence ties the number to this site", callableHeld: held };
}

/* ------------------------------------------------------------------ */
/* 6. DATES                                                            */
/* ------------------------------------------------------------------ */

const fmt = (iso: string | null) => (iso ? rutil.fmtDay(iso) : null);
function monthsBetween(a: string, b: string) {
  return (new Date(b).getTime() - new Date(a).getTime()) / (30.44 * 864e5);
}
const HISTORICAL_FIELDS = new Set(["work_step", "process", "pack_format", "capability", "facility_type", "contact_name", "other"]);
export function dateLabel(e: Row): { uiShows: string | null; proposed: string; issue: string | null } {
  const s = e.source_id ? srcById.get(e.source_id) : null;
  const ui = e.retrieved_at || s?.retrieved_at || s?.published_at || null; // matchFields.claimDate
  const pub = s?.published_at ?? null;
  const ret = e.retrieved_at || s?.retrieved_at || null;
  const old = pub && monthsBetween(pub, AS_OF) > 12;
  const parts: string[] = [];
  if (pub) parts.push(`${old && HISTORICAL_FIELDS.has(e.field) ? `documented in ${pub.slice(0, 4)}` : `dated ${fmt(pub)}`}`);
  else parts.push("page date unknown");
  if (ret) parts.push(`retrieved ${fmt(ret)}${e.retrieved_at && s?.retrieved_at && e.retrieved_at.slice(0, 10) < String(s.created_at ?? "").slice(0, 10) ? " (cached copy)" : ""}`);
  let issue: string | null = null;
  if (pub && ui && ui.slice(0, 10) !== pub.slice(0, 10)) issue = `chip shows ${fmt(ui)} (retrieval) for a ${pub.slice(0, 4)} source`;
  else if (!pub && ui) issue = null;
  return { uiShows: fmt(ui), proposed: parts.join(" · "), issue };
}

/* ------------------------------------------------------------------ */
/* 7. MATCH RE-CLASSIFICATION                                          */
/* ------------------------------------------------------------------ */

const GENERIC = briefMod.GENERIC_STEP_VALUES as Set<string>;
type Strength = "accepted" | "weak" | "rejected" | "none";
function tagStrength(f: Row, t: Row): { strength: Strength; evIds: string[] } {
  const evs = evidence.filter(
    (e) =>
      e.subject_type === "facility" &&
      e.subject_id === f.id &&
      (e.id === t.evidence_id || ((e.field === t.kind || (t.kind === "pack_format" && e.field === "work_step") || (t.kind === "work_step" && e.field === "pack_format")) && String(e.value ?? "").toLowerCase().trim() === t.value)),
  );
  // A hypothesis tag's evidence id may point at an org-level row: it stays a hypothesis.
  if (t.status === "hypothesis") return { strength: "none", evIds: evs.map((e) => e.id) };
  if (!evs.length) return { strength: "accepted", evIds: [] };
  const vs = evs.map((e) => evVerdict.get(e.id)!.verdict);
  return { strength: vs.includes("accepted") ? "accepted" : vs.includes("weak") ? "weak" : "rejected", evIds: evs.map((e) => e.id) };
}
function profileFor(f: Row, includeWeak: boolean) {
  const out: any[] = [];
  for (const t of tags.filter((x) => x.facility_id === f.id)) {
    const s = tagStrength(f, t);
    const ok = t.status !== "hypothesis" && (s.strength === "accepted" || (includeWeak && s.strength === "weak"));
    out.push({ kind: t.kind, value: t.value, status: ok ? "published" : "hypothesis", evidenceIds: s.evIds, sourceDomain: null, sourceDate: null, quote: null });
  }
  const ftEv = evidence.filter((e) => e.subject_type === "facility" && e.subject_id === f.id && e.field === "facility_type" && e.value === f.facility_type);
  const ftOk = !ftEv.length || ftEv.some((e) => evVerdict.get(e.id)!.verdict === "accepted");
  const name = facStatus.get(f.id)!.display.split(" — ")[0];
  return { facilityId: f.id, name, facilityType: f.facility_type, facilityTypeStatus: ftOk ? f.facility_type_status : "hypothesis", tags: out };
}

interface RefCtx {
  pcBefore: any;
  pcAfter: any;
  service: boolean;
  droppedTerms: string[];
  refProductsAfter: string[];
}
function hintFor(search: Row): any {
  const d = (defs.FIRST_BATCH as any[]).find((x) => x.slot === search.slot);
  return d?.input?.criteriaHint ?? {};
}
function refContext(search: Row): RefCtx | null {
  if (!search.reference_brief_id) return null;
  const b = briefs.find((x) => x.id === search.reference_brief_id)!;
  const crit = JSON.parse(search.criteria_json);
  const hint = hintFor(search);
  const companyDef = (defs.FIRST_BATCH as any[]).find((x) => x.kind === "company_research" && briefs.find((bb) => bb.id === b.id)?.slot === x.slot);
  const set = orgset.resolveOrgSet(db, b.org_id, companyDef?.input?.hints?.relatedNames ?? []);
  const facIds = b.facility_id ? [b.facility_id] : [];
  const orgIds = orgset.factOrgIds(db, set, facIds, b.org_id);
  const facts = (briefMod.collectOperatingFacts(db, { facilityIds: facIds, orgIds }) as any[]).filter((x) => !(x.kind === "pack_format" && GENERIC.has(x.value)));
  const accepted = facts.filter((x) => x.evidenceIds.some((id: string) => evVerdict.get(id)?.verdict === "accepted"));
  const hintProducts: string[] = (hint.productTerms ?? []).map((s: string) => s.toLowerCase());
  const hintSteps: string[] = (hint.workSteps ?? []).map((s: string) => s.toLowerCase());
  const refProductsBefore: string[] = rutil.uniqCI([...hintProducts.filter((h) => facts.some((x) => x.kind === "product" && x.value === h)), ...facts.filter((x) => x.kind === "product").map((x) => x.value)]);
  const refProductsAfter: string[] = rutil.uniqCI([...hintProducts.filter((h) => accepted.some((x) => x.kind === "product" && x.value === h)), ...accepted.filter((x) => x.kind === "product").map((x) => x.value)]);
  // Terms the rep's request itself names (query text) are criteria regardless of evidence: they are the ask, not a fact.
  const runInput = search.run_id ? JSON.parse(one(`SELECT input_json FROM runs WHERE id = ?`, search.run_id)?.input_json ?? "{}") : {};
  const queryTerms: string[] = (tax.matchTaxonomy(String(runInput.query ?? "")) as { value: string }[]).map((t) => t.value);
  const keepTerm = (term: string, kinds: string[]) =>
    hintProducts.includes(term) || hintSteps.includes(term) || queryTerms.includes(term) || accepted.some((x) => kinds.includes(x.kind) && x.value === term);
  const productTerms = crit.productTerms.filter((p: string) => keepTerm(p, ["product"]));
  const workSteps = crit.workSteps.filter((s: string) => keepTerm(s, ["work_step", "pack_format", "process"]));
  const droppedTerms = [...crit.productTerms.filter((p: string) => !productTerms.includes(p)), ...crit.workSteps.filter((s: string) => !workSteps.includes(s))];
  const refFac = b.facility_id ? facById.get(b.facility_id) : null;
  const refName = orgById.get(b.org_id)?.name ?? null;
  const pcBefore = matching.prepareCriteria(crit, { name: refName, siteLabel: null, products: refProductsBefore });
  const pcAfter0 = matching.prepareCriteria({ ...crit, productTerms, workSteps }, { name: refName, siteLabel: null, products: refProductsAfter });
  // Fix: a customer-descriptor family (CPG / specialty foods) only makes a search family-agnostic when it is the ONLY family.
  const fams = new Set<string>([...pcAfter0.criteriaFamilies]);
  if ([...fams].some((x) => x !== "cpg_fulfillment")) fams.delete("cpg_fulfillment");
  const pcAfter = { ...pcAfter0, criteriaFamilies: fams };
  const SERVICE_TYPES = new Set(["fulfillment_center", "co_packer", "distribution_center"]);
  const refFamilies = [...pcAfter0.refFamilies].filter((x) => x !== "cpg_fulfillment");
  const service = (crit.facilityTypes.length > 0 && crit.facilityTypes.every((t: string) => SERVICE_TYPES.has(t))) || (refFamilies.length === 0 && !!refFac);
  return { pcBefore, pcAfter, service, droppedTerms, refProductsAfter };
}

const HANDLING_KINDS = new Set(["work_step", "pack_format"]);
type MatchStatus = "eligible" | "needs_review" | "linked" | "unsupported";
function classify(ev: any, service: boolean): { kind: string | null; why: string } {
  if (!ev.matched) return { kind: null, why: ev.rejection === "office_only" ? "office only" : "no overlap with the criteria" };
  const handling = ev.stepOverlap.filter((t: any) => HANDLING_KINDS.has(t.kind) || matching.withoutEquivalentFormats([t.value]).length);
  const handlingSteps = ev.stepOverlap.filter((t: any) => t.kind !== "process");
  if (service) {
    if (!handlingSteps.length) return { kind: null, why: "service / fulfillment search: no kitting or fulfillment work-step evidence at the site" };
    return { kind: ev.sameFamily ? "company_peer" : "workflow_comparison", why: `work step ${handlingSteps.map((t: any) => t.value).join(", ")}` };
  }
  if (ev.sameFamily) return { kind: "company_peer", why: `same product family (${ev.productOverlap.map((t: any) => t.value).join(", ") || "family"})${ev.stepOverlap.length ? `; shares ${ev.stepOverlap.map((t: any) => t.value).join(", ")}` : ""}` };
  if (handlingSteps.length) return { kind: "workflow_comparison", why: `shared work step ${handlingSteps.map((t: any) => t.value).join(", ")}` };
  if (ev.productOverlap.length) return { kind: "product_comparison", why: `comparable product only (${ev.productOverlap.map((t: any) => t.value).join(", ")}); no shared work step documented` };
  void handling;
  return { kind: null, why: `process-only overlap across product families (${ev.stepOverlap.map((t: any) => t.value).join(", ")})` };
}

const callableBefore: Map<string, any> = readMod.facilityCards(db, facilities.map((f) => f.id));
const routeOut = routes.map((r) => ({ r, c: routeCheck(r) }));
function callableAfter(fid: string): boolean {
  const fsx = facStatus.get(fid)!;
  if (fsx.status !== "eligible") return false;
  return routeOut.some(({ r }) => r.facility_id === fid && r.phone_id && r.status === "active");
}

interface ResultOut {
  search: string;
  rank: number;
  facility: string;
  before: { kind: string; reason: string; shared: string | null; callable: boolean };
  after: { status: MatchStatus; kind: string | null; display: string; why: string; shared: string | null; callable: boolean };
  reproduced: boolean | null;
}
const resultOut: ResultOut[] = [];
const searchOut: any[] = [];
for (const s of searches) {
  const rows = results.filter((r) => r.saved_search_id === s.id);
  const ctx = refContext(s);
  for (const r of rows) {
    const f = facById.get(r.facility_id)!;
    const fsx = facStatus.get(f.id)!;
    let after: ResultOut["after"];
    let reproduced: boolean | null = null;
    if (!ctx) {
      // Saved public records list: not a comparison; identity / duplicate / route rules only.
      after = {
        status: fsx.status === "linked" ? "linked" : fsx.status === "needs_review" ? "needs_review" : "eligible",
        kind: "saved_record",
        display: fsx.display,
        why: fsx.reasons.join("; ") || "curated saved record (not a discovery match)",
        shared: null,
        callable: callableAfter(fsx.canonical ?? f.id),
      };
    } else {
      // Sanity check: the unmodified matcher on the unmodified profile reproduces the stored kind.
      const evB = matching.evaluateProfile(matching.storedProfile(db, f, prefixOf(f.name)), ctx.pcBefore);
      reproduced = evB.matched && matching.matchKindFor(evB, false) === r.match_kind;
      const evStrong = matching.evaluateProfile(profileFor(f, false), ctx.pcAfter);
      const evWeak = matching.evaluateProfile(profileFor(f, true), ctx.pcAfter);
      const strong = classify(evStrong, ctx.service);
      const weak = classify(evWeak, ctx.service);
      let status: MatchStatus;
      let kind: string | null;
      let why: string;
      if (strong.kind) {
        status = "eligible";
        kind = strong.kind;
        why = strong.why;
      } else if (weak.kind) {
        status = "needs_review";
        kind = weak.kind;
        why = `basis rests only on weak evidence (${[...evWeak.productOverlap, ...evWeak.stepOverlap]
          .map((t: any) => `${t.value}: ${t.evidenceIds.map((id: string) => evVerdict.get(id)?.reason).filter(Boolean)[0] ?? "weak"}`)
          .join("; ")})`;
      } else {
        status = "unsupported";
        kind = null;
        // Explain each overlap the old match relied on.
        const parts: string[] = [];
        const siteFams = new Set<string>(tax.familiesOf(profileFor(f, false).tags.filter((t: any) => t.kind === "product" && t.status === "published").map((t: any) => t.value)));
        for (const t of [...evB.productOverlap, ...evB.stepOverlap]) {
          const tagRow = tags.find((x) => x.facility_id === f.id && x.value === t.value && x.kind === t.kind);
          const st = tagRow ? tagStrength(f, tagRow) : { strength: "accepted" as Strength, evIds: [] };
          if (st.strength === "rejected" || st.strength === "weak")
            parts.push(`“${t.value}” at the site: ${st.strength} (${st.evIds.map((id) => evVerdict.get(id)?.reason)[0]})`);
          else if (ctx.droppedTerms.includes(t.value)) parts.push(`“${t.value}” is no longer a criterion (the reference's only support was weak / rejected evidence)`);
          else if (t.kind !== "product" && siteFams.size && ![...siteFams].some((x) => ctx.pcAfter.criteriaFamilies.has(x)))
            parts.push(`“${t.value}” is a ${[...siteFams].join("/")} step, not comparable for a ${[...ctx.pcAfter.criteriaFamilies].join("/")} search (family scoping)`);
          else if (t.kind === "product" && ctx.service) parts.push(`“${t.value}” is a product-only overlap; a fulfillment search needs a work step`);
          else parts.push(`“${t.value}”: ${strong.why}`);
        }
        if (evB.sameFamily && ![...evB.productOverlap, ...evB.stepOverlap].length) parts.push(strong.why);
        why = parts.length ? `was: ${[...evB.productOverlap, ...evB.stepOverlap].map((t: any) => t.value).join(", ")} → ${parts.join("; ")}` : strong.why;
      }
      if (fsx.status === "linked") {
        why = `${fsx.reasons[0]} — shown on that facility${status !== "eligible" ? `; and ${why}` : ""}`;
        status = "linked";
      } else if (fsx.status === "needs_review" && status !== "unsupported") {
        why = `${fsx.reasons.join("; ")}${status === "needs_review" ? `; ${why}` : ""}`;
        status = "needs_review";
      } else if (fsx.status === "needs_review" && status === "unsupported") {
        why = `${why}; facility also held: ${fsx.reasons.join("; ")}`;
      }
      const sharedAfter = kind && kind !== "product_comparison" ? matching.sharedWorkflowFor({ ...evStrong, verifiedSteps: evStrong.stepOverlap }) : null;
      after = { status, kind, display: fsx.display, why, shared: status === "unsupported" ? null : sharedAfter, callable: status === "eligible" && callableAfter(f.id) };
    }
    resultOut.push({
      search: s.name,
      rank: r.rank,
      facility: f.name,
      before: { kind: r.match_kind, reason: r.match_reason, shared: r.shared_workflow, callable: !!callableBefore.get(f.id)?.callable },
      after,
      reproduced,
    });
  }
  const mine = resultOut.filter((x) => x.search === s.name);
  const distinct = (pred: (x: ResultOut) => boolean) =>
    new Set(mine.filter(pred).map((x) => facStatus.get(facilities.find((f) => f.name === x.facility)!.id)!.canonical ?? x.facility)).size;
  searchOut.push({
    search: s.name,
    referenceService: ctx?.service ?? null,
    droppedCriteriaTerms: ctx?.droppedTerms ?? [],
    refProductsAfter: ctx?.refProductsAfter ?? [],
    before: { shown: `${s.result_count} matches`, rows: mine.length, callable: mine.filter((x) => x.before.callable).length, kinds: countBy(mine.map((x) => x.before.kind)) },
    after: {
      eligible: distinct((x) => x.after.status === "eligible"),
      callable: distinct((x) => x.after.status === "eligible" && x.after.callable),
      needsReview: distinct((x) => x.after.status === "needs_review"),
      linkedRows: mine.filter((x) => x.after.status === "linked").length,
      removedRows: mine.filter((x) => x.after.status === "unsupported").length,
      kinds: countBy(mine.filter((x) => x.after.status === "eligible").map((x) => x.after.kind ?? "-")),
    },
  });
}
function countBy(xs: string[]): Record<string, number> {
  const o: Record<string, number> = {};
  for (const x of xs) o[x] = (o[x] ?? 0) + 1;
  return o;
}

/* ------------------------------------------------------------------ */
/* 8. OPENERS                                                          */
/* ------------------------------------------------------------------ */

function siteVerified(f: Row | undefined): boolean {
  return !!f && !!f.address_line && f.facility_type !== "unconfirmed" && facStatus.get(f.id)?.status === "eligible";
}
const openers = briefs.map((b) => {
  const c = JSON.parse(b.content_json);
  const f = b.facility_id ? facById.get(b.facility_id) : undefined;
  const verified = siteVerified(f);
  let after: string;
  if (!verified && f) {
    const loc = evidence.find((e) => e.subject_type === "facility" && e.subject_id === f.id && e.field === "location");
    const how = loc && /\bF\.?O\.?B\.?\b|ship/i.test(loc.quote ?? "") ? "listed as a shipping point" : "listed";
    const op = f.operator_org_id ? orgById.get(f.operator_org_id)?.name : null;
    after = `Hi, this is Nick with Formic. I saw ${f.city} ${how}${op ? ` for ${op}` : ""}. Does your team operate a site there, and who could confirm what work happens there?`;
  } else {
    after = c.talkTrack.switchboardOpener;
  }
  // Grammar check of the generated open questions (pack formats are not activities).
  const qs = (c.worthDiscussing.openQuestions as string[]).map((q) => {
    const m = q.match(/^Is (.+) done by hand today\?$/);
    if (m && tax.kindsOf(m[1]).every((k: string) => k === "pack_format")) return { before: q, after: `How do ${m[1]} get filled and into cases today — by hand or on a machine?` };
    const m2 = q.match(/^(.+) at this site\?$/);
    if (m2 && tax.kindsOf(m2[1]).every((k: string) => k === "pack_format")) return { before: q, after: `Are products packed in ${m2[1].toLowerCase()} at this site?` };
    return { before: q, after: q };
  });
  // Brief peers (findPeers) re-checked: eligible facilities only, customer-descriptor families never count, accepted tags only.
  const acceptedVals = (fid: string, pred: (t: Row) => boolean) =>
    tags.filter((t) => t.facility_id === fid && t.status !== "hypothesis" && pred(t) && tagStrength(facById.get(fid)!, t).strength === "accepted").map((t) => t.value);
  const myFams = new Set<string>((tax.familiesOf(f ? acceptedVals(f.id, (t) => t.kind === "product") : []) as string[]).filter((x) => x !== "cpg_fulfillment"));
  const mySteps = new Set<string>(f ? acceptedVals(f.id, (t) => t.kind !== "product" && !GENERIC.has(t.value)) : []);
  const peers = (c.peers as any[]).map((p) => {
    const st = facStatus.get(p.facilityId)!;
    if (st.status !== "eligible") return { name: p.name, before: `${p.kind}: ${p.reason}`, after: `dropped (facility ${st.status}: ${st.reasons[0]})` };
    const pf = (tax.familiesOf(acceptedVals(p.facilityId, (t) => t.kind === "product")) as string[]).filter((x) => x !== "cpg_fulfillment");
    const ps = acceptedVals(p.facilityId, (t) => t.kind !== "product" && !GENERIC.has(t.value)).filter((s) => mySteps.has(s));
    const famHit = pf.some((x) => myFams.has(x));
    const compatible = !pf.length || famHit;
    if (famHit) return { name: p.name, before: `${p.kind}: ${p.reason}`, after: "company_peer (kept)" };
    if (ps.length && compatible) return { name: p.name, before: `${p.kind}: ${p.reason}`, after: `workflow_comparison: shares ${ps.join(", ")}` };
    return { name: p.name, before: `${p.kind}: ${p.reason}`, after: `dropped (${ps.length ? "steps from a different product family" : "no accepted shared family or step"})` };
  });
  const contactsAfter = (c.whoKnowsTheWork.contacts as any[]).map((x) => {
    const row = contacts.find((cc) => cc.id === x.contactId)!;
    const ev = row.evidence_id ? evById.get(row.evidence_id) : null;
    const chk = contactCheck(row, ev?.quote ?? null, f?.city ?? null);
    return { before: x.label, after: chk.status === "eligible" || chk.status === "role_only" ? chk.label : `${chk.status}: ${chk.label}${chk.suggestion ? ` (suggest "${chk.suggestion}")` : ""}` };
  });
  return {
    brief: b.query,
    siteVerified: verified,
    before: c.talkTrack.switchboardOpener,
    after,
    questionFixes: qs.filter((x) => x.before !== x.after),
    peers,
    contactsChanged: contactsAfter.filter((x) => x.before !== x.after && !/^Role to ask for/.test(x.after)),
    bestRouteBefore: c.whoKnowsTheWork.bestRoute?.summary ?? null,
  };
});

/* ------------------------------------------------------------------ */
/* 9. SYNTHETIC CONTROLS (clearly labeled test inputs, not workspace data) */
/* ------------------------------------------------------------------ */

const controls = {
  evidence: [
    { label: "valid site excerpt", e: { field: "work_step", value: "case packing", status: "published", quote: "At our Hayward plant, bagged granola is packed into cases by hand on two lines.", subject_type: "facility" } },
    { label: "own-domain nav link", e: { field: "product", value: "snacks", status: "published", quote: "- [Snack Packs](https://example-foods.test/collections/snack-packs)", subject_type: "organization" }, own: true },
    { label: "third-party nav link", e: { field: "product", value: "snacks", status: "published", quote: "* [Snack Packs](https://other.test/snacks)", subject_type: "organization" }, own: false },
    { label: "allergen list", e: { field: "product", value: "seafood", status: "published", quote: "Major allergens are milk, egg, wheat, soy, fish, shellfish and sesame.", subject_type: "organization" } },
    { label: "negation", e: { field: "work_step", value: "kitting", status: "published", quote: "We do not offer kitting or gift sets at this location.", subject_type: "facility" } },
    { label: "job perk", e: { field: "product", value: "snacks", status: "published", quote: "Free snacks and a 30% employee discount!", subject_type: "facility" } },
    { label: "magazine title", e: { field: "product", value: "snacks", status: "published", quote: "Reprinted from the May issue of Snack Food & Wholesale Bakery.", subject_type: "organization" } },
    { label: "client example", e: { field: "product", value: "coffee", status: "published", quote: "We store and ship temperature-sensitive goods for brands (e.g., coffee, candles).", subject_type: "organization" } },
    { label: "product-name descriptor", e: { field: "process", value: "roasting", status: "published", quote: "Honey Roasted Turkey Breast", subject_type: "facility" } },
    { label: "equipment inventory line", e: { field: "work_step", value: "flow wrapping", status: "published", quote: "Flow wrapper Model 2000 1 $56,000", subject_type: "facility" } },
  ].map((x: any) => ({
    label: x.label,
    ...classifyEvidence({ ...x.e, id: "ctl", source_id: null, provenance: "live", run_id: "ctl" }, ["example-foods.test"], x.own === true ? "example-foods.test" : x.own === false ? "other.test" : null),
  })),
  contacts: [
    { label: "valid name", ...contactCheck({ full_name: "Dana Ruiz", title: "Plant Manager" }, "Dana Ruiz, Plant Manager", "Hayward") },
    { label: "leading function word", ...contactCheck({ full_name: "After Dana Ruiz", title: "engineer" }, "After Dana Ruiz, engineer, joined", "Hayward") },
    { label: "place name", ...contactCheck({ full_name: "Camp Hill", title: "Operations" }, "Operations Camp Hill, Pennsylvania", "Somewhere") },
    { label: "role only", ...contactCheck({ full_name: null, target_role: "Packaging lead" }, null, null) },
  ],
  duplicates: [
    { label: "same site, suite differs, same domain", a: "100 Main Street, Suite 5", b: "100 Main St", sameDomain: true, sameOp: false },
    { label: "co-located tenants, different domains", a: "100 Main Street, Suite 5", b: "100 Main Street, Suite 9", sameDomain: false, sameOp: false, distinctDomains: true },
    { label: "same base, unknown operator / no domain", a: "100 Main Street", b: "100 Main St #2", sameDomain: false, sameOp: false, distinctDomains: false },
  ].map((x) => {
    const A = baseAddress(x.a)!;
    const B = baseAddress(x.b)!;
    const outcome = A.base !== B.base ? "different" : x.sameDomain || x.sameOp ? "same_site" : x.distinctDomains ? "distinct" : "ambiguous";
    return { label: x.label, baseA: A.base, baseB: B.base, outcome };
  }),
  identity: [
    { title: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews", url: "https://www.yellowpages.com/oakland-ca/wholesale-bakeries" },
    { title: "Somersault Snack Company - Berkeley, CA 94710", url: "https://www.yellowpages.com/berkeley-ca/mip/somersault-snack-company-184181" },
    { title: "Interactive Properties Map", url: "https://www.portofoakland.com/about/interactive-properties-map" },
    { title: "Contact Us – Example Bakery Co.", url: "https://examplebakery.test/contact" },
  ].map((x) => ({ ...x, listOrMap: LIST_TITLE.test(x.title) || (PLATFORM.test(domainOf(x.url) ?? "") && !SINGLE_PROFILE_PATH.test(x.url)), singleListing: PLATFORM.test(domainOf(x.url) ?? "") && SINGLE_PROFILE_PATH.test(x.url) })),
};

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

const evOut = evidence
  .filter((e) => OPERATING.has(e.field))
  .map((e) => {
    const subj =
      e.subject_type === "facility" ? facById.get(e.subject_id)?.name : e.subject_type === "organization" ? orgById.get(e.subject_id)?.name : e.subject_id;
    return { id: e.id, scope: e.subject_type, subject: subj, field: e.field, value: e.value, status: e.status, provenance: e.provenance, verdict: evVerdict.get(e.id)!.verdict, reason: evVerdict.get(e.id)!.reason, domain: srcById.get(e.source_id)?.domain ?? null, quote: (e.quote ?? "").slice(0, 160) };
  });
const facOut = facilities.map((f) => {
  const fsx = facStatus.get(f.id)!;
  const idn = identity.get(f.id)!;
  const inSearches = results.filter((r) => r.facility_id === f.id).length;
  return {
    id: f.id,
    before: f.name,
    provenance: f.provenance,
    territory: f.territory_status,
    beforeCallable: !!callableBefore.get(f.id)?.callable,
    after: fsx.status,
    display: fsx.display,
    basis: idn.basis,
    reasons: fsx.reasons,
    suggestion: idn.suggestion,
    canonical: fsx.canonical ? facById.get(fsx.canonical)!.name : null,
    afterCallable: callableAfter(fsx.canonical ?? f.id) && fsx.status === "eligible",
    searchRows: inSearches,
  };
});
const contactOut = contacts.map((c) => {
  const ev = c.evidence_id ? evById.get(c.evidence_id) : null;
  const f = c.facility_id ? facById.get(c.facility_id) : null;
  return { id: c.id, facility: f?.name ?? `(org) ${orgById.get(c.org_id)?.name}`, name: c.full_name, role: c.title ?? c.target_role, provenance: c.provenance, ...contactCheck(c, ev?.quote ?? null, f?.city ?? null) };
});
const routeRows = routeOut.map(({ r, c }) => {
  const ev = r.evidence_id ? evById.get(r.evidence_id) : null;
  const s = ev ? srcById.get(ev.source_id) : null;
  const dateKind = s?.published_at ? `published ${fmt(s.published_at)}` : `page date unknown · retrieved ${fmt(s?.retrieved_at ?? r.source_date)}`;
  return {
    id: r.id,
    facility: facById.get(r.facility_id)!.name,
    phone: r.display ?? r.email,
    label: r.label,
    ...c,
    summaryDateBefore: `${r.provenance === "live" || r.provenance === "saved" ? "published" : r.provenance} ${fmt(r.source_date) ?? ""}`.trim(),
    summaryDateAfter: dateKind,
  };
});
const dateRows = [...new Set(results.flatMap((r) => JSON.parse(r.evidence_ids_json) as string[]))]
  .map((id) => evById.get(id))
  .filter(Boolean)
  .map((e) => ({ id: e!.id, subject: facById.get(e!.subject_id)?.name ?? e!.subject_id, field: e!.field, value: e!.value, ...dateLabel(e!) }))
  .filter((x) => x.issue);

const out = { asOf: AS_OF, evidence: evOut, facilities: facOut, links: links.map((l) => ({ ...l, a: facById.get(l.a)!.name, b: facById.get(l.b)!.name })), contacts: contactOut, routes: routeRows, dates: dateRows, results: resultOut, searches: searchOut, openers, controls };
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

/* Console report */
const pad = (s: unknown, n: number) => String(s ?? "").slice(0, n).padEnd(n);
console.log(`\n=== EVIDENCE (operating fields): ${evOut.length} rows · accepted ${evOut.filter((x) => x.verdict === "accepted").length} · weak ${evOut.filter((x) => x.verdict === "weak").length} · rejected ${evOut.filter((x) => x.verdict === "rejected").length}`);
for (const x of evOut.filter((x) => x.verdict !== "accepted")) console.log(`${pad(x.verdict, 8)} ${pad(x.id, 24)} ${pad(x.scope, 4)} ${pad(x.subject, 34)} ${pad(x.field + "=" + x.value, 30)} ${pad(x.reason, 58)} | ${x.quote.slice(0, 90)}`);
console.log(`\n=== FACILITIES`);
for (const x of facOut) console.log(`${pad(x.before, 62)} ${pad(x.provenance, 5)} ${pad(x.territory, 10)} call:${x.beforeCallable ? "Y" : "n"}→${x.afterCallable ? "Y" : "n"}  ${pad(x.after, 12)} ${x.display !== x.before ? `rename→ "${x.display}" ` : ""}[${x.basis}] ${x.reasons.join(" | ")}${x.suggestion ? ` (suggest: ${x.suggestion})` : ""}`);
console.log(`\n=== DUPLICATE PAIRS`);
for (const l of out.links) console.log(`${pad(l.outcome, 10)} ${l.a}  <->  ${l.b}  :: ${l.signals.join("; ")}`);
console.log(`\n=== CONTACTS`);
for (const c of contactOut) console.log(`${pad(c.status, 12)} ${pad(c.facility, 46)} ${pad(c.name ?? "-", 24)} ${c.label}${c.suggestion ? ` (suggest "${c.suggestion}")` : ""}`);
console.log(`\n=== ROUTES`);
for (const r of routeRows) console.log(`${pad(r.facility, 46)} ${pad(r.phone, 28)} ${pad(r.before, 20)}→ ${pad(r.after, 20)} ${r.callableHeld ? "[held: facility not eligible] " : ""}${r.why} | date: "${r.summaryDateBefore}" → "${r.summaryDateAfter}"`);
console.log(`\n=== DATE CHIPS ON MATCH EVIDENCE WITH A MISMATCH`);
for (const d of dateRows) console.log(`${pad(d.subject, 46)} ${pad(d.field + "=" + (d.value ?? ""), 26)} UI: ${pad(d.uiShows, 14)} → ${d.proposed}`);
console.log(`\n=== SEARCH RESULTS`);
for (const r of resultOut)
  console.log(
    `${pad(r.search, 36)} #${r.rank} ${pad(r.facility, 58)} ${pad(r.before.kind, 20)}→ ${pad(r.after.status, 12)} ${pad(r.after.kind ?? "-", 20)} ${r.reproduced === false ? "[matcher repro MISMATCH] " : ""}${r.after.why}`,
  );
console.log(`\n=== SEARCH COUNTS`);
for (const s of searchOut) console.log(JSON.stringify(s));
console.log(`\n=== OPENERS`);
for (const o of openers) console.log(JSON.stringify(o));
console.log(`\n=== CONTROLS`);
console.log(JSON.stringify(controls, null, 1));
console.log(`\nWrote ${OUT}`);
db.close();
