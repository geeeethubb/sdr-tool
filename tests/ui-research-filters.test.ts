import { describe, expect, it } from "vitest";
import type { EvidenceView, FacilityCard, SearchResultView } from "@/lib/api-types";
import type { MatchKind } from "@/lib/types";
import {
  EMPTY_FILTERS,
  activeFilterCount,
  heldGroupOf,
  heldMissingFact,
  heldReason,
  heldVerifyQuestion,
  identitySourceOf,
  sourceRowHeadline,
  splitHeld,
  applyFilters,
  filterOptions,
  groupResults,
  hasActiveFilters,
  hiddenSelectionText,
  parseFilterState,
  resultGroup,
  resultProcesses,
  reviewReasonText,
  selectionSummary,
  toggle,
} from "@/components/research/searchFilters";
import { MATCH_KIND_SHORT, TERRITORY_LABEL, briefStatusLabel, briefTitle, isDemoSearch, placeOf, runStatusLabel, searchStatusLabel, shortDate } from "@/components/research/labels";
import { askForOf, firstScreenMessage, fitText, matchCounts, matchCountsText, routeCell, routeLineText, shortReasonText, splitRouteLine } from "@/components/research/matchFields";
import { MATCH_KIND_LABEL, TERRITORY_LABEL as VOCAB_TERRITORY } from "@/lib/client/vocabulary";

function card(over: Partial<FacilityCard> = {}): FacilityCard {
  return {
    id: "fac_1",
    name: "Peerless Coffee & Tea — Oakland roasting plant",
    operatorName: "Peerless Coffee & Tea",
    brandName: null,
    addressLine: "260 Oak St",
    city: "Oakland",
    state: "CA",
    zip: "94607",
    facilityType: "production_plant",
    territoryStatus: "inside",
    provenance: "saved",
    isDemo: true,
    crmStatus: "unknown",
    accountOwner: null,
    dnc: false,
    leadStatus: "new",
    bestPhone: { id: "ph_1", e164: "+15107631763", display: "(510) 763-1763", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
    callable: true,
    ...over,
  };
}

function ev(field: string, claim: string, value: string | null = null, quote: string | null = null): EvidenceView {
  return { id: `ev_${field}_${claim.length}`, field, claim, value, status: "published", quote, observedAt: "2026-11-18", retrievedAt: null, provenance: "saved", source: null };
}

function result(id: string, over: Partial<SearchResultView> = {}, fac: Partial<FacilityCard> = {}): SearchResultView {
  return {
    id,
    rank: 1,
    facility: card({ id: `fac_${id}`, ...fac }),
    matchKind: "workflow_comparison",
    matchReason: "",
    sharedWorkflow: null,
    referenceOrgName: "Mary’s Gone Crackers",
    referenceBriefId: "brf_1",
    evidence: [],
    unconfirmed: [],
    nextAction: null,
    provenance: "saved",
    alsoIn: [],
    campaignIds: [],
    addressClaim: null,
    whatHappens: null,
    askFor: null,
    openingQuestion: null,
    ...over,
  };
}

describe("resultProcesses", () => {
  it("finds processes from the shared workflow, reason and evidence claims", () => {
    const r = result("a", {
      sharedWorkflow: "Roasted coffee bagged for wholesale cases",
      evidence: [ev("process", "Oakland roasting plant", "roasting")],
    });
    expect(resultProcesses(r)).toEqual(["bagging", "roasting"]);
  });

  it("matches word forms: bakery -> baking, brewery -> brewing, canned -> canning, sealed -> sealing", () => {
    expect(resultProcesses(result("a", { matchReason: "Production bakery at Alameda Point" }))).toEqual(["baking"]);
    expect(resultProcesses(result("b", { matchReason: "Brewery with a canning line" }))).toEqual(["canning", "brewing"]);
    expect(resultProcesses(result("c", { sharedWorkflow: "Sealed deli packs into cases" }))).toEqual(["sealing"]);
  });

  it("does not read 'fulfillment' as filling or 'can' as canning", () => {
    expect(resultProcesses(result("a", { matchReason: "Order fulfillment you can verify" }))).toEqual([]);
  });

  it("ignores raw quotes and unconfirmed items", () => {
    const r = result("a", {
      evidence: [ev("other", "Company page", null, "We love mixing and bottling things")],
      unconfirmed: ["manual bagging?"],
    });
    expect(resultProcesses(r)).toEqual([]);
  });

  it("ignores evidence fields unrelated to the operation (e.g. phone)", () => {
    expect(resultProcesses(result("a", { evidence: [ev("phone", "Roasting line phone number")] }))).toEqual([]);
  });
});

describe("filterOptions / applyFilters", () => {
  const rows = [
    result("1", { matchKind: "workflow_comparison", sharedWorkflow: "Bagged coffee into cases" }),
    result("2", { matchKind: "company_peer", matchReason: "Commercial bakery" }, { bestPhone: null, callable: false, city: "Alameda", name: "Firebrand" }),
    result("3", { matchKind: "existing_customer", sharedWorkflow: "Case packing" }, { dnc: true, callable: false }),
  ];

  it("only offers chips present in the results, with real counts", () => {
    const o = filterOptions(rows);
    expect(o.kinds.map((k) => [k.value, k.count])).toEqual([
      ["company_peer", 1],
      ["workflow_comparison", 1],
      ["existing_customer", 1],
    ]);
    // Deliberate change (audit vocabulary): chips use the shared match-kind label, the same on rows and the brief.
    expect(o.kinds.find((k) => k.value === "existing_customer")?.label).toBe("Existing Formic customer");
    expect(o.route).toEqual([
      { value: "callable", label: "Callable", count: 1 },
      { value: "needs_number", label: "Needs a number", count: 1 },
    ]);
    expect(o.processes.map((p) => p.value)).toEqual(["bagging", "baking"]);
    expect(o.processes[0].label).toBe("Bagging");
  });

  it("ORs within a group and ANDs across groups", () => {
    const kinds: MatchKind[] = ["company_peer", "workflow_comparison"];
    expect(applyFilters(rows, { ...EMPTY_FILTERS, kinds }).map((r) => r.id)).toEqual(["1", "2"]);
    expect(applyFilters(rows, { ...EMPTY_FILTERS, kinds, route: ["callable"] }).map((r) => r.id)).toEqual(["1"]);
    expect(applyFilters(rows, { ...EMPTY_FILTERS, route: ["needs_number"] }).map((r) => r.id)).toEqual(["2"]);
    expect(applyFilters(rows, { ...EMPTY_FILTERS, route: ["callable", "needs_number"] }).map((r) => r.id)).toEqual(["1", "2"]);
    expect(applyFilters(rows, { ...EMPTY_FILTERS, processes: ["baking"] }).map((r) => r.id)).toEqual(["2"]);
  });

  it("text filter matches every word across name, city and workflow", () => {
    expect(applyFilters(rows, { ...EMPTY_FILTERS, text: "alameda firebrand" }).map((r) => r.id)).toEqual(["2"]);
    expect(applyFilters(rows, { ...EMPTY_FILTERS, text: "  case  " }).map((r) => r.id)).toEqual(["1", "3"]);
    expect(applyFilters(rows, { ...EMPTY_FILTERS, text: "nothing-like-this" })).toEqual([]);
  });

  it("no filters returns everything", () => {
    expect(applyFilters(rows, EMPTY_FILTERS)).toHaveLength(3);
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, text: " x " })).toBe(true);
  });

  it("toggle adds and removes", () => {
    expect(toggle(["a"], "b")).toEqual(["a", "b"]);
    expect(toggle(["a", "b"], "a")).toEqual(["b"]);
  });

  it("parseFilterState drops unknown values from storage", () => {
    expect(parseFilterState({ kinds: ["company_peer", "bogus"], route: ["callable", 3], processes: ["baking", "welding"], text: 5 })).toEqual({
      kinds: ["company_peer"],
      route: ["callable"],
      processes: ["baking"],
      text: "",
    });
    expect(parseFilterState(null)).toEqual(EMPTY_FILTERS);
  });
});

describe("labels", () => {
  it("search status shows Setup needed only without a provider", () => {
    expect(searchStatusLabel("partial", false).label).toBe("Setup needed");
    expect(searchStatusLabel("partial", true).label).toBe("Live pending");
    expect(searchStatusLabel("pending", true).label).toBe("Pending");
    expect(searchStatusLabel("succeeded", false).label).toBe("Done");
    expect(searchStatusLabel("failed", true).label).toBe("Retry");
    expect(runStatusLabel("failed", true).label).toBe("Retry");
  });

  it("brief and run status labels", () => {
    expect(briefStatusLabel("needs_site_selection").label).toBe("Pick a site");
    expect(briefStatusLabel("saved_only").label).toBe("Saved only");
    expect(runStatusLabel("blocked", true).label).toBe("Blocked");
    expect(runStatusLabel("pending", false).label).toBe("Setup needed");
  });

  it("keeps saved demo records separate from searches that ran", () => {
    expect(isDemoSearch({ inputKind: "saved_records", isDemo: true, runId: null })).toBe(true);
    expect(isDemoSearch({ inputKind: "saved_records", isDemo: false, runId: "run_1" })).toBe(true);
    expect(isDemoSearch({ inputKind: "reference_brief", isDemo: true, runId: "run_4" })).toBe(false);
    expect(isDemoSearch({ inputKind: "plain", isDemo: false, runId: null })).toBe(false);
  });

  it("place and title helpers never invent", () => {
    expect(placeOf("Reno", "NV")).toBe("Reno, NV");
    expect(placeOf(null, "CA")).toBe("CA");
    expect(placeOf(" ", null)).toBeNull();
    expect(briefTitle({ orgName: null, query: "worldpantry.com" })).toBe("worldpantry.com");
    expect(briefTitle({ orgName: "World Pantry", query: "x" })).toBe("World Pantry");
  });
});

/* ------------------------------------------------------------------ */
/* Credibility groups, counts and the collapsed match row              */
/* ------------------------------------------------------------------ */

describe("review groups", () => {
  const eligible = result("e1", { reviewStatus: "eligible" });
  const legacy = result("e2"); // no review fields = eligible
  const held = result("h1", { reviewStatus: "needs_review", reviewReasons: [{ code: "directory_or_map_page", text: "A directory page, not a named operator." }] });
  const heldFacility = result("h2", { reviewStatus: "eligible" }, { reviewStatus: "needs_review", reviewReasons: [{ code: "site_unverified", text: "No street address for this site." }] });
  const removed = result("r1", { reviewStatus: "unsupported", reviewReasons: [{ code: "weak_evidence_only", text: "Only an allergen list mentions it." }] });
  const canonical = result("c1", { reviewStatus: "eligible" });
  const linked = result("l1", { reviewStatus: "linked" }, { reviewStatus: "linked", linkedTo: { facilityId: canonical.facility.id, name: canonical.facility.name } });
  const orphanLinked = result("l2", { reviewStatus: "linked" }, { reviewStatus: "linked", linkedTo: { facilityId: "fac_elsewhere", name: "Elsewhere (Fixture)" } });

  it("absent review fields mean eligible; a held facility holds its row; unsupported is removed", () => {
    expect(resultGroup(legacy)).toBe("eligible");
    expect(resultGroup(eligible)).toBe("eligible");
    expect(resultGroup(held)).toBe("review");
    expect(resultGroup(heldFacility)).toBe("review");
    expect(resultGroup(removed)).toBe("removed");
    expect(resultGroup(linked)).toBe("linked");
  });

  it("splits rows; a linked record folds into its canonical row, never a second prospect; none disappears", () => {
    const g = groupResults([eligible, held, removed, canonical, linked, orphanLinked, heldFacility]);
    expect(g.eligible.map((r) => r.id)).toEqual(["e1", "c1", "l2"]);
    expect(g.review.map((r) => r.id)).toEqual(["h1", "h2"]);
    expect(g.removed.map((r) => r.id)).toEqual(["r1"]);
    expect(g.linkedOn.get(canonical.facility.id)?.map((r) => r.id)).toEqual(["l1"]);
    expect(g.reviewed).toBe(true);
    const total = g.eligible.length + g.review.length + g.removed.length + [...g.linkedOn.values()].flat().length;
    expect(total).toBe(7);
    expect(groupResults([legacy]).reviewed).toBe(false);
  });

  it("states the review reason from the result first, then its facility", () => {
    expect(reviewReasonText(held)).toBe("A directory page, not a named operator.");
    expect(reviewReasonText(heldFacility)).toBe("No street address for this site.");
    expect(reviewReasonText(result("x"))).toBe("Needs review");
  });

  it("chip counts come from the eligible rows only, so they agree with the list", () => {
    const g = groupResults([eligible, held, removed]);
    expect(filterOptions(g.eligible).kinds.map((k) => [k.label, k.count])).toEqual([["Workflow comparison", 1]]);
  });
});

describe("hidden selection", () => {
  const a = result("a", {}, { name: "Alpha Bakery (Fixture)" });
  const b = result("b", {}, { name: "Beta Snacks (Fixture)" });

  it("counts selected rows the filters hide", () => {
    const visible = applyFilters([a, b], { ...EMPTY_FILTERS, text: "alpha" });
    expect(selectionSummary([a.facility.id, b.facility.id], visible)).toEqual({ total: 2, shown: 1, hidden: [b.facility.id] });
    expect(selectionSummary([a.facility.id, a.facility.id], [a, b])).toEqual({ total: 1, shown: 1, hidden: [] });
    expect(hiddenSelectionText(1)).toBe("1 selected row hidden by filters");
    expect(hiddenSelectionText(3)).toBe("3 selected rows hidden by filters");
  });
});

describe("match counts", () => {
  const ok = result("ok", { reviewStatus: "eligible" });
  const dnc = result("dnc", { reviewStatus: "eligible" }, { dnc: true });
  const outside = result("out", { reviewStatus: "eligible" }, { territoryStatus: "outside" });
  const held = result("held", { reviewStatus: "needs_review" });
  const gone = result("gone", { reviewStatus: "unsupported" });
  const canon = result("canon", { reviewStatus: "eligible" });
  const twin = result("twin", { reviewStatus: "linked" }, { linkedTo: { facilityId: canon.facility.id, name: "x" } });

  it("server counts win; otherwise distinct facilities by the same rule (in territory, not DNC, same site once)", () => {
    expect(matchCounts({ eligibleCount: 7, reviewCount: 1, removedCount: 2 }, [ok])).toEqual({ eligible: 7, review: 1, removed: 2 });
    expect(matchCounts({}, [ok, dnc, outside, held, gone, canon, twin])).toEqual({ eligible: 2, review: 1, removed: 1 });
    expect(matchCounts({}, [result("legacy")])).toBeNull();
  });

  it("header reads eligible vs review in words; 0 matches only after success with nothing eligible or held", () => {
    expect(matchCountsText("succeeded", 5, "live", { eligible: 3, review: 2, removed: 0 })).toBe("3 eligible · 2 need review");
    expect(matchCountsText("succeeded", 2, "live", { eligible: 0, review: 0, removed: 2 })).toBe("0 matches");
    expect(matchCountsText("failed", 2, "live", { eligible: 0, review: 0, removed: 2 })).toBeNull();
    expect(matchCountsText("succeeded", 5, "live", null)).toBe("5 matches");
    expect(matchCountsText("partial", 2, "saved", null)).toBe("2 saved matches");
  });

  it("first-screen message: review jump, removed explanation, or 0 matches with one next action", () => {
    expect(firstScreenMessage("succeeded", { eligible: 2, review: 1, removed: 0 })).toBeNull();
    expect(firstScreenMessage("succeeded", { eligible: 0, review: 3, removed: 1 })).toEqual({ title: "No eligible matches yet — 3 need review", detail: null, jump: "review" });
    expect(firstScreenMessage("succeeded", { eligible: 0, review: 1, removed: 0 })?.title).toBe("No eligible matches yet — 1 needs review");
    const removedOnly = firstScreenMessage("succeeded", { eligible: 0, review: 0, removed: 2 });
    expect(removedOnly).toMatchObject({ title: "0 matches", jump: "removed" });
    expect(removedOnly?.detail).toMatch(/^2 results were removed by validation/);
    expect(firstScreenMessage("succeeded", { eligible: 0, review: 0, removed: 0 })).toMatchObject({ title: "0 matches", jump: "find" });
    expect(firstScreenMessage("failed", { eligible: 0, review: 0, removed: 0 })).toMatchObject({ title: "No results yet", jump: null });
    expect(firstScreenMessage("partial", { eligible: 0, review: 0, removed: 1 })).toMatchObject({ title: "No eligible matches yet", jump: "removed" });
  });
});

describe("collapsed row helpers", () => {
  it("one specific clause: the server's short reason, else the first sentence without its source parenthetical", () => {
    expect(shortReasonText({ shortReason: " 2022 city record lists a flow wrapper ", matchReason: "x" })).toBe("2022 city record lists a flow wrapper");
    expect(
      shortReasonText({ shortReason: null, matchReason: "Lists baking, mixing and flow wrapping on site (alameda.legistar.example, Sep 20, 2022). Packing is unknown." }),
    ).toBe("Lists baking, mixing and flow wrapping on site.");
    expect(shortReasonText({ shortReason: null, matchReason: "Makes a product in the same family (consumer packaged goods and gift sets)." })).toBe(
      "Makes a product in the same family (consumer packaged goods and gift sets).",
    );
    expect(shortReasonText({ shortReason: null, matchReason: "" })).toBeNull();
  });

  it("route and next step: route type label + number + basis with dates in the evidence-chip words, else the legacy route text, else Needs a number", () => {
    const now = new Date("2026-11-19T17:00:00Z");
    // The server sends the route dates with their kind (discovery.bestRouteOf): shown as is, year always included.
    const dated = { routeType: "company_line" as const, label: "Footer", phoneDisplay: "(510) 555-0111", basis: "published", sourceDate: "2026-11-18", dates: "Page date unknown · Retrieved Nov 18, 2026" };
    const typed = routeCell({ ...result("a"), bestRoute: dated }, now);
    expect(typed).toEqual({ kind: "route", typeLabel: "Company line", phone: "(510) 555-0111", basis: "Published · Page date unknown · Retrieved Nov 18, 2026", note: null });
    // The same text in any later year (no clock dependence).
    expect(routeCell({ ...result("a"), bestRoute: dated }, new Date("2027-06-01T12:00:00Z")).basis).toBe("Published · Page date unknown · Retrieved Nov 18, 2026");
    const confirmed = routeCell({ ...result("r"), bestRoute: { ...dated, basis: "rep_confirmed", dates: "Confirmed by rep Nov 20, 2026" } }, now);
    expect(confirmed.basis).toBe("Rep-confirmed · Confirmed by rep Nov 20, 2026");
    // An older payload without dates: the stored date is not called a page date, and it carries its year.
    const old = routeCell({ ...result("b"), bestRoute: { routeType: "facility_switchboard", label: "Plant office", phoneDisplay: "(510) 555-0112", basis: "rep_confirmed", sourceDate: "2022-09-20" } }, now);
    expect(old.basis).toBe("Rep-confirmed · Source date Sep 20, 2022");
    const thisYear = routeCell({ ...result("t"), bestRoute: { ...dated, dates: undefined } }, now);
    expect(thisYear.basis).toBe("Published · Source date Nov 18, 2026");
    const legacy = routeCell({ ...result("c", { nextAction: "Facility switchboard · published Nov 18, 2026" }) });
    expect(legacy).toMatchObject({ kind: "route", typeLabel: null, phone: "(510) 763-1763", note: "Facility switchboard · published Nov 18, 2026" });
    const none = routeCell(result("d", { nextAction: "Find a phone route — example.com contact page" }, { bestPhone: null, callable: false }));
    expect(none).toMatchObject({ kind: "needs_number", note: "Find a phone route — example.com contact page" });
    expect(routeCell(result("e", {}, { dnc: true })).kind).toBe("dnc");
  });
});

describe("shared vocabulary", () => {
  it("labels.ts re-exports the vocabulary maps instead of keeping copies", () => {
    expect(MATCH_KIND_SHORT).toBe(MATCH_KIND_LABEL);
    expect(TERRITORY_LABEL).toBe(VOCAB_TERRITORY);
  });

  it("dates always carry their year, whatever the current year", () => {
    const now = new Date("2026-11-19T17:00:00Z");
    expect(shortDate("2026-11-18", now)).toBe("Nov 18, 2026");
    expect(shortDate("2026-11-18", new Date("2027-01-05T12:00:00Z"))).toBe("Nov 18, 2026");
    expect(shortDate("2026-11-18")).toBe("Nov 18, 2026");
    expect(shortDate("2022-09-20", now)).toBe("Sep 20, 2022");
    expect(shortDate(null, now)).toBeNull();
    expect(shortDate("not a date", now)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Pilot pass: filter count, held grouping, fit and routing line        */
/* ------------------------------------------------------------------ */

describe("filters toolbar (UR4)", () => {
  it("counts chip filters only; the always-visible text search is not one", () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTERS, text: "oakland" })).toBe(0);
    expect(activeFilterCount({ kinds: ["company_peer"], route: ["callable"], processes: ["baking", "mixing"], text: "x" })).toBe(4);
  });
});

describe("held rows (UR7)", () => {
  const dir = result("d", { reviewStatus: "needs_review", reviewReasons: [{ code: "directory_or_map_page", text: "A directory page lists several businesses." }] }, { addressLine: "221 7th St", city: "Oakland" });
  const job = result("j", { reviewStatus: "needs_review", reviewReasons: [{ code: "job_posting_address", text: "The address comes from a job posting." }] }, { addressLine: null, city: "Hayward" });
  const weak = result("w", { reviewStatus: "needs_review", reviewReasons: [{ code: "weak_evidence_only", text: "Only a menu link mentions crackers." }] });
  const named = result("n", { reviewStatus: "needs_review", heldGroup: "named", reviewReasons: [{ code: "directory_or_map_page", text: "Directory, but the server resolved a business." }] });

  it("pages that list businesses group under Sources needing a business name, even with a suggested name; the server's group wins", () => {
    expect(heldGroupOf(dir)).toBe("needs_business_name");
    expect(heldGroupOf(job)).toBe("needs_business_name");
    expect(heldGroupOf(weak)).toBe("named");
    expect(heldGroupOf(named)).toBe("named");
    const split = splitHeld([dir, weak, job, named]);
    expect(split.named.map((r) => r.id)).toEqual(["w", "n"]);
    expect(split.sources.map((r) => r.id)).toEqual(["d", "j"]);
  });

  it("a source row is headlined by street and city, else '<city> listing' — never the page title", () => {
    expect(sourceRowHeadline(dir)).toBe("221 7th St, Oakland");
    expect(sourceRowHeadline(job)).toBe("Hayward listing");
    expect(sourceRowHeadline(result("x", {}, { addressLine: null, city: null }))).toBe("Listing");
  });

  it("the missing fact and the question come from the server, else from the lead reason and the identity question", () => {
    const h = heldReason(dir);
    expect(heldMissingFact({ missingFact: "Business name at 221 7th St, Oakland" }, h)).toBe("Business name at 221 7th St, Oakland");
    expect(heldMissingFact({}, h)).toBe("A directory page lists several businesses.");
    expect(heldVerifyQuestion({ verifyQuestion: "Is this Ridge Snacks (Fixture) at 221 7th St?" }, h)).toBe("Is this Ridge Snacks (Fixture) at 221 7th St?");
    expect(heldVerifyQuestion({}, h)).toBe("Who operates the site at 221 7th St in Oakland, and what work happens there?");
    expect(heldVerifyQuestion({}, heldReason(weak))).toBeNull();
  });

  it("the identity source is the server's page, else the source behind the record's claims", () => {
    expect(identitySourceOf({ ...dir, identitySource: { url: "https://maps.fixture.example/x", title: "Map", domain: "maps.fixture.example" } })?.url).toBe("https://maps.fixture.example/x");
    expect(identitySourceOf(dir)).toBeNull();
  });
});

describe("fit sentence and routing line (UR6)", () => {
  it("the server's fit line wins; an older payload keeps the workflow + short reason composition", () => {
    const fit = { text: "Baking and mixing documented here in 2022.", year: 2022, scope: "historical" as const, evidenceIds: [], caveat: "Packing method unconfirmed" };
    expect(fitText({ fit, sharedWorkflow: "Baking", shortReason: "x", matchReason: "y" })).toEqual({ text: "Baking and mixing documented here in 2022.", workflow: null, fromServer: true });
    expect(fitText({ fit: null, sharedWorkflow: "Case packing", shortReason: "Packs cases by hand", matchReason: "" })).toEqual({ text: "Packs cases by hand", workflow: "Case packing", fromServer: false });
  });

  it("the routing line: the server's row form, else the shared callprep wording from the route type and the ask-for", () => {
    expect(routeLineText({ routeLine: "Company line · Ask for the production or packing manager", askFor: null })).toBe("Company line · Ask for the production or packing manager");
    const best = { routeType: "company_line" as const, label: "Footer", phoneDisplay: "(510) 555-0111", basis: "published", sourceDate: null };
    expect(routeLineText({ askFor: "Production / packing manager", bestRoute: best })).toBe("Company line · Ask for the production or packing manager");
    expect(routeLineText({ askFor: "Avery Lane (Fixture) — Plant manager", bestRoute: { ...best, routeType: "direct_line" } })).toBe("Direct line · Avery Lane (Fixture), Plant manager");
    expect(routeLineText({ askFor: "Operations manager", bestRoute: null })).toBe("Ask for the operations manager");
    expect(routeLineText({ askFor: null, bestRoute: null })).toBeNull();
    expect(askForOf({ askFor: "Avery Lane (Fixture)", askForKind: "contact" })).toEqual({ text: "Avery Lane (Fixture)", kind: "contact" });
  });

  it("splits a routing line into its route and ask-for parts", () => {
    expect(splitRouteLine("Company line · Ask for the production or packing manager")).toEqual({ route: "Company line", ask: "Ask for the production or packing manager" });
    expect(splitRouteLine("Ask for the operations manager")).toEqual({ route: null, ask: "Ask for the operations manager" });
    expect(splitRouteLine("Direct line · Avery Lane (Fixture), Plant manager")).toEqual({ route: "Direct line", ask: "Avery Lane (Fixture), Plant manager" });
    expect(splitRouteLine("Email only")).toEqual({ route: "Email only", ask: null });
  });
});
