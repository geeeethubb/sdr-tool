/**
 * Review fixes in the calls area:
 * - a number's identity is E.164 + extension (a referral's "main line x12" never changes the shared switchboard);
 * - a new referral revives a pairing that an earlier wrong-person outcome retired;
 * - referrals do not pull facilities into another campaign's queue.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { computeQueue } from "@/lib/calls/queue";
import { restoreNumber, retireNumber } from "@/lib/calls/retire";
import { updateRouteStatus } from "@/lib/calls/facility";
import { routeViews } from "@/lib/read";
import { upsertPhone } from "@/lib/repo";
import { stableId } from "@/lib/util/ids";
import { NOW, at, call, count, seedCampaign, seedContact, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

const phoneStatus = (id: string) => (db.prepare(`SELECT status FROM phone_numbers WHERE id = ?`).get(id) as { status: string }).status;

describe("phone identity is E.164 + extension", () => {
  it("a referral's direct extension on the main line is its own number; the switchboard keeps dialing the main line", () => {
    const s = seedFacility(db, { name: "Extension Plant", phone: "(510) 555-0100" });
    const camp = seedCampaign(db, "Ext", [s.facilityId]);
    const before = computeQueue(db, { campaignId: camp, now: NOW }).items[0];
    expect(before.route?.telUri).toBe("tel:+15105550100");

    const res = saveCall(
      db,
      call(s.facilityId, "referral", {
        routeId: s.routeId,
        campaignId: camp,
        answeredBy: "Receptionist",
        referral: { referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Packaging lead", askForPhone: "(510) 555-0100 x12" },
      }),
      NOW,
    );

    expect(count(db, "phone_numbers")).toBe(2);
    const routes = routeViews(db, s.facilityId);
    const board = routes.find((r) => r.id === s.routeId)!;
    const dana = routes.find((r) => r.contactId === res.createdContactId)!;
    expect(board.phone).toMatchObject({ id: s.phoneId, e164: "+15105550100", extension: null, status: "active" });
    expect(dana.routeType).toBe("direct_line");
    expect(dana.phone).toMatchObject({ e164: "+15105550100", extension: "12", kind: "direct" });
    expect(dana.phone!.id).not.toBe(s.phoneId);

    // Another contact asked for through the switchboard still dials the main line, with no extension.
    const q = computeQueue(db, { campaignId: camp, now: at("2026-11-18T19:00:00Z") });
    const item = q.items.find((i) => i.facilityId === s.facilityId)!;
    expect(item.route?.telUri).toBe("tel:+15105550100;ext=12"); // the referral's direct line is the best route for Dana
    expect(item.fallbackRoute?.telUri).toBe("tel:+15105550100"); // the main line is a different number, so it is the fallback
    expect(routes.filter((r) => r.phone?.id === s.phoneId).every((r) => r.phone?.extension === null)).toBe(true);
  });

  it("upsertPhone keeps the main line and each extension apart in either order, with stable ids", () => {
    const ext = upsertPhone(db, { raw: "510-555-0110 ext. 214", provenance: "fixture" })!;
    const main = upsertPhone(db, { raw: "(510) 555-0110", provenance: "fixture" })!;
    expect(main).not.toBe(ext);
    expect(main).toBe(stableId("ph", "+15105550110")); // ids of plain numbers are unchanged
    expect(ext).toBe(stableId("ph", "+15105550110;ext=214"));
    expect(upsertPhone(db, { raw: "+1 510 555 0110 x214", provenance: "fixture" })).toBe(ext);
    expect(upsertPhone(db, { raw: "510.555.0110", provenance: "fixture" })).toBe(main);
    const rows = db.prepare(`SELECT id, extension FROM phone_numbers ORDER BY extension`).all();
    expect(rows).toEqual([
      { id: main, extension: "" },
      { id: ext, extension: "214" },
    ]);
    // The schema enforces one row per (e164, extension).
    expect(() =>
      db
        .prepare(`INSERT INTO phone_numbers (id, e164, display, extension, provenance, created_at, updated_at) VALUES ('dup', '+15105550110', 'x', '214', 'manual', 'n', 'n')`)
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it("a dialed number with an extension resolves to that extension's row, not the main line", () => {
    const s = seedFacility(db, { name: "Dialed Ext Plant", phone: "(510) 555-0120" });
    const ext = upsertPhone(db, { raw: "(510) 555-0120 x7", kind: "direct", facilityId: s.facilityId, provenance: "manual" })!;
    const a = saveCall(db, call(s.facilityId, "no_answer", { dialedNumber: "510-555-0120 x7" }), NOW);
    const b = saveCall(db, call(s.facilityId, "no_answer", { dialedNumber: "510-555-0120" }), NOW);
    const rows = db.prepare(`SELECT id, phone_id, dialed_number FROM call_activities`).all() as { id: string; phone_id: string; dialed_number: string }[];
    expect(rows.find((r) => r.id === a.activity.id)).toMatchObject({ phone_id: ext, dialed_number: "(510) 555-0120 x7" });
    expect(rows.find((r) => r.id === b.activity.id)).toMatchObject({ phone_id: s.phoneId, dialed_number: "(510) 555-0120" });
  });

  it("the dialer's bare E.164 is recorded with the dialed extension", () => {
    const s = seedFacility(db, { name: "Bare Dial Plant", phone: "(510) 555-0125 x31", phoneKind: "direct", routeType: "direct_line" });
    const res = saveCall(db, call(s.facilityId, "voicemail", { routeId: s.routeId, phoneId: s.phoneId, dialedNumber: "+15105550125" }), NOW);
    expect((db.prepare(`SELECT dialed_number FROM call_activities WHERE id = ?`).get(res.activity.id) as { dialed_number: string }).dialed_number).toBe(
      "(510) 555-0125 x31",
    );
  });

  it("a disconnected extension leaves the main line working for everyone else", () => {
    const s = seedFacility(db, { name: "Dead Ext Plant", phone: "(510) 555-0130" });
    const res = saveCall(
      db,
      call(s.facilityId, "referral", { routeId: s.routeId, referral: { referrerRole: "Receptionist", askForName: "Dana", askForPhone: "(510) 555-0130 x12" } }),
      at("2026-11-17T18:00:00Z"),
    );
    const danaRoute = routeViews(db, s.facilityId).find((r) => r.contactId === res.createdContactId)!;
    saveCall(db, call(s.facilityId, "wrong_number", { routeId: danaRoute.id, numberDisconnected: true }), NOW);

    const routes = routeViews(db, s.facilityId);
    expect(routes.find((r) => r.id === danaRoute.id)).toMatchObject({ status: "retired", retiredReason: "disconnected", callable: false });
    expect(routes.find((r) => r.id === s.routeId)).toMatchObject({ status: "active", callable: true });
    expect(phoneStatus(s.phoneId!)).toBe("active");
    expect(phoneStatus(danaRoute.phone!.id)).toBe("disconnected");
  });

  it("a disconnected main line retires its extensions too (the trunk is dead); restoring the main line brings them back", () => {
    const s = seedFacility(db, { name: "Dead Trunk Plant", phone: "(510) 555-0140" });
    const dana = seedContact(db, s.facilityId, { fullName: "Dana", title: "Packaging lead" });
    const ext = upsertPhone(db, { raw: "(510) 555-0140 x12", kind: "direct", facilityId: s.facilityId, provenance: "manual" })!;
    const own = upsertPhone(db, { raw: "(510) 555-0140 x40", kind: "direct", facilityId: s.facilityId, provenance: "manual" })!;
    db.prepare(
      `INSERT INTO contact_routes (id, dedupe_key, facility_id, contact_id, phone_id, route_type, status, provenance, created_at, updated_at)
       VALUES ('rt_dana', 'k_dana', ?, ?, ?, 'direct_line', 'active', 'manual', ?, ?)`,
    ).run(s.facilityId, dana, ext, NOW.toISOString(), NOW.toISOString());
    // x40 was found dead on its own, earlier.
    retireNumber(db, own, at("2026-11-10T18:00:00Z"));

    const retired = retireNumber(db, s.phoneId!, NOW, null);
    expect(retired).toBe(2); // the switchboard route and Dana's extension route
    expect(phoneStatus(s.phoneId!)).toBe("disconnected");
    expect(phoneStatus(ext)).toBe("disconnected");
    expect(routeViews(db, s.facilityId).every((r) => r.status === "retired" && r.retiredReason === "disconnected")).toBe(true);

    restoreNumber(db, s.phoneId!, at("2026-11-19T18:00:00Z"));
    expect(phoneStatus(s.phoneId!)).toBe("active");
    expect(phoneStatus(ext)).toBe("active");
    expect(phoneStatus(own)).toBe("disconnected"); // disconnected on its own: not restored with the trunk
    const routes = routeViews(db, s.facilityId);
    expect(routes.find((r) => r.id === "rt_dana")).toMatchObject({ status: "active", callable: true });
    expect(routes.find((r) => r.id === s.routeId)).toMatchObject({ status: "active", callable: true });
  });

  it("marking a route disconnected from the facility page follows the same rule", () => {
    const s = seedFacility(db, { name: "Route Page Plant", phone: "(510) 555-0150" });
    const ext = upsertPhone(db, { raw: "(510) 555-0150 x9", kind: "direct", facilityId: s.facilityId, provenance: "manual" })!;
    db.prepare(
      `INSERT INTO contact_routes (id, dedupe_key, facility_id, phone_id, route_type, status, provenance, created_at, updated_at)
       VALUES ('rt_x9', 'k_x9', ?, ?, 'direct_line', 'active', 'manual', ?, ?)`,
    ).run(s.facilityId, ext, NOW.toISOString(), NOW.toISOString());
    updateRouteStatus(db, "rt_x9", { status: "retired", reason: "disconnected" }, NOW);
    expect(phoneStatus(ext)).toBe("disconnected");
    expect(phoneStatus(s.phoneId!)).toBe("active");
  });
});

describe("referral after an earlier wrong-person correction", () => {
  it("a new referral to the same role on the same switchboard revives the retired pairing and surfaces the referral", () => {
    const s = seedFacility(db, { name: "Pairing Plant", phone: "510-555-0160" });
    const role = seedContact(db, s.facilityId, { targetRole: "Packaging manager", roleCategory: "packaging" });
    seedCampaign(db, "P", [s.facilityId]);
    saveCall(db, call(s.facilityId, "wrong_number", { routeId: s.routeId, contactId: role, wrongPerson: true }), at("2026-11-16T18:00:00Z"));
    const retiredPairing = routeViews(db, s.facilityId).find((r) => r.contactId === role)!;
    expect(retiredPairing).toMatchObject({ status: "retired", retiredReason: "wrong_person" });

    const res = saveCall(
      db,
      call(s.facilityId, "referral", {
        routeId: s.routeId,
        answeredBy: "Receptionist",
        referral: { referrerRole: "Receptionist", askForTitle: "Packaging manager", reason: "New hire runs the packaging line" },
      }),
      at("2026-11-17T18:00:00Z"),
    );
    expect(res.createdContactId).toBe(role);
    const route = routeViews(db, s.facilityId).find((r) => r.contactId === role)!;
    expect(route.id).toBe(retiredPairing.id);
    expect(route).toMatchObject({ status: "active", retiredReason: null, callable: true, label: "Switchboard — ask for Packaging manager" });

    const item = computeQueue(db, { campaignId: null, now: NOW }).items[0];
    expect(item.facilityId).toBe(s.facilityId);
    expect(item.contact.id).toBe(role);
    expect(item.referral).toMatchObject({ askFor: "Packaging manager", reason: "New hire runs the packaging line" });
    expect(item.route?.routeId).toBe(route.id);
  });

  it("a wrong-person correction and a referral in the same save keep the correction; disconnected routes stay retired", () => {
    const s = seedFacility(db, { name: "Same Save Plant", phone: "510-555-0170" });
    const pat = seedContact(db, s.facilityId, { fullName: "Pat", title: "Plant manager" });
    // Pat is wrong on this number, and the receptionist re-names "Pat" in the same save: the correction stands.
    saveCall(
      db,
      call(s.facilityId, "referral", {
        routeId: s.routeId,
        contactId: pat,
        wrongPerson: true,
        referral: { referrerRole: "Receptionist", askForName: "Pat", askForTitle: "Plant manager" },
      }),
      NOW,
    );
    expect(routeViews(db, s.facilityId).find((r) => r.contactId === pat)).toMatchObject({ status: "retired", retiredReason: "wrong_person" });

    const d = seedFacility(db, { name: "Dead Line Plant", phone: "510-555-0171", city: "Oakland", zip: "94607" });
    const kim = seedContact(db, d.facilityId, { fullName: "Kim", title: "Ops" });
    saveCall(db, call(d.facilityId, "referral", { routeId: d.routeId, referral: { referrerRole: "Receptionist", askForName: "Kim", askForTitle: "Ops" } }), at("2026-11-16T18:00:00Z"));
    saveCall(db, call(d.facilityId, "wrong_number", { routeId: d.routeId, numberDisconnected: true }), at("2026-11-17T18:00:00Z"));
    saveCall(db, call(d.facilityId, "referral", { routeId: d.routeId, referral: { referrerRole: "Receptionist", askForName: "Kim", askForTitle: "Ops" } }), NOW);
    expect(routeViews(db, d.facilityId).find((r) => r.contactId === kim)).toMatchObject({ status: "retired", retiredReason: "disconnected" });
  });
});

describe("queue scope and referrals", () => {
  it("a referral at another campaign's facility stays out of this campaign's queue, and leaves with the facility's membership", () => {
    const inA = seedFacility(db, { name: "In A", phone: "510-555-0601" });
    const inB = seedFacility(db, { name: "In B", phone: "510-555-0602", city: "Oakland", zip: "94607" });
    const a = seedCampaign(db, "A", [inA.facilityId]);
    const b = seedCampaign(db, "B", [inB.facilityId]);
    saveCall(
      db,
      call(inB.facilityId, "referral", { routeId: inB.routeId, campaignId: b, referral: { referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Ops" } }),
      at("2026-11-17T18:00:00Z"),
    );
    expect(computeQueue(db, { campaignId: a, now: NOW }).items.map((i) => i.facilityName)).toEqual(["In A"]);
    expect(computeQueue(db, { campaignId: b, now: NOW }).items.map((i) => `${i.facilityName}/${i.bucket}`)).toEqual(["In B/warm"]);
    expect(computeQueue(db, { campaignId: null, now: NOW }).items.map((i) => i.facilityName)).toEqual(["In B", "In A"]);

    db.prepare(`UPDATE campaign_members SET status = 'removed' WHERE facility_id = ?`).run(inB.facilityId);
    expect(computeQueue(db, { campaignId: null, now: NOW }).items.map((i) => i.facilityName)).toEqual(["In A"]);
  });
});
