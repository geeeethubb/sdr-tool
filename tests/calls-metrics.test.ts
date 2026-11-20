import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { computeMetrics, median, parseRange } from "@/lib/calls/metrics";
import { HttpError } from "@/lib/http";
import { CALL_OUTCOMES } from "@/lib/types";
import { at, call, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

const fu = (dueLocal = "2026-11-20T10:00") => ({ kind: "callback" as const, dueLocal, timezone: "America/Los_Angeles", action: "Call back", contact: "none" as const });

function seedCalls() {
  const s = seedFacility(db, { name: "Metrics Plant", phone: "510-555-0300", researchedAt: "2026-11-17T16:00:00.000Z" });
  const t = seedFacility(db, { name: "Metrics Two", phone: "510-555-0301", city: "Oakland", zip: "94607", researchedAt: "2026-11-17T16:00:00.000Z" });
  const u = seedFacility(db, { name: "Metrics Three", phone: "510-555-0302", city: "Berkeley", zip: "94710", researchedAt: "2026-11-17T16:00:00.000Z" });
  // Nov 17 (PT) — five saved outcomes
  saveCall(
    db,
    call(s.facilityId, "referral", {
      routeId: s.routeId,
      referral: { referrerRole: "Receptionist", askForName: "Dana" },
      followUp: { ...fu(), contact: "referred" },
    }),
    at("2026-11-17T17:00:00Z"),
  ); // referral + callback: opened a next step ONCE
  saveCall(db, call(t.facilityId, "no_answer", { routeId: t.routeId }), at("2026-11-17T17:10:00Z"));
  saveCall(db, call(t.facilityId, "voicemail", { routeId: t.routeId, followUp: fu() }), at("2026-11-17T17:20:00Z")); // own reminder, not agreed
  saveCall(db, call(u.facilityId, "callback_agreed", { routeId: u.routeId, followUp: fu() }), at("2026-11-17T17:30:00Z"));
  saveCall(
    db,
    call(u.facilityId, "meeting_booked", { routeId: u.routeId, meeting: { startLocal: "2026-12-01T09:00", timezone: "America/Los_Angeles" } }),
    at("2026-11-17T18:00:00Z"),
  );
  // Nov 18 (PT) — one gatekeeper
  saveCall(db, call(s.facilityId, "gatekeeper", { routeId: s.routeId }), at("2026-11-18T17:00:00Z"));
  // Imported history: never counted as a completed attempt.
  saveCall(db, call(s.facilityId, "live_conversation", { idempotencyKey: "import:callnotes:row-7", routeId: s.routeId }), at("2026-11-10T17:00:00Z"));
  // Dial clicks (not attempts)
  db.prepare(`INSERT INTO dial_events (id, facility_id, method, created_at) VALUES ('d1', ?, 'tel_link', '2026-11-17T16:30:00.000Z')`).run(s.facilityId);
  db.prepare(`INSERT INTO dial_events (id, facility_id, method, created_at) VALUES ('d2', ?, 'copy', '2026-11-18T16:59:00.000Z')`).run(s.facilityId);
  return { s, t, u };
}

describe("computeMetrics", () => {
  it("counts completed attempts with denominators, once per call, excluding imported history", () => {
    seedCalls();
    const m = computeMetrics(db, {});
    expect(m.completedAttempts).toBe(6);
    expect(m.reachedPerson).toEqual({ count: 4, denominator: 6, label: "of completed attempts" });
    expect(m.namedReferrals).toEqual({ count: 1, denominator: 6, label: "of completed attempts" });
    expect(m.agreedFollowUps).toEqual({ count: 2, denominator: 6, label: "of completed attempts" });
    expect(m.meetingsBooked).toEqual({ count: 1, denominator: 6, label: "of completed attempts" });
    // referral+callback (1) + callback_agreed (1) + meeting (1) = 3; the voicemail reminder does not count.
    expect(m.openedNextStep).toEqual({ count: 3, denominator: 6, label: "of completed attempts" });
    expect(m.dialsOpened).toBe(2);
    expect(m.byOutcome.map((b) => b.outcome)).toEqual(CALL_OUTCOMES.map((o) => o.value));
    expect(Object.fromEntries(m.byOutcome.map((b) => [b.outcome, b.count]))).toEqual({
      no_answer: 1,
      voicemail: 1,
      wrong_number: 0,
      gatekeeper: 1,
      live_conversation: 0,
      referral: 1,
      callback_agreed: 1,
      meeting_booked: 1,
      disqualified: 0,
    });
  });

  it("filters by Pacific-time days (to is inclusive) and by timestamps", () => {
    seedCalls();
    const day17 = computeMetrics(db, { from: "2026-11-17", to: "2026-11-17" });
    expect(day17.completedAttempts).toBe(5);
    expect(day17.dialsOpened).toBe(1);
    expect(day17.from).toBe("2026-11-17");
    const day18 = computeMetrics(db, { from: "2026-11-18", to: "2026-11-18" });
    expect(day18.completedAttempts).toBe(1);
    expect(day18.reachedPerson.count).toBe(1);
    const iso = computeMetrics(db, { from: "2026-11-17T17:15:00Z", to: "2026-11-17T17:30:00Z" });
    expect(iso.completedAttempts).toBe(2);
    const empty = computeMetrics(db, { from: "2026-01-01", to: "2026-01-02" });
    expect(empty.completedAttempts).toBe(0);
    expect(empty.reachedPerson).toEqual({ count: 0, denominator: 0, label: "of completed attempts" });
    expect(empty.byOutcome.every((b) => b.count === 0)).toBe(true);
  });

  it("measures research-to-first-dial per facility (dial click or first saved call, whichever is first)", () => {
    const { s, t, u } = seedCalls();
    const m = computeMetrics(db, {});
    // s: researched 16:00Z, first dial click 16:30Z -> 30 min; t: first call 17:10Z -> 70; u: first call 17:30Z -> 90
    expect(m.researchToFirstDial.facilitiesMeasured).toBe(3);
    expect(m.researchToFirstDial.samples).toEqual([
      { facilityId: s.facilityId, facilityName: "Metrics Plant", minutes: 30 },
      { facilityId: t.facilityId, facilityName: "Metrics Two", minutes: 70 },
      { facilityId: u.facilityId, facilityName: "Metrics Three", minutes: 90 },
    ]);
    expect(m.researchToFirstDial.medianMinutes).toBe(70);
    expect(computeMetrics(db, { from: "2026-11-19" }).researchToFirstDial).toEqual({ facilitiesMeasured: 0, medianMinutes: null, samples: [] });
  });

  it("rejects malformed ranges", () => {
    expect(() => computeMetrics(db, { from: "yesterday" })).toThrow(HttpError);
    expect(() => computeMetrics(db, { from: "2026-11-18", to: "2026-11-01" })).toThrow(/before its end/);
    expect(parseRange(null, null)).toEqual({ fromIso: null, toExclusiveIso: null });
    expect(parseRange("2026-11-17", "2026-11-17")).toEqual({ fromIso: "2026-11-17T08:00:00.000Z", toExclusiveIso: "2026-11-18T08:00:00.000Z" });
  });

  it("computes medians", () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([1, 9, 3, 7])).toBe(5);
  });
});
