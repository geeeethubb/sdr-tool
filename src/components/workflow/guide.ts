/**
 * The SDR operating guide on the Workflow tab: eight task chapters, each with a stable deep link, "When to use it",
 * short numbered steps that name the exact controls as they ship, a worked decision and "What success looks like".
 *
 * Machine-checkable: every bold control in the guide is a GuideControl naming the page it lives on, its role and its
 * accessible name (exact, or a regular expression when the name carries a count or a record name), plus the literal
 * text in that page's component source that renders it. tests/workflow-guide.test.ts checks each `source` against the
 * components a page imports and every internal link against the app's routes and anchors; the browser QA checks the
 * same controls on screen. Labels come from the product's own constants wherever the product has them.
 *
 * Examples are factual (the saved public records shipped in src/lib/saved/corpus.json) or marked as sample data.
 */
import { CALL_OUTCOMES, MATCH_KIND_LABEL, type CallOutcome } from "@/lib/types";
import {
  AGREED_NEXT_STEP_GROUP,
  ASK_FIRST,
  ASK_IDENTITY_QUESTION_ABOVE,
  CANCEL_EDIT,
  CLEAR_FILTERS,
  CLEAR_SELECTION,
  CONTACT_REFERENCE,
  CONTACT_ROUTE,
  CRM_LABEL,
  DIALS_OPENED,
  DNC_LABEL,
  EDIT_THIS_SEARCH,
  EVIDENCE_AND_DETAILS,
  FACILITY_REVIEW_LABEL,
  FILTER_MATCHES,
  FIND_OTHER_PLANTS,
  FIND_PLANTS,
  FIND_SIMILAR_PLANTS,
  HOW_COUNTED,
  JUMP_TO_NUMBER,
  LOCAL_MATCHES,
  MATCH_CRITERIA,
  MATCH_KIND_HELP,
  MATCH_TYPES,
  NAME_THIS_BUSINESS,
  NEEDS_NUMBER_LABEL,
  NEW_CAMPAIGN_NAME,
  NEXT_COMMITMENT,
  NO_ATTEMPTS_IN_RANGE,
  ONCE_ROUTED,
  OPENING_QUESTION,
  OPEN_CALLS,
  OPEN_CALL_QUEUE,
  OPEN_FACILITY_RECORD,
  OPERATOR_UNCONFIRMED,
  PACKING_UNCONFIRMED,
  PROVENANCE_LABEL,
  REFERENCE_SITE,
  RESEARCH_A_COMPANY,
  RESEARCH_TO_VERIFY_GROUP,
  ROUTE_BASIS_LABEL,
  ROUTE_DETAILS,
  ROUTE_TYPE_HELP,
  ROUTE_TYPE_LABEL,
  RUN_EDITED_SEARCH,
  SAY_THIS,
  SCRIPTS,
  SEARCH_NAME_LABEL,
  SEE_ALL_BRIEFS,
  SHOW_HIDDEN,
  SOURCES_NEEDING_NAME,
  TERRITORY_LABEL,
  UNASSIGNED,
  UPCOMING_CALLBACKS_GROUP,
  VERIFY_FIRST,
  VERIFY_IDENTITY,
  WHY_IT_FITS,
  YOUR_RESEARCH,
  ZERO_MATCHES,
} from "@/lib/client/vocabulary";
import { QUEUE_CHIPS, type QueueChip } from "@/components/calls/queue";
import { METRICS_RANGES, type MetricsRange } from "@/components/calls/metricsFormat";
import type { Hosting } from "@/lib/hosting";
import type { AppRoute, ChapterId } from "./guideNav";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

/** The page a control is on; "*" is the app header, present on every page. */
export type GuidePage = AppRoute | "*";

/**
 * ARIA role of the control, as a browser test would query it. "disclosure" is the <summary> of a <details> (query it
 * by text); "field" is a labeled form field (query it by its label); "text" is a static label or status worth
 * checking on screen.
 */
export type ControlRole =
  | "button"
  | "link"
  | "checkbox"
  | "radio"
  | "heading"
  | "searchbox"
  | "combobox"
  | "field"
  | "group"
  | "region"
  | "list"
  | "dialog"
  | "disclosure"
  | "text";

export interface GuideControl {
  page: GuidePage;
  role: ControlRole;
  /** The label as the guide prints it (bold). "N" stands for a count. */
  label: string;
  /** Accessible name: exact, or a regular-expression source when `pattern` is true. */
  name: string;
  pattern?: true;
  /** Literal text in the source of the components rendering `page` that produces this control. */
  source: string[];
  /** When the control is on screen, if not always. */
  when?: string;
}

/** A run of guide text: plain words, a bold control, a quoted excerpt or opener, or a link. */
export type GuideText = string | { control: GuideControl; text?: string } | { quote: string } | { link: string; text: string };

export interface GuideStep {
  parts: GuideText[];
  /** Shown only in a fresh workspace (batch not launched) or once the batch has been launched. */
  when?: "fresh" | "launched";
}

export interface GuideExample {
  title: string;
  /** "saved": from the saved public records; "sample": made-up values, labeled as sample data. */
  basis: "saved" | "sample";
  parts: GuideText[];
}

export interface GuideSection {
  id: string;
  title: string;
  whenToUse: GuideText[];
  steps: GuideStep[];
  success: GuideText[];
}

export interface GuideChapter {
  n: number;
  id: ChapterId;
  title: string;
  whenToUse: GuideText[];
  steps: GuideStep[];
  examples: GuideExample[];
  success: GuideText[];
  /** Separate subsection with its own deep link (chapter 8: admin setup). */
  sections?: GuideSection[];
  /** Screens to open from the chapter. */
  links: { href: string; text: string }[];
}

/* ------------------------------------------------------------------ */
/* Builders                                                            */
/* ------------------------------------------------------------------ */

type Opts = { name?: string | RegExp; source?: string | string[]; when?: string };

function ctl(page: GuidePage, role: ControlRole, label: string, o: Opts = {}): GuideControl {
  const out: GuideControl = {
    page,
    role,
    label,
    name: o.name instanceof RegExp ? o.name.source : (o.name ?? label),
    source: o.source === undefined ? [label] : Array.isArray(o.source) ? o.source : [o.source],
  };
  if (o.name instanceof RegExp) out.pattern = true;
  if (o.when) out.when = o.when;
  return out;
}

type Inline = GuideControl | { control: GuideControl; text: string } | { quote: string } | { link: string; text: string };

function isControl(v: Inline): v is GuideControl {
  return "role" in v && "page" in v;
}

/** Tagged template: `t\`Open ${K.nav.research} and …\`` → text runs with bold controls, quotes and links. */
function t(strings: TemplateStringsArray, ...vals: Inline[]): GuideText[] {
  const out: GuideText[] = [];
  strings.forEach((s, i) => {
    if (s) out.push(s);
    const v = vals[i];
    if (v === undefined) return;
    out.push(isControl(v) ? { control: v } : v);
  });
  return out;
}

/** The control printed with different words (a real count or name in place of "N"). */
const as = (control: GuideControl, text: string) => ({ control, text });
const q = (quote: string) => ({ quote });
const link = (href: string, text: string) => ({ link: href, text });

const outcomeLabel = (v: CallOutcome) => CALL_OUTCOMES.find((o) => o.value === v)!.label;
const chipLabel = (id: QueueChip) => QUEUE_CHIPS.find((c) => c.id === id)!.label;
const rangeLabel = (id: MetricsRange) => METRICS_RANGES.find((r) => r.id === id)!.label;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ------------------------------------------------------------------ */
/* Controls, by page                                                   */
/* ------------------------------------------------------------------ */

const R = "/research" as const;
const BRIEF = "/research/briefs/[id]" as const;
const MATCHES = "/research/searches/[id]" as const;
const FAC = "/facilities/[id]" as const;
const CALLS = "/calls" as const;

const outcome = (v: CallOutcome) => ctl(CALLS, "button", outcomeLabel(v), { source: `label: "${outcomeLabel(v)}"` });

export const CONTROLS = {
  nav: {
    research: ctl("*", "link", "Research", { source: 'label: "Research"' }),
    calls: ctl("*", "link", "Calls", { source: 'label: "Calls"' }),
    campaigns: ctl("*", "link", "Campaigns", { source: 'label: "Campaigns"' }),
    handoffs: ctl("*", "link", "Handoffs", { source: 'label: "Handoffs"' }),
    metrics: ctl("*", "link", "Pilot metrics", { source: 'label: "Pilot metrics"' }),
    settings: ctl("*", "link", "Settings", { source: 'label: "Settings"' }),
    more: ctl("*", "disclosure", "More", { name: /^More\b/, source: "More: ${", when: "narrow screens (side panel and phone)" }),
  },
  research: {
    reference: ctl(R, "heading", "Reference companies"),
    findPlantsShortcut: ctl(R, "link", FIND_PLANTS, { source: "{FIND_PLANTS}\n      </a>" }),
    researchCompanyShortcut: ctl(R, "link", RESEARCH_A_COMPANY, { source: "{RESEARCH_A_COMPANY}\n      </a>" }),
    runFirst: ctl(R, "button", "Run first research batch", { when: "fresh workspace" }),
    openBrief: ctl(R, "link", "Open brief", { name: /^Open brief\b/, source: '"Open brief"', when: "a brief is ready" }),
    // Research rows count distinct eligible facilities (decision 2): researchMatchAction builds every label below.
    viewEligible: ctl(R, "link", "View N eligible", { name: /^View \d+ eligible\b/, source: ["researchMatchAction(", "label: eligibleLabel(e)"], when: "a reviewed search has eligible facilities" }),
    needReview: ctl(R, "link", "N need review", { name: /^\d+ needs? review\b/, source: "label: needReviewLabel(r)", when: "a search has both eligible and held facilities" }),
    reviewHeld: ctl(R, "link", "Review N held", { name: /^Review \d+ held\b/, source: "label: reviewHeldLabel(r)", when: "everything a search found is held for review" }),
    zeroMatches: ctl(R, "link", ZERO_MATCHES, { name: /^0 matches\b/, source: "label: ZERO_MATCHES", when: "a finished search has nothing eligible or held" }),
    editSearch: ctl(R, "link", EDIT_THIS_SEARCH, { name: /^Edit this search\b/, source: "label: EDIT_THIS_SEARCH", when: "a finished search has nothing eligible or held" }),
    queued: ctl(R, "text", "Queued", { source: 'label: "Queued"', when: "the batch is running" }),
    running: ctl(R, "text", "Running", { source: 'label: "Running"', when: "the batch is running" }),
    progress: ctl(R, "text", "Running · N of M", { name: /^Running · \d+ of \d+$/, source: "Running · <span", when: "the batch is running" }),
    waiting: ctl(R, "text", "Waiting on brief", { when: "a match search waits for its brief" }),
    pick: ctl(R, "link", "Pick a site", { name: /Pick a site/, source: '"Pick a site"', when: "the research found several sites" }),
    setupNeeded: ctl(R, "link", "Setup needed", { name: /Setup needed/, source: '"Setup needed"', when: "live research is not configured" }),
    setupLine: ctl(R, "link", "Live research: Setup needed — …", { name: /^Live research: Setup needed — /, source: "Live research: Setup needed — ", when: "live research is not configured" }),
    savedBrief: ctl(R, "link", "Saved brief · date", { name: /^Saved brief\b/, source: "Saved brief · ${asOf}", when: "live research is pending and a saved brief exists" }),
    savedMatches: ctl(R, "link", "N saved matches", { name: /\d+ saved match(es)?/, source: "saved ${noun}", when: "live research is pending and saved records matched" }),
    savedSearched: ctl(R, "link", "Saved records searched", { name: /Saved records searched/, when: "live research is pending and no saved record matched" }),
    soFar: ctl(R, "link", "N matches so far", { name: /matches so far|Partial search|Partial brief/, source: ["so far", "\"Partial brief\""], when: "a search stopped part-way" }),
    retry: ctl(R, "button", "Retry", { name: /^Retry\b/, source: '"Retry"', when: "a run failed" }),
    why: ctl(R, "disclosure", "Why", { name: /^Why$/, source: '<InlineDisclosure summary="Why"', when: "a run is pending, partial or failed" }),
    blocked: ctl(R, "text", "Blocked", { source: 'label: "Blocked"', when: "a run cannot start" }),
    runPending: ctl(R, "button", "Run pending research", { when: "live research was set up after the batch ran" }),
    researchCompany: ctl(R, "heading", RESEARCH_A_COMPANY, { source: "{RESEARCH_A_COMPANY}</h2>" }),
    nameOrDomain: ctl(R, "field", "Name or domain"),
    researchButton: ctl(R, "button", "Research", { source: "Research\n        </button>" }),
    findSimilar: ctl(R, "heading", FIND_SIMILAR_PLANTS, { source: 'EDIT_THIS_SEARCH : "Find similar plants"' }),
    whatToFind: ctl(R, "field", "What to find"),
    referenceBrief: ctl(R, "combobox", "Reference brief"),
    findPlants: ctl(R, "button", FIND_PLANTS, { source: "RUN_EDITED_SEARCH : FIND_PLANTS" }),
    // Edit this search (/research?edit=<searchId>#find-similar): the same form, prefilled; a new run, the original kept.
    editHeading: ctl(R, "heading", EDIT_THIS_SEARCH, { source: "{editing ? EDIT_THIS_SEARCH :", when: "after Edit this search" }),
    searchName: ctl(R, "field", SEARCH_NAME_LABEL, { source: "{SEARCH_NAME_LABEL}</label>", when: "after Edit this search" }),
    runEdited: ctl(R, "button", RUN_EDITED_SEARCH, { source: "{editing ? RUN_EDITED_SEARCH :", when: "after Edit this search" }),
    cancelEdit: ctl(R, "button", CANCEL_EDIT, { source: "{CANCEL_EDIT}", when: "after Edit this search" }),
    history: ctl(R, "heading", "Research history"),
    savedSearches: ctl(R, "disclosure", "Saved searches", { name: /^Saved searches/, source: 'title="Saved searches"' }),
    briefs: ctl(R, "disclosure", "Briefs", { name: /^Briefs/, source: 'title="Briefs"' }),
    savedRecords: ctl(R, "disclosure", "Saved public records", { name: /^Saved public records/, source: 'title="Saved public records"' }),
    // The rep's own research (Research a company), between the reference companies and the tools; newest first.
    yourResearch: ctl(R, "heading", YOUR_RESEARCH, { source: "{YOUR_RESEARCH}", when: "a company was researched by name" }),
    seeAllBriefs: ctl(R, "link", SEE_ALL_BRIEFS, { source: "{SEE_ALL_BRIEFS}", when: "a company was researched by name" }),
    // Said once for the reference section ("Reference company briefs and searches · Live research · <date>") when every
    // reference result shares it.
    live: ctl(R, "text", PROVENANCE_LABEL.live, { name: new RegExp(esc(PROVENANCE_LABEL.live)), source: "PROVENANCE_LABEL.live" }),
    saved: ctl(R, "text", PROVENANCE_LABEL.saved, { name: new RegExp(esc(PROVENANCE_LABEL.saved)), source: "PROVENANCE_LABEL.saved" }),
    fixture: ctl(R, "text", PROVENANCE_LABEL.fixture, { source: "PROVENANCE_LABEL.fixture", when: "fixture (test) search only" }),
  },
  brief: {
    howToRead: ctl(BRIEF, "link", "How to read this brief"),
    identity: ctl(BRIEF, "text", `${REFERENCE_SITE} · <site>, <City, ST> · ${TERRITORY_LABEL.outside}`, {
      name: new RegExp(`^${esc(REFERENCE_SITE)} · .+ · ${esc(TERRITORY_LABEL.outside)}$`),
      source: ["identityLine({ facilityName: brief.facilityName", 'data-field="identity-line"'],
      when: "a reference brief outside the territory",
    }),
    contactReferenceLink: ctl(BRIEF, "link", CONTACT_REFERENCE, { source: '<a href="#reference-contact">{CONTACT_REFERENCE}</a>', when: "a reference brief" }),
    localMatches: ctl(BRIEF, "heading", `${LOCAL_MATCHES} · <territory>`, { name: new RegExp(`^${LOCAL_MATCHES}\\b`), source: "{localMatchesHeading(territoryName)}", when: "a reference brief" }),
    viewEligible: ctl(BRIEF, "link", "View N eligible · <territory>", {
      name: /^View \d+ eligible( · .+)? in .+$/,
      source: ["localMatchesLabel(eligible, territory)", 'data-action="view-matches"'],
      when: "a reference brief whose local search has eligible facilities",
    }),
    reviewHeld: ctl(BRIEF, "link", "Review N held", { name: /^Review \d+ held in .+$/, source: "reviewHeldLabel(review)", when: "a reference brief whose local search holds everything for review" }),
    editSearch: ctl(BRIEF, "link", EDIT_THIS_SEARCH, { name: /^Edit this search\b/, source: "localMatchesActionName(EDIT_THIS_SEARCH, d.name)", when: "a reference brief whose local search found nothing" }),
    contactReference: ctl(BRIEF, "heading", CONTACT_REFERENCE, { source: "{CONTACT_REFERENCE}\n                </h2>", when: "a reference brief" }),
    site: ctl(BRIEF, "heading", "Site", { source: 'id="prep-site"' }),
    confirm: ctl(BRIEF, "heading", "Confirm on the call", { source: 'id="prep-unknown"' }),
    verifyFirst: ctl(BRIEF, "heading", VERIFY_FIRST, { source: "{VERIFY_FIRST}</H>", when: "the site is not verified" }),
    sayThis: ctl(BRIEF, "heading", SAY_THIS, { source: "{SAY_THIS}</H>", when: "the site is verified" }),
    onceRouted: ctl(BRIEF, "text", ONCE_ROUTED, { source: "{ONCE_ROUTED}</p>", when: "the site is verified and has a question to ask" }),
    attribution: ctl(BRIEF, "link", "<publisher> · <year>", { name: /^.+ · (\d{4}|undated): show the excerpt \(.+\)$/, source: "claimAttributionName(attr.text, attr.title)", when: "a claim has a source" }),
    addressNotFound: ctl(BRIEF, "text", "Street address not found"),
    corporateOffice: ctl(BRIEF, "text", ROUTE_TYPE_LABEL.corporate_office, { source: `corporate_office: "${ROUTE_TYPE_LABEL.corporate_office}"`, when: "the best route is a corporate number" }),
    unconfirmedSite: ctl(BRIEF, "text", "Unconfirmed site", { source: 'unconfirmed: "Unconfirmed site"' }),
    siteUnverified: ctl(BRIEF, "text", "Site unverified", { source: "<Uncertain>Site unverified</Uncertain>", when: "the site is not verified" }),
    verifySite: ctl(BRIEF, "link", "Verify the site", { when: "the site is not verified" }),
    addToCampaign: ctl(BRIEF, "button", "Add to campaign", { source: "Add to campaign\n" }),
    scripts: ctl(BRIEF, "disclosure", SCRIPTS, { source: "<summary>{SCRIPTS}</summary>", when: "the call prep has follow-ups or a voicemail" }),
    followUps: ctl(BRIEF, "text", "Follow-ups", { source: ">Follow-ups<", when: "Scripts is open" }),
    ownership: ctl(BRIEF, "disclosure", "Ownership: brand, operator, parent"),
    operatorUnconfirmed: ctl(BRIEF, "text", OPERATOR_UNCONFIRMED, { source: "<Uncertain>{OPERATOR_UNCONFIRMED}</Uncertain>", when: "the site is not verified and the operator is named" }),
    evidence: ctl(BRIEF, "disclosure", "Evidence", { name: /^Evidence/, source: 'title="Evidence"' }),
    pickSite: ctl(BRIEF, "heading", "Pick a site", { source: 'id="pick-site-h"', when: "the research found several sites" }),
    useSite: ctl(BRIEF, "button", "Use this site", { name: /^Use\b/, when: "the research found several sites" }),
  },
  matches: {
    criteria: ctl(MATCHES, "button", MATCH_CRITERIA, { source: "{MATCH_CRITERIA}" }),
    matchTypes: ctl(MATCHES, "button", MATCH_TYPES, { source: "{MATCH_TYPES}" }),
    fromBrief: ctl(MATCHES, "text", "From the brief", { when: "a search seeded by a brief, with Match criteria open" }),
    filter: ctl(MATCHES, "searchbox", FILTER_MATCHES, { source: "aria-label={FILTER_MATCHES}" }),
    // Phone width (≤ 720 px): the chips sit behind this toggle; wider screens always show them.
    filtersToggle: ctl(MATCHES, "button", "Filters (N)", { name: /^Filters( \(\d+\))?$/, source: "{filtersLabel(chipCount)}", when: "phone width" }),
    kindGroup: ctl(MATCHES, "group", "Match kind", { source: 'aria-label="Match kind"', when: "more than one kind is present" }),
    peer: ctl(MATCHES, "button", MATCH_KIND_LABEL.company_peer, { name: new RegExp(`^${MATCH_KIND_LABEL.company_peer}\\b`), source: `company_peer: "${MATCH_KIND_LABEL.company_peer}"` }),
    workflowComparison: ctl(MATCHES, "button", MATCH_KIND_LABEL.workflow_comparison, {
      name: new RegExp(`^${MATCH_KIND_LABEL.workflow_comparison}\\b`),
      source: `workflow_comparison: "${MATCH_KIND_LABEL.workflow_comparison}"`,
    }),
    productComparison: ctl(MATCHES, "button", MATCH_KIND_LABEL.product_comparison, {
      name: new RegExp(`^${MATCH_KIND_LABEL.product_comparison}\\b`),
      source: `product_comparison: "${MATCH_KIND_LABEL.product_comparison}"`,
    }),
    routeGroup: ctl(MATCHES, "group", "Phone route", { source: 'aria-label="Phone route"' }),
    callable: ctl(MATCHES, "button", "Callable", { name: /^Callable\b/, source: 'callable: "Callable"' }),
    needsNumber: ctl(MATCHES, "button", NEEDS_NUMBER_LABEL, { name: new RegExp(`^${NEEDS_NUMBER_LABEL}\\b`), source: "needs_number: NEEDS_NUMBER_LABEL" }),
    process: ctl(MATCHES, "disclosure", "Process", { name: /^Process/, source: "Process{filters.processes.length", when: "the results mention a process" }),
    clearFilters: ctl(MATCHES, "button", CLEAR_FILTERS, { source: "{CLEAR_FILTERS}", when: "a filter is on" }),
    whyItFits: ctl(MATCHES, "text", WHY_IT_FITS, { source: "{WHY_IT_FITS}" }),
    contactRoute: ctl(MATCHES, "text", CONTACT_ROUTE, { source: "{CONTACT_ROUTE}" }),
    packingCaveat: ctl(MATCHES, "text", PACKING_UNCONFIRMED, { source: ["PACKING_UNCONFIRMED", 'data-field="packing-caveat"'], when: "no source shows how the site packs" }),
    askFor: ctl(MATCHES, "text", "Ask for …", { name: /^Ask for /, source: 'data-field="ask-for"', when: "a row has a route or a role to ask for" }),
    selectRow: ctl(MATCHES, "checkbox", "Select <facility>", { name: /^Select (?!all )/, source: "Select ${f.name}" }),
    // Once every shown row is selected the same checkbox reads "Deselect the N shown" (selectAllLabel).
    selectAll: ctl(MATCHES, "checkbox", "Select all N shown", { name: /^Select all \d+ shown$/, source: "Select all ${shown} shown" }),
    evidenceDetails: ctl(MATCHES, "button", EVIDENCE_AND_DETAILS, { name: /^Evidence & details\b/, source: "{EVIDENCE_AND_DETAILS}" }),
    openingQuestion: ctl(MATCHES, "text", OPENING_QUESTION, { source: "{OPENING_QUESTION}</p>", when: "Evidence & details is open" }),
    openRecord: ctl(MATCHES, "link", OPEN_FACILITY_RECORD, { name: /^Open facility record/, source: "{OPEN_FACILITY_RECORD}", when: "Evidence & details is open" }),
    alsoIn: ctl(MATCHES, "link", "Also in: <search>", { name: /^Also in: /, source: "Also in: ", when: "the facility is in other saved searches" }),
    needsReview: ctl(MATCHES, "heading", "Needs review (N)", { name: /^Needs review \(\d+\)$/, source: "Needs review ({groups.review.length})", when: "records are held for review" }),
    askFirst: ctl(MATCHES, "text", ASK_FIRST, { source: "{ASK_FIRST}</span>", when: "records are held for review" }),
    sourcesNeedingName: ctl(MATCHES, "heading", `${SOURCES_NEEDING_NAME} (N)`, {
      name: new RegExp(`^${SOURCES_NEEDING_NAME} \\(\\d+\\)$`),
      source: "{SOURCES_NEEDING_NAME} ({held.sources.length})",
      when: "a directory, map, job or tagline page is held",
    }),
    nameThisBusiness: ctl(MATCHES, "link", NAME_THIS_BUSINESS, { name: /^Name this business/, source: "{NAME_THIS_BUSINESS}", when: "a directory, map, job or tagline page is held" }),
    zeroMatches: ctl(MATCHES, "heading", ZERO_MATCHES, { source: 'id="edit-search-h"', when: "a finished search has nothing eligible or held" }),
    editSearch: ctl(MATCHES, "link", EDIT_THIS_SEARCH, { source: 'matchActionHref(data.id, "edit-form")', when: "a finished search has nothing eligible or held" }),
    removed: ctl(MATCHES, "disclosure", "Removed by validation (N)", { name: /^Removed by validation \(\d+\)$/, source: "Removed by validation (", when: "validation removed rows" }),
    rejected: ctl(MATCHES, "disclosure", "Rejected by a rep (N)", { name: /^Rejected by a rep \(\d+\)$/, source: "Rejected by a rep (", when: "a rep rejected rows" }),
    selection: ctl(MATCHES, "region", "Selection", { source: 'aria-label="Selection"', when: "something is selected" }),
    selectionToggle: ctl(MATCHES, "button", "N selected", { name: /^\d+ selected$/, source: "{selectedCountLabel(selected.size)}", when: "something is selected" }),
    remove: ctl(MATCHES, "button", "Remove", { name: /^Remove\b/, source: "Remove<span", when: "the selected names are open" }),
    clearSelection: ctl(MATCHES, "button", CLEAR_SELECTION, { source: "{CLEAR_SELECTION}", when: "the selected names are open" }),
    hidden: ctl(MATCHES, "text", "N hidden by filters", { name: /\d+ hidden by filters/, source: "hiddenByFiltersLabel(sel.hidden.length)", when: "filters hide a selected row" }),
    showThem: ctl(MATCHES, "button", SHOW_HIDDEN, { source: "{SHOW_HIDDEN}", when: "filters hide a selected row" }),
    addToCampaign: ctl(MATCHES, "button", "Add to campaign", { source: "Add to campaign\n", when: "something is selected" }),
  },
  campaign: {
    dialog: ctl(MATCHES, "dialog", "Add N facilities to a campaign", { name: /^Add .+ to a campaign$/, source: "addToCampaignTitle(p.count", when: "after Add to campaign" }),
    campaignName: ctl(MATCHES, "field", NEW_CAMPAIGN_NAME, { source: "{NEW_CAMPAIGN_NAME}", when: "after Add to campaign" }),
    create: ctl(MATCHES, "button", "Create campaign with N facilities", { name: /^Create campaign with \d+ facilit(y|ies)$/, source: "{createCampaignLabel(willAdd)}", when: "after Add to campaign" }),
    addToExisting: ctl(MATCHES, "button", "Add N to <campaign>", { name: /^Add \d+ to /, source: "addToCampaignLabel(plan.willAdd, plan.name)", when: "after Add to campaign, when a campaign exists" }),
    alreadyIn: ctl(MATCHES, "link", "Already in <campaign> · Open in queue", { name: /^Already in .+ · Open in queue$/, source: "{alreadyInLabel(plan.name)}", when: "every selected facility is already in that campaign" }),
    added: ctl(MATCHES, "text", "Added N to <campaign>", { name: /^Added \d+ to /, source: "Added ${r.added} to ${name}", when: "after adding" }),
    already: ctl(MATCHES, "text", "already in campaign", { name: /already in/, source: "already in campaign", when: "after adding facilities already there" }),
    held: ctl(MATCHES, "text", "held for review", { name: /held for review/, source: "held for review", when: "after adding facilities that need review" }),
    openQueue: ctl(MATCHES, "link", OPEN_CALL_QUEUE, { source: "{OPEN_CALL_QUEUE}", when: "after adding" }),
    listName: ctl("/campaigns", "link", "<campaign name>", { name: / — open call queue$/, source: " — open call queue" }),
    members: ctl("/campaigns/[id]", "button", "Members", { name: /^Members/, source: 'aria-label="Campaign view"' }),
    callsView: ctl("/campaigns/[id]", "button", "Calls", { name: /^Calls$/, source: 'aria-pressed={view === "calls"}' }),
    addMore: ctl("/campaigns/[id]", "link", "Add more from <search>", { name: /^(Add more from .+|Add from Research)$/, source: "addMoreFromLabel(", when: "the Members view" }),
  },
  facility: {
    back: ctl(FAC, "button", "Back to …", { name: /^Back\b/, source: "Back to ${m.searchName}" }),
    inTerritory: ctl(FAC, "text", "City, ST · In territory · <zone>", { name: /In territory · /, source: ["identityLine({ facilityName: fac.name", 'data-field="identity-line"'] }),
    customer: ctl(FAC, "text", CRM_LABEL.customer, { source: `customer: "${CRM_LABEL.customer}"`, when: "the account is a Formic customer" }),
    prospect: ctl(FAC, "text", CRM_LABEL.prospect, { source: `prospect: "${CRM_LABEL.prospect}"`, when: "the account is a prospect in the CRM" }),
    dnc: ctl(FAC, "text", DNC_LABEL, { source: "DNC_LABEL", when: "the account is marked do not contact" }),
    needsReview: ctl(FAC, "text", FACILITY_REVIEW_LABEL.needs_review, { source: "{FACILITY_REVIEW_LABEL[review.status]}", when: "the record is held" }),
    verifyIdentity: ctl(FAC, "heading", VERIFY_IDENTITY, { source: "identity ? VERIFY_IDENTITY", when: "no source shows which business operates the site" }),
    confirm: ctl(FAC, "button", "Confirm", { name: /^Confirm\b/, source: 'label: "Confirm"', when: "the record is held" }),
    useName: ctl(FAC, "button", "Use this name", { name: /^Use this name/, source: 'label: "Use this name"', when: "a name is suggested" }),
    notSameSite: ctl(FAC, "button", "Not the same site", { name: /^Not the same site/, source: 'label: "Not the same site"', when: "a possible duplicate is linked" }),
    reject: ctl(FAC, "button", "Reject", { name: /^Reject\b/, source: 'label: "Reject"', when: "the record is held" }),
    callPrep: ctl(FAC, "heading", "Call prep", { source: 'id="fac-prep-h"' }),
    jump: ctl(FAC, "link", JUMP_TO_NUMBER, { source: "{JUMP_TO_NUMBER}", when: "narrow screens (side panel and phone)" }),
    companyLine: ctl(FAC, "text", ROUTE_TYPE_LABEL.company_line, { source: `company_line: "${ROUTE_TYPE_LABEL.company_line}"`, when: "the best route is a general company number" }),
    verifyFirst: ctl(FAC, "heading", VERIFY_FIRST, { source: "{VERIFY_FIRST}</H>", when: "the site is not verified" }),
    askAbove: ctl(FAC, "link", ASK_IDENTITY_QUESTION_ABOVE, { source: "{ASK_IDENTITY_QUESTION_ABOVE}</a>", when: "an identity hold whose banner asks the question" }),
    sayThis: ctl(FAC, "heading", SAY_THIS, { source: "{SAY_THIS}</H>", when: "the site is verified" }),
    onceRouted: ctl(FAC, "text", ONCE_ROUTED, { source: "{ONCE_ROUTED}</p>", when: "the site is verified and has a question to ask" }),
    pageDateUnknown: ctl(FAC, "text", "Page date unknown"),
    retrieved: ctl(FAC, "text", "Retrieved …", { name: /Retrieved /, source: "Retrieved ${" }),
    why: ctl(FAC, "heading", "Why it’s on your list", { when: "the facility is in a saved search" }),
    alsoMatched: ctl(FAC, "disclosure", "Also matched in N other searches", { name: /^Also matched in \d+ other/, source: "Also matched in ", when: "the facility is in several searches" }),
    contacts: ctl(FAC, "heading", "Contacts & routes"),
    published: ctl(FAC, "text", ROUTE_BASIS_LABEL.published, { source: `published: "${ROUTE_BASIS_LABEL.published}"` }),
    repConfirmed: ctl(FAC, "text", ROUTE_BASIS_LABEL.rep_confirmed, { source: `rep_confirmed: "${ROUTE_BASIS_LABEL.rep_confirmed}"` }),
    callConfirmed: ctl(FAC, "text", ROUTE_BASIS_LABEL.call_confirmed, { source: `call_confirmed: "${ROUTE_BASIS_LABEL.call_confirmed}"` }),
    apolloBasis: ctl(FAC, "text", ROUTE_BASIS_LABEL.apollo, { source: `apollo: "${ROUTE_BASIS_LABEL.apollo}"`, when: "a route came from Apollo" }),
    routeDetails: ctl(FAC, "disclosure", ROUTE_DETAILS, { source: "<summary>{ROUTE_DETAILS}</summary>", when: "a route is listed" }),
    addOrCorrect: ctl(FAC, "button", "Add or correct contact"),
    correct: ctl(FAC, "button", "Correct", { name: /^Correct\b/, source: "Correct ${contactLabel(contact)}", when: "a contact is listed" }),
    name: ctl(FAC, "field", "Name", { source: 'htmlFor={id("name")}' }),
    title: ctl(FAC, "field", "Title", { source: 'htmlFor={id("title")}' }),
    roleToAskFor: ctl(FAC, "field", "Role to ask for"),
    phone: ctl(FAC, "field", "Phone", { source: 'htmlFor={id("phone")}' }),
    source: ctl(FAC, "field", "Source", { source: 'htmlFor={id("src")}' }),
    enteredByMe: ctl(FAC, "text", "Entered by me", { when: "the contact form is open" }),
    learnedOnCall: ctl(FAC, "text", "Learned on a call", { source: 'call: "Learned on a call"', when: "the contact form is open" }),
    saveContact: ctl(FAC, "button", "Save contact", { when: "the contact form is open" }),
    nameNeedsReview: ctl(FAC, "text", "Name needs review", { when: "a contact name looks like page text" }),
    nameCorrect: ctl(FAC, "button", "Name is correct", { name: /^Name is correct/, source: 'label: "Name is correct"', when: "a contact name needs review" }),
    notPerson: ctl(FAC, "button", "Not a person", { name: /^Not a person/, source: 'label: "Not a person"', when: "a contact name needs review" }),
    territoryBasis: ctl(FAC, "disclosure", "Territory basis"),
    apollo: ctl(FAC, "disclosure", "Find people · Apollo"),
    apolloSetup: ctl(FAC, "text", "Setup needed — add APOLLO_API_KEY", { name: /^Setup needed — add /, source: "Setup needed — add ", when: "Apollo is not configured" }),
    findPeople: ctl(FAC, "button", "Find people", { when: "Apollo is configured" }),
    enrich: ctl(FAC, "button", "Enrich", { when: "Apollo found people" }),
    dncSection: ctl(FAC, "disclosure", DNC_LABEL, { source: ['id="dnc-h"', `DNC_LABEL = "${DNC_LABEL}"`] }),
    markDnc: ctl(FAC, "button", "Mark do not contact"),
    removeDnc: ctl(FAC, "button", "Remove do-not-contact", { when: "the account is marked do not contact" }),
  },
  calls: {
    // Empty Calls (decision 4): one next step derived from saved research; opening it never adds or dials anyone.
    startShortcut: ctl(CALLS, "link", "Review N eligible in <search>", {
      name: /^Review \d+ eligible in .+/,
      source: "callsShortcutLabel(primarySource.eligibleCount, primarySource.name)",
      when: "nothing to call yet and saved research has eligible facilities",
    }),
    findOtherPlants: ctl(CALLS, "link", FIND_OTHER_PLANTS, { source: "label: FIND_OTHER_PLANTS", when: "nothing to call yet and saved research exists" }),
    scope: ctl(CALLS, "combobox", "Campaign", { source: 'htmlFor="calls-scope"', when: "a campaign exists or the queue has something" }),
    allCampaigns: ctl(CALLS, "text", "All campaigns", { when: "a campaign exists or the queue has something" }),
    chipAll: ctl(CALLS, "button", chipLabel("all"), { name: new RegExp(`^${chipLabel("all")}\\b`), source: `label: "${chipLabel("all")}"` }),
    chipCallbacks: ctl(CALLS, "button", chipLabel("callbacks"), { name: new RegExp(`^${chipLabel("callbacks")}\\b`), source: `label: "${chipLabel("callbacks")}"` }),
    chipReferrals: ctl(CALLS, "button", chipLabel("referrals"), { name: new RegExp(`^${chipLabel("referrals")}\\b`), source: `label: "${chipLabel("referrals")}"` }),
    chipNew: ctl(CALLS, "button", chipLabel("new"), { name: new RegExp(`^${chipLabel("new")}\\b`), source: `label: "${chipLabel("new")}"` }),
    toCall: ctl(CALLS, "list", "To call", { source: 'aria-label="To call"', when: "the queue has calls" }),
    say: ctl(CALLS, "text", "Say", { source: ">Say<", when: "a facility is selected" }),
    onceRouted: ctl(CALLS, "text", ONCE_ROUTED, { name: new RegExp(`^${esc(ONCE_ROUTED)}`), source: "{ONCE_ROUTED} {question}", when: "a prospect with a question to ask" }),
    opener: ctl(CALLS, "button", "Opener", { when: "the talk track has follow-ups or a voicemail" }),
    followUps: ctl(CALLS, "button", "Follow-ups", { when: "the talk track has follow-ups" }),
    voicemail: ctl(CALLS, "button", "Voicemail", { source: "Voicemail\n", when: "the talk track has a voicemail" }),
    call: ctl(CALLS, "link", "Call", { source: ["onClick={onCall}", "/> Call"], when: "the selected facility has a callable number" }),
    copy: ctl(CALLS, "button", "Copy number", { when: "the selected facility has a callable number" }),
    dialNote: ctl(CALLS, "text", "Logged as a dial, not an attempt.", { name: /^Logged as a dial, not an attempt/, when: "after Call or Copy number" }),
    // The queue never offers a facility without a working number (src/lib/calls/queue.ts): it waits in this group
    // below the queue with what to do, so the guide sends the rep here (the panel's "No callable number." is defensive).
    needsNumber: ctl(CALLS, "disclosure", `${NEEDS_NUMBER_LABEL} (N)`, {
      name: new RegExp(`^${NEEDS_NUMBER_LABEL}\\b`),
      source: ["{NEEDS_NUMBER_LABEL} <span", `NEEDS_NUMBER_LABEL = "${NEEDS_NUMBER_LABEL}"`],
      when: "a facility in the queue has no working number",
    }),
    logOutcome: ctl(CALLS, "button", "Log outcome", { source: "/> Log outcome", when: "a facility is selected" }),
    skip: ctl(CALLS, "button", "Skip", { source: "/> Skip", when: "a facility is selected" }),
    openBrief: ctl(CALLS, "link", "Open brief", { source: "/> Open brief", when: "the facility has a brief" }),
    facility: ctl(CALLS, "link", "Facility", { source: "/> Facility", when: "a facility is selected" }),
    history: ctl(CALLS, "disclosure", "History", { source: "History\n", when: "a facility is selected" }),
    done: ctl(CALLS, "disclosure", "Done (N)", { name: /^Done/, source: "Done <span", when: "a call was logged in this block" }),
    callbackDue: ctl(CALLS, "text", "Callback due · <time>", { name: /^Callback due · /, source: "Callback due · <time", when: "a callback is due" }),
    referredBy: ctl(CALLS, "text", "Referred by …", { name: /^Referred by /, source: "Referred by {referrer}", when: "a referral is on record" }),
    upcoming: ctl(CALLS, "disclosure", `${UPCOMING_CALLBACKS_GROUP} (N)`, { name: /^Upcoming callbacks/, source: "{UPCOMING_CALLBACKS_GROUP} <span", when: "callbacks are scheduled later" }),
    howToLog: ctl(CALLS, "link", "How to log a call", { when: "a facility is selected" }),
  },
  outcome: {
    form: ctl(CALLS, "heading", "Log outcome", { source: 'id={id("title")}', when: "the outcome form is open" }),
    group: ctl(CALLS, "group", "Outcome", { source: ">Outcome<", when: "the outcome form is open" }),
    noAnswer: outcome("no_answer"),
    voicemail: outcome("voicemail"),
    wrongNumber: outcome("wrong_number"),
    gatekeeper: outcome("gatekeeper"),
    live: outcome("live_conversation"),
    referral: outcome("referral"),
    callbackAgreed: outcome("callback_agreed"),
    meeting: outcome("meeting_booked"),
    disqualified: outcome("disqualified"),
    whoAnswered: ctl(CALLS, "field", "Who answered", { when: "the outcome reached someone" }),
    referralToggle: ctl(CALLS, "button", "Referral", { source: "/> Referral", when: "after Gatekeeper, Live conversation or Callback agreed" }),
    addCallback: ctl(CALLS, "button", "Add callback", { source: "/> Add callback", when: "the outcome reached someone" }),
    wrongWhat: ctl(CALLS, "group", "What was wrong?", { source: "/> What was wrong?", when: "outcome Wrong number" }),
    askName: ctl(CALLS, "field", "Ask for (name)", { when: "a referral" }),
    roleTitle: ctl(CALLS, "field", "Role/title", { when: "a referral" }),
    referredByName: ctl(CALLS, "field", "Referred by (name)", { when: "a referral" }),
    referrerRole: ctl(CALLS, "field", "Referrer role", { when: "a referral" }),
    directLine: ctl(CALLS, "field", "Direct line (optional)", { when: "a referral" }),
    date: ctl(CALLS, "field", "Date", { source: 'label="Date"', when: "a callback or meeting" }),
    time: ctl(CALLS, "field", "Time", { source: 'label="Time"', when: "a callback or meeting" }),
    zone: ctl(CALLS, "combobox", "Time zone", { source: 'label="Time zone"', when: "a callback or meeting" }),
    window: ctl(CALLS, "field", "Window", { source: 'label="Window"', when: "a callback" }),
    agreedAction: ctl(CALLS, "field", "Agreed action", { when: "a callback" }),
    callBack: ctl(CALLS, "group", "Call back", { source: ">Call back<", when: "a callback with a referral" }),
    territoryRep: ctl(CALLS, "field", "Territory rep", { when: "outcome Meeting booked" }),
    interest: ctl(CALLS, "field", "Automation interest", { when: "outcome Meeting booked" }),
    meetingNotes: ctl(CALLS, "field", "Meeting notes", { when: "outcome Meeting booked" }),
    reason: ctl(CALLS, "field", "Reason", { source: 'label="Reason"', when: "outcome Disqualified" }),
    notes: ctl(CALLS, "field", "Notes", { source: 'label="Notes"', when: "the outcome form is open" }),
    learned: ctl(CALLS, "field", "What you learned", { when: "the outcome reached someone" }),
    dnc: ctl(CALLS, "checkbox", "Do not contact this account", { when: "the outcome form is open" }),
    save: ctl(CALLS, "button", "Save & next", { source: '"Save & next"', when: "the outcome form is open" }),
    cancel: ctl(CALLS, "button", "Cancel", { source: "Cancel\n", when: "the outcome form is open" }),
    notSaved: ctl(CALLS, "text", "Not saved: …", { name: /^Not saved: /, source: "Not saved: ${", when: "a save failed" }),
    retry: ctl(CALLS, "button", "Retry", { source: "Retry\n", when: "a save failed" }),
  },
  handoffs: {
    summaryCommitment: ctl("/handoffs/[id]", "text", NEXT_COMMITMENT, { source: "label: NEXT_COMMITMENT" }),
    summaryContact: ctl("/handoffs/[id]", "text", "Contact", { source: 'label: "Contact"' }),
    summaryMeeting: ctl("/handoffs/[id]", "text", "Meeting", { source: 'label: "Meeting"' }),
    summaryOwner: ctl("/handoffs/[id]", "text", "Owner", { source: 'label: "Owner"' }),
    unassigned: ctl("/handoffs/[id]", "text", UNASSIGNED, { source: "{UNASSIGNED}</span>", when: "no territory rep was recorded" }),
    notRecorded: ctl("/handoffs/[id]", "text", "Not recorded", { source: '"Not recorded"', when: "a field is blank" }),
    agreedNextStep: ctl("/handoffs/[id]", "group", AGREED_NEXT_STEP_GROUP, { source: "title: AGREED_NEXT_STEP_GROUP" }),
    researchToVerify: ctl("/handoffs/[id]", "group", RESEARCH_TO_VERIFY_GROUP, { source: "title: RESEARCH_TO_VERIFY_GROUP" }),
    save: ctl("/handoffs/[id]", "button", "Save", { source: "Save\n            </button>" }),
    markReviewed: ctl("/handoffs/[id]", "button", "Mark reviewed", { when: "a draft or unsaved changes" }),
    copy: ctl("/handoffs/[id]", "button", "Copy", { source: "Copy\n            </button>" }),
    downloadCsv: ctl("/handoffs/[id]", "button", "Download CSV"),
    exportCsv: ctl("/handoffs", "link", "Export CSV", { when: "there is at least one handoff" }),
  },
  metrics: {
    range: ctl("/metrics", "group", "Date range", { source: 'aria-label="Date range"' }),
    all: ctl("/metrics", "button", rangeLabel("all"), { source: `label: "${rangeLabel("all")}"` }),
    today: ctl("/metrics", "button", rangeLabel("today"), { source: `label: "${rangeLabel("today")}"` }),
    week: ctl("/metrics", "button", rangeLabel("7d"), { source: `label: "${rangeLabel("7d")}"` }),
    month: ctl("/metrics", "button", rangeLabel("30d"), { source: `label: "${rangeLabel("30d")}"` }),
    attempts: ctl("/metrics", "text", "Completed attempts", { source: "<dt>Completed attempts</dt>" }),
    reached: ctl("/metrics", "text", "Reached a person", { source: "<dt>Reached a person</dt>" }),
    nextStep: ctl("/metrics", "text", "Opened a next step", { source: "<dt>Opened a next step</dt>" }),
    dials: ctl("/metrics", "text", DIALS_OPENED, { name: /^Dials opened/, source: "<dt>{DIALS_OPENED}</dt>" }),
    howCounted: ctl("/metrics", "disclosure", HOW_COUNTED, { source: "{HOW_COUNTED}\n          </summary>" }),
    empty: ctl("/metrics", "text", NO_ATTEMPTS_IN_RANGE, { source: "title={NO_ATTEMPTS_IN_RANGE}", when: "nothing was saved in the range" }),
    openCalls: ctl("/metrics", "link", OPEN_CALLS, { source: "/> {OPEN_CALLS}", when: "nothing was saved in the range" }),
    tables: ctl("/metrics", "disclosure", "Detailed tables"),
  },
  settings: {
    providers: ctl("/settings", "heading", "Providers", { source: 'id="providers-h"' }),
    live: ctl("/settings", "text", "Live research", { source: 'name: "Live research"' }),
    configured: ctl("/settings", "text", "Configured", { source: 'stateLabel: "Configured"' }),
    setupNeeded: ctl("/settings", "text", "Setup needed", { source: '"Setup needed"', when: "a provider needs a key or a fix" }),
    contactLookup: ctl("/settings", "text", "Contact lookup (optional)", { source: 'name: "Contact lookup (optional)"' }),
    geocoding: ctl("/settings", "text", "Territory geocoding (optional)", { source: 'name: "Territory geocoding (optional)"' }),
    territory: ctl("/settings", "heading", "Territory", { source: 'id="territory-h"' }),
    edit: ctl("/settings", "button", "Edit", { name: /^Edit\b/, source: '"Edit"' }),
    details: ctl("/settings", "disclosure", "Edit territory details"),
    searchPlaces: ctl("/settings", "field", "Search places", { when: "Edit territory details is open" }),
    polygon: ctl("/settings", "disclosure", "Advanced: polygon coordinates", { name: /^Advanced: polygon coordinates/, when: "a zone editor is open" }),
    addZone: ctl("/settings", "button", "Add zone"),
    save: ctl("/settings", "button", "Save territory"),
    noUnsaved: ctl("/settings", "text", "No unsaved changes", { name: /^No unsaved changes/, when: "after saving" }),
    crm: ctl("/settings", "heading", "CRM import", { source: 'id="crm-h"' }),
    file: ctl("/settings", "field", "Workbook or CSV"),
    preview: ctl("/settings", "button", "Preview", { source: "Preview\n" }),
    import: ctl("/settings", "button", "Import", { source: "Import\n", when: "after Preview" }),
    cancel: ctl("/settings", "button", "Cancel", { source: "Cancel\n", when: "after Preview" }),
  },
} as const;

const K = CONTROLS;
const N = K.nav;
const Rs = K.research;
const B = K.brief;
const M = K.matches;
const C = K.campaign;
const F = K.facility;
const Q = K.calls;
const O = K.outcome;
const H = K.handoffs;
const Me = K.metrics;
const S = K.settings;

/* ------------------------------------------------------------------ */
/* Chapters                                                            */
/* ------------------------------------------------------------------ */

export const GUIDE_CHAPTERS: readonly GuideChapter[] = [
  {
    n: 1,
    id: "run-research",
    title: "Run or reopen research",
    whenToUse: t`At the start of a call block or a new territory: you need a brief for a known company, or local plants that work like one. Also when Research shows ${Rs.setupNeeded}, ${Rs.retry} or ${Rs.blocked}.`,
    steps: [
      {
        when: "fresh",
        parts: t`Open ${N.research} and choose ${Rs.runFirst}. It researches the three companies under ${Rs.reference}, then searches the territory for plants like each one.`,
      },
      {
        when: "launched",
        parts: t`Open ${N.research}. Once the batch has run, ${Rs.runFirst} is gone: under ${Rs.reference}, choose ${Rs.openBrief} beside a company for its brief and ${Rs.viewEligible} for its local matches; ${Rs.needReview} beneath it opens the held ones. While live research needs setup, the saved versions read ${Rs.savedBrief} and ${Rs.savedMatches}.`,
      },
      {
        parts: t`Choose a reference. Each row is a known company with its city. A reference can sit outside the territory; its brief describes it, and its matches are local plants that do similar work.`,
      },
      {
        parts: t`Read each cell. ${Rs.queued} or ${Rs.running}: still working, and ${Rs.progress} under the title counts finished runs. ${Rs.openBrief}, ${Rs.viewEligible} or ${Rs.reviewHeld}: done. Where results came from (${Rs.live} or ${Rs.saved}, with the date) is said once above the rows when they all share it. ${Rs.waiting}: the matches start after the brief. ${Rs.pick}: several sites matched; choose one with ${B.useSite} on the brief.`,
      },
      {
        parts: t`${Rs.findPlantsShortcut} and ${Rs.researchCompanyShortcut} beside the title jump to the two forms. For one company by name, use ${Rs.researchCompany}: type it in ${Rs.nameOrDomain} and choose ${Rs.researchButton}; you land on its brief. For local plants, use ${Rs.findSimilar}: describe them in ${Rs.whatToFind}, optionally pick a ${Rs.referenceBrief}, and choose ${Rs.findPlants}; you land on its match list.`,
      },
      {
        parts: t`To resume earlier work: companies you researched by name are listed under ${Rs.yourResearch}, newest first, each with its state; ${Rs.seeAllBriefs} opens the full list. Everything is also under ${Rs.history}: ${Rs.savedSearches}, ${Rs.briefs} and ${Rs.savedRecords} list each saved result with its date. A reference brief also lists its searches under ${B.localMatches}.`,
      },
      {
        parts: t`When a run is empty or unsuccessful: ${Rs.setupNeeded} links to Settings and ${Rs.setupLine} names the fix, while saved research stays open. ${Rs.retry} runs a failed run again (open ${Rs.why} first for the reason). ${Rs.zeroMatches} means the search succeeded and found nothing eligible; ${Rs.reviewHeld} means everything found is held for review.`,
      },
      {
        parts: t`${Rs.editSearch} (under ${Rs.zeroMatches}) opens ${Rs.editHeading}: the same wording, reference and ${Rs.searchName}, with the territory shown, not editable. Change the wording and choose ${Rs.runEdited}: it runs as a new search and the original stays in history. ${Rs.cancelEdit} leaves the form.`,
      },
      {
        parts: t`${Rs.blocked} means a match search cannot start; the line under it says why, usually that its reference brief is not ready, waits on a site choice or has no verified operating facts. Fix that brief first (pick its site, or ${Rs.retry} it); the search runs again on its own once the brief is usable. An interrupted run keeps what it found as a link under its state, ${Rs.soFar} or ${q("Partial brief")}: open it to use those results now; they stay incomplete until the run finishes.`,
      },
    ],
    examples: [
      {
        title: "Worked decision · a workspace without a live research key",
        basis: "saved",
        parts: t`The saved public records ship three references: Mary’s Gone Crackers (Reno, NV), World Pantry (Newark, CA) and True Story Foods (Fairfield, CA). After the batch runs without a key, World Pantry’s brief cell reads ${Rs.setupNeeded} with ${Rs.savedBrief} beneath it, and its matches cell reads ${Rs.setupNeeded} with ${Rs.savedSearched}; Mary’s Gone Crackers shows ${as(Rs.savedMatches, "2 saved matches")}. Open the saved brief to prepare a call now. Once live research is set up in Settings, ${Rs.runPending} refreshes the batch.`,
      },
    ],
    success: t`You know which reference you are working from, its brief or match list is open, and every cell on Research either opens something or says what it is waiting for.`,
    links: [
      { href: "/research", text: "Open Research" },
      { href: "/research#find-similar", text: "Find similar plants" },
    ],
  },
  {
    n: 2,
    id: "read-a-brief",
    title: "Read a Company Brief",
    whenToUse: t`Before you call a reference company, or when you open a brief from Research and need its local matches, the site, the route and one opener. The steps walk through World Pantry’s saved brief, which documents a Newark ship point but not who runs it. A brief from a live run can cite other sources or show another number, so always read the labels on your screen.`,
    steps: [
      {
        parts: t`Open the brief from ${N.research} (${Rs.openBrief} or ${Rs.savedBrief} beside World Pantry). The header says where it came from and when it was researched, and the line under the title says what the site is to you: ${B.identity}. ${B.contactReferenceLink} jumps to its call prep.`,
      },
      {
        parts: t`A reference brief leads with ${B.localMatches}: the plants in the territory that do similar work. ${B.viewEligible} opens them; ${B.reviewHeld} opens the held list when nothing is eligible yet; ${B.editSearch} reopens a search that found nothing. A brief for a site in the territory leads with its call prep instead (on narrow screens, Jump to number and opener skips to it).`,
      },
      {
        parts: t`Under ${B.contactReference}, the call prep for the reference itself (to learn from it, not to sell to it locally) opens with one sourced fact: ${q("Newark, CA is one of three F.O.B. ship points for teapigs wholesale orders (WorldPantry wholesale accounts); the page does not name who operates it.")} Its attribution, ${as(B.attribution, "publisher · year")}, opens the saved excerpt under ${B.evidence}. ${B.ownership} names the operator, World Pantry, then ${B.operatorUnconfirmed}, apart from the partners whose pages were cited.`,
      },
      {
        parts: t`In ${B.evidence}, each source is one row with its publisher, document date and number of excerpts. The Union City excerpt, ${q("WorldPantry.com®/Mariani Returns 2917 Whipple Road Union City, CA 94587")}, is a returns address in another city; the page does not say it is the Newark ship point. Keep the two places apart in your notes.`,
      },
      {
        parts: t`Read the number line: the number, its route type and, right under it, whom to ask for. A ${B.corporateOffice} or Company line reaches someone who can route you, not the site floor, so use it to ask who runs the site. World Pantry’s saved brief shows a ${B.corporateOffice} number, the WorldPantry Wholesale Department: ${q(ROUTE_TYPE_HELP.corporate_office)} A live brief can show another number or type; use the one on your screen.`,
      },
      {
        parts: t`Read ${B.verifyFirst}: ${q("Who operates the Newark location, and what work happens there?")} Ask who operates the site before asking about the work there; ${B.scripts} holds the ${B.followUps} and a voicemail. A verified site reads ${B.sayThis} instead, with ${B.onceRouted} and one question for the person you reach.`,
      },
      {
        parts: t`Read ${B.confirm}: ${q("Site unconfirmed: what happens at Newark, CA and who operates it is not verified by a source.")} Under ${B.site}, the record says ${B.addressNotFound} and is marked ${B.unconfirmedSite} and ${B.siteUnverified}: a place is documented, the operation there is not.`,
      },
      {
        parts: t`Choose the next step. The first action in ${B.localMatches} is the orange primary button: ${B.viewEligible} when the local search has eligible plants, else ${B.reviewHeld} or ${B.editSearch}. ${B.verifySite} opens the site record to qualify World Pantry itself. ${B.addToCampaign} stays secondary on a reference and is disabled, with the reason beside it, while the site is held for review, as Newark is.`,
      },
    ],
    examples: [
      {
        title: "Worked decision · World Pantry, Newark",
        basis: "saved",
        parts: t`In the saved records, World Pantry’s local search, East Bay fulfillment & co-packing, found no eligible facilities, so ${B.localMatches} offers ${B.editSearch}. Choose ${B.verifySite}, call the corporate office with the ${B.verifyFirst} question, and record who operates Newark when you log the call; if someone names a site or an owner, save who told you on the site record (${link("#use-a-facility-record", "Use a facility record")}). For local prospects, choose ${B.editSearch} and describe the fulfillment or kitting work more narrowly (${link("#run-research", "Run or reopen research")}), then keep only facilities whose evidence shows that work (${link("#evaluate-matches", "Evaluate matches")}).`,
      },
    ],
    success: t`You can say which site is documented (a Newark ship point; Union City is a separate returns address), which number is usable (the number under Contact the reference company, read by its type: in the saved brief the corporate office line, to ask who runs Newark), what is unverified (who operates Newark and what work happens there), and what you will do next: verify the site, or open or edit its local search.`,
    links: [{ href: "/research", text: "Open Research" }],
  },
  {
    n: 3,
    id: "evaluate-matches",
    title: "Evaluate matches",
    whenToUse: t`After ${Rs.viewEligible} on Research or ${B.viewEligible} on a brief: you are choosing which local facilities are worth a call.`,
    steps: [
      {
        parts: t`Read the header: the search name, then one line with the counts (“2 eligible · 1 needs review”), the territory, the reference and where the results came from. ${M.criteria} opens what the search looked for, including the facts taken ${M.fromBrief}; on an older saved search, anything the review stopped using is listed there under “No longer used”, with the reason.`,
      },
      {
        parts: t`Open ${M.matchTypes}. ${M.peer}: ${q(MATCH_KIND_HELP.company_peer)} ${M.workflowComparison}: ${q(MATCH_KIND_HELP.workflow_comparison)} ${M.productComparison}: ${q(MATCH_KIND_HELP.product_comparison)} Each row names its kind in small type under ${M.whyItFits}. If none is a peer or workflow comparison, the list opens with “No verified peers”.`,
      },
      {
        parts: t`Narrow the list with ${M.filter} (name, city or workflow), the ${M.kindGroup} chips, the ${M.routeGroup} chips ${M.callable} and ${M.needsNumber}, and ${M.process} (baking, roasting …). On a phone the chips sit behind ${M.filtersToggle}. Chips in one group widen the list; chips in different groups narrow it. ${M.clearFilters} resets.`,
      },
      {
        parts: t`Read each row left to right: the facility and city; ${M.whyItFits}, one sentence with the year of its document, and ${M.packingCaveat} in amber when no source shows the packing; then ${M.contactRoute}: the number with its route type and ${M.askFor} the right person. A number from an old page also reads “Number dated” and its year.`,
      },
      {
        parts: t`Choose ${M.evidenceDetails} for the address, what happens there, what is not confirmed, the ${M.openingQuestion}, the sources and other saved searches (${M.alsoIn}). Check a source before you trust a reason: each document is listed once with its publisher, date and number of excerpts; open it for the excerpts and the original page.`,
      },
      {
        parts: t`${M.needsReview} lists records held out of counts and campaigns. Named businesses come first, each with the fact that is missing and an ${M.askFirst} question. Directory, map, job and tagline pages wait under ${M.sourcesNeedingName}: ${M.nameThisBusiness} opens the record so you can name the business before it can be called.`,
      },
      {
        parts: t`A search with nothing to work reads ${M.zeroMatches} with the reason, and ${M.editSearch} reruns it with new wording as a new search. ${M.removed} keeps rows whose only evidence failed validation; ${M.rejected} keeps rows a rep rejected (on the row or on the site record). Each lists a site once, and neither is counted.`,
      },
      {
        parts: t`Opening is not selecting. The facility name (or ${M.openRecord}) opens its record, and ${F.back} there brings you back with your filters and selection intact. The checkbox (${M.selectRow}) only selects the facility for a campaign.`,
      },
      {
        parts: t`The ${M.selection} bar is one line: ${M.selectionToggle} opens the selected names, where ${M.remove} takes one out and ${M.clearSelection} empties the list. When a filter hides a selected row it adds ${M.hidden} with ${M.showThem}. ${M.addToCampaign} then says exactly what will be added before anything is saved.`,
      },
    ],
    examples: [
      {
        title: "Worked decision · East Bay snack & bakery plants (from Mary’s Gone Crackers)",
        basis: "saved",
        parts: t`Firebrand Artisan Breads is a ${M.peer}: ${q("Baking documented here in 2022.")} with ${M.packingCaveat} beside it. TCHO Chocolate is a ${M.productComparison}: ${q("Chocolate and confectionery documented here in 2021; no shared work step documented.")} Its number is a company line from a page that reads ${q("Number dated 2021")}. Call Firebrand first; treat TCHO as a weaker lead and never describe it as a co-packing or fulfillment peer.`,
      },
    ],
    success: t`For each facility you keep, you can say its kind and why it fits, you have opened at least one of its sources, and the selected names are exactly the facilities you mean to add.`,
    links: [{ href: "/research", text: "Open Research" }],
  },
  {
    n: 4,
    id: "use-a-facility-record",
    title: "Use a facility record",
    whenToUse: t`You opened a facility from a match list, ${B.verifySite} on a brief, or ${Q.facility} on a call, and need its status and the right route before calling.`,
    steps: [
      {
        parts: t`Read the header: the line under the name (${F.inTerritory}), the fit sentence with its source and year, and ${M.packingCaveat} when no source shows the packing. Only status that changes what you do follows: ${F.customer} with the owner, ${F.prospect}, ${F.dnc}, or a hold (${F.needsReview}). ${F.territoryBasis} shows how the territory was decided and when it was checked.`,
      },
      {
        parts: t`Under ${F.callPrep}, read the number, its route type (such as ${F.companyLine}) and the clock where it rings. The routing instruction right under the number says whom to ask for. Caveats follow in amber, then one line that names where the number came from before its dates (${F.published} · ${F.pageDateUnknown} · ${F.retrieved}). On narrow screens, ${F.jump} skips there.`,
      },
      {
        parts: t`${F.sayThis} is the reception line to read. ${F.onceRouted} is the one question for the person you are put through to, with its caveat when the packing is unconfirmed. ${F.why} shows the match from the search you came from first; ${F.alsoMatched} folds the others.`,
      },
      {
        parts: t`${F.contacts} lists every route with its origin: ${F.published} has a documented source, ${F.repConfirmed} was confirmed by a rep, ${F.callConfirmed} came from a call. ${F.routeDetails} on each route holds its full citation, what its type means, any earlier label, and Retire.`,
      },
      {
        parts: t`To correct a contact, choose ${F.correct} beside it (or ${F.addOrCorrect}), fix ${F.name}, ${F.title}, ${F.roleToAskFor} or ${F.phone}, set ${F.source} (${F.enteredByMe}, ${F.repConfirmed} or ${F.learnedOnCall}) and choose ${F.saveContact}. Your correction keeps its source and wins over research. A name marked ${F.nameNeedsReview} offers ${F.useName}, ${F.nameCorrect} and ${F.notPerson}.`,
      },
      {
        parts: t`When the record is held, the banner says why. A page that names no business reads ${F.verifyIdentity}: the missing evidence, then the question to ask, said only there. In the call prep, ${F.verifyFirst} gives the greeting and ${F.askAbove} points back to that question. Choose ${F.confirm}, ${F.useName}, ${F.notSameSite} or ${F.reject} (it asks once more). A name you set is not proof of the work: the site still needs a source before it counts as a match. A rejected facility moves to ${M.rejected} on its match lists.`,
      },
      {
        parts: t`Without Apollo, ${F.apollo} says ${F.apolloSetup}: call the published route, ask for the role shown, and add the person you learn with ${F.addOrCorrect} (${F.source}: ${F.learnedOnCall}). With Apollo, choose ${F.findPeople}, pick one person and ${F.enrich}; those details read ${F.apolloBasis}.`,
      },
      {
        parts: t`${F.dncSection} holds ${F.markDnc} (with a reason) and ${F.removeDnc}. A do-not-contact account is suppressed in every campaign and in the queue.`,
      },
    ],
    examples: [
      {
        title: "Worked decision · Firebrand Artisan Breads, Alameda Point bakery",
        basis: "saved",
        parts: t`The record reads ${as(F.inTerritory, "Alameda, CA · In territory · Alameda Point")}. Its fit, ${q("Baking documented here in 2022.")}, rests on the City of Alameda’s 2022 equipment list: documented then, not confirmed today. Its number is a ${F.companyLine} from the company’s site footer, ${F.published}: ${q(ROUTE_TYPE_HELP.company_line)} The routing instruction reads ${q("Company line · Ask for the Alameda Point bakery, then the production or packing manager")}. Once routed, ask ${q("How do finished loaves get packed for wholesale orders today?")} — the packing method is unconfirmed.`,
      },
    ],
    success: t`You know the zone, the CRM and do-not-contact status, which route you will use, whom to ask for and how old its source is, and any correction you made is saved with its source.`,
    links: [{ href: "/research", text: "Open Research" }],
  },
  {
    n: 5,
    id: "build-a-campaign",
    title: "Build and resume a campaign",
    whenToUse: t`You have chosen facilities on a match list, or one on a brief or record, and want them in a call queue; or you are coming back to a list you started.`,
    steps: [
      {
        parts: t`On a match list, tick ${M.selectRow} for each eligible facility, or ${M.selectAll}. Rows under ${M.needsReview} have no checkbox.`,
      },
      {
        parts: t`Check the selection bar: ${M.selectionToggle} opens the names, where you can ${M.remove} any; ${M.showThem} lists the rows a filter hides.`,
      },
      {
        parts: t`Choose ${M.addToCampaign}. The dialog (${C.dialog}) says what will be added before anything is saved: held records by name, a same-site record counted once, and any site outside the territory, a reference site or one marked do not contact, each named.`,
      },
      {
        parts: t`For a new list, keep or edit ${C.campaignName} (it starts as the search’s name) and choose ${C.create}. For a list you have, choose ${C.addToExisting}; when everything is already there it reads ${C.alreadyIn}. On a brief or record, ${B.addToCampaign} works the same way for that one site.`,
      },
      {
        parts: t`Read the result line. When something was added it reads ${C.added}, then how many were ${C.already} and ${C.held}. When every site was there before it reads ${q("All N already in <campaign>")} or ${q("Already in <campaign>")}; when every site was held, ${q("None added to <campaign>")}. Held facilities are named with their reason and were not added; two records of the same site are counted once; adding the same facilities again never adds them twice.`,
      },
      {
        parts: t`Choose ${C.openQueue} to start calling that campaign at the first facility you added.`,
      },
      {
        parts: t`To resume, open ${N.campaigns} and choose the campaign’s name (${C.listName}). It opens on ${C.callsView}; ${C.members} reorders or removes sites and ${C.addMore} goes back to the list you used. On ${N.calls}, the ${Q.scope} menu picks the same queue.`,
      },
    ],
    examples: [
      {
        title: "Worked decision · adding a site that is already there",
        basis: "sample",
        parts: t`You select Example Kitting Co. and Example Bakery Co.; Example Bakery Co. is already in “Example bakery calls”. In the dialog that campaign reads ${as(C.addToExisting, "Add 1 to Example bakery calls")} with ${q("1 already in this campaign")} beneath it. Choose it: the result reads ${q("Added 1 to Example bakery calls · 1 already in campaign")}, one new site and nothing doubled. Choose ${C.openQueue}.`,
      },
    ],
    success: t`The dialog showed the counts you expected before you saved, any held record is named with its reason, and ${C.openQueue} opens that campaign’s queue.`,
    links: [
      { href: "/campaigns", text: "Open Campaigns" },
      { href: "/research", text: "Open Research" },
    ],
  },
  {
    n: 6,
    id: "call-and-log",
    title: "Call and log an outcome",
    whenToUse: t`During a call block, with a campaign queue or ${N.calls} open.`,
    steps: [
      {
        parts: t`Open ${N.calls} (or ${C.openQueue} for one campaign). With nothing to call yet, Calls offers one next step from your research, such as ${Q.startShortcut} (${Q.findOtherPlants} starts a new search); opening it never adds or dials anyone. A campaign whose queue is worked through offers ${q("Call another campaign")} with how many each has left to call.`,
      },
      {
        parts: t`Pick the queue in the ${Q.scope} menu (it reads ${Q.allCampaigns} or a campaign’s name) and narrow it with ${Q.chipAll}, ${Q.chipCallbacks}, ${Q.chipReferrals} or ${Q.chipNew}. Due callbacks come first, then referrals, then new facilities.`,
      },
      {
        parts: t`Choose a facility in the queue list (${Q.toCall}). The panel shows why it is up now, then the number with ${Q.call} and ${Q.copy}, and right under the number the routing line, which says whom to ask for (for example ${q("Company line · Ask for the production or packing manager")}). Your last note sits above the opener.`,
      },
      {
        parts: t`The queue only offers facilities with a working number. One without waits below the queue under ${Q.needsNumber}, with what to do: ${q("Number retired — find a new route")}, or for a due callback ${q("Callback due 10:00 AM PT — find a working number")}. Open it from its link, add the number with ${F.addOrCorrect} (${link("#use-a-facility-record", "Use a facility record")}), then come back to ${N.calls}: it rejoins the queue.`,
      },
      {
        parts: t`${Q.say} holds the opener: the reception line, then ${Q.onceRouted} with the one question for the person you reach, and its caveat in amber. ${Q.opener} is the line to read; ${Q.followUps} and ${Q.voicemail} hold the rest, and ${Q.openBrief} has the full brief.`,
      },
      {
        parts: t`Dial with ${Q.call} (opens your phone app) or ${Q.copy} (for a softphone). Either one is logged as a dial, not an attempt: the panel says ${Q.dialNote}`,
      },
      {
        parts: t`When the call ends, choose ${Q.logOutcome} (${Q.call} opens it for you). Pick one ${O.group}: ${O.noAnswer}, ${O.voicemail}, ${O.wrongNumber}, ${O.gatekeeper}, ${O.live}, ${O.referral}, ${O.callbackAgreed}, ${O.meeting} or ${O.disqualified}. Add what applies: ${O.whoAnswered}, ${O.notes} and ${O.learned}; ${O.wrongWhat} for a wrong number; a ${O.reason} for a disqualification; ${O.dnc} if they asked not to be called.`,
      },
      {
        parts: t`Choose ${O.save}. “Saved · …” confirms it and the next call opens; the attempt counts only now. If you see ${O.notSaved}, choose ${O.retry}: the same save is sent again, never twice. ${O.cancel} discards the outcome after asking; an unsaved draft survives a reload.`,
      },
    ],
    examples: [
      {
        title: "Worked decision · a dial is not an attempt",
        basis: "sample",
        parts: t`You choose ${Q.call}, nobody answers, and you move on without saving: Pilot metrics count one dial and no attempt. Choose ${Q.logOutcome}, ${O.noAnswer}, then ${O.save}: now it is one completed attempt, and the facility moves to ${Q.done} marked ${q("Logged · No answer")}.`,
      },
    ],
    success: t`“Saved · …” confirms the save, the next call is on screen, and the facility lands where its outcome sends it. ${O.noAnswer}, ${O.voicemail}, ${O.gatekeeper}, ${O.live} or a ${O.referral} with no later callback: under ${Q.done}, marked ${q("Logged · <outcome>")}, with your note in its ${Q.history}. A callback for later: under ${Q.upcoming} with its time. ${O.meeting} (a handoff is drafted) or ${O.disqualified}: off the queue, counted as “Closed”; ${O.dnc}: off every queue. A ${O.wrongNumber} that retired its last number: under ${Q.needsNumber}.`,
    links: [{ href: "/calls", text: "Open Calls" }],
  },
  {
    n: 7,
    id: "referrals-callbacks-meetings",
    title: "Handle referrals, callbacks, and meetings",
    whenToUse: t`Someone gives you a name, asks you to call back at a set time, or agrees to a meeting.`,
    steps: [
      {
        parts: t`Referral: in ${Q.logOutcome}, choose ${O.referral} (or turn on ${O.referralToggle} after ${O.gatekeeper}, ${O.live} or ${O.callbackAgreed}). Fill ${O.askName} and ${O.roleTitle} for the person you were sent to, ${O.referredByName} and ${O.referrerRole} for who sent you, and ${O.directLine} if they gave one.`,
      },
      {
        parts: t`Callback: turn on ${O.addCallback} (${O.callbackAgreed} opens it on its own). Fill ${O.date} and ${O.time}; ${O.zone} starts on the facility’s own zone, so keep the zone the person used. Add a ${O.window} and the ${O.agreedAction}; with a referral, ${O.callBack} says whom you will call.`,
      },
      {
        parts: t`Choose ${O.save}. The confirmation names the referral and the callback time.`,
      },
      {
        parts: t`When it is due and has a working number, ${N.calls} lists it first and under ${Q.chipCallbacks}. The panel opens with ${Q.callbackDue}, then the person, ${Q.referredBy} with the date, and your earlier notes. Callbacks not yet due wait under ${Q.upcoming}, each with its time, person and who referred you. A due callback with no working number waits under ${Q.needsNumber} instead, reading ${q("Callback due 10:00 AM PT — find a working number")}: open it, add the number, and it comes back first.`,
      },
      {
        parts: t`If the campaign you are in has nothing left but another has callbacks due, its empty queue offers ${q("Resume N callbacks due")}, which opens the campaign with the most of them.`,
      },
      {
        parts: t`Meeting: choose ${O.meeting}, fill ${O.date}, ${O.time}, ${O.zone}, ${O.territoryRep}, ${O.interest} and ${O.meetingNotes}, then ${O.save}. A handoff is drafted for the territory rep.`,
      },
      {
        parts: t`Open ${N.handoffs} and choose the facility. The summary leads with ${H.summaryCommitment} (the agreed next step), ${H.summaryContact}, ${H.summaryMeeting} and ${H.summaryOwner}; an owner left blank reads ${H.unassigned}, other blanks read ${H.notRecorded}. ${H.agreedNextStep} and ${H.researchToVerify} have their own fields. Edit, then ${H.save}, ${H.markReviewed}, ${H.copy} or ${H.downloadCsv}. ${H.exportCsv} on the list downloads every handoff.`,
      },
    ],
    examples: [
      {
        title: "Worked decision · a referral with a callback",
        basis: "sample",
        parts: t`The receptionist at Example Kitting Co. says Jane Doe, the fulfillment lead, is in Thursday after 10 Pacific. Choose ${O.referral}; enter Jane Doe and Fulfillment lead, and Receptionist as ${O.referrerRole}; turn on ${O.addCallback} for Thursday, 10:00 AM, Pacific, ${O.window} “after 10”; ${O.save}. On Thursday the queue row reads ${q("Callback · 10:00 AM PT")}, and the panel names Jane Doe, who referred you and your note.`,
      },
    ],
    success: t`The callback comes back at the right local time with the referred person, who sent you and your notes; a booked meeting has a handoff with its time, contact, agreed next step and owner; the CSV downloads.`,
    links: [
      { href: "/calls", text: "Open Calls" },
      { href: "/handoffs", text: "Open Handoffs" },
    ],
  },
  {
    n: 8,
    id: "metrics-and-setup",
    title: "Read pilot metrics and manage setup",
    whenToUse: t`At the end of a day or week, to see how many attempts reached someone and opened a next step. Admins: when live research, contact lookup, the territory or CRM data need attention.`,
    steps: [
      {
        parts: t`Open ${N.metrics} (beside the tabs, or under ${N.more} on narrow screens) and choose a ${Me.range}: ${Me.all}, ${Me.today}, ${Me.week} or ${Me.month}.`,
      },
      {
        parts: t`Read the lead figures: ${Me.attempts} (calls with a saved outcome), ${Me.reached} and ${Me.nextStep}. The last two show their denominator in words, such as ${q("12 of 40 completed attempts (30%)")}: a share of the completed attempts in that range.`,
      },
      {
        parts: t`${Me.dials}, the quieter figure beside them, counts ${Q.call} and ${Q.copy} actions. They are not attempts: an attempt counts once its outcome is saved. The line under the figures says this once; ${Me.howCounted} holds the full rules.`,
      },
      {
        parts: t`A range with nothing saved says ${Me.empty} and offers ${Me.openCalls}. ${Me.tables} lists every measure with its count, denominator and rate, and each outcome’s share.`,
      },
    ],
    examples: [],
    sections: [
      {
        id: "admin-setup",
        title: "Admin: provider status, territory and CRM import",
        whenToUse: t`You set up or maintain the workbench. Reps rarely need this.`,
        steps: [
          {
            parts: t`Open ${N.settings}. Under ${S.providers}, ${S.live} shows ${S.configured} or ${S.setupNeeded} with the exact fix; ${S.contactLookup} and ${S.geocoding} are optional. Keys are never shown.`,
          },
          {
            parts: t`Under ${S.territory}, each zone is listed with its ZIP codes, neighborhoods and polygon. ${S.edit} opens one zone; ${S.details} holds the name, state and ${S.searchPlaces}; ${S.polygon} holds coordinates. ${S.addZone} adds a zone and ${S.save} keeps your changes.`,
          },
          {
            parts: t`Under ${S.crm}, choose a file in ${S.file}, then ${S.preview}. Check the matched rows, resolve any that need a choice, then ${S.import} (or ${S.cancel}). The rows stay on this computer and never go into search queries.`,
          },
        ],
        success: t`Providers show the state you expect, ${S.noUnsaved} appears after ${S.save}, and an import reports what it added.`,
      },
    ],
    success: t`You can say how many completed attempts in the range reached a person and opened a next step, out of what denominator, and why dials are counted apart.`,
    links: [
      { href: "/metrics", text: "Open Pilot metrics" },
      { href: "/settings", text: "Open Settings" },
      { href: "/settings#territory", text: "Territory settings" },
      { href: "/settings#crm-import", text: "CRM import" },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Quick start labels (UG5): every bold run on the Workflow tab maps to a control on its page                         */
/* ------------------------------------------------------------------ */

/** Controls the Quick start may print in bold (steps.ts and the adapted step 1, researchState.ts). */
const QUICK_START_CONTROLS: readonly GuideControl[] = [
  N.research,
  N.calls,
  Rs.reference,
  Rs.runFirst,
  Rs.openBrief,
  Rs.viewEligible,
  Rs.reviewHeld,
  Rs.zeroMatches,
  Rs.savedBrief,
  Rs.savedMatches,
  Rs.savedSearched,
  Rs.soFar,
  Rs.pick,
  Rs.setupNeeded,
  Rs.queued,
  Rs.running,
  Rs.why,
  Rs.retry,
  M.evidenceDetails,
  M.selectRow,
  M.addToCampaign,
  Q.call,
  Q.logOutcome,
  O.referral,
  O.addCallback,
  O.save,
];

function controlMatches(c: GuideControl, label: string): boolean {
  return c.pattern ? new RegExp(c.name).test(label) : c.name === label;
}

/**
 * The guide control a Quick start bold label names, or null. The one action under the Research title ("Retry <run>",
 * "Run pending research") reads as the Research screen's retry or batch action.
 */
export function quickStartControl(label: string): GuideControl | null {
  const hit = QUICK_START_CONTROLS.find((c) => controlMatches(c, label));
  if (hit) return hit;
  if (/^Retry\b/.test(label)) return Rs.retry;
  if (label === Rs.runPending.label) return Rs.runPending;
  return null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Where imported CRM rows go, as the admin-setup step says it. Locally: the sentence the guide always had. On Vercel
 * the rows are stored in the deployment's database (Turso, or the instance's temporary file), not on anyone's computer,
 * as Settings → CRM import also says (src/lib/hosting.ts importLeadText).
 */
export const CRM_ROWS_TEXT: Readonly<Record<Hosting, string>> = {
  local: "The rows stay on this computer and never go into search queries.",
  vercel: "The rows go into this deployment’s database and never go into search queries.",
};

/**
 * The guide for where the workbench runs (the server passes the hosting down; the browser cannot read VERCEL).
 * Locally it is GUIDE_CHAPTERS itself, unchanged. On Vercel the sentence that places imported rows on "this computer"
 * reads as CRM_ROWS_TEXT.vercel; every other run of text and every control stays as it is.
 */
export function guideChaptersFor(hosting: Hosting): readonly GuideChapter[] {
  if (hosting !== "vercel") return GUIDE_CHAPTERS;
  return (vercelChapters ??= swapCrmRowsText());
}

let vercelChapters: readonly GuideChapter[] | null = null;

function swapCrmRowsText(): readonly GuideChapter[] {
  const swap = (parts: GuideText[]): GuideText[] => parts.map((p) => (typeof p === "string" ? p.replace(CRM_ROWS_TEXT.local, CRM_ROWS_TEXT.vercel) : p));
  const steps = (list: GuideStep[]): GuideStep[] => list.map((x) => ({ ...x, parts: swap(x.parts) }));
  return GUIDE_CHAPTERS.map((ch) => ({
    ...ch,
    whenToUse: swap(ch.whenToUse),
    steps: steps(ch.steps),
    examples: ch.examples.map((e) => ({ ...e, parts: swap(e.parts) })),
    success: swap(ch.success),
    ...(ch.sections ? { sections: ch.sections.map((sec) => ({ ...sec, whenToUse: swap(sec.whenToUse), steps: steps(sec.steps), success: swap(sec.success) })) } : {}),
  }));
}

/** The steps to show for this workspace (fresh: batch not launched). */
export function chapterSteps(ch: Pick<GuideChapter, "steps">, fresh: boolean): GuideStep[] {
  return ch.steps.filter((s) => !s.when || s.when === (fresh ? "fresh" : "launched"));
}

/** Every text run of a chapter (all variants, sections and examples). */
export function chapterTexts(ch: GuideChapter): GuideText[] {
  return [
    ...ch.whenToUse,
    ...ch.steps.flatMap((s) => s.parts),
    ...ch.examples.flatMap((e) => e.parts),
    ...ch.success,
    ...(ch.sections ?? []).flatMap((s) => [...s.whenToUse, ...s.steps.flatMap((x) => x.parts), ...s.success]),
  ];
}

/** Every control a chapter names (in order, duplicates kept). */
export function chapterControls(ch: GuideChapter): GuideControl[] {
  return chapterTexts(ch).flatMap((p) => (typeof p === "object" && "control" in p ? [p.control] : []));
}

/** Every internal link a chapter carries: its screen links and the links inside its text. */
export function chapterLinks(ch: GuideChapter): string[] {
  return [...ch.links.map((l) => l.href), ...chapterTexts(ch).flatMap((p) => (typeof p === "object" && "link" in p ? [p.link] : []))];
}

/** Plain text of a run of guide text (for search, tests and copy). */
export function guideText(parts: readonly GuideText[]): string {
  return parts
    .map((p) => (typeof p === "string" ? p : "control" in p ? (p.text ?? p.control.label) : "quote" in p ? `“${p.quote}”` : p.text))
    .join("");
}
