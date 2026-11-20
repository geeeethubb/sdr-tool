/**
 * Credibility review — match classification (docs/audit/analysis/U1-credibility.md §2.4, §3.2, §3.3).
 * Pure matcher rules with positive controls, then the stored-result pass on a temp database: review status,
 * reasons from the overlap only, counts of distinct canonical facilities, original_json, decisions and scope.
 * Synthetic businesses only (*.test domains).
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import type { DiscoveryCriteria, EvidenceStatus, FacilityType, TagKind } from "@/lib/types";
import { addEvidence, setFacilityTag, upsertFacility, upsertOrganization, upsertPhone, upsertRoute, upsertSource } from "@/lib/repo";
import {
  evaluateProfile,
  isServiceSearch,
  matchKindFor,
  matchReasonFor,
  prepareCriteria,
  sharedWorkflowFor,
  type ProfileTag,
  type SiteProfile,
} from "@/lib/research/matching";
import { revalidateEvidence, revalidateSearchResults } from "@/lib/review/content";

function crit(over: Partial<DiscoveryCriteria>): DiscoveryCriteria {
  return {
    productTerms: [],
    workSteps: [],
    facilityTypes: [],
    description: "",
    excludeOrgIds: [],
    excludeNames: [],
    excludeDomains: [],
    derivedFrom: { briefId: null, facts: [] },
    ...over,
  };
}
function tag(kind: TagKind, value: string, status: EvidenceStatus = "published", sourceDate: string | null = "2024-02-27", retrievedAt: string | null = "2026-11-18"): ProfileTag {
  return { kind, value, status, evidenceIds: [`ev_${kind}_${value}`], sourceDomain: "example.test", sourceDate, retrievedAt, quote: null };
}
function site(name: string, tags: ProfileTag[], type: FacilityType = "production_plant"): SiteProfile {
  return { facilityId: null, name, facilityType: type, facilityTypeStatus: "published", tags };
}

/* Search shapes (synthetic): a snack search, a protein search, a fulfillment (service) search. */
const SNACK = prepareCriteria(crit({ productTerms: ["crackers", "snacks", "chocolate"], workSteps: ["bagging", "case packing"], facilityTypes: ["production_plant", "co_packer"] }), {
  name: "Reference Crackers",
  siteLabel: "Reno cracker plant",
  products: ["crackers"],
});
const PROTEIN = prepareCriteria(crit({ productTerms: ["deli meats", "sausages", "specialty foods"], workSteps: ["slicing", "case packing"], facilityTypes: ["production_plant"] }), {
  name: "Reference Deli",
  siteLabel: null,
  products: ["deli meats", "sausages"],
});
const FULFILLMENT = prepareCriteria(
  crit({ productTerms: ["consumer packaged goods", "gift sets", "chocolate"], workSteps: ["kitting", "variety packs", "order fulfillment"], facilityTypes: ["fulfillment_center", "co_packer", "distribution_center"] }),
  { name: "Reference Pantry", siteLabel: null, products: ["consumer packaged goods", "chocolate"] },
);

describe("matcher rules (U1 §2.4)", () => {
  it("a customer-descriptor family only makes a search family-agnostic when it is the only family (every, not some)", () => {
    const bakery = site("Loaf Bakery", [tag("product", "bread"), tag("work_step", "slicing"), tag("work_step", "case packing")]);
    expect(evaluateProfile(bakery, PROTEIN).matched).toBe(false); // slicing loaves is not slicing deli meat
    // Positive control: a protein plant with the same steps matches; a CPG-only search accepts any family.
    const deli = site("Deli Plant", [tag("product", "deli meats"), tag("work_step", "slicing")]);
    expect(matchKindFor(evaluateProfile(deli, PROTEIN), false)).toBe("company_peer");
    const cpgOnly = prepareCriteria(crit({ productTerms: ["consumer packaged goods"], workSteps: ["case packing"] }), { name: null, siteLabel: null, products: [] });
    expect(evaluateProfile(bakery, cpgOnly).matched).toBe(true);
  });

  it("a comparable product with no shared work step is a product comparison, never a workflow comparison", () => {
    const choc = site("Bar Chocolate", [tag("product", "chocolate"), tag("work_step", "wrapping")]);
    const ev = evaluateProfile(choc, SNACK);
    expect(ev.matched).toBe(true);
    expect(matchKindFor(ev, false)).toBe("product_comparison");
    expect(sharedWorkflowFor(ev)).toBeNull();
    const reason = matchReasonFor({ profile: choc, ev, pc: SNACK, isCustomer: false, owner: null });
    expect(reason).toContain("it makes a comparable product (chocolate); no shared work step is documented");
    // Positive control: the same site with a shared work step is a workflow comparison.
    const choc2 = site("Bag Chocolate", [tag("product", "chocolate"), tag("work_step", "bagging")]);
    expect(matchKindFor(evaluateProfile(choc2, SNACK), false)).toBe("workflow_comparison");
  });

  it("service search: a product overlap never makes a match; the same documented service does", () => {
    expect(FULFILLMENT.service).toBe(true);
    expect(SNACK.service).toBe(false);
    expect(isServiceSearch({ facilityTypes: [] }, ["gift sets"], true)).toBe(true);
    expect(isServiceSearch({ facilityTypes: [] }, ["gift sets"], false)).toBe(false);
    const choc = site("Bar Chocolate", [tag("product", "chocolate"), tag("product", "confectionery"), tag("work_step", "wrapping")]);
    const ev = evaluateProfile(choc, FULFILLMENT);
    expect(ev.matched).toBe(false);
    expect(ev.note).toMatch(/service search needs the same documented work step/);
    // Positive controls: a co-packer that kits (any product) is a workflow comparison; one with the same product
    // family AND the step is a company peer.
    const kitter = site("Kit Co-packer", [tag("product", "sausages"), tag("work_step", "kitting")], "co_packer");
    expect(matchKindFor(evaluateProfile(kitter, FULFILLMENT), false)).toBe("workflow_comparison");
    const chocKitter = site("Choc Kitter", [tag("product", "chocolate"), tag("work_step", "kitting")], "co_packer");
    expect(matchKindFor(evaluateProfile(chocKitter, FULFILLMENT), false)).toBe("company_peer");
  });

  it("process-only overlap is not a match; a shared work step is", () => {
    const roaster = site("Bean Roaster", [tag("product", "coffee"), tag("process", "roasting")]);
    const roastSearch = prepareCriteria(crit({ productTerms: ["deli meats"], workSteps: ["roasting"] }), { name: "Reference Deli", siteLabel: null, products: ["deli meats"] });
    const ev = evaluateProfile(roaster, roastSearch);
    expect(ev.matched).toBe(false);
    const noFamily = site("Steps Only", [tag("process", "baking")], "co_packer");
    expect(evaluateProfile(noFamily, SNACK.criteria.workSteps.includes("baking") ? SNACK : prepareCriteria(crit({ workSteps: ["baking"] }), { name: null, siteLabel: null, products: [] })).matched).toBe(false);
    const stepsOnly = site("Case Packer", [tag("work_step", "case packing")], "co_packer");
    expect(matchKindFor(evaluateProfile(stepsOnly, SNACK), false)).toBe("workflow_comparison");
  });

  it("reasons and shared workflow cite only the overlap (never the reference's own product list)", () => {
    const kitter = site("Kit Co-packer", [tag("product", "sausages"), tag("work_step", "kitting"), tag("work_step", "palletizing")], "co_packer");
    const ev = evaluateProfile(kitter, FULFILLMENT);
    const reason = matchReasonFor({ profile: kitter, ev, pc: FULFILLMENT, isCustomer: false, owner: null });
    expect(reason).toContain("runs kitting");
    expect(reason).not.toMatch(/consumer packaged goods|gift sets|palletizing|sausages/);
    expect(sharedWorkflowFor(ev)).toBe("Recurring variety-pack assembly");
    // The site's own steps are not "shared": only the overlap names the workflow.
    const baker = site("Oven Bakery", [tag("product", "bread"), tag("process", "baking"), tag("work_step", "flow wrapping")]);
    const bakeSearch = prepareCriteria(crit({ productTerms: ["crackers"], workSteps: ["baking", "case packing"] }), { name: "Reference Crackers", siteLabel: null, products: ["crackers"] });
    const evB = evaluateProfile(baker, bakeSearch);
    expect(matchKindFor(evB, false)).toBe("company_peer");
    expect(sharedWorkflowFor(evB)).toBe("Baking on site");
    expect(matchReasonFor({ profile: baker, ev: evB, pc: bakeSearch, isCustomer: false, owner: null })).toContain("makes a product in the same family (snacks & bakery) and runs baking");
  });

  it("an old record about work steps reads 'documented in YYYY'; a recent one keeps its date; unknown says so", () => {
    const old = site("Old Bakery", [tag("product", "bread", "published", "2022-09-20"), tag("work_step", "case packing", "published", "2022-09-20")]);
    const evOld = evaluateProfile(old, SNACK);
    expect(matchReasonFor({ profile: old, ev: evOld, pc: SNACK, isCustomer: false, owner: null })).toContain("(example.test, documented in 2022)");
    const recent = site("New Bakery", [tag("product", "bread", "published", "2026-03-01"), tag("work_step", "case packing", "published", "2026-03-01")]);
    expect(matchReasonFor({ profile: recent, ev: evaluateProfile(recent, SNACK), pc: SNACK, isCustomer: false, owner: null })).toContain("(example.test, dated Mar 1, 2026)");
    const undated = site("Undated Bakery", [tag("product", "bread", "published", null), tag("work_step", "case packing", "published", null)]);
    expect(matchReasonFor({ profile: undated, ev: evaluateProfile(undated, SNACK), pc: SNACK, isCustomer: false, owner: null })).toContain("(example.test, page date unknown)");
  });
});

/* ------------------------------------------------------------------ */
/* Stored results on a temp database                                    */
/* ------------------------------------------------------------------ */

const NOW = "2026-11-18T18:00:00.000Z";

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

interface Seeded {
  db: DB;
  ids: Record<string, string>;
  searchId: string;
}

/** A facility on its own page with tags backed by evidence (quotes decide acceptance) and a published phone. */
function plant(db: DB, key: string, opts: { tags: [TagKind, string, string][]; street: string; phone?: string; dnc?: boolean }): string {
  const domain = `${key}.test`;
  const org = upsertOrganization(db, { name: `${key} Foods`, domain, website: `https://${domain}/`, provenance: "live" });
  if (opts.dnc) db.prepare(`UPDATE organizations SET dnc = 1 WHERE id = ?`).run(org);
  const fac = upsertFacility(db, {
    name: `${key} Foods — Oakland site`,
    operatorOrgId: org,
    addressLine: opts.street,
    city: "Oakland",
    state: "CA",
    zip: "94607",
    facilityType: "production_plant",
    facilityTypeStatus: "published",
    website: `https://${domain}/`,
    provenance: "live",
  });
  db.prepare(`UPDATE facilities SET territory_status = 'inside', territory_method = 'address' WHERE id = ?`).run(fac);
  const src = upsertSource(db, { url: `https://${domain}/about`, title: "About", provider: "claude", provenance: "live", retrievedAt: NOW });
  addEvidence(db, { subjectType: "facility", subjectId: fac, field: "address", claim: "Address", value: `${opts.street}, Oakland, CA 94607`, status: "published", quote: `${opts.street}, Oakland, CA 94607`, sourceId: src, observedAt: NOW, provenance: "live", runId: "run_x", retrievedAt: NOW });
  for (const [kind, value, quote] of opts.tags) {
    const ev = addEvidence(db, { subjectType: "facility", subjectId: fac, field: kind, claim: `${kind}: ${value}`, value, status: "published", quote, sourceId: src, observedAt: NOW, provenance: "live", runId: "run_x", retrievedAt: NOW });
    setFacilityTag(db, fac, kind, value, "published", ev);
  }
  if (opts.phone) {
    const phEv = addEvidence(db, { subjectType: "facility", subjectId: fac, field: "phone", claim: "Main line", value: opts.phone, status: "published", quote: `${opts.street} · Main line ${opts.phone}`, sourceId: src, observedAt: NOW, provenance: "live", runId: "run_x", retrievedAt: NOW });
    const ph = upsertPhone(db, { raw: opts.phone, kind: "switchboard", facilityId: fac, provenance: "live", evidenceId: phEv, sourceDate: NOW });
    upsertRoute(db, { facilityId: fac, phoneId: ph, routeType: "facility_switchboard", label: "Main line", provenance: "live", evidenceId: phEv, sourceDate: NOW });
  }
  return fac;
}

function search(db: DB, facilityIds: string[], criteria: DiscoveryCriteria, opts: { id?: string; runInput?: unknown; briefId?: string | null; refOrgId?: string | null } = {}): string {
  const id = opts.id ?? `ss_${crypto.randomUUID().slice(0, 8)}`;
  let runId: string | null = null;
  if (opts.runInput) {
    runId = `run_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(`INSERT INTO runs (id, kind, label, input_json, status, created_at, updated_at) VALUES (?, 'discovery', 'Discover', ?, 'succeeded', ?, ?)`).run(runId, JSON.stringify(opts.runInput), NOW, NOW);
  }
  db.prepare(
    `INSERT INTO saved_searches (id, run_id, name, query_text, input_kind, reference_brief_id, reference_org_id, criteria_json, status, provenance, result_count, created_at, updated_at)
     VALUES (?, ?, 'Test search', 'test', ?, ?, ?, ?, 'succeeded', 'live', ?, ?, ?)`,
  ).run(id, runId, opts.briefId ? "reference_brief" : "plain", opts.briefId ?? null, opts.refOrgId ?? null, JSON.stringify(criteria), facilityIds.length, NOW, NOW);
  facilityIds.forEach((fid, i) =>
    db
      .prepare(
        `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, evidence_ids_json, unconfirmed_json, next_action, provenance, created_at)
         VALUES (?, ?, ?, ?, 'company_peer', 'Original reason', 'Original workflow', '[]', '[]', 'Original next action', 'live', ?)`,
      )
      .run(`sr_${id}_${i}`, id, fid, i + 1, NOW),
  );
  return id;
}

const AFFIRM = (v: string) => `Our Oakland plant makes ${v} and packs them into cases every day.`;

function seedStoredResults(): Seeded {
  const db = tmpDb();
  const ids: Record<string, string> = {};
  ids.strong = plant(db, "strong", { street: "10 Strong St", phone: "(510) 555-0110", tags: [["product", "crackers", AFFIRM("crackers")], ["work_step", "case packing", "Crackers are packed into cases by hand."]] });
  ids.menu = plant(db, "menu", { street: "20 Menu St", phone: "(510) 555-0120", tags: [["product", "crackers", "- [Crackers](https://menu.test/collections/crackers)"]] });
  ids.negated = plant(db, "negated", { street: "30 Negated St", tags: [["product", "crackers", "We do not make crackers at this site."]] });
  ids.twin = plant(db, "twin", { street: "10 Strong St Suite 2", tags: [["product", "crackers", AFFIRM("crackers")]] });
  ids.held = plant(db, "held", { street: "50 Held St", phone: "(510) 555-0150", tags: [["product", "crackers", AFFIRM("crackers")]] });
  ids.dnc = plant(db, "dnc", { street: "60 Dnc St", phone: "(510) 555-0160", dnc: true, tags: [["product", "crackers", AFFIRM("crackers")]] });
  // Identity / duplicate state written by the identity pass (simulated here).
  db.prepare(`UPDATE facilities SET review_status = 'linked', review_reasons_json = ? WHERE id = ?`).run(JSON.stringify([{ code: "same_site", text: "Same site" }]), ids.twin);
  db.prepare(
    `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, signals_json, created_at, updated_at) VALUES ('fl_twin', ?, ?, 'same_site', 'auto', '{}', ?, ?)`,
  ).run(ids.twin, ids.strong, NOW, NOW);
  db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ? WHERE id = ?`).run(
    JSON.stringify([{ code: "directory_or_map_page", text: "Identity unresolved: the page lists several businesses" }]),
    ids.held,
  );
  const searchId = search(db, [ids.strong, ids.menu, ids.negated, ids.twin, ids.held, ids.dnc], crit({ productTerms: ["crackers"], workSteps: ["case packing"] }));
  return { db, ids, searchId };
}

type ResRow = { facility_id: string; match_kind: string; match_reason: string; shared_workflow: string | null; next_action: string | null; review_status: string; review_reasons_json: string; original_json: string | null };
const resultOf = (db: DB, searchId: string, facilityId: string) =>
  db.prepare(`SELECT * FROM search_results WHERE saved_search_id = ? AND facility_id = ?`).get(searchId, facilityId) as ResRow;
const counts = (db: DB, id: string) =>
  db.prepare(`SELECT eligible_count, review_count, removed_count, callable_count FROM saved_searches WHERE id = ?`).get(id) as Record<string, number | null>;

describe("revalidateSearchResults", () => {
  it("classifies stored results: strong → eligible, weak only → needs review, rejected → unsupported; facility status feeds the result", () => {
    const { db, ids, searchId } = seedStoredResults();
    revalidateEvidence(db, { now: new Date(NOW) });
    const n = revalidateSearchResults(db, { now: new Date(NOW) });
    expect(n).toBeGreaterThan(0);
    const strong = resultOf(db, searchId, ids.strong);
    expect(strong).toMatchObject({ review_status: "eligible", match_kind: "workflow_comparison" });
    expect(strong.match_reason).toContain("strong Foods makes crackers, with case packing on site (strong.test, page date unknown).");
    expect(strong.shared_workflow).toBe("Packed product into shipping cases");
    // One stored next-action format (callprep.nextActionLine): routing instruction, then the kind of date; no number.
    expect(strong.next_action).toMatch(/^Site switchboard · Ask for the packaging manager · page date unknown, retrieved Nov 18, 2026$/);
    expect(JSON.parse(strong.original_json!)).toEqual({ match_kind: "company_peer", match_reason: "Original reason", shared_workflow: "Original workflow", next_action: "Original next action" });

    const menu = resultOf(db, searchId, ids.menu);
    expect(menu.review_status).toBe("needs_review");
    expect(JSON.parse(menu.review_reasons_json)[0].code).toBe("weak_evidence_only");
    expect(menu.match_reason).toMatch(/^Needs review — The match rests only on weak evidence: “crackers” — menu link/);
    expect(menu.shared_workflow).toBeNull();

    const neg = resultOf(db, searchId, ids.negated);
    expect(neg.review_status).toBe("unsupported");
    expect(neg.match_kind).toBe("company_peer"); // stored kind kept; the row is hidden behind "Removed by validation"
    expect(JSON.parse(neg.review_reasons_json)[0]).toMatchObject({ code: "rejected_evidence" });
    expect(neg.match_reason).toMatch(/^Removed by validation: “crackers” at this site rests on rejected evidence \(negated/);

    expect(resultOf(db, searchId, ids.twin).review_status).toBe("linked");
    expect(JSON.parse(resultOf(db, searchId, ids.twin).review_reasons_json)[0].code).toBe("linked_same_site");

    const held = resultOf(db, searchId, ids.held);
    expect(held.review_status).toBe("needs_review");
    expect(JSON.parse(held.review_reasons_json)[0].code).toBe("directory_or_map_page");
    expect(held.next_action).toMatch(/^Verify who operates 50 Held St, Oakland, CA 94607 before calling — /);
  });

  it("writes counts as distinct canonical facilities (eligible / callable / review / removed), DNC and linked excluded", () => {
    const { db, searchId } = seedStoredResults();
    revalidateEvidence(db, { now: new Date(NOW) });
    revalidateSearchResults(db, { now: new Date(NOW) });
    // eligible: strong (twin is the same site; dnc excluded) · review: menu, held · removed: negated
    expect(counts(db, searchId)).toEqual({ eligible_count: 1, callable_count: 1, review_count: 2, removed_count: 1 });
  });

  it("is repeatable: a second run changes nothing and original_json keeps the first-seen row", () => {
    const { db, ids, searchId } = seedStoredResults();
    revalidateEvidence(db, { now: new Date(NOW) });
    revalidateSearchResults(db, { now: new Date(NOW) });
    expect(revalidateSearchResults(db, { now: new Date(NOW) })).toBe(0);
    // A later change (a rep confirms the weak row) rewrites the row but never the original.
    db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, decided_at) VALUES ('rd_c', 'search_result', ?, 'confirm', ?)`).run(
      `${searchId}|${ids.menu}`,
      NOW,
    );
    expect(revalidateSearchResults(db, { now: new Date(NOW) })).toBeGreaterThan(0);
    const menu = resultOf(db, searchId, ids.menu);
    expect(menu.review_status).toBe("eligible");
    expect(JSON.parse(menu.original_json!).match_reason).toBe("Original reason");
    expect(counts(db, searchId)).toMatchObject({ eligible_count: 2, review_count: 1 });
    expect(revalidateSearchResults(db, { now: new Date(NOW) })).toBe(0);
  });

  it("rep decisions win: reject removes an eligible row; confirm keeps a held facility's row eligible", () => {
    const { db, ids, searchId } = seedStoredResults();
    const ins = db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, decided_at) VALUES (?, 'search_result', ?, ?, ?)`);
    ins.run("rd_r", `${searchId}|${ids.strong}`, "reject", NOW);
    ins.run("rd_h", `${searchId}|${ids.held}`, "confirm", NOW);
    revalidateEvidence(db, { now: new Date(NOW) });
    revalidateSearchResults(db, { now: new Date(NOW) });
    expect(resultOf(db, searchId, ids.strong)).toMatchObject({ review_status: "unsupported" });
    expect(JSON.parse(resultOf(db, searchId, ids.strong).review_reasons_json)).toEqual([{ code: "rep_rejected", text: "Removed by a rep" }]);
    expect(resultOf(db, searchId, ids.held).review_status).toBe("eligible");
  });

  it("is scope-aware: only the scoped searches (or searches containing the scoped facilities) change", () => {
    const { db, ids, searchId } = seedStoredResults();
    const other = search(db, [ids.negated], crit({ productTerms: ["crackers"] }));
    revalidateEvidence(db, { now: new Date(NOW) });
    revalidateSearchResults(db, { savedSearchIds: [other], now: new Date(NOW) });
    expect(resultOf(db, other, ids.negated).review_status).toBe("unsupported");
    expect(resultOf(db, searchId, ids.negated).original_json).toBeNull();
    expect(counts(db, searchId).eligible_count).toBeNull();
    const third = search(db, [ids.strong], crit({ productTerms: ["crackers"] }));
    revalidateSearchResults(db, { facilityIds: [ids.strong], now: new Date(NOW) });
    expect(resultOf(db, third, ids.strong).review_status).toBe("eligible");
    expect(resultOf(db, searchId, ids.strong).review_status).toBe("eligible");
    expect(counts(db, searchId).eligible_count).toBe(1);
  });

  it("rebuilds criteria from the reference's accepted facts: a client-example product is dropped unless the request names it", () => {
    const db = tmpDb();
    const refOrg = upsertOrganization(db, { name: "Reference Pantry", domain: "ref-pantry.test", provenance: "live" });
    const src = upsertSource(db, { url: "https://ref-pantry.test/fulfillment", title: "Fulfillment", provider: "claude", provenance: "live", retrievedAt: NOW });
    addEvidence(db, {
      subjectType: "organization",
      subjectId: refOrg,
      field: "product",
      claim: "chocolate",
      value: "chocolate",
      status: "published",
      quote: "Experts in shipping temperature sensitive products (e.g., chocolate, freeze damage)",
      sourceId: src,
      observedAt: NOW,
      provenance: "live",
      runId: "run_ref",
    });
    addEvidence(db, { subjectType: "organization", subjectId: refOrg, field: "work_step", claim: "kitting", value: "kitting", status: "published", quote: "We support kitting for variety packs and gift sets.", sourceId: src, observedAt: NOW, provenance: "live", runId: "run_ref" });
    db.prepare(`INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at) VALUES ('brief_ref', NULL, ?, NULL, 'Reference Pantry', 'draft', 'live', ?, '{}', ?, ?)`).run(
      refOrg,
      NOW,
      NOW,
      NOW,
    );
    const choc = plant(db, "choc", { street: "70 Choc St", tags: [["product", "chocolate", "We craft all of our chocolate at our Oakland factory."]] });
    const kitter = plant(db, "kitter", { street: "80 Kit St", tags: [["work_step", "kitting", "Our team assembles custom kitting orders for brands every day."]] });
    const criteria = crit({ productTerms: ["chocolate", "gift sets"], workSteps: ["kitting"], facilityTypes: ["fulfillment_center", "co_packer"] });
    const s1 = search(db, [choc, kitter], criteria, { briefId: "brief_ref", refOrgId: refOrg, runInput: { query: "fulfillment like Reference Pantry", kind: "reference_brief", criteriaHint: { productTerms: ["gift sets"] } } });
    revalidateEvidence(db, { now: new Date(NOW) });
    revalidateSearchResults(db, { now: new Date(NOW) });
    const c1 = resultOf(db, s1, choc);
    expect(c1.review_status).toBe("unsupported");
    expect(JSON.parse(c1.review_reasons_json).map((r: { code: string }) => r.code)).toContain("criterion_dropped");
    const k1 = resultOf(db, s1, kitter);
    expect(k1).toMatchObject({ review_status: "eligible", match_kind: "workflow_comparison" });
    expect(k1.match_reason).toContain("Like Reference Pantry, it runs kitting.");
    // Positive control: when the rep's request names the product it stays a criterion — but a service search
    // still needs the same work step, so the chocolate maker is removed with that reason instead.
    const s2 = search(db, [choc], criteria, { briefId: "brief_ref", refOrgId: refOrg, runInput: { query: "chocolate fulfillment", kind: "reference_brief", criteriaHint: { productTerms: ["chocolate"] } } });
    revalidateSearchResults(db, { savedSearchIds: [s2], now: new Date(NOW) });
    const c2 = resultOf(db, s2, choc);
    expect(c2.review_status).toBe("unsupported");
    expect(JSON.parse(c2.review_reasons_json).map((r: { code: string }) => r.code)).toEqual(["service_needs_step"]);
  });
});
