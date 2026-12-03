/**
 * Domain vocabulary shared by server modules and the UI. Keep in sync with src/lib/db/migrations.ts.
 */

export type Provenance = "live" | "saved" | "fixture" | "import" | "manual" | "call" | "apollo";
export type EvidenceStatus = "published" | "rep_confirmed" | "call_confirmed" | "hypothesis";

export type FacilityType =
  | "production_plant"
  | "co_packer"
  | "distribution_center"
  | "fulfillment_center"
  | "brand_office"
  | "unconfirmed";

export const FACILITY_TYPE_LABEL: Record<FacilityType, string> = {
  production_plant: "Production plant",
  co_packer: "Co-packer",
  distribution_center: "Distribution center",
  fulfillment_center: "Fulfillment center",
  brand_office: "Brand office",
  unconfirmed: "Unconfirmed site",
};

export type TerritoryStatus = "inside" | "outside" | "unverified";
export type TerritoryMethod = "geocode" | "address" | "none";

export type TagKind = "product" | "pack_format" | "work_step" | "process";
/** ChemE-relevant process filters surfaced in the UI. */
export const PROCESS_FILTERS = ["blending", "mixing", "filling", "bottling", "canning", "bagging", "roasting", "brewing", "baking", "cooking", "slicing", "sealing"] as const;

export type CrmStatus = "customer" | "prospect" | "unknown";
export type PhoneKind = "direct" | "switchboard" | "corporate" | "toll_free" | "mobile" | "unknown";
/**
 * company_line: a general/company number with no site stated (footer, customer service, toll-free, directory
 * listing). Callable, but it does not establish that the rep will reach the plant floor. facility_switchboard is
 * reserved for a number printed with this site's street address on the operator's own page.
 */
export type RouteType = "direct_line" | "facility_switchboard" | "company_line" | "corporate_office" | "referral" | "email" | "web_form";
export const ROUTE_TYPE_LABEL: Record<RouteType, string> = {
  direct_line: "Direct business line",
  facility_switchboard: "Facility switchboard",
  company_line: "Company line",
  corporate_office: "Corporate office",
  referral: "Referral",
  email: "Email (fallback)",
  web_form: "Web contact form",
};
export type RoleCategory =
  | "packaging"
  | "plant_ops"
  | "engineering"
  | "warehouse"
  | "fulfillment"
  | "receptionist"
  | "executive"
  | "other";

export type RunKind = "company_research" | "discovery";
export type RunStatus =
  | "defined" // slot exists, never launched
  | "queued"
  | "running"
  | "succeeded" // live (or fixture) research completed
  | "partial" // completed with gaps (e.g. saved records searched, live web search pending)
  | "pending" // waiting on a live provider (no key) — saved research shown meanwhile
  | "blocked" // dependency brief has insufficient evidence
  | "failed" // provider/network error; retry available
  | "needs_selection"; // several sites matched; the rep must pick one
export type RunMode = "live" | "saved" | "fixture";

export type CallOutcome =
  | "no_answer"
  | "voicemail"
  | "wrong_number"
  | "gatekeeper"
  | "live_conversation"
  | "referral"
  | "callback_agreed"
  | "meeting_booked"
  | "disqualified";

export const CALL_OUTCOMES: { value: CallOutcome; label: string; reachedPerson: boolean }[] = [
  { value: "no_answer", label: "No answer", reachedPerson: false },
  { value: "voicemail", label: "Voicemail left", reachedPerson: false },
  { value: "wrong_number", label: "Wrong number", reachedPerson: false },
  { value: "gatekeeper", label: "Gatekeeper", reachedPerson: true },
  { value: "live_conversation", label: "Live conversation", reachedPerson: true },
  { value: "referral", label: "Referral", reachedPerson: true },
  { value: "callback_agreed", label: "Callback agreed", reachedPerson: true },
  { value: "meeting_booked", label: "Meeting booked", reachedPerson: true },
  { value: "disqualified", label: "Disqualified", reachedPerson: true },
];

export type LeadStatus = "new" | "attempted" | "engaged" | "meeting_booked" | "disqualified";
export type FollowUpKind = "callback" | "email" | "research" | "other";
/**
 * company_peer: same product family (and, for a service search, a shared work step) · workflow_comparison: a shared
 * work step at the site · product_comparison: comparable product only, no shared work step documented (never used
 * for service searches such as fulfillment/co-packing).
 */
export type MatchKind = "company_peer" | "workflow_comparison" | "product_comparison" | "existing_customer" | "possible_introduction";
export const MATCH_KIND_LABEL: Record<MatchKind, string> = {
  company_peer: "Company peer",
  workflow_comparison: "Workflow comparison",
  product_comparison: "Product comparison",
  existing_customer: "Existing Formic customer",
  possible_introduction: "Possible introduction",
};
export type FormicReferenceKind = "internal_customer" | "public_deployment" | "possible_introduction";
export type QueueBucket = "due_callback" | "warm" | "prospect";

/* ------------------------------------------------------------------ */
/* Credibility review (docs/audit/IMPLEMENTATION_PLAN.md)              */
/* ------------------------------------------------------------------ */

/** eligible: actionable · needs_review: identity/duplicate/evidence unresolved (kept, never counted or bulk-called) · linked: same site as a canonical facility. */
export type FacilityReviewStatus = "eligible" | "needs_review" | "linked";
/** unsupported: the match's only basis was rejected evidence or a dropped criterion (kept, hidden behind "Removed by validation"). */
export type ResultReviewStatus = "eligible" | "needs_review" | "linked" | "unsupported";
export type EvidenceAcceptance = "accepted" | "weak" | "rejected";
/** What the evidence supports: this physical site, the company in general, a dated (historical) record, or nothing verified. */
export type EvidenceScope = "site" | "company" | "historical" | "unverified";
export type ContactNameStatus = "ok" | "first_name_only" | "role_only" | "needs_review" | "rejected";
export type IdentityBasis =
  | "rep_confirmed"
  | "curated"
  | "single_listing"
  | "own_site"
  | "domain_org"
  | "page_text"
  | "named_with_address"
  | "unresolved";
export interface ReviewReason {
  code: string; // e.g. directory_or_map_page, possible_duplicate, site_unverified, weak_evidence_only, malformed_name
  text: string; // plain sentence for the rep
}

/* ------------------------------------------------------------------ */
/* Territory                                                           */
/* ------------------------------------------------------------------ */

export interface TerritoryZone {
  id: string; // e.g. "oakland-alameda-estuary"
  name: string; // "Oakland–Alameda estuary"
  /** Optional polygon as [lat, lng] pairs; used when a facility is geocoded. */
  polygon?: [number, number][];
  /** ZIP codes whose street addresses count as inside (address fallback). */
  zips: string[];
  /** Cities that appear in addresses in this zone (used with ZIP/street checks, never alone). */
  cities: string[];
  /** Verified neighborhood / district names (e.g. "Alameda Point", "Jack London Square"). */
  neighborhoods: string[];
  notes?: string;
}

export interface TerritoryConfig {
  id: string;
  name: string; // e.g. "North Shore waterfront"
  state: string; // "CA"
  zones: TerritoryZone[];
  /** Place names used to build discovery queries (e.g. "Oakland, CA", "Alameda Point"). */
  searchPlaces: string[];
}

export interface TerritoryCheck {
  status: TerritoryStatus;
  method: TerritoryMethod;
  zoneId: string | null;
  zoneName: string | null;
  evidence: string; // "Geocoded 37.79,-122.27 inside Oakland–Alameda estuary polygon" / "ZIP 94607 street address" / "Only a headquarters city is known — unverified"
}

/* ------------------------------------------------------------------ */
/* Research inputs and brief content                                   */
/* ------------------------------------------------------------------ */

export interface CompanyResearchInput {
  /**
   * Name or domain the rep entered — the company part only: a plant location typed into the name field ("Creative
   * Werks 1350 Munger Rd Bartlett IL") is split off by POST /api/research into the hints below, so it never becomes
   * part of the organization's name.
   */
  query: string;
  /**
   * Optional hints: the batch definition's README leads to verify, or the plant location the rep entered in Research
   * a company (locationSource "rep"). Leads steer the prompt, the queries and site selection; none is stored as a
   * fact on its own.
   */
  hints?: {
    expectedCity?: string; // "Reno"
    expectedState?: string; // "NV"
    /**
     * Street line of the plant the rep means ("1350 Munger Rd"), parsed from the location they entered. Site
     * selection prefers the candidate with the same house number and street before the city rule; a page that
     * names this street in the hinted city can add it as an unconfirmed lead site.
     */
    expectedStreet?: string;
    /** ZIP of the plant the rep means ("60103"), when they entered one. */
    expectedZip?: string;
    /**
     * Who named the expected location: "rep" when the rep entered it in Research a company (the selection reason
     * then says "Matched the location you entered: …"); absent for a batch definition's README lead ("Selected by
     * batch lead: …").
     */
    locationSource?: "rep";
    relatedNames?: string[]; // aliases / operator / parent leads, e.g. ["Dare Foods"], ["WP Logistics"], ["Vero Foods","Courage Production"]
    seedUrls?: string[]; // README source links to read first
    extraQueries?: string[];
    operatingQuestion?: string; // README question the rep can ask
    targetRoleHint?: string; // e.g. "Engineering lead named in the Nevada expansion filing"
    introductionLeads?: string[]; // e.g. ["Mariani"] — potential introductions to investigate
  };
  /** Facility chosen by the rep when several sites matched. */
  selectedFacilityId?: string;
}

export interface DiscoveryCriteria {
  /** Product categories that make a facility comparable, e.g. ["crackers","cookies","snacks","baked goods"]. */
  productTerms: string[];
  /** Work steps / pack formats to look for, e.g. ["bagging","cartoning","case packing"]. */
  workSteps: string[];
  /** Facility types of interest. */
  facilityTypes: FacilityType[];
  /** Plain-language description of what makes a facility worth investigating. */
  description: string;
  /** Organizations (ids + names + aliases + domains) excluded as self-matches. */
  excludeOrgIds: string[];
  excludeNames: string[];
  excludeDomains: string[];
  /** Operating facts from the reference brief the criteria were derived from (shown on the run). */
  derivedFrom: { briefId: string | null; facts: string[] };
}

export interface DiscoveryInput {
  /** Free text: industry, reference company, workflow, or a plain-language request. */
  query: string;
  kind: "industry" | "reference_company" | "workflow" | "plain" | "reference_brief";
  referenceBriefId?: string;
  referenceRunId?: string; // batch: the slot 1–3 run whose brief seeds this search
  territoryId?: string;
  /** Batch definitions may pre-state README criteria; derived criteria are merged with the brief's evidence. */
  criteriaHint?: Partial<Pick<DiscoveryCriteria, "productTerms" | "workSteps" | "facilityTypes" | "description">>;
  name?: string;
  /** Edit this search: the saved search this run revises (lineage only; the original stays). */
  editedFromSearchId?: string;
}

export interface CitedText {
  text: string;
  status: EvidenceStatus;
  evidenceIds: string[];
}

export interface BriefContent {
  headline: string; // one line: "Reno, NV cracker plant operated by …"
  site: {
    facilityId: string | null;
    whatHappensHere: CitedText; // production plant / co-packer / DC / brand office / unconfirmed + what's made
    facilityType: FacilityType;
    address: string | null;
    territoryLabel: string; // "Outside <territory> (Reno, NV) — named lookup"
  };
  companies: {
    brand: { orgId: string | null; name: string | null };
    operator: { orgId: string | null; name: string | null };
    parent: { orgId: string | null; name: string | null };
    relationshipNotes: CitedText[];
  };
  worthDiscussing: {
    tags: { kind: TagKind; value: string; status: EvidenceStatus }[];
    workSteps: CitedText[]; // e.g. "packaged crackers → shipping cases"
    openQuestions: string[]; // manual handling, volume, staffing remain questions until confirmed
  };
  whoKnowsTheWork: {
    targetRoles: string[]; // prioritized by facility type
    contacts: { contactId: string; label: string; status: EvidenceStatus }[];
    bestRoute: { routeId: string | null; summary: string; routeType: RouteType | null; sourceDate: string | null } | null;
    emailFallback: string | null;
  };
  talkTrack: {
    switchboardOpener: string;
    operatorOpener: string;
    followUps: string[]; // up to two
    voicemail: string;
    question: string; // the one question the rep can ask
    /** false when the physical site is unresolved (no street address, unverified type or identity under review). */
    siteVerified?: boolean;
    /** Asked first when the site is unresolved: who operates the location and what work happens there. */
    verifyQuestion?: string | null;
    /** PACKING_UNCONFIRMED when no site-confirmed packing step exists. */
    unconfirmedNote?: string | null;
  };
  formic: {
    internalCustomers: { referenceId: string; title: string; note: string }[]; // rep use only
    publicDeployments: { referenceId: string; title: string; url: string | null; task: string | null; limits: string | null }[];
    possibleIntroductions: { referenceId: string; title: string; basis: string; note: string }[];
  };
  peers: { facilityId: string; name: string; kind: MatchKind; reason: string }[];
  strongestEvidence: CitedText | null;
  keyUnknown: string;
  nextStep: string; // plausible next step
}

/* ------------------------------------------------------------------ */
/* Handoff                                                             */
/* ------------------------------------------------------------------ */

/** Editable Salesforce-ready summary. Unknown fields stay "" (blank), never guessed. */
export interface HandoffFields {
  accountName: string;
  siteName: string;
  siteAddress: string;
  siteCity: string;
  siteState: string;
  siteZip: string;
  website: string;
  contactName: string;
  contactTitle: string;
  contactPhone: string;
  contactEmail: string;
  meetingStart: string; // local "YYYY-MM-DDTHH:mm"
  meetingTimeZone: string; // IANA
  territoryRep: string;
  automationInterest: string;
  confirmedLines: string;
  confirmedShifts: string;
  confirmedStaffing: string;
  painPoints: string;
  obstacles: string;
  notes: string;
  leadSource: string; // e.g. "SDR outbound — Formic SDR Workbench"
  sdrOwner: string;
  /** Agreed next step, from the meeting notes. Separate from automationInterest (decision 12). Optional so old drafts parse; normalizeFields fills "". */
  nextStep?: string;
  /** "Not confirmed on a call: …" — research claims with scope and year, minus anything rep- or call-confirmed. */
  researchToVerify?: string;
}

export const HANDOFF_FIELD_LABELS: Record<keyof HandoffFields, string> = {
  accountName: "Account name",
  siteName: "Site name",
  siteAddress: "Site street address",
  siteCity: "Site city",
  siteState: "Site state",
  siteZip: "Site ZIP",
  website: "Website",
  contactName: "Contact name",
  contactTitle: "Contact title",
  contactPhone: "Contact phone",
  contactEmail: "Contact email",
  meetingStart: "Meeting start (local)",
  meetingTimeZone: "Meeting time zone",
  territoryRep: "Territory rep",
  automationInterest: "Automation interest",
  confirmedLines: "Confirmed lines",
  confirmedShifts: "Confirmed shifts",
  confirmedStaffing: "Confirmed staffing",
  painPoints: "Pain points",
  obstacles: "Obstacles",
  notes: "Notes",
  leadSource: "Lead source",
  sdrOwner: "SDR owner",
  nextStep: "Agreed next step",
  researchToVerify: "Unverified from research",
};

/** Campaign name limit, shared by client and server (decision 3). campaigns.ts re-exports it. */
export const CAMPAIGN_NAME_MAX = 80;

// <wave1:BE-CONTENT>
// </wave1:BE-CONTENT>

// <wave1:BE-PLUMBING>
// </wave1:BE-PLUMBING>
