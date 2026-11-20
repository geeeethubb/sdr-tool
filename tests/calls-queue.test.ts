import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { openDb } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { computeQueue, endBlock, getQueue, reorderBlock, routeWording, skipInBlock, startOrResumeBlock } from "@/lib/calls/queue";
import { routeViews } from "@/lib/read";
import { HttpError } from "@/lib/http";
import { addEvidence, upsertSource } from "@/lib/repo";
import { chooseQuestion, unsupportedPresuppositions } from "@/lib/questions";
import { NOW, at, call, seedCampaign, seedContact, seedContactRoute, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let file: string;
let cleanup: () => void;

beforeEach(() => {
  ({ db, file, cleanup } = tmpDb());
});
afterEach(() => cleanup());

const callbackSave = (facilityId: string, routeId: string) =>
  call(facilityId, "referral", {
    routeId,
    answeredBy: "Receptionist",
    notes: "Receptionist: Dana handles the variety packs; busy until Thursday.",
    learned: "Three recurring assortments ship weekly.",
    referral: { referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Fulfillment lead", reason: "Runs kitting for the variety packs" },
    followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", windowNote: "after 10", action: "Call Dana about kitting", contact: "referred" },
  });

describe("queue — callbacks", () => {
  it("defers a future callback, resurfaces it first when due with referrer, notes and ask-for, persists across reloads, then advances", () => {
    const pantry = seedFacility(db, { name: "Pantry Fulfillment — Newark", type: "fulfillment_center", phone: "510-555-0201", city: "Newark", zip: "94560" });
    const bakery = seedFacility(db, { name: "Firebrand-like Bakery", phone: "510-555-0202", tags: [["product", "bread"], ["process", "baking"]] });
    const roastery = seedFacility(db, { name: "Waterfront Roastery", phone: "510-555-0203", tags: [["product", "coffee"]], city: "Oakland", zip: "94607" });
    const camp = seedCampaign(db, "East Bay", [pantry.facilityId, bakery.facilityId, roastery.facilityId]);

    const first = computeQueue(db, { campaignId: camp, now: NOW });
    expect(first.items.map((i) => i.facilityId)).toEqual([pantry.facilityId, bakery.facilityId, roastery.facilityId]);
    expect(first.current?.facilityId).toBe(pantry.facilityId);

    const saved = saveCall(db, { ...callbackSave(pantry.facilityId, pantry.routeId!), campaignId: camp }, NOW);

    // Before Thursday: out of the active queue, listed as a future callback; the next call is current.
    const wed = computeQueue(db, { campaignId: camp, now: at("2026-11-18T19:00:00Z") });
    expect(wed.items.some((i) => i.facilityId === pantry.facilityId)).toBe(false);
    expect(wed.excluded.futureCallbacks.map((f) => f.id)).toEqual([saved.followUpId]);
    expect(wed.current?.facilityId).toBe(bakery.facilityId);
    // Callbacks always surface regardless of scope; the all-campaigns queue also defers it.
    expect(computeQueue(db, { campaignId: null, now: at("2026-11-18T19:00:00Z") }).excluded.futureCallbacks).toHaveLength(1);

    // Thursday 10:00 PT (18:00Z): it comes back FIRST with its context.
    const thu = at("2026-11-19T18:00:00Z");
    const q = computeQueue(db, { campaignId: camp, now: thu });
    const item = q.items[0];
    expect(item.facilityId).toBe(pantry.facilityId);
    expect(item.bucket).toBe("due_callback");
    expect(item.shortReason).toBe("Callback · 10:00 AM PT");
    expect(item.reason).toBe("Callback for Dana (fulfillment lead) Thursday after 10 — referred by the receptionist on Nov 18.");
    expect(item.contact).toMatchObject({ id: saved.createdContactId, name: "Dana", title: "Fulfillment lead" });
    expect(item.referral).toMatchObject({ referrer: "Receptionist", askFor: "Dana (Fulfillment lead)", reason: "Runs kitting for the variety packs" });
    expect(item.dueFollowUp?.id).toBe(saved.followUpId);
    expect(item.dueFollowUp?.referrer).toBe("Receptionist");
    expect(item.dueFollowUp?.priorNotes).toContain("Dana handles the variety packs");
    expect(item.dueFollowUp?.priorNotes).toContain("Three recurring assortments");
    expect(item.route?.routeType).toBe("referral");
    expect(item.route?.label).toBe("Switchboard — ask for Dana");
    expect(item.route?.telUri).toBe("tel:+15105550201");
    expect(item.opener).toBe("Hi Dana, this is Nick with Formic — the receptionist suggested I call you about fulfillment and packing at the Newark fulfillment center.");
    expect(item.lastTouch).toMatchObject({ outcome: "referral", campaignName: "East Bay" });
    expect(item.followUpQuestions.length).toBeGreaterThan(0);
    expect(item.followUpQuestions.length).toBeLessThanOrEqual(2);

    // Reload: a brand-new connection to the same file computes the same queue.
    const db2 = openDb(file);
    try {
      const again = computeQueue(db2, { campaignId: camp, now: thu });
      expect(again.items.map((i) => [i.facilityId, i.shortReason, i.reason])).toEqual(q.items.map((i) => [i.facilityId, i.shortReason, i.reason]));
    } finally {
      db2.close();
    }

    // Working the callback (reached Dana) advances to the next call.
    const res = saveCall(
      db,
      call(pantry.facilityId, "live_conversation", {
        campaignId: camp,
        routeId: item.route!.routeId,
        contactId: item.contact.id,
        completesFollowUpId: item.dueFollowUp!.id,
      }),
      at("2026-11-19T18:10:00Z"),
    );
    expect(res.queue.current?.facilityId).not.toBe(pantry.facilityId);
    expect((db.prepare(`SELECT status FROM follow_ups WHERE id = ?`).get(saved.followUpId) as { status: string }).status).toBe("done");
  });

  it("formats callback times in the follow-up's own zone (ET)", () => {
    const s = seedFacility(db, { name: "East Coast Plant", phone: "212-555-0101", city: "Newark", state: "NJ", zip: "07102", timezone: "America/New_York", territory: "outside" });
    seedCampaign(db, "NJ", [s.facilityId]);
    const contact = seedContact(db, s.facilityId, { fullName: "Ari Blum", title: "Plant manager", roleCategory: "plant_ops" });
    seedContactRoute(db, s.facilityId, contact, s.phoneId!);
    saveCall(
      db,
      call(s.facilityId, "callback_agreed", {
        contactId: contact,
        routeId: s.routeId,
        followUp: { kind: "callback", dueLocal: "2026-11-20T10:00", timezone: "America/New_York", action: "Call Ari", contact: "current" },
      }),
      NOW,
    );
    const q = computeQueue(db, { campaignId: null, now: at("2026-11-20T15:00:00Z") });
    expect(q.items[0].shortReason).toBe("Callback · 10:00 AM ET");
    expect(q.items[0].reason).toBe("Ari Blum (plant manager) agreed to a callback Friday at 10:00 AM ET on the Nov 18 call.");
    expect(q.items[0].opener).toBe("Hi Ari, this is Nick with Formic — calling back as we agreed on Nov 18, about packaging at the Newark plant.");
    // Next callback shown when nothing else is queued.
    const before = computeQueue(db, { campaignId: null, now: at("2026-11-19T15:00:00Z") });
    expect(before.items).toHaveLength(0);
    expect(before.emptyAction).toBe("Next callback Fri 10:00 AM ET");
  });
});

describe("queue — buckets and exclusions", () => {
  it("orders due callbacks, then warm referrals, then prospects (new first, then fewest attempts, oldest touch, campaign position)", () => {
    const due = seedFacility(db, { name: "Due Co", phone: "510-555-0301" });
    const warm = seedFacility(db, { name: "Warm Co", phone: "510-555-0302", city: "Oakland", zip: "94607" });
    const p1 = seedFacility(db, { name: "Prospect One", phone: "510-555-0303", city: "Emeryville", zip: "94608" });
    const p2 = seedFacility(db, { name: "Prospect Two", phone: "510-555-0304", city: "Berkeley", zip: "94710" });
    const p3 = seedFacility(db, { name: "Prospect Three", phone: "510-555-0305", city: "Berkeley", zip: "94710" });
    const camp = seedCampaign(db, "Mixed", [p3.facilityId, p2.facilityId, p1.facilityId, warm.facilityId, due.facilityId]);

    // Due callback created Monday, due Wednesday 9:00 PT.
    saveCall(
      db,
      call(due.facilityId, "callback_agreed", {
        routeId: due.routeId,
        followUp: { kind: "callback", dueLocal: "2026-11-18T09:00", timezone: "America/Los_Angeles", action: "Call back the plant manager", contact: "none" },
      }),
      at("2026-11-16T18:00:00Z"),
    );
    // Warm referral without a callback.
    saveCall(db, call(warm.facilityId, "referral", { routeId: warm.routeId, referral: { referrerRole: "Front desk", askForTitle: "Packaging lead" } }), at("2026-11-17T18:00:00Z"));
    // p3 tried twice, p2 tried once (Nov 14), p1 never.
    saveCall(db, call(p3.facilityId, "no_answer", { routeId: p3.routeId }), at("2026-11-12T18:00:00Z"));
    saveCall(db, call(p3.facilityId, "voicemail", { routeId: p3.routeId }), at("2026-11-13T18:00:00Z"));
    saveCall(db, call(p2.facilityId, "no_answer", { routeId: p2.routeId }), at("2026-11-14T18:00:00Z"));

    const q = computeQueue(db, { campaignId: camp, now: NOW });
    expect(q.items.map((i) => i.facilityName)).toEqual(["Due Co", "Warm Co", "Prospect One", "Prospect Two", "Prospect Three"]);
    expect(q.items.map((i) => i.bucket)).toEqual(["due_callback", "warm", "prospect", "prospect", "prospect"]);
    expect(q.items[0].shortReason).toBe("Callback · 9:00 AM PT");
    expect(q.items[0].reason).toBe("Callback due Wednesday at 9:00 AM PT: call back the plant manager.");
    expect(q.items[1].shortReason).toBe("Referral · ask for packaging lead");
    expect(q.items[1].reason).toBe("Referred to the packaging lead by the front desk on Nov 17.");
    expect(q.items[1].opener).toBe("Hi, this is Nick with Formic — the front desk suggested I speak with your packaging lead about packaging at the Oakland plant.");
    expect(q.items[3].shortReason).toBe("Retry · no answer Nov 14");
    expect(q.items[4].shortReason).toBe("Retry · voicemail left Nov 13");
    expect(q.items[4].reason).toMatch(/— last tried Nov 13 \(voicemail left\)\.$/);

    // Deterministic: same inputs, same output.
    expect(computeQueue(db, { campaignId: camp, now: NOW }).items).toEqual(q.items);
  });

  it("explains a research-backed prospect in one sentence with its match and uses the brief's talk track", () => {
    const s = seedFacility(db, {
      name: "Alameda Point Bakery",
      phone: "510-868-0142",
      tags: [["product", "bread"], ["process", "baking"], ["work_step", "flow wrapping"]],
      question: "How are bagged loaves grouped into wholesale orders?",
      website: "https://www.example-bread.test/",
    });
    const camp = seedCampaign(db, "Bakeries", [s.facilityId]);
    const ref = seedFacility(db, { name: "Mary's Gone Crackers — Reno", org: "Mary's Gone Crackers", city: "Reno", state: "NV", zip: "89506", territory: "outside" });
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, reference_org_id, criteria_json, status, provenance, result_count, created_at, updated_at)
       VALUES ('ss1', 'East Bay snack & bakery plants', 'q', 'reference_brief', ?, '{}', 'succeeded', 'fixture', 1, ?, ?)`,
    ).run(ref.orgId, NOW.toISOString(), NOW.toISOString());
    db.prepare(
      `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, reference_org_id, provenance, created_at)
       VALUES ('sr1', 'ss1', ?, 1, 'workflow_comparison', 'Wrapped bread into wholesale cases, like crackers into shipping cases.', 'Wrapped product into retail cases', ?, 'fixture', ?)`,
    ).run(s.facilityId, ref.orgId, NOW.toISOString());

    let q = computeQueue(db, { campaignId: camp, now: NOW });
    let item = q.items[0];
    expect(item.bucket).toBe("prospect");
    expect(item.shortReason).toBe("New · bakery · facility switchboard");
    expect(item.reason).toBe(
      "Production bakery in Alameda with a published facility switchboard; matches the Mary’s Gone Crackers search (wrapped product into retail cases).".replace("’", "'"),
    );
    expect(item.matchReasons).toEqual([{ searchName: "East Bay snack & bakery plants", reason: "Wrapped bread into wholesale cases, like crackers into shipping cases." }]);
    // The shared call prep (decision 6), built live: the reception opener, then THE question. The stored question
    // presupposes bagging, which this site does not confirm, so the open packing question is asked instead.
    expect(item.opener).toBe("Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Alameda bakery. Are you the right person?");
    expect(item.opener).toBe(item.callPrep?.opener);
    // THE question (questions.chooseQuestion, owned by the content rules): never the stored bagging question.
    expect(item.followUpQuestions[0]).toBe(item.callPrep?.question);
    expect(item.followUpQuestions[0]).toBe(chooseQuestion({ stored: ["How are bagged loaves grouped into wholesale orders?"], confirmed: ["bread", "baking", "flow wrapping"], product: "bread" }));
    expect(unsupportedPresuppositions(item.followUpQuestions[0], ["bread", "baking", "flow wrapping"])).toEqual([]);
    expect(item.followUpQuestions.join(" ")).not.toMatch(/bagged/i);
    expect(item.followUpQuestions.length).toBeLessThanOrEqual(2);
    // Flow wrapping (a packing step) is confirmed here, so the packing question carries no "Packing method unconfirmed".
    expect(item.callPrep?.questionCaveat).toBeNull();
    expect(item.callPrep?.routeLine).toBe("Site switchboard · Ask for the packaging manager");
    expect(item.voicemail).toContain("Nick with Formic");
    expect(item.route?.phone?.display).toBe("(510) 868-0142");
    expect(item.route?.sourceDate).toBe("2026-10-15");
    expect(item.route?.sourceUrl).toContain("example.test");
    expect(item.contact).toEqual({ id: null, name: null, title: null, targetRole: null });

    // With a brief: only its target role is taken. Its stored opener, question and voicemail are never reused verbatim
    // (they name an old rep and presuppose bagging); the call prep is rebuilt live with the configured rep name.
    const talk = {
      switchboardOpener: "Hi, this is Robin with Formic. Who oversees packaging for wholesale orders at the Alameda plant?",
      operatorOpener: "Once the loaves are bagged, how do they get into wholesale cases?",
      followUps: ["Is that done by hand today?", "Who owns that step?"],
      voicemail: "Hi, this is Robin with Formic — short voicemail.",
      question: "How are bagged loaves grouped into wholesale orders?",
    };
    db.prepare(
      `INSERT INTO briefs (id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('br1', ?, 'Invented bakery', 'ready', 'saved', '2026-11-01', ?, ?, ?)`,
    ).run(s.facilityId, JSON.stringify({ talkTrack: talk, whoKnowsTheWork: { targetRoles: ["Production / packing manager"] } }), NOW.toISOString(), NOW.toISOString());
    q = computeQueue(db, { campaignId: camp, now: NOW });
    item = q.items[0];
    expect(item.briefId).toBe("br1");
    expect(item.opener).not.toBe(talk.switchboardOpener);
    expect(item.opener).toBe("Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Alameda bakery. Are you the right person?");
    expect(item.followUpQuestions).not.toContain(talk.question);
    expect(item.followUpQuestions[0]).toBe(item.callPrep?.question);
    expect(item.voicemail).not.toBe(talk.voicemail);
    expect(item.voicemail).toContain("Nick with Formic");
    expect(item.contact).toEqual({ id: null, name: null, title: null, targetRole: "Production / packing manager" });
    expect(item.callPrep?.askFor).toEqual({ text: "the production or packing manager", kind: "role" });
    expect(item.callPrep?.routeLine).toBe("Site switchboard · Ask for the production or packing manager");

    // The opener always carries the CURRENT configured rep name.
    const prev = process.env.SDR_NAME;
    process.env.SDR_NAME = "Dana";
    try {
      const again = computeQueue(db, { campaignId: camp, now: NOW }).items[0];
      expect(again.opener).toBe("Hi, this is Dana with Formic. I'm trying to reach whoever oversees packing at the Alameda bakery. Are you the right person?");
      expect(again.voicemail).toContain("Dana with Formic");
    } finally {
      if (prev === undefined) delete process.env.SDR_NAME;
      else process.env.SDR_NAME = prev;
    }
  });

  it("names the contact on a direct line; the opener and first question are the call prep's", () => {
    const s = seedFacility(db, { name: "Direct Dial Plant", phone: "510-555-0401", phoneKind: "direct", routeType: "direct_line", tags: [["product", "crackers"], ["work_step", "case packing"]] });
    const c = seedContact(db, s.facilityId, { fullName: "Jo Park", title: "Packaging engineer", roleCategory: "packaging" });
    db.prepare(`UPDATE contact_routes SET contact_id = ? WHERE id = ?`).run(c, s.routeId);
    seedCampaign(db, "Direct", [s.facilityId]);
    const item = computeQueue(db, { campaignId: null, now: NOW }).items[0];
    expect(item.contact).toMatchObject({ id: c, name: "Jo Park" });
    expect(item.opener).toBe("Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Alameda plant. Are you the right person?");
    expect(item.opener).toBe(item.callPrep?.opener);
    expect(item.followUpQuestions[0]).toBe(item.callPrep?.question);
    expect(item.followUpQuestions[0]).toBe(chooseQuestion({ stored: [], confirmed: ["crackers", "case packing"], product: "crackers" }));
    expect(unsupportedPresuppositions(item.followUpQuestions[0], ["crackers", "case packing"])).toEqual([]);
    // Case packing is confirmed at this site, so the packing question carries no caveat.
    expect(item.callPrep?.questionCaveat).toBeNull();
    expect(item.callPrep?.askFor).toEqual({ text: "Jo Park, Packaging engineer", kind: "contact" });
    expect(item.callPrep?.routeLine).toBe("Direct line · Jo Park, Packaging engineer");
    expect(item.followUpQuestions).toHaveLength(2);
    expect(item.shortReason).toBe("New · snacks · direct line");
    expect(item.reason.startsWith("Snack plant in Alameda with a published direct line for Jo Park")).toBe(true);
  });

  it("keeps customers, closed leads and facilities without a route out of the active queue", () => {
    const customer = seedFacility(db, { name: "Customer Plant", phone: "510-555-0501", crm: { status: "customer", owner: "Alex Rep" } });
    const closed = seedFacility(db, { name: "Closed Plant", phone: "510-555-0502", city: "Oakland", zip: "94607" });
    const noPhoneSite = seedFacility(db, { name: "TCHO-like Chocolate", website: "https://tcho.example.com/pages/our-factory", city: "Berkeley", zip: "94710" });
    const noPhoneNoSite = seedFacility(db, { name: "Mystery Plant", city: "Emeryville", zip: "94608" });
    const ok = seedFacility(db, { name: "Callable Plant", phone: "510-555-0503", city: "Berkeley", zip: "94710" });
    const camp = seedCampaign(db, "All", [customer.facilityId, closed.facilityId, noPhoneSite.facilityId, noPhoneNoSite.facilityId, ok.facilityId]);
    db.prepare(`UPDATE facilities SET lead_status = 'meeting_booked' WHERE id = ?`).run(closed.facilityId);

    const q = computeQueue(db, { campaignId: camp, now: NOW });
    expect(q.items.map((i) => i.facilityName)).toEqual(["Callable Plant"]);
    expect(q.excluded.customers).toEqual([{ facilityId: customer.facilityId, facilityName: "Customer Plant", owner: "Alex Rep" }]);
    expect(q.excluded.closed).toBe(1);
    expect(q.excluded.needsContactRoute).toEqual([
      { facilityId: noPhoneNoSite.facilityId, facilityName: "Mystery Plant", nextAction: "Research the packaging lead" },
      { facilityId: noPhoneSite.facilityId, facilityName: "TCHO-like Chocolate", nextAction: "Find a phone route — check tcho.example.com" },
    ]);
    expect(q.emptyAction).toBeNull();

    // A due callback brings an existing customer back (deliberate expansion / warm follow-up).
    saveCall(
      db,
      call(customer.facilityId, "callback_agreed", {
        routeId: customer.routeId,
        followUp: { kind: "callback", dueLocal: "2026-11-18T09:00", timezone: "America/Los_Angeles", action: "Expansion call", contact: "none" },
      }),
      at("2026-11-17T18:00:00Z"),
    );
    const q2 = computeQueue(db, { campaignId: camp, now: NOW });
    expect(q2.items[0].facilityName).toBe("Customer Plant");
    expect(q2.items[0].crm).toEqual({ status: "customer", owner: "Alex Rep" });
    expect(q2.excluded.customers).toHaveLength(0);
  });

  it("scopes to a campaign's members while due callbacks always surface", () => {
    const inA = seedFacility(db, { name: "In A", phone: "510-555-0601" });
    const inB = seedFacility(db, { name: "In B", phone: "510-555-0602", city: "Oakland", zip: "94607" });
    const a = seedCampaign(db, "A", [inA.facilityId]);
    seedCampaign(db, "B", [inB.facilityId]);
    expect(computeQueue(db, { campaignId: a, now: NOW }).items.map((i) => i.facilityName)).toEqual(["In A"]);
    expect(computeQueue(db, { campaignId: null, now: NOW }).items.map((i) => i.facilityName).sort()).toEqual(["In A", "In B"]);
    saveCall(
      db,
      call(inB.facilityId, "callback_agreed", {
        routeId: inB.routeId,
        followUp: { kind: "callback", dueLocal: "2026-11-18T10:00", timezone: "America/Los_Angeles", action: "Call back", contact: "none" },
      }),
      at("2026-11-17T18:00:00Z"),
    );
    const scoped = computeQueue(db, { campaignId: a, now: NOW });
    expect(scoped.items.map((i) => i.facilityName)).toEqual(["In B", "In A"]);
    expect(scoped.scope).toEqual({ campaignId: a, campaignName: "A" });
    expect(() => computeQueue(db, { campaignId: "cmp_missing", now: NOW })).toThrow(HttpError);
  });

  it("prefers a published switchboard over an unverified (Apollo-only) direct dial", () => {
    const s = seedFacility(db, { name: "Verified Switchboard Plant", phone: "510-555-0701" });
    const c = seedContact(db, s.facilityId, { fullName: "Unverified Person", title: "Ops", roleCategory: "plant_ops" });
    db.prepare(`INSERT INTO phone_numbers (id, e164, display, kind, status, provenance, created_at, updated_at) VALUES ('ph_ap', '+15105550799', '(510) 555-0799', 'direct', 'active', 'apollo', ?, ?)`).run(
      NOW.toISOString(),
      NOW.toISOString(),
    );
    db.prepare(
      `INSERT INTO contact_routes (id, dedupe_key, facility_id, contact_id, phone_id, route_type, status, provenance, created_at, updated_at)
       VALUES ('rt_ap', 'k_ap', ?, ?, 'ph_ap', 'direct_line', 'active', 'apollo', ?, ?)`,
    ).run(s.facilityId, c, NOW.toISOString(), NOW.toISOString());
    seedCampaign(db, "V", [s.facilityId]);
    const item = computeQueue(db, { campaignId: null, now: NOW }).items[0];
    expect(item.route?.routeId).toBe(s.routeId);
    expect(item.fallbackRoute?.routeId).toBe("rt_ap");
  });

  it("treats an engaged lead with no next step as warm", () => {
    const s = seedFacility(db, { name: "Engaged Plant", phone: "510-555-0801" });
    const p = seedFacility(db, { name: "Plain Prospect", phone: "510-555-0802", city: "Oakland", zip: "94607" });
    seedCampaign(db, "E", [p.facilityId, s.facilityId]);
    saveCall(db, call(s.facilityId, "live_conversation", { routeId: s.routeId, answeredBy: "Shift supervisor" }), at("2026-11-12T18:00:00Z"));
    const q = computeQueue(db, { campaignId: null, now: NOW });
    expect(q.items[0].facilityName).toBe("Engaged Plant");
    expect(q.items[0].bucket).toBe("warm");
    expect(q.items[0].shortReason).toBe("Follow up · spoke Nov 12");
    expect(q.items[0].reason).toBe("Spoke with Shift supervisor on Nov 12 (live conversation) and no next step is scheduled yet.");
  });

  it("returns an empty queue with a useful action when nothing is queued", () => {
    const q = computeQueue(db, { campaignId: null, now: NOW });
    expect(q.items).toEqual([]);
    expect(q.current).toBeNull();
    expect(q.emptyAction).toBe("No calls queued — add facilities to a campaign from Research");
  });

  it("ignores evidence-free brief JSON safely", () => {
    const s = seedFacility(db, { name: "Odd Brief Plant", phone: "510-555-0901" });
    seedCampaign(db, "O", [s.facilityId]);
    db.prepare(
      `INSERT INTO briefs (id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at) VALUES ('br_bad', ?, 'x', 'draft', 'saved', '2026-11-01', 'not json', ?, ?)`,
    ).run(s.facilityId, NOW.toISOString(), NOW.toISOString());
    const src = upsertSource(db, { url: "https://example.test/odd", provider: "fixture", provenance: "fixture", retrievedAt: NOW.toISOString() });
    addEvidence(db, { subjectType: "facility", subjectId: s.facilityId, field: "other", claim: "x", status: "published", sourceId: src, observedAt: NOW.toISOString(), provenance: "fixture" });
    const item = computeQueue(db, { campaignId: null, now: NOW }).items[0];
    expect(item.opener).toMatch(/^Hi, this is Nick with Formic\./);
    expect(item.reason).toBe("Production plant in Alameda with a published facility switchboard; from the x company brief.");
  });
});

describe("call blocks — skip, reorder, resume", () => {
  function setup() {
    const names = ["Alpha", "Bravo", "Charlie", "Delta"];
    const fs = names.map((n, i) => seedFacility(db, { name: `${n} Plant`, phone: `510-555-10${10 + i}`, addressLine: `${i + 1} Block St` }));
    const camp = seedCampaign(db, "Blocks", fs.map((f) => f.facilityId));
    return { fs, camp };
  }

  it("starts one active block per scope and resumes it", () => {
    const { camp } = setup();
    const a = startOrResumeBlock(db, camp, NOW);
    const b = startOrResumeBlock(db, camp, at("2026-11-18T19:00:00Z"));
    expect(a.block?.id).toBeTruthy();
    expect(b.block?.id).toBe(a.block?.id);
    expect(a.block?.campaignName).toBe("Blocks");
    const all = startOrResumeBlock(db, null, NOW);
    expect(all.block?.id).not.toBe(a.block?.id);
    expect(getQueue(db, camp, NOW).block?.id).toBe(a.block?.id);
    expect(() => startOrResumeBlock(db, "cmp_missing", NOW)).toThrow(HttpError);
  });

  it("skip sorts after pending, undo restores; reorder persists across reloads; saved outcomes mark items done; end clears the block", () => {
    const { fs, camp } = setup();
    const [A, B, C, D] = fs.map((f) => f.facilityId);
    const block = startOrResumeBlock(db, camp, NOW).block!.id;

    let q = skipInBlock(db, block, A, false, NOW);
    expect(q.items.map((i) => [i.facilityId, i.blockState])).toEqual([
      [B, "pending"],
      [C, "pending"],
      [D, "pending"],
      [A, "skipped"],
    ]);
    expect(q.current?.facilityId).toBe(B);

    q = skipInBlock(db, block, A, true, NOW);
    expect(q.items.map((i) => i.facilityId)).toEqual([A, B, C, D]);

    q = reorderBlock(db, block, [D, B], NOW);
    expect(q.items.map((i) => i.facilityId)).toEqual([A, D, C, B]);
    q = reorderBlock(db, block, [C, A], NOW);
    expect(q.items.map((i) => i.facilityId)).toEqual([C, D, A, B]);
    // Unknown ids are ignored.
    q = reorderBlock(db, block, ["fac_nope"], NOW);
    expect(q.items.map((i) => i.facilityId)).toEqual([C, D, A, B]);

    // Reload with a fresh connection: order and block persist.
    const db2 = openDb(file);
    try {
      const again = getQueue(db2, camp, NOW);
      expect(again.block?.id).toBe(block);
      expect(again.items.map((i) => i.facilityId)).toEqual([C, D, A, B]);
    } finally {
      db2.close();
    }

    // Save an outcome in the block: the item is done, the next pending is current.
    const res = saveCall(db, call(C, "no_answer", { callBlockId: block, routeId: fs[2].routeId }), NOW);
    expect(res.queue.current?.facilityId).toBe(D);
    expect(res.queue.items.map((i) => [i.facilityId, i.blockState])).toEqual([
      [D, "pending"],
      [A, "pending"],
      [B, "pending"],
      [C, "done"],
    ]);
    // Skipping a done item keeps it done.
    expect(skipInBlock(db, block, C, false, NOW).items.find((i) => i.facilityId === C)?.blockState).toBe("done");

    // A callback that becomes due keeps its deterministic first slot despite manual order.
    saveCall(
      db,
      call(B, "callback_agreed", {
        routeId: fs[1].routeId,
        followUp: { kind: "callback", dueLocal: "2026-11-18T11:00", timezone: "America/Los_Angeles", action: "Call back", contact: "none" },
      }),
      NOW,
    );
    const later = getQueue(db, camp, at("2026-11-18T19:05:00Z"));
    expect(later.current?.facilityId).toBe(B);
    expect(later.items.filter((i) => i.blockState === "pending").map((i) => i.facilityId)).toEqual([B, D, A]);

    // All pending skipped: useful empty action.
    skipInBlock(db, block, D, false, NOW);
    skipInBlock(db, block, A, false, NOW);
    skipInBlock(db, block, B, false, NOW);
    const allSkipped = getQueue(db, camp, NOW);
    expect(allSkipped.current).toBeNull();
    expect(allSkipped.emptyAction).toMatch(/^2 skipped — undo a skip/);

    const ended = endBlock(db, block, NOW);
    expect(ended.block).toBeNull();
    expect(ended.items.every((i) => i.blockState === "pending")).toBe(true);
    expect(() => skipInBlock(db, block, A, false, NOW)).toThrow(/ended/);
    expect(getQueue(db, camp, NOW).block).toBeNull();
  });

  it("a block left open from an earlier day is not resumed: yesterday's calls are callable again today", () => {
    const { fs, camp } = setup();
    const monday = at("2026-11-16T18:00:00Z");
    const block = startOrResumeBlock(db, camp, monday).block!.id;
    saveCall(db, call(fs[0].facilityId, "no_answer", { callBlockId: block, routeId: fs[0].routeId }), monday);
    expect(getQueue(db, camp, monday).items.find((i) => i.facilityId === fs[0].facilityId)?.blockState).toBe("done");

    const wednesday = NOW;
    const view = getQueue(db, camp, wednesday);
    expect(view.block).toBeNull();
    expect(view.items.every((i) => i.blockState === "pending")).toBe(true);
    const fresh = startOrResumeBlock(db, camp, wednesday);
    expect(fresh.block?.id).not.toBe(block);
    expect((db.prepare(`SELECT status FROM call_blocks WHERE id = ?`).get(block) as { status: string }).status).toBe("ended");
    expect(fresh.items.find((i) => i.facilityId === fs[0].facilityId)?.shortReason).toBe("Retry · no answer Nov 16");
  });

  it("wrong person for a role reached through the switchboard records the pairing so that role is not suggested on that number again", () => {
    const s = seedFacility(db, { name: "Role Switchboard Plant", phone: "510-555-1201" });
    const role = seedContact(db, s.facilityId, { targetRole: "Production / packing manager", roleCategory: "plant_ops" });
    const eng = seedContact(db, s.facilityId, { targetRole: "Maintenance engineer", roleCategory: "engineering" });
    db.prepare(
      `INSERT INTO briefs (id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at) VALUES ('br_r', ?, 'Role Co', 'ready', 'saved', '2026-11-01', ?, ?, ?)`,
    ).run(s.facilityId, JSON.stringify({ whoKnowsTheWork: { targetRoles: ["Production / packing manager"] } }), NOW.toISOString(), NOW.toISOString());
    seedCampaign(db, "R", [s.facilityId]);
    const before = computeQueue(db, { campaignId: null, now: NOW }).items[0];
    expect(before.contact).toMatchObject({ id: role, targetRole: "Production / packing manager" });
    expect(before.route?.routeId).toBe(s.routeId);

    saveCall(db, call(s.facilityId, "wrong_number", { routeId: before.route!.routeId, contactId: before.contact.id, wrongPerson: true }), at("2026-11-17T18:00:00Z"));
    const pairing = routeViews(db, s.facilityId).find((r) => r.contactId === role)!;
    expect(pairing).toMatchObject({ status: "retired", retiredReason: "wrong_person", provenance: "call" });
    expect(pairing.phone?.id).toBe(s.phoneId);

    const after = computeQueue(db, { campaignId: null, now: NOW }).items[0];
    expect(after.route?.routeId).toBe(s.routeId);
    expect(after.contact.id).toBe(eng);
    expect(after.contact.targetRole).toBe("Maintenance engineer");
  });

  it("routes and campaigns share one facility record: a correction in one campaign applies to the other's queue", () => {
    const s = seedFacility(db, { name: "Two Campaign Plant", phone: "510-555-1101" });
    const kim = seedContact(db, s.facilityId, { fullName: "Kim", title: "Packaging lead", roleCategory: "packaging" });
    const kimRoute = seedContactRoute(db, s.facilityId, kim, s.phoneId!);
    const a = seedCampaign(db, "A", [s.facilityId]);
    const b = seedCampaign(db, "B", [s.facilityId]);
    expect(computeQueue(db, { campaignId: b, now: NOW }).items[0].contact.name).toBe("Kim");
    saveCall(db, call(s.facilityId, "live_conversation", { campaignId: a, routeId: kimRoute, contactId: kim, wrongPerson: true }), NOW);
    const itemB = computeQueue(db, { campaignId: b, now: NOW }).items[0];
    expect(itemB.contact.name).not.toBe("Kim");
    expect(itemB.route?.routeId).toBe(s.routeId);
    expect(itemB.lastTouch?.campaignName).toBe("A");
    expect(routeViews(db, s.facilityId).find((r) => r.id === kimRoute)?.callable).toBe(false);
  });
});

describe("queue — credibility review (decision 5)", () => {
  /** Review state as the revalidation pass writes it (TEST DATA ONLY). */
  const review = (id: string, status: "needs_review" | "linked", reason: string) =>
    db.prepare(`UPDATE facilities SET review_status = ?, review_reasons_json = ? WHERE id = ?`).run(status, JSON.stringify([{ code: "test", text: reason }]), id);

  it("holds new research-backed prospects that need review, with the reason; eligible prospects still queue", () => {
    const ok = seedFacility(db, { name: "Eligible Test Plant", phone: "510-555-0401" });
    const held = seedFacility(db, { name: "Interactive Test Properties Map", phone: "510-555-0402" });
    const dup = seedFacility(db, { name: "Connect — Test site", phone: "510-555-0403" });
    review(held.facilityId, "needs_review", "Identity unresolved: a map page, not one business.");
    review(dup.facilityId, "linked", "Same site as another record.");
    db.prepare(
      `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, signals_json, created_at, updated_at)
       VALUES ('fl_q', ?, ?, 'same_site', 'auto', '{}', ?, ?)`,
    ).run(dup.facilityId, ok.facilityId, NOW.toISOString(), NOW.toISOString());
    const camp = seedCampaign(db, "Review test", [ok.facilityId, held.facilityId, dup.facilityId]);
    const q = computeQueue(db, { campaignId: camp, now: NOW });
    // The linked record is the same site as the eligible plant: one queue item for the site (spec §3: one actionable
    // facility), carrying both records' routes; it is never queued twice nor held.
    expect(q.items.map((i) => i.facilityId)).toEqual([ok.facilityId]);
    expect(q.excluded.needsReview).toEqual([
      { facilityId: held.facilityId, facilityName: "Interactive Test Properties Map", reason: "Identity unresolved: a map page, not one business." },
    ]);
    // Members are kept: the campaign still lists all three.
    expect(db.prepare(`SELECT COUNT(*) AS n FROM campaign_members WHERE campaign_id = ? AND status = 'active'`).get(camp)).toEqual({ n: 3 });
    // A campaign holding only the linked record queues the site through its canonical record.
    const onlyLinked = seedCampaign(db, "Linked only", [dup.facilityId]);
    expect(computeQueue(db, { campaignId: onlyLinked, now: NOW }).items.map((i) => i.facilityId)).toEqual([ok.facilityId]);
  });

  it("an empty queue names the review hold as the next action", () => {
    const held = seedFacility(db, { name: "Held Test Plant", phone: "510-555-0404" });
    review(held.facilityId, "needs_review", "Site unverified: no street address is documented.");
    const camp = seedCampaign(db, "Only held", [held.facilityId]);
    const q = computeQueue(db, { campaignId: camp, now: NOW });
    expect(q.items).toEqual([]);
    expect(q.emptyAction).toContain("1 facility needs review before calling");
  });

  it("due callbacks and referrals always surface, even when the site is under review", () => {
    const pantry = seedFacility(db, { name: "Pantry Test — Newark", type: "fulfillment_center", phone: "510-555-0405", city: "Newark", zip: "94560" });
    const camp = seedCampaign(db, "Callbacks", [pantry.facilityId]);
    const route = routeViews(db, pantry.facilityId)[0];
    saveCall(db, callbackSave(pantry.facilityId, route.id), at("2026-11-18T18:40:00.000Z"));
    review(pantry.facilityId, "needs_review", "Site unverified: no street address is documented.");
    // Before the callback is due it waits as a future callback (not as a review hold).
    const before = computeQueue(db, { campaignId: camp, now: at("2026-11-18T19:00:00.000Z") });
    expect(before.excluded.futureCallbacks.map((f) => f.facilityId)).toEqual([pantry.facilityId]);
    expect(before.excluded.needsReview).toEqual([]);
    // When the callback is due: it is first, regardless of the review state.
    const due = computeQueue(db, { campaignId: camp, now: at("2026-11-19T18:05:00.000Z") });
    expect(due.items[0]).toMatchObject({ facilityId: pantry.facilityId, bucket: "due_callback" });
    expect(due.excluded.needsReview).toEqual([]);
  });
});

describe("queue — credibility review: referrals", () => {
  it("a pending referral surfaces as warm even when the site is under review", () => {
    const plant = seedFacility(db, { name: "Referral Test Plant", phone: "510-555-0406" });
    const camp = seedCampaign(db, "Referrals", [plant.facilityId]);
    const route = routeViews(db, plant.facilityId)[0];
    saveCall(
      db,
      call(plant.facilityId, "referral", {
        routeId: route.id,
        answeredBy: "Receptionist",
        referral: { referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Packaging lead", reason: "Runs the packing line" },
      }),
      at("2026-11-18T18:40:00.000Z"),
    );
    db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ? WHERE id = ?`).run(
      JSON.stringify([{ code: "test", text: "Possible duplicate of another record." }]),
      plant.facilityId,
    );
    const q = computeQueue(db, { campaignId: camp, now: at("2026-11-18T19:30:00.000Z") });
    expect(q.excluded.needsReview).toEqual([]);
    expect(q.items.find((i) => i.facilityId === plant.facilityId)).toMatchObject({ bucket: "warm" });
  });
});

describe("queue route wording matches the route pill (ROUTE_TYPE_LABEL)", () => {
  it("a company line is never called a site line, and a facility switchboard is never called a company line", () => {
    expect(routeWording({ routeType: "company_line", provenance: "live" }, null)).toEqual({
      short: "company line",
      long: "published company line (ask to be routed to the site)",
    });
    expect(routeWording({ routeType: "facility_switchboard", provenance: "saved" }, null)).toEqual({ short: "facility switchboard", long: "published facility switchboard" });
    expect(routeWording({ routeType: "facility_switchboard", provenance: "manual" }, null).long).toBe("confirmed facility switchboard");
    expect(routeWording({ routeType: "company_line", provenance: "apollo" }, null).long).toMatch(/^unverified company line/);
    expect(routeWording({ routeType: "direct_line", provenance: "live" }, { full_name: "Jo Park" }).long).toBe("published direct line for Jo Park");
    for (const t of ["company_line", "facility_switchboard", "corporate_office", "email", "web_form"] as const)
      expect(routeWording({ routeType: t, provenance: "live" }, null).short).not.toBe("phone");
  });

  it("the queue's reason for a company-line route says company line, as the pill does", () => {
    const s = seedFacility(db, { name: "Company Line Bakery", phone: "510-555-0911", tags: [["product", "bread"]] });
    db.prepare(`UPDATE contact_routes SET route_type = 'company_line' WHERE facility_id = ?`).run(s.facilityId);
    seedCampaign(db, "CL", [s.facilityId]);
    const item = computeQueue(db, { campaignId: null, now: NOW }).items.find((i) => i.facilityId === s.facilityId)!;
    expect(item.route?.routeType).toBe("company_line");
    expect(item.shortReason).toMatch(/· company line$/);
    expect(item.reason).toMatch(/with a published company line \(ask to be routed to the site\)/);
  });
});
