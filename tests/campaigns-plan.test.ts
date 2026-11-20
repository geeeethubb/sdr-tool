/**
 * Pilot pass BP7 (docs/pilot/IMPLEMENTATION_PLAN.md decision 3): one planner for the add preview and the commit;
 * create-with-members is atomic and idempotent per picker requestKey (migration 4 create_key). Notes report, never
 * block: out-of-territory, reference and do-not-contact sites stay addable. TEST DATA ONLY: temp DBs, invented names.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";
import type { AddPreview, CreateCampaignWithMembersResponse } from "@/lib/api-types";
import { HttpError } from "@/lib/http";
import { addMembers, addPreview, createCampaign, createCampaignWithMembers, listCampaigns, planAdd } from "@/lib/campaigns";
import { NOW, count, seedCampaign, seedFacility, tmpDb } from "./calls-fixtures";

const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/db").DB }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));

import * as campaignsRoute from "@/app/api/campaigns/route";
import * as previewRoute from "@/app/api/campaigns/add-preview/route";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
  h.db = db;
});
afterEach(() => cleanup());

const TS = "2026-11-18T18:00:00.000Z";
const noParams = { params: Promise.resolve({}) };
let phoneSeq = 0;
const fac = (name: string, o: { territory?: "inside" | "outside" | "unverified"; phone?: boolean } = {}) =>
  seedFacility(db, { name, territory: o.territory, phone: o.phone === false ? null : `510-555-${String(2000 + ++phoneSeq).slice(-4)}` });

function hold(facilityId: string, text = "Identity unresolved: a map page."): void {
  db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ? WHERE id = ?`).run(JSON.stringify([{ code: "directory_or_map_page", text }]), facilityId);
}

function link(facilityId: string, canonicalId: string): void {
  db.prepare(`INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, created_at, updated_at) VALUES (?, ?, ?, 'same_site', 'rep', ?, ?)`).run(
    `fl_${facilityId}`,
    facilityId,
    canonicalId,
    TS,
    TS,
  );
  db.prepare(`UPDATE facilities SET review_status = 'linked' WHERE id = ?`).run(facilityId);
}

function savedSearch(id: string, name: string, results: [string, string][] = []): string {
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, created_at, updated_at)
     VALUES (?, ?, ?, 'plain', '{}', 'succeeded', 'fixture', ?, ?, ?)`,
  ).run(id, name, name, results.length, TS, TS);
  results.forEach(([fid, status], i) =>
    db
      .prepare(
        `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, review_status, review_reasons_json, provenance, created_at)
         VALUES (?, ?, ?, ?, 'company_peer', 'Makes crackers.', ?, '[]', 'fixture', ?)`,
      )
      .run(`sr_${id}_${i}`, id, fid, i + 1, status, TS),
  );
  return id;
}

const post = (body: unknown) =>
  campaignsRoute.POST(new Request("http://localhost/api/campaigns", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), noParams);
const preview = (qs: string) => previewRoute.GET(new Request(`http://localhost/api/campaigns/add-preview${qs}`), noParams);

describe("planAdd and the preview (decision 3)", () => {
  it("the preview's counts are the commit's counts for the same input", () => {
    const [a, b, held] = [fac("Alpha Test Snacks"), fac("Bravo Test Bakery"), fac("Map Test Page")];
    hold(held.facilityId);
    const ids = [a.facilityId, b.facilityId, held.facilityId, a.facilityId];
    const p = planAdd(db, null, ids);
    expect(p).toMatchObject({ campaignId: null, willAdd: 2, alreadyPresent: 0, unknown: [] });
    expect(p.held).toEqual([{ facilityId: held.facilityId, name: "Map Test Page", reason: "Identity unresolved: a map page." }]);
    const res = createCampaignWithMembers(db, { name: "Commit", facilityIds: ids, requestKey: "key-commit-1" }, NOW);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ created: true, added: p.willAdd, alreadyPresent: p.alreadyPresent, held: p.held, mapped: p.mapped });
    expect(res.body.campaign.memberCount).toBe(2);
    // The same plan against the new campaign: nothing left to add, the two members already present.
    const again = planAdd(db, res.body.campaign.id, ids);
    expect(again).toMatchObject({ willAdd: 0, alreadyPresent: 2, alreadyPresentFacilityIds: [a.facilityId, b.facilityId] });
    expect(addMembers(db, res.body.campaign.id, { facilityIds: ids }, NOW)).toMatchObject({ added: 0, alreadyPresent: 2, alreadyPresentFacilityIds: [a.facilityId, b.facilityId] });
  });

  it("a linked pair adds one member (the canonical site); unknown ids are listed, never counted", () => {
    const canon = fac("Delta Test Foods");
    const rec = fac("Delta Test Foods — dock entrance");
    link(rec.facilityId, canon.facilityId);
    const p = planAdd(db, null, [rec.facilityId, canon.facilityId, "fac_missing"]);
    expect(p.willAdd).toBe(1);
    expect(p.mapped).toEqual([{ fromFacilityId: rec.facilityId, toFacilityId: canon.facilityId }]);
    expect(p.unknown).toEqual(["fac_missing"]);
    expect(p.facilities.map((f) => f.outcome)).toEqual(["add", "duplicate_in_request"]);
    const res = createCampaignWithMembers(db, { name: "Linked", facilityIds: [rec.facilityId, canon.facilityId] }, NOW);
    expect(res.body.campaign.members.map((m) => m.facility.id)).toEqual([canon.facilityId]);
  });

  it("out-of-territory, reference, do-not-contact, customer and no-number sites are added with a note (rules unchanged)", () => {
    const out = fac("Oscar Test Plant", { territory: "outside" });
    const ref = fac("Reference Test Crackers — Reno plant", { territory: "outside" });
    const dnc = fac("Quiet Test Foods");
    const cust = fac("Customer Test Foods");
    const nonum = fac("Numberless Test Foods", { phone: false });
    db.prepare(`UPDATE organizations SET dnc = 1 WHERE id = ?`).run(dnc.orgId);
    db.prepare(`UPDATE organizations SET crm_status = 'customer' WHERE id = ?`).run(cust.orgId);
    db.prepare(`INSERT INTO briefs (id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at) VALUES ('br_ref', ?, ?, 'q', 'ready', 'fixture', ?, '{}', ?, ?)`).run(
      ref.orgId,
      ref.facilityId,
      TS,
      TS,
      TS,
    );
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, reference_brief_id, criteria_json, status, provenance, created_at, updated_at) VALUES ('ss_seeded', 'Seeded', 'q', 'reference_brief', 'br_ref', '{}', 'succeeded', 'fixture', ?, ?)`,
    ).run(TS, TS);
    const ids = [out.facilityId, ref.facilityId, dnc.facilityId, cust.facilityId, nonum.facilityId];
    const p = planAdd(db, null, ids);
    expect(p.willAdd).toBe(5);
    const notes = Object.fromEntries(p.facilities.map((f) => [f.facilityId, f.notes]));
    expect(notes[out.facilityId]).toEqual(["outside_territory"]);
    expect(notes[ref.facilityId]).toEqual(["reference_site"]);
    expect(notes[dnc.facilityId]).toEqual(["do_not_contact"]);
    expect(notes[cust.facilityId]).toEqual(["customer"]);
    expect(notes[nonum.facilityId]).toEqual(["needs_number"]);
    expect(p.noted).toEqual({ outside_territory: 1, reference_site: 1, do_not_contact: 1, customer: 1, needs_number: 1 });
    const res = createCampaignWithMembers(db, { name: "Everything", facilityIds: ids }, NOW);
    expect(res.body.added).toBe(5);
  });

  it("a facility held in the source search carries held_in_search; the suggested name is the stored search name verbatim", () => {
    const a = fac("Alpha Test Snacks");
    const b = fac("Bravo Test Bakery");
    savedSearch("ss_snack", "Test Harbor snack & bakery plants", [
      [a.facilityId, "eligible"],
      [b.facilityId, "needs_review"],
    ]);
    const v: AddPreview = addPreview(db, [a.facilityId, b.facilityId], "ss_snack");
    expect(v.suggestedName).toBe("Test Harbor snack & bakery plants");
    expect(v.fromSearch).toEqual({ id: "ss_snack", name: "Test Harbor snack & bakery plants" });
    expect(v.newCampaign.facilities.find((f) => f.facilityId === b.facilityId)?.notes).toEqual(["held_in_search"]);
    // One facility, no source search: its own name; several with none: no suggestion.
    expect(addPreview(db, [a.facilityId]).suggestedName).toBe("Alpha Test Snacks");
    expect(addPreview(db, [a.facilityId, b.facilityId]).suggestedName).toBeNull();
    expect(addPreview(db, [a.facilityId], "ss_unknown").fromSearch).toBeNull();
    // One plan per active campaign (most recent activity first).
    const camp = seedCampaign(db, "Existing", [a.facilityId]);
    const withCampaign = addPreview(db, [a.facilityId, b.facilityId], "ss_snack");
    expect(withCampaign.campaigns).toEqual([expect.objectContaining({ campaignId: camp, name: "Existing", willAdd: 1, alreadyPresent: 1 })]);
  });
});

describe("create with members (atomic, idempotent)", () => {
  it("the same requestKey twice creates one campaign; the replay returns the ORIGINAL counts with created: false and 200", async () => {
    const a = fac("Alpha Test Snacks");
    const b = fac("Bravo Test Bakery");
    const held = fac("Map Test Page");
    hold(held.facilityId);
    const body = { name: "Test Harbor snack & bakery plants", facilityIds: [a.facilityId, b.facilityId, held.facilityId], requestKey: "picker-0001" };
    const first = await post(body);
    expect(first.status).toBe(201);
    const one = (await first.json()) as CreateCampaignWithMembersResponse;
    expect(one).toMatchObject({ created: true, added: 2, alreadyPresent: 0 });
    expect(one.held).toHaveLength(1);
    const second = await post(body);
    expect(second.status).toBe(200);
    const two = (await second.json()) as CreateCampaignWithMembersResponse;
    expect(two.created).toBe(false);
    expect(two.campaign.id).toBe(one.campaign.id);
    expect({ added: two.added, alreadyPresent: two.alreadyPresent, held: two.held, mapped: two.mapped }).toEqual({
      added: one.added,
      alreadyPresent: one.alreadyPresent,
      held: one.held,
      mapped: one.mapped,
    });
    expect(two.plan?.willAdd).toBe(2);
    expect(count(db, "campaigns")).toBe(1);
    expect(count(db, "campaign_members")).toBe(2);
  });

  it("nothing to add → 409 nothing_to_add with the plan; no campaign row, and the key stays usable", async () => {
    const held = fac("Map Test Page");
    hold(held.facilityId);
    const res = await post({ name: "Held only", facilityIds: [held.facilityId], requestKey: "picker-0002" });
    expect(res.status).toBe(409);
    const err = await res.json();
    expect(err.code).toBe("nothing_to_add");
    expect(err.error).toBe("Nothing to add: 1 held for review");
    expect(err.details).toMatchObject({ willAdd: 0, held: [{ facilityId: held.facilityId }] });
    expect(count(db, "campaigns")).toBe(0);
    expect(count(db, "audit_log", "entity_type = 'campaign'")).toBe(0);
    const ok = fac("Alpha Test Snacks");
    const later = await post({ name: "Held only", facilityIds: [ok.facilityId], requestKey: "picker-0002" });
    expect(later.status).toBe(201);
  });

  it("a failure inside the transaction leaves no campaign behind", () => {
    const a = fac("Alpha Test Snacks");
    expect(() => createCampaignWithMembers(db, { name: "Broken", facilityIds: [a.facilityId, "fac_missing"], requestKey: "picker-0003" }, NOW)).toThrow(HttpError);
    expect(count(db, "campaigns")).toBe(0);
    expect(count(db, "campaign_members")).toBe(0);
    expect(createCampaignWithMembers(db, { name: "Fixed", facilityIds: [a.facilityId], requestKey: "picker-0003" }, NOW).status).toBe(201);
  });

  it("two campaigns may share a name; validation errors are 400", async () => {
    const a = fac("Alpha Test Snacks");
    createCampaign(db, { name: "Same name" }, NOW);
    expect((await post({ name: "Same name", facilityIds: [a.facilityId] })).status).toBe(201);
    expect(listCampaigns(db, NOW).filter((c) => c.name === "Same name")).toHaveLength(2);
    expect((await post({ name: "x".repeat(81), facilityIds: [a.facilityId] })).status).toBe(400);
    expect((await post({ name: "Ok", facilityIds: [] })).status).toBe(400);
    expect((await post({ name: "Ok", facilityIds: Array.from({ length: 201 }, (_, i) => `f${i}`) })).status).toBe(400);
    expect((await post({ name: "Ok", facilityIds: [a.facilityId], requestKey: "bad key!" })).status).toBe(400);
    // Without facilityIds the old shape is unchanged: a CampaignView, 201.
    const plain = await post({ name: "Plain" });
    expect(plain.status).toBe(201);
    expect(await plain.json()).toMatchObject({ name: "Plain", memberCount: 0, members: [] });
  });
});

describe("GET /api/campaigns/add-preview", () => {
  it("is read-only and validates the id list", async () => {
    const a = fac("Alpha Test Snacks");
    const before = count(db, "campaigns") + count(db, "campaign_members") + count(db, "audit_log");
    const ok = await preview(`?ids=${a.facilityId},fac_missing&from=ss_none`);
    expect(ok.status).toBe(200);
    const v = (await ok.json()) as AddPreview;
    expect(v.newCampaign).toMatchObject({ willAdd: 1, unknown: ["fac_missing"] });
    expect(v.fromSearch).toBeNull();
    expect(count(db, "campaigns") + count(db, "campaign_members") + count(db, "audit_log")).toBe(before);
    expect((await preview("")).status).toBe(400);
    expect((await preview(`?ids=${a.facilityId},,x`)).status).toBe(400);
    expect((await preview(`?ids=${Array.from({ length: 201 }, (_, i) => `f${i}`).join(",")}`)).status).toBe(400);
  });
});
