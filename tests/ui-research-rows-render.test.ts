/**
 * East Bay Matches rendered to static HTML (MatchesBody, the presentational half of SavedSearchView): first screen
 * order (title → counts → criteria disclosure → filters with the match-kind help → first eligible row), each row
 * reading facility → why it fits → route and next step, the "Needs review (N)" group with reasons and no checkbox,
 * the collapsed "Removed by validation (N)" disclosure, same-site records shown once, first-screen messages when
 * nothing is eligible, the hidden-selection notice, what Add to campaign will add, held-for-review results, and no
 * numeric score anywhere. TEST DATA only (tests/ui-research-matches-fixtures.ts).
 */
import { describe, expect, it } from "vitest";
import type { AddMembersResponse, EvidenceView, SavedSearchView } from "@/lib/api-types";
import { MATCH_KIND_HELP } from "@/lib/client/vocabulary";
import { EMPTY_FILTERS, type SearchFilterState } from "@/components/research/searchFilters";
import { tsxRenderer } from "./workflow-render-tsx";
import { BAYLINE, COCOA, CONNECT, DIRECTORY, NOW, REMOVED, search, source } from "./ui-research-matches-fixtures";

const render = tsxRenderer("src/components/research/SavedSearchView.tsx");

function body(
  data: SavedSearchView,
  over: { filters?: SearchFilterState; selected?: string[]; revealSelected?: boolean; addResult?: AddMembersResponse | null } = {},
): string {
  return render("MatchesBody", {
    data,
    providers: null,
    filters: over.filters ?? EMPTY_FILTERS,
    onFilters: () => {},
    selected: new Set(over.selected ?? []),
    onSelected: () => {},
    last: null,
    onRemember: () => {},
    revealSelected: over.revealSelected ?? false,
    onRevealSelected: () => {},
    addResult: over.addResult ?? null,
    onDismissAddResult: () => {},
    now: NOW,
  });
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** Each piece must appear after the previous one. */
function expectOrder(haystack: string, pieces: string[]) {
  let at = 0;
  for (const piece of pieces) {
    const i = haystack.indexOf(piece, at);
    expect(i, `"${piece}" after offset ${at}`).toBeGreaterThanOrEqual(at);
    at = i + piece.length;
  }
}

/** Markup of the <li> for one result. */
function rowHtml(html: string, resultId: string): string {
  const start = html.indexOf(`data-result="${resultId}"`);
  expect(start, resultId).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</li>", start));
}

describe("first screen", () => {
  const html = body(search());
  const t = text(html);

  it("leads with title, counts, territory and reference, then criteria, filters and the first eligible facility", () => {
    expectOrder(t, [
      "East Bay snack & bakery plants like Mary’s (Fixture)",
      "2 eligible · 1 needs review",
      "East Bay waterfront",
      "Reference: Mary’s Gone Crackers",
      "Match criteria",
      "Company peer 1", // the filter chips come after the criteria disclosure
      "Bayline Snack Works (Fixture) — Oakland site",
    ]);
    expect(html.indexOf('placeholder="Filter by name, city, workflow"')).toBeGreaterThan(html.indexOf("Match criteria"));
    expect(html.indexOf('placeholder="Filter by name, city, workflow"')).toBeLessThan(html.indexOf(`data-result="${BAYLINE.id}"`));
    // The first facility link on the page is the first eligible facility.
    const firstFacility = /href="\/facilities\/([^"?]+)/.exec(html)![1];
    expect(firstFacility).toBe(BAYLINE.facility.id);
  });

  it("folds the reference query and the 'From the brief' facts into a closed Match criteria disclosure", () => {
    const start = html.indexOf("<details");
    const criteria = html.slice(start, html.indexOf("</details>", start));
    expect(criteria).toContain("Match criteria");
    expect(criteria).toContain("From the brief");
    expect(criteria).toContain("Produces crackers (published, this site, Nevada filing)");
    expect(criteria).toContain("“East Bay snack plants packing into bags, cartons or cases”");
    expect(html.slice(start, start + 40)).not.toMatch(/\sopen/);
    // The facts are not listed anywhere else (not above the filters).
    expect(t.split("Produces crackers (published, this site, Nevada filing)")).toHaveLength(2);
  });

  it("explains peer vs workflow comparison vs product comparison once, near the filter", () => {
    const help = html.slice(html.indexOf('id="match-kind-help"'));
    // The help follows the filter bar and precedes the first row.
    expect(html.indexOf('id="match-kind-help"')).toBeGreaterThan(html.indexOf('aria-label="Filters"'));
    expect(html.indexOf('id="match-kind-help"')).toBeLessThan(html.indexOf(`data-result="${BAYLINE.id}"`));
    expectOrder(text(help), [
      `Company peer ${MATCH_KIND_HELP.company_peer}`,
      // Always explained, even though no visible row in this search is a workflow comparison: the distinction is the point.
      `Workflow comparison ${MATCH_KIND_HELP.workflow_comparison}`,
      `Product comparison ${MATCH_KIND_HELP.product_comparison}`,
    ]);
    for (const k of ["company_peer", "workflow_comparison", "product_comparison"] as const) expect(t.split(MATCH_KIND_HELP[k])).toHaveLength(2);
    // Kinds outside the core three are explained only when present.
    expect(t).not.toContain(MATCH_KIND_HELP.existing_customer);
    expect(t).not.toContain(MATCH_KIND_HELP.possible_introduction);
    expect(html).toMatch(/role="group" aria-label="Match kind" aria-describedby="match-kind-help"/);
  });

  it("explains an existing-customer match when one is present", () => {
    const customer = { ...BAYLINE, id: "res_customer", matchKind: "existing_customer" as const, facility: { ...BAYLINE.facility, id: "fac_customer", name: "Customer Plant (Fixture)" } };
    const out = text(body(search({ results: [...search().results, customer] })));
    expect(out).toContain(`Existing Formic customer ${MATCH_KIND_HELP.existing_customer}`);
  });

  it("filter chips count the eligible rows only (the held row is not in the chips)", () => {
    expect(t).toContain("Company peer 1");
    expect(t).toContain("Product comparison 1");
    expect(t).toContain("Callable 2");
  });
});

describe("match rows", () => {
  const html = body(search());

  it("a collapsed row reads facility → why it fits → route and next step, then Details", () => {
    const row = text(rowHtml(html, BAYLINE.id));
    expectOrder(row, [
      "Bayline Snack Works (Fixture) — Oakland site",
      "Oakland, CA · In territory",
      "Hand case packing — Bakes crackers and packs bags into cases by hand at this site",
      "Company peer",
      "Company line",
      "(510) 555-0142",
      "Published · Page date unknown · Retrieved Nov 18, 2026",
      "Ask for: Packaging manager",
      "Details",
    ]);
  });

  it("keeps the address, sources, opener and memberships behind a closed Details panel", () => {
    const row = rowHtml(html, BAYLINE.id);
    const id = /aria-controls="([^"]+)"/.exec(row)![1];
    expect(row).toMatch(/aria-expanded="false"/);
    const panel = row.slice(row.indexOf(`id="${id}"`));
    expect(panel.slice(0, 120)).toMatch(/hidden=""/);
    expectOrder(text(panel), [
      "Bayline Foods (Fixture)",
      "1200 Embarcadero, Oakland, CA 94606",
      "bayline-snack-works.fixture.example",
      "Cracker baking, bagging and hand case packing",
      "Hand case packing — Like Mary’s Gone Crackers",
      "case erecting ?",
      "“How do bagged crackers get into shipping cases today — mostly by hand?”",
      "Reference: Mary’s Gone Crackers",
      "Open facility record",
    ]);
  });

  it("Details lets the rep expand every evidence row behind the match, grouped by source, collapsed by default", () => {
    const ev = (id: string, over: Partial<EvidenceView>): EvidenceView => ({
      id,
      field: "work_step",
      claim: "Hand case packing",
      value: null,
      status: "published",
      quote: "We bake crackers, bag them and pack cases by hand",
      observedAt: "2026-11-18",
      retrievedAt: null,
      provenance: "fixture",
      source: source({ id: "src_2", url: "https://bayline-snack-works.fixture.example/plant" }),
      ...over,
    });
    const withEvidence = {
      ...BAYLINE,
      evidence: [
        ev("e1", {}),
        // Same excerpt saved twice (two runs): shown once.
        ev("e2", { claim: "Bagging" }),
        ev("e3", { claim: "Produces seafood", quote: "Contains soy, fish, shellfish and sesame.", acceptance: "rejected", acceptanceReason: "Allergen list", source: source({ id: "src_faq", url: "https://bayline-snack-works.fixture.example/faq" }) }),
      ],
    };
    const html = body(search({ results: [withEvidence, DIRECTORY, COCOA, CONNECT, REMOVED] }));
    // The grouped list has its own <li> items, so slice the row's markup by position rather than at the first </li>.
    const rowStart = html.indexOf(`data-result="${BAYLINE.id}"`);
    const at = html.indexOf('data-field="evidence"', rowStart);
    const end = html.indexOf("Open facility record", at);
    expect(at).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(at);
    const tag = html.slice(html.lastIndexOf("<details", at), at + 40);
    expect(tag).not.toMatch(/\sopen/);
    const block = text(html.slice(at, end));
    expect(block).toContain("Evidence (2 sources)");
    // Grouped: the repeated excerpt once, with both claims it supports; the original rows stay under "Every evidence row".
    const grouped = block.slice(0, block.indexOf("Every evidence row"));
    expect(grouped.split("We bake crackers, bag them and pack cases by hand")).toHaveLength(2);
    expect(grouped).toContain("Bagging");
    expect(block).toContain("Every evidence row (3)");
    // A rejected excerpt stays visible for the record, labeled as not used.
    expect(block).toContain("Contains soy, fish, shellfish and sesame.");
    expect(block).toContain("Not used as support");
    // Inside the closed Details panel (after the row line), before the record links, and before the next row.
    expect(at).toBeGreaterThan(html.indexOf('data-field="details"', rowStart));
    expect(end).toBeLessThan(html.indexOf(`data-result="${COCOA.id}"`));
  });

  it("selection and opening are independent targets: a labeled checkbox, the name link, Details", () => {
    const row = rowHtml(html, BAYLINE.id);
    expect(row).toMatch(/<label class="[^"]*checkCell[^"]*"><input type="checkbox" aria-label="Select Bayline Snack Works \(Fixture\) — Oakland site"/);
    expect(row).toContain(`href="/facilities/${BAYLINE.facility.id}?from=search%3Ass_snack"`);
    expect(row).not.toMatch(/<li[^>]*(onclick|role="link"|tabindex)/i);
  });

  it("labels an old supporting record historical beside the reason, and a product comparison as such", () => {
    const row = text(rowHtml(html, COCOA.id));
    expect(row).toContain("Makes chocolate; no shared work step documented");
    expect(row).toContain("Product comparison");
    expect(row).toContain("Historical (2022)");
    expect(row).toContain("Berkeley, CA · In territory · Berkeley waterfront");
  });

  it("shows a same-site record once, on its canonical row, never as a second selectable prospect", () => {
    expect(html).not.toContain('aria-label="Select Connect (Fixture) — Berkeley site"');
    expect(html).not.toContain(`data-result="${CONNECT.id}"`);
    expect(text(rowHtml(html, COCOA.id))).toContain("Same site also listed as Connect (Fixture) — Berkeley site");
  });
});

describe("needs review and removed", () => {
  const html = body(search());
  const t = text(html);

  it("lists held rows after the eligible rows, with their reason and source, and no checkbox", () => {
    expectOrder(t, ["Bayline Snack Works", "Cocoa Works", "Needs review (1)", "Best 30 Wholesale Bakeries"]);
    const row = rowHtml(html, DIRECTORY.id);
    expect(text(row)).toContain("Needs review A directory page lists several businesses; the named operator at this address is not resolved.");
    expect(row).toContain('href="https://directory.fixture.example/oakland-ca/wholesale-bakeries"');
    expect(row).not.toMatch(/type="checkbox"/);
    expect(html).not.toContain("Select Best 30 Wholesale Bakeries");
  });

  it("puts rows removed by validation last, in a collapsed disclosure, with the reason kept", () => {
    const start = html.indexOf('id="removed-by-validation"');
    expect(start).toBeGreaterThan(html.indexOf('id="needs-review"'));
    const tag = html.slice(html.lastIndexOf("<details", start), start + 40);
    expect(tag).not.toMatch(/\sopen/);
    const removed = text(html.slice(start));
    expect(removed).toContain("Removed by validation (1)");
    expect(removed).toContain("Harborline Seafood (Fixture) — Oakland site");
    expect(removed).toContain("“Seafood” came from an allergen list, not from work at this site.");
    expect(html).not.toContain("Select Harborline Seafood");
  });
});

describe("states when nothing is eligible", () => {
  it("all results held for review: a useful first-screen message with a jump to the group, never 0 matches", () => {
    const html = body(search({ results: [DIRECTORY], eligibleCount: 0, reviewCount: 1, removedCount: 0, resultCount: 1 }));
    const t = text(html);
    expect(t).toContain("0 eligible · 1 needs review");
    expect(t).toContain("No eligible matches yet — 1 needs review");
    expect(html).toMatch(/<a href="#needs-review"[^>]*>Review them<\/a>/);
    expect(t).not.toMatch(/\b0 matches\b/);
    expect(html).not.toContain("Filter by name"); // no filters over an empty eligible list
    expectOrder(t, ["No eligible matches yet", "Needs review (1)"]);
  });

  it("only removed rows after a successful search: 0 matches, why, and where to see them", () => {
    const html = body(search({ results: [REMOVED], eligibleCount: 0, reviewCount: 0, removedCount: 1, resultCount: 1 }));
    const t = text(html);
    expect(t).toContain("0 matches");
    expect(t).toContain("1 result was removed by validation");
    expect(html).toMatch(/<a href="#removed-by-validation"[^>]*>See what was removed<\/a>/);
  });

  it("no results after a successful search: 0 matches with what was searched and one next action", () => {
    const html = body(search({ results: [], eligibleCount: 0, reviewCount: 0, removedCount: 0, resultCount: 0 }));
    const t = text(html);
    expect(t).toContain("0 matches");
    expect(t).toContain("Searched Oakland, Alameda, Emeryville and Berkeley");
    expect(html).toMatch(/<a [^>]*href="\/research#find-similar"[^>]*>Find similar plants<\/a>/);
  });

  it("a failed search with nothing saved never reads 0 matches", () => {
    const html = body(search({ status: "failed", results: [], eligibleCount: null, reviewCount: null, removedCount: null, resultCount: 0 }));
    expect(text(html)).toContain("No results yet");
    expect(text(html)).not.toMatch(/\b0 match/);
  });

  it("before eligibility exists (no review fields), the header keeps the plain count and every row is selectable", () => {
    const legacy = [BAYLINE, COCOA].map(({ reviewStatus: _r, reviewReasons: _rr, shortReason: _s, bestRoute: _b, ...rest }) => ({
      ...rest,
      facility: { ...rest.facility, reviewStatus: undefined, linkedTo: undefined },
    }));
    const html = body(search({ results: legacy, eligibleCount: undefined, reviewCount: undefined, removedCount: undefined, resultCount: 2 }));
    expect(text(html)).toContain("2 matches");
    expect(html).toContain('aria-label="Select Bayline Snack Works (Fixture) — Oakland site"');
    expect(html).toContain('aria-label="Select Cocoa Works (Fixture) — Berkeley site"');
    expect(html).not.toContain("Needs review (");
  });
});

describe("selection", () => {
  const hiding: SearchFilterState = { ...EMPTY_FILTERS, text: "bayline" };

  it("says how many selected rows the filters hide, offers Show them, and states what will be added", () => {
    const html = body(search(), { filters: hiding, selected: [BAYLINE.facility.id, COCOA.facility.id] });
    const bar = html.slice(html.indexOf('aria-label="Selection"'));
    const t = text(bar);
    expect(t).toContain("2 selected");
    expect(t).toContain("1 selected row hidden by filters");
    expect(bar).toMatch(/<button[^>]*>Show them<\/button>/);
    expect(bar).toMatch(/aria-expanded="false" aria-controls="selection-review"[^>]*>Review selection/);
    expect(t).toContain("Add to campaign adds 2 facilities: Bayline Snack Works (Fixture) — Oakland site and Cocoa Works (Fixture) — Berkeley site (1 hidden by filters).");
    expect(t).toContain("Clear selection");
    // The hidden row itself is not listed while filtered.
    expect(html).not.toContain(`data-result="${COCOA.id}"`);
  });

  it("Show them lists the hidden selected rows, marked as outside the filters", () => {
    const html = body(search(), { filters: hiding, selected: [BAYLINE.facility.id, COCOA.facility.id], revealSelected: true });
    expect(text(rowHtml(html, COCOA.id))).toContain("Selected · outside these filters");
    expect(text(rowHtml(html, BAYLINE.id))).not.toContain("outside these filters");
    expect(text(html)).not.toContain("hidden by filters");
  });

  it("a filter that hides every row still reports the hidden selection", () => {
    const html = body(search(), { filters: { ...EMPTY_FILTERS, text: "nothing-like-this" }, selected: [BAYLINE.facility.id] });
    expect(text(html)).toContain("No matches for these filters. 1 selected row hidden by filters.");
  });

  it("no selection, no bar", () => {
    expect(body(search())).not.toContain('aria-label="Selection"');
  });

  it("reports facilities the server held for review instead of adding them, with the reason", () => {
    const addResult = {
      added: 1,
      alreadyPresent: 0,
      campaign: { id: "cmp_1", name: "Snack test (Fixture)" },
      held: [{ facilityId: DIRECTORY.facility.id, name: DIRECTORY.facility.name, reason: "Directory page; operator not resolved." }],
      mapped: [{ fromFacilityId: CONNECT.facility.id, toFacilityId: COCOA.facility.id }],
    } as unknown as AddMembersResponse;
    const html = body(search(), { selected: [BAYLINE.facility.id], addResult });
    const bar = html.slice(html.indexOf('aria-label="Selection"'));
    const t = text(bar);
    // The shared campaign result note (AddResultNote): actual counts, each held facility with its reason, the
    // same-site mapping, and one next action. Shown once (AddToCampaign's own inline copy is turned off here).
    expect(t).toContain("Added 1 to Snack test (Fixture) · 1 held for review");
    expect(t).toContain("Held for review, not added.");
    expect(t).toContain("Best 30 Wholesale Bakeries in Oakland, CA with Reviews (Fixture) — Directory page; operator not resolved.");
    expect(t.split("Directory page; operator not resolved.")).toHaveLength(2);
    expect(t).toContain("1 selected record is the same site as another record, so it was counted once.");
    expect(bar).toMatch(/<a [^>]*href="\/campaigns\/cmp_1"[^>]*>Open call queue<\/a>/);
    expect(bar).toMatch(/role="status"/);
  });

  it("keeps the add result (and Open call queue) on screen after the selection is cleared", () => {
    const addResult = {
      added: 2,
      alreadyPresent: 1,
      campaign: { id: "cmp_1", name: "Snack test (Fixture)" },
      held: [],
      mapped: [],
    } as unknown as AddMembersResponse;
    const html = body(search(), { selected: [], addResult });
    const bar = html.slice(html.indexOf('aria-label="Selection"'));
    expect(html).toContain('aria-label="Selection"');
    expect(text(bar)).toContain("Added 2 to Snack test (Fixture) · 1 already in campaign");
    expect(text(bar)).not.toContain("held for review");
    expect(bar).toContain(">Open call queue</a>");
    // No selection controls without a selection.
    expect(bar).not.toContain('data-field="will-add"');
    expect(bar).not.toContain("Clear selection");
  });
});

describe("no numeric lead scores", () => {
  it("never prints a score, rank or percentage", () => {
    const t = text(body(search(), { selected: [BAYLINE.facility.id] }));
    expect(t).not.toMatch(/\bscore\b/i);
    expect(t).not.toMatch(/\brank\b/i);
    expect(t).not.toMatch(/\d+\s*%|\b\d+\s*\/\s*(?:10|100)\b|\b\d\.\d+\b/);
  });
});
