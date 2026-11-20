/**
 * Regression tests for the East Bay Matches audit findings (research-ui fixer). TEST DATA only
 * (tests/ui-research-matches-fixtures.ts); nothing touches ./data.
 *   1. Do-not-contact and not-inside-territory rows leave the selectable list: the list, "Facility · N", the chips, the
 *      checkboxes and the first-screen message use the same set as the counts (eligible = inside territory, not DNC);
 *      "Needs a number" never counts a do-not-contact row.
 *   2. Held rows never carry a plain match-kind tag: none for an identity hold, "Proposed: …, unconfirmed" otherwise; the
 *      match-type explanation is rendered whenever kind tags are shown, review-only pages included.
 *   3. "Removed by validation" lists distinct facilities (a same-site pair once, both names kept); a rep's own rejection
 *      sits under "Rejected by a rep", not under validation.
 *   4. The header checkbox is named by its scope ("Deselect the N shown"); "Clear selection" stays the bar's button.
 *   5. A reference-only "Find similar plants" query is named after the active territory, never a hard-coded one.
 *   6. Spec §2: when eligible rows exist but none is a verified peer (all product comparisons), the list says so first.
 *   7. Match criteria lists what the review no longer uses, with the reason (the API's criteriaDropped).
 */
import { describe, expect, it } from "vitest";
import type { SavedSearchView } from "@/lib/api-types";
import { MATCH_KIND_HELP } from "@/lib/client/vocabulary";
import {
  EMPTY_FILTERS,
  applyFilters,
  blockedGroupTitle,
  contactBlock,
  filterOptions,
  groupResults,
  heldKindText,
  heldReason,
  isCallable,
  needsNumber,
  rejectionReasonText,
  selectAllLabel,
} from "@/components/research/searchFilters";
import { firstScreenMessage, matchCounts, noVerifiedPeersNote } from "@/components/research/matchFields";
import { defaultReferenceQuery } from "@/components/research/labels";
import { tsxRenderer } from "./workflow-render-tsx";
import { BAYLINE, COCOA, DIRECTORY, NOW, REMOVED, result, search } from "./ui-research-matches-fixtures";

const render = tsxRenderer("src/components/research/SavedSearchView.tsx");

function body(data: SavedSearchView, selected: string[] = []): string {
  return render("MatchesBody", {
    data,
    providers: null,
    filters: EMPTY_FILTERS,
    onFilters: () => {},
    selected: new Set(selected),
    onSelected: () => {},
    last: null,
    onRemember: () => {},
    revealSelected: false,
    onRevealSelected: () => {},
    addResult: null,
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

function rowHtml(html: string, resultId: string): string {
  const start = html.indexOf(`data-result="${resultId}"`);
  expect(start, resultId).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</li>", start));
}

/** An eligible company peer whose account a rep marked do not contact, with no phone (the audit's chip case). */
const DNC_ROW = result(
  { id: "res_dnc", reviewStatus: "eligible", shortReason: "Makes chocolate bars at this site", bestRoute: null },
  { id: "fac_dnc", name: "Cocoa Bar Co. (Fixture) — Berkeley factory", dnc: true, bestPhone: null, callable: false, reviewStatus: "eligible" },
);
/** An eligible row whose site the territory re-check placed outside the zones. */
const OUTSIDE_ROW = result(
  { id: "res_out", reviewStatus: "eligible", shortReason: "Bakes crackers at this site" },
  { id: "fac_out", name: "Valley Crackers (Fixture) — Fairfield plant", city: "Fairfield", territoryStatus: "outside", reviewStatus: "eligible" },
);

describe("1. do not contact and outside territory are never selectable or counted", () => {
  it("groups by the server's rule: eligible = inside the territory and not DNC; the others are listed apart", () => {
    const g = groupResults([BAYLINE, DNC_ROW, OUTSIDE_ROW, DIRECTORY, COCOA]);
    expect(g.eligible.map((r) => r.id)).toEqual([BAYLINE.id, COCOA.id]);
    expect(g.blocked.map((r) => r.id)).toEqual([DNC_ROW.id, OUTSIDE_ROW.id]);
    expect(contactBlock(DNC_ROW)).toBe("dnc");
    expect(contactBlock(OUTSIDE_ROW)).toBe("outside");
    expect(contactBlock(result({}, { territoryStatus: "unverified" }))).toBe("unverified");
    expect(blockedGroupTitle(g.blocked)).toBe("Do not contact or outside territory (2)");
    expect(blockedGroupTitle([DNC_ROW])).toBe("Do not contact (1)");
    // The client fallback counts agree with the list.
    expect(matchCounts({}, [BAYLINE, DNC_ROW, OUTSIDE_ROW, COCOA])?.eligible).toBe(g.eligible.length);
  });

  it("'Needs a number' never counts or returns a do-not-contact row; neither is ever callable", () => {
    expect(needsNumber(DNC_ROW)).toBe(false);
    expect(needsNumber(result({}, { bestPhone: null }))).toBe(true);
    expect(isCallable(OUTSIDE_ROW)).toBe(false);
    expect(isCallable(DNC_ROW)).toBe(false);
    // Even when handed every row, the DNC row never lands under the chip.
    expect(applyFilters([BAYLINE, DNC_ROW], { ...EMPTY_FILTERS, route: ["needs_number"] })).toEqual([]);
    expect(filterOptions(groupResults([BAYLINE, DNC_ROW]).eligible).route.map((o) => o.label)).toEqual(["Callable"]);
  });

  it("renders 'Facility · N' from the eligible set, no checkbox on a blocked row, and the blocked group with its reason", () => {
    const html = body(search({ results: [BAYLINE, DNC_ROW, OUTSIDE_ROW], eligibleCount: 1, reviewCount: 0, removedCount: 0 }));
    const t = text(html);
    expect(t).toContain("1 eligible");
    expect(t).toContain("Facility · 1");
    expect(t).not.toContain("Needs a number");
    expect(html).toContain('aria-label="Select Bayline Snack Works (Fixture) — Oakland site"');
    expect(html).not.toContain("Select Cocoa Bar Co.");
    expect(html).not.toContain("Select Valley Crackers");
    expect(html).toContain('aria-label="Select all 1 shown"');
    expect(t).toContain("Do not contact or outside territory (2)");
    expect(rowHtml(html, DNC_ROW.id)).not.toMatch(/type="checkbox"/);
    expect(text(rowHtml(html, DNC_ROW.id))).toContain("Do not contact");
    expect(text(rowHtml(html, OUTSIDE_ROW.id))).toContain("Outside territory");
    // The blocked rows come after the selectable list.
    expect(html.indexOf('id="not-eligible"')).toBeGreaterThan(html.indexOf(`data-result="${BAYLINE.id}"`));
  });

  it("when every row is do not contact, the first screen says so (never selectable rows under '0 matches')", () => {
    const html = body(search({ results: [DNC_ROW], eligibleCount: 0, reviewCount: 0, removedCount: 0, resultCount: 1 }));
    const t = text(html);
    // Pilot pass: the zero-result block (#edit-search) says why — the do-not-contact row — and links to it.
    expect(t).toContain("0 matches");
    expect(t).toContain("Not counted as eligible and not selectable for a campaign: marked do not contact.");
    expect(html).toMatch(/<a href="#not-eligible"[^>]*>See them<\/a>/);
    expect(html.indexOf('id="edit-search"')).toBeLessThan(html.indexOf('id="not-eligible"'));
    expect(html).not.toMatch(/type="checkbox"/);
    expect(t).not.toContain("Facility ·");
    expect(firstScreenMessage("succeeded", { eligible: 0, review: 0, removed: 0, blocked: 1 })?.jump).toBe("blocked");
  });
});

describe("2. held rows carry no settled match kind", () => {
  const evidenceHold = result(
    {
      id: "res_weak",
      reviewStatus: "needs_review",
      reviewReasons: [{ code: "weak_evidence_only", text: "The match rests only on weak evidence: “snacks” appears only in a business name." }],
    },
    { id: "fac_weak", name: "Somerset Snack Company (Fixture)", reviewStatus: "eligible" },
  );

  it("an identity hold shows no kind; an evidence hold shows the proposed kind as unconfirmed", () => {
    expect(heldKindText(DIRECTORY, heldReason(DIRECTORY))).toBeNull();
    expect(heldKindText(evidenceHold, heldReason(evidenceHold))).toBe("Proposed: Company peer, unconfirmed");
    const html = body(search());
    const dir = text(rowHtml(html, DIRECTORY.id));
    expect(dir).not.toContain("Company peer");
    expect(dir).toContain("Ask first:");
  });

  it("a review-only page with an evidence hold still explains the match types, right above the held rows", () => {
    const html = body(search({ results: [evidenceHold, DIRECTORY], eligibleCount: 0, reviewCount: 2, removedCount: 0 }));
    const t = text(html);
    expect(text(rowHtml(html, evidenceHold.id))).toContain("Proposed: Company peer, unconfirmed");
    expect(t).toContain(`Company peer ${MATCH_KIND_HELP.company_peer}`);
    expect(html.indexOf('id="match-kind-help"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="match-kind-help"')).toBeLessThan(html.indexOf('id="needs-review"'));
    expect(html.match(/id="match-kind-help"/g)).toHaveLength(1);
  });

  // Pilot pass (decision 8): one glossary in the header help row, closed at rest, on every match list.
  it("an identity-only review page shows no kind tag; the one glossary stays closed in the header", () => {
    const html = body(search({ results: [DIRECTORY], eligibleCount: 0, reviewCount: 1, removedCount: 0, resultCount: 1 }));
    expect(html.match(/id="match-kind-help"/g)).toHaveLength(1);
    expect(html.indexOf('id="match-kind-help"')).toBeLessThan(html.indexOf("</header>"));
    expect(html).toMatch(/aria-expanded="false" aria-controls="match-types"/);
    expect(text(rowHtml(html, DIRECTORY.id))).not.toMatch(/Company peer|Proposed:/);
  });
});

describe("3. removed and rejected rows: distinct facilities, honest labels", () => {
  const factory = result(
    { id: "res_factory", reviewStatus: "unsupported", reviewReasons: [{ code: "family_scope", text: "“Chocolate” is no longer a search criterion." }] },
    { id: "fac_factory", name: "Cocoa Works (Fixture) — Berkeley factory", reviewStatus: "eligible" },
  );
  const sameSite = result(
    { id: "res_site", reviewStatus: "unsupported", reviewReasons: [{ code: "family_scope", text: "“Chocolate” is no longer a search criterion." }] },
    { id: "fac_site", name: "Cocoa Works (Fixture) — Berkeley site", reviewStatus: "linked", linkedTo: { facilityId: "fac_factory", name: "Cocoa Works (Fixture) — Berkeley factory" } },
  );
  const repRejected = result(
    { id: "res_rej", reviewStatus: "unsupported", reviewReasons: [{ code: "rep_rejected", text: "Removed by a rep" }] },
    { id: "fac_rej", name: "Harbor Map Page (Fixture)", reviewStatus: "eligible" },
  );

  it("a same-site pair is one removed facility, matching the server's distinct count", () => {
    const g = groupResults([factory, sameSite, BAYLINE]);
    expect(g.removed.map((r) => r.id)).toEqual(["res_factory"]);
    expect(g.linkedOn.get("fac_factory")?.map((r) => r.id)).toEqual(["res_site"]);
    expect(matchCounts({}, [factory, sameSite, BAYLINE])?.removed).toBe(1);
    const html = body(search({ results: [factory, sameSite, BAYLINE], eligibleCount: 1, reviewCount: 0, removedCount: 1 }));
    const removed = text(html.slice(html.indexOf('id="removed-by-validation"')));
    expect(removed).toContain("Removed by validation (1)");
    expect(removed).toContain("Same site, also listed as Cocoa Works (Fixture) — Berkeley site");
    expect(html).not.toContain('data-result="res_site"');
    expect(html).toContain('href="/facilities/fac_site?from=search%3Ass_snack"');
  });

  it("a removed same-site record of a held facility stays reachable on the held row, not as a second removed site", () => {
    const heldFactory = result(
      { id: "res_factory_held", reviewStatus: "needs_review", reviewReasons: [{ code: "weak_evidence_only", text: "Rests only on weak evidence." }] },
      { id: "fac_factory", name: "Cocoa Works (Fixture) — Berkeley factory", reviewStatus: "eligible" },
    );
    const g = groupResults([heldFactory, sameSite]);
    expect(g.review.map((r) => r.id)).toEqual(["res_factory_held"]);
    expect(g.removed).toEqual([]);
    const html = body(search({ results: [heldFactory, sameSite], eligibleCount: 0, reviewCount: 1, removedCount: 0, resultCount: 2 }));
    expect(text(html.slice(html.indexOf('data-result="res_factory_held"')))).toContain("Same site, also listed as Cocoa Works (Fixture) — Berkeley site");
    expect(html).not.toContain('id="removed-by-validation"');
  });

  it("only removed rows: the message counts the distinct facility", () => {
    const html = body(search({ results: [factory, sameSite], eligibleCount: 0, reviewCount: 0, removedCount: 1, resultCount: 2 }));
    expect(text(html)).toContain("No facility in this search could be confirmed: 1 removed by validation.");
  });

  it("a rep's own rejection is listed under 'Rejected by a rep', never as a validation failure", () => {
    const g = groupResults([repRejected, REMOVED, BAYLINE]);
    expect(g.rejected.map((r) => r.id)).toEqual(["res_rej"]);
    expect(g.removed.map((r) => r.id)).toEqual([REMOVED.id]);
    expect(rejectionReasonText(repRejected)).toBe("");
    const html = body(search({ results: [repRejected, REMOVED, BAYLINE], eligibleCount: 1, reviewCount: 0, removedCount: 2 }));
    const rejected = text(html.slice(html.indexOf('id="rejected-by-rep"')));
    expect(rejected).toContain("Rejected by a rep (1)");
    expect(rejected).toContain("Harbor Map Page (Fixture)");
    expect(rejected).not.toContain("Removed by a rep");
    const removed = text(html.slice(html.indexOf('id="removed-by-validation"'), html.indexOf('id="rejected-by-rep"')));
    expect(removed).toContain("Removed by validation (1)");
    expect(removed).not.toContain("Harbor Map Page");
    expect(firstScreenMessage("succeeded", { eligible: 0, review: 0, removed: 0, rejected: 1 })).toMatchObject({ title: "0 matches", detail: "1 result was rejected by a rep.", jump: "rejected" });
  });
});

describe("4. the header checkbox is named by its scope", () => {
  it("reads 'Deselect the N shown' once every shown row is selected; the bar keeps 'Clear selection'", () => {
    expect(selectAllLabel(2, false)).toBe("Select all 2 shown");
    expect(selectAllLabel(2, true)).toBe("Deselect the 2 shown");
    const html = body(search(), [BAYLINE.facility.id, COCOA.facility.id]);
    expect(html).toContain('aria-label="Deselect the 2 shown"');
    const head = html.slice(0, html.indexOf('aria-label="Selection"'));
    expect(head).not.toContain('aria-label="Clear selection"');
    expect(text(html.slice(html.indexOf('aria-label="Selection"')))).toContain("Clear selection");
  });
});

describe("5. the reference-only discovery query follows the configured territory", () => {
  it("names the active territory, or stays neutral when it is unknown", () => {
    expect(defaultReferenceQuery("North Bay waterfront", "Ridge Crackers (Fixture)")).toBe("North Bay waterfront facilities comparable to Ridge Crackers (Fixture)");
    expect(defaultReferenceQuery(null, "Ridge Crackers (Fixture)")).toBe("Local facilities comparable to Ridge Crackers (Fixture)");
    expect(defaultReferenceQuery("  ", null)).toBe("Local facilities comparable to the reference brief");
    expect(defaultReferenceQuery("North Bay waterfront", "x")).not.toContain("East Bay");
  });
});


describe("6. no verified peers: a useful state above the list (spec §2)", () => {
  it("names the product comparisons when no eligible facility is a company peer or workflow comparison", () => {
    expect(noVerifiedPeersNote(["product_comparison", "product_comparison"])).toEqual({
      title: "No verified peers — 2 product comparisons",
      detail:
        "2 matches are product comparisons: a comparable product, but no shared work step is documented at those sites. Confirm the work on the call before treating one as a peer.",
    });
    expect(noVerifiedPeersNote(["product_comparison", "existing_customer"])?.detail).toContain("1 match is an existing customer or a possible introduction, not a peer.");
    expect(noVerifiedPeersNote(["existing_customer"])?.title).toBe("No verified peers");
  });
  it("stays silent when any eligible facility is a verified peer, or when nothing is eligible", () => {
    expect(noVerifiedPeersNote(["product_comparison", "company_peer"])).toBeNull();
    expect(noVerifiedPeersNote(["workflow_comparison"])).toBeNull();
    expect(noVerifiedPeersNote([])).toBeNull();
  });
  it("renders the note only on a list whose eligible rows are all product comparisons", () => {
    const only = body(search({ results: [COCOA, DIRECTORY], eligibleCount: 1, reviewCount: 1, removedCount: 0, callableCount: 1 }));
    expect(only).toContain('data-field="no-verified-peers"');
    expect(text(only)).toContain("No verified peers — 1 product comparison");
    expect(only.indexOf('data-field="no-verified-peers"')).toBeLessThan(only.indexOf(`data-result="${COCOA.id}"`));
    expect(body(search())).not.toContain('data-field="no-verified-peers"');
  });
});

describe("7. Match criteria names what the review no longer uses", () => {
  it("lists each dropped criterion with its reason, without repeating 'No longer used'", () => {
    const html = body(
      search({
        criteriaDropped: [
          { text: "seafood", kind: "product", reason: "No longer used — the reference's evidence was rejected by validation." },
          { text: "Produces snacks (published, company-wide, Contact)", kind: "fact", reason: "No longer used — the reference's evidence is weak (a menu link or a name), so it cannot decide a match." },
        ],
      }),
    );
    expect(html).toContain('data-field="criteria-dropped"');
    const t = text(html);
    expect(t).toContain("No longer used (2)");
    expect(t).toContain("seafood — the reference's evidence was rejected by validation.");
    expect(t).toContain("Produces snacks (published, company-wide, Contact) — the reference's evidence is weak");
    expect(t).not.toContain("— No longer used");
    expect(body(search())).not.toContain('data-field="criteria-dropped"');
  });
});
