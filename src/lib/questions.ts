/**
 * The only place that decides whether a question may name a work step, pack format, process or product
 * (docs/pilot/IMPLEMENTATION_PLAN.md decision 6, B4). A question may name a step only if that step is confirmed for
 * the site; otherwise it asks openly ("How do finished loaves get packed for wholesale orders today?").
 *
 * Pure and client-safe: no database access. Callers pass `confirmed` = the canonical values of the facility's
 * verified-status tags whose evidence the review accepts (acceptedFacilityTags); company-wide-only evidence is not
 * confirmation.
 */
import { findTaxonomyHits } from "./research/taxonomy";
import { isPluralNoun } from "./talktrack";

/**
 * Step ↔ format equivalents, keyed format → step (moved here from matching.ts; matching.ts imports it):
 * bagging↔bags, case packing↔shipping cases, canning↔cans, cartoning↔cartons, kitting↔kits / variety packs,
 * palletizing↔pallets, sealing↔sealed retail packs, bottling↔bottles. The guard reads it in both directions.
 */
export const STEP_EQUIV: Readonly<Record<string, string>> = Object.freeze({
  bags: "bagging",
  cartons: "cartoning",
  kits: "kitting",
  cans: "canning",
  bottles: "bottling",
  "shipping cases": "case packing",
  "variety packs": "kitting",
  pallets: "palletizing",
  "sealed retail packs": "sealing",
});

/** Words never checked: they describe packing in general, not a specific step the site must have confirmed. */
export const GENERIC_QUESTION_WORDS: ReadonlySet<string> = new Set([
  "pack",
  "packs",
  "packed",
  "packing",
  "packaging",
  "packaged",
  "shipping",
  "ship",
  "shipped",
  "ships",
  "orders",
  "order",
  "wholesale",
  "line",
  "lines",
  "finished",
  "product",
  "products",
]);

const CHECKED_KINDS = new Set(["work_step", "pack_format", "process", "product"]);

/** Every value the guard treats as the same thing as `v` (itself and its STEP_EQUIV partners, both directions). */
function equivalents(v: string): string[] {
  const out = new Set<string>([v]);
  const step = STEP_EQUIV[v];
  if (step) out.add(step);
  for (const [fmt, s] of Object.entries(STEP_EQUIV)) if (s === v) out.add(fmt);
  return [...out];
}

/** One representative per equivalence class (the step when there is one), so "bagging" and "bags" count once. */
function classOf(v: string): string {
  return STEP_EQUIV[v] ?? v;
}

function normalizeConfirmed(confirmed: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const c of confirmed) {
    const t = (c ?? "").toString().trim().toLowerCase();
    if (t) out.add(t);
  }
  return out;
}

function isGenericMatch(matched: string): boolean {
  const words = matched.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return words.length > 0 && words.every((w) => GENERIC_QUESTION_WORDS.has(w));
}

const YES_NO = /^\s*(is|are|do|does|can)\b/i;
/** A bare "case"/"cases" means shipping cases, except in "in case", "just in case", "use case(s)", "case study". */
const BARE_CASE = /\bcases?\b/gi;

/**
 * The span of a trailing alternatives clause: the text after the last " — " or ": " up to the closing "?", when it
 * is a short list joined by "or" ("— production, co-packing or fulfillment?", ": bags, cases or kits?"). A question
 * that offers the possibilities asks which one is true; it presupposes none of them. Null when there is no such clause.
 */
function alternativesSpan(text: string): [number, number] | null {
  const end = text.lastIndexOf("?");
  if (end < 0 || text.slice(end + 1).trim()) return null;
  const head = text.slice(0, end);
  const dash = head.lastIndexOf(" — ");
  const colon = head.lastIndexOf(": ");
  const cut = Math.max(dash >= 0 ? dash + 3 : -1, colon >= 0 ? colon + 2 : -1);
  if (cut < 0) return null;
  const clause = head.slice(cut);
  if (!/\bor\b/i.test(clause)) return null;
  const items = clause
    .split(/\s*,\s*|\s+or\s+/i)
    .map((x) => x.trim())
    .filter(Boolean);
  if (items.length < 2 || items.some((x) => x.split(/\s+/).length > 4)) return null;
  return [cut, end];
}

/**
 * Canonical terms the question presupposes that `confirmed` does not support. Uses findTaxonomyHits() (kinds
 * work_step, pack_format, process, product) plus a bare /\bcases?\b/ as "shipping cases" (not "in case", "use case",
 * "case study"). A hit is supported when its canonical value or its STEP_EQUIV partner is in `confirmed`. A yes/no
 * question (starts with Is/Are/Do/Does/Can) may name at most ONE unconfirmed term (the one it asks about). Terms in a
 * trailing alternatives clause ("What happens at the Newark location — production, co-packing or fulfillment?") are
 * offered, not presupposed, so they are never flagged; a term before the clause still is.
 */
export function unsupportedPresuppositions(question: string, confirmed: Iterable<string>): string[] {
  const text = (question ?? "").trim();
  if (!text) return [];
  const ok = normalizeConfirmed(confirmed);
  const supported = (v: string) => equivalents(v).some((x) => ok.has(x));

  const alt = alternativesSpan(text);
  const offered = (s: number) => !!alt && s >= alt[0] && s < alt[1];
  const spans: [number, number][] = [];
  const terms: string[] = [];
  for (const h of findTaxonomyHits(text)) {
    if (!CHECKED_KINDS.has(h.kind)) continue;
    if (isGenericMatch(h.matched)) continue;
    spans.push([h.index, h.index + h.matched.length]);
    if (offered(h.index)) continue;
    terms.push(h.value);
  }
  BARE_CASE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BARE_CASE.exec(text))) {
    const s = m.index;
    if (spans.some(([a, b]) => s >= a && s < b)) continue;
    const before = text.slice(Math.max(0, s - 12), s).toLowerCase();
    const after = text.slice(s + m[0].length, s + m[0].length + 8).toLowerCase();
    if (/\b(?:in|use)\s+$/.test(before) || /^\s+stud/.test(after)) continue;
    if (offered(s)) continue;
    terms.push("shipping cases");
  }

  const seen = new Set<string>();
  const unsupported: string[] = [];
  for (const v of terms) {
    const cls = classOf(v);
    if (seen.has(cls)) continue;
    seen.add(cls);
    if (!supported(v)) unsupported.push(v);
  }
  if (YES_NO.test(text) && unsupported.length <= 1) return [];
  return unsupported;
}

/** The question when it presupposes nothing unconfirmed; else null. Trims; null/empty in → null. */
export function usableQuestion(question: string | null | undefined, confirmed: Iterable<string>): string | null {
  const q = (question ?? "").trim();
  if (!q) return null;
  return unsupportedPresuppositions(q, [...confirmed]).length === 0 ? q : null;
}

/** First usable of the candidates in order (callers pass stored questions newest-first). */
export function firstUsableQuestion(candidates: readonly (string | null | undefined)[], confirmed: Iterable<string>): string | null {
  const ok = [...confirmed];
  for (const c of candidates) {
    const q = usableQuestion(c, ok);
    if (q) return q;
  }
  return null;
}

/**
 * "How do finished loaves get packed for wholesale orders today?" / "How does finished bread get packed for shipping
 * today?". product null → "finished product"; plural defaults to talktrack.isPluralNoun(product).
 */
export function packingQuestion(p: { product?: string | null; plural?: boolean; channel?: "wholesale orders" | "shipping" }): string {
  const product = p.product?.trim().toLowerCase() || null;
  const plural = product ? (p.plural ?? isPluralNoun(product)) : false;
  const channel = p.channel ?? "shipping";
  return `How ${plural ? "do" : "does"} finished ${product ?? "product"} get packed for ${channel} today?`;
}

/** "wholesale orders" when any text matches /wholesale|retail partners/i, else "shipping". */
export function packingChannel(texts: readonly (string | null | undefined)[]): "wholesale orders" | "shipping" {
  return texts.some((t) => !!t && /wholesale|retail partners/i.test(t)) ? "wholesale orders" : "shipping";
}

/**
 * The question built from what the site confirms (B4 step 3), when no stored or hint question is usable. A question
 * about a specific packing step is offered only when that step is confirmed and the whole question passes the guard:
 *   confirmed case packing / shipping cases + a product → "Once the crackers are packed, how do they get into shipping cases?"
 *   confirmed kitting / variety packs                   → "Who oversees packing when the same assortment runs for several customers?"
 *   confirmed palletizing / pallets                     → "How does finished product get onto pallets at the end of the line today?"
 * Otherwise the open packingQuestion(). `steps` are the values that may trigger a step question (defaults to
 * `confirmed`); every candidate is checked against `confirmed`, so a step named without confirmation never survives.
 */
export function generatedQuestion(a: {
  confirmed: Iterable<string>;
  steps?: readonly string[];
  product?: string | null;
  plural?: boolean;
  channel?: "wholesale orders" | "shipping";
}): string {
  const confirmed = [...a.confirmed];
  const steps = (a.steps ?? confirmed).map((s) => (s ?? "").toString().toLowerCase().trim()).filter(Boolean);
  const product = a.product?.trim() || null;
  const plural = product ? (a.plural ?? isPluralNoun(product)) : false;
  const candidates: string[] = [];
  if (product && steps.some((s) => /case|carton/.test(s))) {
    candidates.push(`Once the ${product} ${plural ? "are" : "is"} packed, how ${plural ? "do they" : "does it"} get into shipping cases?`);
  }
  if (steps.some((s) => /kit|bundl|variety/.test(s))) candidates.push("Who oversees packing when the same assortment runs for several customers?");
  if (steps.some((s) => /pallet/.test(s))) candidates.push("How does finished product get onto pallets at the end of the line today?");
  return firstUsableQuestion(candidates, confirmed) ?? packingQuestion({ product, plural, channel: a.channel });
}

/**
 * THE question for a verified site (decision 6). The only place the order is decided; buildBrief, buildCallPrep and
 * openingQuestionFor all call it, so Calls, the facility page, match rows and the brief show the same question.
 * Fixed order:
 *   1. stored facility "question" evidence, newest-first (first usable wins);
 *   2. the hint (search or batch operatingQuestion);
 *   3. generatedQuestion(): a question about a CONFIRMED case / kit / pallet step when one passes the guard, else
 *      packingQuestion({ product, plural: isPluralNoun(product), channel: packingChannel(channelTexts) }).
 * Inputs the callers derive the same way:
 *   confirmed    = canonical values of acceptedFacilityTags(db, facilityId) (verified + accepted);
 *   product      = the first accepted tag of kind "product" in acceptedFacilityTags order, else null ("finished product");
 *   channelTexts = the quotes of the facility's accepted evidence rows (not research notes);
 *   hint         = the operatingQuestion of the search that supplies the fit; the brief passes its own hints.operatingQuestion.
 * Identity holds never call this (they use talktrack.identityQuestion).
 */
export function chooseQuestion(a: {
  stored: readonly (string | null | undefined)[];
  hint?: string | null;
  confirmed: Iterable<string>;
  product?: string | null;
  channelTexts?: readonly (string | null | undefined)[];
}): string {
  const confirmed = [...a.confirmed];
  const stored = firstUsableQuestion(a.stored, confirmed);
  if (stored) return stored;
  const hint = usableQuestion(a.hint, confirmed);
  if (hint) return hint;
  const product = a.product?.trim() || null;
  return generatedQuestion({
    confirmed,
    product,
    plural: product ? isPluralNoun(product) : false,
    channel: packingChannel(a.channelTexts ?? []),
  });
}
