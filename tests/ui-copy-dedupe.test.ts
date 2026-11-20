/**
 * Research / facility copy that must not say the same thing twice, plus the accessibility and phone-layout fixes on
 * those screens: the brief's Ask line and Type row, the To-investigate introduction pill, the saved search's quoted
 * query and operator subline, the facility reach card and route rows, the selection cell, and "?" cues.
 */
import { describe, expect, it } from "vitest";
import type { BriefView, RouteView, SearchResultView } from "@/lib/api-types";
import type { BriefContent } from "@/lib/types";
import { normalizeBriefContent, showAskLine, showSiteTypeRow } from "@/components/research/briefContent";
import { displayQueryText, introductionNote, isToInvestigate } from "@/components/research/labels";
import { phoneKindToShow, routeLabelToShow } from "@/components/facility/contactModel";
import { tsxRenderer } from "./workflow-render-tsx";
import { readText } from "./helpers/sourceText";

const QUESTION = "Who owns the handoff from packaged crackers to shipping cases?";

function talk(over: Partial<BriefContent["talkTrack"]> = {}): BriefContent["talkTrack"] {
  return {
    switchboardOpener: "Hi, this is Nick with Formic. Who handles packaging at the Reno plant?",
    operatorOpener: `Hi, this is Nick with Formic — quick question about the Reno plant. ${QUESTION}`,
    followUps: [],
    voicemail: "",
    question: QUESTION,
    ...over,
  };
}

function route(over: Partial<RouteView> = {}): RouteView {
  return {
    id: "rt_1",
    facilityId: "fac_1",
    contactId: null,
    routeType: "facility_switchboard",
    label: "Phone",
    phone: { id: "ph_1", e164: "+15105550102", display: "(510) 555-0102", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-07-31" },
    email: null,
    webUrl: null,
    status: "active",
    retiredReason: null,
    retiredAt: null,
    provenance: "saved",
    sourceDate: "2026-07-31",
    sourceUrl: null,
    callable: true,
    ...over,
  };
}

describe("brief: Ask line", () => {
  it("is hidden when the operator opener already ends with the question (case and spacing ignored)", () => {
    expect(showAskLine(talk())).toBe(false);
    expect(showAskLine(talk({ question: `  ${QUESTION.toUpperCase()} ` }))).toBe(false);
  });

  it("is hidden when a shown follow-up or the switchboard opener carries the question", () => {
    const q = "Is case packing manual today?";
    expect(showAskLine(talk({ question: q, followUps: [q] }))).toBe(false);
    expect(showAskLine(talk({ question: q, operatorOpener: "", switchboardOpener: `Hi — ${q}` }))).toBe(false);
  });

  it("shows when no displayed script says it (a third follow-up is never displayed)", () => {
    const q = "Is case packing manual today?";
    expect(showAskLine(talk({ question: q }))).toBe(true);
    expect(showAskLine(talk({ question: q, followUps: ["One?", "Two?", q] }))).toBe(true);
    expect(showAskLine(talk({ question: "  " }))).toBe(false);
  });
});

describe("brief: Type row under 'At this address'", () => {
  const site = (text: string, status: BriefContent["site"]["whatHappensHere"]["status"], facilityType: BriefContent["site"]["facilityType"]) =>
    normalizeBriefContent({ site: { facilityId: "fac_1", whatHappensHere: { text, status, evidenceIds: [] }, facilityType, address: null, territoryLabel: "" } }).site;

  it("is hidden when the site line already names the type with the same status", () => {
    expect(showSiteTypeRow(site("Production plant — crackers", "published", "production_plant"), "published")).toBe(false);
    expect(showSiteTypeRow(site("Production plant — crackers", "published", "production_plant"), null)).toBe(false);
    expect(showSiteTypeRow(site("Unconfirmed site — ships from Alameda", "hypothesis", "unconfirmed"), "hypothesis")).toBe(false);
  });

  it("shows when the live facility status differs or the line does not name the type", () => {
    expect(showSiteTypeRow(site("Production plant — crackers", "published", "production_plant"), "rep_confirmed")).toBe(true);
    expect(showSiteTypeRow(site("No operating facility address found yet", "hypothesis", "unconfirmed"), null)).toBe(true);
    expect(showSiteTypeRow(site("", "hypothesis", "production_plant"), null)).toBe(true);
  });
});

describe("brief: possible introductions", () => {
  it("recognizes To investigate from the stored label (briefs) and the key (facility references)", () => {
    expect(isToInvestigate("To investigate")).toBe(true);
    expect(isToInvestigate("to_investigate")).toBe(true);
    expect(isToInvestigate("Rep-confirmed")).toBe(false);
    expect(isToInvestigate("rep_confirmed")).toBe(false);
    expect(isToInvestigate("")).toBe(false);
  });

  it("drops the pill's words from the start of the note only under the To investigate pill", () => {
    expect(introductionNote("To investigate — not a confirmed introduction. Unverified", true)).toBe("Not a confirmed introduction. Unverified");
    expect(introductionNote("Not a confirmed introduction.", true)).toBe("Not a confirmed introduction.");
    expect(introductionNote("Rep-confirmed — confirm with the territory rep before mentioning it.", false)).toBe(
      "Rep-confirmed — confirm with the territory rep before mentioning it.",
    );
  });
});

describe("saved search: quoted query", () => {
  const q = "East Bay snack plants packing into bags, cartons or cases · from brief: crackers, baking, production plant";

  it("drops the generated ' · from brief: …' tail when the facts are listed below", () => {
    expect(displayQueryText(q, true)).toBe("East Bay snack plants packing into bags, cartons or cases");
  });

  it("keeps the query as stored when there is no facts list", () => {
    expect(displayQueryText(q, false)).toBe(q);
    expect(displayQueryText("Coffee roasters in Oakland", true)).toBe("Coffee roasters in Oakland");
  });
});

describe("facility: route labels", () => {
  it("does not repeat the phone kind when the route label already starts with it", () => {
    const referral = route({ routeType: "referral", label: "Switchboard — ask for Dana Example" });
    expect(phoneKindToShow(referral)).toBeNull();
    expect(phoneKindToShow({ ...referral, label: "Ask for Dana Example" })).toBe("Switchboard");
    expect(phoneKindToShow({ ...referral, label: null })).toBe("Switchboard");
    expect(phoneKindToShow({ ...referral, label: "Switchboards of Oakland" })).toBe("Switchboard");
  });

  it("keeps the existing rules: kind implied by the route type or unknown is not shown", () => {
    expect(phoneKindToShow(route())).toBeNull();
    expect(phoneKindToShow(route({ routeType: "direct_line", phone: { ...route().phone!, kind: "direct" } }))).toBeNull();
    expect(phoneKindToShow(route({ routeType: "corporate_office", phone: { ...route().phone!, kind: "toll_free" } }))).toBeNull();
    expect(phoneKindToShow(route({ phone: { ...route().phone!, kind: "unknown" } }))).toBeNull();
    expect(phoneKindToShow(route({ phone: { ...route().phone!, kind: "mobile" } }))).toBe("Mobile");
    expect(phoneKindToShow(route({ phone: null, email: "a@b.co" }))).toBeNull();
  });

  it("drops scraped labels that say nothing beside the number, keeps ones that do", () => {
    expect(routeLabelToShow(route({ label: "Phone" }))).toBeNull();
    expect(routeLabelToShow(route({ label: "Phone:" }))).toBeNull();
    expect(routeLabelToShow(route({ label: "Tel." }))).toBeNull();
    expect(routeLabelToShow(route({ label: "Facility switchboard" }))).toBeNull();
    expect(routeLabelToShow(route({ label: "Switchboard" }))).toBeNull();
    expect(routeLabelToShow(route({ label: null }))).toBeNull();
    expect(routeLabelToShow(route({ label: "Main office" }))).toBe("Main office");
    expect(routeLabelToShow(route({ routeType: "referral", label: "Switchboard — ask for Dana Example" }))).toBe("Switchboard — ask for Dana Example");
  });
});

/* ------------------------------------------------------------------ */
/* Rendered markup                                                     */
/* ------------------------------------------------------------------ */

function brief(content: Partial<BriefContent>): BriefView {
  return {
    id: "brf_1",
    runId: null,
    query: "Mary's Gone Crackers",
    orgName: "Mary's Gone Crackers",
    facilityId: null,
    facilityName: null,
    city: "Reno",
    state: "NV",
    territoryStatus: "outside",
    status: "ready",
    provenance: "saved",
    asOf: "2026-11-18",
    headline: "",
    updatedAt: "2026-11-18T00:00:00Z",
    content: content as BriefContent,
    candidates: [],
    evidence: [],
    run: null,
    derivedSearches: [],
  };
}

function renderBrief(content: Partial<BriefContent>): string {
  return tsxRenderer("src/components/research/BriefView.tsx")("BriefBody", {
    brief: brief(content),
    facility: null,
    searchConfigured: true,
    setupLine: null,
    picking: null,
    onPick: () => {},
    retrying: false,
    onRetryRun: () => {},
    onAdded: () => {},
    actionError: null,
  });
}

/** Text of a rendered section by heading id (tags stripped, whitespace collapsed). */
function sectionText(html: string, id: string): string {
  const start = html.indexOf(`aria-labelledby="${id}"`);
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf("</section>", start);
  return html
    .slice(start, end)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("BriefBody markup", () => {
  const content: Partial<BriefContent> = {
    site: {
      facilityId: null,
      whatHappensHere: { text: "Production plant — crackers", status: "published", evidenceIds: [] },
      facilityType: "production_plant",
      address: null,
      territoryLabel: "",
    },
    worthDiscussing: { tags: [{ kind: "work_step", value: "kitting", status: "hypothesis" }], workSteps: [], openQuestions: [] },
    talkTrack: talk(),
    formic: {
      internalCustomers: [],
      publicDeployments: [],
      possibleIntroductions: [
        { referenceId: "ref_1", title: "Mariani's webstore", basis: "To investigate", note: "To investigate — not a confirmed introduction. Unverified" },
      ],
    },
  };
  const html = renderBrief(content);

  it("asks the question once in What to say", () => {
    const say = sectionText(html, "sec-say");
    expect(say.split(QUESTION)).toHaveLength(2);
    expect(say).not.toMatch(/\bAsk\b/);
  });

  // The call-prep panel replaced "At this address" (spec §2): the site line still names its type only once. An
  // outside brief keeps it in "Contact the reference company" (pilot pass, UB3).
  it("does not repeat the site line's type in the call-prep panel", () => {
    const prep = sectionText(html, "ref-contact-h");
    expect(prep).toContain("Production plant — crackers");
    expect(prep.split("Production plant")).toHaveLength(2);
    expect(prep).not.toMatch(/\bType\b/);
  });

  it("shows an uninvestigated introduction as the warn To investigate pill, not as a possible introduction", () => {
    const formic = sectionText(html, "sec-formic");
    expect(formic).not.toContain("Possible introduction");
    expect(formic).toContain("To investigate Not a confirmed introduction. Unverified");
    expect(html).toMatch(/class="pill pill-warn"[^>]*>(?:(?!<\/span>).)*To investigate/s);
  });

  // Shared vocabulary (decision 10, V10): the visible "?" is only for a BLANK fact-table value ("Street address not
  // found", "No site record yet"), announced as "(unverified)"; a real value is never followed by a "?".
  it("names unverified tags in text screen readers announce (no aria-label on a generic span)", () => {
    expect(html).not.toMatch(/<span[^>]*aria-label="(unconfirmed|unverified|unknown)"/);
    expect(html).toContain('<span aria-hidden="true">?</span><span class="sr-only"> (unverified)</span>');
    expect(html).toContain('<span class="sr-only">unknown</span>');
  });

  it("puts the visible '?' only after a blank fact-table value", () => {
    const marks = [...html.matchAll(/<span aria-hidden="true">\?<\/span><span class="sr-only"> \(unverified\)<\/span>/g)];
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) {
      const before = html
        .slice(Math.max(0, m.index! - 160), m.index)
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      expect(before).toMatch(/(Street address not found|No site record yet)$/);
    }
  });
});

describe("ResultRow markup", () => {
  const result: SearchResultView = {
    id: "res_1",
    rank: 1,
    facility: {
      id: "fac_9",
      name: "Estuary Kitting Co. (Fixture) — Alameda site",
      operatorName: "Estuary Kitting Co. (Fixture)",
      brandName: null,
      addressLine: "1 Main St",
      city: "Alameda",
      state: "CA",
      zip: null,
      facilityType: "co_packer",
      territoryStatus: "inside",
      provenance: "saved",
      isDemo: true,
      crmStatus: "unknown",
      accountOwner: null,
      dnc: false,
      leadStatus: "new",
      bestPhone: null,
      callable: false,
    },
    matchKind: "workflow_comparison",
    matchReason: "Kits snack assortments",
    sharedWorkflow: "Assortment kitting",
    referenceOrgName: null,
    referenceBriefId: null,
    evidence: [],
    unconfirmed: ["case packing"],
    nextAction: null,
    provenance: "saved",
    alsoIn: [],
    campaignIds: [],
    addressClaim: null,
    whatHappens: null,
    askFor: null,
    openingQuestion: null,
  };
  // The final match-row markup lives in MatchRows.tsx (SavedSearchView only re-exports it).
  const render = (r: SearchResultView) =>
    tsxRenderer("src/components/research/MatchRows.tsx")("ResultRow", {
      r,
      selected: false,
      isLast: false,
      onToggle: () => {},
      onRemember: () => {},
      dateFallback: null,
    });

  it("does not repeat the operator when the facility name starts with it", () => {
    const html = render(result);
    // The facility name is the record link in the collapsed row; a distinct operator is listed under Details → Site.
    expect(html).toMatch(/<a [^>]*href="\/facilities\/fac_9"[^>]*>Estuary Kitting Co\. \(Fixture\) — Alameda site<\/a>/);
    expect(html).not.toContain("Operator: </span>Estuary Kitting Co. (Fixture)</div>");
    const other = render({ ...result, facility: { ...result.facility, operatorName: "Bayline Foods" } });
    expect(other).toContain('<span class="sr-only">Operator: </span>Bayline Foods</div>');
    expect(other.indexOf("Operator: </span>Bayline Foods")).toBeGreaterThan(other.indexOf('data-field="site"'));
  });

  it("makes the whole selection cell a label around the named checkbox (a near-miss tap selects, not navigates)", () => {
    const html = render(result);
    expect(html).toMatch(/<label class="[^"]*checkCell[^"]*"><input type="checkbox" aria-label="Select Estuary Kitting Co\. \(Fixture\) — Alameda site"/);
    // Independent targets: the label holds only the checkbox; the record link and Details are separate controls.
    const label = /<label class="[^"]*checkCell[^"]*">([\s\S]*?)<\/label>/.exec(html)![1];
    expect(label).not.toContain("<a ");
    // Pilot pass (decision 8): the row's one disclosure is "Evidence & details" (a chevron follows the words).
    expect(html).toMatch(/aria-expanded="false"[^>]*>[\s\S]*?Evidence &amp; details<span class="sr-only"> for Estuary Kitting Co\. \(Fixture\) — Alameda site<\/span>(?:<svg[\s\S]*?<\/svg>)?<\/button>/);
  });

  it("gives the not-confirmed items a role so their label is announced (inside the Details panel)", () => {
    const html = render(result);
    // The same named "Unconfirmed" group as the facility page, the brief and Calls (V10), holding one amber line.
    expect(html).toMatch(/role="group" aria-label="Unconfirmed" data-field="unconfirmed"><span class="uncertain">/);
    expect(html.indexOf('aria-label="Unconfirmed"')).toBeGreaterThan(html.indexOf('data-field="details"'));
  });

  // Decision 10 / V10: an address with no evidence keeps its text, then the shared amber "Unverified" (the words a
  // hypothesis carries on the brief, the facility record and Calls), never a grey "? (unverified)".
  it("follows an unverified address with amber Unverified words, not a '?'", () => {
    const html = render(result);
    const addr = html.slice(html.indexOf('data-field="address"'), html.indexOf('data-field="what-happens"'));
    expect(addr).toMatch(/1 Main St, Alameda, CA<\/span>\s*(?:<!-- -->)?\s*<span class="uncertain"><svg[^]*?<\/svg><span>Unverified<\/span><\/span>/);
    expect(addr).not.toContain('aria-hidden="true"> ?');
    expect(addr).not.toContain("(unverified)");
  });
});

describe("ContactsRoutes markup", () => {
  it("reads 'Referral · Switchboard — ask for Dana Example' without a second 'Switchboard'", () => {
    const referral = route({ id: "rt_2", contactId: "con_1", routeType: "referral", label: "Switchboard — ask for Dana Example" });
    const detail = {
      facility: { id: "fac_1" },
      routes: [route(), referral],
      contacts: [
        {
          id: "con_1",
          facilityId: "fac_1",
          fullName: "Dana Example",
          title: null,
          targetRole: "Packaging lead",
          roleCategory: "packaging",
          status: "active",
          provenance: "call",
          email: null,
          referredBy: null,
          routes: [referral],
          evidenceStatus: "call_confirmed",
        },
      ],
    };
    const html = tsxRenderer("src/components/facility/ContactsRoutes.tsx")("ContactsRoutes", { detail, onReplace: () => {}, onChanged: () => {} });
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Referral Switchboard — ask for Dana Example");
    expect(text).not.toMatch(/Switchboard Switchboard/);
    expect(html).toContain('data-correct-contact="con_1"');
  });
});

describe("phone layout", () => {
  // Deliberate change (wave 2 P6): the add result is a persistent note, not a toast over the bar, so the old toast
  // offset rule was moot and is removed. What matters is that the bar reserves its own height.
  it("the sticky selection bar reserves its own height, so it never covers the last row or the focused control", () => {
    const css = readText("src/components/research/research.module.css");
    // The bar sticks to the bottom, in flow after the lists (it takes its own space at the end of the results).
    expect(css).toMatch(/\.selectionBar \{[^}]*position: sticky;[^}]*bottom: 0;/);
    // A row scrolled into view (keyboard focus, "Show them", a restored row) stops above the bar.
    expect(css).toMatch(/\.resultRow \{[^}]*scroll-margin-bottom: calc\(var\(--selbar-h, 0px\) \+ \d+px\);/);
    // The page publishes the bar height as --selbar-h and as the root scroll padding, and clears both when it goes.
    const view = readText("src/components/research/SavedSearchView.tsx");
    expect(view).toMatch(/setProperty\("--selbar-h", `\$\{h\}px`\)/);
    expect(view).toMatch(/setProperty\("scroll-padding-bottom", `\$\{h \+ \d+\}px`\)/);
    expect(view).toContain('removeProperty("--selbar-h")');
    expect(view).toContain('removeProperty("scroll-padding-bottom")');
    expect(css).not.toMatch(/\.selectionBar :global\(\.toast\)/);
    expect(css).toMatch(/\.checkCell \{[^}]*align-self: stretch;[^}]*cursor: pointer;/);
  });
});
