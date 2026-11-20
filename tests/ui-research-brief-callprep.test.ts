/**
 * Company Brief render (static markup of BriefBody): the call-prep panel comes first in the DOM (= reading and
 * keyboard order) with the site and territory, one sourced fact with dated source, the key unknown, the best route
 * with its type and origin, and one opener; an unresolved site gets the site-verification question instead of a
 * packaging question; everything else sits in closed disclosures; dates carry year and kind; weak evidence and
 * malformed names are labeled; no numeric lead score appears.
 */
import { describe, expect, it } from "vitest";
import type { BriefView, FacilityDetail } from "@/lib/api-types";
import { tsxRenderer } from "./workflow-render-tsx";
import {
  KEY_UNKNOWN,
  NOW,
  OPERATOR,
  SITE_QUESTION,
  SWITCHBOARD,
  VERIFY_QUESTION,
  contact,
  facilityDetail,
  referenceBrief,
  route,
  unresolvedBrief,
} from "./ui-brief-render-fixtures";

const render = (brief: BriefView, facility: FacilityDetail | null = null, over: Record<string, unknown> = {}) =>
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
    ...over,
  });

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** Markup of one call-prep row (from its data-prep attribute to the next row or the actions). */
function row(html: string, name: string): string {
  const start = html.indexOf(`data-prep="${name}"`);
  expect(start, `row ${name}`).toBeGreaterThan(-1);
  const rest = html.slice(start + 10);
  const next = rest.search(/data-prep="|data-action=|class="[^"]*actions/);
  return html.slice(start, start + 10 + (next < 0 ? rest.length : next));
}

/** Class attribute of the Add to campaign trigger button. */
function addButtonClass(html: string): string {
  const m = /<button[^>]*class="([^"]*)"[^>]*>(?:(?!<\/button>).)*Add to campaign/s.exec(html);
  expect(m, "Add to campaign button").not.toBeNull();
  return m![1];
}

/** The site's facility record as the brief loads it: direct line for a named person, contacts with name status. */
function siteDetail(): FacilityDetail {
  const d = facilityDetail({}, { id: "fac_ref", name: "Ridge Crackers (Fixture) — Reno plant", city: "Reno", state: "NV", territoryStatus: "outside", timezone: "America/Los_Angeles", territoryZone: null, territory: { status: "outside", method: "address", zone: null, evidence: null, checkedAt: null } });
  return {
    ...d,
    contacts: [
      contact("ct_dan", { fullName: "Dana Rivers", title: "Director, Engineering", nameStatus: "ok" }),
      contact("ct_bad", { fullName: "Before Lee Park", title: "automation engineer", nameStatus: "needs_review", suggestedName: "Lee Park", nameReviewReason: "Starts with a sentence word" }),
      contact("ct_place", { fullName: "Camp Hill", title: "Operations", nameStatus: "rejected", nameReviewReason: "Place name" }),
    ],
    routes: [
      route("rt_direct", {
        contactId: "ct_dan",
        routeType: "direct_line",
        basis: "published",
        sourceUrl: "https://filing.fixture.example/board-packet.pdf",
        sourceDate: "2025-08-07",
        phone: { id: "ph_direct", e164: "+12895550100", display: "(289) 555-0100", extension: null, kind: "direct", status: "active", sourceDate: "2025-08-07" },
      }),
    ],
  };
}

/** The unresolved ship point's record (corporate office route, no street address). */
function shipDetail(): FacilityDetail {
  const d = facilityDetail({}, { id: "fac_ship", name: "Pantry Fulfillment (Fixture) — Newark, CA operation", addressLine: null, city: "Newark", territoryStatus: "outside", territoryZone: null, facilityType: "unconfirmed", facilityTypeStatus: "hypothesis", territory: { status: "outside", method: "none", zone: null, evidence: null, checkedAt: null } });
  return { ...d, contacts: [], routes: [route("rt_corp", { routeType: "corporate_office", basis: "published", phone: { id: "ph_corp", e164: "+15165550181", display: "(516) 555-0181", extension: null, kind: "corporate", status: "active", sourceDate: "2026-11-18" } })] };
}

describe("Brief: call prep comes first", () => {
  const html = render(referenceBrief(), siteDetail());

  it("puts the call-prep panel before every disclosure, and its rows in reading order", () => {
    const prep = html.indexOf('id="call-prep"');
    expect(prep).toBeGreaterThan(-1);
    expect(prep).toBeLessThan(html.indexOf("<details"));
    expect(html.indexOf("<h1")).toBeLessThan(prep);
    const order = ["site", "fact", "unknown", "route", "say"].map((n) => html.indexOf(`data-prep="${n}"`));
    expect(order.every((i) => i > prep)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The opener row is the shortcut target; the header carries a labeled jump link and the reading guide.
    expect(html).toMatch(/id="say-this"/);
    expect(html).toMatch(/<a href="#prep-route"[^>]*>.*Jump to route and opener<\/a>/s);
    expect(html).toContain('href="/workflow?from=%2Fresearch%2Fbriefs%2Fbrf_ref#read-a-brief"');
    expect(text(html)).toContain("How to read this brief");
  });

  it("site row: the site record link, the address with a dated source, territory and the reference role", () => {
    const site = row(html, "site");
    expect(site).toContain('href="/facilities/fac_ref?from=brief:brf_ref"');
    expect(text(site)).toContain("Ridge Crackers (Fixture) — Reno plant");
    expect(text(site)).toContain("9480 N Virginia St., Reno, NV 89506 filing.fixture.example · Dated Aug 7, 2025 · Retrieved Nov 18, 2026");
    expect(text(site)).toContain("Outside territory");
    expect(text(site)).toContain("Reference company");
    expect(text(site)).not.toContain("Site unverified");
    // The fact row already names the type ("Production plant — crackers"), so the site row does not repeat it.
    expect(text(site)).not.toContain("Production plant");
  });

  it("fact row: one sourced fact with its scope and the source's date kind", () => {
    const fact = text(row(html, "fact"));
    expect(fact).toContain("Production plant — crackers");
    expect(fact).toContain("This site");
    // A facility-type claim from a source over 12 months old reads "Documented in <year>", never as current.
    expect(fact).toContain("filing.fixture.example · Documented in 2025 · Retrieved Nov 18, 2026");
    expect(row(html, "fact").match(/target="_blank"/g)).toHaveLength(1);
  });

  it("unknown row: the key unknown, labeled Confirm on the call", () => {
    const unknown = text(row(html, "unknown"));
    expect(unknown).toContain("Confirm on the call");
    expect(unknown).toContain(KEY_UNKNOWN);
  });

  it("route row: number, route type and origin, the person, the dated source, and the site's clock labeled as the site's", () => {
    const r = text(row(html, "route"));
    expect(r).toContain("(289) 555-0100");
    expect(r).toContain("Direct business line");
    expect(r).toContain("Published");
    expect(r).toContain("Dana Rivers · Director, Engineering");
    expect(r).toContain("filing.fixture.example · Dated Aug 7, 2025 · Retrieved Nov 18, 2026");
    // A direct line with no documented zone may ring away from the plant: the plant's clock is labeled "Site
    // time" and kept apart from the person (spec §2: best route; the audit's Eastern-time line read as Pacific).
    expect(r).toMatch(/Site time \d{1,2}:\d{2} [AP]M PT/);
    expect(r).not.toMatch(/Engineering Local time/);
    expect(row(html, "route")).toMatch(/data-field="site-time"/);
    expect(row(html, "route")).not.toMatch(/data-field="local-time"/);
  });

  it("say row: one opener — the operator opener when the best route reaches a named person", () => {
    const say = text(row(html, "say"));
    expect(say).toContain("Say this");
    expect(say).toContain(OPERATOR);
    expect(say).not.toContain(SWITCHBOARD);
  });

  it("each script reads once per page: the call-prep opener is not repeated in Scripts, which keeps the other one", () => {
    expect(text(html).split(OPERATOR)).toHaveLength(2);
    const scripts = text(html.slice(html.indexOf('aria-labelledby="sec-say"'), html.indexOf('<summary id="sec-who"')));
    expect(scripts).toContain(`Switchboard ${SWITCHBOARD}`);
    expect(scripts).not.toContain("Operator");
    // The question is inside the operator opener shown in call prep, so no separate Ask line repeats it.
    expect(text(html).split(SITE_QUESTION)).toHaveLength(2);
  });

  it("primary action for an outside-territory reference with results: View East Bay matches; Add to campaign stays available", () => {
    expect(html).toMatch(/<a class="btn btn-primary" data-action="view-matches" href="\/research\/searches\/ss_snack">View East Bay matches<\/a>|<a [^>]*href="\/research\/searches\/ss_snack"[^>]*class="btn btn-primary"[^>]*>View East Bay matches<\/a>/);
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(addButtonClass(prep)).not.toContain("btn-primary");
    expect((prep.match(/btn-primary/g) ?? []).length).toBe(1);
  });
});

describe("Brief: an unresolved site gets the verification question", () => {
  const html = render(unresolvedBrief(), null);

  it("labels the opener Verify first and shows the site question, never a packaging opener, in call prep", () => {
    const say = text(row(html, "say"));
    expect(say).toContain("Verify first");
    expect(say).toContain(VERIFY_QUESTION);
    expect(say).not.toMatch(/oversees pack/);
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(text(prep)).not.toMatch(/Who oversees packaging/);
  });

  it("says the site is unverified and that the street address is unknown", () => {
    const site = text(row(html, "site"));
    expect(site).toContain("Site unverified");
    expect(site).toContain("Street address not found ? (unverified)");
    expect(site).toContain("Unconfirmed site");
  });

  it("shows the sourced fact with its scope (company-wide), not the unverified site line", () => {
    const fact = text(row(html, "fact"));
    expect(fact).toMatch(/Union City/);
    expect(fact).toContain("Company-wide");
    expect(fact).not.toContain("ship point; the page does not name");
  });

  it("route row: corporate office, origin and what the route is for", () => {
    const r = text(row(html, "route"));
    expect(r).toContain("Corporate office (516) 555-0181");
    expect(r).toContain("Headquarters or a corporate department; use it to find who runs the site.");
  });

  it("the packaging scripts stay in the Scripts disclosure with a note to use them after the site is confirmed", () => {
    const scripts = html.slice(html.indexOf('aria-labelledby="sec-say"'));
    expect(text(scripts)).toMatch(/^.*Use these once the site and its operator are confirmed\./);
    expect(text(scripts)).toContain("Who oversees packaging at the Newark site?");
  });

  it("outside the territory with local matches: View East Bay matches leads, Verify the site is offered next, Add to campaign stays", () => {
    const withRecord = render(unresolvedBrief(), shipDetail());
    const prep = withRecord.slice(withRecord.indexOf('id="call-prep"'), withRecord.indexOf("<details"));
    const actions = [...prep.matchAll(/<a [^>]*class="([^"]*)"[^>]*data-action="([^"]+)"|<a [^>]*data-action="([^"]+)"[^>]*class="([^"]*)"/g)].map((m) => `${m[2] ?? m[3]}:${m[1] ?? m[4]}`);
    expect(actions).toEqual(["view-matches:btn btn-primary", "verify-site:btn"]);
    expect(prep).toMatch(/data-action="verify-site"[^>]*href="\/facilities\/fac_ship\?from=brief:brf_ship"|href="\/facilities\/fac_ship\?from=brief:brf_ship"[^>]*data-action="verify-site"/);
    expect(addButtonClass(prep)).not.toContain("btn-primary");
    expect((prep.match(/btn-primary/g) ?? []).length).toBe(1);
  });

  it("a linked record says Same site as another record, not Needs review, and keeps the site verified", () => {
    const d = siteDetail();
    const linked = {
      ...d,
      review: { status: "linked" as const, reasons: [{ code: "same_site", text: "Same street address and website as the main record." }], identityBasis: null, originalName: null, suggestedName: null, links: [{ facilityId: "fac_main", name: "Main (Fixture)", relation: "same_site" as const, origin: "auto" as const, isCanonical: true }], decisions: [] },
    };
    const out = render(referenceBrief(), linked);
    const site = text(row(out, "site"));
    expect(site).toContain("Same site as another record · Same street address and website as the main record.");
    expect(site).not.toContain("Needs review");
    expect(text(row(out, "say"))).toContain("Say this");
  });

  it("an older brief with no verification flag still asks the verification step for an unconfirmed site without an address", () => {
    const b = unresolvedBrief();
    const legacy = { ...b, content: { ...b.content, talkTrack: { ...b.content.talkTrack, siteVerified: undefined, verifyQuestion: null } } };
    const say = text(row(render(legacy), "say"));
    expect(say).toContain("Verify first");
    expect(say).toContain("ask who operates the Newark shipping point");
  });

  it("a facility record held for review makes the site unverified and says why", () => {
    const d = siteDetail();
    const held = { ...d, review: { status: "needs_review" as const, reasons: [{ code: "directory_or_map_page", text: "The name comes from a directory page title." }], identityBasis: null, originalName: null, suggestedName: null, links: [], decisions: [] } };
    const out = render(referenceBrief(), held);
    const site = text(row(out, "site"));
    expect(site).toContain("Needs review · The name comes from a directory page title.");
    expect(site).toContain("Review on the site record");
    expect(text(row(out, "say"))).toContain("Verify first");
  });
});

describe("Brief: disclosures and evidence", () => {
  const html = render(referenceBrief(), siteDetail());

  it("folds scripts, contacts, ownership, work steps, Formic, similar facilities, evidence into closed disclosures, in that order", () => {
    const ids = ["sec-say", "sec-who", "sec-companies", "sec-discuss", "sec-formic", "sec-matches", "sec-evidence"];
    const at = ids.map((id) => html.indexOf(`<summary id="${id}"`));
    expect(at.every((i) => i > html.indexOf('id="call-prep"'))).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    for (const id of ids) expect(html).toContain(`aria-labelledby="${id}"`);
    expect(text(html)).toContain("Evidence (3 sources)");
  });

  it("groups a repeated excerpt once and keeps every original row one click away", () => {
    const evidence = html.slice(html.indexOf('aria-labelledby="sec-evidence"'));
    const grouped = evidence.slice(0, evidence.indexOf("Every evidence row"));
    // Visible text only (tooltips repeat the quote by design).
    expect(text(grouped).match(/We bake crackers in Reno\./g)).toHaveLength(1);
    expect(text(grouped)).toContain("2 saved rows");
    // Grouped by source: the filing appears once as a heading over its three excerpts (site type, address, operator).
    const heads = [...grouped.matchAll(/<h3 [^>]*>(.*?)<\/h3>/gs)].map((m) => text(m[1]).replace(" (opens in new tab)", ""));
    expect(heads).toHaveLength(3);
    expect(heads[0]).toBe("State expansion filing (Fixture) · filing.fixture.example · Documented in 2025 · Retrieved Nov 18, 2026 · 3 excerpts");
    // The newest retrieval of a re-read page dates its group.
    expect(heads).toContain("Page about · about.fixture.example · Page date unknown · Retrieved Nov 19, 2026");
    expect(text(evidence)).toContain("Every evidence row (6)");
    expect(evidence.slice(evidence.indexOf("Every evidence row")).match(/<blockquote[^>]*>We bake {1,2}crackers in Reno\.<\/blockquote>/g)).toHaveLength(2);
  });

  it("labels weak evidence in words and never presents it as a fact", () => {
    const work = text(html.slice(html.indexOf('aria-labelledby="sec-discuss"'), html.indexOf('<summary id="sec-formic"')));
    expect(work).toContain("Bags? — stated company-wide; not confirmed at this site");
    expect(work).toContain("Weak evidence");
    const evidence = text(html.slice(html.indexOf('aria-labelledby="sec-evidence"')));
    expect(evidence).toMatch(/Pack format: bags .*Weak evidence/);
  });

  it("other contacts: a malformed name is labeled with its suggestion; a contact that is not a person is left out", () => {
    const who = text(html.slice(html.indexOf('aria-labelledby="sec-who"'), html.indexOf('<summary id="sec-companies"')));
    expect(who).toContain("Before Lee Park — automation engineer");
    expect(who).toContain("Name needs review");
    expect(who).toContain("Suggested: Lee Park");
    expect(who).not.toContain("Camp Hill");
    expect(who).toContain("Dana Rivers — Director, Engineering");
  });

  it("keeps distinct brand / operator identities and claim-to-source links in Ownership", () => {
    const own = html.slice(html.indexOf('aria-labelledby="sec-companies"'), html.indexOf('<summary id="sec-discuss"'));
    expect(text(own)).toContain("Brand Ridge Crackers (Fixture) Operator Ridge Baking (Fixture) Parent ? unknown");
    expect(own).toContain('href="https://filing.fixture.example/board-packet.pdf"');
  });

  it("unverified tags keep a visible ? announced as (unverified)", () => {
    expect(html).toContain('case packing<span aria-hidden="true">?</span><span class="sr-only"> (unverified)</span>');
  });

  it("similar facilities list the derived search with its count and peers with their match type in words", () => {
    const sim = text(html.slice(html.indexOf('aria-labelledby="sec-matches"'), html.indexOf('<summary id="sec-evidence"')));
    expect(sim).toContain("East Bay snack & bakery plants 7 matches");
    expect(sim).toContain("Harbor Bakery (Fixture) — Alameda site — Same product family Company peer");
  });

  it("dates always carry their year (header and every source chip)", () => {
    expect(text(html)).toContain("Researched Nov 19, 2026");
    const chips = [...html.matchAll(/target="_blank"[^>]*>((?:(?!<\/a>).)*)<\/a>/gs)].map((m) => text(m[1]));
    expect(chips.length).toBeGreaterThan(3);
    for (const c of chips) if (/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d/.test(c)) expect(c).toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}\b/);
  });

  it("never shows a numeric lead score", () => {
    const t = text(html);
    expect(t).not.toMatch(/\bscore\b/i);
    expect(t).not.toMatch(/\b\d{1,3}\s*\/\s*(10|100)\b/);
    expect(t).not.toMatch(/\b\d{1,3}\s*%/);
  });
});

describe("Brief: actions for other states", () => {
  it("an in-territory brief keeps Add to campaign as the primary action and View East Bay matches secondary", () => {
    const b = referenceBrief({ territoryStatus: "inside" });
    const html = render(b, siteDetail());
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(addButtonClass(prep)).toContain("btn-primary");
    expect(prep).toMatch(/<a class="btn" data-action="view-matches"|<a [^>]*class="btn"[^>]*data-action="view-matches"/);
  });

  it("outside the territory, a paired search that failed or found nothing stays a plain link and Add to campaign is not promoted", () => {
    for (const d of [
      { id: "ss_snack", name: "East Bay snack & bakery plants", resultCount: 0, status: "succeeded" },
      { id: "ss_snack", name: "East Bay snack & bakery plants", resultCount: 0, status: "failed" },
    ]) {
      const html = render(referenceBrief({ derivedSearches: [d] }), siteDetail());
      const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
      expect(prep).not.toContain("btn-primary");
      expect(prep).toMatch(/<a [^>]*class="btn"[^>]*data-action="view-matches"[^>]*>View East Bay matches<\/a>/);
    }
    // A search still filling counts as having results.
    const running = render(referenceBrief({ derivedSearches: [{ id: "ss_snack", name: "x", resultCount: 0, status: "pending" }] }), siteDetail());
    expect(running).toMatch(/<a class="btn btn-primary" data-action="view-matches"/);
    // With two searches the one with results leads.
    const two = render(referenceBrief({ derivedSearches: [{ id: "ss_empty", name: "Empty", resultCount: 0, status: "succeeded" }, { id: "ss_full", name: "Full", resultCount: 4, status: "succeeded" }] }), siteDetail());
    expect(two).toMatch(/<a class="btn btn-primary" data-action="view-matches" href="\/research\/searches\/ss_full">/);
  });

  it("once reviewed, a derived search's counts are distinct eligible / review facilities: removed-only searches are not promoted", () => {
    // Every row removed by validation (2 raw rows, 0 eligible, 0 to review): a plain link, never the primary action.
    const removed = render(referenceBrief({ derivedSearches: [{ id: "ss_ful", name: "East Bay fulfillment", resultCount: 2, status: "succeeded", eligibleCount: 0, reviewCount: 0 }] }), siteDetail());
    const prep = removed.slice(removed.indexOf('id="call-prep"'), removed.indexOf("<details"));
    expect(prep).not.toContain("btn-primary");
    expect(removed).toContain("0 matches");
    expect(removed).not.toContain("2 matches");
    // Eligible and review counted separately in the Similar facilities list; the raw row count is not shown.
    const counted = render(referenceBrief({ derivedSearches: [{ id: "ss_snack", name: "East Bay snack & bakery plants", resultCount: 5, status: "succeeded", eligibleCount: 2, reviewCount: 2 }] }), siteDetail());
    expect(counted).toMatch(/<a class="btn btn-primary" data-action="view-matches"/);
    expect(counted).toContain("2 eligible · 2 need review");
    expect(counted).not.toContain("5 matches");
    // Held-only: still worth opening (the review group is the next step).
    const held = render(referenceBrief({ derivedSearches: [{ id: "ss_pro", name: "East Bay protein", resultCount: 8, status: "succeeded", eligibleCount: 0, reviewCount: 3 }] }), siteDetail());
    expect(held).toMatch(/<a class="btn btn-primary" data-action="view-matches"/);
    expect(held).toContain("0 eligible · 3 need review");
  });

  it("an unverified territory does not promote Add to campaign", () => {
    const html = render(referenceBrief({ territoryStatus: "unverified", derivedSearches: [] }), siteDetail());
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect(addButtonClass(prep)).not.toContain("btn-primary");
  });

  it("an in-territory unresolved site offers Verify the site as the primary action", () => {
    const b = unresolvedBrief({}, { territoryStatus: "inside", derivedSearches: [] });
    const html = render(b);
    expect(html).toMatch(/href="\/facilities\/fac_ship\?from=brief:brf_ship"[^>]*>Verify the site<\/a>|data-action="verify-site"[^>]*href="\/facilities\/fac_ship\?from=brief:brf_ship"/);
    const prep = html.slice(html.indexOf('id="call-prep"'), html.indexOf("<details"));
    expect((prep.match(/btn-primary/g) ?? []).length).toBe(1);
  });

  it("without the facility record the route row still shows the saved route summary and type", () => {
    const r = text(row(render(referenceBrief(), null), "route"));
    expect(r).toContain("Direct business line (289) 555-0100 · Dana Rivers · published Aug 7, 2025");
    expect(r).toContain("Direct business line");
  });

  it("a re-typed route shows its original type", () => {
    const d = siteDetail();
    d.routes = [{ ...d.routes[0], routeType: "company_line", routeTypeOriginal: "facility_switchboard", routeTypeReason: "The number is a company line" }];
    const b = referenceBrief({}, { whoKnowsTheWork: { ...referenceBrief().content.whoKnowsTheWork, bestRoute: { routeId: "rt_direct", summary: "", routeType: "company_line", sourceDate: null } } });
    const r = text(row(render(b, d), "route"));
    expect(r).toContain("Company line");
    expect(r).toContain("Was labeled Facility switchboard; the number is a company line");
    expect(text(row(render(b, d), "say"))).toContain(SWITCHBOARD);
  });
});
