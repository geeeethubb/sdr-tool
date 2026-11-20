/**
 * TEST DATA for the Research and East Bay Matches render tests (not a test file). Shapes follow the "observed"
 * fixture (docs/audit/analysis/U3-fixture.md): a genuine operator page, a directory page held for review, a
 * same-site duplicate linked to its canonical record, a product-only comparison, and a match removed by
 * validation. Every name is marked (Fixture); numbers are 555-01xx. Nothing here touches ./data.
 */
import type { FacilityCard, SavedSearchView, SearchResultView, SourceView } from "../src/lib/api-types";
import type { DiscoveryCriteria } from "../src/lib/types";

export const NOW = new Date("2026-11-19T17:00:00.000Z");

export function source(over: Partial<SourceView> = {}): SourceView {
  return {
    id: "src_1",
    url: "https://bayline-snack-works.fixture.example/about",
    title: "About — Bayline Snack Works (Fixture)",
    domain: "bayline-snack-works.fixture.example",
    provider: "fixture",
    provenance: "fixture",
    publishedAt: null,
    retrievedAt: "2026-11-18T17:00:00.000Z",
    ...over,
  };
}

export function card(over: Partial<FacilityCard> = {}): FacilityCard {
  return {
    id: "fac_bayline",
    name: "Bayline Snack Works (Fixture) — Oakland site",
    operatorName: "Bayline Foods (Fixture)",
    brandName: null,
    addressLine: "1200 Embarcadero",
    city: "Oakland",
    state: "CA",
    zip: "94606",
    facilityType: "production_plant",
    territoryStatus: "inside",
    provenance: "fixture",
    isDemo: false,
    crmStatus: "unknown",
    accountOwner: null,
    dnc: false,
    leadStatus: "new",
    bestPhone: { id: "ph_1", e164: "+15105550142", display: "(510) 555-0142", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
    callable: true,
    ...over,
  };
}

export function result(over: Partial<SearchResultView> = {}, fac: Partial<FacilityCard> = {}): SearchResultView {
  const facility = card(fac);
  return {
    id: `res_${facility.id}`,
    rank: 1,
    facility,
    matchKind: "company_peer",
    matchReason:
      "Like Mary’s Gone Crackers, it bakes crackers and packs bags into shipping cases by hand at this site (bayline-snack-works.fixture.example, Nov 18, 2026). Volume is unknown.",
    sharedWorkflow: "Hand case packing",
    referenceOrgName: "Mary’s Gone Crackers",
    referenceBriefId: "brf_1",
    evidence: [],
    unconfirmed: ["case erecting"],
    nextAction: "Facility switchboard · fixture Nov 18, 2026 — ask for the packaging manager",
    provenance: "fixture",
    alsoIn: [],
    campaignIds: [],
    addressClaim: { text: "1200 Embarcadero, Oakland, CA 94606", status: "published", quote: "Visit us at 1200 Embarcadero, Oakland", source: source() },
    whatHappens: {
      text: "Cracker baking, bagging and hand case packing",
      status: "published",
      quote: "We bake crackers, bag them and pack cases by hand",
      source: source({ id: "src_2", url: "https://bayline-snack-works.fixture.example/plant" }),
      scope: "site",
    },
    askFor: "Packaging manager",
    openingQuestion: "How do bagged crackers get into shipping cases today — mostly by hand?",
    ...over,
  };
}

/** Eligible company peer with the new review fields (short reason, best route). */
export const BAYLINE = result({
  reviewStatus: "eligible",
  shortReason: "Bakes crackers and packs bags into cases by hand at this site",
  // `dates` is what discovery.bestRouteOf sends beside the API fields: the route dates in the evidence-chip words.
  bestRoute: Object.assign(
    { routeType: "company_line" as const, label: "Main office", phoneDisplay: "(510) 555-0142", basis: "published", sourceDate: "2026-11-18" },
    { dates: "Page date unknown · Retrieved Nov 18, 2026" },
  ),
});

/** Eligible product comparison (comparable product, no shared work step), canonical for a linked record. */
export const COCOA = result(
  {
    id: "res_cocoa",
    matchKind: "product_comparison",
    sharedWorkflow: null,
    matchReason: "Makes chocolate; no shared work step documented.",
    shortReason: "Makes chocolate; no shared work step documented",
    reviewStatus: "eligible",
    bestRoute: { routeType: "company_line", label: "Customer service", phoneDisplay: "(844) 555-0170", basis: "published", sourceDate: "2026-11-18" },
    whatHappens: {
      text: "Chocolate production",
      status: "published",
      quote: "We make chocolate in Berkeley",
      source: source({ id: "src_c", url: "https://cocoa-works.fixture.example/factory", domain: "cocoa-works.fixture.example", publishedAt: "2022-09-20" }),
      scope: "historical",
    },
    askFor: "Operations manager",
  },
  {
    id: "fac_cocoa",
    name: "Cocoa Works (Fixture) — Berkeley site",
    operatorName: "Cocoa Works (Fixture)",
    city: "Berkeley",
    addressLine: "3100 San Pablo Avenue, Suite 170",
    reviewStatus: "eligible",
    territoryZone: "Berkeley waterfront",
    bestPhone: { id: "ph_c", e164: "+18445550170", display: "(844) 555-0170", extension: null, kind: "toll_free", status: "active", sourceDate: "2026-11-18" },
  },
);

/** Same physical site as Cocoa Works: shown on Cocoa Works' row, not as a second prospect. */
export const CONNECT = result(
  { id: "res_connect", matchKind: "workflow_comparison", reviewStatus: "linked", shortReason: "Page about the same factory" },
  { id: "fac_connect", name: "Connect (Fixture) — Berkeley site", operatorName: null, city: "Berkeley", reviewStatus: "linked", linkedTo: { facilityId: "fac_cocoa", name: "Cocoa Works (Fixture) — Berkeley site" }, callable: false, bestPhone: null },
);

/** A directory page held for review: identity unresolved. */
export const DIRECTORY = result(
  {
    id: "res_dir",
    reviewStatus: "needs_review",
    reviewReasons: [{ code: "directory_or_map_page", text: "A directory page lists several businesses; the named operator at this address is not resolved." }],
    shortReason: "Category heading mentions baking",
    whatHappens: {
      text: "Wholesale bakeries listed",
      status: "published",
      quote: "Best 30 Wholesale Bakeries in Oakland",
      source: source({ id: "src_d", url: "https://directory.fixture.example/oakland-ca/wholesale-bakeries", domain: "directory.fixture.example" }),
    },
  },
  {
    id: "fac_dir",
    name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews (Fixture)",
    operatorName: null,
    reviewStatus: "needs_review",
    callable: false,
    bestPhone: { id: "ph_d", e164: "+15105550155", display: "(510) 555-0155", extension: null, kind: "unknown", status: "active", sourceDate: "2026-11-18" },
  },
);

/** Removed by validation: its only basis was a rejected excerpt. */
export const REMOVED = result(
  {
    id: "res_removed",
    reviewStatus: "unsupported",
    reviewReasons: [{ code: "weak_evidence_only", text: "“Seafood” came from an allergen list, not from work at this site." }],
  },
  { id: "fac_removed", name: "Harborline Seafood (Fixture) — Oakland site", reviewStatus: "eligible" },
);

const criteria: DiscoveryCriteria = {
  description: "Snack and bakery plants packing bags into cases",
  productTerms: ["crackers", "snacks"],
  workSteps: ["bagging", "case packing"],
  facilityTypes: ["production_plant"],
  excludeOrgIds: [],
  excludeNames: ["Mary’s Gone Crackers"],
  excludeDomains: [],
  derivedFrom: { briefId: "brf_1", facts: ["Produces crackers (published, this site, Nevada filing)", "Packs bags into shipping cases (published, company-wide)"] },
};

export function search(over: Partial<SavedSearchView> = {}): SavedSearchView {
  return {
    id: "ss_snack",
    runId: "run_4",
    name: "East Bay snack & bakery plants like Mary’s (Fixture)",
    queryText: "East Bay snack plants packing into bags, cartons or cases · from brief: crackers, baking",
    inputKind: "reference_brief",
    referenceBriefId: "brf_1",
    referenceOrgName: "Mary’s Gone Crackers",
    status: "succeeded",
    provenance: "fixture",
    isDemo: false,
    resultCount: 5,
    searchedSummary: "Searched Oakland, Alameda, Emeryville and Berkeley",
    executedAt: "2026-11-18T17:00:00.000Z",
    createdAt: "2026-11-18T17:00:00.000Z",
    territoryName: "East Bay waterfront",
    eligibleCount: 2,
    reviewCount: 1,
    removedCount: 1,
    callableCount: 2,
    criteria,
    territory: null,
    run: null,
    results: [BAYLINE, DIRECTORY, COCOA, CONNECT, REMOVED],
    ...over,
  };
}

/* ------------------------------------------------------------------ */
/* Pilot pass rows (docs/pilot/IMPLEMENTATION_PLAN.md UR6, UR7; R shared need 11). Invented names only.          */
/* ------------------------------------------------------------------ */

/**
 * Eligible bakery whose packing step is unconfirmed: the server's fit line carries the document year and the packing
 * caveat; the opening question comes from the guarded shared path (it never presupposes bagging).
 */
export const HEARTH = result(
  {
    id: "res_hearth",
    reviewStatus: "eligible",
    sharedWorkflow: "Baking and mixing on site",
    shortReason: "Ridge Hearth makes bread and its packing uses baking and mixing on site",
    unconfirmed: ["bagging", "case packing"],
    fit: { text: "Baking and mixing documented here in 2022.", year: 2022, scope: "historical", evidenceIds: ["ev_h1"], caveat: "Packing method unconfirmed" },
    routeLine: "Company line · Ask for the production or packing manager",
    askFor: "Production / packing manager",
    askForKind: "role",
    openingQuestion: "How do finished loaves get packed for wholesale orders today?",
    bestRoute: { routeType: "company_line", label: "Company number (site footer)", phoneDisplay: "(510) 555-0131", basis: "published", sourceDate: "2026-11-18", dates: "Page date unknown · Retrieved Nov 18, 2026", datedAt: null },
    campaigns: [{ id: "cmp_harbor", name: "Harbor pilot (Fixture)" }],
    campaignIds: ["cmp_harbor"],
  },
  {
    id: "fac_hearth",
    name: "Ridge Hearth Bakery (Fixture) — Harbor Point bakery",
    operatorName: "Ridge Hearth Bakery (Fixture)",
    city: "Alameda",
    addressLine: "1700 Harbor Point Way",
    territoryZone: "Harbor Point",
    reviewStatus: "eligible",
    bestPhone: { id: "ph_h", e164: "+15105550131", display: "(510) 555-0131", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
  },
);

/** Product comparison with an old number: the route shows its age beside it ("Number dated 2021"). */
export const CACAO = result(
  {
    id: "res_cacao",
    matchKind: "product_comparison",
    reviewStatus: "eligible",
    sharedWorkflow: null,
    matchReason: "Makes chocolate; no shared work step documented.",
    shortReason: "Makes chocolate; no shared work step documented",
    unconfirmed: [],
    fit: { text: "Chocolate documented here in 2025; no shared work step documented.", year: 2025, scope: "site", evidenceIds: ["ev_c1"], caveat: null },
    routeLine: "Company line · Ask for the operations manager",
    askFor: "Operations manager",
    askForKind: "role",
    bestRoute: { routeType: "company_line", label: "Main line", phoneDisplay: "(510) 555-0177", basis: "published", sourceDate: "2021-03-02", dates: "Dated Mar 2, 2021 · Retrieved Nov 18, 2026", datedAt: "2021-03-02" },
  },
  {
    id: "fac_cacao",
    name: "Cacao Point Makers (Fixture) — Harbor Point factory",
    operatorName: "Cacao Point Makers (Fixture)",
    city: "Alameda",
    territoryZone: "Harbor Point",
    reviewStatus: "eligible",
    bestPhone: { id: "ph_cp", e164: "+15105550177", display: "(510) 555-0177", extension: null, kind: "switchboard", status: "active", sourceDate: "2021-03-02" },
  },
);

/** Eligible, no phone route yet: the route cell says "Needs a number" and who to ask for. */
export const NO_PHONE = result(
  {
    id: "res_nophone",
    reviewStatus: "eligible",
    shortReason: "Packs granola into bags and shipping cases at this site",
    routeLine: "Ask for the production or packing manager",
    askFor: "Production / packing manager",
    askForKind: "role",
    nextAction: "Find a phone route — granola-yard.fixture.example contact page",
    bestRoute: null,
  },
  { id: "fac_nophone", name: "Granola Yard (Fixture) — Emeryville plant", city: "Emeryville", bestPhone: null, callable: false, reviewStatus: "eligible" },
);

/** An eligible row whose evidence is a saved public record, listed in a live search (its provenance line shows). */
export const SAVED_ROW = result(
  {
    id: "res_saved",
    reviewStatus: "eligible",
    provenance: "saved",
    shortReason: "Roasts coffee and bags it for wholesale at this site",
    evidence: [
      {
        id: "ev_s1",
        field: "work_step",
        claim: "Bagging",
        value: "bagging",
        status: "published",
        quote: "We roast and bag coffee for wholesale",
        observedAt: "2026-11-18",
        retrievedAt: null,
        provenance: "saved",
        source: source({ id: "src_s", url: "https://bay-roast.fixture.example/about", domain: "bay-roast.fixture.example", retrievedAt: "2026-11-18T17:00:00.000Z" }),
      },
    ],
  },
  { id: "fac_saved", name: "Bay Roast Works (Fixture) — Oakland roastery", provenance: "saved", reviewStatus: "eligible" },
);

/** A named business held on weak evidence: its missing fact and a yes/no question come first. */
export const WEAK_HOLD = result(
  {
    id: "res_weak_hold",
    reviewStatus: "needs_review",
    reviewReasons: [{ code: "weak_evidence_only", text: "The match rests only on weak evidence: “sausages” appears only in a menu link." }],
    heldGroup: "named",
    missingFact: "Evidence that sausages are made here",
    verifyQuestion: "Do you make sausages at the Oakland site?",
  },
  { id: "fac_weak_hold", name: "Harbor Sausage Co. (Fixture) — Oakland site", reviewStatus: "needs_review", callable: false },
);

/** A map page held for identity, no suggested name: headlined by street and city, never the page title. */
export const MAP_HOLD = result(
  {
    id: "res_map",
    reviewStatus: "needs_review",
    reviewReasons: [{ code: "directory_or_map_page", text: "A map page lists several businesses; no operator is named at this address." }],
    heldGroup: "needs_business_name",
    missingFact: "Business name at 221 7th St, Oakland",
    verifyQuestion: "Who operates the site at 221 7th St in Oakland, and what work happens there?",
    identitySource: { url: "https://maps.fixture.example/oakland/snack-makers", title: "Snack makers near Oakland — Map", domain: "maps.fixture.example" },
  },
  { id: "fac_map", name: "Snack makers near Oakland — Map (Fixture)", operatorName: null, addressLine: "221 7th St", city: "Oakland", reviewStatus: "needs_review", callable: false },
);

/** A directory hold with a suggested name: the name is asked about, never headlined. */
export const LISTING_HOLD = result(
  {
    id: "res_listing",
    reviewStatus: "needs_review",
    reviewReasons: [{ code: "directory_or_map_page", text: "A directory page lists several businesses; the named operator at this address is not resolved." }],
    heldGroup: "needs_business_name",
    verifyQuestion: "Is this Fortune Snacks (Fixture) at 530 Water St in Oakland?",
    identitySource: { url: "https://directory.fixture.example/oakland/snacks", title: "Best 20 Snack Makers in Oakland", domain: "directory.fixture.example" },
  },
  { id: "fac_listing", name: "Best 20 Snack Makers in Oakland (Fixture)", operatorName: null, addressLine: null, city: "Oakland", reviewStatus: "needs_review", callable: false },
);

/** A finished search with nothing eligible or held: one row removed by validation, editable (Edit this search). */
export function zeroSearch(over: Partial<SavedSearchView> = {}): SavedSearchView {
  return search({
    id: "ss_zero",
    name: "Harbor fulfillment plants (Fixture)",
    referenceBriefId: "brf_2",
    referenceOrgName: "Pantry Partners (Fixture)",
    results: [REMOVED],
    resultCount: 1,
    eligibleCount: 0,
    reviewCount: 0,
    removedCount: 1,
    callableCount: 0,
    editDraft: {
      query: "Fulfillment centers kitting variety packs",
      kind: "reference_brief",
      referenceBriefId: "brf_2",
      referenceOrgName: "Pantry Partners (Fixture)",
      name: "Harbor fulfillment plants (Fixture)",
      territoryId: "terr_harbor",
      territoryName: "Harbor District",
    },
    ...over,
  });
}
