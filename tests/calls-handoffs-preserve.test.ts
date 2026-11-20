/**
 * Pilot review fixes (findings 11 and 12): the handoff draft keeps the rep's own words. Long call notes and "What you
 * learned" are never cut to fit a field, and the agreed next step (and every other text-area field) keeps its line
 * breaks through an edit and save. TEST DATA ONLY: temp DBs, invented names.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { HANDOFF_MULTILINE_KEYS, HANDOFF_NOTES_MAX, getHandoff, handoffsCsv, updateHandoff } from "@/lib/calls/handoffs";
import { HttpError } from "@/lib/http";
import { MULTILINE_KEYS } from "@/components/handoff/fields";
import { call, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

const NOW = new Date("2026-11-18T18:30:00.000Z");
const meeting = { startLocal: "2026-12-01T09:30", timezone: "America/Los_Angeles" };

/** Distinct words so a cut anywhere is visible (not one repeated character). */
function words(prefix: string, length: number): string {
  let s = "";
  for (let i = 0; s.length < length; i++) s += `${prefix}${i} `;
  return s.slice(0, length).trim();
}

function statusOf(fn: () => unknown): number {
  try {
    fn();
  } catch (e) {
    return (e as HttpError).status;
  }
  return 0;
}

describe("long call notes are kept in full (finding 11)", () => {
  it("3,000 characters of Notes and 2,000 of What you learned reach the draft, the copy text and the CSV whole", () => {
    const s = seedFacility(db, { name: "Long Notes Test Plant", phone: "510-555-0610" });
    const notes = words("note", 3000);
    const learned = words("learned", 2000);
    const res = saveCall(db, call(s.facilityId, "meeting_booked", { routeId: s.routeId, notes, learned, meeting }), NOW);
    const h = getHandoff(db, res.handoffId!)!;
    expect(h.fields.notes).toBe(`${notes} · ${learned}`);
    expect(h.fields.notes.length).toBeGreaterThan(4000);
    expect(h.copyText).toContain(learned);
    expect(handoffsCsv([h])).toContain(learned);
  });

  it("the most the call form takes (8,000 + 8,000) is kept, and the rep can edit and save that note without cutting it", () => {
    const s = seedFacility(db, { name: "Longest Notes Test Plant", phone: "510-555-0611" });
    const notes = words("n", 8000);
    const learned = words("l", 8000);
    const res = saveCall(db, call(s.facilityId, "meeting_booked", { routeId: s.routeId, notes, learned, meeting }), NOW);
    const id = res.handoffId!;
    const draft = getHandoff(db, id)!.fields.notes;
    expect(draft).toBe(`${notes} · ${learned}`);
    // An edit to the long note is saved as typed (the editor sends the whole field).
    const edited = `${draft}\nAE: confirm the second shift.`;
    expect(updateHandoff(db, id, { fields: { notes: edited } }, NOW).fields.notes).toBe(edited);
    // The limit is still enforced, visibly (400), above what any draft holds.
    expect(statusOf(() => updateHandoff(db, id, { fields: { notes: "x".repeat(HANDOFF_NOTES_MAX + 1) } }, NOW))).toBe(400);
    expect(getHandoff(db, id)!.fields.notes).toBe(edited);
    // Other fields keep the 4,000-character limit.
    expect(statusOf(() => updateHandoff(db, id, { fields: { painPoints: "x".repeat(4001) } }, NOW))).toBe(400);
  });

  it("when the notes leave no room for the earlier call, the notes stay whole and the earlier call's heading says it was left out", () => {
    const s = seedFacility(db, { name: "Earlier Long Test Plant", phone: "510-555-0612" });
    const first = saveCall(
      db,
      call(s.facilityId, "gatekeeper", {
        routeId: s.routeId,
        answeredBy: "Front desk",
        notes: "Dana runs packing; call Thursday morning.",
        followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", action: "Call Dana", contact: "none" },
      }),
      NOW,
    );
    const notes = words("walk", 4500);
    const booked = saveCall(
      db,
      call(s.facilityId, "meeting_booked", { routeId: s.routeId, completesFollowUpId: first.followUpId, notes, meeting }),
      new Date("2026-11-19T18:05:00.000Z"),
    );
    expect(getHandoff(db, booked.handoffId!)!.fields.notes).toBe(`${notes} · Earlier: Nov 18 · Front desk — …`);
  });
});

describe("line breaks survive an edit (finding 12)", () => {
  it("the agreed next step keeps its two lines after a typo fix is saved, in the editor value and the CSV", () => {
    const s = seedFacility(db, { name: "Next Step Test Plant", phone: "510-555-0620" });
    const res = saveCall(
      db,
      call(s.facilityId, "meeting_booked", {
        routeId: s.routeId,
        meeting: { ...meeting, notes: "1. Send the case-paker spec\n2. Site walk Tue 9am with Dana" },
      }),
      NOW,
    );
    const id = res.handoffId!;
    expect(getHandoff(db, id)!.fields.nextStep).toBe("1. Send the case-paker spec\n2. Site walk Tue 9am with Dana");
    const fixed = updateHandoff(db, id, { fields: { nextStep: "1. Send the case-packer spec\n2. Site walk Tue 9am with Dana" } }, NOW);
    expect(fixed.fields.nextStep).toBe("1. Send the case-packer spec\n2. Site walk Tue 9am with Dana");
    expect(getHandoff(db, id)!.fields.nextStep).toBe("1. Send the case-packer spec\n2. Site walk Tue 9am with Dana");
    expect(handoffsCsv([fixed])).toContain('"1. Send the case-packer spec\n2. Site walk Tue 9am with Dana"');
    // The copy text stays one line per label.
    expect(fixed.copyText).toContain("Agreed next step: 1. Send the case-packer spec / 2. Site walk Tue 9am with Dana");
  });

  it("every text-area field keeps its line breaks (spaces within a line collapse); single-line fields stay one line", () => {
    const s = seedFacility(db, { name: "Multiline Test Plant", phone: "510-555-0621" });
    const id = saveCall(db, call(s.facilityId, "meeting_booked", { routeId: s.routeId, meeting }), NOW).handoffId!;
    const h = updateHandoff(
      db,
      id,
      {
        fields: {
          painPoints: "  Manual case packing on  2nd shift \r\n Rework on   line 3  ",
          obstacles: "Budget\nTiming",
          contactName: "Robin\nDiaz",
          siteName: "  Multiline   Test Plant ",
        },
      },
      NOW,
    );
    expect(h.fields.painPoints).toBe("Manual case packing on 2nd shift\nRework on line 3");
    expect(h.fields.obstacles).toBe("Budget\nTiming");
    expect(h.fields.contactName).toBe("Robin Diaz");
    expect(h.fields.siteName).toBe("Multiline Test Plant");
  });

  it("the server keeps line breaks for exactly the fields the editor shows as text areas", () => {
    expect([...HANDOFF_MULTILINE_KEYS].sort()).toEqual([...MULTILINE_KEYS].sort());
  });
});
