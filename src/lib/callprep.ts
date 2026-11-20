/**
 * Call-prep wording (docs/pilot/IMPLEMENTATION_PLAN.md decision 6, B5): the fit line, the routing instruction, the
 * stored next-action line and the reception opener. Pure and client-safe; the DB-reading builder that assembles a
 * CallPrepView is buildCallPrep() in src/lib/calls/prep.ts. The rep's name always comes from configuration (SDR_NAME);
 * nothing here names a rep, a territory or a company.
 */
import type { AskFor, FitLine } from "./api-types";
import type { EvidenceAcceptance, EvidenceScope, EvidenceStatus, FacilityType, MatchKind, RouteType } from "./types";
import { PACKING_UNCONFIRMED } from "./client/vocabulary";
import { STEP_EQUIV } from "./questions";

/**
 * Steps whose being unconfirmed yields PACKING_UNCONFIRMED: bagging, case packing, cartoning, wrapping, flow wrapping,
 * sealing, kitting, palletizing, filling, canning, bottling, labeling.
 */
export const PACKING_STEPS: ReadonlySet<string> = new Set([
  "bagging",
  "case packing",
  "cartoning",
  "wrapping",
  "flow wrapping",
  "sealing",
  "kitting",
  "palletizing",
  "filling",
  "canning",
  "bottling",
  "labeling",
]);

/* ------------------------------------------------------------------ */
/* Who to ask for, and the site                                         */
/* ------------------------------------------------------------------ */

/** "Production / packing manager" → "production or packing manager"; null → "whoever oversees packing". Display only. */
export function roleText(role: string | null | undefined): string {
  // A stored role can carry a research note in parentheses ("Packaging lead (name not published)"): not words to say.
  const r = (role ?? "")
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^the\s+/i, "");
  if (!r) return "whoever oversees packing";
  return r
    .replace(/\s*\/\s*/g, " or ")
    .split(" ")
    .map((w) => (w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}

/**
 * Named contact → { "<Name>, <Title>", "contact" }; else { "the " + roleText(role), "role" } ("whoever oversees packing"
 * with no role). A title drops a parenthetical research note the same way a role does ("Wholesale contact (first name
 * only on site)" → "Wholesale contact"); the name is kept as stored.
 */
export function askForPhrase(a: { contactName?: string | null; contactTitle?: string | null; role?: string | null }): AskFor {
  const name = a.contactName?.replace(/\s+/g, " ").trim();
  if (name) {
    const title = a.contactTitle
      ?.replace(/\s*\([^)]*\)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return { text: title ? `${name}, ${title}` : name, kind: "contact" };
  }
  const role = a.role?.trim();
  return { text: role ? `the ${roleText(role)}` : roleText(null), kind: "role" };
}

const NON_PLANT_TYPES = new Set<FacilityType>(["distribution_center", "fulfillment_center", "brand_office"]);

/** From the facility type and confirmed tags: "bakery" | "roastery" | "brewery" | "chocolate factory" | "plant" | "site". */
export function siteNoun(a: { facilityType?: FacilityType | null; confirmedTags?: readonly string[] }): string {
  const t = a.facilityType ?? null;
  if (t && NON_PLANT_TYPES.has(t)) return "site";
  const tags = new Set((a.confirmedTags ?? []).map((x) => x.toLowerCase().trim()));
  if (tags.has("roasting")) return "roastery";
  if (tags.has("brewing")) return "brewery";
  if (tags.has("chocolate")) return "chocolate factory";
  if (tags.has("baking")) return "bakery";
  if (t === "production_plant" || t === "co_packer") return "plant";
  return "site";
}

/** Last words that already name a site, so a facility-name suffix ending in one needs no noun appended. */
const SITE_WORDS = new Set([
  "plant",
  "plants",
  "bakery",
  "site",
  "facility",
  "factory",
  "roastery",
  "brewery",
  "winery",
  "distillery",
  "creamery",
  "dairy",
  "mill",
  "kitchen",
  "warehouse",
  "location",
  "campus",
  "center",
  "centre",
  "hub",
  "office",
  "building",
  "works",
  "operation",
  "operations",
  "dc",
]);

/**
 * The words for the site: the facility-name suffix after " — " when present ("Alameda Point bakery", "Reno plant");
 * a suffix that is only a place ("Fairfield") gets the noun appended ("Fairfield plant"); else "{City} {noun}"; else
 * noun. Never includes an article.
 */
export function sitePhrase(a: { facilityName?: string | null; city?: string | null; noun: string }): string {
  const name = a.facilityName ?? "";
  const i = name.lastIndexOf(" — ");
  const tail = i >= 0 ? name.slice(i + 3).trim().replace(/^the\s+/i, "") : "";
  if (tail) {
    const last = (tail.toLowerCase().match(/[a-z]+(?=[^a-z]*$)/) ?? [""])[0];
    const noun = a.noun.trim();
    return SITE_WORDS.has(last) || !noun || last === noun.toLowerCase().split(/\s+/).pop() ? tail : `${tail} ${noun}`;
  }
  const city = a.city?.trim();
  return city ? `${city} ${a.noun}` : a.noun;
}

/* ------------------------------------------------------------------ */
/* Routing instruction and next action                                  */
/* ------------------------------------------------------------------ */

/** Route words used in routing instructions ("Site switchboard" for a number printed with this site's address). */
const ROUTE_WORDS: Record<RouteType, string> = {
  company_line: "Company line",
  corporate_office: "Corporate office",
  facility_switchboard: "Site switchboard",
  direct_line: "Direct line",
  referral: "Referral",
  email: "Email",
  web_form: "Web contact form",
};

/**
 * Routing instruction (decision 6). form "row": "Company line · Ask for the production or packing manager".
 * form "call": company_line "Company line · Ask for the {site}, then {askFor}"; corporate_office "Corporate office ·
 * Ask who runs the {site}, then for {askFor}"; facility_switchboard "Site switchboard · Ask for {askFor}"; direct_line
 * "Direct line · {contact}"; referral "Referral · Ask for {askFor}{, referred by X}"; email/web_form "{Type} only".
 * No dates, no phone number.
 */
export function routingInstruction(
  a: { routeType: RouteType; askFor: AskFor | null; site?: string | null; referrer?: string | null },
  form: "row" | "call",
): string {
  const label = ROUTE_WORDS[a.routeType] ?? "Route";
  const who = a.askFor?.text?.trim() || roleText(null);
  const site = a.site?.trim() || null;
  switch (a.routeType) {
    case "email":
    case "web_form":
      return `${label} only`;
    case "direct_line":
      return a.askFor?.kind === "contact" ? `${label} · ${who}` : `${label} · Ask for ${who}`;
    case "referral": {
      const by = a.referrer?.trim();
      return `${label} · Ask for ${who}${by ? `, referred by ${by}` : ""}`;
    }
    case "company_line":
      if (form === "call" && site) return `${label} · Ask for the ${site}, then ${who}`;
      return `${label} · Ask for ${who}`;
    case "corporate_office":
      if (form === "call") return `${label} · Ask who runs the ${site ?? "site"}, then for ${who}`;
      return `${label} · Ask for ${who}`;
    case "facility_switchboard":
    default:
      return `${label} · Ask for ${who}`;
  }
}

/**
 * Stored / row next-action text for a phone route (decision 6). The ONE format for content.ts nextActionText,
 * load.ts nextActionFor and discovery.ts nextActionFor: "{routingInstruction(a, "call")} · {dateClause}", e.g.
 * "Site switchboard · Ask for the packaging manager · dated Feb 27, 2024". No phone number (the number is shown beside
 * it on every screen). dateClause null/empty → no " · " tail.
 */
export function nextActionLine(a: { routeType: RouteType; askFor: AskFor | null; site?: string | null; referrer?: string | null; dateClause?: string | null }): string {
  const base = routingInstruction(a, "call");
  const date = a.dateClause?.trim();
  return date ? `${base} · ${date}` : base;
}

/* ------------------------------------------------------------------ */
/* Openers                                                              */
/* ------------------------------------------------------------------ */

/** "Hi, this is {rep} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the right person?" */
export function receptionOpener(rep: string, site: string): string {
  return `Hi, this is ${rep} with Formic. I'm trying to reach whoever oversees packing at the ${site}. Are you the right person?`;
}

/** "Hi, this is {rep} with Formic. {verifyQuestion}" */
export function verifyOpener(rep: string, verifyQuestion: string): string {
  return `Hi, this is ${rep} with Formic. ${verifyQuestion.trim()}`;
}

/* ------------------------------------------------------------------ */
/* Fit line                                                             */
/* ------------------------------------------------------------------ */

/** "Bagging?" / "Manual case packing?" / "bags" → the canonical step words. */
function normalizeUnconfirmed(v: string): string {
  return v.trim().toLowerCase().replace(/\?+$/, "").replace(/^manual\s+/, "").trim();
}

/** PACKING_UNCONFIRMED when any unconfirmed value is in PACKING_STEPS (or its STEP_EQUIV partner); else null. */
export function packingCaveat(unconfirmed: Iterable<string>): string | null {
  for (const raw of unconfirmed) {
    const v = normalizeUnconfirmed(raw ?? "");
    if (!v) continue;
    if (PACKING_STEPS.has(v)) return PACKING_UNCONFIRMED;
    const step = STEP_EQUIV[v];
    if (step && PACKING_STEPS.has(step)) return PACKING_UNCONFIRMED;
  }
  return null;
}

/**
 * The packing caveat for a talk track or call prep (decision 6, 9): PACKING_UNCONFIRMED when the site has a packing
 * step on record that no source confirms there (a hypothesis such as "bagging?", the same rule as the fit line's
 * caveat), or when no packing step is confirmed at all; null when every packing step on record is confirmed and at
 * least one is. `confirmed` = canonical values of acceptedFacilityTags; `unconfirmed` = the site's unconfirmed step
 * values ("bagging", "Manual case packing?" — both forms are read).
 */
export function packingNote(a: { confirmed: Iterable<string>; unconfirmed?: Iterable<string> }): string | null {
  const ok = new Set([...a.confirmed].map((v) => (v ?? "").toString().toLowerCase().trim()));
  const isConfirmed = (v: string) => ok.has(v) || ok.has(STEP_EQUIV[v] ?? "") || [...ok].some((c) => STEP_EQUIV[c] === v);
  const open = [...(a.unconfirmed ?? [])].map((v) => normalizeUnconfirmed(v ?? "")).filter((v) => v && !isConfirmed(v));
  if (packingCaveat(open)) return PACKING_UNCONFIRMED;
  const anyConfirmed = [...ok].some((v) => PACKING_STEPS.has(v) || PACKING_STEPS.has(STEP_EQUIV[v] ?? ""));
  return anyConfirmed ? null : PACKING_UNCONFIRMED;
}

export interface FitEvidence {
  id: string;
  /** process | work_step | pack_format | product | … */
  field: string;
  /** Canonical tag value. */
  value: string | null;
  acceptance?: EvidenceAcceptance | null;
  status?: EvidenceStatus;
  scope?: EvidenceScope | null;
  /** source.publishedAt — never retrievedAt. */
  publishedAt: string | null;
}

const STEP_FIELDS = new Set(["process", "work_step", "pack_format"]);
const MAX_FIT_TERMS = 3;

function yearOf(publishedAt: string | null | undefined): number | null {
  if (!publishedAt) return null;
  const m = /^(\d{4})(?:-|$)/.exec(publishedAt.trim());
  if (m) return Number(m[1]);
  const d = new Date(publishedAt);
  return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
}

/** "Baking and mixing" · "Baking, mixing and slicing". */
function listText(values: string[]): string {
  const v = values.length > 1 ? `${values.slice(0, -1).join(", ")} and ${values[values.length - 1]}` : (values[0] ?? "");
  return v.charAt(0).toUpperCase() + v.slice(1);
}

function isUsable(e: FitEvidence): boolean {
  if (!e.value || !e.value.trim()) return false;
  if (e.acceptance === "rejected") return false;
  if (e.acceptance === "accepted") return e.status !== "hypothesis";
  // A rep or call confirmation stands even before the review has run.
  return e.status === "rep_confirmed" || e.status === "call_confirmed";
}

/**
 * The fit sentence (decision 6). Steps = accepted rows with field process | work_step | pack_format; if none, products.
 * site/historical: "{Steps} documented here in {YYYY}." · mixed years "{Steps} documented here ({Y1}–{Y2})." · no
 * date "{Steps} documented at this site." · company scope "{Steps} stated company-wide ({YYYY})." ·
 * product_comparison "{Products} documented here in {YYYY}; no shared work step documented."
 * caveat = packingCaveat(unconfirmed). Null when no accepted evidence. Never names a company. The year is the
 * document (publication) year only, never a retrieval year.
 */
export function fitLine(a: { matchKind: MatchKind; evidence: readonly FitEvidence[]; unconfirmed?: readonly string[] }): FitLine | null {
  const usable = a.evidence.filter((e) => isUsable(e) && e.scope !== "unverified");
  if (!usable.length) return null;
  const productOnly = a.matchKind === "product_comparison";
  const steps = usable.filter((e) => STEP_FIELDS.has(e.field));
  const products = usable.filter((e) => e.field === "product");
  let rows = productOnly ? (products.length ? products : steps) : steps.length ? steps : products;
  if (!rows.length) return null;

  // Site-level evidence first; company-wide only when nothing at the site supports the line.
  const local = rows.filter((e) => e.scope !== "company");
  const companyOnly = local.length === 0;
  if (!companyOnly) rows = local;

  const values: string[] = [];
  const used: FitEvidence[] = [];
  const seen = new Set<string>();
  for (const e of rows) {
    const v = e.value!.trim().toLowerCase();
    const cls = STEP_EQUIV[v] ?? v;
    if (seen.has(cls)) {
      used.push(e); // another row behind a term already in the sentence
      continue;
    }
    if (values.length >= MAX_FIT_TERMS) continue;
    seen.add(cls);
    values.push(v);
    used.push(e);
  }
  const years = [...new Set(used.map((e) => yearOf(e.publishedAt)).filter((y): y is number => y != null))].sort((x, y) => x - y);
  const single = years.length === 1 ? years[0] : null;
  const range: [number, number] | null = years.length > 1 ? [years[0], years[years.length - 1]] : null;
  const what = listText(values);

  let text: string;
  if (companyOnly) {
    text = single != null ? `${what} stated company-wide (${single}).` : range ? `${what} stated company-wide (${range[0]}–${range[1]}).` : `${what} stated company-wide.`;
  } else {
    const when = single != null ? `documented here in ${single}` : range ? `documented here (${range[0]}–${range[1]})` : "documented at this site";
    text = productOnly ? `${what} ${when}; no shared work step documented.` : `${what} ${when}.`;
  }

  const scopes = new Set(used.map((e) => e.scope ?? null));
  const scope: EvidenceScope | null = companyOnly
    ? "company"
    : scopes.has("site")
      ? "site"
      : scopes.has("historical")
        ? "historical"
        : null;

  return {
    text,
    year: single,
    yearRange: range,
    scope,
    evidenceIds: used.map((e) => e.id),
    caveat: packingCaveat(a.unconfirmed ?? []),
  };
}
