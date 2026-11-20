/**
 * The match list rendered to static HTML (MatchesBody, the presentational half of SavedSearchView): first screen order
 * (title → one scope line → one help row with Match criteria and Match types closed → filters → first eligible row),
 * each row reading facility → fit sentence → number and routing line, then Evidence & details; held rows (named
 * first, then "Sources needing a business name"), the collapsed "Removed by validation (N)" disclosure, same-site
 * records shown once, the zero-result block with Edit this search, the review-only order, the compact selection bar,
 * held-for-review results, and no numeric score anywhere. TEST DATA only (tests/ui-research-matches-fixtures.ts).
 */
import { describe, expect, it } from "vitest";
import type { AddMembersResponse, EvidenceView, SavedSearchView } from "@/lib/api-types";
import { MATCH_DEFINITIONS, MATCH_KIND_HELP } from "@/lib/client/vocabulary";
import { EMPTY_FILTERS, type SearchFilterState } from "@/components/research/searchFilters";
import { tsxRenderer } from "./workflow-render-tsx";
import {
  BAYLINE,
  CACAO,
  COCOA,
  CONNECT,
  DIRECTORY,
  HEARTH,
  LISTING_HOLD,
  MAP_HOLD,
  NOW,
  NO_PHONE,
  REMOVED,
  SAVED_ROW,
  WEAK_HOLD,
  search,
  source,
  zeroSearch,
} from "./ui-research-matches-fixtures";

const render = tsxRenderer("src/components/research/SavedSearchView.tsx");

function body(
  data: SavedSearchView,
  over: { filters?: SearchFilterState; selected?: string[]; revealSelected?: boolean; addResult?: AddMembersResponse | null; from?: "calls" | null; last?: string | null } = {},
): string {
  return render("MatchesBody", {
    data,
    providers: null,
    filters: over.filters ?? EMPTY_FILTERS,
    onFilters: () => {},
    selected: new Set(over.selected ?? []),
    onSelected: () => {},
    last: over.last ?? null,
    onRemember: () => {},
    revealSelected: over.revealSelected ?? false,
    onRevealSelected: () => {},
    addResult: over.addResult ?? null,
    onDismissAddResult: () => {},
    from: over.from ?? null,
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

/** Markup of the collapsed row line of one result, from its <li> up to its Evidence & details panel. */
function lineHtml(html: string, resultId: string): string {
  const at = html.indexOf(`data-result="${resultId}"`);
  expect(at, resultId).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<li", at);
  const panel = html.indexOf('data-field="details"', at);
  return html.slice(start, html.lastIndexOf("<div", panel));
}

/** Markup of one result's Evidence & details panel, from its <div> up to the next row (or the end of the page). */
function detailsHtml(html: string, resultId: string): string {
  const at = html.indexOf('data-field="details"', html.indexOf(`data-result="${resultId}"`));
  const start = html.lastIndexOf("<div", at);
  const next = html.indexOf("data-result=", at);
  return html.slice(start, next > -1 ? html.lastIndexOf("<li", next) : undefined);
}

describe("first screen", () => {
  const html = body(search());
  const t = text(html);

  it("leads with title, one scope line, the help row, then the filters and the first eligible facility", () => {
    expectOrder(t, [
      "East Bay snack & bakery plants like Mary’s (Fixture)",
      "2 eligible · 1 needs review",
      "East Bay waterfront",
      "Reference: Mary’s Gone Crackers",
      "Fixture (test data)",
      "Match criteria",
      "Match types",
      "How to evaluate matches",
      "Company peer 1", // the filter chips come after the help row and its (closed) panels
      "Bayline Snack Works (Fixture) — Oakland site",
    ]);
    expect(html).toContain('data-field="match-counts"');
    expect(html).toContain('data-field="help-row"');
    expect(html.indexOf('placeholder="Filter by name, city, workflow"')).toBeGreaterThan(html.indexOf('data-field="help-row"'));
    expect(html.indexOf('placeholder="Filter by name, city, workflow"')).toBeLessThan(html.indexOf(`data-result="${BAYLINE.id}"`));
    // The first facility link on the page is the first eligible facility.
    const firstFacility = /href="\/facilities\/([^"?]+)/.exec(html)![1];
    expect(firstFacility).toBe(BAYLINE.facility.id);
  });

  it("folds the reference query and the 'From the brief' facts into a closed Match criteria panel", () => {
    expect(html).toMatch(/<button type="button" class="[^"]*" aria-expanded="false" aria-controls="match-criteria">Match criteria/);
    const start = html.indexOf('id="match-criteria"');
    const panel = html.slice(start, html.indexOf('id="match-types"'));
    expect(html.slice(start - 10, start + 120)).toMatch(/hidden=""/);
    expect(panel).toContain("From the brief");
    expect(panel).toContain("Produces crackers (published, this site, Nevada filing)");
    expect(panel).toContain("“East Bay snack plants packing into bags, cartons or cases”");
    // The facts are not listed anywhere else (not above the filters).
    expect(t.split("Produces crackers (published, this site, Nevada filing)")).toHaveLength(2);
  });

  it("one glossary, closed at rest: eligible / callable / match type, then peer vs workflow vs product comparison", () => {
    expect(html).toMatch(/aria-expanded="false" aria-controls="match-types">Match types/);
    const start = html.indexOf('id="match-types"');
    expect(html.slice(start - 10, start + 120)).toMatch(/hidden=""/);
    expect(html.match(/id="match-kind-help"/g)).toHaveLength(1);
    // In the header, before the filter bar and the first row.
    expect(html.indexOf('id="match-kind-help"')).toBeLessThan(html.indexOf('aria-label="Filters"'));
    expect(html.indexOf('id="match-kind-help"')).toBeLessThan(html.indexOf(`data-result="${BAYLINE.id}"`));
    const help = text(html.slice(start, html.indexOf("</header>")));
    expectOrder(help, [
      ...MATCH_DEFINITIONS.map((d) => `${d.term} ${d.text}`),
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

  it("filter chips count the eligible rows only; on a phone they sit behind 'Filters (N)'", () => {
    expect(t).toContain("Company peer 1");
    expect(t).toContain("Product comparison 1");
    expect(t).toContain("Callable 2");
    expect(html).toMatch(/aria-expanded="false" aria-controls="filter-panel" data-field="filters-toggle">Filters</);
    expect(html).toContain('id="filter-panel"');
    const on = body(search(), { filters: { ...EMPTY_FILTERS, kinds: ["company_peer"], route: ["callable"] } });
    expect(on).toMatch(/data-field="filters-toggle">Filters \(2\)/);
    expect(text(on)).toContain("Clear");
  });

  it("one shared grid: the header names the columns the rows use", () => {
    const head = text(html.slice(html.indexOf('data-col="facility"') - 200, html.indexOf('aria-label="Matches"')));
    expectOrder(head, ["Facility · 2", "Why it fits", "Contact route"]);
    expect(html).toMatch(/data-col="details" aria-hidden="true"/);
  });

  it("the scope line adds how many eligible facilities still need a number (R24)", () => {
    const out = text(body(search({ results: [BAYLINE, NO_PHONE], eligibleCount: 2, reviewCount: 0, removedCount: 0, callableCount: 1 })));
    expect(out).toContain("2 eligible · 1 needs a number");
    expect(text(body(search()))).not.toContain("need a number");
  });

  it("the back link returns to Calls when the rep came from there (?from=calls)", () => {
    expect(html).toMatch(/<a class="[^"]*" href="\/research">.*Research<\/a>/s);
    const fromCalls = body(search(), { from: "calls" });
    expect(fromCalls).toMatch(/<a class="[^"]*" href="\/calls">.*Calls<\/a>/s);
  });
});

describe("match rows", () => {
  const html = body(search());

  it("a collapsed row reads facility → why it fits → number and routing line, then Evidence & details", () => {
    const row = text(lineHtml(html, BAYLINE.id));
    expectOrder(row, [
      "Bayline Snack Works (Fixture) — Oakland site",
      "Oakland, CA",
      "Hand case packing — Bakes crackers and packs bags into cases by hand at this site",
      "Company peer",
      "(510) 555-0142",
      "Company line · Ask for the packaging manager",
      "Evidence & details",
    ]);
    // The long basis and date line moved into Evidence & details; the row stays short.
    expect(row).not.toContain("Retrieved Nov 18, 2026");
    expect(lineHtml(html, BAYLINE.id)).toMatch(/data-field="ask-for">Ask for the packaging manager</);
    expect(lineHtml(html, BAYLINE.id)).toMatch(/<span class="tag" data-field="match-kind">Company peer<\/span>/);
  });

  it("keeps the address, sources, route basis, opener and memberships behind a closed Evidence & details panel", () => {
    const line = lineHtml(html, BAYLINE.id);
    expect(line).toMatch(/<button type="button" class="text-button [^"]*" aria-expanded="false" aria-controls="([^"]+)" data-action="evidence-details">Evidence &amp; details/);
    const panel = detailsHtml(html, BAYLINE.id);
    expect(panel.slice(0, 120)).toMatch(/hidden=""/);
    expectOrder(text(panel), [
      "Bayline Foods (Fixture)",
      "1200 Embarcadero, Oakland, CA 94606",
      "bayline-snack-works.fixture.example",
      "Cracker baking, bagging and hand case packing",
      "Hand case packing — Like Mary’s Gone Crackers",
      "Not confirmed: case erecting",
      "Contact route",
      "Company line · Published · Page date unknown · Retrieved Nov 18, 2026",
      "Opening question",
      "“How do bagged crackers get into shipping cases today — mostly by hand?”",
      "Reference: Mary’s Gone Crackers",
      "Open facility record",
    ]);
  });

  it("Evidence & details holds the source index for every evidence row behind the match", () => {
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
        // Same excerpt saved twice (two runs).
        ev("e2", { claim: "Bagging" }),
        ev("e3", { claim: "Produces seafood", quote: "Contains soy, fish, shellfish and sesame.", acceptance: "rejected", acceptanceReason: "Allergen list", source: source({ id: "src_faq", url: "https://bayline-snack-works.fixture.example/faq" }) }),
      ],
    };
    const out = body(search({ results: [withEvidence, DIRECTORY, COCOA, CONNECT, REMOVED] }));
    const panel = detailsHtml(out, BAYLINE.id);
    const at = panel.indexOf('data-field="evidence"');
    expect(at).toBeGreaterThan(-1);
    const block = panel.slice(at);
    // Open at the first level (no nested disclosure around the source index itself).
    expect(panel.slice(at - 80, at)).not.toContain("<details");
    expect(text(block.slice(block.indexOf(">") + 1))).toMatch(/^Sources /);
    expect(block).toContain("https://bayline-snack-works.fixture.example/plant");
    expect(block).toContain("https://bayline-snack-works.fixture.example/faq");
    expect(text(block)).toContain("We bake crackers, bag them and pack cases by hand");
    // A rejected excerpt stays visible for the record, labeled as not used.
    expect(text(block)).toContain("Not used as support");
    expect(block.indexOf('data-field="evidence"')).toBeLessThan(block.indexOf("Open facility record"));
  });

  it("selection and opening are independent targets: a labeled checkbox, the name link, Evidence & details", () => {
    const row = lineHtml(html, BAYLINE.id);
    expect(row).toMatch(/<label class="[^"]*checkCell[^"]*"><input type="checkbox" aria-label="Select Bayline Snack Works \(Fixture\) — Oakland site"/);
    expect(row).toContain(`href="/facilities/${BAYLINE.facility.id}?from=search%3Ass_snack"`);
    expect(row).not.toMatch(/<li[^>]*(onclick|role="link"|tabindex)/i);
  });

  it("labels an old supporting record historical beside the reason (no server fit line), and a product comparison as such", () => {
    const row = text(lineHtml(html, COCOA.id));
    expect(row).toContain("Makes chocolate; no shared work step documented");
    expect(row).toContain("Product comparison");
    expect(row).toContain("Historical (2022)");
    // Eligible rows are all inside the territory: city and zone, without repeating "In territory".
    expect(row).toContain("Berkeley, CA · Berkeley waterfront");
    expect(row).not.toContain("In territory");
  });

  it("shows a same-site record once, on its canonical row's details, never as a second selectable prospect", () => {
    expect(html).not.toContain('aria-label="Select Connect (Fixture) — Berkeley site"');
    expect(html).not.toContain(`data-result="${CONNECT.id}"`);
    expect(text(lineHtml(html, COCOA.id))).not.toContain("Same site");
    expect(text(detailsHtml(html, COCOA.id))).toContain("Same site, also listed as Connect (Fixture) — Berkeley site");
  });

  it("the server's fit sentence, with the packing caveat visible on the row (details closed) and no 'bagged' opener", () => {
    const out = body(search({ results: [HEARTH, CACAO, NO_PHONE], eligibleCount: 3, reviewCount: 0, removedCount: 0, callableCount: 2 }));
    const line = lineHtml(out, HEARTH.id);
    expectOrder(text(line), [
      "Ridge Hearth Bakery (Fixture) — Harbor Point bakery",
      "Alameda, CA · Harbor Point",
      "Baking and mixing documented here in 2022.",
      "Packing method unconfirmed",
      "Company peer",
      "(510) 555-0131",
      "Company line · Ask for the production or packing manager",
    ]);
    // The caveat sits right after the fit sentence, on the visible row line (not inside a closed disclosure).
    expect(line).toMatch(/data-field="fit">Baking and mixing documented here in 2022\.<\/p><span class="[^"]*" data-field="packing-caveat"><span class="uncertain"/);
    // The year is in the sentence, so no separate historical chip; the old repeated reason is not shown.
    expect(text(line)).not.toContain("Historical (2022)");
    expect(text(line)).not.toContain("Ridge Hearth makes bread");
    // Nothing on the row or in its details presupposes the unconfirmed step; the caveat repeats beside the opener.
    const details = detailsHtml(out, HEARTH.id);
    expect(`${line}${details}`).not.toMatch(/bagged/i);
    expect(text(details)).toMatch(/Opening question Packing method unconfirmed .*“How do finished loaves get packed for wholesale orders today\?”/);
    // The campaign it is already in links to its queue entry from the row line (K19).
    expect(line).toMatch(/data-field="in-campaign"><span><a[^>]*href="\/campaigns\/cmp_harbor\?f=fac_hearth"[^>]*>In Harbor pilot \(Fixture\)<\/a>/);
  });

  it("an old number shows its age beside the route; an eligible row with no number says so and who to ask for", () => {
    const out = body(search({ results: [HEARTH, CACAO, NO_PHONE], eligibleCount: 3, reviewCount: 0, removedCount: 0, callableCount: 2 }));
    const cacao = lineHtml(out, CACAO.id);
    expect(text(cacao)).toContain("Chocolate documented here in 2025; no shared work step documented.");
    expect(cacao).toMatch(/data-field="route-age"><span class="uncertain"[^>]*>.*Number dated 2021/s);
    expect(lineHtml(out, HEARTH.id)).not.toContain('data-field="route-age"');
    const none = lineHtml(out, NO_PHONE.id);
    expect(none).toMatch(/data-field="needs-number"><span class="uncertain"[^>]*>.*Needs a number/s);
    expect(text(none)).toMatch(/Needs a number Ask for the production or packing manager/);
    expect(text(none)).not.toMatch(/\(\d{3}\) \d{3}-\d{4}/);
    // The research next step for the missing number sits in Evidence & details.
    expect(text(detailsHtml(out, NO_PHONE.id))).toContain("Find a phone route — granola-yard.fixture.example contact page");
  });

  it("a row whose evidence came from saved records names its provenance in a live search; Last opened is a text cue", () => {
    const live = body(search({ provenance: "live", results: [{ ...BAYLINE, provenance: "live" }, SAVED_ROW], eligibleCount: 2, reviewCount: 0, removedCount: 0 }), { last: BAYLINE.facility.id });
    expect(text(lineHtml(live, SAVED_ROW.id))).toContain("Saved public record · Nov 18, 2026");
    expect(lineHtml(live, BAYLINE.id)).not.toContain('data-field="row-provenance"');
    expect(text(lineHtml(live, BAYLINE.id))).toContain("Last opened");
    const saved = body(search({ provenance: "saved", results: [SAVED_ROW], eligibleCount: 1, reviewCount: 0, removedCount: 0 }));
    expect(lineHtml(saved, SAVED_ROW.id)).not.toContain('data-field="row-provenance"');
  });
});

describe("needs review and removed", () => {
  const html = body(search());
  const t = text(html);

  it("lists held rows after the eligible rows; a directory page is a source needing a business name, no checkbox", () => {
    expectOrder(t, ["Bayline Snack Works", "Cocoa Works", "Needs review (1)", "Sources needing a business name (1)", "1200 Embarcadero, Oakland"]);
    const row = lineHtml(html, DIRECTORY.id);
    expect(row).toContain('data-held="source"');
    // Headlined by street and city, never the page title; where it was listed links to the page.
    expect(text(row)).toMatch(/^1200 Embarcadero, Oakland Listed on directory\.fixture\.example/);
    expect(text(row)).not.toContain("Best 30 Wholesale Bakeries");
    expect(row).toContain('href="https://directory.fixture.example/oakland-ca/wholesale-bakeries"');
    expect(text(row)).toContain("Ask first: “Who operates the site at 1200 Embarcadero in Oakland, and what work happens there?”");
    expect(row).toMatch(/<a [^>]*data-action="name-business"[^>]*>Name this business/);
    expect(row).toMatch(/<a [^>]*href="\/facilities\/fac_dir\?from=search%3Ass_snack"[^>]*data-action="name-business"|<a [^>]*data-action="name-business"[^>]*href="\/facilities\/fac_dir\?from=search%3Ass_snack"|<a [^>]*href="\/facilities\/fac_dir\?from=search%3Ass_snack"[^>]*>Name this business/);
    expect(row).not.toMatch(/type="checkbox"/);
    expect(row).not.toContain("Proposed:");
    expect(row).not.toContain("(510) 555-0155");
    expect(html).not.toContain("Select Best 30 Wholesale Bakeries");
  });

  it("named holds come first with their missing fact and question; sources follow under their own heading", () => {
    const out = body(search({ results: [BAYLINE, MAP_HOLD, WEAK_HOLD, LISTING_HOLD], eligibleCount: 1, reviewCount: 3, removedCount: 0 }));
    const o = text(out);
    expectOrder(o, ["Needs review (3)", "Harbor Sausage Co. (Fixture) — Oakland site", "Sources needing a business name (2)", "Pages that list several businesses, or a map.", "221 7th St, Oakland", "Oakland listing"]);
    expect(out).toContain('data-field="held-named"');
    expect(out).toMatch(/data-field="held-sources"><h3 id="sources-needing-name"/);
    const weak = text(lineHtml(out, WEAK_HOLD.id));
    expectOrder(weak, ["Needs review", "Evidence that sausages are made here", "Ask first: “Do you make sausages at the Oakland site?”", "Proposed: Company peer, unconfirmed"]);
    // A suggested name is asked about, never headlined.
    const listing = text(lineHtml(out, LISTING_HOLD.id));
    expect(listing).toMatch(/^Oakland listing Listed on directory\.fixture\.example: “Best 20 Snack Makers in Oakland”/);
    expect(listing).toContain("Ask first: “Is this Fortune Snacks (Fixture) at 530 Water St in Oakland?”");
    // Identity details: the page states a type; it never reads as a confirmed plant.
    const details = text(detailsHtml(out, MAP_HOLD.id));
    expect(details).toContain("Type stated on the page (business not identified)");
    expect(details).toContain("What the page lists");
    expect(details).toContain("Verify who operates 221 7th St, Oakland before calling");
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
  it("review-only: the held list comes first, with one line, never 0 matches", () => {
    const html = body(search({ results: [WEAK_HOLD, DIRECTORY], eligibleCount: 0, reviewCount: 2, removedCount: 0, resultCount: 2 }));
    const t = text(html);
    expect(t).toContain("0 eligible · 2 need review");
    expectOrder(t, ["Needs review (2)", "Nothing eligible yet — confirm these first", "Harbor Sausage Co."]);
    // Straight after the header: no boxed message, no filters, no eligible list above it.
    expect(html.indexOf('id="needs-review"')).toBeGreaterThan(html.indexOf("</header>"));
    expect(html).not.toContain('data-field="first-screen-message"');
    expect(t).not.toMatch(/\b0 matches\b/);
    expect(html).not.toContain("Filter by name");
  });

  it("only removed rows after a successful search: 0 matches, why, Edit this search, then what was removed", () => {
    const html = body(zeroSearch());
    const t = text(html);
    const block = html.slice(html.indexOf('id="edit-search"'));
    expect(html.indexOf('id="edit-search"')).toBeGreaterThan(html.indexOf("</header>"));
    expectOrder(text(block), ["0 matches", "No facility in this search could be confirmed: 1 removed by validation.", "Edit this search", "See what was removed"]);
    expect(block).toMatch(/<a class="btn btn-primary" data-field="edit-search" href="\/research\?edit=ss_zero#find-similar">Edit this search<\/a>/);
    expect(block).toMatch(/<a href="#removed-by-validation"[^>]*>See what was removed<\/a>/);
    expect(t).toContain("Removed by validation (1)");
  });

  it("no results after a successful search: 0 matches with what was searched and Edit this search", () => {
    const html = body(search({ results: [], eligibleCount: 0, reviewCount: 0, removedCount: 0, resultCount: 0 }));
    const t = text(html);
    expect(t).toContain("0 matches");
    expect(t).toContain("The search found no facilities that fit.");
    expect(t).toContain("Searched Oakland, Alameda, Emeryville and Berkeley");
    expect(html).toMatch(/data-field="edit-search" href="\/research\?edit=ss_snack#find-similar"/);
    expect(t).not.toContain("See what was removed");
  });

  it("a saved public-records list (no run to revise) offers Find similar plants instead of Edit this search", () => {
    const html = body(zeroSearch({ inputKind: "saved_records", editDraft: null }));
    expect(html).not.toContain('data-field="edit-search"');
    expect(html).toMatch(/<a class="btn" href="\/research#find-similar">Find similar plants<\/a>/);
  });

  it("a failed search with nothing saved never reads 0 matches", () => {
    const html = body(search({ status: "failed", results: [], eligibleCount: null, reviewCount: null, removedCount: null, resultCount: 0 }));
    expect(text(html)).toContain("No results yet");
    expect(text(html)).not.toMatch(/\b0 match/);
    expect(html).not.toContain('id="edit-search"');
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

  it("one compact line: '{n} selected' (names, Remove, Clear inside), the hidden count with Show them, Add to campaign", () => {
    const html = body(search(), { filters: hiding, selected: [BAYLINE.facility.id, COCOA.facility.id] });
    const bar = html.slice(html.indexOf('aria-label="Selection"'));
    const line = bar.slice(bar.indexOf('data-action="selection-toggle"') - 200);
    expect(line).toMatch(/aria-expanded="false" aria-controls="selection-panel" data-action="selection-toggle">/);
    expect(text(line)).toMatch(/^.*2 selected · 1 hidden by filters Show them/);
    expect(bar).toMatch(/<button[^>]*class="text-button"[^>]*>Show them<\/button>/);
    expect(text(bar)).toContain("Add to campaign");
    // No will-add sentence; the names sit in the closed panel (with Remove and Clear selection).
    expect(bar).not.toContain('data-field="will-add"');
    expect(text(bar)).not.toContain("Add to campaign adds");
    const panelAt = bar.indexOf('id="selection-panel"');
    expect(bar.slice(Math.max(0, panelAt - 60), panelAt + 120)).toMatch(/hidden=""/);
    expect(bar).toContain('data-field="selection-panel"');
    const panel = text(bar.slice(panelAt, bar.indexOf('data-action="selection-toggle"')));
    expect(panel).toContain("Bayline Snack Works (Fixture) — Oakland site");
    expect(panel).toContain("Cocoa Works (Fixture) — Berkeley site · hidden by filters");
    expect(panel).toContain("Clear selection");
    // The hidden row itself is not listed while filtered.
    expect(html).not.toContain(`data-result="${COCOA.id}"`);
  });

  it("Show them lists the hidden selected rows, marked as outside the filters", () => {
    const html = body(search(), { filters: hiding, selected: [BAYLINE.facility.id, COCOA.facility.id], revealSelected: true });
    expect(text(lineHtml(html, COCOA.id))).toContain("Selected · outside these filters");
    expect(text(lineHtml(html, BAYLINE.id))).not.toContain("outside these filters");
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
    expect(bar).not.toContain('data-field="selection-panel"');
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
