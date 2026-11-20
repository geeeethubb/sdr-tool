/**
 * Duplicate sites (U1 §2.2): same site / ambiguous / distinct, non-destructive links, rep decisions win, and the
 * research write path no longer merges same-operator-same-city records silently. Invented test data only.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { baseAddress, classifyPair, evaluateDuplicates, runDuplicatesPass, type DuplicateSide } from "@/lib/review/duplicates";
import { runIdentityPass } from "@/lib/review/identity";
import { recordReviewDecision } from "@/lib/review/decisions";
import { upsertFacility, upsertOrganization } from "@/lib/repo";
import { facilityCard } from "@/lib/read";
import { facilityRow, links, reviewDb, seedSite } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");

function pass(db: DB): { identity: number; duplicates: number } {
  const ident = runIdentityPass(db);
  const dup = runDuplicatesPass(db, NOW, ident.identities);
  return { identity: ident.changed, duplicates: dup.changed };
}

describe("baseAddress", () => {
  it("strips units and suites, the house-number letter, and normalizes ordinals", () => {
    expect(baseAddress("3100 San Pablo Avenue, Suite 170")?.base).toBe("3100 san pablo ave");
    expect(baseAddress("3100 San Pablo Avenue")?.base).toBe("3100 san pablo ave");
    expect(baseAddress("3100 San Pablo Ave #2")?.base).toBe("3100 san pablo ave");
    expect(baseAddress("651B W Tower Ave")).toMatchObject({ base: "651 w tower ave", num: 651, street: "w tower ave" });
    expect(baseAddress("1311 Eighth Street")?.base).toBe("1311 8th st");
    expect(baseAddress("100 Main Street - Building 4")?.base).toBe("100 main st");
    expect(baseAddress(null)).toBeNull();
  });
});

describe("classifyPair (pure)", () => {
  const side = (over: Partial<DuplicateSide>): DuplicateSide => ({
    id: Math.random().toString(36).slice(2),
    name: "A",
    addressLine: "100 Main Street",
    city: "Berkeley",
    state: "CA",
    zip: "94702",
    domains: [],
    operatorId: null,
    ...over,
  });
  const unrelated = () => false;

  it("same base address + shared domain → same site, even when the suite differs", () => {
    const r = classifyPair(side({ addressLine: "100 Main Street, Suite 5", domains: ["cocoa.example"] }), side({ addressLine: "100 Main St", domains: ["cocoa.example"] }), unrelated);
    expect(r?.outcome).toBe("same_site");
    expect(r?.signals[0]).toMatch(/same street address "100 main st" \(unit or suite differs\)/);
  });

  it("co-located businesses with their own domains stay distinct (positive control)", () => {
    const r = classifyPair(
      side({ addressLine: "100 Main Street, Suite 5", domains: ["cocoa.example"], operatorId: "o1" }),
      side({ addressLine: "100 Main Street, Suite 9", domains: ["crackerworks.example"], operatorId: "o2" }),
      unrelated,
    );
    expect(r?.outcome).toBe("distinct");
  });

  it("related operators at one address: same site when nothing conflicts, held as ambiguous when each has its own domain", () => {
    const related = (x: string | null, y: string | null) => !!x && !!y && x !== y;
    const brand = side({ operatorId: "brand", domains: ["brand.example"] });
    expect(classifyPair(brand, side({ addressLine: "100 Main St, Suite 2", operatorId: "copacker", domains: [] }), related)?.outcome).toBe("same_site");
    const r = classifyPair(brand, side({ addressLine: "100 Main St, Suite 2", operatorId: "copacker", domains: ["copacker.example"] }), related);
    expect(r?.outcome).toBe("ambiguous");
    expect(r?.signals).toContain("related operators with their own domains");
  });

  it("same base address with an unknown operator and no domains → ambiguous", () => {
    expect(classifyPair(side({}), side({ addressLine: "100 Main St #2" }), unrelated)?.outcome).toBe("ambiguous");
  });

  it("neighbors on one street: distinct with their own domains, ambiguous when the operators are related", () => {
    const a = side({ addressLine: "707 W Tower Ave", zip: "94501", city: "Alameda", domains: ["bread.example"], operatorId: "o1" });
    const b = side({ addressLine: "651 W Tower Ave", zip: "94501", city: "Alameda", domains: ["beer.example"], operatorId: "o2" });
    expect(classifyPair(a, b, unrelated)?.outcome).toBe("distinct");
    const c = side({ addressLine: "2475 Test Drive", zip: "94533", city: "Fairfield", operatorId: "o1", domains: ["plant.example"] });
    const d = side({ addressLine: "2575 Test Drive", zip: "94533", city: "Fairfield", operatorId: "o3", domains: ["brand.example"] });
    expect(classifyPair(c, d, (x, y) => (x === "o1" && y === "o3") || (x === "o3" && y === "o1"))?.outcome).toBe("ambiguous");
  });

  it("same operator and city with no street on one side → ambiguous; different areas are never compared", () => {
    expect(classifyPair(side({ operatorId: "o1", zip: null }), side({ operatorId: "o1", addressLine: null, zip: null }), unrelated)?.outcome).toBe("ambiguous");
    expect(classifyPair(side({}), side({ city: "Oakland", zip: "94607" }), unrelated)).toBeNull();
  });
});

describe("duplicates on stored records", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  function cocoaPair() {
    const curated = seedSite(db, {
      name: "Cocoa Works Chocolate — Berkeley",
      org: { name: "Cocoa Works Chocolate", domain: "cocoaworks.example" },
      address: "3100 Test Pablo Avenue, Suite 170",
      city: "Berkeley",
      zip: "94702",
      provenance: "saved",
      savedEvidence: true,
      source: { url: "https://cocoaworks.example/pages/our-factory", title: "Our Factory — Cocoa Works Chocolate" },
      phone: { raw: "844-555-0101", routeType: "company_line", label: "Company number" },
    });
    const live = seedSite(db, {
      name: "Connect — Berkeley site",
      org: { name: "Connect" },
      address: "3100 Test Pablo Avenue",
      city: "Berkeley",
      zip: "94702",
      source: { url: "https://cocoaworks.example/pages/connect", title: "Connect" },
    });
    const tenant = seedSite(db, {
      name: "Ashby Cracker Works (Fixture) — Berkeley site",
      org: { name: "Ashby Cracker Works (Fixture)", domain: "ashby-cracker-works.fixture.example" },
      address: "3100 Test Pablo Avenue, Suite 120",
      city: "Berkeley",
      zip: "94702",
      website: "https://ashby-cracker-works.fixture.example/",
      source: { url: "https://ashby-cracker-works.fixture.example/bakery", title: "Ashby Cracker Works (Fixture) — bakery" },
    });
    return { curated, live, tenant };
  }

  it("links the same site non-destructively: the curated record is canonical, the other is linked; a co-located tenant stays", () => {
    const { curated, live, tenant } = cocoaPair();
    const evidenceBefore = db.prepare(`SELECT COUNT(*) AS n FROM evidence`).get();
    pass(db);
    expect(links(db)).toEqual([{ facility_id: live.facilityId, canonical_facility_id: curated.facilityId, relation: "same_site", origin: "auto" }]);
    expect(facilityRow(db, live.facilityId)).toMatchObject({ review_status: "linked", name: "Connect — Berkeley site" });
    expect(facilityRow(db, curated.facilityId)).toMatchObject({ review_status: "eligible" });
    expect(facilityRow(db, tenant.facilityId)).toMatchObject({ review_status: "eligible" });
    expect(String(facilityRow(db, live.facilityId).review_reasons_json)).toMatch(/Same site as Cocoa Works Chocolate — Berkeley/);
    // Nothing merged or deleted.
    expect(db.prepare(`SELECT COUNT(*) AS n FROM facilities`).get()).toEqual({ n: 3 });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM evidence`).get()).toEqual(evidenceBefore);
    expect(facilityCard(db, live.facilityId)?.linkedTo).toEqual({ facilityId: curated.facilityId, name: "Cocoa Works Chocolate — Berkeley" });
    // Repeatable.
    expect(pass(db)).toEqual({ identity: 0, duplicates: 0 });
  });

  it("a rep's 'Not the same site' wins on every pass, and a later 'link' restores the link", () => {
    const { curated, live } = cocoaPair();
    pass(db);
    recordReviewDecision(db, { subjectType: "facility_link", subjectKey: `${live.facilityId}|${curated.facilityId}`, decision: "unlink" }, NOW);
    const rows = links(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ relation: "distinct", origin: "rep" });
    expect(facilityRow(db, live.facilityId).review_status).toBe("eligible");
    expect(pass(db)).toEqual({ identity: 0, duplicates: 0 });
    recordReviewDecision(db, { subjectType: "facility_link", subjectKey: `${live.facilityId}|${curated.facilityId}`, decision: "link" }, NOW);
    expect(links(db)).toEqual([{ facility_id: live.facilityId, canonical_facility_id: curated.facilityId, relation: "same_site", origin: "rep" }]);
    expect(facilityRow(db, live.facilityId).review_status).toBe("linked");
  });

  it("an ambiguous pair holds the newer, uncurated record for review and leaves the curated one eligible", () => {
    const plant = seedSite(db, {
      name: "Test Production — Fairfield plant",
      org: { name: "Test Production", domain: "testproduction.example" },
      address: "2475 Test Drive",
      city: "Fairfield",
      zip: "94533",
      provenance: "saved",
      savedEvidence: true,
      source: { url: "https://testproduction.example/contact", title: "Contact - Test Production" },
    });
    const post = seedSite(db, {
      name: "Test Brand Foods — Fairfield site",
      org: { name: "Test Production" },
      address: "2575 Test Drive",
      city: "Fairfield",
      zip: "94533",
      source: { url: "https://testbrand.example/news", title: "Test Brand Foods news" },
      addressQuote: "Test Brand Foods at 2575 Test Drive",
    });
    pass(db);
    expect(links(db)).toEqual([{ facility_id: post.facilityId, canonical_facility_id: plant.facilityId, relation: "possible_duplicate", origin: "auto" }]);
    expect(facilityRow(db, post.facilityId).review_status).toBe("needs_review");
    expect(String(facilityRow(db, post.facilityId).review_reasons_json)).toMatch(/Possible duplicate of Test Production — Fairfield plant/);
    expect(facilityRow(db, plant.facilityId).review_status).toBe("eligible");
  });

  it("a rep-confirmed record is never linked away or held (never downgraded)", () => {
    const { curated, live } = cocoaPair();
    recordReviewDecision(db, { subjectType: "facility", subjectKey: live.facilityId, decision: "confirm" }, NOW);
    const ev = evaluateDuplicates(db, runIdentityPass(db).identities);
    expect(ev.states.get(live.facilityId)?.status).toBe("eligible");
    // Rep-confirmed outranks curated, so it becomes the canonical one; the curated record is linked to it.
    expect(ev.links.find((l) => l.relation === "same_site")).toMatchObject({ facilityId: curated.facilityId, canonicalId: live.facilityId });
  });
});

describe("research write path: no silent same-operator-same-city merge", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => ({ db, cleanup } = reviewDb()));
  afterEach(() => cleanup());

  it("keeps a research site separate and records a possible duplicate; a CRM import still maps to the known site", () => {
    const org = upsertOrganization(db, { name: "Test Pantry", provenance: "saved" });
    const cityOnly = upsertFacility(db, { name: "Test Pantry — Newark operation", operatorOrgId: org, city: "Newark", state: "CA", provenance: "saved" });
    const withStreet = upsertFacility(db, {
      name: "Test Pantry — Newark site",
      operatorOrgId: org,
      addressLine: "1 Test Way",
      city: "Newark",
      state: "CA",
      zip: "94560",
      provenance: "live",
    });
    expect(withStreet).not.toBe(cityOnly);
    expect(links(db)).toEqual([{ facility_id: withStreet, canonical_facility_id: cityOnly, relation: "possible_duplicate", origin: "auto" }]);
    // The pass keeps the pair ambiguous (direction by rank) and holds the uncurated record.
    pass(db);
    expect(links(db).map((l) => l.relation)).toEqual(["possible_duplicate"]);
    expect(facilityRow(db, withStreet).review_status).toBe("needs_review");
    // CRM rows map an account to its known site: unchanged behavior.
    const imported = upsertFacility(db, { name: "Test Pantry — Newark", operatorOrgId: org, addressLine: "1 Test Way", city: "Newark", state: "CA", provenance: "import" });
    expect(imported).toBe(withStreet);
  });
});
