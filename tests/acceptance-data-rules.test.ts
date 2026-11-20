/**
 * Regression tests for the review-rule fixes made while building the data acceptance suite (spec §6.2), each with its
 * positive control. Pure rules where possible; stored-record cases on temp databases (never ./data).
 *
 *  - identity: a list page's own "<Category> in <City>, <ST>" heading is never the suggested business name; a job
 *    board posting is held as a job-posting address (not called a directory); a page titled
 *    "<Business> … | <Publisher>" on the publisher's site is not the publisher's own site.
 *  - evidence: a parenthetical aside does not turn a listing name into a statement.
 *  - duplicates: an ambiguous record is noted once per site; the record with its own domain is the one kept eligible;
 *    a rep's link of an unknown record to a site never holds a distinct co-located business.
 *  - content: a row held because its site is held says why first; removed rows never repeat the facility's reasons.
 *  - revalidate: a rep's "Use this name" converges in one run (the evidence pass sees the new name).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { classifyIdentity, otherBusinessAtAddress, pageIdentity, suggestedNameFrom, type IdentityInput } from "@/lib/review/identity";
import { judgeEvidence } from "@/lib/review/evidence";
import { recordReviewDecision } from "@/lib/review/decisions";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { addEvidence, setFacilityTag } from "@/lib/repo";
import { getSavedSearchView } from "@/lib/research/discovery";
import { facilityRow, links, reviewDb, seedSite } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");

function input(over: Partial<IdentityInput>): IdentityInput {
  return {
    name: "Example — Oakland site",
    city: "Oakland",
    addressLine: "100 Test St",
    hasPoint: false,
    provenance: "live",
    website: null,
    operatorOrgId: "org_x",
    operatorName: null,
    repConfirmed: false,
    curated: false,
    primary: null,
    otherSources: [],
    primaryQuotes: [],
    allQuotes: [],
    orgs: [],
    ...over,
  };
}

describe("identity rules", () => {
  it("never suggests a list page's own '<Category> in <City>, <ST>' heading; suggests the business printed on it", () => {
    expect(suggestedNameFrom(["# Wholesale Bakeries in Oakland, CA", "Fortune Test Factory", "221 Test 7th St Oakland, CA 94607"])).toBe("Fortune Test Factory");
    expect(suggestedNameFrom(["Bakeries near Berkeley, CA"])).toBeNull();
    // Positive control: a business whose name contains "in" is still offered.
    expect(suggestedNameFrom(["Sunrise in Oakland Bakery"])).toBe("Sunrise in Oakland Bakery");
  });

  it("holds an address from a job-board posting as a job-posting address (not a 'directory')", () => {
    const v = classifyIdentity(
      input({
        name: "Test Pantry — Camp Hill site",
        primary: { title: "Test Pantry is hiring a Distribution Specialist", url: "https://jobs.jobvite.com/testpantry/job/abc123", domain: "jobs.jobvite.com" },
        primaryQuotes: ["Location: 480 Test Terminal St, Camp Hill, PA 17011"],
      }),
    );
    expect(v.status).toBe("needs_review");
    expect(v.reasons[0]).toMatchObject({ code: "job_posting_address" });
    expect(v.reasons[0].text).toMatch(/job posting on jobs\.jobvite\.com/);
    // A list title on a job board is still a list.
    const list = classifyIdentity(input({ primary: { title: "Top 10 Warehouse Jobs Near Me", url: "https://www.indeed.com/q-warehouse-jobs.html", domain: "indeed.com" } }));
    expect(list.reasons[0].code).toBe("directory_or_map_page");
  });

  it("a page titled '<Business> … | <Publisher>' on the publisher's site is about the business, not the publisher", () => {
    const quote = "Dellwood Test Studio makes chocolate bars at its new studio at 820 Test Gilman St, Berkeley, CA 94710.";
    expect(otherBusinessAtAddress("Dellwood Test Studio opens on Gilman | East Bay Test News", "East Bay Test News", "820 Test Gilman St", [quote], "Berkeley")).toBe("Dellwood Test Studio");
    const v = classifyIdentity(
      input({
        name: "East Bay Test News — Berkeley site",
        city: "Berkeley",
        addressLine: "820 Test Gilman St",
        website: "https://eastbaytestnews.example/",
        primary: { title: "Dellwood Test Studio opens on Gilman | East Bay Test News", url: "https://eastbaytestnews.example/2026/dellwood", domain: "eastbaytestnews.example" },
        primaryQuotes: [quote],
        allQuotes: [quote],
      }),
    );
    expect(v).toMatchObject({ status: "needs_review", basis: "unresolved", suggestedName: "Dellwood Test Studio", publisherDomain: "eastbaytestnews.example" });
    expect(v.reasons[0].code).toBe("publisher_page");
    // Positive controls: the business's own pages keep their own-site identity.
    const controls = [
      { title: "Contact Us – Harbor Test Bakery", name: "Harbor Test Bakery", domain: "harbortestbakery.example", street: "500 Test Water St", quote: "Harbor Test Bakery, 500 Test Water St, Oakland, CA 94607" },
      {
        title: "Production Capabilities - Courage Test Production, LLC",
        name: "Courage Test Production, LLC",
        domain: "couragetestproduction.example",
        street: "2475 Test Courage Dr",
        quote: "Courage Test Production, LLC 2475 Test Courage Dr, Fairfield, CA 94533",
      },
      { title: "Our Factory — Cocoa Test Works", name: "Cocoa Test Works", domain: "cocoatestworks.example", street: "100 Test St", quote: "Visit us at 100 Test St, Oakland" },
    ];
    for (const c of controls) {
      const own = classifyIdentity(
        input({
          name: `${c.name} — Oakland site`,
          addressLine: c.street,
          website: `https://${c.domain}/`,
          primary: { title: c.title, url: `https://${c.domain}/contact`, domain: c.domain },
          primaryQuotes: [c.quote],
        }),
      );
      expect(own, c.title).toMatchObject({ status: "eligible", basis: "own_site" });
    }
  });
});

describe("identity before upsert (pageIdentity)", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("a publisher's article never makes the publisher the site's operator; the business's own page stays named", () => {
    const article = {
      title: "Dellwood Test Studio opens on Gilman | East Bay Test News",
      url: "https://eastbaytestnews.example/2026/dellwood",
      domain: "eastbaytestnews.example",
      text: "# Dellwood Test Studio opens on Gilman\nDellwood Test Studio makes chocolate bars at its new studio at 820 Test Gilman St, Berkeley, CA 94710.",
    };
    expect(pageIdentity(db, article, "East Bay Test News")).toMatchObject({ kind: "directory", orgId: null });
    const own = {
      title: "Production Capabilities - Courage Test Production, LLC",
      url: "https://couragetestproduction.example/production",
      domain: "couragetestproduction.example",
      text: "# Production Capabilities\nCourage Test Production, LLC makes sausages.\nCourage Test Production, LLC 2475 Test Courage Dr, Fairfield, CA 94533",
    };
    expect(pageIdentity(db, own, "Courage Test Production, LLC")).toMatchObject({ kind: "named", name: "Courage Test Production, LLC" });
  });
});

describe("evidence rules", () => {
  it("a listing name with a parenthetical aside is a heading (weak), not an affirmative statement", () => {
    const j = (quote: string) =>
      judgeEvidence({ field: "product", value: "bread", quote, status: "published", provenance: "live", subjectType: "facility", sourceDomain: "www.yellowpages.com" }, { ownDomains: [] });
    expect(j("Example Wholesale Bread (Fixture listing)")).toMatchObject({ acceptance: "weak", reason: "Heading or product name only" });
    expect(j("Acme Test Bread (Oakland)").acceptance).toBe("weak");
    // Positive control: a sentence with a parenthetical stays affirmative.
    expect(j("We bake bread (sourdough and rye) every night at this bakery.").acceptance).toBe("accepted");
  });
});

describe("stored records", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  function cocoaBlock() {
    const curated = seedSite(db, {
      name: "Cocoa Test Works — Berkeley factory",
      org: { name: "Cocoa Test Works", domain: "cocoatest.example" },
      address: "3100 Test Pablo Avenue, Suite 170",
      city: "Berkeley",
      zip: "94702",
      provenance: "saved",
      savedEvidence: true,
      source: { url: "https://cocoatest.example/pages/our-factory", title: "Our Factory — Cocoa Test Works" },
    });
    const pageLabel = seedSite(db, {
      name: "Connect — Berkeley site",
      org: { name: "Connect" },
      address: "3100 Test Pablo Avenue",
      city: "Berkeley",
      zip: "94702",
      source: { url: "https://cocoatest.example/pages/connect", title: "Connect" },
    });
    const tenant = seedSite(db, {
      name: "Ashby Test Crackers — Berkeley site",
      org: { name: "Ashby Test Crackers", domain: "ashbytest.example" },
      address: "3100 Test Pablo Avenue, Suite 120",
      city: "Berkeley",
      zip: "94702",
      website: "https://ashbytest.example/",
      source: { url: "https://ashbytest.example/bakery", title: "Ashby Test Crackers — bakery" },
    });
    // An unknown operator printed at the same address by a news page, with MORE evidence rows than the tenant.
    const unknown = seedSite(db, {
      name: "Westbrae Test Kitchen — Berkeley site",
      org: { name: "Westbrae Test Kitchen" },
      address: "3100 Test Pablo Avenue, Unit 3",
      city: "Berkeley",
      zip: "94702",
      source: { url: "https://news.example/2026/westbrae", title: "Westbrae Test Kitchen" },
      addressQuote: "Westbrae Test Kitchen opened at 3100 Test Pablo Avenue, Unit 3.",
      quotes: [
        { field: "product", value: "chocolate", quote: "Westbrae Test Kitchen makes chocolate truffles." },
        { field: "product", value: "confectionery", quote: "Westbrae Test Kitchen makes confections by hand." },
        { field: "work_step", value: "hand packing", quote: "Truffles are packed by hand into gift boxes." },
        { field: "pack_format", value: "gift boxes", quote: "Truffles are packed by hand into gift boxes." },
      ],
    });
    return { curated, pageLabel, tenant, unknown };
  }

  it("an ambiguous record is noted once per site, and the business with its own domain stays eligible", () => {
    const { curated, pageLabel, tenant, unknown } = cocoaBlock();
    revalidateWorkspace(db, NOW);
    expect(facilityRow(db, pageLabel.facilityId).review_status).toBe("linked");
    expect(facilityRow(db, unknown.facilityId).review_status).toBe("needs_review");
    expect(facilityRow(db, tenant.facilityId).review_status).toBe("eligible");
    const possible = links(db).filter((l) => l.relation === "possible_duplicate");
    expect(possible.map((l) => [l.facility_id, l.canonical_facility_id]).sort()).toEqual(
      [
        [unknown.facilityId, curated.facilityId],
        [unknown.facilityId, tenant.facilityId],
      ].sort(),
    );
    const reasons = JSON.parse(String(facilityRow(db, unknown.facilityId).review_reasons_json)) as { code: string }[];
    expect(reasons.filter((r) => r.code === "possible_duplicate")).toHaveLength(2);
    expect(revalidateWorkspace(db, NOW).total).toBe(0);
  });

  it("a rep linking the unknown record to the site never holds the distinct co-located business", () => {
    const { curated, tenant, unknown } = cocoaBlock();
    revalidateWorkspace(db, NOW);
    recordReviewDecision(db, { subjectType: "facility_link", subjectKey: `${unknown.facilityId}|${curated.facilityId}`, decision: "link" }, NOW);
    expect(facilityRow(db, unknown.facilityId).review_status).toBe("linked");
    expect(facilityRow(db, tenant.facilityId)).toMatchObject({ review_status: "eligible", review_reasons_json: "[]" });
    expect(links(db).filter((l) => l.facility_id === tenant.facilityId)).toEqual([]);
    expect(revalidateWorkspace(db, NOW).total).toBe(0);
  });

  it("a held site's row says why it is held; a removed row never repeats the facility's own reasons", () => {
    const dir = seedSite(db, {
      name: "Top 10 Test Bakeries Near Me — Oakland site",
      org: { name: "Top 10 Test Bakeries Near Me" },
      address: "221 Test 7th St",
      source: { url: "https://www.yelp.com/search?find_desc=bakeries", title: "Top 10 Test Bakeries Near Me" },
      quotes: [{ field: "product", value: "crackers", quote: "Our bakery bakes crackers every morning at this site." }],
    });
    const ev = db.prepare(`SELECT id FROM evidence WHERE subject_id = ? AND field = 'product'`).get(dir.facilityId) as { id: string };
    setFacilityTag(db, dir.facilityId, "product", "crackers", "published", ev.id);
    const ts = NOW.toISOString();
    const criteria = { productTerms: ["crackers"], workSteps: [], facilityTypes: ["production_plant"], description: "", excludeOrgIds: [], excludeNames: [], excludeDomains: [], derivedFrom: { briefId: null, facts: [] } };
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, created_at, updated_at)
       VALUES ('ss_rules', 'Crackers', 'crackers', 'plain', ?, 'succeeded', 'live', 1, ?, ?)`,
    ).run(JSON.stringify(criteria), ts, ts);
    db.prepare(
      `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
       VALUES ('sr_rules', 'ss_rules', ?, 1, 'company_peer', 'Top 10 Test Bakeries Near Me makes crackers.', 'live', ?)`,
    ).run(dir.facilityId, ts);
    revalidateWorkspace(db, NOW);
    const held = getSavedSearchView(db, "ss_rules")!.results[0];
    expect(held.reviewStatus).toBe("needs_review");
    expect(held.matchReason).toMatch(/^Needs review — Identity unresolved: "Top 10 Test Bakeries Near Me" \(yelp\.com\)/);
    // Now the only evidence is negated: the row is removed, the facility is still held — each reason listed once.
    db.prepare(`UPDATE evidence SET quote = 'We do not bake crackers at this site.' WHERE id = ?`).run(ev.id);
    revalidateWorkspace(db, NOW);
    const removed = getSavedSearchView(db, "ss_rules")!.results[0];
    expect(removed.reviewStatus).toBe("unsupported");
    expect(removed.matchReason).toMatch(/^Removed by validation: .+ The facility is also held for review: identity unresolved/);
    const texts = (removed.reviewReasons ?? []).map((r) => r.text);
    expect(new Set(texts).size).toBe(texts.length);
    expect(texts.filter((t) => /Identity unresolved/.test(t))).toHaveLength(1);
  });

  it("a rep's 'Use this name' converges in one run: the evidence pass already treats the new name as a business name", () => {
    const dir = seedSite(db, {
      name: "Best 20 Test Bakeries in Testville, CA with Reviews — Oakland site",
      org: { name: "Best 20 Test Bakeries in Testville, CA with Reviews" },
      address: "221 Test 7th St",
      source: { url: "https://www.yellowpages.com/testville-ca/bakeries", title: "Best 20 Test Bakeries in Testville, CA with Reviews" },
    });
    const ev = addEvidence(db, {
      subjectType: "facility",
      subjectId: dir.facilityId,
      field: "product",
      claim: "cookies",
      value: "cookies",
      status: "published",
      quote: "Fortune Test Cookie Works",
      observedAt: "2026-11-19",
      provenance: "live",
      runId: "run_test",
    });
    revalidateWorkspace(db, NOW);
    expect(db.prepare(`SELECT acceptance_reason FROM evidence WHERE id = ?`).get(ev)).toEqual({ acceptance_reason: "Heading or product name only" });
    recordReviewDecision(db, { subjectType: "facility", subjectKey: dir.facilityId, decision: "rename", value: { name: "Fortune Test Cookie Works" } }, NOW);
    // The scoped decision run already judged the quote with the rep's name: it is a business name, not a product claim.
    expect(db.prepare(`SELECT acceptance, acceptance_reason FROM evidence WHERE id = ?`).get(ev)).toEqual({ acceptance: "weak", acceptance_reason: "The word appears only in a business or brand name" });
    expect(revalidateWorkspace(db, NOW).total).toBe(0);
  });
});
