/**
 * One actionable facility per site (spec §3 row 2: "present one actionable facility with both evidence trails"; "Preserve
 * … campaign membership, notes, callbacks, and history"): when two records are linked as the same site, the canonical
 * record carries both records' routes, contacts, call history and follow-ups, a campaign that holds either record
 * queues the site, and callable counts follow — even after a rep entry on the other record moves the canonical choice.
 * TEST DATA ONLY: invented businesses on *.example domains; temp databases (never ./data).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";

vi.mock("server-only", () => ({}));

import { getFacilityDetail, upsertFacilityContact } from "@/lib/calls/facility";
import { getQueue } from "@/lib/calls/queue";
import { saveCall } from "@/lib/calls/save";
import { getCampaignView, listCampaigns } from "@/lib/campaigns";
import { facilityCard, routeViews, searchCounts } from "@/lib/read";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { upsertContact } from "@/lib/repo";
import { reviewDb, seedSite } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");
let db: DB;
let cleanup: () => void;
beforeEach(() => {
  ({ db, cleanup } = reviewDb());
});
afterEach(() => cleanup());

function seed() {
  const curated = seedSite(db, {
    name: "Cocoa Works Chocolate — Berkeley",
    org: { name: "Cocoa Works Chocolate", domain: "cocoaworks.example" },
    address: "3100 Test Pablo Avenue, Suite 170",
    city: "Berkeley",
    zip: "94702",
    provenance: "saved",
    savedEvidence: true,
    source: { url: "https://cocoaworks.example/pages/our-factory", title: "Our Factory — Cocoa Works Chocolate" },
    phone: { raw: "510-555-0141", routeType: "facility_switchboard", label: "Factory front desk" },
  });
  const pageLabel = seedSite(db, {
    name: "Connect — Berkeley site",
    org: { name: "Connect" },
    address: "3100 Test Pablo Avenue",
    city: "Berkeley",
    zip: "94702",
    source: { url: "https://cocoaworks.example/pages/connect", title: "Connect" },
  });
  const lead = upsertContact(db, { facilityId: curated.facilityId, fullName: "Brad Testman", title: "Packaging lead", roleCategory: "packaging", provenance: "saved" });
  const ts = NOW.toISOString();
  db.prepare(`INSERT INTO campaigns (id, name, status, created_at, updated_at) VALUES ('cmp_site', 'Site campaign', 'active', ?, ?)`).run(ts, ts);
  db.prepare(`INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_at) VALUES ('cm_site', 'cmp_site', ?, 1, 'active', ?)`).run(curated.facilityId, ts);
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
     VALUES ('ss_site', 'Test list', 'Test list', 'saved_records', '{}', 'succeeded', 'fixture', 2, ?, ?, ?)`,
  ).run(ts, ts, ts);
  [curated.facilityId, pageLabel.facilityId].forEach((fid, i) =>
    db
      .prepare(
        `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
         VALUES (?, 'ss_site', ?, ?, 'workflow_comparison', 'Listed in the test list.', 'fixture', ?)`,
      )
      .run(`ss_site_r${i}`, fid, i + 1, ts),
  );
  revalidateWorkspace(db, NOW);
  return { curated: curated.facilityId, pageLabel: pageLabel.facilityId, lead, curatedRoute: curated };
}

const canonicalOfPair = () =>
  (db.prepare(`SELECT facility_id, canonical_facility_id FROM facility_links WHERE relation = 'same_site'`).get() as { facility_id: string; canonical_facility_id: string } | undefined) ?? null;

describe("a same-site pair is one actionable facility", () => {
  it("control: the curated record is canonical and callable; the campaign queues it", () => {
    const s = seed();
    expect(canonicalOfPair()).toEqual({ facility_id: s.pageLabel, canonical_facility_id: s.curated });
    expect(getQueue(db, "cmp_site", NOW).items.map((i) => i.facilityId)).toEqual([s.curated]);
  });

  it("after a rep enters a number on the other record (the canonical choice moves), nothing of the site is lost", () => {
    const s = seed();
    // An unanswered call on the curated record with a note, before anything changes (it does not confirm the site).
    const routeId = routeViews(db, s.curated).find((r) => r.phone)!.id;
    saveCall(db, { idempotencyKey: "k-site-1", facilityId: s.curated, routeId, outcome: "no_answer", notes: "Front desk: call back after 10." }, NOW);
    upsertFacilityContact(db, s.pageLabel, { phone: "510-555-0199", routeType: "facility_switchboard", source: "rep_confirmed", note: "Front desk number" }, NOW);
    const link = canonicalOfPair()!;
    expect(link).toBeTruthy();
    // The rep-confirmed record is now canonical; the curated record (with the route, contact, call and campaign) is linked.
    expect(link).toEqual({ facility_id: s.curated, canonical_facility_id: s.pageLabel });
    const canonical = link.canonical_facility_id;
    const other = link.facility_id;
    expect([canonical, other].sort()).toEqual([s.curated, s.pageLabel].sort());

    // The canonical record shows both records' routes, contacts and call history.
    const d = getFacilityDetail(db, canonical, NOW);
    const phones = d.routes.map((r) => r.phone?.display).filter(Boolean);
    expect(phones).toEqual(expect.arrayContaining(["(510) 555-0141", "(510) 555-0199"]));
    expect(d.contacts.map((c) => c.fullName)).toContain("Brad Testman");
    expect(d.history.map((h) => h.notes)).toContain("Front desk: call back after 10.");
    expect(d.campaigns.map((c) => c.id)).toContain("cmp_site");
    expect(facilityCard(db, canonical)!.callable).toBe(true);

    // The campaign that holds the curated record still queues the site and counts it callable.
    const q = getQueue(db, "cmp_site", NOW);
    expect(q.items.map((i) => i.facilityId)).toEqual([canonical]);
    expect(q.excluded.needsContactRoute).toEqual([]);
    expect(getCampaignView(db, "cmp_site", NOW)!.callableCount).toBe(1);
    expect(listCampaigns(db).find((c) => c.id === "cmp_site")!.callableCount).toBe(1);
    // Counts: one callable site.
    expect(searchCounts(db, ["ss_site"]).get("ss_site")).toMatchObject({ callable: 1 });

    // A call from the canonical record through the other record's route is accepted.
    const viaOther = d.routes.find((r) => r.facilityId !== canonical && r.phone)!;
    expect(() => saveCall(db, { idempotencyKey: "k-site-2", facilityId: canonical, routeId: viaOther.id, outcome: "no_answer" }, NOW)).not.toThrow();
  });
});
