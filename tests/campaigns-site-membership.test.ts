/**
 * Pilot review fix (finding 9; docs/pilot/IMPLEMENTATION_PLAN.md decisions 2 and 3): campaign membership is per site.
 * When a record that is already a member is later linked to another record as the same site, adding that other record
 * (or any record of the site) reports "Already in" and never adds the site a second time. TEST DATA ONLY: temp DBs,
 * invented names.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { addMembers, addPreview, getCampaignView, planAdd, updateMembers } from "@/lib/campaigns";
import { NOW, count, seedCampaign, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

const TS = "2026-11-18T18:00:00.000Z";
let phoneSeq = 0;
const fac = (name: string) => seedFacility(db, { name, phone: `510-555-${String(3000 + ++phoneSeq).slice(-4)}` }).facilityId;

/** A review links `facilityId` to `canonicalId` as the same site. Linking never moves campaign memberships. */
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

const memberIds = (campaignId: string) => getCampaignView(db, campaignId, NOW)!.members.map((m) => m.facility.id);

describe("membership is checked by site (finding 9)", () => {
  it("a site whose linked record is already a member is 'Already in', in the preview and the commit; the site is never added twice", () => {
    const dock = fac("Delta Test Foods — dock entrance");
    const campaign = seedCampaign(db, "Harbor test plants", [dock]);
    const site = fac("Delta Test Foods");
    link(dock, site);

    const plan = planAdd(db, campaign, [site]);
    expect(plan).toMatchObject({ willAdd: 0, alreadyPresent: 1, alreadyPresentFacilityIds: [site] });
    expect(plan.facilities.map((f) => [f.facilityId, f.canonicalId, f.outcome])).toEqual([[site, site, "already_member"]]);

    // The picker row for the campaign reads "Already in", not "Add 1".
    const row = addPreview(db, [site]).campaigns.find((c) => c.campaignId === campaign)!;
    expect(row).toMatchObject({ willAdd: 0, alreadyPresent: 1 });

    // Committing (twice) adds nothing: one membership for the site remains.
    for (let i = 0; i < 2; i++) expect(addMembers(db, campaign, { facilityIds: [site] }, NOW)).toMatchObject({ added: 0, alreadyPresent: 1 });
    expect(memberIds(campaign)).toEqual([dock]);
    expect(count(db, "campaign_members", "campaign_id = ?", campaign)).toBe(1);
    const view = getCampaignView(db, campaign, NOW)!;
    expect(view.memberCount).toBe(1);
    expect(view.callableCount).toBe(1);
  });

  it("another linked record of the same site, the member record itself, or all of them at once: still one membership", () => {
    const dock = fac("Echo Test Bakery — dock entrance");
    const office = fac("Echo Test Bakery — front office");
    const campaign = seedCampaign(db, "Echo test", [dock]);
    const site = fac("Echo Test Bakery");
    link(dock, site);
    link(office, site);

    // A second linked record maps to the site, which is already present through the dock record.
    expect(planAdd(db, campaign, [office])).toMatchObject({ willAdd: 0, alreadyPresent: 1, alreadyPresentFacilityIds: [site] });
    // The member record itself stands for its site too (the queue lists the site, so that is the id reported).
    expect(planAdd(db, campaign, [dock])).toMatchObject({ willAdd: 0, alreadyPresent: 1, alreadyPresentFacilityIds: [site] });
    // Every record of the site in one request: one "already in", the rest duplicates in the request.
    const all = planAdd(db, campaign, [site, dock, office]);
    expect(all).toMatchObject({ willAdd: 0, alreadyPresent: 1 });
    expect(all.facilities.map((f) => f.outcome)).toEqual(["already_member", "duplicate_in_request", "duplicate_in_request"]);
    expect(addMembers(db, campaign, { facilityIds: [site, dock, office] }, NOW)).toMatchObject({ added: 0, alreadyPresent: 1 });
    expect(memberIds(campaign)).toEqual([dock]);
  });

  it("a removed membership does not count: the site can be added again, once, and other campaigns are unaffected", () => {
    const dock = fac("Foxtrot Test Foods — dock entrance");
    const campaign = seedCampaign(db, "Foxtrot test", [dock]);
    const other = seedCampaign(db, "Other test", []);
    const site = fac("Foxtrot Test Foods");
    link(dock, site);

    // Another campaign has no record of the site: the site is added there.
    expect(addMembers(db, other, { facilityIds: [site] }, NOW)).toMatchObject({ added: 1, alreadyPresent: 0 });

    updateMembers(db, campaign, { remove: [dock] }, NOW);
    expect(planAdd(db, campaign, [site])).toMatchObject({ willAdd: 1, alreadyPresent: 0 });
    expect(addMembers(db, campaign, { facilityIds: [site] }, NOW)).toMatchObject({ added: 1 });
    expect(memberIds(campaign)).toEqual([site]);
    // The removed dock row is kept (history), and a repeat add changes nothing.
    expect(count(db, "campaign_members", "campaign_id = ? AND facility_id = ? AND status = 'removed'", campaign, dock)).toBe(1);
    expect(addMembers(db, campaign, { facilityIds: [dock, site] }, NOW)).toMatchObject({ added: 0, alreadyPresent: 1 });
    expect(memberIds(campaign)).toEqual([site]);
  });
});
