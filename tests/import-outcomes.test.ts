/**
 * Review fixes in the CRM import:
 * - imported meeting booked / disqualified outcomes close the lead (kept out of the active queue);
 * - "No answer - call back" style shorthand is a no-pickup, not an agreed callback;
 * - workbook date-time cells are wall-clock times in the facility's zone, not UTC instants;
 * - very large tabs do not overflow the call stack.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import type { DB } from "@/lib/db";
import { commitImport, previewImport } from "@/lib/crm";
import { mapOutcome } from "@/lib/crm/parse";
import { buildSheet, cellText, readCsvSheet } from "@/lib/crm/sheets";
import { computeQueue } from "@/lib/calls/queue";
import { NOW, seedCampaign, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

const leadStatus = (facilityId: string) => (db.prepare(`SELECT lead_status FROM facilities WHERE id = ?`).get(facilityId) as { lead_status: string }).lead_status;

async function importCsv(csv: string, tab = "Call notes") {
  const p = await previewImport(db, { fileName: "export.csv", data: new TextEncoder().encode(csv), tab }, NOW);
  return commitImport(db, p.importId, { resolutions: {} }, NOW);
}

describe("mapOutcome — no pickup with the SDR's own call-back note", () => {
  it("keeps no answer and voicemail when the note says to call back", () => {
    expect(mapOutcome("No answer - call back")).toBe("no_answer");
    expect(mapOutcome("No answer, will call back Tues")).toBe("no_answer");
    expect(mapOutcome("no answer, no vm, call back")).toBe("no_answer");
    expect(mapOutcome("LVM - call back next week")).toBe("voicemail");
    expect(mapOutcome("Left VM, CB tomorrow")).toBe("voicemail");
    // A callback with no sign of a missed call is still an agreed callback.
    expect(mapOutcome("Call back Tuesday")).toBe("callback_agreed");
    expect(mapOutcome("Callback agreed")).toBe("callback_agreed");
    expect(mapOutcome("CB")).toBe("callback_agreed");
  });
});

describe("imported call notes and lead status", () => {
  it("meeting booked and disqualified close the lead and keep it out of the active queue; a no-pickup call back is an attempt", async () => {
    const meeting = seedFacility(db, { name: "Harbor Snacks", phone: "510-555-0901" });
    const dq = seedFacility(db, { name: "Bay Bakery", phone: "510-555-0902", city: "Oakland", zip: "94607" });
    const nopick = seedFacility(db, { name: "Pier Coffee", phone: "510-555-0903", city: "Berkeley", zip: "94710" });
    const camp = seedCampaign(db, "Imported", [meeting.facilityId, dq.facilityId, nopick.facilityId]);

    const r = await importCsv(
      [
        "Account,Date,Outcome",
        "Harbor Snacks,10/01/2026,Meeting booked",
        "Bay Bakery,10/01/2026,Disqualified",
        "Pier Coffee,10/01/2026,No answer - call back",
      ].join("\r\n"),
    );
    expect(r.callNotesImported).toBe(3);
    expect(leadStatus(meeting.facilityId)).toBe("meeting_booked");
    expect(leadStatus(dq.facilityId)).toBe("disqualified");
    expect(leadStatus(nopick.facilityId)).toBe("attempted");
    const pier = db.prepare(`SELECT outcome, reached_person FROM call_activities WHERE facility_id = ?`).get(nopick.facilityId);
    expect(pier).toEqual({ outcome: "no_answer", reached_person: 0 });

    const q = computeQueue(db, { campaignId: camp, now: NOW });
    expect(q.items.map((i) => i.facilityName)).toEqual(["Pier Coffee"]);
    expect(q.items[0].bucket).toBe("prospect");
    expect(q.excluded.closed).toBe(2);
  });

  it("never moves a lead backwards or swaps one closed status for the other", async () => {
    const s = seedFacility(db, { name: "Closed Co", phone: "510-555-0911" });
    db.prepare(`UPDATE facilities SET lead_status = 'meeting_booked' WHERE id = ?`).run(s.facilityId);
    await importCsv(["Account,Date,Outcome", "Closed Co,10/01/2026,Not interested", "Closed Co,10/02/2026,Live conversation"].join("\n"));
    expect(leadStatus(s.facilityId)).toBe("meeting_booked");
  });
});

describe("workbook date-times", () => {
  it("cellText keeps an Excel date-time as zone-less wall-clock text", () => {
    expect(cellText(new Date(Date.UTC(2026, 9, 1, 14, 30))).text).toBe("2026-10-01T14:30:00");
    expect(cellText(new Date(Date.UTC(2026, 9, 1))).text).toBe("2026-10-01");
  });

  it("imports a workbook call time in the facility's zone, on the right day", async () => {
    const s = seedFacility(db, { name: "Workbook Plant", phone: "510-555-0921" });
    const wb = new ExcelJS.Workbook();
    const notes = wb.addWorksheet("Call notes");
    notes.addRow(["Account", "Date", "Outcome"]);
    notes.addRow(["Workbook Plant", new Date(Date.UTC(2026, 9, 1, 14, 30)), "No answer"]); // 10/1/2026 2:30 PM in the sheet
    notes.addRow(["Workbook Plant", new Date(Date.UTC(2026, 9, 2, 6, 15)), "Left voicemail"]); // 10/2/2026 6:15 AM in the sheet
    notes.getColumn(2).numFmt = "m/d/yyyy h:mm AM/PM";
    const data = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const p = await previewImport(db, { fileName: "crm.xlsx", data }, NOW);
    await commitImport(db, p.importId, { resolutions: {} }, NOW);
    const acts = db.prepare(`SELECT outcome, occurred_at FROM call_activities WHERE facility_id = ? ORDER BY occurred_at`).all(s.facilityId);
    expect(acts).toEqual([
      { outcome: "no_answer", occurred_at: "2026-10-01T21:30:00.000Z" }, // 2:30 PM PDT
      { outcome: "voicemail", occurred_at: "2026-10-02T13:15:00.000Z" }, // 6:15 AM PDT, still Oct 2
    ]);
  });
});

describe("large tabs", () => {
  it("builds a sheet with 200,000 rows without overflowing the call stack", () => {
    const records = [{ rowNumber: 1, cells: ["Account", "City"] }];
    for (let i = 0; i < 200_000; i++) records.push({ rowNumber: i + 2, cells: i === 150_000 ? [`Acct ${i}`, "Oakland", "extra"] : [`Acct ${i}`, "Oakland"] });
    const sheet = buildSheet("Call list", records)!;
    expect(sheet.rows).toHaveLength(200_000);
    expect(sheet.headers).toEqual(["Account", "City", "Column 3"]);
  });

  it("reads a large CSV export", () => {
    const lines = ["Account,City"];
    for (let i = 0; i < 150_000; i++) lines.push(`Acct ${i},Oakland`);
    const sheet = readCsvSheet(new TextEncoder().encode(lines.join("\n")), "Call list")!;
    expect(sheet.rows).toHaveLength(150_000);
    expect(sheet.headers).toEqual(["Account", "City"]);
  });
});
