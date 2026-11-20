/**
 * Regression tests for the Company Brief and Facility detail audit findings (research-ui fixer). TEST DATA only
 * (tests/ui-brief-render-fixtures.ts); nothing touches ./data.
 *   - Whose local time: the site's clock is the contact's only for the site's own switchboard; a zone documented on the
 *     route's label wins ("… Eastern time" is never shown on a Pacific plant clock); otherwise it reads "Site time".
 *   - The brief's Contact route shows the route's own label (department, hours, documented zone), like the facility.
 *   - The facility call-prep match reason keeps its date qualifier, never cuts an address at "W.", and carries the
 *     historical scope chip.
 *   - On an unverified site the brief's Ownership marks the operator as unconfirmed.
 *   - A Formic customer's next action routes through the account owner (no cold call), as the call queue does.
 *   - The brief states Do not contact (with its reason) and Formic-customer status in the facility's words, offers no
 *     opener for a do-not-contact site, and never makes Add to campaign primary for either.
 *   - The brief's Add to campaign is disabled with the reason for a site held for review, like the facility record.
 *   - A company line never shows the stored "Switchboard" phone kind.
 */
import { describe, expect, it } from "vitest";
import type { BriefView, FacilityDetail } from "@/lib/api-types";
import {
  addBlockedReason,
  clockLabel,
  documentedZone,
  facilityNextAction,
  firstSentence,
  primaryMatchLine,
  routeClock,
  siteRestriction,
} from "@/components/facility/facilityModel";
import { phoneKindToShow } from "@/components/facility/contactModel";
import { OPERATOR_UNCONFIRMED } from "@/lib/client/vocabulary";
import { tsxRenderer } from "./workflow-render-tsx";
import { NOW, contact, ev, facilityDetail, matchReason, referenceBrief, route, src, unresolvedBrief } from "./ui-brief-render-fixtures";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const renderBrief = (brief: BriefView, facility: FacilityDetail | null) =>
  tsxRenderer("src/components/research/BriefView.tsx")("BriefBody", {
    brief,
    facility,
    searchConfigured: true,
    setupLine: null,
    picking: null,
    onPick: () => {},
    retrying: false,
    onRetryRun: () => {},
    onAdded: () => {},
    actionError: null,
    now: NOW,
  });

const renderFacility = (detail: FacilityDetail, from: string | null = null) =>
  tsxRenderer("src/components/facility/FacilityDetail.tsx")("FacilityBody", { detail, from, onReload: () => {}, onReplace: () => {}, now: NOW });

/** Markup of one call-prep row (from its data-prep attribute to the next row or the actions). */
function prepRow(html: string, name: string): string {
  const start = html.indexOf(`data-prep="${name}"`);
  expect(start, `row ${name}`).toBeGreaterThan(-1);
  const rest = html.slice(start + 10);
  const next = rest.search(/data-prep="|data-action=|class="[^"]*actions/);
  return html.slice(start, start + 10 + (next < 0 ? rest.length : next));
}

const EASTERN_LABEL = "Preferred phone in the filing (signature block: Cambridge, ON — Eastern time)";

/** The reference plant (Pacific clock) whose best route is a direct line documented as Eastern time. */
function easternDetail(): FacilityDetail {
  const d = facilityDetail({}, { id: "fac_ref", name: "Ridge Crackers (Fixture) — Reno plant", city: "Reno", state: "NV", territoryStatus: "outside", timezone: "America/Los_Angeles", territoryZone: null, territory: { status: "outside", method: "address", zone: null, evidence: null, checkedAt: null }, bestPhone: { id: "ph_direct", e164: "+12895550100", display: "(289) 555-0100", extension: null, kind: "direct", status: "active", sourceDate: "2025-08-07" } });
  return {
    ...d,
    contacts: [contact("ct_dan", { fullName: "Dana Rivers", title: "Director, Engineering", nameStatus: "ok" })],
    routes: [
      route("rt_direct", {
        contactId: "ct_dan",
        routeType: "direct_line",
        label: EASTERN_LABEL,
        basis: "published",
        phone: { id: "ph_direct", e164: "+12895550100", display: "(289) 555-0100", extension: null, kind: "direct", status: "active", sourceDate: "2025-08-07" },
      }),
    ],
  };
}

describe("whose local time", () => {
  it("reads a zone only where the label states one (never a state abbreviation)", () => {
    expect(documentedZone(EASTERN_LABEL)).toBe("America/New_York");
    expect(documentedZone("Wholesale Department (corporate line, Mon–Fri 9–5 PT)")).toBe("America/Los_Angeles");
    expect(documentedZone("Front desk, 8am-4pm CT")).toBe("America/Chicago");
    expect(documentedZone("Plant office, Hartford, CT")).toBeNull();
    expect(documentedZone(null)).toBeNull();
  });

  it("the site's clock is the line's only for the site's own switchboard; a documented zone wins", () => {
    expect(routeClock({ routeType: "direct_line", label: EASTERN_LABEL }, "America/Los_Angeles")).toEqual({ timeZone: "America/New_York", scope: "route" });
    expect(routeClock({ routeType: "facility_switchboard", label: null }, "America/Los_Angeles")).toEqual({ timeZone: "America/Los_Angeles", scope: "route" });
    for (const t of ["direct_line", "company_line", "corporate_office", "referral"] as const) {
      expect(routeClock({ routeType: t, label: null }, "America/Los_Angeles")).toEqual({ timeZone: "America/Los_Angeles", scope: "site" });
    }
    expect(clockLabel({ scope: "route" })).toBe("Local time");
    expect(clockLabel({ scope: "site" })).toBe("Site time");
  });

  it("brief: an Eastern-time direct line shows its label and an ET clock, never the plant's PT clock", () => {
    const r = prepRow(renderBrief(referenceBrief(), easternDetail()), "route");
    const t = text(r);
    expect(t).toContain(EASTERN_LABEL);
    expect(t).toMatch(/Local time \d{1,2}:\d{2} [AP]M ET/);
    expect(t).not.toMatch(/\bPT\b/);
    expect(r).not.toContain('data-field="site-time"');
  });

  it("facility: the same route reads the same way in call prep", () => {
    const html = renderFacility(easternDetail());
    const r = text(prepRow(html, "route"));
    expect(r).toMatch(/Local time \d{1,2}:\d{2} [AP]M ET/);
    expect(r).not.toMatch(/Local time \d{1,2}:\d{2} [AP]M PT/);
    expect(r).toContain(EASTERN_LABEL);
  });

  it("facility: a company line is shown with the site's clock labeled as the site's", () => {
    const r = text(prepRow(renderFacility(facilityDetail()), "route"));
    expect(r).toMatch(/Site time \d{1,2}:\d{2} [AP]M PT/);
    expect(r).not.toMatch(/(^|[^e] )Local time/);
  });
});

describe("the brief's Contact route carries the route's own label", () => {
  it("shows the department and hours of a corporate line (the operating guide tells reps to read them there)", () => {
    const detail = facilityDetail({}, { id: "fac_ship", addressLine: null, city: "Newark", territoryStatus: "outside", territoryZone: null, facilityType: "unconfirmed", facilityTypeStatus: "hypothesis", territory: { status: "outside", method: "none", zone: null, evidence: null, checkedAt: null }, bestPhone: { id: "ph_corp", e164: "+15165550181", display: "(516) 555-0181", extension: null, kind: "corporate", status: "active", sourceDate: "2026-11-18" } });
    const withRoute: FacilityDetail = {
      ...detail,
      contacts: [],
      routes: [route("rt_corp", { routeType: "corporate_office", label: "Pantry Wholesale Department (corporate line, Mon–Fri 9–5 PT)", basis: "published", phone: { id: "ph_corp", e164: "+15165550181", display: "(516) 555-0181", extension: null, kind: "corporate", status: "active", sourceDate: "2026-11-18" } })],
    };
    const r = text(prepRow(renderBrief(unresolvedBrief(), withRoute), "route"));
    expect(r).toContain("Corporate office");
    expect(r).toContain("Pantry Wholesale Department (corporate line, Mon–Fri 9–5 PT)");
    // The hours are documented in Pacific time, so the clock is the line's own.
    expect(r).toMatch(/Local time \d{1,2}:\d{2} [AP]M PT/);
  });
});

describe("facility call-prep match reason keeps qualifiers and whole addresses", () => {
  it("keeps the year and its kind; drops only the source domain; never splits at an abbreviation", () => {
    expect(firstSentence("Saved public record: City records (2022) place Harbor Bakery's ~40,000 sq ft production bakery at 707 W. Tower Ave, Alameda. Like Ridge Crackers, it bakes.")).toBe(
      "Saved public record: City records (2022) place Harbor Bakery's ~40,000 sq ft production bakery at 707 W. Tower Ave, Alameda.",
    );
    expect(firstSentence("Harbor Bakery makes bread and baked goods, with baking and mixing on site (city.fixture.example, documented in 2022). Like Ridge Crackers, it bakes.")).toBe(
      "Harbor Bakery makes bread and baked goods, with baking and mixing on site (documented in 2022).",
    );
    expect(firstSentence("Packs cases by hand (example.fixture.example). Volume unknown.")).toBe("Packs cases by hand.");
    expect(firstSentence("Makes a product in the same family (consumer packaged goods and gift sets).")).toBe("Makes a product in the same family (consumer packaged goods and gift sets).");
  });

  it("marks a match resting on historical evidence with its year, beside the reason in call prep", () => {
    const CITY = src("city", { url: "https://city.fixture.example/permit", domain: "city.fixture.example", publishedAt: "2022-09-20" });
    const baking = ev("e_bake", { field: "work_step", claim: "Work step: baking", quote: "baking and mixing", source: CITY, scope: "historical" });
    const m = matchReason("ss_snack", {
      searchName: "East Bay snack & bakery plants",
      matchKind: "company_peer",
      reason: "Saved public record: City records (2022) place the production bakery at 707 W. Tower Ave, Alameda. Like Ridge Crackers, it bakes.",
      evidence: [baking],
    });
    const line = primaryMatchLine([m], "search:ss_snack");
    expect(line?.text).toBe("Saved public record: City records (2022) place the production bakery at 707 W. Tower Ave, Alameda.");
    expect(line?.scope).toEqual({ scope: "historical", year: 2022 });
    const html = renderFacility({ ...facilityDetail(), matchReasons: [m] }, "search:ss_snack");
    const why = text(prepRow(html, "why"));
    expect(why).toContain("707 W. Tower Ave, Alameda.");
    expect(why).toContain("Historical (2022)");
  });

  it("a held match line never shows a settled kind", () => {
    const held = matchReason("ss_snack", { matchKind: "company_peer", reviewStatus: "needs_review", reviewReasons: [{ code: "weak_evidence_only", text: "Rests only on weak evidence." }] });
    expect(primaryMatchLine([held], null)?.kindText).toBe("Proposed: Company peer, unconfirmed");
    const identity = matchReason("ss_snack", { matchKind: "company_peer", reviewStatus: "needs_review", reviewReasons: [{ code: "directory_or_map_page", text: "A directory page." }] });
    expect(primaryMatchLine([identity], null)?.kindText).toBeNull();
    expect(primaryMatchLine([matchReason("ss_snack", { matchKind: "company_peer" })], null)?.kindText).toBe("Company peer");
  });
});

describe("the brief's Ownership on an unverified site", () => {
  // Decision 10 / V10: the plain name, then amber words; the visible "?" is only for blank fact-table values.
  it("marks the operator unconfirmed in amber words after the plain name, never a grey '?'", () => {
    const html = renderBrief(unresolvedBrief(), null);
    const own = html.slice(html.indexOf('aria-labelledby="sec-companies"'));
    const at = own.indexOf('data-field="operator">') + 'data-field="operator">'.length;
    const dd = own.slice(at, own.indexOf("</dd>", at));
    const op = text(dd);
    expect(op).toMatch(/^Ridge Baking \(Fixture\) /);
    expect(op).toContain(OPERATOR_UNCONFIRMED);
    expect(dd).toMatch(new RegExp(`class="uncertain"[^>]*>.*<span>${OPERATOR_UNCONFIRMED}</span>`, "s"));
    // No "?" after the name, visible or not, and no grey or muted note beside it.
    expect(op).not.toContain("?");
    expect(dd).not.toContain('aria-hidden="true">?');
    expect(dd).not.toMatch(/class="[^"]*\b(muted|faint)\b/);
    expect(op).not.toContain("(unverified)");
    // Screen readers still hear that the name is the company researched.
    expect(dd).toContain('<span class="sr-only">, the company researched;</span>');
  });

  it("a verified site keeps the plain operator", () => {
    const html = renderBrief(referenceBrief(), null);
    const own = html.slice(html.indexOf('aria-labelledby="sec-companies"'));
    const at = own.indexOf('data-field="operator">') + 'data-field="operator">'.length;
    const op = text(own.slice(at, own.indexOf("</dd>", at)));
    expect(op).toBe("Ridge Baking (Fixture)");
  });
});

describe("Formic customer and do not contact", () => {
  const customer = (): FacilityDetail => {
    const d = facilityDetail({}, { crmStatus: "customer", accountOwner: "Test Owner (Fixture)" });
    return { ...d, crm: { status: "customer", owner: "Test Owner (Fixture)", rows: [] }, routes: [route("rt_sw", { routeType: "facility_switchboard", phone: { id: "ph_rt_footer", e164: "+15105550142", display: "(510) 555-0142", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" } })] };
  };

  it("facility next action routes a customer through the account owner, unless a referral exists", () => {
    expect(facilityNextAction(customer())).toEqual({ text: "Formic customer: route through the account owner, Test Owner (Fixture), not a cold call.", tone: "warn" });
    const withReferral = customer();
    withReferral.routes = [...withReferral.routes, route("rt_ref", { routeType: "referral", phone: { id: "ph_ref", e164: "+15105550150", display: "(510) 555-0150", extension: null, kind: "direct", status: "active", sourceDate: "2026-11-18" } })];
    expect(facilityNextAction(withReferral).text).toMatch(/^Call /);
    const fac = renderFacility(customer());
    expect(text(prepRow(fac, "next"))).toContain("Formic customer: route through the account owner");
    // The header and the next action say customer; Add to campaign is not the primary action there either.
    const prep = fac.slice(fac.indexOf('id="call-prep"'), fac.indexOf("</section>", fac.indexOf('id="call-prep"')));
    expect(prep).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
  });

  it("the brief states a customer in the facility's words and does not make Add to campaign primary", () => {
    const brief = referenceBrief({ territoryStatus: "inside", derivedSearches: [] });
    const html = renderBrief(brief, { ...customer(), facility: { ...customer().facility, id: "fac_ref" } });
    expect(text(prepRow(html, "route"))).toContain("Formic customer · Test Owner (Fixture): route through the account owner, not a cold call.");
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(prep).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
  });

  it("the brief states Do not contact with its reason, offers no opener, and Add to campaign is not primary", () => {
    const d = facilityDetail({}, { id: "fac_ref", dnc: true, dncReason: "Asked not to be called (Fixture)" });
    expect(siteRestriction(d)?.dnc).toBe("Do not contact · Asked not to be called (Fixture)");
    const brief = referenceBrief({ territoryStatus: "inside", derivedSearches: [] });
    const html = renderBrief(brief, { ...d, routes: [route("rt_direct", { routeType: "direct_line", callable: false })] });
    const r = text(prepRow(html, "route"));
    expect(r).toContain("Do not contact · Asked not to be called (Fixture)");
    expect(r).not.toContain("Not callable");
    const say = text(prepRow(html, "say"));
    expect(say).toContain("Do not contact");
    expect(say).not.toContain("Hi, this is Nick");
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(prep).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
  });
});

describe("the brief's Add to campaign follows the site's review state", () => {
  it("a site held for review: disabled, with the reason, like the facility record", () => {
    const held: FacilityDetail = {
      ...facilityDetail({}, { id: "fac_ship", reviewStatus: "needs_review" }),
      review: { status: "needs_review", reasons: [{ code: "site_unverified", text: "No street address for this site." }], identityBasis: "unresolved", originalName: null, suggestedName: null, links: [], decisions: [] },
    };
    const html = renderBrief(unresolvedBrief(), held);
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(prep).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
    expect(text(prep)).toContain("Held for review: confirm this site on its site record before adding it to a campaign.");
    expect(addBlockedReason({ status: "needs_review", links: [] })).toBe("Held for review: confirm this site above before adding it to a campaign.");
  });

  it("an eligible site keeps Add to campaign enabled", () => {
    const html = renderBrief(referenceBrief(), facilityDetail({}, { id: "fac_ref" }));
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(prep).not.toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
    expect(prep).not.toContain('data-field="add-blocked"');
  });
});

describe("a company line never shows the stored Switchboard kind", () => {
  it("hides the phone kind a company line implies, and the kind of a re-typed route", () => {
    const sw = { id: "ph", e164: "+15105550142", display: "(510) 555-0142", extension: null, kind: "switchboard" as const, status: "active" as const, sourceDate: "2026-11-18" };
    expect(phoneKindToShow({ routeType: "company_line", label: "Company number (site footer)", phone: sw })).toBeNull();
    expect(phoneKindToShow({ routeType: "company_line", label: null, phone: { ...sw, kind: "toll_free" } })).toBeNull();
    expect(phoneKindToShow({ routeType: "referral", label: null, phone: sw, routeTypeOriginal: "facility_switchboard" })).toBeNull();
    // A kind that adds information still shows.
    expect(phoneKindToShow({ routeType: "company_line", label: null, phone: { ...sw, kind: "mobile" } })).toBe("Mobile");
  });

  it("the facility's Contacts & routes reads 'Company line', not 'Company line · Switchboard'", () => {
    const html = tsxRenderer("src/components/facility/ContactsRoutes.tsx")("ContactsRoutes", { detail: facilityDetail(), onReplace: () => {}, onChanged: () => {} });
    const li = html.slice(html.indexOf('data-route-type="company_line"'));
    const t = text(li.slice(0, li.indexOf("</li>")));
    expect(t).toContain("Company line");
    expect(t).not.toContain("Switchboard");
  });
});
