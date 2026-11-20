/**
 * A rep's route-type correction sticks (spec §3 "Preserve … rep corrections"; plan decision 1/3: rep decisions always
 * win): re-entering a published number with a type on the facility contact form, or POST /api/review-decisions
 * 'route' 'retype', is a review decision the routes pass never reverts. The route keeps its documented origin.
 * TEST DATA ONLY: invented businesses on *.example domains; temp databases (never ./data).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";

vi.mock("server-only", () => ({}));

import { upsertFacilityContact } from "@/lib/calls/facility";
import { recordReviewDecision } from "@/lib/review/decisions";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { routeViews } from "@/lib/read";
import { reviewDb, seedSite } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");
let db: DB;
let cleanup: () => void;
beforeEach(() => {
  ({ db, cleanup } = reviewDb());
});
afterEach(() => cleanup());

function footerSite() {
  const s = seedSite(db, {
    name: "Test Hearth Breads — Alameda site",
    org: { name: "Test Hearth Breads", domain: "testhearth.example" },
    address: "707 Test Tower Avenue",
    city: "Alameda",
    zip: "94501",
    source: { url: "https://testhearth.example/", title: "Test Hearth Breads" },
    phone: { raw: "510-555-0142", routeType: "facility_switchboard", label: "Company number (site footer)" },
  });
  revalidateWorkspace(db, NOW);
  const route = routeViews(db, s.facilityId).find((r) => r.phone)!;
  return { ...s, routeId: route.id };
}

describe("route type corrections", () => {
  it("the rules type a footer number as a company line (control)", () => {
    const s = footerSite();
    expect(routeViews(db, s.facilityId).find((r) => r.id === s.routeId)).toMatchObject({ routeType: "company_line", basis: "published" });
  });

  it("a rep re-entering the number as the site switchboard keeps that type through every revalidation; its origin is kept", () => {
    const s = footerSite();
    upsertFacilityContact(db, s.facilityId, { phone: "(510) 555-0142", routeType: "facility_switchboard", source: "rep_confirmed", note: "Rings at the plant" }, NOW);
    const after = () => routeViews(db, s.facilityId).find((r) => r.id === s.routeId)!;
    expect(after()).toMatchObject({ routeType: "facility_switchboard", provenance: "live" });
    revalidateWorkspace(db, NOW);
    revalidateWorkspace(db, NOW);
    expect(after().routeType).toBe("facility_switchboard");
    expect(after().routeTypeReason).toBe("Set by a rep");
    const d = db.prepare(`SELECT decision, value_json FROM review_decisions WHERE subject_type = 'route' AND subject_key = ?`).get(s.routeId) as { decision: string; value_json: string };
    expect(d).toEqual({ decision: "retype", value_json: JSON.stringify({ routeType: "facility_switchboard" }) });
    // Same with source "manual" (entered by the rep).
    upsertFacilityContact(db, s.facilityId, { phone: "(510) 555-0142", routeType: "corporate_office", source: "manual" }, NOW);
    revalidateWorkspace(db, NOW);
    expect(after().routeType).toBe("corporate_office");
  });

  it("POST /api/review-decisions accepts a route retype and a confirm; bad input is rejected", () => {
    const s = footerSite();
    expect(recordReviewDecision(db, { subjectType: "route", subjectKey: s.routeId, decision: "retype", value: { routeType: "facility_switchboard" } }, NOW)).toMatchObject({
      ok: true,
      facilityId: s.facilityId,
    });
    expect(routeViews(db, s.facilityId).find((r) => r.id === s.routeId)!.routeType).toBe("facility_switchboard");
    revalidateWorkspace(db, NOW);
    expect(routeViews(db, s.facilityId).find((r) => r.id === s.routeId)!.routeType).toBe("facility_switchboard");
    expect(() => recordReviewDecision(db, { subjectType: "route", subjectKey: s.routeId, decision: "retype" }, NOW)).toThrow(/route type/i);
    expect(() => recordReviewDecision(db, { subjectType: "route", subjectKey: s.routeId, decision: "rename", value: { name: "x" } }, NOW)).toThrow();
    expect(() => recordReviewDecision(db, { subjectType: "route", subjectKey: "rt_missing", decision: "confirm" }, NOW)).toThrow(/Route/);
  });

  it("a facility link to itself is refused even with whitespace around the ids; rename strips control characters", () => {
    const s = footerSite();
    expect(() => recordReviewDecision(db, { subjectType: "facility_link", subjectKey: `${s.facilityId} | ${s.facilityId}`, decision: "link" }, NOW)).toThrow(/linked to itself/);
    expect(() => recordReviewDecision(db, { subjectType: "facility_link", subjectKey: `${s.facilityId} |${s.facilityId}`, decision: "link" }, NOW)).toThrow(/linked to itself/);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM review_decisions WHERE subject_type = 'facility_link'`).get()).toEqual({ n: 0 });
    recordReviewDecision(db, { subjectType: "facility", subjectKey: s.facilityId, decision: "rename", value: { name: "Evil‮gnp.exe\u0000" } }, NOW);
    const v = db.prepare(`SELECT value_json FROM review_decisions WHERE subject_type = 'facility' AND decision = 'rename'`).get() as { value_json: string };
    expect(JSON.parse(v.value_json).name).toBe("Evil gnp.exe");
  });
});
