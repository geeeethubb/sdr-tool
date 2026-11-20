import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { csvFileName, getHandoff, handoffCopyText, handoffsCsv, listHandoffs, updateHandoff } from "@/lib/calls/handoffs";
import { HttpError } from "@/lib/http";
import { setFacilityTag } from "@/lib/repo";
import { HANDOFF_FIELD_LABELS } from "@/lib/types";
import { NOW, call, count, key, seedBakeryMatch, seedContact, seedContactRoute, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

function book(extra: Record<string, unknown> = {}) {
  const s = seedFacility(db, {
    name: "Handoff Bakery — Alameda Point",
    org: "Handoff Bakery Inc",
    addressLine: "707 W. Tower Avenue, Suite A",
    city: "Alameda",
    zip: "94501",
    phone: "510-868-0142",
    website: "https://www.handoff-bakery.test/",
    crm: { status: "prospect", owner: "Alex Rep" },
  });
  const c = seedContact(db, s.facilityId, { fullName: "Robin Diaz", title: "Plant manager", roleCategory: "plant_ops" });
  const r = seedContactRoute(db, s.facilityId, c, s.phoneId!);
  setFacilityTag(db, s.facilityId, "work_step", "case packing", "call_confirmed");
  setFacilityTag(db, s.facilityId, "work_step", "bagging", "hypothesis");
  const res = saveCall(
    db,
    call(s.facilityId, "meeting_booked", {
      routeId: r,
      contactId: c,
      notes: "Two wrap lines feed one case station.",
      meeting: { startLocal: "2026-12-01T09:30", timezone: "America/Los_Angeles", automationInterest: "Case packing after flow wrapping" },
      ...extra,
    }),
    NOW,
  );
  return { s, c, res };
}

describe("meeting -> handoff draft", () => {
  it("fills only known fields and leaves unknowns blank", () => {
    const { s, res } = book();
    expect(res.handoffId).toBeTruthy();
    expect(res.activity.handoffId).toBe(res.handoffId);
    const h = getHandoff(db, res.handoffId!)!;
    expect(h.status).toBe("draft");
    expect(h.facilityId).toBe(s.facilityId);
    expect(h.fields).toEqual({
      accountName: "Handoff Bakery Inc",
      siteName: "Handoff Bakery — Alameda Point",
      siteAddress: "707 W. Tower Avenue, Suite A",
      siteCity: "Alameda",
      siteState: "CA",
      siteZip: "94501",
      website: "https://www.handoff-bakery.test/",
      contactName: "Robin Diaz",
      contactTitle: "Plant manager",
      contactPhone: "(510) 868-0142",
      contactEmail: "",
      meetingStart: "2026-12-01T09:30",
      meetingTimeZone: "America/Los_Angeles",
      territoryRep: "Alex Rep",
      automationInterest: "Case packing after flow wrapping",
      confirmedLines: "case packing",
      confirmedShifts: "",
      confirmedStaffing: "",
      painPoints: "",
      obstacles: "",
      notes: "Two wrap lines feed one case station.",
      leadSource: "SDR outbound — Formic SDR Workbench",
      sdrOwner: "Nick",
      // Pilot pass BP9: no meeting note → no agreed next step; the hypothesis-only bagging tag is research to verify
      // (case packing was confirmed on a call, so it is left out).
      nextStep: "",
      researchToVerify: "Not confirmed on a call: Packing method unconfirmed (bagging).",
    });
    expect((db.prepare(`SELECT lead_status FROM facilities WHERE id = ?`).get(s.facilityId) as { lead_status: string }).lead_status).toBe("meeting_booked");
  });

  it("meeting territory rep wins over the account owner; no contact recorded means blank contact name, the dialed number kept", () => {
    const s = seedFacility(db, { name: "No Contact Plant", phone: "510-555-0400" });
    const res = saveCall(
      db,
      call(s.facilityId, "meeting_booked", { routeId: s.routeId, meeting: { startLocal: "2026-12-02T14:00", timezone: "America/Chicago", territoryRep: "Jamie West" } }),
      NOW,
    );
    const h = getHandoff(db, res.handoffId!)!;
    expect(h.fields.territoryRep).toBe("Jamie West");
    expect(h.fields.contactName).toBe("");
    expect(h.fields.contactTitle).toBe("");
    // The number the meeting was booked on is recorded, never dropped (spec §5: missing fields honestly labeled).
    expect(h.fields.contactPhone).toBe("(510) 555-0400");
    expect(h.fields.automationInterest).toBe("");
    expect(h.fields.meetingTimeZone).toBe("America/Chicago");
  });

  it("a meeting booked through a company line keeps who answered and the dialed number on the handoff and CSV", () => {
    const s = seedFacility(db, { name: "Company Line Plant", phone: "707-555-0410", routeType: "company_line" });
    const res = saveCall(
      db,
      call(s.facilityId, "meeting_booked", { routeId: s.routeId, answeredBy: "Plant manager", meeting: { startLocal: "2026-12-03T10:00", timezone: "America/Los_Angeles" } }),
      NOW,
    );
    const h = getHandoff(db, res.handoffId!)!;
    expect(h.fields).toMatchObject({ contactName: "", contactTitle: "Plant manager", contactPhone: "(707) 555-0410" });
    expect(handoffsCsv([h])).toContain("Plant manager");
    const named = saveCall(
      db,
      call(s.facilityId, "meeting_booked", { routeId: s.routeId, answeredBy: "Maria Lopez (operations manager)", meeting: { startLocal: "2026-12-04T10:00", timezone: "America/Los_Angeles" } }),
      NOW,
    );
    expect(getHandoff(db, named.handoffId!)!.fields).toMatchObject({ contactName: "Maria Lopez", contactTitle: "operations manager", contactPhone: "(707) 555-0410" });
    const person = saveCall(
      db,
      call(s.facilityId, "meeting_booked", { routeId: s.routeId, answeredBy: "Maria Lopez", meeting: { startLocal: "2026-12-05T10:00", timezone: "America/Los_Angeles" } }),
      NOW,
    );
    expect(getHandoff(db, person.handoffId!)!.fields).toMatchObject({ contactName: "Maria Lopez", contactTitle: "" });
  });

  it("a retried meeting save keeps one handoff", () => {
    const { s, c, res } = book();
    const again = saveCall(
      db,
      { idempotencyKey: (db.prepare(`SELECT idempotency_key FROM call_activities WHERE id = ?`).get(res.activity.id) as { idempotency_key: string }).idempotency_key, facilityId: s.facilityId, contactId: c, outcome: "meeting_booked", meeting: { startLocal: "2026-12-01T09:30", timezone: "America/Los_Angeles" } },
      NOW,
    );
    expect(again.duplicate).toBe(true);
    expect(again.handoffId).toBe(res.handoffId);
    expect(count(db, "handoffs")).toBe(1);
  });
});

describe("pilot pass handoff fields (BP9)", () => {
  it("the agreed next step comes from the meeting note; unverified research lists documented steps with scope and year, minus call-confirmed ones", () => {
    const s = seedBakeryMatch(db);
    setFacilityTag(db, s.facilityId, "process", "mixing", "call_confirmed");
    const res = saveCall(
      db,
      call(s.facilityId, "meeting_booked", {
        routeId: s.routeId,
        answeredBy: "Plant manager",
        notes: "Runs two bread lines.",
        meeting: { startLocal: "2026-12-01T09:30", timezone: "America/Los_Angeles", notes: "Walk the packing line on Dec 1; bring case-packer specs." },
      }),
      NOW,
    );
    const h = getHandoff(db, res.handoffId!)!;
    expect(h.fields.nextStep).toBe("Walk the packing line on Dec 1; bring case-packer specs.");
    expect(h.fields.notes).toBe("Runs two bread lines.");
    // Mixing was confirmed on a call, so only baking is left; bagging and case packing were never confirmed.
    expect(h.fields.researchToVerify).toBe("Not confirmed on a call: Baking (documented at the site, 2022); Packing method unconfirmed (bagging, case packing).");
    expect(h.fields.automationInterest).toBe("");
    expect(h.copyText).toContain("Agreed next step: Walk the packing line on Dec 1; bring case-packer specs.");
  });

  it("a meeting booked on a due callback carries the earlier call's notes and referral into the draft notes, within 4,000 characters", () => {
    const s = seedFacility(db, { name: "Earlier Context Plant", phone: "510-555-0420" });
    const first = saveCall(
      db,
      call(s.facilityId, "gatekeeper", {
        routeId: s.routeId,
        answeredBy: "Front desk",
        notes: "Dana runs packing; call Thursday morning.",
        referral: { referrerRole: "Front desk", askForName: "Dana", askForTitle: "Packing lead" },
        followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", action: "Call Dana", contact: "referred" },
      }),
      NOW,
    );
    const later = new Date("2026-11-19T18:05:00.000Z");
    const booked = saveCall(
      db,
      call(s.facilityId, "meeting_booked", {
        routeId: s.routeId,
        completesFollowUpId: first.followUpId,
        notes: "Dana agreed to a walkthrough.",
        meeting: { startLocal: "2026-12-02T10:00", timezone: "America/Los_Angeles" },
      }),
      later,
    );
    const h = getHandoff(db, booked.handoffId!)!;
    expect(h.fields.notes).toBe("Dana agreed to a walkthrough. · Earlier: Nov 18 · Front desk — Dana runs packing; call Thursday morning. (referred by Front desk to Dana (Packing lead))");
    expect(h.fields.nextStep).toBe("");

    // Long notes: the earlier context is cut so the field stays within the editor's 4,000-character limit.
    const second = saveCall(
      db,
      call(s.facilityId, "gatekeeper", {
        routeId: s.routeId,
        notes: "x".repeat(3990),
        followUp: { kind: "callback", dueLocal: "2026-11-20T10:00", timezone: "America/Los_Angeles", action: "Call back", contact: "none" },
      }),
      later,
    );
    const long = saveCall(
      db,
      call(s.facilityId, "meeting_booked", {
        routeId: s.routeId,
        completesFollowUpId: second.followUpId,
        notes: "y".repeat(3950),
        meeting: { startLocal: "2026-12-03T10:00", timezone: "America/Los_Angeles" },
      }),
      new Date("2026-11-20T18:05:00.000Z"),
    );
    const notes = getHandoff(db, long.handoffId!)!.fields.notes;
    expect(notes.length).toBeLessThanOrEqual(4000);
    expect(notes.startsWith("y".repeat(3950))).toBe(true);
    expect(notes).toContain("Earlier: Nov 19");
  });
});

describe("handoff copy, edit and CSV", () => {
  it("copy text lists every label in order with blanks left blank", () => {
    const { res } = book();
    const h = getHandoff(db, res.handoffId!)!;
    const lines = h.copyText.split("\n");
    expect(lines).toHaveLength(Object.keys(HANDOFF_FIELD_LABELS).length);
    expect(lines[0]).toBe("Account name: Handoff Bakery Inc");
    expect(lines).toContain("Contact email:");
    expect(lines).toContain("Pain points:");
    // Pilot pass B2: "Agreed next step" and "Unverified from research" follow "SDR owner" at the end.
    expect(lines[lines.length - 3]).toBe("SDR owner: Nick");
    expect(lines.slice(-2)).toEqual(["Agreed next step:", "Unverified from research: Not confirmed on a call: Packing method unconfirmed (bagging)."]);
    expect(lines.map((l) => l.split(":")[0])).toEqual(Object.values(HANDOFF_FIELD_LABELS));
  });

  it("PATCH merges only known fields, validates, and updates status", () => {
    const { res } = book();
    const id = res.handoffId!;
    const h = updateHandoff(db, id, { fields: { painPoints: "  Manual case packing on  2nd shift ", notes: "Line 1\nLine 2", hacked: "x" }, status: "reviewed" }, NOW);
    expect(h.status).toBe("reviewed");
    expect(h.fields.painPoints).toBe("Manual case packing on 2nd shift");
    expect(h.fields.notes).toBe("Line 1\nLine 2");
    expect((h.fields as unknown as Record<string, unknown>).hacked).toBeUndefined();
    expect(h.fields.accountName).toBe("Handoff Bakery Inc");
    expect(h.copyText).toContain("Notes: Line 1 / Line 2");
    // clearing a field is allowed (blank stays blank)
    expect(updateHandoff(db, id, { fields: { automationInterest: "" } }, NOW).fields.automationInterest).toBe("");
    const bad = (body: unknown) => {
      try {
        updateHandoff(db, id, body, NOW);
      } catch (e) {
        return (e as HttpError).status;
      }
      return 0;
    };
    expect(bad({ fields: { meetingStart: "next Tuesday" } })).toBe(400);
    expect(bad({ fields: { meetingTimeZone: "Pacific" } })).toBe(400);
    expect(bad({ status: "sent" })).toBe(400);
    expect(bad({ fields: { notes: 5 } })).toBe(400);
    expect(() => updateHandoff(db, "ho_missing", {}, NOW)).toThrow(/not found/);
  });

  it("CSV escapes commas, quotes, newlines and formula prefixes; one row per handoff", () => {
    const { res } = book();
    updateHandoff(db, res.handoffId!, { fields: { notes: 'Said "call me", then\nhung up', painPoints: "=HYPERLINK(\"x\")", obstacles: "a,b" } }, NOW);
    const s2 = seedFacility(db, { name: "Second, Plant", phone: "510-555-0401", city: "Oakland", zip: "94607" });
    saveCall(db, { idempotencyKey: key(), facilityId: s2.facilityId, routeId: s2.routeId, outcome: "meeting_booked", meeting: { startLocal: "2026-12-03T08:00", timezone: "America/Los_Angeles" } }, NOW);

    const all = listHandoffs(db);
    expect(all).toHaveLength(2);
    const csv = handoffsCsv(all);
    expect(csv.endsWith("\r\n")).toBe(true);
    const header = csv.split("\r\n")[0];
    // The two pilot-pass columns are appended at the END, after "Handoff ID": every earlier column keeps its position.
    const appended = ["Agreed next step", "Unverified from research"];
    expect(header).toBe([...Object.values(HANDOFF_FIELD_LABELS).filter((l) => !appended.includes(l)), "Handoff status", "Handoff ID", ...appended].join(","));
    expect(csv).toContain('"Said ""call me"", then\nhung up"');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"a,b"');
    expect(csv).toContain('"Second, Plant"');

    const one = handoffsCsv([getHandoff(db, res.handoffId!)!]);
    expect(one.split("\r\n").filter(Boolean)).toHaveLength(2); // header + one record (its embedded LF stays inside quotes)
    expect(csvFileName("formic-handoff-Handoff Bakery Inc", NOW)).toBe("formic-handoff-handoff-bakery-inc-2026-11-18.csv");
    expect(handoffCopyText(getHandoff(db, res.handoffId!)!.fields)).toContain("Obstacles: a,b");
  });
});
