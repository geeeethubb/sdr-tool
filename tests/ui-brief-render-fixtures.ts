/**
 * Builders for the brief and facility render tests (not a test file itself). Every business here is a labeled
 * fixture (".fixture.example" domains, 555-01xx numbers); the shapes copy the observed records (a reference plant
 * outside the territory with a filing-sourced site line and a direct line; an unresolved ship point reached through a
 * corporate number; a bakery whose footer number was re-typed as a company line and whose equipment list is from an
 * older city record).
 */
import type {
  BriefView,
  CallPrepView,
  ContactView,
  EvidenceView,
  FacilityDetail,
  MatchReasonView,
  RouteView,
  SourceView,
} from "../src/lib/api-types";
import type { BriefContent } from "../src/lib/types";

/** Pinned clock for date wording ("Documented in 2022" depends on the age of the source). */
export const NOW = new Date("2026-11-19T17:00:00.000Z");

export function src(id: string, over: Partial<SourceView> = {}): SourceView {
  return {
    id: `src_${id}`,
    url: `https://${id}.fixture.example/page`,
    title: `Page ${id}`,
    domain: `${id}.fixture.example`,
    provider: "saved",
    provenance: "saved",
    publishedAt: null,
    retrievedAt: "2026-11-18T12:00:00.000Z",
    ...over,
  };
}

export function ev(id: string, over: Partial<EvidenceView> = {}): EvidenceView {
  return {
    id,
    field: "process",
    claim: `Claim ${id}`,
    value: null,
    status: "published",
    quote: `Quote ${id}`,
    observedAt: "2026-11-18T12:00:00.000Z",
    retrievedAt: null,
    provenance: "saved",
    source: src(id),
    ...over,
  };
}

const FILING = src("filing", {
  url: "https://filing.fixture.example/board-packet.pdf",
  domain: "filing.fixture.example",
  title: "State expansion filing (Fixture)",
  publishedAt: "2025-08-07T12:00:00.000Z",
});

export const SITE_QUESTION = "Who owns the step between finished crackers and shipping cases at the Reno plant?";
export const SWITCHBOARD = "Hi, this is Nick with Formic. Who oversees packaging at the Reno plant?";
export const OPERATOR = `Hi, this is Nick with Formic — quick question about the Reno plant. ${SITE_QUESTION}`;
export const KEY_UNKNOWN = "Packaging step unconfirmed: no source says how crackers get into shipping cases at Reno, NV.";

/** Reference plant outside the territory: verified site, direct line, one derived East Bay search. */
export function referenceBrief(over: Partial<BriefView> = {}, content: Partial<BriefContent> = {}): BriefView {
  const c: BriefContent = {
    headline: "Reno, NV cracker plant operated by Ridge Baking (Fixture)",
    site: {
      facilityId: "fac_ref",
      whatHappensHere: { text: "Production plant — crackers", status: "published", evidenceIds: ["e_site"] },
      facilityType: "production_plant",
      address: "9480 N Virginia St., Reno, NV 89506",
      territoryLabel: "Outside East Bay waterfront (Reno, NV) — named lookup",
    },
    companies: {
      brand: { orgId: "org_b", name: "Ridge Crackers (Fixture)" },
      operator: { orgId: "org_o", name: "Ridge Baking (Fixture)" },
      parent: { orgId: null, name: null },
      relationshipNotes: [{ text: "Ridge Baking operates the plant for the brand.", status: "published", evidenceIds: ["e_rel"] }],
    },
    worthDiscussing: {
      tags: [
        { kind: "product", value: "crackers", status: "published" },
        { kind: "work_step", value: "case packing", status: "hypothesis" },
      ],
      workSteps: [{ text: "Bags? — stated company-wide; not confirmed at this site", status: "hypothesis", evidenceIds: ["e_weak"] }],
      openQuestions: ["Is case packing done by hand today?"],
    },
    whoKnowsTheWork: {
      targetRoles: ["Packaging manager", "Plant manager"],
      contacts: [
        { contactId: "ct_dan", label: "Dana Rivers — Director, Engineering", status: "published" },
        { contactId: "ct_bad", label: "Before Lee Park — automation engineer", status: "published" },
        { contactId: "ct_place", label: "Camp Hill — Operations", status: "published" },
      ],
      bestRoute: { routeId: "rt_direct", summary: "Direct business line (289) 555-0100 · Dana Rivers · published Aug 7, 2025", routeType: "direct_line", sourceDate: "2025-08-07" },
      emailFallback: null,
    },
    talkTrack: {
      switchboardOpener: SWITCHBOARD,
      operatorOpener: OPERATOR,
      followUps: ["Is that step done by hand today, or is there equipment on it?"],
      voicemail: "Hi, this is Nick with Formic. I'm trying to reach whoever handles packaging at the Reno plant.",
      question: SITE_QUESTION,
    },
    formic: { internalCustomers: [], publicDeployments: [], possibleIntroductions: [] },
    peers: [{ facilityId: "fac_peer", name: "Harbor Bakery (Fixture) — Alameda site", kind: "company_peer", reason: "Same product family" }],
    strongestEvidence: { text: "Reno facility address in the expansion filing.", status: "published", evidenceIds: ["e_addr"] },
    keyUnknown: KEY_UNKNOWN,
    nextStep: "Call Dana Rivers on the direct business line and ask who owns case packing.",
    ...content,
  };
  return {
    id: "brf_ref",
    runId: null,
    query: "Ridge Crackers",
    orgName: "Ridge Crackers (Fixture)",
    facilityId: "fac_ref",
    facilityName: "Ridge Crackers (Fixture) — Reno plant",
    city: "Reno",
    state: "NV",
    territoryStatus: "outside",
    status: "ready",
    provenance: "live",
    asOf: "2026-11-19T12:00:00.000Z",
    headline: c.headline,
    updatedAt: "2026-11-19T12:00:00.000Z",
    content: c,
    candidates: [],
    evidence: [
      ev("e_site", { field: "facility_type", claim: "Facility type: production plant", quote: "DESCRIPTION OF OPERATIONS Cookie and Cracker Manufacturing", source: FILING, scope: "site", acceptance: "accepted" }),
      ev("e_addr", { field: "address", claim: "Street address", value: "9480 N Virginia St., Reno, NV 89506", quote: "9480 N Virginia St.", source: FILING, scope: "site", acceptance: "accepted" }),
      ev("e_rel", { field: "relationship", claim: "Operator relationship", quote: "Ridge Baking operates the Reno plant", source: FILING }),
      ev("e_weak", { field: "pack_format", claim: "Pack format: bags", quote: "- [Snack Packs](https://ridge.fixture.example/snacks)", acceptance: "weak", acceptanceReason: "Own-site menu link", scope: "company" }),
      // The same excerpt saved twice (two runs read the same page): grouped once for display, both rows kept.
      ev("e_dup1", { field: "product", claim: "Product: crackers", quote: "We bake crackers in Reno.", source: src("about") }),
      ev("e_dup2", { field: "product", claim: "Product: crackers", quote: "We bake  crackers in Reno.", source: src("about"), retrievedAt: "2026-11-19T12:00:00.000Z", provenance: "live" }),
    ],
    run: null,
    derivedSearches: [{ id: "ss_snack", name: "East Bay snack & bakery plants", resultCount: 7, status: "succeeded" }],
    ...over,
  };
}

/** Unresolved ship point: no street address, unconfirmed type, a corporate number, a site-verification question. */
export const VERIFY_QUESTION =
  "Hi, this is Nick with Formic. I saw Newark listed as a shipping point. Does your team operate a site there, and who could confirm what work happens there?";

export function unresolvedBrief(content: Partial<BriefContent> = {}, over: Partial<BriefView> = {}): BriefView {
  const base = referenceBrief();
  const c: BriefContent = {
    ...base.content,
    headline: "Newark, CA site linked to Pantry Fulfillment (Fixture) (type unconfirmed)",
    site: {
      facilityId: "fac_ship",
      whatHappensHere: { text: "Unconfirmed site — Newark is listed as a ship point; the page does not name who operates it.", status: "hypothesis", evidenceIds: [] },
      facilityType: "unconfirmed",
      address: null,
      territoryLabel: "Outside East Bay waterfront (Newark, CA) — named lookup",
    },
    whoKnowsTheWork: {
      targetRoles: ["Operations lead"],
      contacts: [],
      bestRoute: { routeId: "rt_corp", summary: "Corporate office (516) 555-0181", routeType: "corporate_office", sourceDate: "2026-11-18" },
      emailFallback: null,
    },
    talkTrack: {
      switchboardOpener: "Hi, this is Nick with Formic. Who oversees packaging at the Newark site?",
      operatorOpener: "Hi, this is Nick with Formic — quick question about the Newark site. Who oversees packing when the same assortment runs for several customers?",
      followUps: [],
      voicemail: "",
      question: "Who oversees packing when the same assortment runs for several customers?",
      siteVerified: false,
      verifyQuestion: VERIFY_QUESTION,
    },
    strongestEvidence: {
      text: "A California returns address is 2917 Whipple Road, Union City; whether it is the Newark ship point is not stated.",
      status: "published",
      evidenceIds: ["e_returns"],
    },
    keyUnknown: "Site unconfirmed: what happens at Newark, CA and who operates it is not verified by a source.",
    nextStep: "Call the corporate office (516) 555-0181 and ask who operates the Newark shipping point.",
    ...content,
  };
  return {
    ...base,
    id: "brf_ship",
    query: "Pantry Fulfillment",
    orgName: "Pantry Fulfillment (Fixture)",
    facilityId: "fac_ship",
    facilityName: "Pantry Fulfillment (Fixture) — Newark, CA operation",
    city: "Newark",
    state: "CA",
    headline: c.headline,
    content: c,
    evidence: [ev("e_returns", { field: "address", claim: "Returns address", value: "2917 Whipple Road, Union City, CA 94587", quote: "2917 Whipple Road / Union City, CA 94587", scope: "company" })],
    derivedSearches: [{ id: "ss_fulfill", name: "East Bay fulfillment & co-packing", resultCount: 2, status: "succeeded" }],
    ...over,
  };
}

export function route(id: string, over: Partial<RouteView> = {}): RouteView {
  return {
    id,
    facilityId: "fac_x",
    contactId: null,
    routeType: "facility_switchboard",
    label: null,
    phone: { id: `ph_${id}`, e164: "+15105550142", display: "(510) 555-0142", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
    email: null,
    webUrl: null,
    status: "active",
    retiredReason: null,
    retiredAt: null,
    provenance: "saved",
    sourceDate: "2026-11-18",
    sourceUrl: null,
    callable: true,
    ...over,
  };
}

export function contact(id: string, over: Partial<ContactView> = {}): ContactView {
  return {
    id,
    facilityId: "fac_x",
    fullName: null,
    title: null,
    targetRole: null,
    roleCategory: "other",
    status: "active",
    provenance: "saved",
    email: null,
    referredBy: null,
    routes: [],
    evidenceStatus: "published",
    ...over,
  };
}

export function matchReason(searchId: string, over: Partial<MatchReasonView> = {}): MatchReasonView {
  return {
    searchId,
    searchName: `Search ${searchId}`,
    referenceOrgName: null,
    referenceBriefId: null,
    matchKind: "workflow_comparison",
    reason: `Reason for ${searchId}`,
    sharedWorkflow: null,
    unconfirmed: [],
    evidence: [],
    provenance: "saved",
    createdAt: "2026-11-18T12:00:00.000Z",
    ...over,
  };
}

const CITY = src("city", {
  url: "https://city.fixture.example/agreement.pdf",
  domain: "city.fixture.example",
  title: "City business assistance agreement (Fixture)",
  publishedAt: "2022-09-20T12:00:00.000Z",
});
const BAKERY = src("bakery", { url: "https://harbor-bakery.fixture.example/contact", domain: "harbor-bakery.fixture.example", title: "Contact" });
const EQUIPMENT_QUOTE = "Equipment: flow wrapper, bread slicer";

/** A bakery inside the territory: footer number re-typed as a company line, 2022 equipment, two searches. */
export function facilityDetail(over: Partial<FacilityDetail> = {}, fac: Partial<FacilityDetail["facility"]> = {}): FacilityDetail {
  const equip1 = ev("e_eq1", { field: "equipment", claim: "Equipment: flow wrapper", quote: EQUIPMENT_QUOTE, source: CITY, scope: "historical" });
  const equip2 = ev("e_eq2", { field: "work_step", claim: "Work step: slicing", quote: EQUIPMENT_QUOTE, source: CITY, scope: "historical" });
  const phone = ev("e_phone", { field: "phone", claim: "Company number (site footer): (510) 555-0142", quote: "(510) 555-0142", source: BAKERY });
  const addr = ev("e_addr", { field: "address", claim: "Street address", value: "707 W. Tower Avenue", quote: "707 W. Tower Avenue, Suite A", source: CITY });
  return {
    facility: {
      id: "fac_x",
      name: "Harbor Bakery (Fixture) — Alameda Point bakery",
      operatorName: "Harbor Bakery (Fixture)",
      brandName: null,
      addressLine: "707 W. Tower Avenue, Suite A",
      city: "Alameda",
      state: "CA",
      zip: "94501",
      facilityType: "production_plant",
      territoryStatus: "inside",
      provenance: "saved",
      isDemo: true,
      crmStatus: "unknown",
      accountOwner: null,
      dnc: false,
      leadStatus: "new",
      bestPhone: { id: "ph_rt_footer", e164: "+15105550142", display: "(510) 555-0142", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
      callable: true,
      website: "https://harbor-bakery.fixture.example/",
      timezone: "America/Los_Angeles",
      lat: null,
      lng: null,
      territory: { status: "inside", method: "address", zone: "Alameda Point", evidence: "Street address in ZIP 94501 (Alameda Point)", checkedAt: "2026-11-19T12:00:00.000Z" },
      facilityTypeStatus: "published",
      operatorOrgId: "org_hb",
      brandOrgId: null,
      parentOrgId: null,
      parentName: null,
      aliases: ["Harbor Bread"],
      dncReason: null,
      territoryZone: "Alameda Point",
      ...fac,
    },
    tags: [
      { kind: "product", value: "bread", status: "published" },
      { kind: "work_step", value: "case packing", status: "hypothesis" },
    ],
    contacts: [
      contact("ct_ceo", { fullName: "Matt Example", title: "CEO (as of the 2022 agreement)", roleCategory: "executive", nameStatus: "ok" }),
      contact("ct_role", { targetRole: "Production / packing manager", roleCategory: "plant_ops", evidenceStatus: "hypothesis", nameStatus: "role_only" }),
    ],
    routes: [
      route("rt_footer", {
        label: "Company number (site footer)",
        routeType: "company_line",
        routeTypeOriginal: "facility_switchboard",
        routeTypeReason: "The number is printed in the site footer with no site address",
        basis: "published",
        sourceUrl: BAKERY.url,
        phone: { id: "ph_rt_footer", e164: "+15105550142", display: "(510) 555-0142", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
      }),
    ],
    evidence: [phone, addr, equip1],
    matchReasons: [
      matchReason("ss_records", { searchName: "Saved East Bay public records", reason: "A 2022 city record lists a flow wrapper and bread slicer.", evidence: [equip1] }),
      matchReason("ss_snack", {
        searchName: "East Bay snack & bakery plants",
        matchKind: "company_peer",
        sharedWorkflow: "Wrapped product into retail cases",
        reason: "Makes bread and baked goods; a 2022 city record documents flow wrapping on site.",
        referenceOrgName: "Ridge Crackers (Fixture)",
        referenceBriefId: "brf_ref",
        unconfirmed: ["Case packing?"],
        evidence: [equip1, equip2],
      }),
    ],
    briefs: [],
    campaigns: [],
    history: [],
    followUps: [],
    crm: { status: "unknown", owner: null, rows: [] },
    formicReferences: [],
    ...over,
  };
}

/* ------------------------------------------------------------------ */
/* Call prep (pilot pass, docs/pilot/IMPLEMENTATION_PLAN.md UB3/UB4/UB7) */
/* ------------------------------------------------------------------ */

/** The configured rep name in these fixtures (from configuration in the app, never a literal in components). */
export const REP = "Sam Rep (Fixture)";
export const FIT_TEXT = "Baking and mixing documented here in 2022.";
export const GUARDED_QUESTION = "How do finished loaves get packed for wholesale orders today?";
export const ROUTING = "Company line · Ask for the Alameda Point bakery, then the production or packing manager";
export const OPENER = `Hi, this is ${REP} with Formic. I'm trying to reach whoever oversees packing at the Alameda Point bakery. Are you the right person?`;
/** A stored question that presupposes an unconfirmed step (bagging): never shown once call prep comes from the server. */
export const PRESUPPOSING_QUESTION = "How are bagged loaves packed into cases at the Alameda Point bakery?";

/** The bakery's call prep as buildCallPrep returns it: company line, site clock, historical fit with a packing caveat. */
export function callPrepView(over: Partial<CallPrepView> = {}): CallPrepView {
  return {
    siteVerified: true,
    whyThisSite: { text: FIT_TEXT, year: 2022, scope: "historical", evidenceIds: ["e_eq1"], caveat: "Packing method unconfirmed" },
    route: {
      routeId: "rt_footer",
      routeType: "company_line",
      phoneDisplay: "(510) 555-0142",
      telUri: "tel:+15105550142",
      dates: "Page date unknown · Retrieved Nov 18, 2026",
      datedAt: null,
      timeZone: "America/Los_Angeles",
      timeScope: "site",
    },
    askFor: { text: "the production or packing manager", kind: "role" },
    routeLine: "Company line · Ask for the production or packing manager",
    routingInstruction: ROUTING,
    opener: OPENER,
    question: GUARDED_QUESTION,
    questionCaveat: "Packing method unconfirmed",
    verifyQuestion: null,
    followUps: ["Is any of that step done by hand today?"],
    voicemail: `Hi, this is ${REP} with Formic. I'm trying to reach whoever oversees packing at the Alameda Point bakery.`,
    caveats: ["Company line", "Historical evidence (2022)"],
    restriction: null,
    ...over,
  };
}

/** An unresolved site's call prep: verify first, no packing question. */
export function verifyCallPrep(over: Partial<CallPrepView> = {}): CallPrepView {
  const q = "Does your team operate a bakery at 221 7th St, and what work happens there?";
  return callPrepView({
    siteVerified: false,
    whyThisSite: null,
    opener: `Hi, this is ${REP} with Formic. ${q}`,
    question: null,
    questionCaveat: null,
    verifyQuestion: q,
    caveats: ["Identity unresolved"],
    restriction: { kind: "needs_review", text: "Held for review: verify the identity before calling." },
    ...over,
  });
}

/**
 * A brief for a site inside the territory (local target) with call prep from the server. No such brief exists in the
 * workspace: this fixture is the evidence for the in-territory layout (UB4, B6). Its stored talk track still holds a
 * question that presupposes bagging, which must not appear anywhere (B27).
 */
export function localTargetBrief(over: Partial<BriefView> = {}): BriefView {
  const d = facilityDetail();
  const base = referenceBrief();
  const content: BriefContent = {
    ...base.content,
    headline: "Alameda, CA bakery operated by Harbor Bakery (Fixture)",
    site: {
      facilityId: "fac_x",
      whatHappensHere: { text: "Production bakery — bread", status: "published", evidenceIds: ["e_eq1"] },
      facilityType: "production_plant",
      address: "707 W. Tower Avenue, Suite A, Alameda, CA 94501",
      territoryLabel: "Inside the territory (Alameda Point)",
    },
    whoKnowsTheWork: { targetRoles: ["Production / packing manager"], contacts: [], bestRoute: { routeId: "rt_footer", summary: "Company line (510) 555-0142", routeType: "company_line", sourceDate: "2026-11-18" }, emailFallback: null },
    talkTrack: {
      switchboardOpener: `Hi, this is ${REP} with Formic. ${PRESUPPOSING_QUESTION}`,
      operatorOpener: `Hi, this is ${REP} with Formic — quick question. ${PRESUPPOSING_QUESTION}`,
      followUps: ["Is the bagging done by hand?"],
      voicemail: "",
      question: PRESUPPOSING_QUESTION,
    },
    keyUnknown: "Packing method unconfirmed: no source says how finished loaves get packed at this site.",
    nextStep: "Call the company line and ask for the production or packing manager.",
    strongestEvidence: null,
  };
  return {
    ...base,
    id: "brf_local",
    query: "Harbor Bakery",
    orgName: "Harbor Bakery (Fixture)",
    facilityId: "fac_x",
    facilityName: d.facility.name,
    city: "Alameda",
    state: "CA",
    territoryStatus: "inside",
    role: "local_target",
    headline: content.headline,
    content,
    evidence: [...d.evidence, ev("e_q", { field: "question", claim: "Research question", quote: null, value: PRESUPPOSING_QUESTION, source: null })],
    derivedSearches: [],
    callPrep: callPrepView(),
    ...over,
  };
}
