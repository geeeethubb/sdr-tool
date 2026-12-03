/**
 * HTTP contract between route handlers (src/app/api/**) and the UI (src/components/**, src/app/**).
 * Every route returns JSON `T` on success or `ApiError` with a non-2xx status.
 * Route table: docs/ARCHITECTURE.md.
 */
import type {
  BriefContent,
  CallOutcome,
  CompanyResearchInput,
  CrmStatus,
  DiscoveryCriteria,
  DiscoveryInput,
  EvidenceStatus,
  FacilityType,
  FollowUpKind,
  FormicReferenceKind,
  HandoffFields,
  LeadStatus,
  MatchKind,
  PhoneKind,
  Provenance,
  QueueBucket,
  RoleCategory,
  RouteType,
  RunKind,
  RunMode,
  RunStatus,
  TagKind,
  TerritoryConfig,
  TerritoryMethod,
  TerritoryStatus,
  ContactNameStatus,
  EvidenceAcceptance,
  EvidenceScope,
  FacilityReviewStatus,
  IdentityBasis,
  ResultReviewStatus,
  ReviewReason,
} from "./types";

export interface ApiError {
  error: string; // human-readable
  code?: string; // machine code, e.g. "not_found", "validation", "provider_missing"
  details?: unknown;
}

/* ------------------------------------------------------------------ */
/* Providers / workspace                                               */
/* ------------------------------------------------------------------ */

export interface ProviderStatus {
  /**
   * Live research: Claude Messages API with hosted web search (`claude`), the labeled fixture corpus, or none.
   * `missing` names the env var to set ("ANTHROPIC_API_KEY"). `lastSetupError` is the most recent setup problem a run
   * hit with a configured key (rejected key, web search disabled, unknown model), cleared by the next successful run.
   */
  search: {
    provider: "claude" | "fixture" | "none";
    configured: boolean;
    label: string;
    missing?: string;
    model?: string | null;
    lastSetupError?: { message: string; at: string } | null;
  };
  apollo: { configured: boolean; missing?: string };
  geocoder: { provider: "census" | "none"; configured: boolean };
  sdrName: string;
  callbackNumber: string | null;
  /**
   * Where the app runs, so setup text names the right place (src/lib/hosting.ts): "vercel" on a Vercel deployment;
   * absent locally (".env.local, then restart the app"). A name only, never an environment value.
   */
  hosting?: "vercel" | "local";
}

/** GET /api/workspace */
export interface WorkspaceView {
  providers: ProviderStatus;
  batch: BatchView;
  counts: {
    facilities: number;
    callableFacilities: number;
    campaigns: number;
    openFollowUps: number;
    dueFollowUps: number;
    callAttempts: number;
  };
  /** true until the first batch has been launched — UI shows "Run first research batch". */
  freshWorkspace: boolean;
  /** Active territory, so screens bind copy to it without another request. */
  territory?: { id: string; name: string; zoneCount: number } | null;
}

/* ------------------------------------------------------------------ */
/* Runs, batch                                                         */
/* ------------------------------------------------------------------ */

export interface SourceView {
  id: string;
  url: string;
  title: string | null;
  domain: string | null;
  provider: string;
  provenance: Provenance;
  publishedAt: string | null;
  retrievedAt: string;
  /** Readable publisher for claim attributions, from publisherOf() (src/lib/client/sources.ts). */
  publisher?: string | null;
}

export interface EvidenceView {
  id: string;
  field: string;
  claim: string;
  value: string | null;
  status: EvidenceStatus;
  quote: string | null;
  observedAt: string;
  /** When this claim's quote was retrieved (live research); null for saved/imported evidence → use the source's date. */
  retrievedAt: string | null;
  provenance: Provenance;
  source: SourceView | null;
  /** Credibility review: accepted evidence can support claims and matches; weak is shown but never decides a match; rejected is kept for audit and never shown as support. Absent = not yet validated. */
  acceptance?: EvidenceAcceptance | null;
  acceptanceReason?: string | null;
  /** What this claim supports: this site, the company in general, a dated record (historical), or unverified. */
  scope?: EvidenceScope | null;
  /** "research_note" = a stored research question or other non-quoted note (field "question"). Never shown as a source excerpt. Absent = "claim". */
  kind?: "claim" | "research_note";
}

export interface RunView {
  id: string;
  batchId: string | null;
  slot: number | null;
  kind: RunKind;
  label: string;
  input: CompanyResearchInput | DiscoveryInput;
  dependsOnRunId: string | null;
  status: RunStatus;
  statusReason: string | null;
  mode: RunMode | null;
  provider: string | null;
  queries: string[];
  criteria: DiscoveryCriteria | null;
  referenceBriefId: string | null;
  outputBriefId: string | null;
  savedSearchId: string | null;
  resultCount: number | null; // discovery: stored result count
  attemptCount: number;
  lastError: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  /** Saved research is available to show while live work is pending/failed. */
  hasSavedOutput: boolean;
  canRetry: boolean;
  /** Discovery: distinct eligible / needs-review facilities after credibility review (null until computed). */
  eligibleCount?: number | null;
  reviewCount?: number | null;
}

export interface RunDetail extends RunView {
  attempts: { attemptNo: number; status: RunStatus; provider: string | null; queries: string[]; error: string | null; startedAt: string; finishedAt: string | null }[];
  sources: (SourceView & { role: string; query: string | null; rank: number | null })[];
}

/** GET /api/batch, POST /api/batch/launch */
export interface BatchView {
  id: string;
  name: string;
  status: "defined" | "running" | "completed" | "attention";
  launchedAt: string | null;
  finishedAt: string | null;
  runs: RunView[]; // ordered by slot 1..6
}

/** POST /api/runs/[id]/retry -> RunView (202 while running) */

/**
 * GET /api/runs -> the rep's own "Research a company" runs (no batch) that have no brief yet or are queued, running,
 * pending or failed: newest first, at most 10, from the last 14 days (src/lib/batch/views.ts ownRunsView). Research
 * home lists them at the top of Your research so a run left while it was going is findable on return.
 */
export type OwnRunsView = RunView[];

/* ------------------------------------------------------------------ */
/* Research & briefs                                                   */
/* ------------------------------------------------------------------ */

/** POST /api/research */
export interface ResearchRequest {
  query: string; // company name or domain
  /**
   * Optional plant location the rep means ("Bartlett, IL", "1350 Munger Rd, Bartlett, IL 60103"; squished, at most
   * 200 characters). Becomes the run's location hints; omitted or empty keeps the name-only research.
   */
  location?: string | null;
}
export interface StartedRun {
  runId: string;
  status: RunStatus;
}

export interface BriefSummary {
  id: string;
  runId: string | null;
  query: string;
  orgName: string | null;
  facilityId: string | null;
  facilityName: string | null;
  city: string | null;
  state: string | null;
  territoryStatus: TerritoryStatus | null;
  status: "draft" | "needs_site_selection" | "ready" | "saved_only";
  provenance: Provenance;
  asOf: string;
  headline: string;
  updatedAt: string;
}

/** GET /api/briefs -> BriefSummary[]; GET /api/briefs/[id] -> BriefView */
export interface BriefView extends BriefSummary {
  content: BriefContent;
  candidates: FacilityCard[]; // when status = needs_site_selection
  evidence: EvidenceView[]; // all claims backing the brief, newest first
  run: RunView | null;
  /**
   * Saved searches derived from this brief (discovery). eligibleCount / reviewCount: distinct canonical facilities
   * after the credibility review (null = not reviewed yet; resultCount is the raw row count).
   */
  derivedSearches: BriefDerivedSearch[];
  /** reference: site not inside the territory AND the brief seeds ≥1 saved search; local_target: inside; needs_site: status needs_site_selection. */
  role?: "reference" | "local_target" | "needs_site";
  /** buildCallPrep(db, brief.facilityId, {now}) — the same strings as the facility page and Calls (decision 6). Rendered
   *  by CallPrepBlock in "Contact the reference company" (reference) and the call-prep-first layout (local target).
   *  The stored content_json.talkTrack is the fallback only when this is absent. Null when the brief has no facility. */
  callPrep?: CallPrepView | null;
}

/** POST /api/briefs/[id]/select-site */
export interface SelectSiteRequest {
  facilityId: string;
}

/* ------------------------------------------------------------------ */
/* Facilities, contacts, routes                                        */
/* ------------------------------------------------------------------ */

export interface PhoneView {
  id: string;
  e164: string;
  display: string;
  extension: string | null;
  kind: PhoneKind;
  status: "active" | "disconnected";
  sourceDate: string | null;
}

export interface RouteView {
  id: string;
  facilityId: string;
  contactId: string | null;
  routeType: RouteType;
  label: string | null;
  phone: PhoneView | null;
  email: string | null;
  webUrl: string | null;
  status: "active" | "retired";
  retiredReason: string | null;
  retiredAt: string | null;
  provenance: Provenance;
  sourceDate: string | null;
  sourceUrl: string | null;
  /** callable = active route + active phone + account not DNC */
  callable: boolean;
  /** Set when the credibility review re-typed the route (e.g. a footer number → company_line); the original stays visible. */
  routeTypeOriginal?: RouteType | null;
  routeTypeReason?: string | null;
  /** Origin of the route, separate from its type: published (documented source) · rep_confirmed · call_confirmed · import · apollo. */
  basis?: "published" | "rep_confirmed" | "call_confirmed" | "import" | "apollo" | null;
}

export interface ContactView {
  id: string;
  facilityId: string | null;
  fullName: string | null;
  title: string | null;
  targetRole: string | null;
  roleCategory: RoleCategory;
  status: "active" | "left_company" | "retired";
  provenance: Provenance;
  email: string | null;
  referredBy: string | null; // display text of who referred the rep
  routes: RouteView[];
  evidenceStatus: EvidenceStatus | null;
  /** ok · first_name_only · role_only (no name published) · needs_review (malformed; never recommended until confirmed) · rejected (not a person). */
  nameStatus?: ContactNameStatus | null;
  suggestedName?: string | null;
  nameReviewReason?: string | null;
}

export interface FacilityCard {
  id: string;
  name: string;
  operatorName: string | null;
  brandName: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  facilityType: FacilityType;
  territoryStatus: TerritoryStatus;
  provenance: Provenance;
  isDemo: boolean;
  crmStatus: CrmStatus;
  accountOwner: string | null;
  dnc: boolean;
  leadStatus: LeadStatus;
  bestPhone: PhoneView | null;
  callable: boolean;
  /** Credibility review. Absent = eligible. needs_review facilities are never counted as eligible/callable or bulk-added. */
  reviewStatus?: FacilityReviewStatus;
  reviewReasons?: ReviewReason[];
  /** The stored page-derived name when `name` shows a resolved display name. */
  originalName?: string | null;
  /** Same physical site as this canonical facility (both evidence trails are kept). */
  linkedTo?: { facilityId: string; name: string } | null;
  identityBasis?: IdentityBasis | null;
  /** Territory zone name when inside the territory. */
  territoryZone?: string | null;
}

export interface MatchReasonView {
  searchId: string;
  searchName: string;
  referenceOrgName: string | null;
  referenceBriefId: string | null;
  matchKind: MatchKind;
  reason: string;
  sharedWorkflow: string | null;
  unconfirmed: string[];
  evidence: EvidenceView[];
  provenance: Provenance;
  createdAt: string;
  reviewStatus?: ResultReviewStatus;
  reviewReasons?: ReviewReason[];
  fit?: FitLine | null;
}

export interface ActivityView {
  id: string;
  occurredAt: string;
  facilityId: string;
  facilityName: string;
  campaignId: string | null;
  campaignName: string | null;
  contactLabel: string | null;
  dialedNumber: string | null;
  outcome: CallOutcome;
  answeredBy: string | null;
  notes: string | null;
  learned: string | null;
  wrongPerson: boolean;
  numberDisconnected: boolean;
  referral: { askFor: string; referrer: string | null; reason: string | null; referredContactId: string } | null;
  followUp: FollowUpView | null;
  handoffId: string | null;
}

export interface FollowUpView {
  id: string;
  facilityId: string;
  facilityName: string;
  contactId: string | null;
  contactLabel: string | null;
  kind: FollowUpKind;
  dueAt: string; // UTC ISO
  dueTimezone: string;
  dueLocal: string;
  windowNote: string | null;
  owner: string;
  action: string;
  status: "open" | "done" | "cancelled";
  attempts: number;
  isDue: boolean;
  priorNotes: string | null; // notes of the activity that created it
  referrer: string | null;
  createdAt: string;
}

/** GET /api/facilities/[id] */
export interface FacilityDetail {
  facility: FacilityCard & {
    website: string | null;
    timezone: string;
    lat: number | null;
    lng: number | null;
    territory: { status: TerritoryStatus; method: TerritoryMethod; zone: string | null; evidence: string | null; checkedAt: string | null };
    facilityTypeStatus: EvidenceStatus;
    operatorOrgId: string | null;
    brandOrgId: string | null;
    parentOrgId: string | null;
    parentName: string | null;
    aliases: string[];
    dncReason: string | null;
    /** Derived, read-only: verified type AND (no type evidence OR some accepted type evidence) AND identity not unresolved. */
    typeConfirmed?: boolean;
    typeBasis?: "accepted" | "weak_only" | "identity_unresolved" | "rep" | null;
  };
  tags: { kind: TagKind; value: string; status: EvidenceStatus; acceptance?: EvidenceAcceptance | null }[];
  contacts: ContactView[];
  routes: RouteView[]; // facility-level routes (contact_id NULL) + all contact routes
  evidence: EvidenceView[];
  matchReasons: MatchReasonView[]; // one per saved search the facility appears in (overlaps keep separate reasons)
  briefs: BriefSummary[];
  campaigns: { id: string; name: string }[];
  history: ActivityView[]; // across all campaigns, newest first
  followUps: FollowUpView[];
  crm: { status: CrmStatus; owner: string | null; rows: { importRowId: string; tab: string; raw: Record<string, unknown> }[] };
  formicReferences: { id: string; kind: FormicReferenceKind; title: string; url: string | null; task: string | null; limits: string | null; basis: string; internalOnly: boolean }[];
  /** Credibility review detail: reasons, identity basis, duplicate links and the rep decisions recorded for this facility. */
  review?: {
    status: FacilityReviewStatus;
    reasons: ReviewReason[];
    identityBasis: IdentityBasis | null;
    originalName: string | null;
    suggestedName: string | null;
    links: { facilityId: string; name: string; relation: "same_site" | "possible_duplicate" | "distinct"; origin: "auto" | "rep"; isCanonical: boolean }[];
    decisions: { decision: string; decidedAt: string; note: string | null }[];
  };
  callPrep?: CallPrepView | null;
}

/** POST /api/facilities/[id]/contacts — add or correct a contact and/or route (manual, rep-confirmed). */
export interface UpsertContactRequest {
  contactId?: string; // existing contact to update
  fullName?: string | null;
  title?: string | null;
  targetRole?: string | null;
  roleCategory?: RoleCategory;
  phone?: string | null; // any format; normalized server-side
  phoneKind?: PhoneKind;
  routeType?: RouteType;
  email?: string | null;
  source?: "manual" | "rep_confirmed" | "call";
  note?: string;
}

/** PATCH /api/routes/[id] */
export interface UpdateRouteRequest {
  status: "active" | "retired";
  reason?: "wrong_person" | "disconnected" | "manual";
}

/** POST /api/organizations/[id]/dnc */
export interface DncRequest {
  dnc: boolean;
  reason?: string;
}

/** POST /api/dial — logs that the dialer was opened or number copied. Not a call attempt. */
export interface DialRequest {
  facilityId: string;
  routeId?: string | null;
  phoneId?: string | null;
  contactId?: string | null;
  method: "tel_link" | "copy";
}
export interface DialResponse {
  id: string;
  telUri: string | null;
}

/* ------------------------------------------------------------------ */
/* Discovery & saved searches                                          */
/* ------------------------------------------------------------------ */

/** POST /api/discover -> StartedRun */
export type DiscoverRequest = Pick<DiscoveryInput, "query" | "kind" | "referenceBriefId" | "name"> & {
  /** Edit this search: the saved search this run revises. Must exist (400 otherwise). Stored in the run input; the original is untouched. */
  editedFromSearchId?: string | null;
};

export interface SavedSearchSummary {
  id: string;
  runId: string | null;
  name: string;
  queryText: string;
  inputKind: string;
  referenceBriefId: string | null;
  referenceOrgName: string | null;
  status: "pending" | "succeeded" | "partial" | "failed";
  provenance: Provenance;
  isDemo: boolean;
  resultCount: number;
  searchedSummary: string | null;
  executedAt: string | null;
  createdAt: string;
  territoryName: string | null;
  /** Distinct facilities after credibility review (null until computed): eligible = actionable matches; review = held for review; removed = rows whose only basis failed validation (hidden behind "Removed by validation"). */
  eligibleCount?: number | null;
  reviewCount?: number | null;
  removedCount?: number | null;
  callableCount?: number | null;
  /** Set when this search was created through Edit this search. */
  editedFromSearchId?: string | null;
  editedFromName?: string | null;
}

export interface SearchResultView {
  id: string;
  rank: number;
  facility: FacilityCard;
  matchKind: MatchKind;
  matchReason: string;
  sharedWorkflow: string | null;
  referenceOrgName: string | null;
  referenceBriefId: string | null;
  evidence: EvidenceView[];
  unconfirmed: string[];
  nextAction: string | null; // contact route or next research action
  provenance: Provenance;
  /**
   * Other saved searches this facility also appears in (overlap), with that membership's review status (absent on
   * older payloads = eligible). A search that removed the facility by validation is not listed.
   */
  alsoIn: { searchId: string; searchName: string; reviewStatus?: ResultReviewStatus }[];
  campaignIds: string[];
  /** The facility's street address with the source that states it (null when no verified address evidence). */
  addressClaim: CitedClaim | null;
  /** What happens at the site, from the facility's own evidence, with its source. */
  whatHappens: CitedClaim | null;
  /** Who to ask for: a named contact with a title, else the target role. */
  askFor: string | null;
  /** One short opening question that frames the automation opportunity as a question. */
  openingQuestion: string | null;
  reviewStatus?: ResultReviewStatus;
  reviewReasons?: ReviewReason[];
  /** One specific clause for the collapsed row ("2022 city record lists a flow wrapper; manual packing unknown"). */
  shortReason?: string | null;
  /** Route and next step for the collapsed row. */
  bestRoute?: {
    routeType: RouteType;
    label: string;
    phoneDisplay: string | null;
    basis: string | null;
    sourceDate: string | null;
    /** The route's dates with their kind (already sent at runtime; now typed). */
    dates?: string | null;
    /** Document (page) date only, ISO. Drives routeAgeLabel(). */
    datedAt?: string | null;
  } | null;
  fit?: FitLine | null;
  /** Row form of the routing instruction: "Company line · Ask for the production or packing manager". */
  routeLine?: string | null;
  askForKind?: "contact" | "role" | null;
  /** Held rows only: directory/map/job/tagline sources group under SOURCES_NEEDING_NAME (by source kind, even with a suggested name). */
  heldGroup?: "named" | "needs_business_name" | null;
  /** Held rows only: the one fact that is missing, "Business name at <street>, <city>", "Evidence that sausages are made here". */
  missingFact?: string | null;
  /** Held rows only: the yes/no question to ask first. A suggested name is asked about, never asserted. */
  verifyQuestion?: string | null;
  /** Held identity rows: the page the record came from. */
  identitySource?: { url: string; title: string | null; domain: string | null } | null;
  /** Active campaigns this facility (canonical) is in, for "In {name}" links to /campaigns/{id}?f={id}. */
  campaigns?: { id: string; name: string }[];
}

/** A factual line shown to the rep with a clickable source and its retrieval date beside it. */
export interface CitedClaim {
  text: string;
  status: EvidenceStatus;
  /** Exact quote from the source that supports the line (untrusted text: render as text, never HTML). */
  quote: string | null;
  source: SourceView | null;
  scope?: EvidenceScope | null;
}

/** GET /api/searches -> SavedSearchSummary[]; GET /api/searches/[id] -> SavedSearchView */
export interface SavedSearchView extends SavedSearchSummary {
  /**
   * The criteria the review applies now: products, work steps and "From the brief" lines whose only support from the
   * reference failed validation are left out (listed in criteriaDropped). The stored criteria are kept for history.
   */
  criteria: DiscoveryCriteria;
  /** Criteria the review no longer uses, with the reason ("No longer used — the reference's evidence was rejected …"). */
  criteriaDropped?: { text: string; kind: "product" | "work_step" | "fact"; reason: string }[];
  territory: TerritoryConfig | null;
  run: RunView | null;
  results: SearchResultView[];
  /** Null for saved_records lists. */
  editDraft?: EditSearchDraft | null;
}

/* ------------------------------------------------------------------ */
/* Campaigns                                                           */
/* ------------------------------------------------------------------ */

export interface CampaignSummary {
  id: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  memberCount: number;
  callableCount: number;
  attemptCount: number;
  lastActivityAt: string | null; // latest saved outcome for any member facility in this campaign
  createdAt: string;
  updatedAt: string;
  /** Open follow-ups due now for this campaign's active members. */
  dueCallbackCount?: number;
}

export interface CampaignMemberView {
  id: string;
  position: number;
  facility: FacilityCard;
  addedFromSearch: { id: string; name: string } | null;
  addedAt: string;
  lastTouch: { at: string; outcome: CallOutcome } | null;
  openFollowUp: FollowUpView | null;
}

/** GET /api/campaigns/[id] */
export interface CampaignView extends CampaignSummary {
  members: CampaignMemberView[];
}

/** POST /api/campaigns */
export interface CreateCampaignRequest {
  name: string;
  description?: string;
  /** When present: create and add in one transaction (decision 3). */
  facilityIds?: string[];
  fromSearchId?: string | null;
  /** One per picker opening (crypto.randomUUID()). A repeat returns the first result; nothing is created twice. */
  requestKey?: string | null;
}

/** POST /api/campaigns/[id]/members — idempotent: selecting the same site twice adds it once. */
export interface AddMembersRequest {
  facilityIds: string[];
  fromSearchId?: string | null;
}
export interface AddMembersResponse {
  added: number;
  alreadyPresent: number;
  campaign: CampaignView;
  /** Facilities not added because they need review (add them deliberately after confirming the site). */
  held?: { facilityId: string; name: string; reason: string }[];
  /** Linked duplicates mapped to their canonical facility (selecting both adds one member). */
  mapped?: { fromFacilityId: string; toFacilityId: string }[];
  alreadyPresentFacilityIds?: string[];
  /** The plan that was applied (same shape as the preview). */
  plan?: AddPlan;
}

/** PATCH /api/campaigns/[id]/members — reorder or remove */
export interface UpdateMembersRequest {
  order?: string[]; // facility ids in desired order
  remove?: string[]; // facility ids
}

/* ------------------------------------------------------------------ */
/* Queue & calls                                                       */
/* ------------------------------------------------------------------ */

export interface QueueRoute {
  routeId: string;
  contactId: string | null;
  routeType: RouteType;
  label: string;
  phone: PhoneView | null;
  telUri: string | null;
  email: string | null;
  sourceDate: string | null;
  sourceUrl: string | null;
  provenance: Provenance;
  /**
   * The route's dates with their kind, in the evidence-chip words (brief.routeDateWords, same as
   * SearchResultView.bestRoute.dates): "Page date unknown · Retrieved Nov 18, 2026", "Dated Feb 27, 2024 · Retrieved
   * …", "Confirmed by rep Nov 20, 2026". Null when nothing is known; absent from older payloads. `sourceDate` alone
   * may be a retrieval date and is never shown as a publication date.
   */
  dates?: string | null;
}

export interface QueueItem {
  facilityId: string;
  bucket: QueueBucket;
  /** Short row label in the queue, e.g. "Callback · 10:00 AM PT", "Referral · ask for Dana", "Bakery · published line". */
  shortReason: string;
  /** One sentence explaining why this call is recommended now (shown in the brief). */
  reason: string;
  facilityName: string;
  operatorName: string | null;
  orgId: string | null;
  city: string | null;
  state: string | null;
  timezone: string;
  territoryStatus: TerritoryStatus;
  isDemo: boolean;
  provenance: Provenance;
  contact: { id: string | null; name: string | null; title: string | null; targetRole: string | null };
  route: QueueRoute | null; // best callable route
  fallbackRoute: QueueRoute | null; // next best (switchboard, corporate, email)
  opener: string;
  followUpQuestions: string[];
  voicemail: string | null;
  lastTouch: { at: string; outcome: CallOutcome; notes: string | null; campaignName: string | null } | null;
  dueFollowUp: FollowUpView | null;
  referral: { referrer: string | null; askFor: string; reason: string | null; at: string } | null;
  matchReasons: { searchName: string; reason: string }[];
  briefId: string | null;
  campaignIds: string[];
  crm: { status: CrmStatus; owner: string | null };
  blockState: "pending" | "skipped" | "done";
  /** For prospects: opener === callPrep.opener and followUpQuestions[0] === callPrep.question. Callbacks/referrals keep their personal opener. */
  callPrep?: CallPrepView | null;
}

export interface QueueView {
  block: { id: string; campaignId: string | null; campaignName: string | null; startedAt: string } | null;
  scope: { campaignId: string | null; campaignName: string | null };
  /** Ordered active queue (pending first in deterministic/manual order, then skipped). */
  items: QueueItem[];
  current: QueueItem | null;
  /** Kept out of the active queue, with counts and the useful remaining action. */
  excluded: {
    futureCallbacks: FollowUpView[];
    /** `dueCallback` is set when a callback is due for the facility but no working number is left (optional for older payloads). */
    needsContactRoute: { facilityId: string; facilityName: string; nextAction: string; dueCallback?: { dueAt: string; dueTimezone: string } | null }[];
    closed: number; // meeting booked / disqualified
    dnc: number;
    customers: { facilityId: string; facilityName: string; owner: string | null }[];
    /** Research-backed prospects held out of the queue until their site/identity is confirmed (due callbacks and referrals still surface). */
    needsReview?: { facilityId: string; facilityName: string; reason: string }[];
  };
  emptyAction: string | null; // e.g. "Research missing contact routes for 3 facilities" when no callable candidates
  generatedAt: string;
}

/** POST /api/queue/block {campaignId?} -> QueueView (starts or resumes the active block for that scope) */
export interface StartBlockRequest {
  campaignId?: string | null;
}
/** POST /api/queue/block/[id]/skip {facilityId, undo?} -> QueueView */
export interface SkipRequest {
  facilityId: string;
  undo?: boolean;
}
/** POST /api/queue/block/[id]/reorder {facilityIds} -> QueueView */
export interface ReorderRequest {
  facilityIds: string[];
}
/** POST /api/queue/block/[id]/end -> QueueView */

/** POST /api/calls — one save records the attempt plus any referral, follow-up, meeting and retirements. */
export interface SaveCallRequest {
  idempotencyKey: string; // client-generated UUID; retried saves return the original activity
  facilityId: string;
  campaignId?: string | null;
  callBlockId?: string | null;
  contactId?: string | null;
  routeId?: string | null;
  phoneId?: string | null;
  dialedNumber?: string | null;
  outcome: CallOutcome;
  answeredBy?: string | null;
  notes?: string | null;
  learned?: string | null;
  /** Number reaches a working line but not this contact: retire the contact–number pairing only. */
  wrongPerson?: boolean;
  /** Line confirmed disconnected: retire the number for everyone. Only valid with outcome wrong_number. */
  numberDisconnected?: boolean;
  referral?: {
    referrerName?: string | null; // e.g. "Maria" or blank
    referrerRole?: string | null; // e.g. "Receptionist"
    referrerContactId?: string | null;
    askForName?: string | null;
    askForTitle?: string | null; // role/title to ask for, e.g. "Fulfillment lead"
    askForPhone?: string | null; // direct line if given
    reason?: string | null;
  } | null;
  followUp?: {
    kind: FollowUpKind;
    dueLocal: string; // "YYYY-MM-DDTHH:mm" in `timezone`
    timezone: string; // IANA; defaults to facility time zone in the UI
    windowNote?: string | null; // "after 10"
    action: string;
    owner?: string | null;
    contact: "referred" | "current" | "none";
  } | null;
  meeting?: {
    startLocal: string;
    timezone: string;
    territoryRep?: string | null;
    automationInterest?: string | null;
    notes?: string | null;
  } | null;
  disqualifyReason?: string | null;
  doNotContact?: { reason?: string | null } | null; // account-level DNC
  completesFollowUpId?: string | null; // the due callback being worked
  occurredAt?: string | null; // defaults to now
}

export interface SaveCallResponse {
  activity: ActivityView;
  duplicate: boolean; // true when the idempotency key was already saved
  createdContactId: string | null;
  followUpId: string | null;
  handoffId: string | null;
  queue: QueueView; // refreshed queue for the same scope (so the UI can advance to the next call)
}

/** GET /api/followups?status=open|due|all -> FollowUpView[] */

/* ------------------------------------------------------------------ */
/* Handoffs                                                            */
/* ------------------------------------------------------------------ */

export interface HandoffView {
  id: string;
  activityId: string;
  facilityId: string;
  facilityName: string;
  status: "draft" | "reviewed" | "exported";
  fields: HandoffFields;
  /** Plain-text block for copy/paste into Salesforce. */
  copyText: string;
  createdAt: string;
  updatedAt: string;
}
/** GET /api/handoffs -> HandoffView[]; GET/PATCH /api/handoffs/[id]; GET /api/handoffs/[id]/csv; GET /api/handoffs/csv (all) */
export interface UpdateHandoffRequest {
  fields?: Partial<HandoffFields>;
  status?: "draft" | "reviewed" | "exported";
}

/* ------------------------------------------------------------------ */
/* Metrics                                                             */
/* ------------------------------------------------------------------ */

export interface Ratio {
  count: number;
  denominator: number;
  label: string; // "of completed attempts"
}

/** GET /api/metrics?from=&to= */
export interface MetricsView {
  from: string | null;
  to: string | null;
  completedAttempts: number;
  reachedPerson: Ratio;
  openedNextStep: Ratio; // referral or agreed follow-up or meeting; a call with both counts once
  namedReferrals: Ratio;
  agreedFollowUps: Ratio;
  meetingsBooked: Ratio;
  dialsOpened: number; // dialer/copy events (not attempts)
  researchToFirstDial: { facilitiesMeasured: number; medianMinutes: number | null; samples: { facilityId: string; facilityName: string; minutes: number }[] };
  byOutcome: { outcome: CallOutcome; count: number }[];
}

/* ------------------------------------------------------------------ */
/* Settings, import, enrichment                                        */
/* ------------------------------------------------------------------ */

/** GET/PUT /api/settings/territory */
export interface TerritorySettings {
  territory: TerritoryConfig;
  updatedAt: string;
}
/** PUT /api/settings/territory response: the saved territory plus how many facilities were re-checked. */
export type TerritorySaveResult = TerritorySettings & { rechecked: number };

/** POST /api/import/preview (multipart/form-data, field "file": .xlsx or .csv; optional field "tab" for CSV) */
export interface ImportPreview {
  importId: string;
  fileName: string;
  alreadyImported: boolean; // same file hash committed before
  tabs: {
    tab: string; // normalized tab key
    sheetName: string;
    rowCount: number;
    newRows: number; // not seen in an earlier import
    columns: string[];
    mapping: Record<string, string | null>; // canonical field -> source column
    sample: Record<string, unknown>[];
  }[];
  matches: {
    importRowId: string;
    tab: string;
    rowNumber: number;
    label: string; // account / site label from the row
    status: "matched" | "ambiguous" | "unmatched";
    candidates: { facilityId: string | null; orgId: string | null; label: string; score: number }[];
  }[];
}

/** POST /api/import/[id]/commit */
export interface ImportCommitRequest {
  /** importRowId -> chosen facility/org id, or "new" to create, or "skip". */
  resolutions: Record<string, { facilityId?: string | null; orgId?: string | null; action: "link" | "new" | "skip" }>;
}
export interface ImportCommitResult {
  importId: string;
  rowsStored: number;
  rowsDuplicate: number;
  orgsLinked: number;
  facilitiesLinked: number;
  customersMarked: number;
  contactsCreated: number;
  routesCreated: number;
  callNotesImported: number;
  unknownOwnership: number;
}

/** POST /api/enrich/people-search {facilityId, titles?} */
export interface PeopleSearchRequest {
  facilityId: string;
  titles?: string[];
}
export interface PeopleCandidate {
  apolloId: string;
  name: string; // may be partially obfuscated by Apollo
  title: string | null;
  organizationName: string | null;
  hasEmail: boolean | null;
  hasDirectPhone: boolean | null;
  matchNote: string; // why this person matches employer/role/site
}
export interface PeopleSearchResponse {
  configured: boolean;
  candidates: PeopleCandidate[];
  query: Record<string, unknown>; // public identifiers sent (domain, titles, location) — for transparency
}
/** POST /api/enrich/person {facilityId, apolloId} — deliberate action for one selected person */
export interface EnrichPersonRequest {
  facilityId: string;
  apolloId: string;
}
export interface EnrichPersonResponse {
  contact: ContactView;
  revealed: { email: string | null; phones: string[] };
  note: string;
}

/* ------------------------------------------------------------------ */
/* Credibility review decisions                                        */
/* ------------------------------------------------------------------ */

/**
 * POST /api/review-decisions — a rep decision that always wins over the automatic rules (stored in review_decisions,
 * applied by the revalidation pass). subjectKey: facility id; '<savedSearchId>|<facilityId>' for a search result;
 * contact id; '<facilityId>|<canonicalFacilityId>' for a link.
 */
export interface ReviewDecisionRequest {
  subjectType: "facility" | "search_result" | "contact" | "facility_link" | "route";
  subjectKey: string;
  /**
   * confirm: the site/identity/match/name/route type is right · reject: not a real site/match/person · rename: use
   * value.name · link/unlink: same site or not · retype: a route's type is value.routeType (a rep decision the rules never revert).
   */
  decision: "confirm" | "reject" | "rename" | "link" | "unlink" | "retype";
  value?: { name?: string; routeType?: RouteType } | null;
  note?: string | null;
}
export interface ReviewDecisionResponse {
  ok: true;
  facilityId: string | null;
}

/* ------------------------------------------------------------------ */
/* Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md). Absent = old behavior. */
/* ------------------------------------------------------------------ */

/** One supported reason a site fits, built only by fitLine() in src/lib/callprep.ts. Same object on match rows, facility and Calls. */
export interface FitLine {
  /** "Baking and mixing documented here in 2022." / "Crackers documented here in 2025; no shared work step documented." */
  text: string;
  /** Document (publication) year of the supporting evidence. Null when undated or when the years differ. Never a retrieval year. */
  year: number | null;
  /** [first, last] document years when the supporting sources span several years. */
  yearRange?: [number, number] | null;
  scope: EvidenceScope | null;
  /** Evidence rows behind the sentence, in citation order (the claim attribution focuses the first). */
  evidenceIds: string[];
  /** PACKING_UNCONFIRMED ("Packing method unconfirmed") when a packing step is unconfirmed at this site; else null. */
  caveat: string | null;
}

/** Who to ask for. kind "contact" = a named person; "role" = a role to request. */
export interface AskFor {
  text: string; // "the production or packing manager" | "<Name>, <Title>"
  kind: "contact" | "role";
}

/** Call prep for one facility. Built by buildCallPrep() (src/lib/calls/prep.ts); Calls and the facility page render it verbatim. */
export interface CallPrepView {
  /** false when the site is unresolved (identity under review, no street address, unverified type): verify first. */
  siteVerified: boolean;
  whyThisSite: FitLine | null;
  route: {
    routeId: string;
    routeType: RouteType;
    phoneDisplay: string | null;
    telUri: string | null;
    /**
     * Where the number came from, then its dates (Calls' routeDatesLine words; built by routeDatesWithBasis in
     * src/lib/calls/prep.ts): "Published · Page date unknown · Retrieved Nov 18, 2026",
     * "Rep-confirmed · Confirmed by rep Nov 20, 2026". Renderers must not prepend ROUTE_BASIS_LABEL again.
     */
    dates: string | null;
    /** The route's document (page) date only, ISO; null when unknown. Never a retrieval date. */
    datedAt: string | null;
    /** IANA zone to show beside the number, and whether it is the contact's ("route") or the site's ("site"). */
    timeZone: string | null;
    timeScope: "route" | "site" | null;
  } | null;
  askFor: AskFor | null;
  /** Row form: "Company line · Ask for the production or packing manager". */
  routeLine: string | null;
  /** Call form: "Company line · Ask for the <site> bakery, then the production or packing manager". */
  routingInstruction: string | null;
  /** Reception line: "Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the right person?". Null for do-not-contact. */
  opener: string | null;
  /** Asked once routed (label ONCE_ROUTED). Passed the presupposition guard. Null when siteVerified is false or DNC. */
  question: string | null;
  /** PACKING_UNCONFIRMED when the question is about packing and no site-confirmed packing step exists. */
  questionCaveat: string | null;
  /** Identity / site verification question (talktrack.identityQuestion); set when siteVerified is false. */
  verifyQuestion: string | null;
  followUps: string[];
  voicemail: string | null;
  /** Short caveat labels shown at the point of decision: "Company line", "Historical evidence (2022)", "Identity unresolved", "Number dated 2021". */
  caveats: string[];
  /** Shown instead of a call path: do not contact, Formic customer (route through owner), held for review, needs a number. */
  restriction: { kind: "dnc" | "customer" | "needs_review" | "needs_number"; text: string } | null;
}

/** GET /api/calls/start — read-only. What empty Calls should offer, from current-scope saved research. */
export interface CallsStartSource {
  searchId: string;
  /** Stored search name, verbatim (decision 2). */
  name: string;
  /** "saved_records" for curated public-record lists (no run, provenance saved); else "discovery". */
  kind: "discovery" | "saved_records";
  provenance: Provenance;
  isDemo: boolean;
  status: SavedSearchSummary["status"];
  referenceOrgName: string | null;
  referenceBriefId: string | null;
  executedAt: string | null;
  /** Distinct canonical facilities, same rule as SavedSearchSummary counts. */
  eligibleCount: number;
  callableCount: number;
  reviewCount: number;
  removedCount: number;
  /** Eligible facilities not active members of any active campaign (canonical-mapped). */
  notInCampaignCount: number;
  /** Eligible facilities already counted by a higher-ranked source. */
  overlapCount: number;
  /** Canonical eligible facility ids. */
  facilityIds: string[];
}
export interface CallsStartView {
  /** Active territory; lists are scoped to it. */
  territory: { id: string; name: string } | null;
  /** Open follow-ups due now for active members of active campaigns, canonical-mapped. */
  dueCallbacks: number;
  /** dueCallbacks split by campaign, count desc then name. The UI drops the campaign it is scoped to (UC1 case 1). */
  dueByCampaign: { id: string; name: string; count: number }[];
  campaigns: { active: number; withMembers: number; withCallable: number };
  /**
   * In-scope saved searches. Order: eligibleCount > 0 first (live non-demo discovery, then saved_records, then demo;
   * ties by notInCampaignCount desc, executedAt desc); then held-only (review > 0); then zero-result succeeded runs.
   */
  sources: CallsStartSource[];
  /** |union of sources[].facilityIds| — never a sum. */
  distinctEligible: number;
  distinctNotInCampaign: number;
  state: "callbacks_due" | "eligible_research" | "no_eligible" | "no_research";
  generatedAt: string;
}

/** Why a planned add is flagged. Reported, never a new block (decision 3). */
export type AddPlanNote =
  | "outside_territory"
  | "territory_unverified"
  | "reference_site" // the facility of a brief that seeds a saved search and is not inside the territory
  | "do_not_contact"
  | "customer"
  | "needs_number"
  | "held_in_search"; // eligible facility whose result is held in fromSearchId

export interface AddPlanFacility {
  facilityId: string; // as requested
  canonicalId: string; // after linked → canonical mapping
  name: string;
  city: string | null;
  state: string | null;
  territoryStatus: TerritoryStatus;
  outcome: "add" | "already_member" | "held" | "duplicate_in_request";
  /** Held reason in words (outcome "held"). */
  reason: string | null;
  notes: AddPlanNote[];
}

/** planAdd() result. The preview and the commit use the same function (decision 3). */
export interface AddPlan {
  campaignId: string | null; // null = a new campaign
  willAdd: number;
  alreadyPresent: number;
  alreadyPresentFacilityIds: string[]; // canonical
  held: { facilityId: string; name: string; reason: string }[];
  mapped: { fromFacilityId: string; toFacilityId: string }[];
  facilities: AddPlanFacility[];
  /** Requested ids that do not exist. Not counted. */
  unknown: string[];
  /** Number of facilities that will be added and carry each note. */
  noted: Partial<Record<AddPlanNote, number>>;
}

/** GET /api/campaigns/add-preview?ids=a,b&from=<searchId> — read-only. */
export interface AddPreview {
  /** Decision 3: the source search's stored name (else the single facility's name), cut to CAMPAIGN_NAME_MAX. Null for several facilities with no source search. */
  suggestedName: string | null;
  fromSearch: { id: string; name: string } | null;
  newCampaign: AddPlan;
  /** One plan per active campaign, most recent activity first. */
  campaigns: (AddPlan & { campaignId: string; name: string })[];
}

/** POST /api/campaigns with facilityIds → this (201 created; 200 on a replayed requestKey with created: false).
 *  A replay returns the ORIGINAL added / alreadyPresent / held / mapped / plan (read from the campaign's first
 *  "add_members" audit row, written in the create transaction) and the campaign's current state. The UI shows the same
 *  success note for created true and false (never an "already in campaign" note for a double click). */
export type CreateCampaignWithMembersResponse = AddMembersResponse & { created: boolean };

/** Lineage and prefill for "Edit this search" (decision 8). */
export interface EditSearchDraft {
  /** run.input.query, else queryText without its " · from brief:" tail. */
  query: string;
  kind: DiscoveryInput["kind"];
  referenceBriefId: string | null;
  referenceOrgName: string | null;
  /** Stored search name; the form shows it editable. */
  name: string;
  /** From the search's territory snapshot. The new run always uses the active territory; the UI notes any difference. */
  territoryId: string | null;
  territoryName: string | null;
}

/** One derived search on a brief. */
export interface BriefDerivedSearch {
  id: string;
  name: string;
  resultCount: number;
  status: string;
  eligibleCount?: number | null;
  reviewCount?: number | null;
  removedCount?: number | null;
  callableCount?: number | null;
  /** From the search's territory snapshot. */
  territoryName?: string | null;
  /** What connects the reference to its matches: product family + up to 2 shared verified processes, "snacks & bakery · baking, mixing". */
  connects?: string | null;
  /** True when the run input exists (Edit this search can prefill). */
  editable?: boolean;
}

// <wave1:BE-PLUMBING>
// </wave1:BE-PLUMBING>
