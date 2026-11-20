/**
 * Company Brief render (static markup of BriefBody), pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md decision 5,
 * UB1–UB6):
 * - Reference brief (outside the territory): the identity line under the title, then Local matches (one filled button,
 *   from the derived searches' counts; zero eligible → review the held list or Edit this search), then "Contact the
 *   reference company" holding the reference site's call prep (site, sourced fact, key unknown, best route, one
 *   opener), Add to campaign secondary; an unresolved site gets the site-verification question.
 * - Local target (inside the territory): call prep first through the shared CallPrepBlock (fact → number → routing
 *   instruction → opener callout → Confirm on the call → Site line), Add to campaign primary.
 * - Claims carry a short "Publisher · year" attribution that links to the exact excerpt; the evidence is a source
 *   index (one closed row per document). Dates carry year and kind; weak evidence and malformed names are labeled; no
 *   numeric lead score appears.
 */
import { describe, expect, it } from "vitest";
import type { BriefView, FacilityDetail } from "@/lib/api-types";
import { tsxRenderer } from "./workflow-render-tsx";
import {
  FIT_TEXT,
  GUARDED_QUESTION,
  KEY_UNKNOWN,
  NOW,
  OPENER,
  OPERATOR,
  PRESUPPOSING_QUESTION,
  ROUTING,
  SITE_QUESTION,
  SWITCHBOARD,
  VERIFY_QUESTION,
  callPrepView,
  contact,
  facilityDetail,
  localTargetBrief,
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

/** Markup of a page section by its id, up to its closing </section>. */
function section(html: string, id: string): string {
  const start = html.indexOf(`id="${id}"`);
  expect(start, `section ${id}`).toBeGreaterThan(-1);
  const open = html.lastIndexOf("<section", start);
  return html.slice(open, html.indexOf("</section>", start));
}

/** Every <a> with its attributes and text, in document order. */
function anchors(html: string): { attrs: string; text: string; href: string | null; cls: string | null }[] {
  return [...html.matchAll(/<a ([^>]*)>(.*?)<\/a>/gs)].map((m) => ({
    attrs: m[1],
    text: text(m[2]),
    href: /href="([^"]*)"/.exec(m[1])?.[1] ?? null,
    cls: /class="([^"]*)"/.exec(m[1])?.[1] ?? null,
  }));
}

/** Class attribute of the Add to campaign trigger button. */
function addButtonClass(html: string): string {
  const m = /<button[^>]*class="([^"]*)"[^>]*>(?:(?!<\/button>).)*Add to campaign/s.exec(html);
  expect(m, "Add to campaign button").not.toBeNull();
  return m![1];
}

const primaries = (html: string) => (html.match(/class="btn btn-primary/g) ?? []).length;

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

describe("Brief (reference): identity line, Local matches first, then Contact the reference company", () => {
  const html = render(referenceBrief(), siteDetail());

  it("states the site, city and territory status right under the title (no 'your')", () => {
    const head = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    expect(head).toMatch(/<\/h1><p [^>]*data-field="identity-line"[^>]*>Reference site · Reno plant, Reno, NV · Outside territory<\/p>/);
    expect(text(html)).not.toMatch(/your territory/i);
  });

  it("orders the page: header → Local matches → Contact the reference company (with call prep) → disclosures", () => {
    const at = ['data-field="identity-line"', 'id="local-matches"', 'id="reference-contact"', 'id="call-prep"', "<details"].map((s) => html.indexOf(s));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const order = ["site", "fact", "unknown", "route", "say"].map((n) => html.indexOf(`data-prep="${n}"`));
    expect(order.every((i) => i > html.indexOf('id="reference-contact"'))).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toMatch(/id="say-this"/);
  });

  it("the header links to Contact the reference company (not the jump to route) and keeps How to read this brief with ?from", () => {
    const head = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    expect(head).toContain('<a href="#reference-contact">Contact the reference company</a>');
    expect(head).not.toContain("Jump to");
    expect(html).toContain('href="/workflow?from=%2Fresearch%2Fbriefs%2Fbrf_ref#read-a-brief"');
    expect(text(html)).toContain("How to read this brief");
  });

  it("Contact the reference company: a labeled secondary section with the intro from data", () => {
    const ref = section(html, "reference-contact");
    expect(ref).toContain('data-field="reference-contact"');
    expect(text(ref)).toMatch(/^.*Contact the reference company Reno plant is outside the territory\. Use this to learn from the reference company, not as a local prospect\./);
    expect(addButtonClass(ref)).not.toContain("btn-primary");
  });

  it("site row: the site record link and the address with its short attribution; territory is in the identity line, not repeated", () => {
    const site = row(html, "site");
    expect(site).toContain('href="/facilities/fac_ref?from=brief:brf_ref"');
    expect(text(site)).toContain("Ridge Crackers (Fixture) — Reno plant");
    expect(text(site)).toContain("9480 N Virginia St., Reno, NV 89506 filing.fixture.example · 2025");
    const attr = anchors(site).find((a) => a.attrs.includes('data-field="claim-attribution"'))!;
    expect(attr.href).toBe("#ex-e_addr");
    expect(attr.attrs).toContain('id="claim-1"');
    // The date kinds are in the title and the accessible name, not in the visible attribution.
    expect(attr.attrs).toContain('title="State expansion filing (Fixture) · Published Aug 7, 2025 · Retrieved Nov 18, 2026"');
    expect(attr.attrs).toMatch(/aria-label="filing\.fixture\.example · 2025: show the excerpt \(/);
    expect(text(site)).not.toContain("Outside territory");
    expect(text(site)).not.toContain("Reference company");
    expect(text(site)).not.toContain("Site unverified");
    expect(text(site)).not.toContain("Production plant");
  });

  it("fact row: one sourced fact with its scope and a short attribution (document year) to its excerpt", () => {
    const fact = row(html, "fact");
    expect(text(fact)).toContain("Production plant — crackers");
    expect(text(fact)).toContain("This site");
    expect(text(fact)).toContain("filing.fixture.example · 2025");
    const attr = anchors(fact).find((a) => a.attrs.includes('data-field="claim-attribution"'))!;
    expect(attr.href).toBe("#ex-e_site");
    expect(fact).not.toMatch(/target="_blank"/);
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
    expect(text(html).split(SITE_QUESTION)).toHaveLength(2);
  });

  it("Local matches leads with one filled button, to the derived search; Add to campaign stays secondary", () => {
    const local = section(html, "local-matches");
    expect(text(local)).toMatch(/^Local matches East Bay snack & bakery plants View 7 matches/);
    const primary = anchors(html).filter((a) => a.cls === "btn btn-primary");
    expect(primary).toHaveLength(1);
    expect(primary[0].attrs).toContain('data-action="view-matches"');
    expect(primary[0].href).toBe("/research/searches/ss_snack");
    expect(primary[0].attrs).toContain('aria-label="View 7 matches in East Bay snack &amp; bakery plants"');
    expect(primaries(html)).toBe(1);
    // No territory literal anywhere in the component's own words: the heading has no name when the search has none.
    expect(text(local)).not.toMatch(/Local matches ·/);
  });
});

describe("Brief (reference): Local matches from the derived searches' counts (decision 2)", () => {
  const local = (d: BriefView["derivedSearches"][number] | BriefView["derivedSearches"]) =>
    render(referenceBrief({ derivedSearches: Array.isArray(d) ? d : [d] }), siteDetail());

  it("eligible > 0: View N eligible · <territory> to the matches, M need review to the held list, and what connects them", () => {
    const html = local({ id: "ss_snack", name: "Harbor snack plants (Fixture)", resultCount: 5, status: "succeeded", eligibleCount: 2, reviewCount: 2, removedCount: 1, territoryName: "Harbor district (Fixture)", connects: "snacks & bakery · baking, mixing" });
    const sec = section(html, "local-matches");
    expect(sec).toContain(">Local matches · Harbor district (Fixture)</h2>");
    const a = anchors(sec);
    expect(a[0]).toMatchObject({ cls: "btn btn-primary", href: "/research/searches/ss_snack", text: "View 2 eligible · Harbor district (Fixture)" });
    expect(a[0].attrs).toContain('aria-label="View 2 eligible · Harbor district (Fixture) in Harbor snack plants (Fixture)"');
    expect(a[1]).toMatchObject({ href: "/research/searches/ss_snack#needs-review", text: "2 need review" });
    expect(text(sec)).toContain("Matched on what the Reno plant makes and does: snacks & bakery · baking, mixing");
    expect(text(sec)).not.toContain("5 matches");
  });

  it("held only: Review N held leads to the held list, with None eligible yet", () => {
    const html = local({ id: "ss_pro", name: "Protein plants (Fixture)", resultCount: 8, status: "succeeded", eligibleCount: 0, reviewCount: 3 });
    const a = anchors(section(html, "local-matches"));
    expect(a[0]).toMatchObject({ cls: "btn btn-primary", href: "/research/searches/ss_pro#needs-review", text: "Review 3 held" });
    expect(text(section(html, "local-matches"))).toContain("None eligible yet");
    expect(primaries(html)).toBe(1);
  });

  it("zero eligible after review: No eligible plants · K removed, Edit this search (primary) and See what was removed", () => {
    const html = local({ id: "ss_ful", name: "Fulfillment (Fixture)", resultCount: 2, status: "succeeded", eligibleCount: 0, reviewCount: 0, removedCount: 2 });
    const sec = section(html, "local-matches");
    expect(text(sec)).toContain("No eligible plants · 2 removed by validation");
    const a = anchors(sec);
    expect(a[0]).toMatchObject({ cls: "btn btn-primary", href: "/research?edit=ss_ful#find-similar", text: "Edit this search" });
    expect(a[0].attrs).toContain('data-field="edit-search"');
    expect(a[1]).toMatchObject({ href: "/research/searches/ss_ful#removed-by-validation", text: "See what was removed" });
    expect(text(html)).not.toContain("2 matches");
    // A run that found nothing at all is a zero result too.
    const none = local({ id: "ss_snack", name: "Snack plants (Fixture)", resultCount: 0, status: "succeeded" });
    expect(anchors(section(none, "local-matches"))[0]).toMatchObject({ cls: "btn btn-primary", text: "Edit this search" });
    expect(text(section(none, "local-matches"))).not.toContain("See what was removed");
  });

  it("running or failed: the status in words and a plain Open search link; no filled button from the search", () => {
    for (const status of ["pending", "failed"]) {
      const html = local({ id: "ss_snack", name: "Snack plants (Fixture)", resultCount: 0, status });
      const sec = section(html, "local-matches");
      expect(text(sec)).toContain(status === "failed" ? "Search failed" : "Search running");
      expect(anchors(sec)[0]).toMatchObject({ href: "/research/searches/ss_snack", text: "Open search", cls: expect.not.stringContaining("btn") });
      expect(primaries(html)).toBe(0);
      expect(text(sec)).not.toMatch(/\b0 match/);
    }
  });

  it("several searches: the one with eligible plants leads with the filled button, the others are plain", () => {
    const html = local([
      { id: "ss_empty", name: "Empty (Fixture)", resultCount: 0, status: "succeeded", eligibleCount: 0, reviewCount: 0 },
      { id: "ss_full", name: "Full (Fixture)", resultCount: 4, status: "succeeded", eligibleCount: 3, reviewCount: 0 },
    ]);
    const a = anchors(section(html, "local-matches"));
    expect(a[0]).toMatchObject({ cls: "btn btn-primary", href: "/research/searches/ss_full", text: "View 3 eligible" });
    expect(a.find((x) => x.text === "Edit this search")?.cls).toBe("btn");
    expect(primaries(html)).toBe(1);
  });

  it("no derived search: Find similar plants with this brief as the reference", () => {
    const html = render(referenceBrief({ derivedSearches: [], territoryStatus: "outside" }), siteDetail());
    const a = anchors(section(html, "local-matches"));
    expect(a[0]).toMatchObject({ cls: "btn btn-primary", href: "/research?reference=brf_ref#find-similar", text: "Find similar plants" });
    // A brief that seeds no search is outside the territory, not a reference.
    expect(html).toMatch(/data-field="identity-line"[^>]*>Reno plant, Reno, NV · Outside territory</);
    expect(addButtonClass(html)).not.toContain("btn-primary");
  });
});

describe("Brief (reference): an unresolved site gets the verification question", () => {
  const html = render(unresolvedBrief(), null);

  it("labels the opener Verify first and shows the site question, never a packaging opener, in call prep", () => {
    const say = text(row(html, "say"));
    expect(say).toContain("Verify first");
    expect(say).toContain(VERIFY_QUESTION);
    expect(say).not.toMatch(/oversees pack/);
    const prep = section(html, "reference-contact");
    expect(text(prep)).not.toMatch(/Who oversees packaging/);
  });

  it("says the site is unverified (in words, amber) and that the street address is unknown", () => {
    const site = row(html, "site");
    expect(text(site)).toContain("Site unverified");
    expect(site).toMatch(/class="uncertain"[^>]*>.*Site unverified/s);
    // A blank fact-table value keeps the visible "?" (announced as "(unverified)").
    expect(text(site)).toContain("Street address not found ? (unverified)");
    expect(text(site)).toContain("Unconfirmed site");
  });

  // Decision 10 / V10: the visible "?" is only for a BLANK value inside a fact table; a real value that is not
  // confirmed (the operator of an unverified site) keeps its text and gets amber words instead.
  it("puts a visible '?' only on blank values; the named operator gets amber words", () => {
    const marks = [...html.matchAll(/<span aria-hidden="true">\?<\/span>/g)];
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) {
      const before = html.slice(Math.max(0, m.index! - 200), m.index);
      const blank = /<dd[^>]*><span class="faint">$/.test(before) || /(Street address not found|No site record yet)\s*$/.test(before.replace(/<[^>]+>/g, ""));
      expect(blank, before).toBe(true);
    }
    const at = html.indexOf('data-field="operator">') + 'data-field="operator">'.length;
    const op = html.slice(at, html.indexOf("</dd>", at));
    expect(text(op)).toMatch(/^Ridge Baking \(Fixture\) .*Operator of this site unconfirmed$/);
    expect(op).toMatch(/class="uncertain"[^>]*>.*Operator of this site unconfirmed/s);
    expect(op).not.toContain('aria-hidden="true">?');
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

  it("local matches lead; Verify the site is offered next as a plain button; Add to campaign stays secondary", () => {
    const withRecord = render(unresolvedBrief(), shipDetail());
    const actions = anchors(withRecord)
      .filter((a) => /data-action="(view-matches|verify-site)"/.test(a.attrs))
      .map((a) => `${/data-action="([^"]+)"/.exec(a.attrs)![1]}:${a.cls}`);
    expect(actions).toEqual(["view-matches:btn btn-primary", "verify-site:btn"]);
    expect(withRecord).toMatch(/data-action="verify-site"[^>]*href="\/facilities\/fac_ship\?from=brief:brf_ship"|href="\/facilities\/fac_ship\?from=brief:brf_ship"[^>]*data-action="verify-site"/);
    expect(addButtonClass(section(withRecord, "reference-contact"))).not.toContain("btn-primary");
    expect(primaries(withRecord)).toBe(1);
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

describe("Brief: disclosures and the evidence source index", () => {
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

  it("one closed row per document: title · publisher · document date · n excerpts · provenance · Supports", () => {
    const evidence = html.slice(html.indexOf('aria-labelledby="sec-evidence"'));
    const rows = [...evidence.matchAll(/<details id="(src-[0-9a-f]{8})"[^>]*data-field="source-row"[^>]*><summary[^>]*>(.*?)<\/summary>/gs)].map((m) => ({ id: m[1], summary: text(m[2]) }));
    expect(rows.map((r) => r.summary)).toEqual([
      // Cited on the front page (site line, address): first.
      "State expansion filing (Fixture) · filing.fixture.example · Dated Aug 7, 2025 · 3 excerpts · Saved public record · Supports: Facility type, Address, Relationship",
      // The about page read twice (two runs): one excerpt, both provenances.
      "Page about · about.fixture.example · Page date unknown · 1 excerpt · Saved public record, Live research · Supports: Product",
      // Weak evidence sorts after accepted and unvalidated rows; a Markdown menu link never shows raw in a summary.
      "Page e_weak · e_weak.fixture.example · Page date unknown · 1 excerpt · Saved public record · Supports: Pack format",
    ]);
    for (const r of rows) {
      expect(r.summary).not.toMatch(/\]\(|meta-og/);
      expect(r.id).toMatch(/^src-[0-9a-f]{8}$/);
    }
  });

  it("inside a source: what each excerpt supports, the quotation, then caveats in words; document date apart from retrieval; the original URL", () => {
    const evidence = html.slice(html.indexOf('aria-labelledby="sec-evidence"'));
    const grouped = evidence.slice(0, evidence.indexOf("Every evidence row"));
    // The repeated excerpt once, with both saved rows; the original rows stay one click away.
    expect(text(grouped).match(/We bake crackers in Reno\./g)).toHaveLength(1);
    expect(text(grouped)).toContain("2 saved rows");
    expect(text(evidence)).toContain("Every evidence row (6)");
    expect(evidence.slice(evidence.indexOf("Every evidence row")).match(/<blockquote[^>]*>We bake {1,2}crackers in Reno\.<\/blockquote>/g)).toHaveLength(2);
    // Excerpt anchors focus the exact excerpt.
    expect(grouped).toMatch(/<div id="ex-e_addr" data-field="excerpt" tabindex="-1"/);
    expect(text(grouped)).toMatch(/Supports Street address Published 9480 N Virginia St\. This site/);
    expect(text(grouped)).toContain("Document date: Aug 7, 2025 · Retrieved: Nov 18, 2026 (saved public record)");
    expect(text(grouped)).toContain("Document date: Page date unknown · Retrieved: Nov 18, 2026 (saved public record); re-read Nov 19, 2026 (live research)");
    expect(grouped).toMatch(/Original: <a href="https:\/\/filing\.fixture\.example\/board-packet\.pdf" target="_blank" rel="noopener noreferrer nofollow"/);
  });

  it("a scraped menu link reads as a description with the exact source text on demand; weak evidence says why, in words", () => {
    const evidence = text(html.slice(html.indexOf('aria-labelledby="sec-evidence"')));
    expect(evidence).toMatch(/Pack format: bags .*Weak evidence/);
    expect(evidence).toContain("Menu link on the page: “Snack Packs” (ridge.fixture.example/snacks) Shown without formatting Exact source text - [Snack Packs](https://ridge.fixture.example/snacks)");
    expect(evidence).toContain("Company-wide Weak evidence: Own-site menu link");
  });

  it("labels weak evidence in words and never presents it as a fact", () => {
    const work = text(html.slice(html.indexOf('aria-labelledby="sec-discuss"'), html.indexOf('<summary id="sec-formic"')));
    expect(work).toContain("Bags? — stated company-wide; not confirmed at this site");
    expect(work).toContain("Weak evidence");
  });

  it("research notes (stored questions) are listed apart, never as an excerpt of a source", () => {
    const b = referenceBrief();
    const out = render({ ...b, evidence: [...b.evidence, { ...b.evidence[0], id: "e_note", field: "question", claim: "Research question", quote: "Who owns case packing at Reno?", source: null }] }, siteDetail());
    const evidence = out.slice(out.indexOf('aria-labelledby="sec-evidence"'));
    const grouped = evidence.slice(0, evidence.indexOf('data-field="research-notes"'));
    expect(grouped).not.toContain("Who owns case packing at Reno?");
    expect(text(evidence)).toContain("Research notes (not quoted from a source) Who owns case packing at Reno?");
    expect(text(out)).toContain("Evidence (3 sources)");
  });

  it("other contacts: a malformed name is labeled with its suggestion; a contact that is not a person is left out", () => {
    const who = text(html.slice(html.indexOf('aria-labelledby="sec-who"'), html.indexOf('<summary id="sec-companies"')));
    expect(who).toContain("Before Lee Park — automation engineer");
    expect(who).toContain("Name needs review");
    expect(who).toContain("Suggested: Lee Park");
    expect(who).not.toContain("Camp Hill");
    expect(who).toContain("Dana Rivers — Director, Engineering");
  });

  it("keeps distinct brand / operator identities and claim-to-excerpt attributions in Ownership", () => {
    const own = html.slice(html.indexOf('aria-labelledby="sec-companies"'), html.indexOf('<summary id="sec-discuss"'));
    expect(text(own)).toContain("Brand Ridge Crackers (Fixture) Operator Ridge Baking (Fixture) Parent ? unknown");
    expect(own).toMatch(/<a id="claim-10" href="#ex-e_rel"[^>]*data-field="claim-attribution"/);
    expect(text(own)).toContain("Ridge Baking operates the plant for the brand. Published filing.fixture.example · 2025");
  });

  it("an inferred tag reads on the amber 'Not confirmed' line, not as a grey '?' pill (decision 10, V10)", () => {
    const work = html.slice(html.indexOf('aria-labelledby="sec-discuss"'), html.indexOf('<summary id="sec-formic"'));
    const list = /<ul [^>]*aria-label="Product, pack format and work step tags">([\s\S]*?)<\/ul>/.exec(work);
    expect(text(list?.[1] ?? "")).toBe("product crackers");
    expect(work).toMatch(/role="group" aria-label="Unconfirmed" data-field="unconfirmed-tags"><span class="uncertain"><svg[\s\S]*?<\/svg><span>Not confirmed: case packing \(work step\)<\/span>/);
    expect(work).not.toContain('case packing<span aria-hidden="true">?</span>');
  });

  it("similar facilities keep the peers with their match type in words; the derived search leads the page instead", () => {
    const sim = text(html.slice(html.indexOf('aria-labelledby="sec-matches"'), html.indexOf('<summary id="sec-evidence"')));
    expect(sim).toContain("Harbor Bakery (Fixture) — Alameda site — Same product family Company peer");
    expect(sim).not.toContain("East Bay snack & bakery plants");
    expect(sim).not.toContain("Saved searches from this brief");
  });

  it("dates always carry their year (header and every source link)", () => {
    expect(text(html)).toContain("Researched Nov 19, 2026");
    const chips = [...html.matchAll(/target="_blank"[^>]*>((?:(?!<\/a>).)*)<\/a>/gs)].map((m) => text(m[1]));
    expect(chips.length).toBeGreaterThan(1);
    for (const c of chips) if (/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d/.test(c)) expect(c).toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}\b/);
  });

  it("never shows a numeric lead score", () => {
    const t = text(html);
    expect(t).not.toMatch(/\bscore\b/i);
    expect(t).not.toMatch(/\b\d{1,3}\s*\/\s*(10|100)\b/);
    expect(t).not.toMatch(/\b\d{1,3}\s*%/);
  });
});

describe("Brief (local target): call prep first through the shared CallPrepBlock", () => {
  const html = render(localTargetBrief(), facilityDetail());

  it("identity line in territory; the header jump goes to the number and opener; no Local matches or reference section", () => {
    expect(html).toMatch(/data-field="identity-line"[^>]*>Alameda, CA · In territory · Alameda Point</);
    const head = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    expect(head).toMatch(/<a href="#prep-number"[^>]*>Jump to number and opener<\/a>/);
    expect(html).not.toContain('id="local-matches"');
    expect(html).not.toContain('id="reference-contact"');
    expect(html.indexOf('id="call-prep"')).toBeLessThan(html.indexOf("<details"));
  });

  it("orders fact → number → routing instruction → opener → Confirm on the call → Site line", () => {
    const order = ['data-prep="fact"', 'data-prep="number"', 'data-prep="route-line"', 'data-prep="say"', 'data-prep="question"', 'data-prep="unknown"', 'data-prep="site"'].map((s) => html.indexOf(s));
    expect(order.every((i) => i > html.indexOf('id="call-prep"'))).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('data-field="call-prep"');
  });

  it("renders the server's strings verbatim: number, route type, site clock, routing instruction, opener, the guarded question and its caveat", () => {
    const prep = section(html, "call-prep");
    const t = text(prep);
    expect(t).toMatch(/\(510\) 555-0142 Company line Site time \d{1,2}:\d{2} [AP]M PT/);
    expect(t).toContain(ROUTING);
    expect(t).toContain(`Say this ${OPENER} Once routed, ask: ${GUARDED_QUESTION} Packing method unconfirmed`);
    // The route type is not repeated as a caveat; the historical caveat is.
    expect(t).toContain("Historical evidence (2022)");
    expect(t.split("Company line").length).toBe(3); // the type label and the routing instruction
    expect(prep).toMatch(/class="say [^"]*" data-prep="say"/);
  });

  it("previously saved scripts that presuppose an unconfirmed step appear in no script; only the guarded question does (B27)", () => {
    // Everything but the evidence: the stored question is a research note there, labeled as one (decision 7).
    const page = text(html.slice(0, html.indexOf('<summary id="sec-evidence"')));
    expect(page).not.toMatch(/bagg/i);
    expect(page).not.toContain(PRESUPPOSING_QUESTION);
    expect(page.split(GUARDED_QUESTION)).toHaveLength(2);
    const evidence = html.slice(html.indexOf('aria-labelledby="sec-evidence"'));
    const notes = evidence.slice(evidence.indexOf('data-field="research-notes"'), evidence.indexOf("Every evidence row"));
    expect(text(notes)).toContain(`Research notes (not quoted from a source) ${PRESUPPOSING_QUESTION}`);
    expect(text(evidence.slice(0, evidence.indexOf('data-field="research-notes"')))).not.toMatch(/bagg/i);
    // The follow-ups and voicemail come from the call prep, in its own Scripts disclosure.
    expect(text(html)).toContain("Scripts Follow-ups Is any of that step done by hand today?");
    expect(html).not.toContain('<summary id="sec-say"');
  });

  it("Add to campaign is the one filled button; the fact carries its attribution", () => {
    expect(addButtonClass(section(html, "call-prep"))).toContain("btn-primary");
    expect(primaries(html)).toBe(1);
    expect(text(row(html, "fact"))).toContain("Production bakery — bread");
    expect(anchors(row(html, "fact")).find((a) => a.attrs.includes("claim-attribution"))?.text).toBe("city.fixture.example · 2022");
  });

  it("a do-not-contact or held site: the restriction leads the block and Add to campaign is not primary", () => {
    const dnc = render(localTargetBrief({ callPrep: callPrepView({ opener: null, question: null, restriction: { kind: "dnc", text: "Do not contact · Asked not to be called (Fixture)" } }) }), facilityDetail());
    const prep = section(dnc, "call-prep");
    expect(text(prep)).toMatch(/^Call prep Do not contact · Asked not to be called \(Fixture\)/);
    expect(prep).not.toContain('data-prep="say"');
    expect(addButtonClass(prep)).not.toContain("btn-primary");
  });

  it("an unresolved site: Verify first with the verification opener, never the packing question", () => {
    const out = render(localTargetBrief({ callPrep: callPrepView({ siteVerified: false, opener: "Hi, this is Sam Rep (Fixture) with Formic. Does your team run a bakery at this address?", question: null, questionCaveat: null, verifyQuestion: "Does your team run a bakery at this address?" }) }), facilityDetail());
    const say = row(out, "say");
    expect(say).toContain('data-field="verify-identity"');
    expect(text(say)).toContain("Verify first Hi, this is Sam Rep (Fixture) with Formic. Does your team run a bakery at this address?");
    expect(text(out)).not.toContain(GUARDED_QUESTION);
    expect(text(out)).toContain("Site unverified");
  });

  it("the fit line's evidence is cited first in the source index", () => {
    expect(FIT_TEXT).toContain("2022");
    const evidence = html.slice(html.indexOf('aria-labelledby="sec-evidence"'));
    const first = /<summary[^>]*>(.*?)<\/summary>/s.exec(evidence)![1];
    expect(text(first)).toMatch(/^City business assistance agreement \(Fixture\)/);
  });
});

describe("Brief: actions for other states", () => {
  it("an in-territory brief keeps Add to campaign as the primary action and the derived search as a plain link", () => {
    const b = referenceBrief({ territoryStatus: "inside" });
    const html = render(b, siteDetail());
    const prep = section(html, "call-prep");
    expect(addButtonClass(prep)).toContain("btn-primary");
    expect(anchors(prep).find((a) => a.attrs.includes('data-action="view-matches"'))).toMatchObject({ cls: "btn", text: "View 7 matches" });
  });

  it("an unverified territory does not promote Add to campaign", () => {
    const html = render(referenceBrief({ territoryStatus: "unverified", derivedSearches: [] }), siteDetail());
    expect(addButtonClass(section(html, "reference-contact"))).not.toContain("btn-primary");
    expect(html).toMatch(/data-field="identity-line"[^>]*>Reno plant, Reno, NV · Territory unverified</);
  });

  it("an in-territory unresolved site offers Verify the site as the primary action", () => {
    const b = unresolvedBrief({}, { territoryStatus: "inside", derivedSearches: [] });
    const html = render(b);
    expect(html).toMatch(/href="\/facilities\/fac_ship\?from=brief:brf_ship"[^>]*>Verify the site<\/a>|data-action="verify-site"[^>]*href="\/facilities\/fac_ship\?from=brief:brf_ship"/);
    expect(primaries(html)).toBe(1);
  });

  it("without the facility record the route row still shows the saved route summary and type", () => {
    const r = text(row(render(referenceBrief(), null), "route"));
    expect(r).toContain("Direct business line (289) 555-0100 · Dana Rivers · published Aug 7, 2025");
    expect(r).toContain("Direct business line");
  });

  it("a re-typed route shows its current type; its history is on the site record under Route details, not in call prep", () => {
    const d = siteDetail();
    d.routes = [{ ...d.routes[0], routeType: "company_line", routeTypeOriginal: "facility_switchboard", routeTypeReason: "The number is a company line" }];
    const b = referenceBrief({}, { whoKnowsTheWork: { ...referenceBrief().content.whoKnowsTheWork, bestRoute: { routeId: "rt_direct", summary: "", routeType: "company_line", sourceDate: null } } });
    const r = text(row(render(b, d), "route"));
    expect(r).toContain("Company line");
    expect(r).not.toContain("Was labeled");
    expect(text(row(render(b, d), "say"))).toContain(SWITCHBOARD);
  });

  it("the reference site's call prep from the server replaces the stored talk track in Contact the reference company", () => {
    const html = render(referenceBrief({ callPrep: callPrepView({ routingInstruction: "Direct line · Dana Rivers" }) }), siteDetail());
    const ref = section(html, "reference-contact");
    expect(ref).toContain('data-field="call-prep"');
    expect(text(ref)).toContain("Direct line · Dana Rivers");
    expect(text(html)).not.toContain(OPERATOR);
    expect(text(html)).not.toContain(SWITCHBOARD);
    expect(primaries(html)).toBe(1);
  });
});
