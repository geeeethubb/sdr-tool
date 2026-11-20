/**
 * Facility identity rules I0–I9 (U1 §2.1). Every exclusion rule has a positive control. Names are invented test data
 * (fixture shapes of the observed defects); no rule names a company.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import {
  classifyIdentity,
  evaluateIdentities,
  nameFromPageText,
  pageIdentity,
  runIdentityPass,
  stripMarkdown,
  suggestedNameFrom,
  type IdentityInput,
} from "@/lib/review/identity";
import { upsertOrganization } from "@/lib/repo";
import { facilityCard } from "@/lib/read";
import { facilityRow, reviewDb, seedSite } from "./helpers/review";

function input(over: Partial<IdentityInput>): IdentityInput {
  return {
    name: "Harbor Crisp Bakery — Oakland site",
    city: "Oakland",
    addressLine: "100 Embarcadero Test Way",
    hasPoint: false,
    provenance: "live",
    website: null,
    operatorOrgId: "org_op",
    operatorName: "Harbor Crisp Bakery",
    repConfirmed: false,
    curated: false,
    primary: { title: "Harbor Crisp Bakery | Oakland cracker bakery", url: "https://harborcrisp.example/about", domain: "harborcrisp.example" },
    otherSources: [],
    primaryQuotes: ["Harbor Crisp Bakery, 100 Embarcadero Test Way, Oakland, CA 94607"],
    allQuotes: ["Harbor Crisp Bakery, 100 Embarcadero Test Way, Oakland, CA 94607"],
    orgs: [],
    decision: null,
    ...over,
  };
}

describe("identity rules (pure)", () => {
  it("I2: a directory list page never names a facility; a single-business listing on the same platform does (positive control)", () => {
    const list = classifyIdentity(
      input({
        name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site",
        operatorName: null,
        operatorOrgId: null,
        primary: { title: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews", url: "https://www.yellowpages.com/oakland-ca/wholesale-bakeries", domain: "yellowpages.com" },
        primaryQuotes: ["221 7th St Oakland, CA 94607", "in Business (510) 555-0199", "Fortune Cookie Factory"],
      }),
    );
    expect(list.status).toBe("needs_review");
    expect(list.reasons[0].code).toBe("directory_or_map_page");
    expect(list.reasons[0].text).toMatch(/directory or list page, not one business/);
    // A Title-Case business printed on the page is offered, never applied.
    expect(list.suggestedName).toBe("Fortune Cookie Factory");
    expect(list.resolvedName).toBeNull();

    const single = classifyIdentity(
      input({
        name: "Somerset Snack Company — Berkeley site",
        primary: { title: "Somerset Snack Company - Berkeley, CA 94710", url: "https://www.yellowpages.com/berkeley-ca/mip/somerset-snack-company-184181", domain: "yellowpages.com" },
      }),
    );
    expect(single).toMatchObject({ status: "eligible", basis: "single_listing", reasons: [] });
  });

  it("I2: a port's interactive map page is held for review", () => {
    const map = classifyIdentity(
      input({
        name: "Interactive Properties Map — Oakland site",
        primary: { title: "Interactive Properties Map", url: "https://port.example/about/interactive-properties-map", domain: "port.example" },
      }),
    );
    expect(map.status).toBe("needs_review");
    expect(map.reasons[0].text).toMatch(/is a map page/);
  });

  it("I3: an address on a returns / policy page is held; the same address on the company's contact page is not (positive control)", () => {
    const policy = classifyIdentity(
      input({ primary: { title: "Satisfaction Guarantee – Harbor Crisp Bakery", url: "https://harborcrisp.example/pages/satisfaction-guarantee", domain: "harborcrisp.example" } }),
    );
    expect(policy.status).toBe("needs_review");
    expect(policy.reasons.map((r) => r.code)).toContain("returns_or_policy_address");
    const contact = classifyIdentity(input({ primary: { title: "Contact – Harbor Crisp Bakery", url: "https://harborcrisp.example/pages/contact", domain: "harborcrisp.example" } }));
    expect(contact).toMatchObject({ status: "eligible", basis: "own_site" });
    // A 3PL's own shipping-services page is not a policy page.
    const services = classifyIdentity(input({ primary: { title: "Harbor Crisp Bakery", url: "https://harborcrisp.example/shipping-and-fulfillment-services", domain: "harborcrisp.example" } }));
    expect(services.status).toBe("eligible");
  });

  it("I4: an address from a social event post is held; a company page on the same network is a single listing (positive control)", () => {
    const post = classifyIdentity(
      input({
        primary: { title: "Harbor Crisp Bakery on LinkedIn: Join us Friday", url: "https://www.linkedin.com/posts/harborcrisp_activity-7212345678", domain: "linkedin.com" },
        primaryQuotes: ["2575 Test Drive … 11am-2pm Free hot dogs, first come first served"],
      }),
    );
    expect(post.status).toBe("needs_review");
    expect(post.reasons.map((r) => r.code)).toContain("event_or_post_address");
    const page = classifyIdentity(
      input({ primary: { title: "Harbor Crisp Bakery | LinkedIn", url: "https://www.linkedin.com/company/harbor-crisp-bakery", domain: "linkedin.com" }, primaryQuotes: ["100 Embarcadero Test Way"] }),
    );
    expect(page).toMatchObject({ status: "eligible", basis: "single_listing" });
  });

  it("I5: another source for the address naming a different employer holds the record; one naming the operator does not", () => {
    const orgs = [
      { id: "org_op", name: "Harbor Crisp Bakery", domain: "harborcrisp.example" },
      { id: "org_other", name: "Bayside Logistics Group", domain: "baysidelogistics.example" },
    ];
    const conflict = classifyIdentity(input({ orgs, otherSources: [{ title: "Warehouse Associate - Bayside Logistics Group", url: "https://jobs.example/x", domain: "jobs.example" }] }));
    expect(conflict.status).toBe("needs_review");
    expect(conflict.reasons[0]).toMatchObject({ code: "operator_conflict" });
    expect(conflict.reasons[0].text).toMatch(/names Bayside Logistics Group, not Harbor Crisp Bakery/);
    const same = classifyIdentity(input({ orgs, otherSources: [{ title: "Harbor Crisp Bakery hiring - Bayside Logistics Group partner", url: "https://jobs.example/y", domain: "jobs.example" }] }));
    expect(same.status).toBe("eligible");
  });

  it("I7: the page's own site names the business (positive control); a bare lowercase domain label is not a name", () => {
    expect(classifyIdentity(input({}))).toMatchObject({ status: "eligible", basis: "own_site" });
    const label = classifyIdentity(
      input({
        name: "harborsalumi — Berkeley site",
        primary: { title: "CONTACT US", url: "https://harborsalumi.example/contact", domain: "harborsalumi.example" },
        primaryQuotes: ["Harbor Salumi 1311 Test Street Berkeley, CA 94710 510.555.0100"],
        allQuotes: ["Harbor Salumi 1311 Test Street Berkeley, CA 94710 510.555.0100", "- [Dry-Aged Salami](https://harborsalumi.example/salami)"],
      }),
    );
    // I8-ii: the name printed on the page whose compact form equals the domain label.
    expect(label).toMatchObject({ status: "eligible", basis: "page_text", resolvedName: "Harbor Salumi" });
  });

  it("I8-i: a generic page title resolves to the organization that owns the domain", () => {
    const v = classifyIdentity(
      input({
        name: "Connect — Berkeley site",
        operatorOrgId: "org_connect",
        operatorName: "Connect",
        primary: { title: "Connect", url: "https://cocoaworks.example/pages/connect", domain: "cocoaworks.example" },
        orgs: [
          { id: "org_connect", name: "Connect", domain: null },
          { id: "org_cocoa", name: "Cocoa Works Chocolate", domain: "cocoaworks.example" },
        ],
      }),
    );
    expect(v).toMatchObject({ status: "eligible", basis: "domain_org", resolvedName: "Cocoa Works Chocolate", resolvedOperatorOrgId: "org_cocoa" });
  });

  it("I8-ii: a tagline title resolves to a name printed on the page; without one it is held", () => {
    const quotes = ["Kiri tofu is made fresh in Oakland.", "At Kiri we press every block by hand.", "our tofu has more protein than others"];
    const tag = classifyIdentity(
      input({
        name: "The Tofu Everyone Raves About — Oakland site",
        primary: { title: "Our Story — The Tofu Everyone Raves About", url: "https://kirifoods.example/our-story", domain: "kirifoods.example" },
        primaryQuotes: quotes,
        allQuotes: quotes,
      }),
    );
    expect(tag).toMatchObject({ status: "eligible", basis: "page_text", resolvedName: "Kiri" });
    const unresolved = classifyIdentity(
      input({
        name: "The Tofu Everyone Raves About — Oakland site",
        primary: { title: "The Tofu Everyone Raves About", url: "https://kirifoods.example/", domain: "kirifoods.example" },
        primaryQuotes: ["500 Test St, Oakland"],
        allQuotes: ["500 Test St, Oakland"],
      }),
    );
    expect(unresolved.status).toBe("needs_review");
    expect(unresolved.reasons[0].code).toBe("tagline_title");
  });

  it("I9: a third-party article that prints the business with its address is eligible; an unnamed one is held", () => {
    const named = classifyIdentity(
      input({
        name: "Acme Snacks — Oakland site",
        primary: { title: "About Us – Acme Snacks", url: "https://news.example/2026/acme", domain: "news.example" },
        primaryQuotes: ["Acme Snacks opened its bakery at 100 Embarcadero Test Way in Oakland."],
      }),
    );
    expect(named).toMatchObject({ status: "eligible", basis: "named_with_address" });
    const not = classifyIdentity(
      input({ name: "Acme Snacks — Oakland site", primary: { title: "Acme Snacks", url: "https://news.example/2026/x", domain: "news.example" }, primaryQuotes: ["100 Embarcadero Test Way"] }),
    );
    expect(not.status).toBe("needs_review");
    expect(not.reasons[0].code).toBe("unresolved_identity");
  });

  it("I0 / I1: rep- and call-confirmed sites stay eligible; a curated record without a street address is unverified", () => {
    const listPage = { title: "Best 10 Bakeries near me", url: "https://www.yelp.com/search?x", domain: "yelp.com" };
    expect(classifyIdentity(input({ repConfirmed: true, primary: listPage }))).toMatchObject({ status: "eligible", basis: "rep_confirmed" });
    expect(classifyIdentity(input({ curated: true, primary: listPage }))).toMatchObject({ status: "eligible", basis: "curated" });
    const noStreet = classifyIdentity(input({ curated: true, addressLine: null }));
    expect(noStreet.status).toBe("needs_review");
    expect(noStreet.reasons[0].code).toBe("site_unverified");
  });

  it("rep decisions win: reject holds, rename and confirm resolve", () => {
    const listPage = { title: "Best 30 Bakeries with Reviews", url: "https://www.yellowpages.com/oakland-ca/bakeries", domain: "yellowpages.com" };
    expect(classifyIdentity(input({ decision: { kind: "reject" } }))).toMatchObject({ status: "needs_review", reasons: [{ code: "rep_rejected" }] });
    expect(classifyIdentity(input({ primary: listPage, decision: { kind: "rename", name: "Fortune Cookie Factory" } }))).toMatchObject({
      status: "eligible",
      basis: "rep_confirmed",
      resolvedName: "Fortune Cookie Factory",
    });
    expect(classifyIdentity(input({ primary: listPage, decision: { kind: "confirm" } }))).toMatchObject({ status: "eligible", basis: "rep_confirmed" });
  });
});

describe("text helpers", () => {
  it("strips markdown link targets and list markers but keeps link text", () => {
    expect(stripMarkdown("- [Snack Generator](https://x.example/pages/snack-generator)")).toBe("Snack Generator");
    expect(stripMarkdown("## Experts in shipping")).toBe("Experts in shipping");
  });
  it("finds a page-printed name only when it matches the domain label", () => {
    expect(nameFromPageText(["Visit Kiri at the market", "Kiri tofu"], "kirifoods.example")).toBe("Kiri");
    expect(nameFromPageText(["Visit Kiri at the market"], "kirifoods.example")).toBeNull(); // a prefix needs two mentions
    expect(nameFromPageText(["Harbor Salumi 1311 Test Street"], "harborsalumi.example")).toBe("Harbor Salumi");
    expect(nameFromPageText(["Nothing here matches"], "kirifoods.example")).toBeNull();
  });
  it("suggests only short Title-Case names without digits", () => {
    expect(suggestedNameFrom(["221 7th St Oakland", "in Business (510) 555-0199", "Fortune Cookie Factory"])).toBe("Fortune Cookie Factory");
    expect(suggestedNameFrom(["We bake cookies every day in our Oakland plant"])).toBeNull();
  });
});

describe("identity on stored records", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("writes basis, display and suggested names; never changes facilities.name; a second pass is a no-op", () => {
    const owner = upsertOrganization(db, { name: "Cocoa Works Chocolate", domain: "cocoaworks.example", provenance: "saved" });
    const connect = seedSite(db, {
      name: "Connect — Berkeley site",
      org: { name: "Connect" },
      address: "3100 Test Pablo Avenue",
      city: "Berkeley",
      zip: "94702",
      source: { url: "https://cocoaworks.example/pages/connect", title: "Connect" },
    });
    const dir = seedSite(db, {
      name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site",
      address: "221 7th St",
      source: { url: "https://www.yellowpages.com/oakland-ca/wholesale-bakeries", title: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews" },
      quotes: [{ field: "facility_type", value: "production_plant", quote: "Fortune Cookie Factory" }],
    });
    const plain = seedSite(db, {
      name: "Harbor Crisp Bakery — Oakland site",
      org: { name: "Harbor Crisp Bakery", domain: "harborcrisp.example" },
      source: { url: "https://harborcrisp.example/about", title: "Harbor Crisp Bakery | About" },
    });
    const first = runIdentityPass(db);
    expect(first.changed).toBe(3);
    expect(facilityRow(db, connect.facilityId)).toMatchObject({ name: "Connect — Berkeley site", display_name: "Cocoa Works Chocolate — Berkeley site", identity_basis: "domain_org" });
    expect(first.identities.get(connect.facilityId)?.resolvedOperatorOrgId).toBe(owner);
    expect(first.identities.get(connect.facilityId)?.ownDomains).toContain("cocoaworks.example");
    expect(facilityRow(db, dir.facilityId)).toMatchObject({ identity_basis: "unresolved", display_name: null, suggested_name: "Fortune Cookie Factory" });
    expect(facilityRow(db, plain.facilityId)).toMatchObject({ identity_basis: "own_site", display_name: null });
    expect(runIdentityPass(db).changed).toBe(0);
    // The card shows the resolved name and keeps the original.
    const card = facilityCard(db, connect.facilityId)!;
    expect(card.name).toBe("Cocoa Works Chocolate — Berkeley site");
    expect(card.originalName).toBe("Connect — Berkeley site");
    expect(card.identityBasis).toBe("domain_org");
  });

  it("a record with no page behind its address is not judged by the page-title rules", () => {
    const s = seedSite(db, { name: "Imported Plant — Oakland site", org: { name: "Imported Plant" }, provenance: "fixture", source: null });
    expect(evaluateIdentities(db).get(s.facilityId)).toMatchObject({ status: "eligible", basis: null });
  });

  it("a reached-person call confirms the site (I0)", () => {
    const s = seedSite(db, {
      name: "Best 10 Bakeries near me — Oakland site",
      source: { url: "https://www.yelp.com/search?find_desc=bakery", title: "Best 10 Bakeries near me" },
    });
    expect(evaluateIdentities(db).get(s.facilityId)?.status).toBe("needs_review");
    db.prepare(
      `INSERT INTO call_activities (id, idempotency_key, facility_id, outcome, reached_person, occurred_at, created_at) VALUES ('act1', 'k1', ?, 'gatekeeper', 1, ?, ?)`,
    ).run(s.facilityId, "2026-11-18T18:00:00.000Z", "2026-11-18T18:00:00.000Z");
    expect(evaluateIdentities(db).get(s.facilityId)).toMatchObject({ status: "eligible", basis: "rep_confirmed" });
  });
});

describe("pageIdentity (write path)", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("never makes an organization out of a directory title and resolves generic titles before storing", () => {
    expect(pageIdentity(db, { title: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews", url: "https://www.yellowpages.com/oakland-ca/wholesale-bakeries", domain: "yellowpages.com", text: "" }, "Best 30 Wholesale Bakeries in Oakland, CA with Reviews").kind).toBe("directory");
    expect(pageIdentity(db, { title: "Somerset Snack Company - Berkeley, CA", url: "https://www.yellowpages.com/berkeley-ca/mip/somerset-snack-company-184181", domain: "yellowpages.com", text: "" }, "Somerset Snack Company")).toMatchObject({ kind: "named" });
    const owner = upsertOrganization(db, { name: "Cocoa Works Chocolate", domain: "cocoaworks.example", provenance: "saved" });
    expect(pageIdentity(db, { title: "Connect", url: "https://cocoaworks.example/pages/connect", domain: "cocoaworks.example", text: "" }, "Connect")).toEqual({
      kind: "domain_org",
      orgId: owner,
      name: "Cocoa Works Chocolate",
    });
    expect(pageIdentity(db, { title: "CONTACT US", url: "https://harborsalumi.example/contact", domain: "harborsalumi.example", text: "Harbor Salumi\n1311 Test Street" }, "harborsalumi")).toMatchObject({
      kind: "page_text",
      name: "Harbor Salumi",
    });
    expect(pageIdentity(db, { title: "Harbor Crisp Bakery", url: "https://harborcrisp.example/", domain: "harborcrisp.example", text: "" }, "Harbor Crisp Bakery").kind).toBe("named");
  });
});
