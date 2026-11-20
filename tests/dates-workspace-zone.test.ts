/**
 * Date-only values stored or written by the server are the calendar day in the workspace zone (America/Los_Angeles),
 * never the UTC day (spec §3: distinguish publication, retrieval and rep-confirmation dates; §5 time zones): an evening
 * Pacific call is recorded and shown on the day it happened, and the claim text and the route date agree.
 * TEST DATA ONLY: invented businesses on example.test, temp databases (never ./data).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { upsertFacilityContact } from "@/lib/calls/facility";
import { csvFileName } from "@/lib/calls/handoffs";
import { routeViews } from "@/lib/read";
import { isoDate } from "@/lib/util/time";
import { fmtDay } from "@/lib/research/researchUtil";
import { pageOrRetrievedDate } from "@/lib/review/dates";
import { repairConfirmationDates } from "@/lib/review/content";
import { call, seedFacility, tmpDb } from "./calls-fixtures";

/** Thu Nov 19 2026, 7:30 PM PST (already Nov 20 in UTC). */
const EVENING = new Date("2026-11-20T03:30:00.000Z");

let db: DB;
let cleanup: () => void;
beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

describe("workspace-zone dates", () => {
  it("isoDate and fmtDay give the Pacific calendar day of an instant; date-only values are kept as written", () => {
    expect(isoDate(EVENING)).toBe("2026-11-19");
    expect(isoDate("2026-11-20T03:30:00.000Z")).toBe("2026-11-19");
    expect(isoDate("2026-11-20")).toBe("2026-11-20");
    expect(isoDate(EVENING, "America/New_York")).toBe("2026-11-19");
    expect(isoDate("2026-11-20T09:00:00.000Z")).toBe("2026-11-20");
    expect(fmtDay("2026-11-20T03:21:00.000Z")).toBe("Nov 19, 2026");
    expect(fmtDay("2026-11-20")).toBe("Nov 20, 2026");
    expect(pageOrRetrievedDate(null, "2026-11-20T03:21:00.000Z")).toBe("page date unknown, retrieved Nov 19, 2026");
    expect(csvFileName("handoffs", EVENING)).toMatch(/-2026-11-19\.csv$/);
  });

  it("an evening referral stores the route and phone on the day of the call, matching the claim text", () => {
    const s = seedFacility(db, { name: "Evening Test Pantry — Newark", phone: "510-555-0820", city: "Newark", zip: "94560" });
    saveCall(
      db,
      call(s.facilityId, "referral", {
        routeId: s.routeId!,
        answeredBy: "Maria (receptionist)",
        occurredAt: EVENING.toISOString(),
        referral: { referrerName: "Maria", referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Fulfillment lead", askForPhone: "510-555-0821", reason: "Runs kitting" },
      }),
      EVENING,
    );
    const direct = routeViews(db, s.facilityId).find((r) => r.routeType === "direct_line")!;
    expect(direct.sourceDate).toBe("2026-11-19");
    const phone = db.prepare(`SELECT source_date FROM phone_numbers WHERE e164 = '+15105550821'`).get() as { source_date: string };
    expect(phone.source_date).toBe("2026-11-19");
    const claims = (db.prepare(`SELECT claim FROM evidence WHERE provenance = 'call'`).all() as { claim: string }[]).map((r) => r.claim).join(" | ");
    expect(claims).toContain("Nov 19, 2026");
    expect(claims).not.toContain("Nov 20, 2026");
  });

  it("a rep-entered number in the evening is dated that day", () => {
    const s = seedFacility(db, { name: "Evening Test Bakery", phone: null });
    upsertFacilityContact(db, s.facilityId, { phone: "510-555-0830", routeType: "facility_switchboard", source: "rep_confirmed" }, EVENING);
    expect(routeViews(db, s.facilityId).find((r) => r.phone)!.sourceDate).toBe("2026-11-19");
  });

  it("the repair rewrites a call-confirmed date stored as the UTC day, once (repeatable); a published date is never touched", () => {
    // The repair reads the confirmation instant from the rows' own timestamps (written from the wall clock), so pin the
    // clock to the evening call: otherwise the case passes only while the real clock is between 4 PM and midnight Pacific.
    vi.useFakeTimers({ now: EVENING, toFake: ["Date"] });
    try {
      repairCase();
    } finally {
      vi.useRealTimers();
    }
  });

  function repairCase() {
    const s = seedFacility(db, { name: "Repair Test Plant", phone: "510-555-0840" });
    saveCall(
      db,
      call(s.facilityId, "referral", {
        routeId: s.routeId!,
        occurredAt: EVENING.toISOString(),
        referral: { referrerRole: "Receptionist", askForName: "Lee", askForTitle: "Plant manager", askForPhone: "510-555-0841", reason: "Runs the line" },
      }),
      EVENING,
    );
    // The old build stored the UTC day.
    db.prepare(`UPDATE contact_routes SET source_date = '2026-11-20' WHERE provenance = 'call'`).run();
    db.prepare(`UPDATE phone_numbers SET source_date = '2026-11-20' WHERE e164 = '+15105550841'`).run();
    const published = routeViews(db, s.facilityId).find((r) => r.id === s.routeId)!.sourceDate;
    expect(repairConfirmationDates(db, { facilityIds: null })).toBeGreaterThan(0);
    expect(routeViews(db, s.facilityId).find((r) => r.routeType === "direct_line")!.sourceDate).toBe("2026-11-19");
    expect((db.prepare(`SELECT source_date FROM phone_numbers WHERE e164 = '+15105550841'`).get() as { source_date: string }).source_date).toBe("2026-11-19");
    expect(routeViews(db, s.facilityId).find((r) => r.id === s.routeId)!.sourceDate).toBe(published);
    expect(repairConfirmationDates(db, { facilityIds: null })).toBe(0);
  }
});
