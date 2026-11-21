/**
 * Territory discovery of similar facilities + saved searches (R2b).
 *
 * Criteria come from the reference brief's VERIFIED operating facts (merged with the request's hints). A facility
 * enters a list only with site-specific evidence for the comparison and a territory check of "inside"; the
 * reference company, its aliases and domains never match themselves. Stored facilities (saved records, earlier
 * finds) are evaluated with the same matcher, so saved research can fill a list offline. Each run owns one saved
 * search; a retry replaces that search's results in one transaction.
 *
 * Live research is ONE web research job (Claude Messages API with hosted web search / fetch, or the labeled fixture
 * corpus). Facts are extracted only from the verbatim documents the job returns (fetched pages, cited passages),
 * never from the researcher's prose. Run status:
 *  - no research provider → partial / pending (Setup needed: ANTHROPIC_API_KEY), saved records still searched;
 *  - setup error (key rejected, web search disabled, unknown model) → pending (Setup needed), saved records kept;
 *  - any other provider error, or a job that ran no successful search → failed (Retry), saved records kept;
 *  - job interrupted after some searches → everything gathered is evaluated and kept, status failed (Retry), or
 *    pending (Setup needed) when a setup problem (billing, denied access, rejected key) stopped it;
 *  - job finished but nothing qualified while some searches / page reads failed temporarily inside the response
 *    (rate limited, unavailable) → incomplete: kept and failed (Retry), never "0 matches";
 *  - job finished → succeeded. "0 matches" is reported only here: after ≥1 successful search and the qualification pass.
 * DNC accounts never appear as new matches; existing customers stay labeled existing_customer with their owner.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { CitedClaim, EditSearchDraft, EvidenceView, FacilityCard, MatchReasonView, SavedSearchSummary, SavedSearchView, SearchResultView } from "../api-types";
import type {
  CompanyResearchInput,
  DiscoveryCriteria,
  DiscoveryInput,
  EvidenceStatus,
  FacilityType,
  MatchKind,
  Provenance,
  ResultReviewStatus,
  ReviewReason,
  RunMode,
  TagKind,
  TerritoryCheck,
  TerritoryConfig,
} from "../types";
import { FACILITY_TYPE_LABEL, ROUTE_TYPE_LABEL } from "../types";
import { findFacility, findOrganization, upsertFacility, upsertOrganization, upsertSource } from "../repo";
import {
  bestRoutes,
  contactDisplayName,
  contactStatus,
  evidenceByIds,
  evidenceForSubjects,
  facilityCards,
  facilityDnc,
  getFacilityRow,
  routeViews,
  siteGroupIds,
  type FacilityRow,
} from "../read";
import { newId, nowIso } from "../util/ids";
import { normalizeDomain, normalizeStreet, squish, truncate } from "../util/text";
import { identityQuestion } from "../talktrack";
import { EvidenceJudge } from "../review/evidence";
import { getRunView } from "../batch/runs";
import type { DiscoveryResult, ResearchContext, RunSourceRef } from "./context";
import { ProviderError, isSetupError, type SearchHit, type WebResearchJob, type WebResearchOutcome } from "./types";
import { extractFacts } from "./extract";
import { familiesOf, matchTaxonomy } from "./taxonomy";
import { applyTerritory, checkTerritory } from "./territory";
import { GENERIC_STEP_VALUES, collectOperatingFacts, describeFact, facilityTagRows, routeDateWords, siteStepQuestion, tagStrength, type OperatingFact } from "./brief";
import { briefRowForRun, getBriefRow, runInputFor, type BriefRow } from "./briefStore";
import { facilitiesForOrgSet, throwIfStopped } from "./company";
import { factOrgIds, nameCollides, resolveOrgSet, type OrgSet } from "./orgset";
import { discoveryTask } from "./prompts";
import {
  evaluateProfile,
  matchKindFor,
  matchReasonFor,
  prepareCriteria,
  sharedWorkflowFor,
  storedProfile,
  supportingEvidenceIds,
  unconfirmedFor,
  withoutEquivalentFormats,
  type MatchEvaluation,
  type PreparedCriteria,
  type ProfileTag,
  type SiteProfile,
} from "./matching";
import {
  distinctAddresses,
  facilityTypeFor,
  markResearched,
  nearestAddress,
  phonesNextTo,
  quoteIndex,
  recordAddress,
  recordEmail,
  recordFacilityType,
  recordPerson,
  recordPhoneRoute,
  recordRole,
  recordSiteTag,
  siteTagsFor,
  type PageDoc,
  type PersistCtx,
} from "./persistResearch";
import { pageIdentity } from "../review/identity";
import { hostingFromEnv, rejectedKeyMessage } from "../hosting";
import { revalidateAfterWrite } from "../review/revalidate";
import { effectiveCriteria, nextActionText, parseFactLine } from "../review/content";
import { DUPLICATE_REVIEW_CODES, IDENTITY_REVIEW_CODES, NEEDS_NAME_CODES, isIdentityReason, leadReviewReason } from "../client/vocabulary";
import { callRouteFor, fitForResult, routeDocumentDate, siteQuestion } from "../calls/prep";
import { routingInstruction } from "../callprep";
import { carriedLinkedStatus, effectiveResultStatus, mergeReasons, reviewReasons as parseReviewReasons, routeBasis, searchCounts, withoutLinkReasons, type SearchCounts } from "../read";
import {
  FACILITY_NOUN,
  STATUS_RANK,
  businessNameFromTitle,
  cap,
  domainIs,
  domainMatchesName,
  fullAddress,
  isVerified,
  listText,
  lowerFirst,
  singularPhrase,
  titleSegments,
  uniqCI,
  urlDomain,
} from "./researchUtil";

/* ------------------------------------------------------------------ */
/* Reference + criteria                                                */
/* ------------------------------------------------------------------ */

interface Reference {
  brief: BriefRow | null;
  orgId: string | null;
  orgSet: OrgSet | null;
  input: CompanyResearchInput | null;
  facilityIds: string[];
}

function latestBriefForOrg(db: DB, orgId: string): BriefRow | null {
  return (
    (db.prepare(`SELECT * FROM briefs WHERE org_id = ? ORDER BY CASE WHEN facility_id IS NULL THEN 1 ELSE 0 END, updated_at DESC, id LIMIT 1`).get(orgId) as
      | BriefRow
      | undefined) ?? null
  );
}

function referenceFromBrief(db: DB, brief: BriefRow): Reference {
  const input = runInputFor(db, brief.run_id);
  const orgSet = brief.org_id ? resolveOrgSet(db, brief.org_id, input?.hints?.relatedNames ?? []) : null;
  let facilityIds = brief.facility_id ? [brief.facility_id] : parseJson<string[]>(brief.candidates_json, []);
  if (!brief.facility_id && orgSet) {
    // Unselected candidates lend their operators' facts: only the company's own sites count (a brief saved before
    // candidates were limited to them may still list a loosely related partner's plant).
    const own = new Set(facilitiesForOrgSet(db, orgSet.factIds, []));
    facilityIds = facilityIds.filter((id) => own.has(id));
  }
  return { brief, orgId: brief.org_id, orgSet, input, facilityIds };
}

type ReferenceLookup = { ok: true; ref: Reference | null } | { ok: false; reason: string };

function resolveReference(db: DB, input: DiscoveryInput): ReferenceLookup {
  let briefId = input.referenceBriefId ?? null;
  if (!briefId && input.referenceRunId) {
    const run = db.prepare(`SELECT output_brief_id FROM runs WHERE id = ?`).get(input.referenceRunId) as { output_brief_id: string | null } | undefined;
    briefId = run?.output_brief_id ?? briefRowForRun(db, input.referenceRunId)?.id ?? null;
    if (!briefId) return { ok: false, reason: "The reference company brief is not available yet — run its company research first." };
  }
  if (briefId) {
    const brief = getBriefRow(db, briefId);
    if (!brief) return { ok: false, reason: "Reference brief not found." };
    return { ok: true, ref: referenceFromBrief(db, brief) };
  }
  if (input.kind === "reference_brief") return { ok: false, reason: "No reference brief given for this search." };
  if (input.kind === "reference_company") {
    const q = squish(input.query);
    const orgId = findOrganization(db, { name: q, domain: /\s/.test(q) ? null : normalizeDomain(q) });
    if (!orgId) return { ok: true, ref: null };
    const brief = latestBriefForOrg(db, orgId);
    if (brief) return { ok: true, ref: referenceFromBrief(db, brief) };
    const orgSet = resolveOrgSet(db, orgId);
    // The company's own sites only: a loosely related partner's plant never lends its products to the criteria.
    return { ok: true, ref: { brief: null, orgId, orgSet, input: null, facilityIds: facilitiesForOrgSet(db, orgSet.factIds, ["fixture"]) } };
  }
  return { ok: true, ref: null };
}

const TYPE_WORDS: { re: RegExp; type: FacilityType }[] = [
  { re: /\bco-?pack|\bco-?manufactur|contract (?:pack|manufactur)/i, type: "co_packer" },
  { re: /\bfulfil+ment|\b3pl\b/i, type: "fulfillment_center" },
  { re: /\bdistribution|\bwarehouse/i, type: "distribution_center" },
  { re: /\bplants?\b|\bfactor(?:y|ies)\b|manufactur|\bmakers?\b|\bbaker(?:y|ies)\b|processors?\b|roaster|brewer/i, type: "production_plant" },
];

function typesFromText(text: string): FacilityType[] {
  return TYPE_WORDS.filter((t) => t.re.test(text)).map((t) => t.type);
}

export interface DerivedCriteria {
  criteria: DiscoveryCriteria;
  /** Verified products of the reference (company-peer basis). */
  refProducts: string[];
  /** Operating facts that came from the reference (empty for plain requests). */
  facts: OperatingFact[];
}

/**
 * Criteria from the reference's verified operating facts, merged with the request text and hints. Returns null
 * (blocked) when a reference has no verified operating fact, or a plain request names nothing to compare on.
 */
export function deriveCriteria(db: DB, input: DiscoveryInput, ref: Reference | null): DerivedCriteria | null {
  const hint = input.criteriaHint ?? {};
  const fromText = matchTaxonomy(input.query);
  const textProducts = fromText.filter((t) => t.kind === "product").map((t) => t.value);
  const textSteps = fromText.filter((t) => t.kind !== "product").map((t) => t.value);
  const textTypes = typesFromText(input.query);

  let facts: OperatingFact[] = [];
  let derivedFacts: string[] = [];
  if (ref?.orgId) {
    // The company's own orgs and the reference sites' operator / brand / parent — never a loosely related partner.
    const orgIds = factOrgIds(db, ref.orgSet, ref.facilityIds, ref.orgId);
    facts = collectOperatingFacts(db, { facilityIds: ref.facilityIds, orgIds }).filter(
      (f) => !(f.kind === "pack_format" && GENERIC_STEP_VALUES.has(f.value)),
    );
    if (!facts.length) return null;
    const seenValues = new Set<string>();
    // Deterministic order (never the storage order): site facts first, then the most-cited, then kind and value.
    facts = facts
      .sort(
        (a, b) =>
          Number(a.scope === "company") - Number(b.scope === "company") ||
          b.evidenceIds.length - a.evidenceIds.length ||
          KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
          a.value.localeCompare(b.value),
      )
      .filter((f) => {
        const k = `${f.kind === "product" || f.kind === "facility_type" ? f.kind : "step"}|${f.value}`;
        if (seenValues.has(k)) return false;
        seenValues.add(k);
        return true;
      });
    derivedFacts = facts.map(describeFact);
  }
  const factProducts = facts.filter((f) => f.kind === "product").map((f) => f.value);
  const factSteps = facts.filter((f) => f.kind === "work_step" || f.kind === "pack_format" || f.kind === "process").map((f) => f.value);
  const factTypes = facts.filter((f) => f.kind === "facility_type").map((f) => f.value as FacilityType);

  // Verified facts the request also names come first, in the request's order (the README states its priorities).
  const productTerms = uniqCI([...requestOrder(factProducts, hint.productTerms ?? []), ...(hint.productTerms ?? []), ...textProducts]).map((s) =>
    s.toLowerCase(),
  );
  const workSteps = uniqCI([...requestOrder(factSteps, hint.workSteps ?? []), ...(hint.workSteps ?? []), ...textSteps])
    .map((s) => s.toLowerCase())
    .filter((s) => !GENERIC_STEP_VALUES.has(s));
  const facilityTypes = [...new Set<FacilityType>([...factTypes, ...(hint.facilityTypes ?? []), ...textTypes])].filter(
    (t) => t !== "brand_office" && t !== "unconfirmed",
  );
  if (!ref?.orgId) {
    if (!productTerms.length && !workSteps.length) return null;
    derivedFacts = uniqCI([...textProducts, ...textSteps]).map((t) => `“${t}” from the request`);
  }

  const exclude = exclusionsFor(ref);
  const description =
    hint.description ??
    (productTerms.length || workSteps.length
      ? `Facilities${productTerms.length ? ` making ${listText(productTerms.slice(0, 4))}` : ""}${workSteps.length ? `${productTerms.length ? " or" : ""} running ${listText(workSteps.slice(0, 4))}` : ""}.`
      : squish(input.query));
  return {
    criteria: {
      productTerms,
      workSteps,
      facilityTypes,
      description,
      excludeOrgIds: exclude.orgIds,
      excludeNames: exclude.names,
      excludeDomains: exclude.domains,
      derivedFrom: { briefId: ref?.brief?.id ?? null, facts: derivedFacts },
    },
    refProducts: requestOrder(uniqCI(factProducts), hint.productTerms ?? []),
    facts,
  };
}

const KIND_RANK: Record<OperatingFact["kind"], number> = { product: 0, work_step: 1, pack_format: 2, process: 3, facility_type: 4 };

/** Reference facts in the order the request names them ("deli meats, sausages" before "fresh pork"), then the rest. */
function requestOrder(refProducts: string[], hinted: string[]): string[] {
  const hintKeys = hinted.map((h) => h.toLowerCase());
  const named = hintKeys.filter((h) => refProducts.some((p) => p.toLowerCase() === h));
  return uniqCI([...named, ...refProducts]);
}

function exclusionsFor(ref: Reference | null): { orgIds: string[]; names: string[]; domains: string[] } {
  if (!ref?.orgSet) return { orgIds: [], names: [], domains: [] };
  const hintNames = ref.input?.hints?.relatedNames ?? [];
  return {
    orgIds: [...ref.orgSet.ids],
    names: uniqCI([...ref.orgSet.names, ...ref.orgSet.leadNames, ...hintNames, ...(ref.input?.query ? [ref.input.query] : [])]),
    domains: [...new Set(ref.orgSet.domains.map((d) => d.toLowerCase()))],
  };
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

const FAMILY_NOUN: Record<string, string> = {
  dry_snack_bakery: "bakery",
  confectionery: "confectionery maker",
  coffee_tea: "coffee roaster",
  beverage: "beverage maker",
  protein_chilled: "processor",
  cpg_fulfillment: "fulfillment center",
  household_personal: "manufacturer",
};

const TYPE_NOUN: Partial<Record<FacilityType, string>> = {
  production_plant: "manufacturer",
  co_packer: "co-packer",
  fulfillment_center: "fulfillment center",
  distribution_center: "warehouse",
};

const AGNOSTIC_FIRST = /(case packing|bagging|cartoning|kitting|variety pack|bundling|sealed retail pack|order fulfillment|co-packing|palletizing|wrapping)/;

/** Terms of the CPG-fulfillment family describe customers or orders ("CPG", "gift sets"), not what a plant makes. */
function isCustomerTerm(p: string): boolean {
  const fams = familiesOf([p]);
  return fams.length > 0 && fams.every((f) => f === "cpg_fulfillment");
}

function productWord(p: string): string {
  const fam = familiesOf([p])[0];
  return fam === "cpg_fulfillment" ? p : singularPhrase(p);
}

/** Places to search: the territory's search places, else its zones' cities. */
export function searchPlacesOf(t: TerritoryConfig): string[] {
  if (t.searchPlaces?.length) return t.searchPlaces;
  return uniqCI(t.zones.flatMap((z) => z.cities.map((c) => `${c}, ${t.state}`)));
}

/** Search phrases from the criteria ("cracker bakery", "co-packer kitting") crossed with the territory's places. */
export function discoveryQueries(pc: PreparedCriteria, places: string[], cap = 10): { queries: string[]; phrases: string[] } {
  const crit = pc.criteria;
  // Customer descriptors ("consumer packaged goods", "gift sets") make poor place searches; use real products.
  const refReal = pc.refProducts.filter((p) => !isCustomerTerm(p));
  const products = uniqCI([...refReal, ...crit.productTerms]).filter((p) => !isCustomerTerm(p));
  const firstFamily = products.length ? familiesOf([products[0]])[0] : undefined;
  const famNoun = (firstFamily && FAMILY_NOUN[firstFamily]) ?? (crit.facilityTypes[0] && TYPE_NOUN[crit.facilityTypes[0]]) ?? "manufacturer";

  const sameFam = (a: string, b: string) => {
    const fa = familiesOf([a]);
    return fa.length > 0 && familiesOf([b]).some((f) => fa.includes(f));
  };
  const productPhrase = (() => {
    if (!products.length) return null;
    const words = refReal.length >= 2 && sameFam(refReal[0], refReal[1]) ? [refReal[0], refReal[1]] : [products[0]];
    return `${words.map(productWord).join(" ")} ${famNoun}`;
  })();
  const steps = crit.workSteps.filter((s) => !GENERIC_STEP_VALUES.has(s));
  const step = steps.find((s) => AGNOSTIC_FIRST.test(s)) ?? steps[0] ?? null;
  const typeNoun = crit.facilityTypes.includes("co_packer")
    ? "co-packer"
    : crit.facilityTypes.includes("fulfillment_center")
      ? "fulfillment center"
      : famNoun;
  const stepPhrase = step ? `${typeNoun} ${step}` : null;
  let altPhrase: string | null = null;
  if (step && typeNoun !== "fulfillment center" && crit.facilityTypes.includes("fulfillment_center")) altPhrase = `fulfillment center ${step}`;
  else if (!productPhrase) {
    const step2 = steps.find((s) => s !== step && AGNOSTIC_FIRST.test(s));
    if (step2) altPhrase = `${typeNoun} ${step2}`;
  } else {
    const used = new Set((productPhrase ?? "").split(" "));
    const next = products.find((p, i) => i > 0 && !used.has(productWord(p).split(" ").pop() ?? ""));
    if (next) altPhrase = `${productWord(next)} ${famNoun}`;
  }
  let thirdPhrase: string | null = null;
  if (!productPhrase && altPhrase && step) {
    const step2 = steps.find((s) => s !== step && AGNOSTIC_FIRST.test(s) && !altPhrase!.endsWith(s));
    if (step2) thirdPhrase = `${typeNoun} ${step2}`;
  }
  const ordered = refReal.length ? [productPhrase, stepPhrase, altPhrase] : [stepPhrase, altPhrase, productPhrase ?? thirdPhrase];
  const phrases = uniqCI(ordered.filter((x): x is string => !!x)).slice(0, 3);
  // Place-major: every phrase is searched in the main places first (cities before neighborhoods), up to the cap.
  const queries: string[] = [];
  for (const place of places.length ? places : [""]) {
    for (const ph of phrases) {
      if (queries.length >= cap) break;
      queries.push(squish(`${ph} ${place}`));
    }
  }
  return { queries: uniqCI(queries), phrases };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

interface Exclusions {
  listing: number;
  outside: number;
  unverified: number;
  self: number;
  brandOnly: number;
  noEvidence: number;
  officeOnly: number;
  /** Qualified facilities of do-not-contact accounts, kept out of the new matches. */
  dnc: number;
}

interface Found {
  facilityId: string;
  provenance: Provenance;
  extraEvidence: string[];
}

/** Reason shown while live research cannot run (no key): Setup needed. */
const LIVE_PENDING = "Live web search pending — ANTHROPIC_API_KEY not configured";

/** Where the hosted web search localizes results (the territory's core city). */
const SEARCH_LOCATION = { city: "Oakland", region: "California", country: "US", timezone: "America/Los_Angeles" };
const MAX_SEARCHES = 10;
const MAX_FETCHES = 14;
const MAX_PICKED_PAGES = 12;
const MAX_FACILITIES = 8;

function modeOf(ctx: ResearchContext): RunMode {
  if (!ctx.research) return "saved";
  return ctx.research.name === "fixture" ? "fixture" : "live";
}

/** ProviderError, also when it crossed a module boundary (duck-typed on name + kind). */
function asProviderError(e: unknown): ProviderError | null {
  if (e instanceof ProviderError) return e;
  if (e && typeof e === "object" && (e as { name?: unknown }).name === "ProviderError" && typeof (e as { kind?: unknown }).kind === "string") {
    return e as ProviderError;
  }
  return null;
}

const KIND_TEXT: Record<ProviderError["kind"], string> = {
  not_configured: "Live research needs ANTHROPIC_API_KEY",
  get auth() {
    return rejectedKeyMessage(hostingFromEnv(process.env)); // ".env.local" locally, the Vercel project's settings on Vercel
  },
  permission: "This Anthropic API key isn't allowed to run web search — check the key's workspace and permissions",
  rate_limit: "Claude rate limit reached — retry in a minute",
  network: "Couldn't reach the Anthropic API — retry",
  timeout: "Timed out waiting for Claude — retry",
  bad_response: "Unexpected response from Claude — retry",
  blocked: "Claude's web search was blocked — retry",
  no_search: "No web search ran, so there is no live evidence to save — retry",
  refused: "Claude declined this research request",
};

/** The provider's actionable message (it never contains the key), or plain wording for its kind. */
function errorText(e: ProviderError): string {
  return e.message?.trim() || KIND_TEXT[e.kind] || "Live web search failed — retry";
}

/** Web search / web fetch errors returned inside a 200 response that a retry can clear. */
const TRANSIENT_TOOL_ERRORS = new Set(["too_many_requests", "unavailable"]);

/** The job's temporary in-band search / fetch failures as one Retry error, or null when there were none. */
function transientToolError(outcome: WebResearchOutcome): ProviderError | null {
  const errs = (outcome.toolErrors ?? []).filter((e) => TRANSIENT_TOOL_ERRORS.has(e.code));
  if (!errs.length) return null;
  const searches = errs.filter((e) => e.tool === "web_search").length;
  const reads = errs.length - searches;
  const what = [searches ? plural(searches, "web search", "web searches") : null, reads ? plural(reads, "page read") : null].filter(Boolean).join(" and ");
  const limited = errs.some((e) => e.code === "too_many_requests");
  const unavailable = errs.some((e) => e.code === "unavailable");
  const why = limited && unavailable ? "rate-limited or temporarily unavailable" : limited ? "rate-limited" : "temporarily unavailable";
  return new ProviderError(
    `${what} ${errs.length === 1 ? "was" : "were"} ${why} — retry to finish the search`,
    limited ? "rate_limit" : "network",
  );
}

/** "Claude rate limit reached — retry in a minute" → "… minute." */
function sentence(s: string): string {
  const t = s.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * The orchestrator's page picker (used by the fixture provider; Claude picks pages itself): the best-ranked
 * distinct results, planned-query order on ties, never the reference company's own domains (counted as self-matches).
 */
function pagePicker(excludeDomains: string[], excl: Exclusions, max = MAX_PICKED_PAGES): (hits: SearchHit[]) => string[] {
  return (hits) => {
    const seen = new Set<string>();
    const picks: string[] = [];
    const ordered = hits.map((h, i) => ({ h, i })).sort((a, b) => a.h.rank - b.h.rank || a.i - b.i);
    for (const { h } of ordered) {
      const k = urlKey(h.url);
      if (seen.has(k)) continue;
      seen.add(k);
      const d = urlDomain(h.url);
      if (d && excludeDomains.some((x) => domainIs(d, x))) {
        excl.self++;
        continue;
      }
      if (picks.length < max) picks.push(h.url);
    }
    return picks;
  };
}

/** "Searched 6 web queries in Oakland, CA; Alameda, CA for cracker bakery, co-packer case packing." — what actually ran. */
function searchedLine(okQueries: string[], failed: number, places: string[], phrases: string[], territoryName: string): string {
  const lower = okQueries.map((q) => q.toLowerCase());
  const placesRun = places.filter((p) => {
    const city = p.split(",")[0].trim().toLowerCase();
    return !!city && lower.some((q) => q.includes(city));
  });
  const termsRun = phrases.filter((ph) => lower.some((q) => q.includes(ph.toLowerCase())));
  const where = placesRun.length ? ` in ${placesText(placesRun)}` : ` around ${territoryName}`;
  const what = termsRun.length
    ? ` for ${termsRun.join(", ")}`
    : okQueries.length
      ? ` (e.g. ${uniqCI(okQueries)
          .slice(0, 2)
          .map((q) => `“${truncate(q, 80)}”`)
          .join(", ")})`
      : "";
  const failedText = failed ? ` ${plural(failed, "other search", "other searches")} failed and ${failed === 1 ? "is" : "are"} not counted.` : "";
  return `Searched ${plural(okQueries.length, "web query", "web queries")}${where}${what}.${failedText}`;
}

function readLine(pagesRead: number, citedSources: number, unreadable: number): string {
  const what =
    citedSources && !pagesRead
      ? `cited passages from ${plural(citedSources, "source")}`
      : `${plural(pagesRead, "page")}${citedSources ? ` and cited passages from ${plural(citedSources, "other source")}` : ""}`;
  return `Read ${what}${unreadable ? ` (${unreadable} unreadable)` : ""}.`;
}

function territoryFor(db: DB, input: DiscoveryInput, ctx: ResearchContext): TerritoryConfig {
  if (input.territoryId && input.territoryId !== ctx.territory.id) {
    const row = db.prepare(`SELECT config_json FROM territories WHERE id = ?`).get(input.territoryId) as { config_json: string } | undefined;
    const cfg = row ? parseJson<TerritoryConfig | null>(row.config_json, null) : null;
    if (cfg) return cfg;
  }
  return ctx.territory;
}

/** The role to ask for: a stored role-only contact at the site (packaging / plant ops first), else by facility type. */
function storedRoleToAskFor(db: DB, f: FacilityRow): string {
  const rows = db
    .prepare(
      `SELECT target_role, title, role_category FROM contacts
       WHERE facility_id = ? AND status = 'active' AND full_name IS NULL AND COALESCE(target_role, title) IS NOT NULL
       ORDER BY CASE role_category WHEN 'packaging' THEN 0 WHEN 'plant_ops' THEN 1 WHEN 'fulfillment' THEN 2 WHEN 'warehouse' THEN 3 WHEN 'engineering' THEN 4 ELSE 9 END, created_at`,
    )
    .all(f.id) as { target_role: string | null; title: string | null; role_category: string }[];
  const r = rows.find((x) => x.role_category !== "receptionist" && x.role_category !== "executive");
  const role = r?.target_role ?? r?.title ?? null;
  return role ? lowerFirst(role) : roleToAskFor(f.facility_type);
}

function roleToAskFor(type: FacilityType): string {
  if (type === "co_packer") return "plant manager";
  if (type === "fulfillment_center" || type === "distribution_center") return "fulfillment operations lead";
  if (type === "production_plant") return "packaging manager";
  return "operations lead";
}

/**
 * Next action for a result row: with a phone route, the routing instruction and the route's date clause in the one
 * stored format (callprep.nextActionLine, decision 6: "Company line · Ask for the {site}, then {role} · dated …"; no
 * phone number, which every screen shows beside it from the structured route); else where to find a route.
 */
export function nextActionFor(db: DB, f: FacilityRow): string {
  // The review pass's writer (content.nextActionText), so a run and the next revalidation store the same text.
  return nextActionText(db, f, false);
}

function orgInfo(db: DB, id: string | null): { name: string; crm: string; owner: string | null; domain: string | null } | null {
  if (!id) return null;
  return (
    (db.prepare(`SELECT name, crm_status AS crm, account_owner AS owner, domain FROM organizations WHERE id = ?`).get(id) as
      | { name: string; crm: string; owner: string | null; domain: string | null }
      | undefined) ?? null
  );
}

function displayName(db: DB, f: FacilityRow): string {
  return orgInfo(db, f.operator_org_id)?.name ?? orgInfo(db, f.brand_org_id)?.name ?? f.name.split(" — ")[0];
}

function customerOf(db: DB, f: FacilityRow): { isCustomer: boolean; owner: string | null } {
  const orgs = [f.operator_org_id, f.brand_org_id, f.parent_org_id].map((id) => orgInfo(db, id)).filter((o): o is NonNullable<typeof o> => !!o);
  const isCustomer = f.crm_status === "customer" || orgs.some((o) => o.crm === "customer");
  const owner = f.account_owner ?? orgs.find((o) => o.owner)?.owner ?? null;
  return { isCustomer, owner };
}

function isSelfFacility(db: DB, f: FacilityRow, c: DiscoveryCriteria): boolean {
  const ex = new Set(c.excludeOrgIds);
  if ([f.operator_org_id, f.brand_org_id, f.parent_org_id].some((id) => id && ex.has(id))) return true;
  const names = [f.name, displayName(db, f)];
  if (names.some((n) => nameCollides(n, c.excludeNames))) return true;
  const domains = [urlDomain(f.website), orgInfo(db, f.operator_org_id)?.domain ?? null];
  return domains.some((d) => d && c.excludeDomains.some((x) => domainIs(d, x)));
}

function isSelfCandidate(db: DB, c: DiscoveryCriteria, name: string, domain: string | null): boolean {
  if (domain && c.excludeDomains.some((x) => domainIs(domain, x))) return true;
  const ex = new Set(c.excludeOrgIds);
  const byName = findOrganization(db, { name });
  if (byName && ex.has(byName)) return true;
  if (domain && domainMatchesName(domain, name)) {
    const byDomain = findOrganization(db, { domain });
    if (byDomain && ex.has(byDomain)) return true;
  }
  return nameCollides(name, c.excludeNames);
}

function pageProfileTags(doc: PageDoc, tags: PageDoc["facts"]["tags"]): ProfileTag[] {
  return tags.map((t) => ({ kind: t.kind, value: t.value, status: "published", evidenceIds: [], sourceDomain: doc.domain, sourceDate: doc.observedAt }));
}

function urlKey(u: string): string {
  return u.trim().replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
}

function placesText(places: string[]): string {
  return places.length > 4 ? `${places.slice(0, 4).join("; ")} and ${places.length - 4} more` : places.join("; ");
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function exclusionText(x: Exclusions): string | null {
  const parts: string[] = [];
  if (x.outside) parts.push(`${x.outside} outside the territory`);
  if (x.unverified) parts.push(`${x.unverified} with an unverified location (city only)`);
  if (x.self) parts.push(`${plural(x.self, "self-match", "self-matches")} (reference company or alias)`);
  if (x.brandOnly) parts.push(`${plural(x.brandOnly, "brand page")} without a site address`);
  if (x.officeOnly) parts.push(`${plural(x.officeOnly, "office-only site")}`);
  if (x.noEvidence) parts.push(`${x.noEvidence} without comparable site evidence`);
  if (x.listing) parts.push(`${plural(x.listing, "directory page")} listing several businesses`);
  if (x.dnc) parts.push(x.dnc === 1 ? "1 facility of a do-not-contact account" : `${x.dnc} facilities of do-not-contact accounts`);
  return parts.length ? `Excluded ${listText(parts)}.` : null;
}

/* ------------------------------------------------------------------ */
/* Saved search persistence                                            */
/* ------------------------------------------------------------------ */

interface ResultRow {
  facilityId: string;
  matchKind: MatchKind;
  reason: string;
  sharedWorkflow: string | null;
  evidenceIds: string[];
  unconfirmed: string[];
  nextAction: string;
  provenance: Provenance;
  score: number;
  name: string;
}

interface PersistSearchArgs {
  runId: string;
  name: string;
  queryText: string;
  inputKind: string;
  referenceBriefId: string | null;
  referenceOrgId: string | null;
  criteria: DiscoveryCriteria;
  territory: TerritoryConfig;
  status: SavedSearchSummary["status"];
  provenance: Provenance;
  isDemo: boolean;
  searchedSummary: string;
  executedAt: string | null;
  results: ResultRow[];
  now: string;
}

/** One saved search per run; a retry replaces the same search's results (never duplicates). */
function persistSavedSearch(db: DB, a: PersistSearchArgs): string {
  return db.transaction(() => {
    const existing = db.prepare(`SELECT id FROM saved_searches WHERE run_id = ? ORDER BY created_at, id LIMIT 1`).get(a.runId) as { id: string } | undefined;
    const id = existing?.id ?? newId("ss");
    const territoryId = (db.prepare(`SELECT id FROM territories WHERE id = ?`).get(a.territory.id) as { id: string } | undefined)?.id ?? null;
    // Shared by the UPDATE and the INSERT, in this column order (positional only, docs/vercel/DESIGN.md §1).
    const fields = [
      a.name, // name
      a.queryText, // query_text
      a.inputKind, // input_kind
      a.referenceBriefId, // reference_brief_id
      a.referenceOrgId, // reference_org_id
      JSON.stringify(a.criteria), // criteria_json
      territoryId, // territory_id
      JSON.stringify(a.territory), // territory_snapshot_json
      a.status, // status
      a.provenance, // provenance
      a.isDemo ? 1 : 0, // is_demo
      a.results.length, // result_count
      a.searchedSummary, // searched_summary
      a.executedAt, // executed_at
    ];
    if (existing) {
      db.prepare(
        `UPDATE saved_searches SET name = ?, query_text = ?, input_kind = ?, reference_brief_id = ?,
           reference_org_id = ?, criteria_json = ?, territory_id = ?, territory_snapshot_json = ?,
           status = ?, provenance = ?, is_demo = ?, result_count = ?, searched_summary = ?,
           executed_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(...fields, a.now, id); // ..., updated_at, WHERE id
    } else {
      db.prepare(
        `INSERT INTO saved_searches (id, run_id, name, query_text, input_kind, reference_brief_id, reference_org_id, criteria_json, territory_id,
           territory_snapshot_json, status, provenance, is_demo, result_count, searched_summary, executed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, a.runId, ...fields, a.now, a.now); // id, run_id, ..., created_at, updated_at
    }
    // A retry replaces the rows (new ids); the first-seen classification of a facility in this search is kept.
    const firstSeen = new Map(
      (db.prepare(`SELECT facility_id, original_json FROM search_results WHERE saved_search_id = ? AND original_json IS NOT NULL`).all(id) as {
        facility_id: string;
        original_json: string;
      }[]).map((r) => [r.facility_id, r.original_json]),
    );
    db.prepare(`DELETE FROM search_results WHERE saved_search_id = ?`).run(id);
    const ins = db.prepare(
      `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, reference_org_id,
         reference_brief_id, evidence_ids_json, unconfirmed_json, next_action, provenance, created_at, original_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    a.results.forEach((r, i) => {
      ins.run(
        newId("sr"),
        id,
        r.facilityId,
        i + 1,
        r.matchKind,
        r.reason,
        r.sharedWorkflow,
        a.referenceOrgId,
        a.referenceBriefId,
        JSON.stringify(r.evidenceIds),
        JSON.stringify(r.unconfirmed),
        r.nextAction,
        r.provenance,
        a.now,
        firstSeen.get(r.facilityId) ?? null,
      );
    });
    markResearched(
      db,
      a.results.map((r) => r.facilityId),
      a.now,
    );
    return id;
  }).immediate();
}

/* ------------------------------------------------------------------ */
/* executeDiscovery                                                    */
/* ------------------------------------------------------------------ */

export async function executeDiscovery(db: DB, input: DiscoveryInput, ctx: ResearchContext): Promise<DiscoveryResult> {
  const mode = modeOf(ctx);
  const now = nowIso(ctx.now);
  const territory = territoryFor(db, input, ctx);
  const refs = new Map<string, RunSourceRef>();
  const addRef = (r: RunSourceRef) => {
    const cur = refs.get(r.sourceId);
    if (!cur || (cur.role === "result" && r.role === "fetched")) refs.set(r.sourceId, cur ? { ...cur, role: r.role } : r);
  };

  /* 1. Reference and criteria */
  const lookup = resolveReference(db, input);
  if (!lookup.ok) {
    ctx.log(lookup.reason);
    return { status: "blocked", mode, savedSearchId: null, queries: [], criteria: null, resultCount: 0, statusReason: lookup.reason, sources: [] };
  }
  const ref = lookup.ref;
  const derived = deriveCriteria(db, input, ref);
  if (!derived) {
    const reason = ref
      ? "Reference brief has no verified operating evidence (product, work step or facility type) — research or confirm the company first."
      : "Could not derive match criteria — name a product, a work step or a reference company.";
    ctx.log(reason);
    return { status: "blocked", mode, savedSearchId: null, queries: [], criteria: null, resultCount: 0, statusReason: reason, sources: [] };
  }
  const criteria = derived.criteria;
  const refRow = ref?.brief ?? null;
  const refOrg = ref?.orgId ? orgInfo(db, ref.orgId) : null;
  const refFacility = ref?.facilityIds.length === 1 ? getFacilityRow(db, ref.facilityIds[0]) : refRow?.facility_id ? getFacilityRow(db, refRow.facility_id) : null;
  // "Like Harbor Pantry (Newark site)" would say Newark runs the shared step: name the reference site only when a
  // fact is stated for that site, never for steps or products stated company-wide.
  const siteFacts = derived.facts.filter((f) => f.scope === "site" && f.kind !== "facility_type");
  const labelProduct =
    derived.refProducts.find((p) => !isCustomerTerm(p) && siteFacts.some((f) => f.kind === "product" && f.value === p.toLowerCase())) ?? null;
  const refSiteLabel =
    refFacility && siteFacts.length
      ? [refFacility.city, labelProduct ? singularPhrase(labelProduct) : null, FACILITY_NOUN[refFacility.facility_type]].filter(Boolean).join(" ")
      : null;
  const refName = refOrg ? (orgInfo(db, refFacility?.brand_org_id ?? null)?.name ?? refOrg.name) : null;
  const pc = prepareCriteria(criteria, { name: refName, siteLabel: refSiteLabel, products: derived.refProducts });
  const places = searchPlacesOf(territory);
  const { queries, phrases } = discoveryQueries(pc, places);
  const keyFacts = uniqCI([
    ...derived.facts.filter((f) => f.kind !== "facility_type").map((f) => f.value),
    ...derived.facts.filter((f) => f.kind === "facility_type").map((f) => lowerFirst(describeFact(f).split(" (")[0])),
  ]).slice(0, 5);
  const queryText = keyFacts.length ? `${squish(input.query)} · from brief: ${keyFacts.join(", ")}` : squish(input.query);
  const name = squish(input.name ?? "") || (refName ? `${territory.name} matches like ${refName}` : truncate(squish(input.query), 80));
  ctx.log(`Criteria: ${criteria.derivedFrom.facts.join("; ") || criteria.description}`);

  const excl: Exclusions = { listing: 0, outside: 0, unverified: 0, self: 0, brandOnly: 0, noEvidence: 0, officeOnly: 0, dnc: 0 };
  const found = new Map<string, Found>();
  let pagesRead = 0;
  let citedSources = 0;
  let executedQueries: string[] = [];
  let unreadable = 0;
  /** none: no provider · done: the job finished · interrupted: partial outcome · error: nothing usable gathered. */
  let live: { kind: "none" } | { kind: "done"; outcome: WebResearchOutcome } | { kind: "interrupted"; outcome: WebResearchOutcome; error: ProviderError } | { kind: "error"; error: ProviderError } = {
    kind: "none",
  };

  /* 2. Live / fixture web research: one job, facts only from the verbatim documents it returns */
  if (ctx.research) {
    const research = ctx.research;
    const provenance: Provenance = mode;
    const pc2: PersistCtx = { db, provenance, runId: ctx.runId };
    const zones = territory.zones ?? [];
    const job: WebResearchJob = {
      kind: "discovery",
      task: discoveryTask({
        referenceName: refName,
        description: criteria.description,
        facts: criteria.derivedFrom.facts,
        productTerms: criteria.productTerms,
        workSteps: criteria.workSteps,
        territoryName: territory.name,
        places,
        zips: uniqCI(zones.flatMap((z) => z.zips ?? [])),
        neighborhoods: uniqCI(zones.flatMap((z) => z.neighborhoods ?? [])),
        maxFacilities: MAX_FACILITIES,
      }),
      queries,
      seedUrls: [],
      excludeDomains: criteria.excludeDomains,
      location: SEARCH_LOCATION,
      maxSearches: MAX_SEARCHES,
      maxFetches: MAX_FETCHES,
      selectPages: pagePicker(criteria.excludeDomains, excl),
    };
    let outcome: WebResearchOutcome | null = null;
    try {
      outcome = await research.research(job, { signal: ctx.signal, log: ctx.log, deadlineAt: ctx.deadlineAt });
    } catch (e) {
      const pe = asProviderError(e);
      if (!pe) throw e;
      live = { kind: "error", error: pe };
      if (pe.attempted.length) executedQueries = uniqCI(pe.attempted);
      ctx.log(`${isSetupError(pe) ? "Setup needed" : "Live web search failed"}: ${errorText(pe)}`);
    }
    throwIfStopped(ctx); // timed out while researching: store nothing from this attempt

    const interruption = outcome?.interruption ? (asProviderError(outcome.interruption) ?? new ProviderError(String(outcome.interruption), "bad_response")) : null;
    if (outcome && !outcome.searches.some((s) => s.ok)) {
      // No evidence that a search executed: nothing from this job is saved as live research.
      live = {
        kind: "error",
        error: interruption ?? new ProviderError("No web search ran, so there is no live evidence to save — retry", "no_search"),
      };
      ctx.log(errorText(live.error));
    } else if (outcome) {
      live = interruption ? { kind: "interrupted", outcome, error: interruption } : { kind: "done", outcome };
      executedQueries = uniqCI(outcome.searches.map((s) => s.query).filter((q) => !!q && q.trim()));
      ctx.log(
        `${research.label}: ${outcome.searches.filter((s) => s.ok).length} successful search(es), ${outcome.documents.length} document(s), ${outcome.toolErrors.length} tool error(s)`,
      );
      const hitByUrl = new Map<string, SearchHit>();
      for (const h of outcome.hits) {
        const k = urlKey(h.url);
        const cur = hitByUrl.get(k);
        if (!cur || h.rank < cur.rank) hitByUrl.set(k, h);
      }
      // Documents first, so a source keeps the date it was actually retrieved.
      for (const d of outcome.documents) {
        if (ctx.signal?.aborted) break;
        const hit = hitByUrl.get(urlKey(d.url)) ?? (d.finalUrl ? hitByUrl.get(urlKey(d.finalUrl)) : undefined) ?? null;
        const domain = urlDomain(d.finalUrl || d.url);
        if (domain && criteria.excludeDomains.some((x) => domainIs(domain, x))) {
          excl.self++;
          continue;
        }
        const sourceId = upsertSource(db, {
          url: d.url,
          title: d.title ?? hit?.title ?? null,
          provider: research.name,
          provenance,
          publishedAt: d.publishedAt ?? hit?.pageAge ?? null,
          retrievedAt: d.fetchedAt,
          snippet: hit?.snippet || null,
        });
        addRef({ sourceId, role: "fetched", query: hit?.query ?? null, rank: hit?.rank ?? null });
        if (!d.text?.trim()) {
          unreadable++;
          continue;
        }
        if (d.origin === "cited") citedSources++;
        else pagesRead++;
        const title = d.title ?? hit?.title ?? null;
        const doc: PageDoc = {
          url: d.url,
          sourceId,
          title,
          text: d.text,
          domain,
          observedAt: d.publishedAt ?? hit?.pageAge ?? d.fetchedAt,
          retrievedAt: d.fetchedAt || now,
          kind: d.origin === "cited" ? "snippet" : "page",
          facts: extractFacts({ url: d.url, title, text: d.text }, { orgNames: criteria.excludeNames }),
        };
        await evaluatePage(db, ctx, territory, pc, pc2, doc, excl, found);
      }
      unreadable += outcome.fetches.filter((f) => !f.ok).length;
      for (const h of outcome.hits) {
        const sourceId = upsertSource(db, { url: h.url, title: h.title, provider: research.name, provenance, publishedAt: h.pageAge, retrievedAt: now, snippet: h.snippet || null });
        addRef({ sourceId, role: "result", query: h.query || null, rank: h.rank });
      }
      if (live.kind === "interrupted") ctx.log(`Live web search stopped early: ${errorText(live.error)}`);
    }
  }

  throwIfStopped(ctx); // timed out while reading: store nothing more from this attempt

  /* 3. Stored facilities inside the territory, same matcher */
  const excludeProv: Provenance[] = mode === "fixture" ? ["live"] : ["fixture"];
  const stored = (
    db
      .prepare(
        `SELECT * FROM facilities WHERE territory_status = 'inside' OR territory_checked_at IS NULL OR COALESCE(territory_id, '') != ? ORDER BY created_at, id`,
      )
      .all(territory.id) as FacilityRow[]
  ).filter((f) => !excludeProv.includes(f.provenance));
  let storedChecked = 0;
  for (const f0 of stored) {
    if (found.has(f0.id)) continue;
    let f = f0;
    if (f.territory_status !== "inside" || !f.territory_checked_at || f.territory_id !== territory.id) {
      if (!f.address_line && f.lat == null) continue; // a city alone never qualifies
      if (f.state && territory.state && f.state.toUpperCase() !== territory.state.toUpperCase()) continue;
      try {
        await applyTerritory(db, f.id, territory, ctx.geocoder);
      } catch (e) {
        ctx.log(`Territory check failed for ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      f = getFacilityRow(db, f.id) ?? f;
      if (f.territory_status !== "inside") continue;
    }
    storedChecked++;
    if (isSelfFacility(db, f, criteria)) {
      excl.self++;
      continue;
    }
    const ev = evaluateProfile(storedProfile(db, f, displayName(db, f)), pc);
    if (!ev.matched) continue;
    found.set(f.id, { facilityId: f.id, provenance: f.provenance, extraEvidence: [] });
  }

  /* 4. Results: one per facility, reasons from the stored profile (page facts are stored by now) */
  const results: ResultRow[] = [];
  let customers = 0;
  for (const fd of found.values()) {
    const f = getFacilityRow(db, fd.facilityId);
    if (!f) continue;
    const profile: SiteProfile = storedProfile(db, f, displayName(db, f));
    const ev: MatchEvaluation = evaluateProfile(profile, pc);
    if (!ev.matched) continue;
    const cust = customerOf(db, f);
    // CRM exclusions: a do-not-contact account is never presented as a new match (existing customers stay
    // labeled existing_customer with their owner and are kept out of the new-prospect queue by the queue rules).
    if (!cust.isCustomer && facilityDnc(db, f.id)) {
      excl.dnc++;
      continue;
    }
    if (cust.isCustomer) customers++;
    const addressEv = evidenceForSubjects(db, "facility", [f.id]).filter((e) => e.field === "address" && isVerified(e.status)).slice(0, 1);
    const evidenceIds = [...new Set([...supportingEvidenceIds(ev), ...fd.extraEvidence, ...addressEv.map((e) => e.id)])];
    const card = facilityCards(db, [f.id]).get(f.id);
    results.push({
      facilityId: f.id,
      matchKind: matchKindFor(ev, cust.isCustomer),
      reason: matchReasonFor({ profile, ev, pc, isCustomer: cust.isCustomer, owner: cust.owner }),
      sharedWorkflow: sharedWorkflowFor(ev),
      evidenceIds,
      unconfirmed: unconfirmedFor(profile, ev, pc),
      nextAction: nextActionFor(db, f),
      provenance: fd.provenance === "saved" || fd.provenance === "live" || fd.provenance === "fixture" ? fd.provenance : f.provenance,
      score:
        (ev.sameFamily ? 3 : 0) + ev.productOverlap.length * 2 + ev.stepOverlap.length * 2 + (card?.callable ? 2 : 0) + (f.provenance === "live" || f.provenance === "fixture" ? 1 : 0),
      name: f.name,
    });
  }
  results.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  /* 5. Status, summary, persistence */
  const n = results.length;
  // Nothing qualified, but some searches or page reads failed temporarily inside the response (rate limited /
  // unavailable): the pass is incomplete, so keep what was gathered and offer Retry — never a final "0 matches".
  if (live.kind === "done" && n === 0) {
    const transient = transientToolError(live.outcome);
    if (transient) {
      ctx.log(transient.message);
      live = { kind: "interrupted", outcome: live.outcome, error: transient };
    }
  }
  const terms = uniqCI([...phrases]);
  const lookFor = `${criteria.productTerms.length ? listText(criteria.productTerms.slice(0, 6)) : ""}${criteria.productTerms.length && criteria.workSteps.length ? " / " : ""}${criteria.workSteps.length ? listText(criteria.workSteps.slice(0, 6)) : ""}`;
  const exclText = exclusionText(excl);
  const matchesText = `${plural(n, "match", "matches")}${customers ? ` (${plural(customers, "existing Formic customer")})` : ""}`;
  // Saved-record counts never read as "0 matches": that is reserved for a finished live search.
  const savedNote = n ? `Saved records searched: ${matchesText}.` : "No saved record matched yet.";
  let status: Exclude<DiscoveryResult["status"], "blocked">;
  let statusReason: string | null;
  let summary: string;
  let provenance: Provenance;
  let resultMode: RunMode = mode;
  let error: string | null = null;
  const storedLine = `Checked ${plural(storedChecked, "stored facility", "stored facilities")} inside ${territory.name}${lookFor ? ` for ${lookFor}` : ""}.`;
  if (live.kind === "done" || live.kind === "interrupted") {
    const outcome = live.outcome;
    const okQueries = outcome.searches.filter((s) => s.ok).map((s) => s.query);
    const failedSearches = outcome.searches.length - okQueries.length;
    const searched = searchedLine(okQueries, failedSearches, places, terms, territory.name);
    const read = readLine(pagesRead, citedSources, unreadable);
    provenance = mode;
    if (live.kind === "done") {
      status = "succeeded";
      summary = [
        searched,
        read,
        storedLine,
        exclText,
        n ? `${matchesText}.` : `No facility inside ${territory.name} showed comparable site evidence — 0 matches.`,
      ]
        .filter(Boolean)
        .join(" ");
      statusReason = n ? null : `0 matches in ${territory.name}.`;
    } else {
      // Partial results stay visible; Retry (or, after a setup fix, Run pending research) replaces this saved
      // search's results. A setup problem that stopped the job is Setup needed: retrying cannot fix it.
      const message = errorText(live.error);
      const setup = isSetupError(live.error);
      const stoppedEarly = !!outcome.interruption;
      status = setup ? "pending" : "failed";
      statusReason = message;
      error = message;
      const lead = setup ? "Live web search needs setup" : stoppedEarly ? "Live web search stopped early" : "Live web search incomplete";
      const none = setup
        ? "No qualifying facility found before it stopped."
        : stoppedEarly
          ? "No qualifying facility found before it stopped — retry to finish the search."
          : "No qualifying facility found yet.";
      summary = [
        `${lead}: ${sentence(message)}`,
        searched,
        read,
        storedLine,
        exclText,
        n ? `${matchesText} so far (partial results).` : none,
      ]
        .filter(Boolean)
        .join(" ");
    }
  } else if (live.kind === "error") {
    const message = errorText(live.error);
    const setup = isSetupError(live.error);
    status = setup ? "pending" : "failed";
    provenance = "saved";
    resultMode = "saved";
    error = message;
    statusReason = `${sentence(message)} ${savedNote}`;
    summary = [setup ? `Live web search needs setup: ${sentence(message)}` : `Live web search failed: ${sentence(message)}`, savedNote, storedLine, exclText]
      .filter(Boolean)
      .join(" ");
  } else {
    provenance = "saved";
    resultMode = "saved";
    if (storedChecked > 0) {
      status = "partial";
      statusReason = `${savedNote} ${LIVE_PENDING}.`;
    } else {
      status = "pending";
      statusReason = `${LIVE_PENDING}. No saved records inside ${territory.name} to search yet.`;
    }
    summary = [statusReason, storedLine, exclText].filter(Boolean).join(" ");
  }

  throwIfStopped(ctx);
  const savedSearchId = persistSavedSearch(db, {
    runId: ctx.runId,
    name,
    queryText,
    inputKind: input.kind,
    referenceBriefId: refRow?.id ?? null,
    referenceOrgId: ref?.orgId ?? null,
    criteria,
    territory,
    status,
    provenance,
    isDemo: mode === "fixture",
    searchedSummary: summary,
    executedAt: now,
    results,
    now,
  });
  // Credibility review of what this run stored: identity, duplicates, match classification and counts.
  revalidateAfterWrite(db, ctx.now, { facilityIds: [...new Set([...found.keys(), ...results.map((r) => r.facilityId)])], savedSearchIds: [savedSearchId] }, ctx.log);
  ctx.log(summary);
  return {
    status,
    mode: resultMode,
    savedSearchId,
    queries: executedQueries,
    criteria,
    resultCount: n,
    statusReason,
    sources: [...refs.values()],
    ...(error ? { error } : {}),
  };
}

/** More street addresses than this on a page that is not the business's own site = a listing / directory page. */
const MAX_SITE_ADDRESSES = 3;

/** Candidate facilities on one fetched page: address + same-page comparison evidence + inside + not a self-match. */
async function evaluatePage(
  db: DB,
  ctx: ResearchContext,
  territory: TerritoryConfig,
  pc: PreparedCriteria,
  c: PersistCtx,
  doc: PageDoc,
  excl: Exclusions,
  found: Map<string, Found>,
): Promise<void> {
  const criteria = pc.criteria;
  const business = businessNameFromTitle(doc.title, doc.domain) ?? doc.domain ?? "Unknown business";
  const addrs = distinctAddresses(doc.facts);
  if (!addrs.length) {
    // A brand selling goods online establishes little about who runs its warehouse.
    const pageEval = evaluateProfile(
      { facilityId: null, name: business, facilityType: "unconfirmed", facilityTypeStatus: "hypothesis", tags: pageProfileTags(doc, doc.facts.tags) },
      pc,
    );
    if (pageEval.matched) excl.brandOnly++;
    return;
  }
  // A directory or "top 10" page lists several businesses: its title names none of them, so no site is named from it.
  if (addrs.length > MAX_SITE_ADDRESSES && !(doc.domain && domainMatchesName(doc.domain, business))) {
    excl.listing++;
    return;
  }
  // Any title segment naming the reference ("Newark Warehouse | WP Logistics") marks the page as its own.
  if (isSelfCandidate(db, criteria, business, doc.domain) || titleSegments(doc.title).some((seg) => isSelfCandidate(db, criteria, seg, null))) {
    excl.self += addrs.length;
    return;
  }
  const ident = pageIdentity(db, { title: doc.title, url: doc.url, domain: doc.domain, text: doc.text }, business);
  for (const a of addrs) {
    const siteTags = siteTagsFor(doc, a, addrs);
    const type = facilityTypeFor(doc, a, addrs);
    const profile: SiteProfile = {
      facilityId: null,
      name: business,
      facilityType: type?.type ?? "unconfirmed",
      facilityTypeStatus: type ? "published" : "hypothesis",
      tags: pageProfileTags(doc, siteTags),
    };
    const ev = evaluateProfile(profile, pc);
    if (!ev.matched) {
      if (ev.rejection === "office_only") excl.officeOnly++;
      else excl.noEvidence++;
      continue;
    }
    // Same physical site as a reference facility (e.g. an alias page for the reference's own warehouse)?
    const existingId = findFacility(db, { name: business, addressLine: a.line, city: a.city, state: a.state, zip: a.zip, provenance: c.provenance });
    const existing = existingId ? getFacilityRow(db, existingId) : null;
    if (existing && isSelfFacility(db, existing, criteria)) {
      excl.self++;
      continue;
    }
    let lat: number | null = null;
    let lng: number | null = null;
    if (ctx.geocoder) {
      try {
        const g = await ctx.geocoder.geocode({ line: a.line, city: a.city, state: a.state, zip: a.zip });
        if (g) {
          lat = g.lat;
          lng = g.lng;
        }
      } catch (e) {
        ctx.log(`Geocoding failed for ${a.line}, ${a.city}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const check: TerritoryCheck = checkTerritory({ line: a.line, city: a.city, state: a.state, zip: a.zip, lat, lng }, territory);
    if (check.status !== "inside") {
      if (check.status === "outside") excl.outside++;
      else excl.unverified++;
      continue;
    }
    /* Persist the site and its same-page evidence. Identity first (U1 §2.1): a directory or map title never becomes an
       organization, and a generic label / bare domain label / tagline resolves to the domain's owner or the name the
       page prints. The site is still stored with its source; the revalidation pass decides its review status. */
    if (ident.kind === "domain_org" && ident.orgId && criteria.excludeOrgIds.includes(ident.orgId)) {
      excl.self++;
      continue;
    }
    const orgName = ident.kind === "page_text" || ident.kind === "domain_org" ? ident.name : business;
    const ownDomain = !!doc.domain && ident.kind !== "directory" && ident.kind !== "domain_org" && (ident.kind === "page_text" || domainMatchesName(doc.domain, orgName));
    const orgId: string | null =
      ident.kind === "directory"
        ? null
        : ident.kind === "domain_org" && ident.orgId
          ? ident.orgId
          : upsertOrganization(db, {
              name: orgName,
              domain: ownDomain ? doc.domain : null,
              website: ownDomain ? `https://${doc.domain}/` : null,
              provenance: c.provenance,
            });
    const facilityId = upsertFacility(db, {
      name: `${business} — ${a.city} site`,
      operatorOrgId: orgId,
      addressLine: a.line,
      city: a.city,
      state: a.state,
      zip: a.zip,
      lat,
      lng,
      facilityType: type?.type ?? "unconfirmed",
      facilityTypeStatus: type ? "published" : "hypothesis",
      website: ownDomain ? `https://${doc.domain}/` : null,
      provenance: c.provenance,
      isDemo: c.provenance === "fixture",
      researchedAt: nowIso(ctx.now),
    });
    const fac = getFacilityRow(db, facilityId);
    if (fac && isSelfFacility(db, fac, criteria)) {
      excl.self++;
      continue;
    }
    const extra: string[] = [recordAddress(c, doc, facilityId, a, orgName)];
    if (type) extra.push(recordFacilityType(c, doc, facilityId, type));
    for (const t of siteTags) extra.push(recordSiteTag(c, doc, facilityId, t));
    persistSiteRoutes(c, doc, { facilityId, orgId, addr: a, addrs, businessDomain: ownDomain ? doc.domain : null });
    try {
      const persisted = await applyTerritory(db, facilityId, territory, ctx.geocoder);
      if (persisted.status !== "inside") {
        ctx.log(`${business} (${a.city}) re-checked as ${persisted.status} — left out of the list`);
        if (persisted.status === "outside") excl.outside++;
        else excl.unverified++;
        continue;
      }
    } catch (e) {
      ctx.log(`Territory check failed for ${business}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const prev = found.get(facilityId);
    found.set(facilityId, {
      facilityId,
      provenance: prev?.provenance ?? c.provenance,
      extraEvidence: [...new Set([...(prev?.extraEvidence ?? []), ...extra.filter((id) => id)])].filter((id) => supportsSite(db, id)),
    });
  }
}

/** Keep address / type evidence alongside the tag evidence the matcher picks. */
function supportsSite(db: DB, evidenceId: string): boolean {
  const r = db.prepare(`SELECT field FROM evidence WHERE id = ?`).get(evidenceId) as { field: string } | undefined;
  return !!r && (r.field === "address" || r.field === "facility_type");
}

/** Phones, people, roles and emails printed for this site on the page. */
function persistSiteRoutes(
  c: PersistCtx,
  doc: PageDoc,
  args: { facilityId: string; orgId: string | null; addr: PageDoc["facts"]["addresses"][number]; addrs: PageDoc["facts"]["addresses"]; businessDomain: string | null },
): void {
  const mine = (index: number) => {
    const a = nearestAddress(args.addrs, index);
    return !!a && a.line === args.addr.line && (a.zip ?? a.city) === (args.addr.zip ?? args.addr.city);
  };
  const paired = new Set<number>();
  for (const person of doc.facts.people) {
    const pi = quoteIndex(doc.text, person.quote);
    if (!mine(pi)) continue;
    const contactId = recordPerson(c, doc, { facilityId: args.facilityId, orgId: args.orgId, person });
    for (const ph of phonesNextTo(doc, person.quote)) {
      paired.add(ph.index);
      recordPhoneRoute(c, doc, { facilityId: args.facilityId, orgId: args.orgId, phone: ph, nearAddress: true, contactId });
    }
  }
  for (const ph of doc.facts.phones) {
    if (ph.isFax || paired.has(ph.index) || !mine(ph.index)) continue;
    recordPhoneRoute(c, doc, { facilityId: args.facilityId, orgId: args.orgId, phone: ph, nearAddress: true });
  }
  for (const role of doc.facts.roles.slice(0, 3)) {
    if (mine(quoteIndex(doc.text, role.quote))) recordRole(c, doc, { facilityId: args.facilityId, orgId: args.orgId, role });
  }
  for (const em of doc.facts.emails) {
    const emailDomain = em.email.split("@")[1]?.toLowerCase() ?? null;
    if (!mine(quoteIndex(doc.text, em.quote))) continue;
    if (args.businessDomain && !domainIs(emailDomain, args.businessDomain)) continue;
    recordEmail(c, doc, { facilityId: args.facilityId, email: em.email, quote: em.quote });
  }
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

/* Call-sheet fields of a result: facility address, what happens there, who to ask for, one opening question. Every
   factual line carries the exact quote and the source (with its dates) that state it. */

type CallSheet = Pick<SearchResultView, "addressClaim" | "whatHappens" | "askFor" | "openingQuestion">;

const WHAT_FIELDS = new Set(["facility_type", "product", "work_step", "pack_format", "process"]);

/** Verified evidence a line may cite: a published claim needs its exact quote; rep/call-confirmed facts may have none. */
function citable(e: EvidenceView): boolean {
  return isVerified(e.status) && (!!e.quote?.trim() || e.status !== "published");
}

function evDate(e: EvidenceView): string {
  return e.source?.publishedAt ?? e.observedAt ?? "";
}

/**
 * A cited line. It carries its evidence row's own retrieval date: the source row keeps its first retrieval date, so
 * a page re-read today is not shown with an older date. Null (saved / imported) → the source's original date.
 */
function claimOf(text: string, e: EvidenceView): CitedClaim & { retrievedAt: string | null } {
  return { text, status: e.status, quote: e.quote, source: e.source, retrievedAt: e.retrievedAt ?? null, scope: e.scope ?? null };
}

const PUBLIC_RECORD_DOMAIN = /(?:^|\.)(?:gov|legistar\.com)$|\.(?:ca|nv)\.us$/;

/** Source preference: the operator's own pages (2), public filings and records (1), anything else (0). */
function sourceRank(db: DB, f: FacilityRow): (e: EvidenceView) => number {
  const own = uniqCI([urlDomain(f.website), ...[f.operator_org_id, f.brand_org_id].map((id) => orgInfo(db, id)?.domain ?? null)]);
  return (e) => {
    const d = e.source?.domain ?? null;
    if (!d) return 0;
    if (own.some((x) => domainIs(d, x))) return 2;
    return PUBLIC_RECORD_DOMAIN.test(d.toLowerCase()) ? 1 : 0;
  };
}

/** The facility's street address as a source states it (the current address first, then the strongest, newest). */
function addressClaimFor(evs: EvidenceView[], facility: FacilityCard, preferIds: Set<string>, srcRank: (e: EvidenceView) => number): CitedClaim | null {
  const current = facility.addressLine ? normalizeStreet(facility.addressLine) : null;
  const sameSite = (e: EvidenceView) => !!current && !!e.value && normalizeStreet(e.value.split(",")[0]) === current;
  const cands = evs.filter((e) => e.field === "address" && citable(e));
  if (!cands.length) return null;
  cands.sort(
    (a, b) =>
      Number(sameSite(b)) - Number(sameSite(a)) ||
      STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
      srcRank(b) - srcRank(a) ||
      Number(preferIds.has(b.id)) - Number(preferIds.has(a.id)) ||
      Number(!!b.source) - Number(!!a.source) ||
      evDate(b).localeCompare(evDate(a)) ||
      a.id.localeCompare(b.id),
  );
  const e = cands[0];
  const text = e.value?.trim() || fullAddress({ address_line: facility.addressLine, city: facility.city, state: facility.state, zip: facility.zip }) || e.claim;
  return claimOf(text, e);
}

/** "Production plant: crackers — bagging and case packing on site". */
function whatLine(typeLabel: string | null, products: string[], steps: string[]): string {
  const what = [products.length ? listText(products) : null, steps.length ? `${listText(steps)} on site` : null].filter(Boolean).join(" — ");
  if (typeLabel) return what ? `${typeLabel}: ${what}` : typeLabel;
  return cap(what);
}

/**
 * What happens at the site, as one short line backed by ONE statement: verified site evidence (facility type,
 * products, work steps) sharing a source and an exact quote. Strongest status first, then the operator's own page or
 * a public filing, then the statement that says the most about the work (steps over products over type, the
 * match's own evidence preferred), then the newest.
 */
function whatHappensFor(evs: EvidenceView[], preferIds: Set<string>, srcRank: (e: EvidenceView) => number): CitedClaim | null {
  const groups = new Map<string, EvidenceView[]>();
  for (const e of evs) {
    if (!WHAT_FIELDS.has(e.field) || !e.value?.trim() || !citable(e)) continue;
    if (e.field === "facility_type" && e.value === "unconfirmed") continue;
    const key = `${e.source?.id ?? ""}|${e.quote?.trim() || e.id}`;
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }
  type Cand = { list: EvidenceView[]; text: string; status: number; source: number; score: number; date: string; key: string };
  const cmp = (a: Cand, b: Cand) =>
    a.status - b.status || a.source - b.source || a.score - b.score || a.date.localeCompare(b.date) || b.key.localeCompare(a.key);
  let best: Cand | null = null;
  for (const [key, list] of groups) {
    const type = list.find((e) => e.field === "facility_type")?.value ?? null;
    const typeLabel = type ? (FACILITY_TYPE_LABEL[type as FacilityType] ?? cap(type.replace(/_/g, " "))) : null;
    // Reading order of the shared quote, then alphabetical: deterministic even when evidence rows share a timestamp.
    const quote = (list.find((e) => e.quote)?.quote ?? "").toLowerCase();
    const inQuoteOrder = (vals: string[]) =>
      [...vals].sort((a, b) => {
        const ia = quote.indexOf(a);
        const ib = quote.indexOf(b);
        return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib) || a.localeCompare(b);
      });
    const products = inQuoteOrder(uniqCI(list.filter((e) => e.field === "product").map((e) => e.value!.toLowerCase().trim())));
    const steps = inQuoteOrder(
      withoutEquivalentFormats(
        uniqCI(list.filter((e) => e.field !== "product" && e.field !== "facility_type").map((e) => e.value!.toLowerCase().trim())).filter(
          (v) => !GENERIC_STEP_VALUES.has(v),
        ),
      ),
    );
    if (!typeLabel && !products.length && !steps.length) continue;
    const cand: Cand = {
      list,
      text: whatLine(typeLabel, products.slice(0, 3), steps.slice(0, 3)),
      status: Math.max(...list.map((e) => STATUS_RANK[e.status])),
      source: Math.max(...list.map(srcRank)),
      score: steps.length * 3 + products.length * 2 + (typeLabel ? 1 : 0) + (list.some((e) => preferIds.has(e.id)) ? 4 : 0),
      date: list.map(evDate).sort().pop() ?? "",
      key,
    };
    if (!best || cmp(cand, best) > 0) best = cand;
  }
  if (!best) return null;
  const rep = [...best.list].sort((a, b) => STATUS_RANK[b.status] - STATUS_RANK[a.status] || a.id.localeCompare(b.id))[0];
  return claimOf(best.text, rep);
}

const ASK_PRIORITY = ["packaging", "plant_ops", "fulfillment", "warehouse", "engineering"];

/**
 * Who to ask for: a named contact at the site with a title that a source published, a rep confirmed or a call
 * confirmed (packaging / plant operations first; never the front desk or an executive), else the target role
 * ("Packaging manager") from the site's role contacts or its facility type.
 */
function askForAt(db: DB, f: FacilityRow): string {
  // The contacts of every record of the site (a canonical facility and the records linked to it as the same site).
  const site = siteGroupIds(db, f.id);
  const rows = db
    .prepare(
      `SELECT c.id, c.full_name, c.title, c.role_category, c.provenance, c.created_at, c.name_status, c.suggested_name, e.status AS ev_status
       FROM contacts c LEFT JOIN evidence e ON e.id = c.evidence_id
       WHERE c.facility_id IN (${site.map(() => "?").join(",")}) AND c.status = 'active' AND c.full_name IS NOT NULL AND c.title IS NOT NULL`,
    )
    .all(...site)
    // The name review decides who may be named (the brief's rule): a held or rejected name is never asked for, and a
    // rep's "Use this name" replaces the stored one.
    .map((c) => {
      const row = c as { full_name: string; name_status: string | null; suggested_name: string | null };
      return { ...(c as object), full_name: contactDisplayName(row) };
    })
    .filter((c): c is typeof c & { full_name: string } => !!c.full_name) as {
    id: string;
    full_name: string;
    title: string;
    role_category: string;
    provenance: Provenance;
    created_at: string;
    ev_status: EvidenceStatus | null;
  }[];
  const statusOf = (c: (typeof rows)[number]): EvidenceStatus => c.ev_status ?? (c.provenance === "call" ? "call_confirmed" : "hypothesis");
  const prio = (cat: string) => {
    const i = ASK_PRIORITY.indexOf(cat);
    return i < 0 ? ASK_PRIORITY.length : i;
  };
  const named = rows
    .filter((c) => c.role_category !== "receptionist" && c.role_category !== "executive" && isVerified(statusOf(c)))
    .sort(
      (a, b) =>
        prio(a.role_category) - prio(b.role_category) ||
        STATUS_RANK[statusOf(b)] - STATUS_RANK[statusOf(a)] ||
        a.created_at.localeCompare(b.created_at) ||
        a.id.localeCompare(b.id),
    );
  const c = named[0];
  if (c) return `${squish(c.full_name)} — ${squish(c.title)}`;
  return cap(storedRoleToAskFor(db, f));
}

/**
 * The row's opening question (decision 6, B4): for a site whose identity is under review (directory / map page,
 * returns address, unresolved operator), who is at the address — a suggested name is asked about, never asserted;
 * otherwise THE question for the site (questions.chooseQuestion: a usable stored question, then this search's hint,
 * then an open packing question), the same one the facility page and Calls ask.
 */
function openingQuestionFor(db: DB, f: FacilityRow, searchId: string, judge: EvidenceJudge): string {
  if (identityHeld(f)) return identityQuestion({ suggestedName: f.suggested_name ?? null, street: f.address_line, city: f.city });
  return siteQuestion(db, f.id, searchId, judge);
}

function identityHeld(f: FacilityRow): boolean {
  return f.review_status === "needs_review" && (f.identity_basis === "unresolved" || parseReviewReasons(f.review_reasons_json).some((r) => IDENTITY_REVIEW_CODES.has(r.code)));
}

function callSheetFor(db: DB, facilityId: string, facility: FacilityCard, preferIds: Set<string>, searchId: string, judge: EvidenceJudge): CallSheet {
  const f = getFacilityRow(db, facilityId);
  if (!f) return { addressClaim: null, whatHappens: null, askFor: null, openingQuestion: null };
  const evs = evidenceForSubjects(db, "facility", [facilityId]);
  const srcRank = sourceRank(db, f);
  return {
    addressClaim: addressClaimFor(evs, facility, preferIds, srcRank),
    whatHappens: whatHappensFor(evs, preferIds, srcRank),
    askFor: askForAt(db, f),
    openingQuestion: openingQuestionFor(db, f, searchId, judge),
  };
}

/* ------------------------------------------------------------------ */
/* Held rows (decision 8, C22): the missing fact and the question first  */
/* ------------------------------------------------------------------ */

const OPERATOR_CODES = new Set(["unresolved_identity", "publisher_page", "operator_conflict", "returns_or_policy_address", "event_or_post_address"]);
const WEAK_CODES = new Set(["weak_evidence_only", "rejected_evidence"]);
const TERM_FIELDS = new Set(["product", "work_step", "pack_format", "process"]);

interface HeldFields {
  heldGroup: "named" | "needs_business_name";
  missingFact: string | null;
  verifyQuestion: string | null;
  identitySource: { url: string; title: string | null; domain: string | null } | null;
}

/** "221 7th St, Oakland" · "Oakland" · "this address". */
function whereText(f: FacilityRow): string {
  if (f.address_line) return f.city ? `${f.address_line}, ${f.city}` : f.address_line;
  return f.city ?? "this address";
}

/** The weak term a held row rests on: the row's own unaccepted evidence first (search terms first), then the site's weak tags. */
function weakTerm(db: DB, f: FacilityRow, evidence: EvidenceView[], criteria: DiscoveryCriteria, judge: EvidenceJudge): { kind: string; value: string } | null {
  const wanted = new Set([...criteria.productTerms, ...criteria.workSteps].map((t) => t.toLowerCase().trim()));
  const fromRow = evidence
    .filter((e) => TERM_FIELDS.has(e.field) && !!e.value?.trim() && judge.acceptanceOf(e.id) !== "accepted")
    .map((e) => ({ kind: e.field, value: e.value!.trim() }));
  const ownEv = evidenceForSubjects(db, "facility", [f.id]);
  const fromTags = facilityTagRows(db, [f.id])
    .filter((t) => TERM_FIELDS.has(t.kind) && (!isVerified(t.status) || tagStrength(judge, t, ownEv) !== "accepted"))
    .map((t) => ({ kind: t.kind as string, value: t.value.trim() }));
  const all = [...fromRow, ...fromTags].map((t, i) => ({ t, i, rank: wanted.has(t.value.toLowerCase()) ? 0 : 1 }));
  return all.sort((a, b) => a.rank - b.rank || a.i - b.i)[0]?.t ?? null;
}

function duplicateOf(db: DB, facilityId: string): string | null {
  const r = db
    .prepare(
      `SELECT COALESCE(o.display_name, o.name) AS name FROM facility_links l
       JOIN facilities o ON o.id = CASE WHEN l.facility_id = ? THEN l.canonical_facility_id ELSE l.facility_id END
       WHERE (l.facility_id = ? OR l.canonical_facility_id = ?) AND l.relation = 'possible_duplicate'
       ORDER BY l.created_at, o.id LIMIT 1`,
    )
    .get(facilityId, facilityId, facilityId) as { name: string } | undefined;
  return r?.name ?? null;
}

function isPluralTerm(v: string): boolean {
  const last = (v.trim().split(/\s+/).pop() ?? "").toLowerCase();
  return last.endsWith("s") && !last.endsWith("ss");
}

/**
 * Held-row fields (C22): records that are a page listing several businesses (directory, map, job post, generic or
 * tagline title) group under "Sources needing a business name" by source kind — even with a suggested name, which is
 * asked about, never headlined; every held row says the one fact that is missing and the yes/no question to ask first.
 */
function heldFieldsFor(
  db: DB,
  f: FacilityRow,
  facility: FacilityCard,
  reasons: ReviewReason[],
  evidence: EvidenceView[],
  addressClaim: CitedClaim | null,
  criteria: DiscoveryCriteria,
  judge: EvidenceJudge,
): HeldFields {
  const codes = reasons.map((r) => r.code);
  const needsName = codes.some((c) => NEEDS_NAME_CODES.has(c));
  const lead = leadReviewReason(reasons);
  const identity = needsName || isIdentityReason(lead) || OPERATOR_CODES.has(lead?.code ?? "") || f.identity_basis === "unresolved";
  const ask = () => identityQuestion({ suggestedName: f.suggested_name ?? null, street: f.address_line, city: f.city });
  let missingFact: string | null = null;
  let verifyQuestion: string | null = null;
  if (needsName) {
    missingFact = `Business name at ${whereText(f)}`;
    verifyQuestion = ask();
  } else if (lead?.code === "site_unverified") {
    missingFact = "Street address for this site";
    verifyQuestion = ask();
  } else if (identity) {
    missingFact = `Who operates ${whereText(f)}`;
    verifyQuestion = ask();
  } else if (lead && DUPLICATE_REVIEW_CODES.has(lead.code)) {
    const other = duplicateOf(db, f.id);
    const name = facility.name.split(" — ")[0];
    const at = f.address_line ? ` at ${f.address_line}` : "";
    missingFact = other ? `Whether this is the same site as ${other}` : "Whether this is the same site as another record";
    verifyQuestion = `Is ${name}${at} the same site as ${other ?? "the other record"}?`;
  } else if (codes.some((c) => WEAK_CODES.has(c))) {
    const t = weakTerm(db, f, evidence, criteria, judge);
    const site = f.city ? `the ${f.city} site` : "this site";
    if (t && t.kind === "product") {
      missingFact = `Evidence that ${t.value} ${isPluralTerm(t.value) ? "are" : "is"} made here`;
      verifyQuestion = `Do you make ${t.value} at ${site}?`;
    } else if (t) {
      missingFact = `Evidence of ${t.value} at this site`;
      verifyQuestion = siteStepQuestion({ kind: t.kind as TagKind, value: t.value });
    } else {
      missingFact = "Evidence of the work at this site";
      verifyQuestion = `What work happens at ${site} day to day?`;
    }
  }
  const src = identity ? (addressClaim?.source ?? evidenceForSubjects(db, "facility", [f.id]).find((e) => e.source)?.source ?? null) : null;
  return {
    heldGroup: needsName ? "needs_business_name" : "named",
    missingFact,
    verifyQuestion,
    identitySource: src ? { url: src.url, title: src.title, domain: src.domain } : null,
  };
}

/* ------------------------------------------------------------------ */
/* Edit this search (decision 8, C21): lineage and prefill               */
/* ------------------------------------------------------------------ */

/** Discovery run inputs by run id (malformed or missing inputs are absent). */
function runInputs(db: DB, runIds: (string | null)[]): Map<string, DiscoveryInput> {
  const ids = [...new Set(runIds.filter((x): x is string => !!x))];
  const out = new Map<string, DiscoveryInput>();
  if (!ids.length) return out;
  const rows = db.prepare(`SELECT id, input_json FROM runs WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as { id: string; input_json: string }[];
  for (const r of rows) {
    const input = parseJson<DiscoveryInput | null>(r.input_json, null);
    if (input && typeof input === "object" && typeof input.query === "string") out.set(r.id, input);
  }
  return out;
}

/** The stored query without its " · from brief: <facts>" tail. */
function baseQuery(queryText: string): string {
  return queryText.replace(/\s*·\s*from brief:.*$/i, "").trim();
}

/** Prefill for Edit this search; null for saved public-records lists (nothing to re-run). */
function editDraftFor(r: SavedSearchRow, input: DiscoveryInput | null, territoryName: string | null): EditSearchDraft | null {
  if (r.input_kind === "saved_records") return null;
  const snapshot = parseJson<TerritoryConfig | null>(r.territory_snapshot_json, null);
  return {
    query: input?.query?.trim() || baseQuery(r.query_text),
    kind: (input?.kind ?? r.input_kind) as DiscoveryInput["kind"],
    referenceBriefId: input?.referenceBriefId ?? r.reference_brief_id ?? null,
    referenceOrgName: r.ref_org_name,
    name: r.name,
    territoryId: snapshot?.id ?? r.territory_id ?? null,
    territoryName,
  };
}

/** Active campaigns per canonical facility (a linked record's memberships count for its site). */
function campaignsBySite(db: DB, facilityIds: string[]): Map<string, { id: string; name: string }[]> {
  const out = new Map<string, { id: string; name: string }[]>();
  const ids = [...new Set(facilityIds.filter(Boolean))];
  if (!ids.length) return out;
  const ph = ids.map(() => "?").join(",");
  const links = db
    .prepare(`SELECT facility_id, canonical_facility_id FROM facility_links WHERE relation = 'same_site' AND (facility_id IN (${ph}) OR canonical_facility_id IN (${ph}))`)
    .all(...ids, ...ids) as { facility_id: string; canonical_facility_id: string }[];
  const siteOf = new Map(links.map((l) => [l.facility_id, l.canonical_facility_id]));
  const all = [...new Set([...ids, ...links.map((l) => l.facility_id), ...links.map((l) => l.canonical_facility_id)])];
  const rows = db
    .prepare(
      `SELECT m.facility_id, c.id, c.name FROM campaign_members m JOIN campaigns c ON c.id = m.campaign_id
       WHERE m.status = 'active' AND c.status = 'active' AND m.facility_id IN (${all.map(() => "?").join(",")})
       ORDER BY c.created_at, c.id`,
    )
    .all(...all) as { facility_id: string; id: string; name: string }[];
  for (const r of rows) {
    const site = siteOf.get(r.facility_id) ?? r.facility_id;
    const list = out.get(site) ?? [];
    if (!list.some((c) => c.id === r.id)) list.push({ id: r.id, name: r.name });
    out.set(site, list);
  }
  return out;
}

interface SavedSearchRow {
  id: string;
  run_id: string | null;
  name: string;
  query_text: string;
  input_kind: string;
  reference_brief_id: string | null;
  reference_org_id: string | null;
  criteria_json: string;
  territory_id: string | null;
  territory_snapshot_json: string | null;
  status: SavedSearchSummary["status"];
  provenance: Provenance;
  is_demo: number;
  result_count: number;
  searched_summary: string | null;
  executed_at: string | null;
  created_at: string;
  updated_at: string;
  ref_org_name: string | null;
}

const SEARCH_SQL = `SELECT s.*, o.name AS ref_org_name FROM saved_searches s LEFT JOIN organizations o ON o.id = s.reference_org_id`;

function toSearchSummary(db: DB, r: SavedSearchRow, counts?: SearchCounts, input?: DiscoveryInput | null): SavedSearchSummary {
  const snapshot = parseJson<TerritoryConfig | null>(r.territory_snapshot_json, null);
  let territoryName = snapshot?.name ?? null;
  if (!territoryName && r.territory_id) {
    const t = db.prepare(`SELECT name FROM territories WHERE id = ?`).get(r.territory_id) as { name: string } | undefined;
    territoryName = t?.name ?? null;
  }
  // Distinct canonical facilities after credibility review (decision 4), computed from the stored review state.
  const c = counts ?? searchCounts(db, [r.id]).get(r.id) ?? { eligible: 0, review: 0, removed: 0, callable: 0 };
  // Lineage (Edit this search): the run input names the search it revised; that search keeps its own results.
  const runInput = input === undefined ? (r.run_id ? (runInputs(db, [r.run_id]).get(r.run_id) ?? null) : null) : input;
  const editedFromSearchId = runInput?.editedFromSearchId ?? null;
  const editedFrom = editedFromSearchId
    ? ((db.prepare(`SELECT name FROM saved_searches WHERE id = ?`).get(editedFromSearchId) as { name: string } | undefined) ?? null)
    : null;
  return {
    id: r.id,
    runId: r.run_id,
    name: r.name,
    queryText: r.query_text,
    inputKind: r.input_kind,
    referenceBriefId: r.reference_brief_id,
    referenceOrgName: r.ref_org_name,
    status: r.status,
    provenance: r.provenance,
    isDemo: Number(r.is_demo) === 1,
    resultCount: Number(r.result_count),
    searchedSummary: r.searched_summary,
    executedAt: r.executed_at,
    createdAt: r.created_at,
    territoryName,
    eligibleCount: c.eligible,
    reviewCount: c.review,
    removedCount: c.removed,
    callableCount: c.callable,
    editedFromSearchId,
    editedFromName: editedFrom?.name ?? null,
  };
}

export function listSavedSearches(db: DB): SavedSearchSummary[] {
  const rows = db.prepare(`${SEARCH_SQL} ORDER BY COALESCE(s.executed_at, s.created_at) DESC, s.id`).all() as SavedSearchRow[];
  const counts = searchCounts(
    db,
    rows.map((r) => r.id),
  );
  const inputs = runInputs(
    db,
    rows.map((r) => r.run_id),
  );
  return rows.map((r) => toSearchSummary(db, r, counts.get(r.id), r.run_id ? (inputs.get(r.run_id) ?? null) : null));
}

const ABBREVIATIONS = new Set(["inc", "co", "corp", "ltd", "llc", "st", "ave", "blvd", "rd", "dr", "no", "vs", "mt", "ft", "e.g", "i.e", "u.s", "approx", "dept", "est"]);

/**
 * One specific clause for a collapsed match row: the first sentence of the stored reason, without a trailing source
 * parenthetical ("(alameda.legistar.com, Sep 20, 2022)"), at most ~140 characters. Never a score.
 */
export function shortReasonOf(reason: string | null | undefined, max = 140): string | null {
  const s = squish(reason ?? "");
  if (!s) return null;
  let end = s.length;
  const re = /[.!?](?=\s+["“(]?[A-Z0-9])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const before = s.slice(0, m.index);
    const word = (before.match(/([A-Za-z.]+)$/)?.[1] ?? "").toLowerCase();
    if (ABBREVIATIONS.has(word) || /^[a-z]$/i.test(word) || /^(?:[a-z]\.)+[a-z]$/i.test(word)) continue;
    end = m.index + 1;
    break;
  }
  let first = s.slice(0, end).trim();
  first = first.replace(/\s*\((?=[^()]*(?:\b[a-z0-9-]+\.(?:com|org|net|gov|edu|us|io|co|example)\b|\b(?:19|20)\d{2}\b))[^()]*\)\s*(?=[.!?]?$)/i, "");
  first = first.replace(/\s+([.!?])$/, "$1");
  if (first.length > max) {
    const cut = first.slice(0, max - 1);
    const sp = cut.lastIndexOf(" ");
    first = `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:—-]+$/, "")}…`;
  }
  return first || null;
}

interface ResultDbRow {
  id: string;
  saved_search_id: string;
  facility_id: string;
  rank: number;
  match_kind: MatchKind;
  match_reason: string;
  shared_workflow: string | null;
  reference_org_id: string | null;
  reference_brief_id: string | null;
  evidence_ids_json: string;
  unconfirmed_json: string;
  next_action: string | null;
  provenance: Provenance;
  created_at: string;
  ref_org_name: string | null;
  review_status?: string | null;
  review_reasons_json?: string | null;
  f_review_status?: string | null;
  f_review_reasons_json?: string | null;
}

export function getSavedSearchView(db: DB, searchId: string): SavedSearchView | null {
  const row = db.prepare(`${SEARCH_SQL} WHERE s.id = ?`).get(searchId) as SavedSearchRow | undefined;
  if (!row) return null;
  const rows = db
    .prepare(
      `SELECT r.*, o.name AS ref_org_name, f.review_status AS f_review_status, f.review_reasons_json AS f_review_reasons_json
       FROM search_results r LEFT JOIN organizations o ON o.id = r.reference_org_id LEFT JOIN facilities f ON f.id = r.facility_id
       WHERE r.saved_search_id = ? ORDER BY r.rank, r.id`,
    )
    .all(searchId) as ResultDbRow[];
  const facIds = rows.map((r) => r.facility_id);
  const present = new Set(facIds);
  const cards = facilityCards(db, facIds);
  const ph = facIds.map(() => "?").join(",");
  const others = facIds.length
    ? (db
        .prepare(
          `SELECT r.facility_id, s.id AS search_id, s.name AS search_name, r.review_status, f.review_status AS f_review_status, f.review_reasons_json AS f_review_reasons_json
           FROM search_results r JOIN saved_searches s ON s.id = r.saved_search_id LEFT JOIN facilities f ON f.id = r.facility_id
           WHERE r.facility_id IN (${ph}) AND r.saved_search_id != ? ORDER BY s.created_at, s.id`,
        )
        .all(...facIds, searchId) as {
        facility_id: string;
        search_id: string;
        search_name: string;
        review_status: string | null;
        f_review_status: string | null;
        f_review_reasons_json: string | null;
      }[])
    : [];
  const campaigns = facIds.length
    ? (db
        .prepare(
          `SELECT m.facility_id, m.campaign_id FROM campaign_members m JOIN campaigns c ON c.id = m.campaign_id
           WHERE m.status = 'active' AND c.status = 'active' AND m.facility_id IN (${ph}) ORDER BY m.added_at`,
        )
        .all(...facIds) as { facility_id: string; campaign_id: string }[])
    : [];
  const judge = new EvidenceJudge(db);
  const sites = campaignsBySite(db, facIds);
  // The criteria as the review applies them now (terms and "From the brief" lines whose only support failed
  // validation are left out, each listed in criteriaDropped); criteria_json itself is kept unchanged for history.
  const stored: DiscoveryCriteria = { ...emptyCriteria(), ...parseJson<Partial<DiscoveryCriteria>>(row.criteria_json, {}) };
  const effective = effectiveCriteria(db, searchId, judge);
  const criteria: DiscoveryCriteria = effective?.criteria ?? stored;
  const criteriaDropped = effective?.dropped ?? [];
  const results: SearchResultView[] = [];
  for (const r of rows) {
    const facility = cards.get(r.facility_id);
    if (!facility) continue;
    // Other saved searches with this facility, with that membership's own review status: a search that removed it by
    // validation is not listed (it is not a match there); one that holds it says "needs review".
    const alsoIn: NonNullable<SearchResultView["alsoIn"]> = [];
    for (const o of others) {
      if (o.facility_id !== r.facility_id || alsoIn.some((x) => x.searchId === o.search_id)) continue;
      const status = effectiveResultStatus(o.review_status, o.f_review_status, o.f_review_reasons_json);
      if (status === "unsupported") continue;
      alsoIn.push({ searchId: o.search_id, searchName: o.search_name, reviewStatus: status });
    }
    const evidenceIds = parseJson<string[]>(r.evidence_ids_json, []);
    const callSheet = callSheetFor(db, r.facility_id, facility, new Set(evidenceIds), searchId, judge);
    const review = resultReview(r);
    // A linked (same-site) row folds into its canonical facility's row; when that facility is not in this search the
    // row stands for it, with the match's own verdict (the same rule the counts use).
    const canonicalId = facility.linkedTo?.facilityId ?? null;
    if (review.status === "linked" && canonicalId && !present.has(canonicalId)) {
      const canon = db.prepare(`SELECT review_status FROM facilities WHERE id = ?`).get(canonicalId) as { review_status: string | null } | undefined;
      review.status = carriedLinkedStatus(r.review_status, r.review_reasons_json, canon?.review_status ?? null);
    }
    const evidence = evidenceByIds(db, evidenceIds);
    const pilot = pilotRowFields(db, r, facility, review, evidence, callSheet.addressClaim, criteria, judge);
    results.push({
      id: r.id,
      rank: r.rank,
      facility,
      matchKind: r.match_kind,
      matchReason: r.match_reason,
      sharedWorkflow: r.shared_workflow,
      referenceOrgName: r.ref_org_name,
      referenceBriefId: r.reference_brief_id,
      evidence,
      unconfirmed: parseJson<string[]>(r.unconfirmed_json, []),
      nextAction: withoutShownPhone(r.next_action, facility.dnc ? null : (facility.bestPhone?.display ?? null)),
      provenance: r.provenance,
      alsoIn,
      campaignIds: [...new Set(campaigns.filter((c) => c.facility_id === r.facility_id).map((c) => c.campaign_id))],
      ...callSheet,
      reviewStatus: review.status,
      reviewReasons: review.reasons,
      shortReason: heldShortReason(review.status, review.reasons) ?? shortReasonOf(r.match_reason),
      bestRoute: bestRouteOf(db, r.facility_id),
      ...pilot,
      campaigns: sites.get(facility.linkedTo?.facilityId ?? facility.id) ?? [],
    });
  }
  const input = row.run_id ? (runInputs(db, [row.run_id]).get(row.run_id) ?? null) : null;
  const summary = toSearchSummary(db, row, undefined, input);
  return {
    ...summary,
    queryText: withoutDroppedQueryFacts(summary.queryText, criteriaDropped),
    criteria,
    criteriaDropped,
    territory: parseJson<TerritoryConfig | null>(row.territory_snapshot_json, null),
    run: row.run_id ? getRunView(db, row.run_id) : null,
    results,
    editDraft: editDraftFor(row, input, summary.territoryName),
  };
}

/**
 * The pilot-pass row fields (decisions 6 and 8), from the same shared path as the facility page and Calls:
 *   - eligible rows: `fit` (the row's own evidence through callprep.fitLine);
 *   - every row with a phone route: `routeLine`, the row form of the routing instruction, with the same route and
 *     ask-for as the call prep; an eligible row with no phone route: "Ask for …" (shown under "Needs a number");
 *   - held rows: `heldGroup`, `missingFact`, `verifyQuestion`, `identitySource`.
 */
function pilotRowFields(
  db: DB,
  r: ResultDbRow,
  facility: FacilityCard,
  review: { status: ResultReviewStatus; reasons: ReviewReason[] },
  evidence: EvidenceView[],
  addressClaim: CitedClaim | null,
  criteria: DiscoveryCriteria,
  judge: EvidenceJudge,
): Pick<SearchResultView, "fit" | "routeLine" | "askForKind" | "heldGroup" | "missingFact" | "verifyQuestion" | "identitySource"> {
  const eligible = review.status === "eligible";
  const cr = callRouteFor(db, r.facility_id);
  const phoneRoute = cr?.route?.phone ? cr.route : null;
  const routeLine = phoneRoute
    ? routingInstruction({ routeType: phoneRoute.routeType, askFor: cr!.askFor }, "row")
    : eligible && cr
      ? `Ask for ${cr.askFor.text}`
      : null;
  const out: ReturnType<typeof pilotRowFields> = {
    fit: eligible ? fitForResult(db, r, judge) : null,
    routeLine,
    askForKind: cr?.askFor.kind ?? null,
    heldGroup: null,
    missingFact: null,
    verifyQuestion: null,
    identitySource: null,
  };
  if (review.status === "needs_review") {
    const f = getFacilityRow(db, r.facility_id);
    if (f) Object.assign(out, heldFieldsFor(db, f, facility, review.reasons, evidence, addressClaim, criteria, judge));
  }
  return out;
}

/**
 * A derived search's query text ends with " · from brief: <key facts>": a fact the review no longer uses is taken out
 * of that tail (the stored query keeps it), so the page never quotes "seafood" next to criteria that dropped it.
 */
export function withoutDroppedQueryFacts(queryText: string, dropped: readonly { text: string; kind: string }[]): string {
  const m = queryText.match(/^(.*?)\s*·\s*from brief:\s*(.*)$/i);
  if (!m || !dropped.length) return queryText;
  const gone = new Set(
    dropped.flatMap((d) => {
      const parsed = d.kind === "fact" ? parseFactLine(d.text) : null;
      return [d.text.toLowerCase().trim(), ...(parsed ? [parsed.value] : [])];
    }),
  );
  const kept = m[2]
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x && !gone.has(x.toLowerCase()));
  return kept.length ? `${m[1]} · from brief: ${kept.join(", ")}` : m[1];
}

/**
 * The collapsed-row clause for a row held because its identity is unresolved: the identity problem, never the product
 * claim (the stored match reason stays in Details). Null for any other row (its first match-reason sentence is used).
 */
export function heldShortReason(status: string | null | undefined, reasons: readonly { code: string; text: string }[]): string | null {
  if (status !== "needs_review") return null;
  const lead = leadReviewReason(reasons);
  return lead && isIdentityReason(lead) ? shortReasonOf(lead.text) : null;
}

/** A result's review status as shown (the facility's identity / duplicate state holds the row too) with every reason. */
function resultReview(r: Pick<ResultDbRow, "review_status" | "review_reasons_json" | "f_review_status" | "f_review_reasons_json">): {
  status: ResultReviewStatus;
  reasons: ReviewReason[];
} {
  const status = effectiveResultStatus(r.review_status, r.f_review_status, r.f_review_reasons_json);
  const facilityReasons = r.f_review_status && r.f_review_status !== "eligible" ? parseReviewReasons(r.f_review_reasons_json) : [];
  return { status, reasons: mergeReasons(parseReviewReasons(r.review_reasons_json), facilityReasons) };
}

/**
 * Route and next step for a collapsed row: the facility's best callable route (type, number, basis, source date).
 * `dates` carries the route's dates in the evidence-chip words ("Dated Feb 27, 2024 · Retrieved Nov 18, 2026",
 * "Page date unknown · Retrieved …", "Confirmed by rep …") so the row never shows a bare date without its kind; it
 * is an optional extra on the API shape (absent on older payloads), read by routeCell in matchFields.ts.
 */
function bestRouteOf(db: DB, facilityId: string): (NonNullable<SearchResultView["bestRoute"]> & { dates: string | null }) | null {
  const routes = routeViews(db, facilityId);
  const { best } = bestRoutes(routes, (cid) => contactStatus(db, cid));
  if (!best) return null;
  return {
    routeType: best.routeType,
    label: ROUTE_TYPE_LABEL[best.routeType] ?? best.routeType,
    phoneDisplay: best.phone ? `${best.phone.display}${best.phone.extension ? ` ext. ${best.phone.extension}` : ""}` : null,
    basis: best.basis ?? routeBasis(best.provenance, null),
    sourceDate: best.sourceDate,
    dates: routeDateWords(db, best),
    // The page's own date only (never a retrieval date): drives the "Number dated 2021" age label beside the route.
    datedAt: routeDocumentDate(db, best),
  };
}

/**
 * The result row prints the facility's best phone in bold right above its next action: drop that number from
 * the stored route summary so it is not repeated ("Facility switchboard · fixture Aug 1, 2026 — ask for …").
 * A different number (the route changed since the search) or a do-not-contact row keeps the stored text.
 */
export function withoutShownPhone(text: string | null, shownPhone: string | null): string | null {
  if (!text || !shownPhone) return text;
  const i = text.indexOf(shownPhone);
  if (i < 0) return text;
  const before = text.slice(0, i).replace(/:?\s*$/, "");
  const after = text.slice(i + shownPhone.length);
  return squish(`${before}${after}`).replace(/^[·—-]\s*/, "") || text;
}

function emptyCriteria(): DiscoveryCriteria {
  return {
    productTerms: [],
    workSteps: [],
    facilityTypes: [],
    description: "",
    excludeOrgIds: [],
    excludeNames: [],
    excludeDomains: [],
    derivedFrom: { briefId: null, facts: [] },
  };
}

/**
 * Every saved-search match reason for a facility (overlaps keep separate reasons). A canonical facility also shows the
 * match contexts of the records linked to it as the same site (both evidence trails; one context per search, its own
 * first), each with the verdict it carries for this site.
 */
export function matchReasonsForFacility(db: DB, facilityId: string, judge: EvidenceJudge = new EvidenceJudge(db)): MatchReasonView[] {
  const linkedIds = (
    db.prepare(`SELECT facility_id AS id FROM facility_links WHERE canonical_facility_id = ? AND relation = 'same_site' ORDER BY facility_id`).all(facilityId) as {
      id: string;
    }[]
  ).map((r) => r.id);
  const ids = [facilityId, ...linkedIds.filter((id) => id !== facilityId)];
  const rows = db
    .prepare(
      `SELECT r.*, s.name AS search_name, o.name AS ref_org_name, f.review_status AS f_review_status, f.review_reasons_json AS f_review_reasons_json
       FROM search_results r
       JOIN saved_searches s ON s.id = r.saved_search_id
       LEFT JOIN organizations o ON o.id = r.reference_org_id
       LEFT JOIN facilities f ON f.id = r.facility_id
       WHERE r.facility_id IN (${ids.map(() => "?").join(",")}) ORDER BY s.created_at, s.id, CASE WHEN r.facility_id = ? THEN 0 ELSE 1 END, r.facility_id`,
    )
    .all(...ids, facilityId) as (ResultDbRow & { search_name: string })[];
  const own = db.prepare(`SELECT review_status FROM facilities WHERE id = ?`).get(facilityId) as { review_status: string | null } | undefined;
  const seen = new Set<string>();
  const out: MatchReasonView[] = [];
  for (const r of rows) {
    if (seen.has(r.saved_search_id)) continue;
    seen.add(r.saved_search_id);
    const review = resultReview(r);
    if (r.facility_id !== facilityId) {
      if (review.status === "linked") review.status = carriedLinkedStatus(r.review_status, r.review_reasons_json, own?.review_status ?? null);
      review.reasons = withoutLinkReasons(review.reasons);
    }
    out.push({
      reviewStatus: review.status,
      reviewReasons: review.reasons,
      searchId: r.saved_search_id,
      searchName: r.search_name,
      referenceOrgName: r.ref_org_name,
      referenceBriefId: r.reference_brief_id,
      matchKind: r.match_kind,
      reason: r.match_reason,
      sharedWorkflow: r.shared_workflow,
      unconfirmed: parseJson<string[]>(r.unconfirmed_json, []),
      evidence: evidenceByIds(db, parseJson<string[]>(r.evidence_ids_json, [])) as EvidenceView[],
      provenance: r.provenance,
      createdAt: r.created_at,
      // The same fit sentence as the match row (eligible contexts only; a held or removed match states no fit).
      fit: review.status === "eligible" ? fitForResult(db, r, judge) : null,
    });
  }
  return out;
}
