/**
 * "We didn't find a site at …": when the plant location the rep entered in Research a company matches none of the
 * sites research found, the brief says so under its title — with the site it covers instead and the way to research
 * the plant by its city or address — instead of a silent pick of another plant. The notice reads structured fields
 * only (the run's input hints and pick, the sites' addresses) through site selection's own rule, never the run's
 * status text. Pure helper plus server-rendered BriefBody; invented TEST DATA only.
 */
import { describe, expect, it } from "vitest";
import type { BriefView, FacilityCard, RunView } from "@/lib/api-types";
import type { CompanyResearchInput } from "@/lib/types";
import { RESEARCH_THE_PLANT, locationMissText } from "@/lib/client/vocabulary";
import { locationMiss } from "@/components/research/siteChoice";
import { researchRequestInput } from "@/lib/research/queryLocation";
import { tsxRenderer } from "./workflow-render-tsx";
import { NOW, referenceBrief } from "./ui-brief-render-fixtures";

function run(input: CompanyResearchInput, over: Partial<RunView> = {}): RunView {
  return {
    id: "run_rep",
    batchId: null,
    slot: null,
    kind: "company_research",
    label: "Research: Harbor Packers (Fixture)",
    input,
    dependsOnRunId: null,
    status: "succeeded",
    // The notice never reads the status text: a reason that says nothing about the location changes nothing.
    statusReason: null,
    mode: "live",
    provider: "claude",
    queries: [],
    criteria: null,
    referenceBriefId: null,
    outputBriefId: "brf_ref",
    savedSearchId: null,
    resultCount: null,
    attemptCount: 1,
    lastError: null,
    startedAt: "2026-11-19T12:00:00.000Z",
    finishedAt: "2026-11-19T12:05:00.000Z",
    updatedAt: "2026-11-19T12:05:00.000Z",
    hasSavedOutput: true,
    canRetry: false,
    ...over,
  };
}

/** The run input POST /api/research builds for the name and location fields. */
const repInput = (location: string): CompanyResearchInput => researchRequestInput("Harbor Packers (Fixture)", location)!.input;

/** A ready brief for the Elk Grove Village site (the reported case: the rep meant Bartlett). */
function elkGroveBrief(input: CompanyResearchInput | null, over: Partial<BriefView> = {}): BriefView {
  const base = referenceBrief();
  return referenceBrief(
    {
      orgName: "Harbor Packers (Fixture)",
      query: "Harbor Packers (Fixture)",
      facilityId: "fac_egv",
      facilityName: "Harbor Packers (Fixture) — Elk Grove Village site",
      city: "Elk Grove Village",
      state: "IL",
      derivedSearches: [],
      run: input ? run(input) : null,
      ...over,
    },
    { site: { ...base.content.site, facilityId: "fac_egv", address: "1470 Brummel Avenue, Elk Grove Village, IL 60007" } },
  );
}

const EGV_SITE = { addressLine: "1470 Brummel Avenue", city: "Elk Grove Village", state: "IL", zip: "60007" };

function card(id: string, addressLine: string, city: string): FacilityCard {
  return {
    id,
    name: `Harbor Packers (Fixture) — ${city} site`,
    operatorName: "Harbor Packers (Fixture)",
    brandName: null,
    addressLine,
    city,
    state: "IL",
    zip: null,
    facilityType: "unconfirmed",
    territoryStatus: "outside",
    provenance: "live",
    isDemo: false,
    crmStatus: "unknown",
    accountOwner: null,
    dnc: false,
    leadStatus: "new",
    bestPhone: null,
    callable: false,
  } as FacilityCard;
}

describe("locationMiss (siteChoice.ts)", () => {
  it("names the rep's location and the site the brief covers instead", () => {
    const brief = elkGroveBrief(repInput("1350 Munger Rd, Bartlett, IL 60103"));
    expect(locationMiss(brief, EGV_SITE)).toEqual({
      location: "1350 Munger Rd, Bartlett, IL 60103",
      site: "1470 Brummel Avenue, Elk Grove Village, IL 60007",
    });
    // Before the site record loads, the brief's own city decides when the location names a city.
    expect(locationMiss(brief, null)?.location).toBe("1350 Munger Rd, Bartlett, IL 60103");
    expect(locationMiss(elkGroveBrief(repInput("Bartlett, IL")), null)).toEqual({ location: "Bartlett, IL", site: "1470 Brummel Avenue, Elk Grove Village, IL 60007" });
  });

  it("is null when the site is at the location, when the rep picked it, or when no rep location was entered", () => {
    expect(locationMiss(elkGroveBrief(repInput("Elk Grove Village, IL")), EGV_SITE)).toBeNull();
    expect(locationMiss(elkGroveBrief(repInput("1470 Brummel Ave, Elk Grove Village, IL")), EGV_SITE)).toBeNull();
    expect(locationMiss(elkGroveBrief({ ...repInput("Bartlett, IL"), selectedFacilityId: "fac_egv" }), EGV_SITE)).toBeNull();
    // A batch lead's city (no locationSource) and a name-only search are not the rep's location.
    expect(locationMiss(elkGroveBrief({ query: "Harbor Packers (Fixture)", hints: { expectedCity: "Bartlett", expectedState: "IL" } }), EGV_SITE)).toBeNull();
    expect(locationMiss(elkGroveBrief({ query: "Harbor Packers (Fixture)" }), EGV_SITE)).toBeNull();
    expect(locationMiss(elkGroveBrief(null), EGV_SITE)).toBeNull();
  });

  it("a street-only location waits for the site's street; a different street in the same place is a miss", () => {
    const brief = elkGroveBrief(repInput("1350 Munger Rd"));
    expect(locationMiss(brief, null)).toBeNull();
    expect(locationMiss(brief, EGV_SITE)?.location).toBe("1350 Munger Rd");
    expect(locationMiss(elkGroveBrief(repInput("1470 Brummel Avenue")), EGV_SITE)).toBeNull();
  });

  it("while the rep picks: a miss when no candidate is at the location, with no site named", () => {
    const candidates = [card("fac_a", "1470 Brummel Avenue", "Elk Grove Village"), card("fac_b", "1460 Brummel Ave", "Elk Grove Village")];
    const picking = elkGroveBrief(repInput("Bartlett, IL"), { status: "needs_site_selection", facilityId: null, candidates });
    expect(locationMiss(picking, null)).toEqual({ location: "Bartlett, IL", site: null });
    const oneMatches = elkGroveBrief(repInput("Bartlett, IL"), { status: "needs_site_selection", facilityId: null, candidates: [...candidates, card("fac_c", "1350 Munger Road", "Bartlett")] });
    expect(locationMiss(oneMatches, null)).toBeNull();
  });

  it("no site found at all: a miss with no site named", () => {
    const none = elkGroveBrief(repInput("Bartlett, IL"), { status: "draft", facilityId: null, facilityName: null, city: null, state: null });
    const noSite: BriefView = { ...none, content: { ...none.content, site: { ...none.content.site, facilityId: null, address: null } } };
    expect(locationMiss(noSite, null)).toEqual({ location: "Bartlett, IL", site: null });
  });
});

describe("BriefBody: the notice under the title", () => {
  const render = (brief: BriefView) =>
    tsxRenderer("src/components/research/BriefView.tsx")("BriefBody", {
      brief,
      facility: null,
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

  it("says which location was not found and which site the brief covers, with the way to research the plant", () => {
    const html = render(elkGroveBrief(repInput("1350 Munger Rd, Bartlett, IL 60103")));
    const text = locationMissText("1350 Munger Rd, Bartlett, IL 60103", "1470 Brummel Avenue, Elk Grove Village, IL 60007");
    expect(text).toBe("We didn't find a site at 1350 Munger Rd, Bartlett, IL 60103. This brief covers 1470 Brummel Avenue, Elk Grove Village, IL 60007.");
    const notice = /<div class="notice notice-warn [^"]*" data-field="location-miss">([\s\S]*?)<\/div>/.exec(html);
    expect(notice, "notice rendered").toBeTruthy();
    expect(notice![1].replace(/<!-- -->/g, "")).toContain(text.replace(/'/g, "&#x27;"));
    expect(notice![1]).toContain(`<a href="/research?company=Harbor%20Packers%20(Fixture)#research-company">${RESEARCH_THE_PLANT}</a>`);
    // Right under the title, before anything else on the page.
    expect(html.indexOf('data-field="location-miss"')).toBeGreaterThan(html.indexOf("</header>"));
    expect(html.indexOf('data-field="location-miss"')).toBeLessThan(html.indexOf("<section"));
  });

  it("is absent when the brief's site is at the rep's location, or for a batch lead", () => {
    expect(render(elkGroveBrief(repInput("Elk Grove Village, IL")))).not.toContain('data-field="location-miss"');
    expect(render(elkGroveBrief({ query: "Harbor Packers (Fixture)", hints: { expectedCity: "Bartlett", expectedState: "IL" } }))).not.toContain(
      'data-field="location-miss"',
    );
  });

  it("while the rep picks, the notice sits above the picker, whose own link is the way out", () => {
    const candidates = [card("fac_a", "1470 Brummel Avenue", "Elk Grove Village"), card("fac_b", "1460 Brummel Ave", "Elk Grove Village")];
    const html = render(elkGroveBrief(repInput("Bartlett, IL"), { status: "needs_site_selection", facilityId: null, candidates }));
    const at = html.indexOf('data-field="location-miss"');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(html.indexOf('aria-labelledby="pick-site-h"'));
    expect(html).toContain("We didn&#x27;t find a site at Bartlett, IL.");
    expect(html.split(RESEARCH_THE_PLANT).length - 1).toBe(1);
  });
});
