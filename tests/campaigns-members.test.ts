import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, type DB } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { upsertFacility, upsertOrganization, upsertPhone, upsertRoute } from "@/lib/repo";
import { addMembers, createCampaign, getCampaignView, listCampaigns, updateMembers } from "@/lib/campaigns";
import type { CallOutcome } from "@/lib/types";

let db: DB;
let file: string;

beforeEach(() => {
  file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  db = openDb(file);
});

afterEach(() => {
  db.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
});

const NOW = new Date("2026-11-18T18:00:00.000Z");

function facility(name: string, opts: { city?: string; street?: string; zip?: string; phone?: string } = {}): string {
  const orgId = upsertOrganization(db, { name, provenance: "fixture" });
  const id = upsertFacility(db, {
    name,
    operatorOrgId: orgId,
    addressLine: opts.street ?? null,
    city: opts.city ?? "Oakland",
    state: "CA",
    zip: opts.zip ?? null,
    facilityType: "production_plant",
    provenance: "fixture",
    isDemo: true,
  });
  if (opts.phone) {
    const phoneId = upsertPhone(db, { raw: opts.phone, kind: "switchboard", facilityId: id, orgId, provenance: "fixture" });
    upsertRoute(db, { facilityId: id, phoneId, routeType: "facility_switchboard", provenance: "fixture" });
  }
  return id;
}

function activity(facilityId: string, opts: { campaignId?: string | null; at: string; outcome?: CallOutcome; key?: string }): void {
  db.prepare(
    `INSERT INTO call_activities (id, idempotency_key, facility_id, campaign_id, outcome, reached_person, occurred_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `act_${crypto.randomUUID().slice(0, 12)}`,
    opts.key ?? crypto.randomUUID(),
    facilityId,
    opts.campaignId ?? null,
    opts.outcome ?? "no_answer",
    0,
    opts.at,
    opts.at,
  );
}

function savedSearch(name: string): string {
  const id = `ss_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, created_at, updated_at)
     VALUES (?, ?, ?, 'plain', '{}', 'succeeded', 'fixture', ?, ?)`,
  ).run(id, name, name, NOW.toISOString(), NOW.toISOString());
  return id;
}

describe("campaign creation", () => {
  it("creates a campaign with a trimmed name and an empty member list", () => {
    const c = createCampaign(db, { name: "  East Bay   snack plants  " }, NOW);
    expect(c.name).toBe("East Bay snack plants");
    expect(c.memberCount).toBe(0);
    expect(c.members).toEqual([]);
    expect(c.status).toBe("active");
    expect(c.createdAt).toBe(NOW.toISOString());
  });

  it("rejects an empty or over-long name", () => {
    expect(() => createCampaign(db, { name: "   " }, NOW)).toThrow();
    expect(() => createCampaign(db, { name: "x".repeat(81) }, NOW)).toThrow();
    expect(createCampaign(db, { name: "x".repeat(80) }, NOW).name).toHaveLength(80);
  });

  it("allows two campaigns with the same name", () => {
    const a = createCampaign(db, { name: "Callbacks" }, NOW);
    const b = createCampaign(db, { name: "Callbacks" }, NOW);
    expect(a.id).not.toBe(b.id);
    expect(listCampaigns(db)).toHaveLength(2);
  });
});

describe("adding members", () => {
  it("adds the same site once, even when selected twice", () => {
    const a = facility("Harbor Snacks", { phone: "(510) 555-0101" });
    const b = facility("Bayside Bakery", { city: "Alameda" });
    const c = createCampaign(db, { name: "List" }, NOW);

    const first = addMembers(db, c.id, { facilityIds: [a, b, a] }, NOW);
    expect(first.added).toBe(2);
    expect(first.alreadyPresent).toBe(0);
    expect(first.campaign.members.map((m) => m.facility.id)).toEqual([a, b]);

    const again = addMembers(db, c.id, { facilityIds: [a] }, NOW);
    expect(again.added).toBe(0);
    expect(again.alreadyPresent).toBe(1);
    expect(again.campaign.memberCount).toBe(2);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM campaign_members WHERE campaign_id = ?`).get(c.id) as { n: number }).n).toBe(2);
  });

  it("appends new members in request order after existing ones", () => {
    const [a, b, c2, d] = ["A Foods", "B Foods", "C Foods", "D Foods"].map((n) => facility(n));
    const c = createCampaign(db, { name: "Order" }, NOW);
    addMembers(db, c.id, { facilityIds: [b, a] }, NOW);
    const r = addMembers(db, c.id, { facilityIds: [d, b, c2] }, NOW);
    expect(r.added).toBe(2);
    expect(r.alreadyPresent).toBe(1);
    expect(r.campaign.members.map((m) => m.facility.id)).toEqual([b, a, d, c2]);
    const positions = r.campaign.members.map((m) => m.position);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions);
  });

  it("records the saved search a member came from", () => {
    const a = facility("A Foods");
    const s = savedSearch("World Pantry — East Bay matches");
    const c = createCampaign(db, { name: "From search" }, NOW);
    const r = addMembers(db, c.id, { facilityIds: [a], fromSearchId: s }, NOW);
    expect(r.campaign.members[0].addedFromSearch).toEqual({ id: s, name: "World Pantry — East Bay matches" });
  });

  it("rejects unknown facilities and searches without adding anything", () => {
    const a = facility("A Foods");
    const c = createCampaign(db, { name: "Strict" }, NOW);
    let err: unknown;
    try {
      addMembers(db, c.id, { facilityIds: [a, "fac_missing"] }, NOW);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(400);
    expect((err as HttpError).details).toEqual({ missing: ["fac_missing"] });
    expect(getCampaignView(db, c.id, NOW)!.memberCount).toBe(0);
    expect(() => addMembers(db, c.id, { facilityIds: [a], fromSearchId: "ss_nope" }, NOW)).toThrow(HttpError);
    expect(() => addMembers(db, "cmp_nope", { facilityIds: [a] }, NOW)).toThrow(/Campaign not found/);
  });

  it("lets the same site sit in two campaigns with one shared history", () => {
    const a = facility("Shared Site", { phone: "510-555-0102" });
    const c1 = createCampaign(db, { name: "One" }, NOW);
    const c2 = createCampaign(db, { name: "Two" }, NOW);
    addMembers(db, c1.id, { facilityIds: [a] }, NOW);
    addMembers(db, c2.id, { facilityIds: [a] }, NOW);
    activity(a, { campaignId: c1.id, at: "2026-11-17T17:00:00.000Z", outcome: "voicemail" });
    const v2 = getCampaignView(db, c2.id, NOW)!;
    expect(v2.members[0].lastTouch).toEqual({ at: "2026-11-17T17:00:00.000Z", outcome: "voicemail" });
    expect(v2.attemptCount).toBe(0); // the attempt belongs to campaign One
    expect(getCampaignView(db, c1.id, NOW)!.attemptCount).toBe(1);
  });
});

describe("reorder, remove and re-add", () => {
  it("reorders by facility ids and keeps unlisted members after the listed ones", () => {
    const [a, b, c3] = ["A Foods", "B Foods", "C Foods"].map((n) => facility(n));
    const c = createCampaign(db, { name: "Reorder" }, NOW);
    addMembers(db, c.id, { facilityIds: [a, b, c3] }, NOW);
    let v = updateMembers(db, c.id, { order: [c3, a, b] }, NOW);
    expect(v.members.map((m) => m.facility.id)).toEqual([c3, a, b]);
    v = updateMembers(db, c.id, { order: [b] }, NOW);
    expect(v.members.map((m) => m.facility.id)).toEqual([b, c3, a]);
    expect(v.members.map((m) => m.position)).toEqual([1, 2, 3]);
    // Unknown ids are ignored; the same request twice is harmless.
    v = updateMembers(db, c.id, { order: ["fac_unknown", b] }, NOW);
    expect(v.members.map((m) => m.facility.id)).toEqual([b, c3, a]);
  });

  it("removes members and reactivates them at the end when re-added", () => {
    const [a, b, c3] = ["A Foods", "B Foods", "C Foods"].map((n) => facility(n));
    const s = savedSearch("Snack plants");
    const c = createCampaign(db, { name: "Remove" }, NOW);
    addMembers(db, c.id, { facilityIds: [a, b, c3] }, NOW);
    activity(a, { campaignId: c.id, at: "2026-11-16T17:00:00.000Z" });

    let v = updateMembers(db, c.id, { remove: [a] }, NOW);
    expect(v.members.map((m) => m.facility.id)).toEqual([b, c3]);
    expect(v.memberCount).toBe(2);
    // Removing again is a no-op.
    v = updateMembers(db, c.id, { remove: [a] }, NOW);
    expect(v.memberCount).toBe(2);

    const r = addMembers(db, c.id, { facilityIds: [a], fromSearchId: s }, NOW);
    expect(r.added).toBe(1);
    expect(r.alreadyPresent).toBe(0);
    expect(r.campaign.members.map((m) => m.facility.id)).toEqual([b, c3, a]);
    expect(r.campaign.members[2].addedFromSearch?.id).toBe(s);
    // One membership row per (campaign, facility); history kept.
    expect((db.prepare(`SELECT COUNT(*) AS n FROM campaign_members WHERE campaign_id = ? AND facility_id = ?`).get(c.id, a) as { n: number }).n).toBe(1);
    expect(r.campaign.members[2].lastTouch?.at).toBe("2026-11-16T17:00:00.000Z");
  });

  it("applies remove before order in one request", () => {
    const [a, b] = ["A Foods", "B Foods"].map((n) => facility(n));
    const c = createCampaign(db, { name: "Both" }, NOW);
    addMembers(db, c.id, { facilityIds: [a, b] }, NOW);
    const v = updateMembers(db, c.id, { remove: [a], order: [a, b] }, NOW);
    expect(v.members.map((m) => m.facility.id)).toEqual([b]);
    expect(() => updateMembers(db, c.id, {}, NOW)).toThrow();
  });
});

describe("counts and last activity come from stored records", () => {
  it("computes member, callable and attempt counts and the latest saved outcome", () => {
    const callable = facility("Callable Co", { phone: "(510) 555-0103" });
    const noPhone = facility("No Phone Co");
    const other = facility("Elsewhere Co", { phone: "(510) 555-0104" });
    const c = createCampaign(db, { name: "Counts" }, NOW);
    const otherCampaign = createCampaign(db, { name: "Other" }, NOW);
    addMembers(db, c.id, { facilityIds: [callable, noPhone] }, NOW);
    addMembers(db, otherCampaign.id, { facilityIds: [other, callable] }, NOW);

    activity(callable, { campaignId: c.id, at: "2026-11-10T17:00:00.000Z", outcome: "no_answer" });
    activity(callable, { campaignId: c.id, at: "2026-11-12T17:00:00.000Z", outcome: "gatekeeper" });
    activity(noPhone, { campaignId: c.id, at: "2026-11-11T17:00:00.000Z", outcome: "voicemail" });
    // Later activity in another campaign: not this campaign's attempt, but it is the site's last touch.
    activity(callable, { campaignId: otherCampaign.id, at: "2026-11-14T17:00:00.000Z", outcome: "callback_agreed" });
    // Imported CRM history never counts as an attempt.
    activity(noPhone, { campaignId: c.id, at: "2026-11-15T17:00:00.000Z", outcome: "referral", key: "import:abc123" });
    // A due callback from elsewhere worked inside this campaign's block: an attempt here, but not a member's activity.
    activity(other, { campaignId: c.id, at: "2026-11-13T17:00:00.000Z", outcome: "no_answer" });

    const v = getCampaignView(db, c.id, NOW)!;
    expect(v.memberCount).toBe(2);
    expect(v.callableCount).toBe(1);
    expect(v.attemptCount).toBe(4);
    expect(v.lastActivityAt).toBe("2026-11-12T17:00:00.000Z");
    const byId = new Map(v.members.map((m) => [m.facility.id, m]));
    expect(byId.get(callable)!.lastTouch).toEqual({ at: "2026-11-14T17:00:00.000Z", outcome: "callback_agreed" });
    expect(byId.get(callable)!.facility.callable).toBe(true);
    expect(byId.get(noPhone)!.facility.callable).toBe(false);

    const list = listCampaigns(db);
    const summary = list.find((s) => s.id === c.id)!;
    expect(summary).toMatchObject({ memberCount: 2, callableCount: 1, attemptCount: 4, lastActivityAt: "2026-11-12T17:00:00.000Z", dueCallbackCount: 0 });
    expect(list.find((s) => s.id === otherCampaign.id)).toMatchObject({ memberCount: 2, callableCount: 2, attemptCount: 1 });

    // Removing a member drops it from counts; its history stays.
    const after = updateMembers(db, c.id, { remove: [noPhone] }, NOW);
    expect(after.memberCount).toBe(1);
    expect(after.attemptCount).toBe(4);
  });

  it("shows the earliest open follow-up for each member", () => {
    const a = facility("Follow Co", { phone: "(510) 555-0105" });
    const c = createCampaign(db, { name: "Follow" }, NOW);
    addMembers(db, c.id, { facilityIds: [a] }, NOW);
    const insert = db.prepare(
      `INSERT INTO follow_ups (id, facility_id, kind, due_at, due_timezone, due_local, action, status, created_at, updated_at)
       VALUES (?, ?, 'callback', ?, 'America/Los_Angeles', ?, ?, ?, ?, ?)`,
    );
    insert.run("fu_late", a, "2026-11-20T18:00:00.000Z", "2026-11-20T10:00", "Call back", "open", NOW.toISOString(), NOW.toISOString());
    insert.run("fu_early", a, "2026-11-18T17:00:00.000Z", "2026-11-18T09:00", "Ask for packaging lead", "open", NOW.toISOString(), NOW.toISOString());
    insert.run("fu_done", a, "2026-11-01T17:00:00.000Z", "2026-11-01T09:00", "Old", "done", NOW.toISOString(), NOW.toISOString());
    const m = getCampaignView(db, c.id, NOW)!.members[0];
    expect(m.openFollowUp?.id).toBe("fu_early");
    expect(m.openFollowUp?.isDue).toBe(true);
    // Pilot pass K11: the list counts the callbacks due now (the late one is not due yet; the done one is closed).
    expect(listCampaigns(db, NOW).find((x) => x.id === c.id)?.dueCallbackCount).toBe(1);
  });

  it("returns null for an unknown campaign", () => {
    expect(getCampaignView(db, "cmp_unknown", NOW)).toBeNull();
    expect(listCampaigns(db)).toEqual([]);
  });
});

describe("credibility review: held and mapped facilities (decision 5)", () => {
  /** Review state as the revalidation pass writes it (TEST DATA ONLY). */
  function review(id: string, status: "needs_review" | "linked", reason: string): void {
    db.prepare(`UPDATE facilities SET review_status = ?, review_reasons_json = ? WHERE id = ?`).run(status, JSON.stringify([{ code: "test", text: reason }]), id);
  }
  function link(facilityId: string, canonicalId: string): void {
    db.prepare(
      `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, signals_json, created_at, updated_at)
       VALUES (?, ?, ?, 'same_site', 'auto', '{}', ?, ?)`,
    ).run(`fl_${facilityId}`, facilityId, canonicalId, NOW.toISOString(), NOW.toISOString());
    review(facilityId, "linked", "Same site as the canonical record.");
  }

  it("holds facilities that need review (with the reason) and adds the rest; a second add reports them again without duplicates", () => {
    const ok = facility("Eligible Test Bakery", { street: "1 Test St", zip: "94607", phone: "510-555-0301" });
    const held = facility("Best 30 Test Bakeries with Reviews", { street: "2 Test St", zip: "94607", phone: "510-555-0302" });
    review(held, "needs_review", "Identity unresolved: a directory page, not one business.");
    const c = createCampaign(db, { name: "Held test" }, NOW);
    const first = addMembers(db, c.id, { facilityIds: [ok, held] }, NOW);
    expect(first).toMatchObject({ added: 1, alreadyPresent: 0, mapped: [] });
    expect(first.held).toEqual([{ facilityId: held, name: "Best 30 Test Bakeries with Reviews", reason: "Identity unresolved: a directory page, not one business." }]);
    expect(first.campaign.memberCount).toBe(1);
    const second = addMembers(db, c.id, { facilityIds: [ok, held] }, NOW);
    expect(second).toMatchObject({ added: 0, alreadyPresent: 1 });
    expect(second.held?.map((h) => h.facilityId)).toEqual([held]);
    // Once a rep confirms the site, it can be added.
    db.prepare(`UPDATE facilities SET review_status = 'eligible', review_reasons_json = '[]' WHERE id = ?`).run(held);
    expect(addMembers(db, c.id, { facilityIds: [held] }, NOW)).toMatchObject({ added: 1, held: [] });
  });

  it("maps a linked duplicate to its canonical facility: selecting both adds one member", () => {
    const canonical = facility("Cocoa Test Works — Berkeley", { street: "3100 Test Pablo Ave, Suite 170", zip: "94702", phone: "510-555-0303" });
    const dup = facility("Connect — Berkeley site", { street: "3100 Test Pablo Ave", zip: "94702" });
    link(dup, canonical);
    const c = createCampaign(db, { name: "Mapped test" }, NOW);
    const res = addMembers(db, c.id, { facilityIds: [dup, canonical] }, NOW);
    expect(res).toMatchObject({ added: 1, alreadyPresent: 0, held: [] });
    expect(res.mapped).toEqual([{ fromFacilityId: dup, toFacilityId: canonical }]);
    expect(getCampaignView(db, c.id, NOW)!.members.map((m) => m.facility.id)).toEqual([canonical]);
    // Adding the linked record alone again is a duplicate of the canonical member.
    expect(addMembers(db, c.id, { facilityIds: [dup] }, NOW)).toMatchObject({ added: 0, alreadyPresent: 1, mapped: [{ fromFacilityId: dup, toFacilityId: canonical }] });
  });

  it("never removes an existing member when its facility is later flagged for review", () => {
    const a = facility("Already Added Test Plant", { street: "4 Test St", zip: "94607", phone: "510-555-0304" });
    const c = createCampaign(db, { name: "Kept test" }, NOW);
    addMembers(db, c.id, { facilityIds: [a] }, NOW);
    review(a, "needs_review", "Possible duplicate of another record.");
    const res = addMembers(db, c.id, { facilityIds: [a] }, NOW);
    expect(res).toMatchObject({ added: 0, alreadyPresent: 1, held: [] });
    expect(getCampaignView(db, c.id, NOW)!.members.map((m) => m.facility.id)).toEqual([a]);
  });
});
