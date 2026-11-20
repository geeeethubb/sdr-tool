import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { computeQueue, getQueue } from "@/lib/calls/queue";
import { routeViews, facilityDnc } from "@/lib/read";
import { HttpError } from "@/lib/http";
import { NOW, at, call, count, seedCampaign, seedContact, seedContactRoute, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

function expectHttp(fn: () => unknown, status: number, msg?: RegExp) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    expect((e as HttpError).status).toBe(status);
    if (msg) expect((e as HttpError).message).toMatch(msg);
    return;
  }
  throw new Error("expected an HttpError");
}

const gatekeeperReferralCallback = (facilityId: string, routeId: string, extra: Record<string, unknown> = {}) =>
  call(facilityId, "referral", {
    routeId,
    answeredBy: "Receptionist",
    notes: "Receptionist says Dana runs the variety-pack line.",
    referral: { referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Fulfillment lead", reason: "Runs kitting for the variety packs" },
    followUp: {
      kind: "callback",
      dueLocal: "2026-11-19T10:00",
      timezone: "America/Los_Angeles",
      windowNote: "after 10",
      action: "Call Dana about variety-pack kitting",
      contact: "referred",
    },
    ...extra,
  });

describe("saveCall — gatekeeper referral + callback in one save", () => {
  it("creates the referred contact, a referral route on the same switchboard, and a callback with the right UTC time", () => {
    const s = seedFacility(db, { name: "Pantry Fulfillment — Newark", type: "fulfillment_center", phone: "510-555-0101", city: "Newark" });
    const camp = seedCampaign(db, "Fulfillment", [s.facilityId]);
    const res = saveCall(db, gatekeeperReferralCallback(s.facilityId, s.routeId!, { campaignId: camp }), NOW);

    expect(res.duplicate).toBe(false);
    expect(count(db, "call_activities")).toBe(1);
    const act = db.prepare(`SELECT * FROM call_activities`).get() as Record<string, unknown>;
    expect(act.reached_person).toBe(1);
    expect(act.has_referral).toBe(1);
    expect(act.has_follow_up).toBe(1);
    expect(act.opened_next_step).toBe(1);
    expect(act.phone_id).toBe(s.phoneId);
    expect(act.dialed_number).toBe("(510) 555-0101");

    // Referred contact: named, role kept, provenance call, linked to the referrer and the activity.
    const dana = db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(res.createdContactId) as Record<string, unknown>;
    expect(dana.full_name).toBe("Dana");
    expect(dana.title).toBe("Fulfillment lead");
    expect(dana.role_category).toBe("fulfillment");
    expect(dana.provenance).toBe("call");
    expect(dana.referred_by_text).toBe("Receptionist");
    expect(dana.referral_activity_id).toBe(res.activity.id);

    // Evidence: call-confirmed claim naming the referrer.
    const ev = db.prepare(`SELECT * FROM evidence WHERE subject_type = 'contact' AND subject_id = ?`).get(dana.id) as Record<string, unknown>;
    expect(ev.status).toBe("call_confirmed");
    expect(ev.provenance).toBe("call");
    expect(ev.claim).toBe("Named by the receptionist on a call Nov 18, 2026");

    // Referral route on the switchboard that was dialed (no new phone number invented).
    const routes = routeViews(db, s.facilityId);
    const refRoute = routes.find((r) => r.contactId === dana.id)!;
    expect(refRoute.routeType).toBe("referral");
    expect(refRoute.phone?.id).toBe(s.phoneId);
    expect(refRoute.label).toBe("Switchboard — ask for Dana");
    expect(refRoute.callable).toBe(true);
    expect(count(db, "phone_numbers")).toBe(1);

    // Referral row.
    const ref = db.prepare(`SELECT * FROM referrals`).get() as Record<string, unknown>;
    expect(ref.ask_for).toBe("Dana (Fulfillment lead)");
    expect(ref.referrer_text).toBe("Receptionist");
    expect(ref.referred_contact_id).toBe(dana.id);

    // Callback: Thursday 10:00 Pacific (PST, UTC-8) => 18:00Z, zone + local kept.
    const fu = db.prepare(`SELECT * FROM follow_ups WHERE id = ?`).get(res.followUpId) as Record<string, unknown>;
    expect(fu.due_at).toBe("2026-11-19T18:00:00.000Z");
    expect(fu.due_timezone).toBe("America/Los_Angeles");
    expect(fu.due_local).toBe("2026-11-19T10:00");
    expect(fu.window_note).toBe("after 10");
    expect(fu.contact_id).toBe(dana.id);
    expect(fu.referral_id).toBe(ref.id);
    expect(fu.owner).toBe("Nick");
    expect(fu.status).toBe("open");

    // Activity view carries referral + follow-up; lead is engaged.
    expect(res.activity.referral).toMatchObject({ askFor: "Dana (Fulfillment lead)", referrer: "Receptionist", referredContactId: dana.id });
    expect(res.activity.followUp?.id).toBe(res.followUpId);
    expect(res.activity.followUp?.referrer).toBe("Receptionist");
    expect(res.activity.campaignName).toBe("Fulfillment");
    expect((db.prepare(`SELECT lead_status FROM facilities WHERE id = ?`).get(s.facilityId) as { lead_status: string }).lead_status).toBe("engaged");

    // The refreshed queue keeps the facility out until Thursday.
    expect(res.queue.items.find((i) => i.facilityId === s.facilityId)).toBeUndefined();
    expect(res.queue.excluded.futureCallbacks.map((f) => f.id)).toContain(res.followUpId);
  });

  it("a Gatekeeper outcome can carry the referral and the callback in the same save (one next step)", () => {
    const s = seedFacility(db, { name: "Gatekeeper Co", phone: "510-555-0106" });
    const res = saveCall(db, gatekeeperReferralCallback(s.facilityId, s.routeId!, { outcome: "gatekeeper" }), NOW);
    const act = db.prepare(`SELECT outcome, reached_person, has_referral, has_follow_up, opened_next_step FROM call_activities`).get();
    expect(act).toEqual({ outcome: "gatekeeper", reached_person: 1, has_referral: 1, has_follow_up: 1, opened_next_step: 1 });
    expect(res.activity.referral?.askFor).toBe("Dana (Fulfillment lead)");
    expect(res.activity.followUp?.dueAt).toBe("2026-11-19T18:00:00.000Z");
    expect(count(db, "referrals")).toBe(1);
    expect(count(db, "follow_ups")).toBe(1);
  });

  it("computes absolute due times across DST and zones", () => {
    const s = seedFacility(db, { name: "DST Plant", phone: "510-555-0102" });
    const mk = (dueLocal: string, timezone: string, now: Date) =>
      saveCall(db, call(s.facilityId, "callback_agreed", { routeId: s.routeId, followUp: { kind: "callback", dueLocal, timezone, action: "Call back", contact: "none" } }), now);
    // Saved during PDT (Oct 29), due the Thursday after DST ends (Nov 5, PST): 10:00 PST = 18:00Z.
    const a = mk("2026-11-05T10:00", "America/Los_Angeles", at("2026-10-29T17:00:00Z"));
    // Summer Thursday, PDT: 10:00 = 17:00Z.
    const b = mk("2026-07-16T10:00", "America/Los_Angeles", at("2026-07-14T17:00:00Z"));
    // Eastern zone in winter: 10:00 EST = 15:00Z.
    const c = mk("2026-11-19T10:00", "America/New_York", NOW);
    const due = (id: string | null) => (db.prepare(`SELECT due_at FROM follow_ups WHERE id = ?`).get(id) as { due_at: string }).due_at;
    expect(due(a.followUpId)).toBe("2026-11-05T18:00:00.000Z");
    expect(due(b.followUpId)).toBe("2026-07-16T17:00:00.000Z");
    expect(due(c.followUpId)).toBe("2026-11-19T15:00:00.000Z");
  });

  it("uses a direct line when the referrer gives one (new phone, direct_line route, provenance call)", () => {
    const s = seedFacility(db, { name: "Direct Line Co", phone: "510-555-0103" });
    const res = saveCall(
      db,
      call(s.facilityId, "gatekeeper", {
        routeId: s.routeId,
        referral: { referrerName: "Maria", referrerRole: "Receptionist", askForName: "Sam Ortiz", askForTitle: "Packaging manager", askForPhone: "(510) 555-0199 x12" },
      }),
      NOW,
    );
    const routes = routeViews(db, s.facilityId).filter((r) => r.contactId === res.createdContactId);
    expect(routes).toHaveLength(1);
    expect(routes[0].routeType).toBe("direct_line");
    expect(routes[0].phone?.e164).toBe("+15105550199");
    expect(routes[0].phone?.extension).toBe("12");
    expect(routes[0].phone?.kind).toBe("direct");
    expect(routes[0].provenance).toBe("call");
    // Named referrer becomes a contact too, and the referral links it.
    const maria = db.prepare(`SELECT * FROM contacts WHERE full_name = 'Maria'`).get() as Record<string, unknown>;
    expect(maria.role_category).toBe("receptionist");
    expect(maria.provenance).toBe("call");
    const sam = db.prepare(`SELECT referred_by_contact_id FROM contacts WHERE id = ?`).get(res.createdContactId) as { referred_by_contact_id: string };
    expect(sam.referred_by_contact_id).toBe(maria.id);
    expect(res.activity.referral?.referrer).toBe("Maria");
  });

  it("a callback for the person on the line is not attributed to a separate referral in the same save", () => {
    const s = seedFacility(db, { name: "Two People Co", phone: "510-555-0105" });
    const matt = seedContact(db, s.facilityId, { fullName: "Matt Ruiz", title: "General manager", roleCategory: "executive" });
    const mattRoute = seedContactRoute(db, s.facilityId, matt, s.phoneId!, "direct_line");
    const res = saveCall(
      db,
      call(s.facilityId, "live_conversation", {
        routeId: mattRoute,
        referral: { referrerContactId: matt, askForName: "Dana", askForTitle: "Packaging lead" },
        followUp: { kind: "callback", dueLocal: "2026-11-20T09:00", timezone: "America/Los_Angeles", action: "Call Matt back", contact: "current" },
      }),
      NOW,
    );
    const fu = db.prepare(`SELECT contact_id, referral_id FROM follow_ups WHERE id = ?`).get(res.followUpId) as { contact_id: string; referral_id: string | null };
    expect(fu).toEqual({ contact_id: matt, referral_id: null });
    expect(res.activity.referral?.referrer).toBe("Matt Ruiz");
    const q = computeQueue(db, { campaignId: null, now: at("2026-11-20T17:00:00Z") });
    expect(q.items[0].reason).toBe("Matt Ruiz (general manager) agreed to a callback Friday at 9:00 AM PT on the Nov 18 call.");
    expect(q.items[0].contact.name).toBe("Matt Ruiz");
  });

  it("names only what was given: a role-only referral stores no name", () => {
    const s = seedFacility(db, { name: "Role Only Co", phone: "510-555-0104" });
    const res = saveCall(db, call(s.facilityId, "referral", { routeId: s.routeId, referral: { askForTitle: "Plant manager" } }), NOW);
    const c = db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(res.createdContactId) as Record<string, unknown>;
    expect(c.full_name).toBeNull();
    expect(c.target_role).toBe("Plant manager");
    expect(c.role_category).toBe("plant_ops");
    const r = routeViews(db, s.facilityId).find((x) => x.contactId === c.id)!;
    expect(r.label).toBe("Switchboard — ask for Plant manager");
    const ev = db.prepare(`SELECT claim FROM evidence WHERE subject_id = ?`).get(c.id) as { claim: string };
    expect(ev.claim).toBe("Named on a call Nov 18, 2026");
  });
});

describe("saveCall — idempotency", () => {
  it("a retried save with the same key returns the original activity and changes nothing", () => {
    const s = seedFacility(db, { name: "Retry Co", phone: "510-555-0110" });
    const req = gatekeeperReferralCallback(s.facilityId, s.routeId!);
    const first = saveCall(db, req, NOW);
    const before = {
      acts: count(db, "call_activities"),
      contacts: count(db, "contacts"),
      fus: count(db, "follow_ups"),
      refs: count(db, "referrals"),
      routes: count(db, "contact_routes"),
      ev: count(db, "evidence"),
      audit: count(db, "audit_log"),
    };
    const second = saveCall(db, { ...req, notes: "different payload on retry", outcome: "no_answer", referral: null, followUp: null }, at("2026-11-18T18:31:00Z"));
    expect(second.duplicate).toBe(true);
    expect(second.activity.id).toBe(first.activity.id);
    expect(second.activity.outcome).toBe("referral");
    expect(second.createdContactId).toBe(first.createdContactId);
    expect(second.followUpId).toBe(first.followUpId);
    expect({
      acts: count(db, "call_activities"),
      contacts: count(db, "contacts"),
      fus: count(db, "follow_ups"),
      refs: count(db, "referrals"),
      routes: count(db, "contact_routes"),
      ev: count(db, "evidence"),
      audit: count(db, "audit_log"),
    }).toEqual(before);
  });
});

describe("saveCall — validation", () => {
  it("rejects inconsistent requests with readable messages", () => {
    const s = seedFacility(db, { name: "Valid Co", phone: "510-555-0120" });
    expectHttp(() => saveCall(db, call(s.facilityId, "referral", { routeId: s.routeId }), NOW), 400, /who to ask for/);
    expectHttp(() => saveCall(db, call(s.facilityId, "callback_agreed", { routeId: s.routeId }), NOW), 400, /callback date/);
    expectHttp(() => saveCall(db, call(s.facilityId, "meeting_booked", { routeId: s.routeId }), NOW), 400, /meeting time/);
    expectHttp(() => saveCall(db, call(s.facilityId, "no_answer", { routeId: s.routeId, numberDisconnected: true }), NOW), 400, /Wrong number/);
    expectHttp(
      () =>
        saveCall(
          db,
          call(s.facilityId, "callback_agreed", {
            routeId: s.routeId,
            followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", action: "x", contact: "referred" },
          }),
          NOW,
        ),
      400,
      /referral/,
    );
    expectHttp(
      () =>
        saveCall(
          db,
          call(s.facilityId, "callback_agreed", { routeId: s.routeId, followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "Mars/Olympus", action: "x", contact: "none" } }),
          NOW,
        ),
      400,
      /time zone/,
    );
    expectHttp(
      () =>
        saveCall(
          db,
          call(s.facilityId, "callback_agreed", { routeId: s.routeId, followUp: { kind: "callback", dueLocal: "2026-02-30T10:00", timezone: "America/Los_Angeles", action: "x", contact: "none" } }),
          NOW,
        ),
      400,
      /valid date/,
    );
    expectHttp(() => saveCall(db, call(s.facilityId, "voicemail", { routeId: s.routeId, referral: { askForName: "Dana" } }), NOW), 400, /someone on the line/);
    expectHttp(() => saveCall(db, call("fac_missing", "no_answer"), NOW), 404);
    expectHttp(() => saveCall(db, call(s.facilityId, "no_answer", { routeId: s.routeId, wrongPerson: true }), NOW), 400, /contact/);
    expect(count(db, "call_activities")).toBe(0);
  });
});

describe("saveCall — corrections", () => {
  it("wrong person retires only that pairing; another contact on the same switchboard stays callable across campaigns", () => {
    const s = seedFacility(db, { name: "Shared Switchboard Bakery", phone: "510-555-0130", tags: [["product", "bread"]] });
    const pat = seedContact(db, s.facilityId, { fullName: "Pat Lee", title: "Plant manager", roleCategory: "plant_ops" });
    const kim = seedContact(db, s.facilityId, { fullName: "Kim Wu", title: "Packaging lead", roleCategory: "packaging" });
    const patRoute = seedContactRoute(db, s.facilityId, pat, s.phoneId!);
    const kimRoute = seedContactRoute(db, s.facilityId, kim, s.phoneId!);
    const a = seedCampaign(db, "Bakeries", [s.facilityId]);
    const b = seedCampaign(db, "Waterfront", [s.facilityId]);

    saveCall(db, call(s.facilityId, "live_conversation", { campaignId: a, routeId: patRoute, contactId: pat, wrongPerson: true, notes: "Pat left in 2025" }), NOW);

    const routes = routeViews(db, s.facilityId);
    const pr = routes.find((r) => r.id === patRoute)!;
    expect(pr.status).toBe("retired");
    expect(pr.retiredReason).toBe("wrong_person");
    expect(pr.callable).toBe(false);
    expect(routes.find((r) => r.id === kimRoute)!.callable).toBe(true);
    expect(routes.find((r) => r.id === s.routeId)!.callable).toBe(true);
    expect((db.prepare(`SELECT status FROM phone_numbers WHERE id = ?`).get(s.phoneId) as { status: string }).status).toBe("active");

    // Both campaigns see the same correction: the facility stays callable and never routes to Pat on that number.
    for (const campaignId of [a, b]) {
      const q = computeQueue(db, { campaignId, now: at("2026-11-18T19:00:00Z") });
      const item = q.items.find((i) => i.facilityId === s.facilityId)!;
      expect(item).toBeDefined();
      expect(item.route?.routeId).not.toBe(patRoute);
      expect(item.route?.phone?.status).toBe("active");
    }
  });

  it("a confirmed disconnect retires the number for every facility and contact", () => {
    const shared = "510-555-0140";
    const s1 = seedFacility(db, { name: "Corporate Snacks — Plant A", phone: shared, phoneKind: "corporate", routeType: "corporate_office" });
    const s2 = seedFacility(db, { name: "Corporate Snacks — Plant B", phone: shared, phoneKind: "corporate", routeType: "corporate_office", city: "Oakland", zip: "94607" });
    expect(s1.phoneId).toBe(s2.phoneId);
    const c = seedContact(db, s2.facilityId, { fullName: "Lee", title: "Ops" });
    seedContactRoute(db, s2.facilityId, c, s2.phoneId!, "corporate_office");
    const camp = seedCampaign(db, "Snacks", [s1.facilityId, s2.facilityId]);

    saveCall(db, call(s1.facilityId, "wrong_number", { campaignId: camp, routeId: s1.routeId, numberDisconnected: true }), NOW);

    expect((db.prepare(`SELECT status FROM phone_numbers WHERE id = ?`).get(s1.phoneId) as { status: string }).status).toBe("disconnected");
    for (const fid of [s1.facilityId, s2.facilityId])
      for (const r of routeViews(db, fid)) {
        expect(r.status).toBe("retired");
        expect(r.retiredReason).toBe("disconnected");
        expect(r.callable).toBe(false);
      }
    const q = computeQueue(db, { campaignId: camp, now: NOW });
    expect(q.items).toHaveLength(0);
    expect(q.excluded.needsContactRoute.map((n) => n.nextAction)).toEqual(["Number retired — find a new route", "Number retired — find a new route"]);
    expect(q.emptyAction).toBe("2 facilities need a phone route — open Research");
  });

  it("do-not-contact flags the account and suppresses it across campaigns", () => {
    const s = seedFacility(db, { name: "Stop Calling Co", phone: "510-555-0150" });
    const other = seedFacility(db, { name: "Keep Calling Co", phone: "510-555-0151", city: "Oakland", zip: "94607" });
    const a = seedCampaign(db, "A", [s.facilityId, other.facilityId]);
    const b = seedCampaign(db, "B", [s.facilityId]);
    saveCall(db, call(s.facilityId, "live_conversation", { campaignId: a, routeId: s.routeId, doNotContact: { reason: "Asked to be removed" } }), NOW);
    const org = db.prepare(`SELECT dnc, dnc_reason, dnc_at FROM organizations WHERE id = ?`).get(s.orgId) as Record<string, unknown>;
    expect(org.dnc).toBe(1);
    expect(org.dnc_reason).toBe("Asked to be removed");
    expect(org.dnc_at).toBe(NOW.toISOString());
    expect(facilityDnc(db, s.facilityId)).toBe(true);
    for (const campaignId of [a, b, null]) {
      const q = computeQueue(db, { campaignId, now: NOW });
      expect(q.items.some((i) => i.facilityId === s.facilityId)).toBe(false);
      expect(q.excluded.dnc).toBe(1);
    }
    expect(computeQueue(db, { campaignId: a, now: NOW }).items.map((i) => i.facilityId)).toEqual([other.facilityId]);
    expect(routeViews(db, s.facilityId).every((r) => !r.callable)).toBe(true);
  });

  it("creates an organization for DNC when the facility has none", () => {
    const s = seedFacility(db, { name: "Orgless Plant", phone: "510-555-0155" });
    db.prepare(`UPDATE facilities SET operator_org_id = NULL WHERE id = ?`).run(s.facilityId);
    saveCall(db, call(s.facilityId, "gatekeeper", { routeId: s.routeId, doNotContact: {} }), NOW);
    expect(facilityDnc(db, s.facilityId)).toBe(true);
  });
});

describe("saveCall — outcomes, follow-ups and lead status", () => {
  it("keeps no answer and voicemail distinct and never counts them as reaching a person", () => {
    const s = seedFacility(db, { name: "Quiet Co", phone: "510-555-0160" });
    saveCall(db, call(s.facilityId, "no_answer", { routeId: s.routeId }), at("2026-11-14T17:00:00Z"));
    saveCall(db, call(s.facilityId, "voicemail", { routeId: s.routeId }), at("2026-11-16T17:00:00Z"));
    const rows = db.prepare(`SELECT outcome, reached_person FROM call_activities ORDER BY occurred_at`).all() as { outcome: string; reached_person: number }[];
    expect(rows).toEqual([
      { outcome: "no_answer", reached_person: 0 },
      { outcome: "voicemail", reached_person: 0 },
    ]);
    expect((db.prepare(`SELECT lead_status FROM facilities WHERE id = ?`).get(s.facilityId) as { lead_status: string }).lead_status).toBe("attempted");
  });

  it("completesFollowUpId closes the callback when a person is reached, and keeps it owed otherwise", () => {
    const s = seedFacility(db, { name: "Callback Co", phone: "510-555-0170" });
    const first = saveCall(db, gatekeeperReferralCallback(s.facilityId, s.routeId!), NOW);
    const due = at("2026-11-19T18:05:00Z");
    const dana = first.createdContactId!;
    const danaRoute = routeViews(db, s.facilityId).find((r) => r.contactId === dana)!.id;

    saveCall(db, call(s.facilityId, "no_answer", { routeId: danaRoute, contactId: dana, completesFollowUpId: first.followUpId }), due);
    let fu = db.prepare(`SELECT * FROM follow_ups WHERE id = ?`).get(first.followUpId) as Record<string, unknown>;
    expect(fu.status).toBe("open");
    expect(fu.attempts).toBe(1);
    expect(fu.last_attempt_at).toBe(due.toISOString());

    const later = at("2026-11-19T19:00:00Z");
    saveCall(db, call(s.facilityId, "live_conversation", { routeId: danaRoute, contactId: dana, completesFollowUpId: first.followUpId }), later);
    fu = db.prepare(`SELECT * FROM follow_ups WHERE id = ?`).get(first.followUpId) as Record<string, unknown>;
    expect(fu.status).toBe("done");
    expect(fu.attempts).toBe(2);
    expect(fu.completed_at).toBe(later.toISOString());
  });

  it("a due callback for the same contact is completed even when the client forgets completesFollowUpId", () => {
    const s = seedFacility(db, { name: "Forgetful Co", phone: "510-555-0171" });
    const first = saveCall(db, gatekeeperReferralCallback(s.facilityId, s.routeId!), NOW);
    const danaRoute = routeViews(db, s.facilityId).find((r) => r.contactId === first.createdContactId)!.id;
    const res = saveCall(db, call(s.facilityId, "live_conversation", { routeId: danaRoute }), at("2026-11-19T18:30:00Z"));
    expect((db.prepare(`SELECT status FROM follow_ups WHERE id = ?`).get(first.followUpId) as { status: string }).status).toBe("done");
    expect((db.prepare(`SELECT completed_follow_up_id FROM call_activities WHERE id = ?`).get(res.activity.id) as { completed_follow_up_id: string }).completed_follow_up_id).toBe(
      first.followUpId,
    );
  });

  it("closes the lead on meeting booked / disqualified and never downgrades engaged to attempted", () => {
    const s = seedFacility(db, { name: "Status Co", phone: "510-555-0180" });
    const st = () => (db.prepare(`SELECT lead_status FROM facilities WHERE id = ?`).get(s.facilityId) as { lead_status: string }).lead_status;
    saveCall(db, call(s.facilityId, "gatekeeper", { routeId: s.routeId }), NOW);
    expect(st()).toBe("engaged");
    saveCall(db, call(s.facilityId, "no_answer", { routeId: s.routeId }), NOW);
    expect(st()).toBe("engaged");
    saveCall(db, call(s.facilityId, "disqualified", { routeId: s.routeId, disqualifyReason: "Fully automated already" }), NOW);
    expect(st()).toBe("disqualified");
    const q = getQueue(db, null, NOW);
    expect(q.items).toHaveLength(0);
  });

  it("marks the call-block item done and returns the queue for the block's scope", () => {
    const s1 = seedFacility(db, { name: "Block One", phone: "510-555-0190" });
    const s2 = seedFacility(db, { name: "Block Two", phone: "510-555-0191", city: "Oakland", zip: "94607" });
    const camp = seedCampaign(db, "Block camp", [s1.facilityId, s2.facilityId]);
    const blk = db.prepare(`INSERT INTO call_blocks (id, campaign_id, status, started_at, updated_at) VALUES ('blk_t', ?, 'active', ?, ?)`).run(camp, NOW.toISOString(), NOW.toISOString());
    expect(blk.changes).toBe(1);
    const res = saveCall(db, call(s1.facilityId, "no_answer", { routeId: s1.routeId, callBlockId: "blk_t" }), NOW);
    expect(res.queue.block?.id).toBe("blk_t");
    expect(res.queue.scope.campaignId).toBe(camp);
    expect(res.queue.current?.facilityId).toBe(s2.facilityId);
    expect(res.queue.items.find((i) => i.facilityId === s1.facilityId)?.blockState).toBe("done");
    expect((db.prepare(`SELECT campaign_id FROM call_activities`).get() as { campaign_id: string }).campaign_id).toBe(camp);
  });
});
