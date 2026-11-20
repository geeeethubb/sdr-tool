import { describe, expect, it } from "vitest";
import { HANDOFF_FIELD_LABELS, type HandoffFields } from "../src/lib/types";
import { ALL_HANDOFF_KEYS, HANDOFF_GROUPS, changedFields, inputTypeFor, meetingLabel } from "../src/components/handoff/fields";

function blank(): HandoffFields {
  return Object.fromEntries(Object.keys(HANDOFF_FIELD_LABELS).map((k) => [k, ""])) as unknown as HandoffFields;
}

describe("handoff editor fields", () => {
  it("shows every HandoffFields key exactly once", () => {
    const shown = HANDOFF_GROUPS.flatMap((g) => g.keys);
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.slice().sort()).toEqual(Object.keys(HANDOFF_FIELD_LABELS).sort());
    expect(ALL_HANDOFF_KEYS.length).toBe(Object.keys(HANDOFF_FIELD_LABELS).length);
  });

  it("groups the agreed next step and the research to verify on their own (K41, K42)", () => {
    expect(HANDOFF_GROUPS.find((g) => g.title === "Agreed next step")?.keys).toEqual(["nextStep"]);
    expect(HANDOFF_GROUPS.find((g) => g.title === "Research to verify")?.keys).toEqual(["researchToVerify"]);
    // The next step sits before what was confirmed on the call; the research to verify after it.
    const titles = HANDOFF_GROUPS.map((g) => g.title);
    expect(titles.indexOf("Agreed next step")).toBeLessThan(titles.indexOf("Confirmed on the call"));
    expect(titles.indexOf("Research to verify")).toBeGreaterThan(titles.indexOf("Confirmed on the call"));
  });

  it("formats the meeting in its own zone, or leaves it blank", () => {
    expect(meetingLabel({ meetingStart: "2026-11-24T13:30", meetingTimeZone: "America/Los_Angeles" })).toBe("Tue, Nov 24 · 1:30 PM PT");
    expect(meetingLabel({ meetingStart: "2026-11-24T13:30", meetingTimeZone: "America/Chicago" })).toBe("Tue, Nov 24 · 1:30 PM CT");
    expect(meetingLabel({ meetingStart: "", meetingTimeZone: "America/Los_Angeles" })).toBe("");
    expect(meetingLabel({ meetingStart: "2026-11-24T13:30", meetingTimeZone: "" })).toBe("2026-11-24 13:30");
    expect(meetingLabel({ meetingStart: "next Tuesday", meetingTimeZone: "America/Los_Angeles" })).toBe("next Tuesday (America/Los_Angeles)");
  });

  it("sends only changed fields", () => {
    const saved = blank();
    saved.contactName = "Dana";
    const cur = { ...saved, contactTitle: "Fulfillment lead", contactName: "Dana" };
    expect(changedFields(saved, cur)).toEqual({ contactTitle: "Fulfillment lead" });
    expect(changedFields(saved, { ...saved })).toEqual({});
    // Clearing a field is a change (to blank, never a guess).
    expect(changedFields(saved, { ...saved, contactName: "" })).toEqual({ contactName: "" });
  });

  it("keeps an unreadable meeting start editable as text", () => {
    expect(inputTypeFor("meetingStart", "")).toBe("datetime-local");
    expect(inputTypeFor("meetingStart", "2026-11-24T13:30")).toBe("datetime-local");
    expect(inputTypeFor("meetingStart", "2026-11-24 1:30pm")).toBe("text");
    expect(inputTypeFor("contactEmail", "")).toBe("email");
    expect(inputTypeFor("contactPhone", "")).toBe("tel");
    expect(inputTypeFor("notes", "")).toBe("text");
  });
});
