/**
 * Pilot-pass labels (docs/pilot/IMPLEMENTATION_PLAN.md decision 2, B3): one builder per count label for the UI, the
 * guide and tests; plurals; identity line by role; route age from the document date; territory wording with no
 * article heuristic (lead answer G2); and no territory, rep or seed-company literal anywhere in the file (rule 4).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ADD_PLAN_NOTE_LABEL,
  ASK_FIRST,
  EVIDENCE_AND_DETAILS,
  EXCERPT_KIND_LABEL,
  MATCH_DEFINITIONS,
  NEEDS_A_NUMBER,
  NEEDS_NAME_CODES,
  SEE_WHAT_WAS_REMOVED,
  UNASSIGNED,
  UNDATED,
  addToCampaignLabel,
  alreadyInLabel,
  alreadyThereLabel,
  callsShortcutLabel,
  createCampaignLabel,
  eligibleLabel,
  filtersLabel,
  identityLine,
  inTerritoryPhrase,
  localMatchesLabel,
  matchActionHref,
  needNumberLabel,
  needReviewLabel,
  nothingToAddLabel,
  ownerText,
  placeText,
  plural,
  removedLabel,
  researchMatchAction,
  reviewHeldInLabel,
  reviewHeldLabel,
  routeAgeLabel,
  selectedCountLabel,
  siteDescriptor,
  territoryNameOr,
} from "@/lib/client/vocabulary";

describe("researchMatchAction (decision 2 table)", () => {
  it("eligible > 0, review 0 → View N eligible", () => {
    expect(researchMatchAction({ eligible: 2, review: 0, removed: 0, resultCount: 5, status: "succeeded" })).toEqual({
      label: "View 2 eligible",
      target: "matches",
      beneath: null,
      secondary: null,
    });
  });
  it("eligible > 0, review > 0 → View N eligible + M need review", () => {
    expect(researchMatchAction({ eligible: 2, review: 2, removed: 1, resultCount: 5, status: "succeeded" })).toEqual({
      label: "View 2 eligible",
      target: "matches",
      beneath: null,
      secondary: { label: "2 need review", target: "needs-review" },
    });
    expect(researchMatchAction({ eligible: 1, review: 1, removed: 0, resultCount: 2, status: "partial" }).secondary?.label).toBe("1 needs review");
  });
  it("eligible 0, review > 0 → Review M held, 0 eligible beneath", () => {
    expect(researchMatchAction({ eligible: 0, review: 3, removed: 0, resultCount: 3, status: "succeeded" })).toEqual({
      label: "Review 3 held",
      target: "needs-review",
      beneath: "0 eligible",
      secondary: null,
    });
  });
  it("eligible 0, review 0, succeeded → 0 matches + Edit this search", () => {
    expect(researchMatchAction({ eligible: 0, review: 0, removed: 4, resultCount: 4, status: "succeeded" })).toEqual({
      label: "0 matches",
      target: "edit-search",
      beneath: "4 removed by validation",
      secondary: { label: "Edit this search", target: "edit-form" },
    });
    expect(researchMatchAction({ eligible: 0, review: 0, removed: 0, resultCount: 0, status: "succeeded" }).beneath).toBeNull();
  });
  it("not reviewed yet → View N matches", () => {
    expect(researchMatchAction({ eligible: null, review: null, removed: null, resultCount: 4, status: "succeeded" })).toEqual({
      label: "View 4 matches",
      target: "matches",
      beneath: null,
      secondary: null,
    });
    expect(researchMatchAction({ eligible: null, review: null, removed: null, resultCount: 1, status: "succeeded" }).label).toBe("View 1 match");
  });
  it("pending / failed with nothing reviewed never claims a result", () => {
    expect(researchMatchAction({ eligible: null, review: null, removed: null, resultCount: 0, status: "pending" }).label).toBe("Open search");
    expect(researchMatchAction({ eligible: 0, review: 0, removed: 0, resultCount: 0, status: "failed" }).label).toBe("Open search");
  });
});

describe("matchActionHref", () => {
  it("lands on the right section", () => {
    expect(matchActionHref("s1", "matches")).toBe("/research/searches/s1");
    expect(matchActionHref("s1", "matches", "calls")).toBe("/research/searches/s1?from=calls");
    expect(matchActionHref("s1", "needs-review")).toBe("/research/searches/s1#needs-review");
    expect(matchActionHref("s1", "needs-review", "calls")).toBe("/research/searches/s1?from=calls#needs-review");
    expect(matchActionHref("s1", "edit-search")).toBe("/research/searches/s1#edit-search");
    expect(matchActionHref("s1", "edit-form")).toBe("/research?edit=s1#find-similar");
  });
});

describe("count labels and plurals", () => {
  it("1 / 2", () => {
    expect(plural(1, "facility", "facilities")).toBe("1 facility");
    expect(plural(2, "facility", "facilities")).toBe("2 facilities");
    expect(eligibleLabel(2)).toBe("View 2 eligible");
    expect(needReviewLabel(1)).toBe("1 needs review");
    expect(needReviewLabel(2)).toBe("2 need review");
    expect(reviewHeldLabel(3)).toBe("Review 3 held");
    expect(removedLabel(1)).toBe("1 removed by validation");
    expect(needNumberLabel(1)).toBe("1 needs a number");
    expect(needNumberLabel(2)).toBe("2 need a number");
    expect(reviewHeldInLabel(3, "Bakery plants")).toBe("Review 3 held in Bakery plants");
  });
  it("Calls shortcut keeps the stored search name verbatim", () => {
    expect(callsShortcutLabel(2, "X plants")).toBe("Review 2 eligible in X plants");
    expect(callsShortcutLabel(1, "North Shore snack & bakery plants — similar to a reference")).toBe(
      "Review 1 eligible in North Shore snack & bakery plants — similar to a reference",
    );
  });
  it("local matches: the territory name stands alone as a value (G2)", () => {
    expect(localMatchesLabel(2, "North Shore waterfront")).toBe("View 2 eligible · North Shore waterfront");
    expect(localMatchesLabel(2, null)).toBe("View 2 eligible");
    expect(localMatchesLabel(0, "  ")).toBe("View 0 eligible");
  });
  it("campaign picker", () => {
    expect(createCampaignLabel(1)).toBe("Create campaign with 1 facility");
    expect(createCampaignLabel(3)).toBe("Create campaign with 3 facilities");
    expect(addToCampaignLabel(2, "Spring bakeries")).toBe("Add 2 to Spring bakeries");
    expect(alreadyInLabel("Spring bakeries")).toBe("Already in Spring bakeries · Open in queue");
    expect(alreadyThereLabel(1)).toBe("1 already in this campaign");
    expect(nothingToAddLabel({ held: [{ facilityId: "f", name: "X", reason: "r" }], alreadyPresent: 0 })).toBe("Nothing to add: 1 held for review");
    expect(nothingToAddLabel({ held: [], alreadyPresent: 2 })).toBe("Nothing to add: 2 already in this campaign");
    expect(nothingToAddLabel({ held: [], alreadyPresent: 0 })).toBe("Nothing to add");
    expect(ADD_PLAN_NOTE_LABEL.reference_site).toBe("Reference site — outside the territory");
    expect(ADD_PLAN_NOTE_LABEL.outside_territory).toBe("Outside territory — will be queued");
  });
  it("selection and filters", () => {
    expect(selectedCountLabel(1)).toBe("1 selected");
    expect(filtersLabel(0)).toBe("Filters");
    expect(filtersLabel(2)).toBe("Filters (2)");
  });
});

describe("territory and place", () => {
  it("territoryNameOr", () => {
    expect(territoryNameOr(null)).toBe("the territory");
    expect(territoryNameOr("  ")).toBe("the territory");
    expect(territoryNameOr("Reno")).toBe("Reno");
  });
  it("inTerritoryPhrase never adds an article (G2) and is neutral when unknown", () => {
    expect(inTerritoryPhrase("Reno")).toBe("in Reno");
    expect(inTerritoryPhrase("The Valley")).toBe("in The Valley");
    expect(inTerritoryPhrase("North Shore waterfront")).toBe("in North Shore waterfront");
    expect(inTerritoryPhrase(null)).toBe("in the territory");
    expect(inTerritoryPhrase("")).toBe("in the territory");
  });
  it("placeText and siteDescriptor", () => {
    expect(placeText("Reno", "NV")).toBe("Reno, NV");
    expect(placeText("Reno", null)).toBe("Reno");
    expect(placeText(null, null)).toBeNull();
    expect(siteDescriptor("Example Crackers — Reno plant")).toBe("Reno plant");
    expect(siteDescriptor("Example Crackers")).toBe("Site");
    expect(siteDescriptor(null)).toBe("Site");
  });
  it("identityLine by role", () => {
    const base = { facilityName: "Example Crackers — Reno plant", city: "Reno", state: "NV" };
    expect(identityLine({ ...base, territoryStatus: "outside", isReference: true })).toBe("Reference site · Reno plant, Reno, NV · Outside territory");
    const notRef = identityLine({ ...base, territoryStatus: "outside", isReference: false });
    expect(notRef).toBe("Reno plant, Reno, NV · Outside territory");
    expect(notRef).not.toContain("Reference site");
    expect(identityLine({ ...base, territoryStatus: "unverified" })).toBe("Reno plant, Reno, NV · Territory unverified");
    expect(identityLine({ facilityName: "Harborline Bakery — Point Marina bakery", city: "Alameda", state: "CA", territoryStatus: "inside", zone: "Estuary" })).toBe(
      "Alameda, CA · In territory · Estuary",
    );
    expect(identityLine({ ...base, territoryStatus: "inside" })).toBe("Reno, NV · In territory");
  });
});

describe("routeAgeLabel", () => {
  const now = new Date("2026-11-20T12:00:00Z");
  it("13 months old → Number dated YYYY; 6 months → null; null → null", () => {
    expect(routeAgeLabel("2025-10-15", now)).toBe("Number dated 2025");
    expect(routeAgeLabel("2021-03-01", now)).toBe("Number dated 2021");
    expect(routeAgeLabel("2026-05-20", now)).toBeNull();
    expect(routeAgeLabel(null, now)).toBeNull();
    expect(routeAgeLabel("not a date", now)).toBeNull();
  });
});

describe("shared labels and constants", () => {
  it("wave-0 shared labels", () => {
    expect(SEE_WHAT_WAS_REMOVED).toBe("See what was removed");
    expect(ASK_FIRST).toBe("Ask first:");
    expect(NEEDS_A_NUMBER).toBe("Needs a number");
    expect(UNDATED).toBe("undated");
    expect(EVIDENCE_AND_DETAILS).toBe("Evidence & details");
    expect(UNASSIGNED).toBe("Unassigned");
    expect(ownerText(null)).toBe("Unassigned");
    expect(ownerText(" Dana ")).toBe("Dana");
    expect(MATCH_DEFINITIONS.map((d) => d.term)).toEqual(["Eligible", "Callable", "Match type"]);
    expect([...NEEDS_NAME_CODES].sort()).toEqual(["directory_or_map_page", "generic_page_title", "job_posting_address", "tagline_title"]);
    expect(EXCERPT_KIND_LABEL.list_link).toBe("Menu link on the page");
    expect(EXCERPT_KIND_LABEL.plain).toBe("");
  });

  it("each wave-1 owner has one empty marked block, in order, at the end of the file", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../src/lib/client/vocabulary.ts"), "utf8");
    const owners = ["BE-CONTENT", "BE-PLUMBING", "UI-RESEARCH", "UI-BRIEF", "UI-CALLS"];
    let last = -1;
    for (const o of owners) {
      const open = src.indexOf(`// <wave1:${o}>`);
      const close = src.indexOf(`// </wave1:${o}>`);
      expect(open, o).toBeGreaterThan(last);
      expect(close, o).toBeGreaterThan(open);
      last = close;
    }
  });
});

describe("rule 4: no territory, rep or seed-company literal in the vocabulary", () => {
  it("scans every line, comments included", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../src/lib/client/vocabulary.ts"), "utf8");
    for (const lit of ["East Bay", "Nick", "Mary's", "World Pantry", "True Story", "Firebrand", "TCHO"]) {
      expect(src.includes(lit), lit).toBe(false);
    }
  });
});
