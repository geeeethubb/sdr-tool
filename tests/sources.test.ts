/**
 * Evidence sources for display (docs/pilot/IMPLEMENTATION_PLAN.md B6, decision 9): readable excerpts never edit the
 * stored quote; identical URLs group into one source; research notes (stored questions) never appear as excerpts;
 * publisher fallbacks; claim attribution uses the document year or "undated". Anonymized samples only.
 */
import { describe, expect, it } from "vitest";
import {
  claimAnchorId,
  claimAttribution,
  documentYear,
  excerptAnchorId,
  isResearchNote,
  publisherOf,
  readableExcerpt,
  sourceAnchorId,
  sourceIndex,
  sourceKey,
} from "@/lib/client/sources";
import { EXCERPT_KIND_LABEL, UNDATED } from "@/lib/client/vocabulary";
import type { EvidenceView, SourceView } from "@/lib/api-types";

describe("readableExcerpt: the seven families, original kept byte-for-byte", () => {
  const cases: [string, string, string][] = [
    ["- [Snack Builder](https://www.example-crackers.test/pages/snack-builder)", "list_link", "Menu link on the page: “Snack Builder” (example-crackers.test/pages/snack-builder)"],
    ["* [Dry-Aged Salami](https://deli.example.test/collections/dry-aged-salami)", "list_link", "Menu link on the page: “Dry-Aged Salami” (deli.example.test/collections/dry-aged-salami)"],
    ["[Email our team](mailto:orders@example.test)", "email_link", "Email link: “Email our team” (orders@example.test)"],
    ["meta-og:site_name: Example Crackers", "page_meta", "Page metadata (site name): “Example Crackers”"],
    ["meta-description: Organic crackers baked in small batches.", "page_description", "Page description (metadata): “Organic crackers baked in small batches.”"],
    ["# Somersault Snack Company", "heading", "Page heading: “Somersault Snack Company”"],
    ["![Bakers at the oven](https://example.test/img/oven.jpg)", "image", "Image description: “Bakers at the oven”"],
    [
      "If you would like to learn more general information about “spices,” please check out the [**FDA**](https://www.fda.gov/regulatory-information/cpg-spices) site.",
      "markdown",
      "If you would like to learn more general information about “spices,” please check out the FDA site.",
    ],
    ["**About the warehouse:** 440,000-square-foot facility near the port.", "markdown", "About the warehouse: 440,000-square-foot facility near the port."],
  ];

  it.each(cases)("%s", (quote, kind, text) => {
    const r = readableExcerpt(quote);
    expect(r.kind).toBe(kind);
    expect(r.text).toBe(text);
    expect(r.original).toBe(quote);
    expect(r.changed).toBe(true);
    expect(r.label).toBe(EXCERPT_KIND_LABEL[r.kind as keyof typeof EXCERPT_KIND_LABEL] || null);
  });

  it("keeps the links of inline Markdown", () => {
    const r = readableExcerpt("Read the [**FDA**](https://www.fda.gov/x) and [USDA](https://usda.gov/y) notes.");
    expect(r.links).toEqual([
      { text: "FDA", url: "https://www.fda.gov/x" },
      { text: "USDA", url: "https://usda.gov/y" },
    ]);
  });

  it("plain text is unchanged and unlabeled", () => {
    const quote = "We bake and mix every loaf at our waterfront bakery.";
    expect(readableExcerpt(quote)).toEqual({ kind: "plain", label: null, text: quote, links: [], changed: false, original: quote });
  });
});

describe("source keys and anchors", () => {
  it("groups the same page across scheme, www, fragment, tracking params and trailing slash", () => {
    const k = sourceKey("https://www.example.test/about/");
    expect(sourceKey("http://example.test/about")).toBe(k);
    expect(sourceKey("https://EXAMPLE.test/about#team")).toBe(k);
    expect(sourceKey("https://example.test/about?utm_source=x&fbclid=y")).toBe(k);
    expect(sourceKey("https://example.test/about/index.html")).toBe(k);
  });

  it("keeps different pages and meaningful query strings apart", () => {
    expect(sourceKey("https://example.test/about")).not.toBe(sourceKey("https://example.test/contact"));
    expect(sourceKey("https://example.test/p?id=1")).not.toBe(sourceKey("https://example.test/p?id=2"));
    expect(sourceKey("https://example.test/About")).not.toBe(sourceKey("https://other.test/About"));
  });

  it("anchors are stable ids", () => {
    expect(sourceAnchorId("example.test/about")).toMatch(/^src-[0-9a-f]{8}$/);
    expect(sourceAnchorId("example.test/about")).toBe(sourceAnchorId("example.test/about"));
    expect(sourceAnchorId("example.test/about")).not.toBe(sourceAnchorId("example.test/contact"));
    expect(excerptAnchorId("ev_1")).toBe("ex-ev_1");
    expect(claimAnchorId(3)).toBe("claim-3");
  });
});

describe("publisherOf / documentYear / isResearchNote", () => {
  it("uses the given publisher first", () => {
    expect(publisherOf({ publisher: "State agency", title: "Packet — Co", domain: "x.gov", url: "https://x.gov/p" })).toBe("State agency");
  });
  it('a board packet title "X board packet — Company" yields "X board packet"', () => {
    expect(publisherOf({ title: "Example State board packet — Example Crackers Inc", domain: "goed.example.gov", url: "https://goed.example.gov/p.pdf" })).toBe("Example State board packet");
  });
  it('else the segment after the last " | " or " – "', () => {
    expect(publisherOf({ title: "Our story | Harbor Roasters", domain: "harbor.test", url: "https://harbor.test/story" })).toBe("Harbor Roasters");
    expect(publisherOf({ title: "Careers – Harborline Bakery", domain: "harborline.test", url: "https://harborline.test/jobs" })).toBe("Harborline Bakery");
  });
  it("else the domain without www", () => {
    expect(publisherOf({ title: "Home", domain: "www.example.test", url: "https://www.example.test/" })).toBe("example.test");
    expect(publisherOf({ title: null, domain: null, url: "https://www.example.test/x" })).toBe("example.test");
    expect(publisherOf({ title: `${"A very long title segment that keeps going past the limit"} | ${"x".repeat(50)}`, domain: "long.test", url: "https://long.test" })).toBe("long.test");
  });
  it("document year from the publication date only", () => {
    expect(documentYear("2022-09-20")).toBe(2022);
    expect(documentYear("2025-03-01T00:00:00.000Z")).toBe(2025);
    expect(documentYear(null)).toBeNull();
    expect(documentYear("not a date")).toBeNull();
  });
  it("question rows and research notes are notes", () => {
    expect(isResearchNote({ field: "question" })).toBe(true);
    expect(isResearchNote({ field: "product", kind: "research_note" })).toBe(true);
    expect(isResearchNote({ field: "product" })).toBe(false);
  });
});

/* ------------------------------------------------------------------ */

const src = (url: string, over: Partial<SourceView> = {}): SourceView => ({
  id: `src_${url}`,
  url,
  title: null,
  domain: null,
  provider: "claude",
  provenance: "live",
  publishedAt: null,
  retrievedAt: "2026-11-18T20:00:00Z",
  ...over,
});
let n = 0;
const row = (source: SourceView | null, quote: string | null, over: Partial<EvidenceView> = {}): EvidenceView => ({
  id: `ev_${++n}`,
  field: "product",
  claim: "Makes crackers",
  value: "crackers",
  status: "published",
  quote,
  observedAt: "2026-11-18T20:00:00Z",
  retrievedAt: null,
  provenance: "live",
  source,
  acceptance: "accepted",
  scope: "site",
  ...over,
});

describe("sourceIndex", () => {
  const packet = src("https://goed.example.gov/board/packet.pdf", { title: "Example State board packet — Example Crackers Inc", domain: "goed.example.gov", publishedAt: "2025-02-27" });
  const packetAgain = src("https://goed.example.gov/board/packet.pdf#page=4", { title: "Example State board packet — Example Crackers Inc", domain: "goed.example.gov", publishedAt: "2025-02-27" });
  const about = src("https://www.example-crackers.test/about/", { title: "About", domain: "example-crackers.test" });
  const menu = src("https://example-crackers.test/menu", { title: "Menu | Example Crackers", domain: "example-crackers.test" });

  const ev = [
    row(packet, "The company will expand its cracker plant.", { field: "process", value: "baking" }),
    row(packetAgain, "The company will expand its cracker plant.", { field: "product" }),
    row(packet, "New packaging lines are planned.", { field: "work_step", value: "case packing" }),
    row(about, "We bake crackers in small batches.", { field: "process", scope: "company" }),
    row(menu, "- [Snack Builder](https://example-crackers.test/snack)", { acceptance: "rejected" }),
    row(packet, null, { field: "question", claim: "Who owns the handoff to cases?", status: "hypothesis", value: "Who owns the handoff to cases?" }),
  ];

  it("one row per document; identical sources grouped; distinct quotes counted", () => {
    const idx = sourceIndex(ev);
    expect(idx.sources.map((s) => s.publisher)).toEqual(["Example State board packet", "example-crackers.test"]);
    const p = idx.sources[0];
    expect(p.excerptCount).toBe(2);
    expect(p.excerpts[0].rows).toHaveLength(2);
    expect(p.supports).toEqual(["Process", "Product", "Work step"]);
    expect(p.publishedAt).toBe("2025-02-27");
    expect(idx.sources[1].displayTitle).toBe("About page · example-crackers.test");
  });

  it("question rows land in researchNotes, never inside a source", () => {
    const idx = sourceIndex(ev);
    expect(idx.researchNotes.map((r) => r.field)).toEqual(["question"]);
    expect(idx.sources.flatMap((s) => s.excerpts.flatMap((x) => x.rows)).some((r) => r.field === "question")).toBe(false);
  });

  it("a source whose rows are all rejected goes to notUsed", () => {
    const idx = sourceIndex(ev);
    expect(idx.notUsed.map((s) => s.publisher)).toEqual(["Example Crackers"]);
    expect(idx.notUsed[0].allRejected).toBe(true);
  });

  it("maps every evidence id to the anchor of its excerpt group", () => {
    const idx = sourceIndex(ev);
    expect(idx.anchorOf.get(ev[0].id)).toBe(excerptAnchorId(ev[0].id));
    expect(idx.anchorOf.get(ev[1].id)).toBe(excerptAnchorId(ev[0].id));
    expect(idx.anchorOf.has(ev[5].id)).toBe(false);
  });

  it("front-page citations sort first", () => {
    const idx = sourceIndex(ev, { frontPageIds: new Set([ev[3].id]) });
    expect(idx.sources[0].publisher).toBe("example-crackers.test");
  });
});

describe("claimAttribution", () => {
  const dated = src("https://goed.example.gov/packet.pdf", { title: "Example State board packet — Co", domain: "goed.example.gov", publishedAt: "2025-02-27" });
  const undated = src("https://example.test/about", { title: "About | Harbor Roasters", domain: "example.test" });
  const a = row(dated, "Expansion approved.");
  const b = row(undated, "We roast coffee here.");
  const idx = sourceIndex([a, b]);

  it("Publisher · document year, focusing the excerpt", () => {
    const at = claimAttribution([a.id], idx);
    expect(at?.text).toBe("Example State board packet · 2025");
    expect(at?.anchor).toBe(excerptAnchorId(a.id));
    expect(at?.title).toContain("Published Feb 27, 2025");
    expect(at?.title).toContain("Retrieved Nov 18, 2026");
  });

  it(`an undated source reads "${UNDATED}"`, () => {
    const at = claimAttribution([b.id], idx);
    expect(at?.text).toBe(`Harbor Roasters · ${UNDATED}`);
    expect(at?.title).toContain("Page date unknown");
  });

  it("skips ids not in the index; null when none is", () => {
    expect(claimAttribution(["missing", b.id], idx)?.anchor).toBe(excerptAnchorId(b.id));
    expect(claimAttribution(["missing"], idx)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Pilot review fix 15: the publisher is the site part of the title, never the page part */
/* ------------------------------------------------------------------ */

describe("publisherOf: the site part of a page title, judged against the host", () => {
  const pub = (title: string | null, url: string, domain: string | null = null) => publisherOf({ title, domain, url });

  it('"Page — Site" names the site, not the page', () => {
    expect(pub("Our Factory — Cocoa Test Works", "https://cocoatest.example/pages/our-factory", "cocoatest.example")).toBe("Cocoa Test Works");
    expect(pub("Taproom Adventureland — Estuary Test Beer Co.", "https://www.estuarytestbeer.example/taproom")).toBe("Estuary Test Beer Co.");
  });

  it('"Page - Site" and "Page | Site" name the site too', () => {
    expect(pub("Our Story - Peerless Test Coffee", "https://www.peerlesstestcoffee.example/our-story/")).toBe("Peerless Test Coffee");
    expect(pub("Contact Courage - Courage Test Production, LLC", "https://couragetestproduction.example/contact-us/")).toBe("Courage Test Production, LLC");
    expect(pub("Production Capabilities - Courage Test Production, LLC", "https://couragetestproduction.example/production/")).toBe("Courage Test Production, LLC");
    expect(pub("Wholesale Ordering and Shipping FAQs – teatest.example", "https://teatest.example/pages/faqs")).toBe("teatest.example");
  });

  it('"Site — page" titles keep the site, whichever side it is on', () => {
    expect(pub("Harbor Test Breads — contact", "https://www.harbortestbread.example/contact")).toBe("Harbor Test Breads");
    expect(pub("Mariposa — documented webstore partner", "https://mariposa.example/pages/guarantee")).toBe("Mariposa");
  });

  it("one publisher name for one city's records, whatever the document title", () => {
    const url = "https://testville.records.example/LegislationDetail.aspx?ID=1";
    expect(pub("City of Testville — File #2022-0001 (Harbor Test Breads loan)", url)).toBe("City of Testville");
    expect(pub("Business Development Financial Assistance Agreement — City of Testville / Harbor Test Breads (Exhibit 1)", url)).toBe("City of Testville");
  });

  it("the board packet still reads as its packet, the company being its subject", () => {
    expect(pub("Test State GOED board packet — Granite Test Crackers, Inc. (tax abatement, expansion)", "https://goed.ts.gov/uploads/packet.pdf")).toBe("Test State GOED board packet");
    expect(pub("Test State board packet — Granite Test Crackers, Inc.", "https://goed.test.gov/packet.pdf")).toBe("Test State board packet");
  });

  it("neither side names the host: B6 keeps the segment before the dash, never the domain", () => {
    expect(pub("Testville Planning Commission — Acme Test Foods expansion", "https://records.example/agenda/12")).toBe("Testville Planning Commission");
    expect(pub("Harbor Test Bakery — Artisan bread in Oakland", "https://hb-oakland.example/")).toBe("Harbor Test Bakery");
  });

  it("no host to check: a page label is still never the publisher; else the B6 segment before the dash", () => {
    expect(pub("Our Factory — Cocoa Test Works", "")).toBe("Cocoa Test Works");
    expect(pub("Example State board packet — Example Crackers Inc", "")).toBe("Example State board packet");
  });

  it('the attribution reads "Publisher · year" with the site, never the page name', () => {
    const factory = src("https://cocoatest.example/pages/our-factory", { title: "Our Factory — Cocoa Test Works", domain: "cocoatest.example", publishedAt: "2021-09-30" });
    const taproom = src("https://www.estuarytestbeer.example/alameda", { title: "Taproom Adventureland — Estuary Test Beer Co.", domain: "estuarytestbeer.example" });
    const fit = row(factory, "Chocolate and confectionery are made here.");
    const address = row(taproom, "Visit our taproom at 1 Test Way.");
    const idx = sourceIndex([fit, address]);
    expect(claimAttribution([fit.id], idx)?.text).toBe("Cocoa Test Works · 2021");
    expect(claimAttribution([address.id], idx)?.text).toBe(`Estuary Test Beer Co. · ${UNDATED}`);
  });

  it("an \"Our Factory\" title on its own reads as a page of the domain", () => {
    const idx = sourceIndex([row(src("https://cocoatest.example/our-factory", { title: "Our Factory", domain: "cocoatest.example" }), "We make chocolate.")]);
    expect(idx.sources[0].displayTitle).toBe("Our Factory page · cocoatest.example");
    expect(idx.sources[0].publisher).toBe("cocoatest.example");
  });
});

/* ------------------------------------------------------------------ */
/* Pilot review fix 15, round 2: B6 holds whatever the host; the host only overrides it when it plainly says so */
/* ------------------------------------------------------------------ */

describe("publisherOf: the B6 board-packet rule does not depend on the host sharing a word with the packet", () => {
  const pub = (title: string | null, url: string, domain: string | null = null) => publisherOf({ title, domain, url });

  it('"X board packet — Company" gives "X board packet" on a host none of whose labels is in X', () => {
    // goed.nv.gov: the only site label is "goed", which none of these packet names contains.
    expect(pub("Test State board packet — Granite Test Crackers, Inc.", "https://goed.nv.gov/uploads/packet.pdf")).toBe("Test State board packet");
    expect(pub("State of Testland board packet — Granite Test Crackers, Inc.", "https://goed.nv.gov/uploads/packet.pdf")).toBe("State of Testland board packet");
    expect(pub("Board packet — Granite Test Crackers", "https://econdev.agency.gov/p.pdf")).toBe("Board packet");
    expect(publisherOf({ title: "Test State board packet — Granite Test Crackers, Inc.", domain: "goed.nv.gov", url: "https://goed.nv.gov/p.pdf" })).toBe("Test State board packet");
  });

  it("a subject whose name starts with the host label does not displace the packet", () => {
    expect(pub("Test State GOED board packet — GOED Test Partner Inc", "https://goed.nv.gov/p.pdf")).toBe("Test State GOED board packet");
  });

  it("hyphenated and city-of hosts are read: a page-first title still gives the site", () => {
    expect(pub("Testville Planning Commission — Acme Test Foods expansion", "https://testville-ca.gov/agenda")).toBe("Testville Planning Commission");
    expect(pub("Agenda — Testville Planning Commission", "https://testville-ca.gov/agenda")).toBe("Testville Planning Commission");
    expect(pub("City of Testville — Agenda", "https://cityoftestville.gov/agenda")).toBe("City of Testville");
    expect(pub("Agenda — City of Testville", "https://cityoftestville.gov/agenda")).toBe("City of Testville");
  });

  it("the host's own name beats a segment that only starts with it; corporate suffixes are ignored", () => {
    expect(pub("Acme Test Foods Hayward — Acme Test Foods Inc", "https://acmetestfoods.example/hayward")).toBe("Acme Test Foods Inc");
  });

  it("a section subdomain (investors., support., press.) never becomes the publisher", () => {
    expect(pub("Investors — Acme Test Co.", "https://investors.acmetest.example/")).toBe("Acme Test Co.");
    expect(pub("Support — Acme Test Co.", "https://support.acmetest.example/")).toBe("Acme Test Co.");
    expect(pub("Press — Acme Test Co.", "https://press.acmetest.example/")).toBe("Acme Test Co.");
  });

  it('a page label after " | " gives the side before it', () => {
    expect(pub("Harbor Test Roasters | Our story", "https://harbortestroasters.example/story")).toBe("Harbor Test Roasters");
  });

  it("the read path: the board packet's claim reads \"X board packet · year\" on a host that shares no word with it", () => {
    const packet = src("https://goed.nv.gov/uploads/packet.pdf", { title: "Test State board packet — Granite Test Crackers, Inc. (tax abatement)", publishedAt: "2025-08-01" });
    const claim = row(packet, "The company will expand its plant.");
    expect(claimAttribution([claim.id], sourceIndex([claim]))?.text).toBe("Test State board packet · 2025");
  });
});

/* ------------------------------------------------------------------ */
/* Pilot review fix 15, round 3: a score tie on the company's own domain gives the site of "Page — Site" */
/* ------------------------------------------------------------------ */

describe("publisherOf: a tie between the page and the site side", () => {
  const pub = (title: string | null, url: string, domain: string | null = null) => publisherOf({ title, domain, url });

  it('"<Page label> — <Company name>" on the company\'s own domain gives the company, though both start with its name', () => {
    expect(pub("Acme Factory Tours — Acme Chocolate", "https://acme.com/tours")).toBe("Acme Chocolate");
    expect(pub("Acme Foods Wholesale — Acme Foods & Tea", "https://www.acmefoods.com/wholesale")).toBe("Acme Foods & Tea");
    expect(pub("Acme Factory Tours — Acme Chocolate", "", "acme.com")).toBe("Acme Chocolate");
    // Both sides are the host's name: still the later one.
    expect(pub("Acme — Acme Foods", "https://acmefoods.com/")).toBe("Acme Foods");
    // A section subdomain or a country domain is still the company's own.
    expect(pub("Acme Factory Tours — Acme Chocolate", "https://investors.acme.com/tours")).toBe("Acme Chocolate");
    expect(pub("Acme Factory Tours — Acme Chocolate", "https://acme.co.uk/tours")).toBe("Acme Chocolate");
    // The same tie with " | " already gave the later side.
    expect(pub("Acme Factory Tours | Acme Chocolate", "https://acme.com/tours")).toBe("Acme Chocolate");
  });

  it("a site side that comes first, or names the host more plainly, is unchanged", () => {
    expect(pub("Acme Foods — Wholesale", "https://acmefoods.com/wholesale")).toBe("Acme Foods");
    expect(pub("Acme Foods — Acme Foods Factory Tours", "https://acmefoods.com/tours")).toBe("Acme Foods");
    expect(pub("Acme Foods Factory Tours — Acme Foods", "https://acmefoods.com/tours")).toBe("Acme Foods");
  });

  it("a tie off the company's own domain keeps the B6 segment: an agency, a city or a platform publishes about the company", () => {
    // The packet's host is an agency subdomain; "Example" is only its parent domain.
    expect(pub("Example State board packet — Example Crackers Inc", "https://goed.example.gov/p.pdf")).toBe("Example State board packet");
    // A government domain is never a company's own, even when the company carries the city's name.
    expect(pub("Springfield Planning Commission agenda — Springfield Breads Inc", "https://cityofspringfield.gov/agenda")).toBe("Springfield Planning Commission agenda");
    expect(pub("Springfield Planning Commission agenda — Springfield Breads Inc", "https://springfield-il.gov/agenda")).toBe("Springfield Planning Commission agenda");
    expect(pub("Springfield Planning Commission agenda — Springfield Breads Inc", "https://springfield.gov.uk/agenda")).toBe("Springfield Planning Commission agenda");
    // A city's records on a hosting platform.
    expect(pub("Springfield Planning Board agenda — Springfield Breads Inc", "https://springfield.legistar.com/x")).toBe("Springfield Planning Board agenda");
  });

  it("a tie on one shared word keeps the B6 segment", () => {
    expect(pub("Board packet of Acme — Report on Acme", "https://acme.com/p.pdf")).toBe("Board packet of Acme");
  });

  it('the attribution reads "<site> · year" for a tied title', () => {
    const tours = src("https://acme.com/tours", { title: "Acme Factory Tours — Acme Chocolate", domain: "acme.com", publishedAt: "2021-09-30" });
    const claim = row(tours, "Every bar is wrapped by hand.");
    expect(claimAttribution([claim.id], sourceIndex([claim]))?.text).toBe("Acme Chocolate · 2021");
  });
});

/* ------------------------------------------------------------------ */
/* UI-BRIEF (wave 1, UB5/UB6): retrievals, repeated excerpts, generic titles */
/* ------------------------------------------------------------------ */

describe("source index: what UB5 and UB6 read", () => {
  const page = src("https://harbor.example.test/contact", { title: "Contact — Harbor Bakery", domain: "harbor.example.test", provenance: "saved", retrievedAt: "2026-07-31T17:00:00Z" });
  const saved = row(page, "We bake bread in Alameda.", { provenance: "saved" });
  const reread = row(page, "We  bake bread in   alameda.", { provenance: "live", retrievedAt: "2026-11-19T17:00:00Z" });
  const idx = sourceIndex([saved, reread]);

  it("the same excerpt saved by two runs (spacing or case aside) is one excerpt with both rows", () => {
    expect(idx.sources).toHaveLength(1);
    expect(idx.sources[0].excerptCount).toBe(1);
    expect(idx.sources[0].excerpts[0].rows.map((r) => r.id)).toEqual([saved.id, reread.id]);
    expect(idx.anchorOf.get(reread.id)).toBe(excerptAnchorId(saved.id));
  });

  it("retrievals: each row's own read (a live re-read) else the source's, oldest first, with its provenance", () => {
    expect(idx.sources[0].retrievals).toEqual([
      { at: "2026-07-31T17:00:00Z", provenance: "saved" },
      { at: "2026-11-19T17:00:00Z", provenance: "live" },
    ]);
  });

  it("the attribution's title carries the newest read; a generic page title before the dash is not the publisher", () => {
    const at = claimAttribution([saved.id], idx);
    expect(at?.text).toBe(`Harbor Bakery · ${UNDATED}`);
    expect(at?.title).toBe("Contact — Harbor Bakery · Page date unknown · Retrieved Nov 19, 2026");
    expect(publisherOf({ title: "FAQ — Harbor Bakery", domain: "harbor.example.test", url: "https://harbor.example.test/faq" })).toBe("Harbor Bakery");
    // A specific title before the dash is still the publisher (the board-packet case above).
    expect(publisherOf({ title: "Example State board packet — Example Crackers Inc", domain: "goed.example.gov", url: "https://goed.example.gov/p.pdf" })).toBe("Example State board packet");
  });
});
