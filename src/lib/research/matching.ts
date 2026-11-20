/**
 * Discovery matcher (R2b, credibility review U1 §2.4). The SAME rules apply to a facility found on a fetched page
 * (live / fixture) and to a facility already stored (saved records, earlier live finds):
 *
 *  - Only verified site evidence counts (published / rep-confirmed / call-confirmed tags or facility evidence).
 *    Hypothesis tags ("case packing?") never make a match; they are listed as unconfirmed. The credibility review
 *    (src/lib/review/classify.ts) also downgrades tags whose only evidence is weak or rejected before calling this.
 *  - Match kinds:
 *      company_peer        — a product in the reference's family (and, for a service search, a shared work step);
 *      workflow_comparison — a shared work step at the site (not a process such as baking or roasting);
 *      product_comparison  — a comparable product only, no shared work step documented (never in a service search);
 *      not a match         — process-only overlap, a product-only overlap in a service search, no overlap.
 *  - A service search (fulfillment / co-packing / distribution, or a reference whose own products only describe its
 *    customers) matches on the same documented service, never on someone's product.
 *  - A bare office never matches: discovery is about the physical facility.
 *  - The reason and shared workflow name only the overlapping facts.
 */
import type { DB } from "../db";
import type { EvidenceView } from "../api-types";
import type { DiscoveryCriteria, EvidenceStatus, FacilityType, MatchKind, TagKind } from "../types";
import { evidenceForSubjects, type FacilityRow } from "../read";
import { TAXONOMY_FAMILIES, canonicalValues, familiesOf, kindsOf } from "./taxonomy";
import { GENERIC_STEP_VALUES, facilityTagRows } from "./brief";
import { cap, isVerified, listText, termVariants, uniqCI } from "./researchUtil";
import { reasonDate } from "../review/dates";
import { STEP_EQUIV as QUESTION_STEP_EQUIV } from "../questions";

/* ------------------------------------------------------------------ */
/* Profiles                                                            */
/* ------------------------------------------------------------------ */

export interface ProfileTag {
  kind: TagKind;
  value: string;
  status: EvidenceStatus;
  evidenceIds: string[];
  sourceDomain: string | null;
  /** The source's own (publication) date; null when the page shows none. Never a retrieval date. */
  sourceDate: string | null;
  /** When research retrieved the supporting source (the reference date for "documented in YYYY"). */
  retrievedAt?: string | null;
  /** Verbatim supporting quote (used to notice "by hand" statements). */
  quote?: string | null;
}

export interface SiteProfile {
  facilityId: string | null;
  /** Business / operator name used in sentences ("Firebrand Artisan Breads"). */
  name: string;
  facilityType: FacilityType;
  facilityTypeStatus: EvidenceStatus;
  tags: ProfileTag[];
}

const OPERATING_TAG_FIELDS = new Set(["product", "work_step", "pack_format", "process"]);

function evMatches(e: EvidenceView, kind: string, value: string): boolean {
  const sameField = e.field === kind || (kind === "pack_format" && e.field === "work_step") || (kind === "work_step" && e.field === "pack_format");
  return sameField && (e.value ?? "").toLowerCase().trim() === value;
}

function retrievedOf(e: EvidenceView | null | undefined): string | null {
  return e ? (e.retrievedAt ?? e.source?.retrievedAt ?? null) : null;
}

/** Profile of a stored facility from its tags (authoritative) plus verified evidence-only facts. */
export function storedProfile(db: DB, f: FacilityRow, name: string): SiteProfile {
  const tags = facilityTagRows(db, [f.id]);
  const evs = evidenceForSubjects(db, "facility", [f.id]);
  const out: ProfileTag[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const matching = evs.filter((e) => e.id === t.evidence_id || evMatches(e, t.kind, t.value));
    const src = matching.find((e) => e.source) ?? null;
    out.push({
      kind: t.kind,
      value: t.value,
      status: t.status,
      evidenceIds: [...new Set([t.evidence_id, ...matching.map((e) => e.id)].filter((x): x is string => !!x))],
      sourceDomain: src?.source?.domain ?? null,
      sourceDate: src?.source?.publishedAt ?? null,
      retrievedAt: retrievedOf(src),
      quote: matching.find((e) => e.quote)?.quote ?? null,
    });
    seen.add(`${t.kind}|${t.value}`);
  }
  for (const e of evs) {
    if (!isVerified(e.status) || !OPERATING_TAG_FIELDS.has(e.field) || !e.value) continue;
    const value = e.value.toLowerCase().trim();
    const kind = e.field as TagKind;
    if (seen.has(`${kind}|${value}`)) continue;
    // A value tagged at the site with another kind keeps the tag's status (e.g. hypothesis "bagging").
    if (tags.some((t) => t.value === value)) continue;
    seen.add(`${kind}|${value}`);
    out.push({
      kind,
      value,
      status: e.status,
      evidenceIds: [e.id],
      sourceDomain: e.source?.domain ?? null,
      sourceDate: e.source?.publishedAt ?? null,
      retrievedAt: retrievedOf(e),
      quote: e.quote,
    });
  }
  return { facilityId: f.id, name, facilityType: f.facility_type, facilityTypeStatus: f.facility_type_status, tags: out };
}

/* ------------------------------------------------------------------ */
/* Criteria                                                            */
/* ------------------------------------------------------------------ */

/** Steps too generic to carry a comparison when they only arrive through a synonym ("vacuum sealing" -> "sealing"). */
const WEAK_CANONICAL = new Set(["sealing", "labeling", "capping", "mixing", "blending", "wrapping", "filling"]);

/**
 * Pack formats that imply the corresponding handling step, from the one map in src/lib/questions.ts. Matching keeps
 * only the container formats it always used: "shipping cases" and "pallets" are generic (nearly every plant ships
 * them, GENERIC_STEP_VALUES) and "variety packs" / "sealed retail packs" do not imply the step at the site, so letting
 * them broaden a criterion would loosen eligibility. The question guard reads the full map.
 */
const MATCH_EQUIV_FORMATS = ["bags", "cartons", "kits", "cans", "bottles"] as const;
const STEP_EQUIV: Readonly<Record<string, string>> = Object.fromEntries(MATCH_EQUIV_FORMATS.map((k) => [k, QUESTION_STEP_EQUIV[k]]));

function canonicalKeys(term: string, broaden: boolean): string[] {
  const t = term.toLowerCase().trim();
  if (!t) return [];
  const keys = new Set<string>(termVariants(t));
  const canon = canonicalValues(t);
  for (const c of canon) {
    if (c === t || broaden || !WEAK_CANONICAL.has(c)) keys.add(c);
  }
  for (const k of [...keys]) if (STEP_EQUIV[k]) keys.add(STEP_EQUIV[k]);
  return [...keys];
}

/**
 * Work-step overlap is scoped by product family: the Mary's search wants snack/bakery plants that bag or case
 * pack, the True Story search wants protein processors with comparable secondary packaging — a bakery's case
 * packing is not a True Story comparison, and slicing loaves is not slicing deli meat. A step therefore counts
 * only when the site's verified product family is compatible with the search's families. A customer-descriptor
 * family (CPG fulfillment: "consumer packaged goods", "specialty foods", "gift sets") makes the search
 * family-agnostic only when it is the ONLY family (a World Pantry kitting search accepts any product); when a real
 * product family is also present, the descriptor is ignored for scoping. A site with no verified product yet is
 * judged on its steps alone.
 */
const UNIVERSAL_FAMILIES = new Set(["cpg_fulfillment"]);

/** Facility types that sell a service rather than make a product of their own. */
const SERVICE_TYPES = new Set<FacilityType>(["fulfillment_center", "co_packer", "distribution_center"]);

export interface PreparedCriteria {
  criteria: DiscoveryCriteria;
  productKeys: Set<string>;
  stepKeys: Set<string>;
  /** Families of the criteria's product terms plus the reference's verified products. */
  criteriaFamilies: Set<string>;
  /** Families of the reference's own verified products (company-peer basis). */
  refFamilies: Set<string>;
  refProductKeys: Set<string>;
  refName: string | null;
  /** "Reno cracker plant" — short label of the reference site. */
  refSiteLabel: string | null;
  refProducts: string[];
  /**
   * The reference sells a service (fulfillment, co-packing, distribution): a match needs the same documented work
   * step; a shared product alone never makes one.
   */
  service: boolean;
}

/** Products whose only family is a universal one ("CPG", "specialty foods") say who the customers are, not what is made. */
export function universalOnly(value: string): boolean {
  const fams = familiesOf([value]);
  return fams.length > 0 && fams.every((f) => UNIVERSAL_FAMILIES.has(f));
}

/** Service search: every facility type of interest is a service type, or the reference's products only describe customers. */
export function isServiceSearch(criteria: Pick<DiscoveryCriteria, "facilityTypes">, refProducts: string[], hasReference: boolean): boolean {
  if (criteria.facilityTypes.length > 0 && criteria.facilityTypes.every((t) => SERVICE_TYPES.has(t))) return true;
  return hasReference && refProducts.length > 0 && refProducts.every((p) => universalOnly(p));
}

export function prepareCriteria(
  criteria: DiscoveryCriteria,
  ref: { name: string | null; siteLabel: string | null; products: string[]; service?: boolean },
): PreparedCriteria {
  const productKeys = new Set<string>();
  for (const t of criteria.productTerms) for (const k of canonicalKeys(t, true)) productKeys.add(k);
  const stepKeys = new Set<string>();
  for (const t of criteria.workSteps) {
    if (GENERIC_STEP_VALUES.has(t.toLowerCase())) continue;
    for (const k of canonicalKeys(t, false)) if (!GENERIC_STEP_VALUES.has(k)) stepKeys.add(k);
  }
  const refProductKeys = new Set<string>();
  for (const p of ref.products) for (const k of canonicalKeys(p, true)) refProductKeys.add(k);
  const refFamilies = new Set(ref.products.length ? familiesOf(ref.products) : []);
  return {
    criteria,
    productKeys,
    stepKeys,
    criteriaFamilies: new Set([...(criteria.productTerms.length ? familiesOf(criteria.productTerms) : []), ...refFamilies]),
    refFamilies,
    refProductKeys,
    refName: ref.name,
    refSiteLabel: ref.siteLabel,
    refProducts: ref.products,
    service: ref.service ?? isServiceSearch(criteria, ref.products, !!ref.name),
  };
}

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

export interface MatchEvaluation {
  matched: boolean;
  /** Why not: no comparable verified site evidence, or the site is only an office. */
  rejection: "no_overlap" | "office_only" | null;
  productOverlap: ProfileTag[];
  stepOverlap: ProfileTag[];
  /** Shared work steps / pack formats (not processes): the basis of a workflow comparison. */
  workStepOverlap?: ProfileTag[];
  sameFamily: boolean;
  verifiedProducts: ProfileTag[];
  verifiedSteps: ProfileTag[];
  /** Why an overlap did not make a match ("process only", "a service search needs a shared work step"). */
  note?: string | null;
  /** The criteria were a service search. */
  service?: boolean;
}

function keysOf(value: string): string[] {
  return canonicalKeys(value, true);
}

/** One tag per value (a value can be both a work step and a process, e.g. "bagging"); verified wins. */
function uniqueByValue(tags: ProfileTag[]): ProfileTag[] {
  const out = new Map<string, ProfileTag>();
  for (const t of tags) {
    const cur = out.get(t.value);
    if (!cur) out.set(t.value, t);
    else if (!isVerified(cur.status) && isVerified(t.status)) out.set(t.value, { ...t, evidenceIds: [...new Set([...t.evidenceIds, ...cur.evidenceIds])] });
    else out.set(t.value, { ...cur, kind: cur.kind === "process" && t.kind !== "process" && t.kind !== "product" ? t.kind : cur.kind, evidenceIds: [...new Set([...cur.evidenceIds, ...t.evidenceIds])] });
  }
  return [...out.values()];
}

/** A work step or pack format (case packing, kitting, bags), not a process such as baking or roasting. */
export function isWorkStep(t: Pick<ProfileTag, "kind" | "value">): boolean {
  if (t.kind === "work_step" || t.kind === "pack_format") return true;
  if (t.kind !== "process") return false;
  return kindsOf(t.value).some((k) => k === "work_step" || k === "pack_format");
}

function realFamilies(values: string[]): string[] {
  return (values.length ? familiesOf(values) : []).filter((f) => !UNIVERSAL_FAMILIES.has(f));
}

export function evaluateProfile(p: SiteProfile, pc: PreparedCriteria): MatchEvaluation {
  const verified = p.tags.filter((t) => isVerified(t.status));
  const verifiedProducts = uniqueByValue(verified.filter((t) => t.kind === "product"));
  const verifiedSteps = uniqueByValue(verified.filter((t) => t.kind !== "product" && !GENERIC_STEP_VALUES.has(t.value)));
  const familyHit = (t: ProfileTag) =>
    !universalOnly(t.value) &&
    (keysOf(t.value).some((k) => pc.refProductKeys.has(k)) ||
      (pc.refFamilies.size > 0 && familiesOf([t.value]).some((f) => pc.refFamilies.has(f) && !UNIVERSAL_FAMILIES.has(f))));
  // A CPG / specialty-food mention alone never makes a match: it says little about the operation on site.
  const productOverlap = verifiedProducts.filter((t) => !universalOnly(t.value) && (familyHit(t) || keysOf(t.value).some((k) => pc.productKeys.has(k))));
  const sameFamily = verifiedProducts.some(familyHit);
  // Scoping by real product families only: a customer descriptor on either side never opens or closes a family.
  const siteFamilies = new Set(realFamilies(verifiedProducts.map((t) => t.value)));
  const searchFamilies = new Set([...pc.criteriaFamilies].filter((f) => !UNIVERSAL_FAMILIES.has(f)));
  const universal = !pc.criteriaFamilies.size || [...pc.criteriaFamilies].every((f) => UNIVERSAL_FAMILIES.has(f));
  // A service (kitting, fulfillment, co-packing) is the same work whatever product it handles: a service search
  // compares the documented service across families, and a product never makes the match on its own (below).
  const familyCompatible = pc.service || universal || !siteFamilies.size || [...siteFamilies].some((f) => searchFamilies.has(f));
  const stepOverlap = familyCompatible ? verifiedSteps.filter((t) => keysOf(t.value).some((k) => pc.stepKeys.has(k))) : [];
  const workStepOverlap = stepOverlap.filter(isWorkStep);
  const officeOnly = p.facilityType === "brand_office" && isVerified(p.facilityTypeStatus);
  let basis: boolean;
  let note: string | null = null;
  if (pc.service) {
    basis = workStepOverlap.length > 0;
    if (!basis && (productOverlap.length || stepOverlap.length))
      note = "A service search needs the same documented work step (for example kitting or fulfillment); a shared product or process is not enough";
  } else {
    basis = productOverlap.length > 0 || workStepOverlap.length > 0;
    if (!basis && stepOverlap.length) note = "Only a process overlaps (for example baking or roasting); no shared product family or work step";
  }
  return {
    matched: basis && !officeOnly,
    rejection: officeOnly ? "office_only" : basis ? null : "no_overlap",
    productOverlap,
    stepOverlap,
    workStepOverlap,
    sameFamily,
    verifiedProducts,
    verifiedSteps,
    note,
    service: pc.service,
  };
}

function workSteps(ev: MatchEvaluation): ProfileTag[] {
  return ev.workStepOverlap ?? ev.stepOverlap.filter(isWorkStep);
}

export function matchKindFor(ev: MatchEvaluation, isCustomer: boolean): MatchKind {
  if (isCustomer) return "existing_customer";
  if (ev.sameFamily && (!ev.service || workSteps(ev).length > 0)) return "company_peer";
  if (workSteps(ev).length > 0) return "workflow_comparison";
  return "product_comparison";
}

/* ------------------------------------------------------------------ */
/* Shared workflow, reason, unconfirmed                                */
/* ------------------------------------------------------------------ */

const DRY_FAMILIES = new Set(["dry_snack_bakery", "confectionery", "coffee_tea"]);

interface WorkflowRule {
  test: (vals: string[], families: Set<string>) => boolean;
  phrase: string;
}

const has = (vals: string[], re: RegExp) => vals.some((v) => re.test(v));

const WORKFLOW_RULES: WorkflowRule[] = [
  { test: (v) => has(v, /kit|variety pack|bundl|gift set|assortment|subscription box/), phrase: "Recurring variety-pack assembly" },
  { test: (v) => has(v, /sealed retail pack|vacuum|modified atmosphere/), phrase: "Sealed deli packs into cases" },
  { test: (v, f) => has(v, /bagging|^bags$/) && (has(v, /case pack|shipping case/) || [...f].some((x) => DRY_FAMILIES.has(x))), phrase: "Bagged dry product into shipping cases" },
  { test: (v) => has(v, /wrap/) && !has(v, /stretch wrap/), phrase: "Wrapped product into retail cases" },
  { test: (v) => has(v, /slic/), phrase: "Sliced product packed for retail" },
  { test: (v) => has(v, /canning|^cans$/), phrase: "Cans into cases" },
  { test: (v) => has(v, /bottling|^bottles$|filling|^jugs$/), phrase: "Filled containers into cases" },
  { test: (v) => has(v, /carton/), phrase: "Cartoned product into shipping cases" },
  { test: (v) => has(v, /bagging|^bags$|pouch/), phrase: "Bagged product into shipping cases" },
  { test: (v) => has(v, /case pack/), phrase: "Packed product into shipping cases" },
  { test: (v) => has(v, /palletiz|stretch wrap/), phrase: "Cases onto pallets" },
  { test: (v) => has(v, /order fulfil|open-case pick|pick and pack/), phrase: "Picked orders packed for shipment" },
  { test: (v) => has(v, /co-packing/), phrase: "Co-packed product into cases" },
  { test: (v) => has(v, /refrigerated dispatch/), phrase: "Chilled product dispatched in cases" },
];

/**
 * Short phrase naming the shared operation ("Recurring variety-pack assembly"), built ONLY from the steps the site
 * and the search share. Null when nothing is shared (a product comparison): the site's own steps are not "shared".
 */
export function sharedWorkflowFor(ev: MatchEvaluation): string | null {
  const overlap = withoutEquivalentFormats(uniqCI(ev.stepOverlap.map((t) => t.value)));
  if (!overlap.length) return null;
  const families = new Set(familiesOf(ev.productOverlap.map((t) => t.value)));
  const rule = WORKFLOW_RULES.find((r) => r.test(overlap, families));
  if (rule) return rule.phrase;
  return `${cap(listText(overlap.slice(0, 3)))} on site`;
}

/** Handling steps whose manual / automated status is the key unknown, in order of importance for Formic. */
const HANDLING_PRIORITY = ["case packing", "kitting", "bagging", "cartoning", "palletizing", "bundling", "wrapping", "flow wrapping"];
const MANUAL_RE = /\bby hand\b|\bmanual(?:ly)?\b|\bhand[- ]?pack/i;

/** Unconfirmed work kept with a question mark: hypothesis steps at the site, and manual handling of the key step. */
export function unconfirmedFor(p: SiteProfile, ev: MatchEvaluation, pc: PreparedCriteria): string[] {
  const hyp = uniqueByValue(p.tags)
    .filter((t) => !isVerified(t.status) && t.kind !== "product" && !GENERIC_STEP_VALUES.has(t.value))
    .map((t) => `${cap(t.value)}?`);
  // A published "packed into cases by hand" settles manual handling for that step.
  const manualKnown = new Set(p.tags.filter((t) => isVerified(t.status) && MANUAL_RE.test(t.quote ?? "")).map((t) => t.value));
  const present = new Set([
    ...ev.stepOverlap.map((t) => t.value),
    ...p.tags.filter((t) => t.kind !== "product").map((t) => t.value),
    ...pc.criteria.workSteps.map((s) => s.toLowerCase()),
  ]);
  const key = HANDLING_PRIORITY.find((s) => present.has(s) && !manualKnown.has(s)) ?? (manualKnown.size ? null : "packing");
  const manual = key ? [`Manual ${key}?`] : [];
  return uniqCI([...hyp, ...manual]).slice(0, 4);
}

function verbFor(type: FacilityType): string {
  if (type === "co_packer") return "co-packs";
  if (type === "fulfillment_center" || type === "distribution_center") return "handles";
  return "makes";
}

const FAMILY_WORDS: Record<string, string> = Object.fromEntries(Object.entries(TAXONOMY_FAMILIES).map(([k, v]) => [k, v.toLowerCase()]));

/**
 * One or two plain sentences built ONLY from the overlap: what the site does that the search asks about (with the
 * source domain and the kind of date — "documented in 2022" for an old record about work steps), then why it
 * resembles the reference, labeled by match kind. `asOf` is the reference date for "documented in" (defaults to the
 * supporting source's retrieval date).
 */
export function matchReasonFor(args: {
  profile: SiteProfile;
  ev: MatchEvaluation;
  pc: PreparedCriteria;
  isCustomer: boolean;
  owner: string | null;
  asOf?: string | null;
}): string {
  const { profile: p, ev, pc } = args;
  const kind = matchKindFor(ev, false);
  const products = uniqCI(ev.productOverlap.map((t) => t.value)).slice(0, 3);
  const steps = withoutEquivalentFormats(uniqCI(ev.stepOverlap.map((t) => t.value))).slice(0, 3);
  const support = [...ev.stepOverlap, ...ev.productOverlap].find((t) => t.sourceDomain) ?? null;
  const supportField = support ? (support.kind === "product" ? "product" : support.kind) : null;
  const src = support ? [support.sourceDomain, reasonDate(support.sourceDate, supportField, args.asOf ?? support.retrievedAt ?? null)].filter(Boolean).join(", ") : "";
  let s1: string;
  if (products.length) {
    s1 = `${p.name} ${verbFor(p.facilityType)} ${listText(products)}`;
    if (steps.length) s1 += `, with ${listText(steps)} on site`;
  } else if (steps.length) {
    s1 = `${p.name} runs ${listText(steps)} on site`;
  } else {
    s1 = p.name;
  }
  s1 += src ? ` (${src}).` : ".";

  const shared = withoutEquivalentFormats(uniqCI(workSteps(ev).map((t) => t.value))).slice(0, 3);
  const families = uniqCI(
    realFamilies(products)
      .filter((f) => !pc.refFamilies.size || pc.refFamilies.has(f))
      .map((f) => FAMILY_WORDS[f] ?? f),
  );
  const clauses: string[] = [];
  if (kind === "company_peer") {
    clauses.push(`makes a product in the same family${families.length ? ` (${listText(families)})` : ""}`);
    if (steps.length) clauses.push(`runs ${listText(steps)}`);
  } else if (kind === "workflow_comparison") {
    clauses.push(`runs ${listText(shared)}`);
    if (products.length) clauses.push(`makes comparable products (${listText(products)})`);
  } else {
    clauses.push(`makes a comparable product (${listText(products)}); no shared work step is documented`);
  }
  const why = listText(clauses);
  const s2 = pc.refName ? `Like ${pc.refName}${pc.refSiteLabel ? ` (${pc.refSiteLabel})` : ""}, it ${why}.` : `It matches the request: it ${why}.`;
  const s3 = args.isCustomer ? ` Existing Formic customer${args.owner ? ` — account owner ${args.owner}` : ""}; route through the owner.` : "";
  return `${s1} ${s2}${s3}`;
}

/** "bagging" and "bags" say the same thing in a sentence: keep the step, drop the matching pack format. */
export function withoutEquivalentFormats(values: string[]): string[] {
  const set = new Set(values);
  return values.filter((v) => !(STEP_EQUIV[v] && set.has(STEP_EQUIV[v])));
}

/** Evidence ids supporting the match (overlapping site evidence first). */
export function supportingEvidenceIds(ev: MatchEvaluation): string[] {
  return [...new Set([...ev.productOverlap, ...ev.stepOverlap].flatMap((t) => t.evidenceIds))];
}
