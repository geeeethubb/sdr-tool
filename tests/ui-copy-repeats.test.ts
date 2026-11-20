/**
 * Copy that must not say the same thing twice: an operator / account line that only repeats the start of the
 * facility name ("Bayline Snack Works (Fixture) — Oakland site" / "Bayline Snack Works (Fixture)"), and a date
 * followed by a "relative" age that is the same date again ("Oct 1 · Oct 1"). Also the phone list's selected row.
 */
import { describe, expect, it } from "vitest";
import { dateWithAge, listSelectionId } from "../src/components/calls/queue";
import { lastActivityLabel } from "../src/components/campaigns/messages";
import { accountSubline } from "../src/components/handoff/fields";
import { fmtShortDate } from "../src/lib/client/format";
import { queueItem } from "./ui-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const NOW = new Date("2026-11-18T20:00:00Z");
const daysAgo = (n: number, from = new Date()) => new Date(from.getTime() - n * 86400000).toISOString();

describe("date with age", () => {
  it("adds the age only while it says something the date does not", () => {
    expect(dateWithAge("2026-11-18T17:00:00Z", NOW)).toEqual({ date: fmtShortDate("2026-11-18T17:00:00Z"), age: "today" });
    expect(dateWithAge(daysAgo(1, NOW), NOW).age).toBe("yesterday");
    expect(dateWithAge(daysAgo(5, NOW), NOW).age).toBe("5d ago");
    const old = daysAgo(48, NOW);
    expect(dateWithAge(old, NOW)).toEqual({ date: fmtShortDate(old), age: null });
  });

  it("campaign last activity never repeats the date", () => {
    expect(lastActivityLabel(daysAgo(3, NOW), NOW)).toBe(`${fmtShortDate(daysAgo(3, NOW))} · 3d ago`);
    const old = "2026-10-01T18:00:00Z";
    expect(lastActivityLabel(old, NOW)).toBe(fmtShortDate(old));
    expect(lastActivityLabel(old, NOW)).not.toContain("·");
  });
});

describe("handoff account line", () => {
  it("is hidden when it only repeats the facility name's prefix", () => {
    expect(accountSubline({ facilityName: "Harbor Provisions (Fixture) — Emeryville site", fields: { accountName: "Harbor Provisions (Fixture)" } })).toBeNull();
    expect(accountSubline({ facilityName: "Harbor Provisions", fields: { accountName: "Harbor Provisions" } })).toBeNull();
    expect(accountSubline({ facilityName: "Harbor Provisions — Emeryville site", fields: { accountName: "" } })).toBeNull();
  });

  it("is kept when it names a different account", () => {
    expect(accountSubline({ facilityName: "Emeryville bakery", fields: { accountName: "Harbor Provisions" } })).toBe("Harbor Provisions");
  });
});

describe("phone list selection", () => {
  it("keeps the last opened facility marked after Back on phone, never on desktop", () => {
    expect(listSelectionId("a", "b", true)).toBe("a");
    expect(listSelectionId(null, "b", true)).toBe("b");
    expect(listSelectionId(null, "b", false)).toBeNull();
    expect(listSelectionId("a", "b", false)).toBe("a");
  });
});

describe("Calls brief copy", () => {
  const render = (over: Parameters<typeof queueItem>[0]) =>
    tsxRenderer("src/components/calls/FacilityBriefPanel.tsx")("FacilityBriefPanel", {
      item: queueItem(over),
      blockId: "blk_1",
      campaignId: null,
      formOpen: false,
      formAutoFocus: false,
      busy: false,
      headingRef: { current: null },
      onOpenForm: () => {},
      onCloseForm: () => {},
      onSaved: () => {},
      onSkip: () => {},
      onUndoSkip: () => {},
      onNext: null,
      onBack: null,
      notify: () => {},
    });
  const text = (html: string) => html.replace(/<[^>]+>/g, "");
  const count = (hay: string, needle: string) => hay.split(needle).length - 1;

  it("does not repeat the operator when the facility name already starts with it", () => {
    const html = render({ facilityName: "Bayline Snack Works (Fixture) — Oakland site", operatorName: "Bayline Snack Works (Fixture)" });
    expect(html).toContain("Bayline Snack Works (Fixture) — Oakland site");
    expect(count(text(html), "Bayline Snack Works (Fixture)")).toBe(1);
  });

  it("still shows an operator that adds information", () => {
    const html = render({ facilityName: "Oakland roasting plant", operatorName: "Bayline Snack Works" });
    expect(text(html)).toContain("Bayline Snack Works");
  });

  it("does not repeat an old last-touch date as its own age", () => {
    const at = daysAgo(60);
    const date = fmtShortDate(at);
    const html = text(render({ lastTouch: { at, outcome: "voicemail", notes: null, campaignName: null } }));
    expect(html).toContain(`· ${date}`);
    expect(html).not.toContain(`(${date})`);
    const recent = text(render({ lastTouch: { at: daysAgo(3), outcome: "voicemail", notes: null, campaignName: null } }));
    expect(recent).toContain("(3d ago)");
  });
});
