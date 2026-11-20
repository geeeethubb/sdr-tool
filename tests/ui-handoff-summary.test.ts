/**
 * Handoffs: the empty state says what creates the first handoff and links to Calls; a populated handoff leads with
 * the next commitment, contact, meeting time and owner, and blank fields read "Not recorded" (spec §5).
 */
import { describe, expect, it } from "vitest";
import { NOT_RECORDED, contactSummary, handoffSummary, nextCommitment } from "../src/components/handoff/fields";
import { blankHandoffFields, handoff } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const FULL = blankHandoffFields({
  contactName: "Dana Example",
  contactTitle: "Fulfillment lead",
  contactPhone: "(510) 555-0100",
  meetingStart: "2026-11-24T13:30",
  meetingTimeZone: "America/Los_Angeles",
  territoryRep: "Sam Rivera",
  automationInterest: "\n  Walk the kitting line with engineering\nSecond line stays in the record",
  notes: "Prefers mornings",
});

describe("handoff summary helpers", () => {
  it("puts the next commitment, contact, meeting and owner first, in that order", () => {
    expect(handoffSummary(FULL)).toEqual([
      { key: "commitment", label: "Next commitment", value: "Walk the kitting line with engineering" },
      { key: "contact", label: "Contact", value: "Dana Example · Fulfillment lead · (510) 555-0100" },
      { key: "meeting", label: "Meeting", value: "Tue, Nov 24 · 1:30 PM PT" },
      { key: "owner", label: "Owner", value: "Sam Rivera" },
    ]);
  });

  it("leaves unknown fields null (shown as Not recorded), never guessed", () => {
    expect(handoffSummary(blankHandoffFields()).map((r) => r.value)).toEqual([null, null, null, null]);
    expect(nextCommitment(blankHandoffFields({ notes: "Send the case-packing video" }))).toBe("Send the case-packing video");
    expect(contactSummary(blankHandoffFields({ contactEmail: "dana@example.com" }))).toBe("dana@example.com");
    expect(NOT_RECORDED).toBe("Not recorded");
  });
});

describe("handoff markup", () => {
  it("summary block reads the four lines first, with missing ones labeled", () => {
    const html = tsxRenderer("src/components/handoff/HandoffEditor.tsx")("HandoffSummary", { fields: blankHandoffFields({ territoryRep: "Sam Rivera" }) });
    const t = text(html);
    expect(t).toBe("Summary Next commitment Not recorded Contact Not recorded Meeting Not recorded Owner Sam Rivera");
    expect(html).toContain('<dl class="facts">');
  });

  it("empty list explains what creates a handoff and links to Calls", () => {
    const html = tsxRenderer("src/components/handoff/HandoffList.tsx")("HandoffsEmpty", {});
    expect(text(html)).toContain("No handoffs yet A handoff is drafted when you save a call with the outcome Meeting booked .");
    expect(html).toMatch(/<a [^>]*href="\/calls"[^>]*>.*Open Calls<\/a>/s);
  });

  it("list keeps the facility first, adds the next commitment, and labels blanks honestly", () => {
    const html = tsxRenderer("src/components/handoff/HandoffList.tsx")("HandoffTable", {
      list: [handoff("h1", "Harbor Provisions (Fixture) — Emeryville site", FULL), handoff("h2", "Emeryville bakery")],
    });
    const heads = [...html.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map((m) => m[1]);
    expect(heads).toEqual(["Facility", "Next commitment", "Contact", "Meeting", "Owner", "Status"]);
    const rows = html.split("<tr>").slice(2);
    expect(text(rows[0])).toMatch(/^Harbor Provisions \(Fixture\) — Emeryville site Walk the kitting line with engineering Dana Example · Fulfillment lead Tue, Nov 24 · 1:30 PM PT Sam Rivera/);
    expect(text(rows[1]).match(/Not recorded/g)).toHaveLength(4);
    expect(html).not.toContain(">—<");
  });
});
