/**
 * Credibility review — evidence acceptance (docs/audit/analysis/U1-credibility.md §2.3, §4.7).
 * Every exclusion rule has a positive control. Synthetic inputs only (example.test domains, invented businesses);
 * the database checks run on a temp file.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { addEvidence, setFacilityTag, upsertFacility, upsertOrganization, upsertSource } from "@/lib/repo";
import { EvidenceJudge, evidenceScopeOf, judgeEvidence, stripMarkdown, usableNames, withoutNames, type EvidenceFacts } from "@/lib/review/evidence";
import { revalidateEvidence } from "@/lib/review/content";
import { evidenceForSubjects } from "@/lib/read";
import { claimDates, confirmedDate, isHistorical, publishedOrRetrieved, reasonDate, sourceDate } from "@/lib/review/dates";
import { extractFacts } from "@/lib/research/extract";
import { findTaxonomyHits, matchTaxonomy } from "@/lib/research/taxonomy";
import { evidenceDates } from "@/lib/client/vocabulary";

const OWN = "example-foods.test";

function facts(field: string, value: string, quote: string, over: Partial<EvidenceFacts> = {}): EvidenceFacts {
  return { field, value, quote, status: "published", provenance: "live", subjectType: "facility", runId: "run_ctl", sourceDomain: "other.test", ...over };
}
const judge = (f: EvidenceFacts, names: string[] = []) => judgeEvidence(f, { ownDomains: [OWN], names });
const verdict = (f: EvidenceFacts, names: string[] = []) => judge(f, names).acceptance;

describe("stripMarkdown", () => {
  it("keeps link text, drops link targets, URLs, list and heading markers", () => {
    expect(stripMarkdown("- [Snack Packs](https://example-foods.test/collections/snack-packs)")).toBe("Snack Packs");
    expect(stripMarkdown("## Experts in **shipping**")).toBe("Experts in shipping");
    expect(stripMarkdown("![box of tofu](https://cdn.test/a.jpg) and https://x.test/y")).toBe("box of tofu and");
    expect(stripMarkdown("title: Contact | Example Foods")).toBe("Contact | Example Foods");
  });
});

describe("judgeEvidence — synthetic controls (U1 §4.7)", () => {
  it("accepts a valid site excerpt and an equipment inventory line", () => {
    expect(verdict(facts("work_step", "case packing", "At our Hayward plant, bagged granola is packed into cases by hand on two lines."))).toBe("accepted");
    expect(judge(facts("work_step", "flow wrapping", "Flow wrapper Model 2000 1 $56,000"))).toMatchObject({ acceptance: "accepted", reason: "Equipment inventory line in a dated record" });
  });

  it("navigation link: weak on the company's own site, rejected on another site; an affirmative sentence is accepted", () => {
    const nav = "- [Snack Packs](https://example-foods.test/collections/snack-packs)";
    expect(verdict(facts("product", "snacks", nav, { sourceDomain: OWN }))).toBe("weak");
    expect(verdict(facts("product", "snacks", "* [Snack Packs](https://other.test/snacks)", { sourceDomain: "other.test" }))).toBe("rejected");
    // Extraction time (owner unknown) keeps the link as weak for the review pass to decide.
    expect(judgeEvidence(facts("product", "snacks", nav), { ownDomains: [], ownerUnknown: true }).acceptance).toBe("weak");
    expect(verdict(facts("product", "snacks", "Our Hayward bakery makes snacks for grocery stores."))).toBe("accepted");
  });

  it("allergen list → rejected; positive control: a seafood product line", () => {
    expect(judge(facts("product", "seafood", "Major allergens are milk, egg, wheat, soy, fish, shellfish and sesame.", { subjectType: "organization" }))).toMatchObject({
      acceptance: "rejected",
      reason: "Allergen or ingredient list",
    });
    expect(verdict(facts("product", "seafood", "Our Oakland plant smokes salmon and packs seafood salads for retail."))).toBe("accepted");
  });

  it("negation → rejected; positive control: the same step stated affirmatively", () => {
    expect(verdict(facts("work_step", "kitting", "We do not offer kitting or gift sets at this location."))).toBe("rejected");
    expect(verdict(facts("pack_format", "shipping cases", "Mixed or split cases are not allowed."))).toBe("rejected");
    expect(verdict(facts("work_step", "kitting", "We offer kitting and gift sets at this location."))).toBe("accepted");
  });

  it("negation after the term, '-free' wording and allergen cross-contact → rejected; positive controls stay accepted", () => {
    // Own-domain FAQ lines phrased differently from the observed fixture (audit: a bakery became "makes seafood").
    const own = { sourceDomain: OWN };
    for (const quote of [
      "Our crackers are baked in a facility that also processes fish and shellfish.",
      "Seafood is never processed at our Oakland bakery.",
      "Meat and seafood are not part of anything we make.",
      "We are a peanut-free, seafood-free bakery.",
      "Made on shared equipment with fish and tree nuts.",
    ]) {
      expect(verdict(facts("product", "seafood", quote, own)), quote).toBe("rejected");
    }
    // The site's real product in the same FAQ line is still affirmative.
    expect(verdict(facts("product", "crackers", "Our crackers are baked in a facility that also processes fish and shellfish.", own))).toBe("accepted");
    // Positive controls: affirmative seafood lines, "not just" and a relative clause that negates something else.
    expect(verdict(facts("product", "seafood", "Our Oakland plant smokes salmon and packs seafood salads for retail.", own))).toBe("accepted");
    expect(verdict(facts("product", "seafood", "Seafood is not just a side line here: we fillet and pack it daily.", own))).toBe("accepted");
    expect(verdict(facts("product", "crackers", "Our crackers, which are not fried, are baked and bagged in Oakland.", own))).toBe("accepted");
    expect(verdict(facts("product", "seafood", "Our plant also processes fish for local restaurants.", own))).toBe("accepted");
  });

  it("job perk or requirement → rejected; positive control: employees doing the work", () => {
    expect(verdict(facts("product", "snacks", "Free snacks and a 30% employee discount!"))).toBe("rejected");
    expect(verdict(facts("pack_format", "pallets", "Relevant skills, certifications, forklift, pallet jack, and talents"))).toBe("rejected");
    expect(verdict(facts("product", "snacks", "Our crew packs snacks into cases on the second shift."))).toBe("accepted");
  });

  it("magazine and association titles → rejected; positive controls", () => {
    expect(verdict(facts("product", "snacks", "Reprinted from the May issue of Snack Food & Wholesale Bakery.", { subjectType: "organization" }))).toBe("rejected");
    expect(verdict(facts("product", "specialty foods", "the Specialty Food Association Hall of Fame."))).toBe("rejected");
    expect(verdict(facts("product", "snacks", "We bake snacks daily at our Oakland plant."))).toBe("accepted");
    expect(verdict(facts("product", "specialty foods", "Our kitchen produces specialty foods for grocery chains."))).toBe("accepted");
  });

  it("client / handled-goods example → rejected; positive control: the company's own product", () => {
    expect(verdict(facts("product", "coffee", "We store and ship temperature-sensitive goods for brands (e.g., coffee, candles).", { subjectType: "organization" }))).toBe("rejected");
    expect(verdict(facts("product", "chocolate", "We craft all of our chocolate at our factory in Berkeley."))).toBe("accepted");
  });

  it("instruction to the reader → rejected; positive control: a cartoning statement", () => {
    expect(verdict(facts("pack_format", "cartons", "Enclose the slip in the carton and wrap the package securely."))).toBe("rejected");
    expect(verdict(facts("pack_format", "cartons", "Bars are packed into cartons on our cartoning line."))).toBe("accepted");
  });

  it("nutrient claim → rejected; positive control: a protein processor", () => {
    expect(verdict(facts("product", "protein", "Our tofu has more protein than others you have tried."))).toBe("rejected");
    expect(verdict(facts("product", "protein", "The plant processes protein for deli counters across the region."))).toBe("accepted");
  });

  it("term only inside a URL or file name → rejected; positive control: the term in the text", () => {
    expect(verdict(facts("process", "cooking", "* [Other Salumi](https://example-foods.test/collections/cooked-salumi)", { sourceDomain: OWN }))).toBe("rejected");
    expect(verdict(facts("process", "cooking", "Our salumi are cooked in kettles at the Berkeley plant."))).toBe("accepted");
  });

  it("boilerplate, equipment compound nouns and botanical plants → rejected; positive controls", () => {
    expect(verdict(facts("product", "ecommerce orders", "[Built with WooCommerce](https://woocommerce.test)"))).toBe("rejected");
    expect(verdict(facts("pack_format", "pails", "A bucket elevator takes the crackers up to a hopper."))).toBe("rejected");
    expect(verdict(facts("pack_format", "pails", "Crackers are packed into pails for food service accounts."))).toBe("accepted");
    expect(verdict(facts("facility_type", "production_plant", "We handcraft delicious foods made from plants."))).toBe("rejected");
    expect(verdict(facts("facility_type", "production_plant", "Our production plant in Hayward runs two shifts."))).toBe("accepted");
  });

  it("product word only in a business name → weak; positive control: the word outside the name", () => {
    const names = usableNames(["Acme Crackers", "Acme Crackers, Inc."]);
    expect(verdict(facts("product", "crackers", "Counsel to Example Holdings on its acquisition of Acme Crackers, Inc."), names)).toBe("weak");
    expect(verdict(facts("product", "crackers", "Established in 2004, Acme Crackers specializes in producing organic crackers."), names)).toBe("accepted");
    // A title-case name with a corporate suffix is a name even when no org row lists it.
    expect(withoutNames("originally Engelhart Gourmet Foods, Inc., was founded in 1911", [])).not.toMatch(/Gourmet Foods/);
    // An org literally named after a product is never used to erase claims.
    expect(usableNames(["Crackers", "Acme", "Acme Co"])).toEqual(["Acme", "Acme Co"]);
  });

  it("headings, product-name descriptors, questions and event posts → weak; positive control: a statement", () => {
    expect(judge(facts("process", "roasting", "Honey Roasted Turkey Breast"))).toMatchObject({ acceptance: "weak", reason: "Product-name descriptor, not a statement about the process" });
    expect(verdict(facts("process", "baking", "Are your products made in a dedicated bakery?"))).toBe("weak");
    expect(verdict(facts("product", "hot dogs", "100 Main St 11am-2pm Free hot dogs: first come, first serve!"))).toBe("weak");
    expect(verdict(facts("process", "roasting", "Beans are roasted every day starting at 5AM in our Oakland roasting plant."))).toBe("accepted");
  });

  it("a company description stored as a site fact is weak with company scope; at company level it is accepted", () => {
    const q = "Example Pantry is a Bay Area based e-commerce company partnering with food companies.";
    expect(judge(facts("product", "ecommerce orders", q))).toMatchObject({ acceptance: "weak", companyScope: true });
    expect(judge(facts("product", "ecommerce orders", q, { subjectType: "organization" })).acceptance).toBe("accepted");
  });

  it("rep- or call-confirmed evidence and curated saved paraphrases are always accepted", () => {
    expect(verdict(facts("product", "seafood", "milk, egg, wheat, soy, fish, shellfish", { status: "rep_confirmed" }))).toBe("accepted");
    expect(verdict(facts("product", "snacks", "Free snacks!", { provenance: "call" }))).toBe("accepted");
    expect(judge(facts("product", "baked goods", "The bakery bakes bread and pastries for retail.", { provenance: "saved", runId: null }))).toMatchObject({
      acceptance: "accepted",
      reason: "Curated summary of the saved source",
    });
    // A live claim whose term is not in its excerpt is weak (no curation behind it).
    expect(verdict(facts("product", "baked goods", "The bakery bakes bread and pastries for retail."))).toBe("weak");
  });

  it("non-operating fields are not judged", () => {
    expect(verdict(facts("address", "1 Main St", "Mixed cases are not allowed at 1 Main St."))).toBe("accepted");
  });
});

describe("evidence scope and dates", () => {
  it("historical scope for old dated work steps; company scope for org-level claims; unverified for weak", () => {
    expect(evidenceScopeOf({ subjectType: "facility", field: "work_step", status: "published", publishedAt: "2022-09-20", asOf: "2026-11-18" })).toBe("historical");
    expect(evidenceScopeOf({ subjectType: "facility", field: "product", status: "published", publishedAt: "2022-09-20", asOf: "2026-11-18" })).toBe("site");
    expect(evidenceScopeOf({ subjectType: "organization", field: "work_step", status: "published", publishedAt: "2026-06-01", asOf: "2026-11-18" })).toBe("company");
    expect(evidenceScopeOf({ subjectType: "facility", field: "product", status: "published", scopeOverride: "company" })).toBe("company");
    expect(evidenceScopeOf({ subjectType: "facility", field: "product", status: "published", acceptance: "weak" })).toBe("unverified");
    expect(evidenceScopeOf({ subjectType: "facility", field: "product", status: "hypothesis" })).toBe("unverified");
  });

  it("date kinds match the client vocabulary and are judged against the record's own date, not the clock", () => {
    expect(sourceDate("2022-09-20", "work_step", "2026-11-18")).toEqual({ kind: "documented", year: 2022, label: "Documented in 2022" });
    expect(sourceDate("2026-03-01", "work_step", "2026-11-18")).toEqual({ kind: "dated", year: 2026, label: "Dated Mar 1, 2026" });
    expect(sourceDate(null, "work_step", "2026-11-18")).toEqual({ kind: "unknown", year: null, label: "Page date unknown" });
    expect(isHistorical("2022-09-20", "phone", "2026-11-18")).toBe(false);
    expect(reasonDate("2022-09-20", "work_step", "2026-11-18")).toBe("documented in 2022");
    expect(reasonDate(null, "product", "2026-11-18")).toBe("page date unknown");
    expect(publishedOrRetrieved(null, "2026-11-18T18:00:00.000Z")).toBe("page date unknown, retrieved Nov 18, 2026");
    // Route dates use the evidence-chip words: "dated …" for the page's own date ("published" names the route's origin).
    expect(publishedOrRetrieved("2024-02-27", "2026-11-18")).toBe("dated Feb 27, 2024");
    expect(reasonDate("2026-03-01", "work_step", "2026-11-18")).toBe("dated Mar 1, 2026");
    expect(confirmedDate("rep", "2026-11-20")).toBe("confirmed by rep Nov 20, 2026");
    expect(confirmedDate("call", "2026-11-20T18:00:00Z")).toBe("confirmed on a call Nov 20, 2026");
    expect(confirmedDate("rep", null)).toBe("confirmed by rep");
    // Same words as the client helper; retrieval is never shown as the source date.
    const server = claimDates({ publishedAt: "2022-09-20", retrievedAt: "2026-11-18", field: "work_step" });
    const client = evidenceDates({ publishedAt: "2022-09-20", retrievedAt: "2026-11-18", field: "work_step", now: new Date("2026-11-18T12:00:00Z") });
    expect(server).toEqual(client);
    expect(server).toEqual({ source: "Documented in 2022", checked: "Retrieved Nov 18, 2026", historicalYear: 2022 });
    expect(claimDates({ publishedAt: null, retrievedAt: "2026-11-18" }).source).toBe("Page date unknown");
    expect(claimDates({ confirmedAt: "2026-11-20", confirmedBy: "rep" })).toMatchObject({ source: "Page date unknown", checked: "Confirmed by rep Nov 20, 2026" });
  });
});

describe("at the source: extraction and taxonomy", () => {
  it("taxonomy ignores words inside link targets, image targets and URLs but keeps link text", () => {
    const hits = (s: string) => findTaxonomyHits(s).map((h) => h.value);
    expect(hits("* [Other Salumi](https://example-foods.test/collections/cooked-salumi)")).not.toContain("cooking");
    expect(hits("![](https://example-foods.test/uploads/contact-sausage-1.jpg)")).not.toContain("sausages");
    expect(hits("See https://www.fda.test/inspections/cpg-sec-525750 for details")).not.toContain("consumer packaged goods");
    expect(hits("- [Snack Packs](https://example-foods.test/collections/snack-packs)")).toContain("snacks");
    // Positive control: the same words in prose.
    expect(hits("We sell cooked salumi and sausages to consumer packaged goods brands.")).toEqual(expect.arrayContaining(["cooking", "sausages", "consumer packaged goods"]));
  });

  it("extractFacts never promotes rejected claims and keeps quote-backed ones", () => {
    const text = [
      "Major allergens are milk, egg, wheat, soy, fish, shellfish and sesame.",
      "- 40% discount on all the food and snacks we sell!",
      "Our Hayward bakery bakes crackers and packs them into cases by hand.",
      "We handcraft delicious foods made from plants.",
    ].join("\n");
    const f = extractFacts({ url: "https://example-foods.test/about", title: "About", text });
    const tags = f.tags.map((t) => `${t.kind}:${t.value}`);
    expect(tags).not.toContain("product:seafood");
    expect(tags).not.toContain("product:snacks");
    expect(tags).toEqual(expect.arrayContaining(["product:crackers", "work_step:case packing", "process:baking"]));
    for (const t of f.tags) expect(text.replace(/\s+/g, " ")).toContain(t.quote);
    expect(f.facilityTypes.find((t) => t.type === "production_plant")?.quote ?? "").not.toMatch(/made from plants/);
    // matchTaxonomy itself is unchanged for plain prose (the filter lives in extraction).
    expect(matchTaxonomy("Major allergens are milk, egg, wheat, soy, fish, shellfish and sesame.").some((t) => t.value === "seafood")).toBe(true);
  });

  it("extractPeople drops closed-class openers and place names (positive control: the real name and title)", () => {
    const a = extractFacts({ url: "https://news.test/a", title: null, text: "Before Dana Ruiz, automation engineer, arrived at the plant, the line ran by hand." });
    expect(a.people.map((p) => p.fullName)).toEqual(["Dana Ruiz"]);
    expect(a.people[0].title).toBe("automation engineer");
    const b = extractFacts({ url: "https://jobs.test/b", title: null, text: "Operations Camp Hill, Pennsylvania" });
    expect(b.people).toEqual([]);
    const c = extractFacts({ url: "https://example-foods.test/team", title: null, text: "Plant Manager Dana Ruiz leads the Hayward site." });
    expect(c.people.map((p) => `${p.fullName} — ${p.title}`)).toEqual(["Dana Ruiz — Plant Manager"]);
  });
});

/* ------------------------------------------------------------------ */
/* The pass on a temp database                                          */
/* ------------------------------------------------------------------ */

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

function seed(db: DB) {
  const now = "2026-11-18T18:00:00.000Z";
  const org = upsertOrganization(db, { name: "Example Foods", domain: OWN, website: `https://${OWN}/`, provenance: "live" });
  const other = upsertOrganization(db, { name: "Second Example Bakery", domain: "second-example.test", provenance: "live" });
  const facA = upsertFacility(db, { name: "Example Foods — Hayward site", operatorOrgId: org, addressLine: "1 Test Way", city: "Hayward", state: "CA", zip: "94545", facilityType: "production_plant", facilityTypeStatus: "published", website: `https://${OWN}/`, provenance: "live" });
  const facB = upsertFacility(db, { name: "Second Example Bakery — Oakland site", operatorOrgId: other, addressLine: "2 Test Way", city: "Oakland", state: "CA", zip: "94607", provenance: "live" });
  const src = upsertSource(db, { url: `https://${OWN}/faq`, title: "FAQ", provider: "claude", provenance: "live", retrievedAt: now });
  const srcB = upsertSource(db, { url: "https://second-example.test/", title: "Home", provider: "claude", provenance: "live", retrievedAt: now });
  const ev = (subjectType: "facility" | "organization", subjectId: string, field: string, value: string, quote: string, sourceId = src) =>
    addEvidence(db, { subjectType, subjectId, field, claim: `${field}: ${value}`, value, status: "published", quote, sourceId, observedAt: now, provenance: "live", runId: "run_1", retrievedAt: now });
  const allergen = ev("organization", org, "product", "seafood", "Major allergens are milk, egg, wheat, soy, fish, shellfish and sesame.");
  const menu = ev("organization", org, "product", "snacks", "- [Snack Packs](https://example-foods.test/collections/snack-packs)");
  const site = ev("facility", facA, "work_step", "case packing", "At our Hayward plant, bagged granola is packed into cases by hand.");
  setFacilityTag(db, facA, "work_step", "case packing", "published", site);
  const perkB = ev("facility", facB, "product", "snacks", "- 40% discount on all the food and snacks we sell!", srcB);
  const address = addEvidence(db, { subjectType: "facility", subjectId: facA, field: "address", claim: "Address", value: "1 Test Way, Hayward, CA 94545", status: "published", quote: "1 Test Way, Hayward, CA 94545", sourceId: src, observedAt: now, provenance: "live" });
  return { org, facA, facB, allergen, menu, site, perkB, address };
}

const acc = (db: DB, id: string) => db.prepare(`SELECT acceptance, acceptance_reason, scope_override, quote, status FROM evidence WHERE id = ?`).get(id) as Record<string, string | null>;

describe("revalidateEvidence pass", () => {
  it("writes acceptance only on operating fields, never changes quotes or status, and a second run is a no-op", () => {
    const db = tmpDb();
    const s = seed(db);
    const before = acc(db, s.allergen);
    const n1 = revalidateEvidence(db, { now: new Date() });
    expect(n1).toBe(4);
    expect(acc(db, s.allergen)).toMatchObject({ acceptance: "rejected", acceptance_reason: "Allergen or ingredient list", quote: before.quote, status: "published" });
    expect(acc(db, s.menu).acceptance).toBe("weak"); // own-domain menu link
    expect(acc(db, s.site).acceptance).toBe("accepted");
    expect(acc(db, s.perkB).acceptance).toBe("rejected");
    expect(acc(db, s.address).acceptance).toBeNull(); // not an operating claim
    expect(revalidateEvidence(db, { now: new Date() })).toBe(0);
  });

  it("is scope-aware: only the scoped facility (and its orgs) are judged", () => {
    const db = tmpDb();
    const s = seed(db);
    expect(revalidateEvidence(db, { facilityIds: [s.facB], now: new Date() })).toBe(1);
    expect(acc(db, s.perkB).acceptance).toBe("rejected");
    expect(acc(db, s.site).acceptance).toBeNull();
    expect(acc(db, s.allergen).acceptance).toBeNull();
    expect(revalidateEvidence(db, { orgIds: [s.org], now: new Date() })).toBe(2);
    expect(acc(db, s.allergen).acceptance).toBe("rejected");
    expect(acc(db, s.site).acceptance).toBeNull();
  });

  it("a scoped brief without a site still has its company's evidence judged", () => {
    const db = tmpDb();
    const s = seed(db);
    db.prepare(
      `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_s', NULL, ?, NULL, 'Example', 'draft', 'live', '2026-11-18', '{}', '2026-11-18', '2026-11-18')`,
    ).run(s.org);
    expect(revalidateEvidence(db, { facilityIds: [], briefIds: ["brief_s"], now: new Date() })).toBe(2);
    expect(acc(db, s.allergen).acceptance).toBe("rejected");
    expect(acc(db, s.menu).acceptance).toBe("weak");
    expect(acc(db, s.perkB).acceptance).toBeNull();
  });

  it("rep decisions win over the rules", () => {
    const db = tmpDb();
    const s = seed(db);
    const ins = db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, value_json, note, decided_at) VALUES (?, 'evidence', ?, ?, NULL, NULL, ?)`);
    ins.run("rd_1", s.menu, "confirm", "2026-11-19T10:00:00.000Z");
    ins.run("rd_2", s.site, "reject", "2026-11-19T10:00:00.000Z");
    revalidateEvidence(db, { now: new Date() });
    expect(acc(db, s.menu)).toMatchObject({ acceptance: "accepted", acceptance_reason: "Confirmed by a rep" });
    expect(acc(db, s.site)).toMatchObject({ acceptance: "rejected", acceptance_reason: "Rejected by a rep" });
    expect(revalidateEvidence(db, { now: new Date() })).toBe(0);
  });

  it("the judge answers before the pass has run (NULL acceptance) with the same verdict the pass writes", () => {
    const db = tmpDb();
    const s = seed(db);
    const j1 = new EvidenceJudge(db);
    const live = [s.allergen, s.menu, s.site, s.perkB].map((id) => j1.acceptanceOf(id));
    revalidateEvidence(db, { now: new Date() });
    const j2 = new EvidenceJudge(db);
    expect([s.allergen, s.menu, s.site, s.perkB].map((id) => j2.acceptanceOf(id))).toEqual(live);
  });

  it("marks a company description quoted on a site page as company scope", () => {
    const db = tmpDb();
    const s = seed(db);
    const id = addEvidence(db, {
      subjectType: "facility",
      subjectId: s.facA,
      field: "product",
      claim: "ecommerce",
      value: "ecommerce orders",
      status: "published",
      quote: "Example Pantry is a Bay Area based e-commerce company partnering with food companies.",
      sourceId: null,
      observedAt: "2026-11-18",
      provenance: "live",
      runId: "run_1",
    });
    revalidateEvidence(db, { facilityIds: [s.facA], now: new Date() });
    expect(acc(db, id)).toMatchObject({ acceptance: "weak", scope_override: "company" });
  });

  it("never labels a network-wide claim, a copyright footer or another site's address 'This site' (any field)", () => {
    const db = tmpDb();
    const s = seed(db);
    const add = (field: string, claim: string, value: string | null, quote: string | null) =>
      addEvidence(db, { subjectType: "facility", subjectId: s.facA, field, claim, value, status: "published", quote, sourceId: null, observedAt: "2026-11-18", provenance: "live", runId: "run_1" });
    const kitting = add("work_step", "Example Foods says its warehouses support kitting — stated network-wide, not for a specific site.", "kitting", "Our warehouses support kitting for variety packs and gifting.");
    const capability = add("capability", "Warehouses are staffed with the company's own employees (network-wide).", null, "Staffed with our own trained employees.");
    const footer = add("operator", "Operator named in the page footer", "Example Foods LLC", "©2026 Example Foods® LLC All Rights Reserved");
    const returns = add("address", "A returns address 9 Return Road, Union Test City, CA 94587; whether it is the Hayward site is not stated.", "9 Return Road, Union Test City, CA 94587", "Returns: 9 Return Road, Union Test City, CA 94587");
    revalidateEvidence(db, { now: new Date() });
    expect(acc(db, kitting)).toMatchObject({ acceptance: "accepted", scope_override: "company" });
    expect(acc(db, capability).scope_override).toBe("company");
    expect(acc(db, footer).scope_override).toBe("company");
    expect(acc(db, returns).scope_override).toBe("other_site");
    // Positive control: the site's own address (same number, city and ZIP) stays "This site".
    expect(acc(db, s.address).scope_override).toBeNull();
    expect(acc(db, s.site).scope_override).toBeNull();
    const views = new Map(evidenceForSubjects(db, "facility", [s.facA]).map((e) => [e.id, e.scope]));
    expect(views.get(kitting)).toBe("company");
    expect(views.get(footer)).toBe("company");
    expect(views.get(returns)).toBe("unverified");
    expect(views.get(s.address)).toBe("site");
    expect(evidenceScopeOf({ subjectType: "facility", field: "address", status: "published", scopeOverride: "other_site" })).toBe("unverified");
    expect(revalidateEvidence(db, { now: new Date() })).toBe(0);
  });
});
