/**
 * Handoffs: the empty state says what creates the first handoff and links to Calls; a populated handoff leads with
 * the next commitment (the agreed next step, else "Interest: …"), contact, meeting time and owner ("Unassigned" when
 * no territory rep was named), then the research to verify; other blank fields read "Not recorded" (spec §5, K40–K42).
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
  nextStep: "Walk the kitting line with engineering\nBring the case-packing video",
  contactName: "Dana Example",
  contactTitle: "Fulfillment lead",
  contactPhone: "(510) 555-0100",
  meetingStart: "2026-11-24T13:30",
  meetingTimeZone: "America/Los_Angeles",
  territoryRep: "Sam Rivera",
  automationInterest: "\n  Case packing for the wholesale line\nSecond line stays in the record",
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

  it("leaves unknown fields null (shown as Not recorded), never guessed; a missing owner is Unassigned", () => {
    expect(handoffSummary(blankHandoffFields()).map((r) => r.value)).toEqual([null, null, null, "Unassigned"]);
    expect(contactSummary(blankHandoffFields({ contactEmail: "dana@example.com" }))).toBe("dana@example.com");
    expect(NOT_RECORDED).toBe("Not recorded");
  });

  it("the next commitment is the agreed next step, else the interest labeled as such, else (older drafts) the notes", () => {
    expect(nextCommitment(blankHandoffFields({ nextStep: "Site walk Tuesday", automationInterest: "Case packing" }))).toBe("Site walk Tuesday");
    expect(nextCommitment(blankHandoffFields({ automationInterest: "Case packing\nmore" }))).toBe("Interest: Case packing");
    expect(nextCommitment(blankHandoffFields({ notes: "Send the case-packing video" }))).toBe("Send the case-packing video");
    expect(nextCommitment(blankHandoffFields())).toBe("");
  });

  it("research still to verify is its own summary row only when there is some", () => {
    const rows = handoffSummary(blankHandoffFields({ researchToVerify: "Not confirmed on a call: bagging (this site, 2022)" }));
    expect(rows.map((r) => r.key)).toEqual(["commitment", "contact", "meeting", "owner", "research"]);
    expect(rows[4]).toEqual({ key: "research", label: "Research to verify", value: "Not confirmed on a call: bagging (this site, 2022)" });
  });
});

describe("handoff markup", () => {
  it("summary block reads the four lines first, with missing ones labeled", () => {
    const html = tsxRenderer("src/components/handoff/HandoffEditor.tsx")("HandoffSummary", { fields: blankHandoffFields({ territoryRep: "Sam Rivera" }) });
    const t = text(html);
    expect(t).toBe("Summary Next commitment Not recorded Contact Not recorded Meeting Not recorded Owner Sam Rivera");
    expect(html).toContain('<dl class="facts">');
    expect(html).toContain('data-field="owner"');
    expect(html).toContain('data-field="next-step"');
  });

  it("an unassigned owner reads Unassigned; the detail page adds who to ask (K40)", () => {
    const render = (props: Record<string, unknown>) => tsxRenderer("src/components/handoff/HandoffEditor.tsx")("HandoffSummary", props);
    expect(text(render({ fields: blankHandoffFields() }))).toContain("Owner Unassigned");
    expect(text(render({ fields: blankHandoffFields() }))).not.toContain("add the territory rep");
    expect(text(render({ fields: blankHandoffFields(), ownerHint: true }))).toContain("Owner Unassigned · add the territory rep");
    const research = render({ fields: blankHandoffFields({ researchToVerify: "Not confirmed on a call: bagging" }) });
    expect(research).toContain('data-field="research-to-verify"');
  });

  it("empty list explains what creates a handoff and links to Calls, in the page composition", () => {
    const html = tsxRenderer("src/components/handoff/HandoffList.tsx")("HandoffsEmpty", {});
    expect(html).toMatch(/<section class="empty-page" data-empty-state="" data-state="no_handoffs"><h2[^>]*>No handoffs yet<\/h2>/);
    expect(text(html)).toContain("No handoffs yet A handoff is drafted when you save a call with the outcome Meeting booked.");
    expect(html).toMatch(/<a [^>]*href="\/calls"[^>]*>.*Open Calls<\/a>/s);
    expect(html).toContain("<svg");
  });

  it("handoff not found uses the page composition with the way back", () => {
    const html = tsxRenderer("src/components/handoff/HandoffEditor.tsx")("HandoffNotFound", {});
    expect(html).toMatch(/<h2[^>]*>Handoff not found<\/h2>/);
    expect(html).toMatch(/<a [^>]*href="\/handoffs"[^>]*>All handoffs<\/a>/);
  });

  it("list keeps the facility first, adds the next commitment, and labels blanks honestly", () => {
    const html = tsxRenderer("src/components/handoff/HandoffList.tsx")("HandoffTable", {
      list: [handoff("h1", "Harbor Provisions (Fixture) — Emeryville site", FULL), handoff("h2", "Emeryville bakery")],
    });
    const heads = [...html.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map((m) => m[1]);
    expect(heads).toEqual(["Facility", "Next commitment", "Contact", "Meeting", "Owner", "Status"]);
    const rows = html.split("<tr>").slice(2);
    expect(text(rows[0])).toMatch(/^Harbor Provisions \(Fixture\) — Emeryville site Walk the kitting line with engineering Dana Example · Fulfillment lead Tue, Nov 24 · 1:30 PM PT Sam Rivera/);
    expect(text(rows[1]).match(/Not recorded/g)).toHaveLength(3);
    expect(text(rows[1])).toContain("Unassigned");
    expect(html).not.toContain(">—<");
  });
});
