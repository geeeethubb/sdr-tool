import { describe, expect, it } from "vitest";
import type { ActivityView, FollowUpView, SaveCallResponse } from "../src/lib/api-types";
import {
  buildSaveCallRequest,
  callbackActive,
  callbackAvailable,
  defaultCallbackAction,
  emptyDraft,
  fmtDayTime,
  fmtWeekdayTime,
  isDirty,
  quickDates,
  referralActive,
  savedToast,
  showsConversationFields,
  validateDraft,
  zoneOptions,
  type OutcomeDraft,
} from "../src/components/calls/outcome";
import { queueItem } from "./ui-fixtures";

const TZ = "America/Los_Angeles";
// Wednesday 2026-11-18, 09:00 PT.
const NOW = new Date("2026-11-18T17:00:00Z");

function draft(over: Partial<OutcomeDraft>): OutcomeDraft {
  return { ...emptyDraft(TZ), ...over };
}

function followUp(over: Partial<FollowUpView> = {}): FollowUpView {
  return {
    id: "fu_1",
    facilityId: "fac_1",
    facilityName: "Peerless Coffee & Tea",
    contactId: "con_2",
    contactLabel: "Dana — Fulfillment lead",
    kind: "callback",
    dueAt: "2026-11-19T18:00:00.000Z",
    dueTimezone: TZ,
    dueLocal: "2026-11-19T10:00",
    windowNote: "after 10",
    owner: "Sam Rep (Fixture)",
    action: "Call back Dana",
    status: "open",
    attempts: 0,
    isDue: false,
    priorNotes: null,
    referrer: "Maria",
    createdAt: NOW.toISOString(),
    ...over,
  };
}

function activity(over: Partial<ActivityView> = {}): ActivityView {
  return {
    id: "act_1",
    occurredAt: NOW.toISOString(),
    facilityId: "fac_1",
    facilityName: "Peerless Coffee & Tea",
    campaignId: null,
    campaignName: null,
    contactLabel: null,
    dialedNumber: "+15107631763",
    outcome: "no_answer",
    answeredBy: null,
    notes: null,
    learned: null,
    wrongPerson: false,
    numberDisconnected: false,
    referral: null,
    followUp: null,
    handoffId: null,
    ...over,
  };
}

function response(a: ActivityView, over: Partial<SaveCallResponse> = {}): Pick<SaveCallResponse, "activity" | "duplicate" | "handoffId" | "followUpId"> {
  return { activity: a, duplicate: false, handoffId: null, followUpId: a.followUp?.id ?? null, ...over };
}

describe("outcome visibility rules", () => {
  it("Referral always carries referral fields; the toggle only applies to gatekeeper / live / callback agreed", () => {
    expect(referralActive({ outcome: "referral", referralOn: false })).toBe(true);
    expect(referralActive({ outcome: "gatekeeper", referralOn: true })).toBe(true);
    expect(referralActive({ outcome: "live_conversation", referralOn: true })).toBe(true);
    expect(referralActive({ outcome: "callback_agreed", referralOn: true })).toBe(true);
    expect(referralActive({ outcome: "gatekeeper", referralOn: false })).toBe(false);
    expect(referralActive({ outcome: "no_answer", referralOn: true })).toBe(false);
    expect(referralActive({ outcome: null, referralOn: true })).toBe(false);
  });

  it("Add callback is offered on reached outcomes (not disqualified) and required for Callback agreed", () => {
    expect(callbackAvailable("gatekeeper")).toBe(true);
    expect(callbackAvailable("live_conversation")).toBe(true);
    expect(callbackAvailable("referral")).toBe(true);
    expect(callbackAvailable("meeting_booked")).toBe(true);
    expect(callbackAvailable("disqualified")).toBe(false);
    expect(callbackAvailable("no_answer")).toBe(false);
    expect(callbackAvailable("voicemail")).toBe(false);
    expect(callbackAvailable("wrong_number")).toBe(false);
    expect(callbackActive({ outcome: "callback_agreed", callbackOn: false })).toBe(true);
    expect(callbackActive({ outcome: "gatekeeper", callbackOn: true })).toBe(true);
    expect(callbackActive({ outcome: "voicemail", callbackOn: true })).toBe(false);
  });

  it("hides conversation fields when nobody answered", () => {
    expect(showsConversationFields("no_answer")).toBe(false);
    expect(showsConversationFields("voicemail")).toBe(false);
    expect(showsConversationFields("gatekeeper")).toBe(true);
    expect(showsConversationFields(null)).toBe(true);
  });

  it("detects a dirty draft", () => {
    expect(isDirty(emptyDraft(TZ), TZ)).toBe(false);
    expect(isDirty(draft({ notes: "x" }), TZ)).toBe(true);
    expect(isDirty(draft({ outcome: "no_answer" }), TZ)).toBe(true);
  });
});

describe("validateDraft", () => {
  it("requires an outcome first", () => {
    expect(validateDraft(emptyDraft(TZ), NOW)).toEqual({ outcome: "Choose an outcome" });
  });

  it("accepts a plain no answer", () => {
    expect(validateDraft(draft({ outcome: "no_answer" }), NOW)).toEqual({});
  });

  it("requires a name or a role for a referral and a valid direct line when given", () => {
    expect(validateDraft(draft({ outcome: "referral" }), NOW).referral).toBeTruthy();
    expect(validateDraft(draft({ outcome: "referral", askForTitle: "Fulfillment lead" }), NOW)).toEqual({});
    expect(validateDraft(draft({ outcome: "referral", askForName: "Dana", askForPhone: "555" }), NOW).askForPhone).toBeTruthy();
    expect(validateDraft(draft({ outcome: "referral", askForName: "Dana", askForPhone: "(510) 555-0142" }), NOW)).toEqual({});
  });

  it("requires a future date and time for a callback", () => {
    const e = validateDraft(draft({ outcome: "callback_agreed" }), NOW);
    expect(e.cbDate).toBeTruthy();
    expect(e.cbTime).toBeTruthy();
    expect(validateDraft(draft({ outcome: "callback_agreed", cbDate: "2026-11-18", cbTime: "08:00" }), NOW).cbTime).toBe("Pick a time in the future");
    expect(validateDraft(draft({ outcome: "callback_agreed", cbDate: "2026-11-19", cbTime: "10:00" }), NOW)).toEqual({});
    expect(validateDraft(draft({ outcome: "callback_agreed", cbDate: "2026-11-19", cbTime: "10:00", cbTimezone: "Mars/Base" }), NOW).cbTimezone).toBeTruthy();
  });

  it("ignores a callback toggle on outcomes that cannot carry one", () => {
    expect(validateDraft(draft({ outcome: "voicemail", callbackOn: true }), NOW)).toEqual({});
  });

  it("asks what was wrong with a wrong number", () => {
    expect(validateDraft(draft({ outcome: "wrong_number" }), NOW).wrongKind).toBeTruthy();
    expect(validateDraft(draft({ outcome: "wrong_number", wrongKind: "unsure" }), NOW)).toEqual({});
  });

  it("requires a meeting date and time", () => {
    const e = validateDraft(draft({ outcome: "meeting_booked" }), NOW);
    expect(Object.keys(e).sort()).toEqual(["mtgDate", "mtgTime"]);
    expect(validateDraft(draft({ outcome: "meeting_booked", mtgDate: "2026-11-24", mtgTime: "13:30" }), NOW)).toEqual({});
  });
});

describe("buildSaveCallRequest", () => {
  it("records the README call: gatekeeper names the fulfillment lead and Thursday after 10, in one save", () => {
    const item = queueItem({ campaignIds: ["cmp_1"], contact: { id: "con_1", name: null, title: null, targetRole: "Packaging lead" } });
    const d = draft({
      outcome: "gatekeeper",
      answeredBy: " Maria ",
      referralOn: true,
      askForName: "Dana",
      askForTitle: "Fulfillment lead",
      referrerName: "Maria",
      referrerRole: "Receptionist",
      callbackOn: true,
      cbDate: "2026-11-19",
      cbTime: "10:00",
      cbWindow: "after 10",
      notes: "Runs the same assortment for several customers",
    });
    const req = buildSaveCallRequest(d, { item, idempotencyKey: "key-1", callBlockId: "blk_1", campaignId: null });
    expect(req).toEqual({
      idempotencyKey: "key-1",
      facilityId: "fac_1",
      campaignId: "cmp_1",
      callBlockId: "blk_1",
      contactId: "con_1",
      routeId: "rt_1",
      phoneId: "ph_1",
      dialedNumber: "+15107631763",
      outcome: "gatekeeper",
      answeredBy: "Maria",
      notes: "Runs the same assortment for several customers",
      learned: null,
      wrongPerson: false,
      numberDisconnected: false,
      referral: { referrerName: "Maria", referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Fulfillment lead", askForPhone: null },
      followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: TZ, windowNote: "after 10", action: "Call back Dana", contact: "referred" },
      meeting: null,
      disqualifyReason: null,
      doNotContact: null,
      completesFollowUpId: null,
    });
  });

  it("does not send fields the outcome hides, and closes the due callback being worked", () => {
    const item = queueItem({ dueFollowUp: followUp({ isDue: true }), campaignIds: ["a", "b"] });
    const d = draft({ outcome: "no_answer", answeredBy: "typed earlier", learned: "x", referralOn: true, askForName: "Dana", callbackOn: true, cbDate: "2026-11-19", cbTime: "10:00" });
    const req = buildSaveCallRequest(d, { item, idempotencyKey: "k", callBlockId: null, campaignId: null });
    expect(req.answeredBy).toBeNull();
    expect(req.learned).toBeNull();
    expect(req.referral).toBeNull();
    expect(req.followUp).toBeNull();
    expect(req.completesFollowUpId).toBe("fu_1");
    // An item in two campaigns under "All campaigns" is not attributed to either.
    expect(req.campaignId).toBeNull();
  });

  it("uses the workbench scope as the campaign", () => {
    const req = buildSaveCallRequest(draft({ outcome: "voicemail" }), { item: queueItem({ campaignIds: ["x"] }), idempotencyKey: "k", callBlockId: "b", campaignId: "cmp_9" });
    expect(req.campaignId).toBe("cmp_9");
  });

  it("maps the wrong-number choice to pairing vs number retirement", () => {
    const ctx = { item: queueItem(), idempotencyKey: "k", callBlockId: null, campaignId: null };
    const person = buildSaveCallRequest(draft({ outcome: "wrong_number", wrongKind: "wrong_person" }), ctx);
    expect([person.wrongPerson, person.numberDisconnected]).toEqual([true, false]);
    const dead = buildSaveCallRequest(draft({ outcome: "wrong_number", wrongKind: "disconnected" }), ctx);
    expect([dead.wrongPerson, dead.numberDisconnected]).toEqual([false, true]);
    const unsure = buildSaveCallRequest(draft({ outcome: "wrong_number", wrongKind: "unsure" }), ctx);
    expect([unsure.wrongPerson, unsure.numberDisconnected]).toEqual([false, false]);
    // A stale wrong-number choice never retires anything on another outcome.
    const other = buildSaveCallRequest(draft({ outcome: "gatekeeper", wrongKind: "disconnected" }), ctx);
    expect([other.wrongPerson, other.numberDisconnected]).toEqual([false, false]);
  });

  it("sends meeting, disqualify and do-not-contact details only when chosen", () => {
    const ctx = { item: queueItem(), idempotencyKey: "k", callBlockId: null, campaignId: null };
    const m = buildSaveCallRequest(
      draft({ outcome: "meeting_booked", mtgDate: "2026-11-24", mtgTime: "13:30", mtgRep: "Alex", mtgInterest: "Case packing", dqReason: "stale" }),
      ctx,
    );
    expect(m.meeting).toEqual({ startLocal: "2026-11-24T13:30", timezone: TZ, territoryRep: "Alex", automationInterest: "Case packing", notes: null });
    expect(m.disqualifyReason).toBeNull();
    const dq = buildSaveCallRequest(draft({ outcome: "disqualified", dqReason: "No packaging on site", dnc: true, dncReason: "Asked not to call" }), ctx);
    expect(dq.disqualifyReason).toBe("No packaging on site");
    expect(dq.doNotContact).toEqual({ reason: "Asked not to call" });
    expect(dq.meeting).toBeNull();
  });

  it("calls back the current contact when there is no referral", () => {
    const item = queueItem({ contact: { id: "con_1", name: "Dana Ruiz", title: "Fulfillment lead", targetRole: null } });
    const req = buildSaveCallRequest(draft({ outcome: "callback_agreed", cbDate: "2026-11-19", cbTime: "10:00", cbWho: "referred" }), {
      item,
      idempotencyKey: "k",
      callBlockId: null,
      campaignId: null,
    });
    expect(req.followUp?.contact).toBe("current");
    expect(req.followUp?.action).toBe("Call back Dana Ruiz");
  });

  it("keeps an edited agreed action", () => {
    const req = buildSaveCallRequest(draft({ outcome: "callback_agreed", cbDate: "2026-11-19", cbTime: "10:00", cbAction: "Send the case study, then call" }), {
      item: queueItem(),
      idempotencyKey: "k",
      callBlockId: null,
      campaignId: null,
    });
    expect(req.followUp?.action).toBe("Send the case study, then call");
  });

  it("refuses to build without an outcome", () => {
    expect(() => buildSaveCallRequest(emptyDraft(TZ), { item: queueItem(), idempotencyKey: "k", callBlockId: null, campaignId: null })).toThrow();
  });
});

describe("defaultCallbackAction", () => {
  it("names the person or role to ask for", () => {
    expect(defaultCallbackAction(draft({ outcome: "referral", askForName: "Dana" }), queueItem())).toBe("Call back Dana");
    expect(defaultCallbackAction(draft({ outcome: "referral", askForTitle: "fulfillment lead" }), queueItem())).toBe("Call back the fulfillment lead");
    expect(defaultCallbackAction(draft({ outcome: "gatekeeper" }), queueItem())).toBe("Call back the Packaging lead");
    expect(defaultCallbackAction(draft({ outcome: "gatekeeper" }), queueItem({ contact: { id: null, name: null, title: null, targetRole: null } }))).toBe("Call back");
  });
});

describe("confirmation text", () => {
  it("keeps the referral and the callback together", () => {
    const a = activity({ outcome: "gatekeeper", referral: { askFor: "Dana", referrer: "Maria", reason: null, referredContactId: "con_2" }, followUp: followUp() });
    expect(savedToast(response(a))).toBe("Saved · referral + callback Thu 10:00 AM PT");
  });

  it("says when a retried save was already stored", () => {
    expect(savedToast(response(activity({ outcome: "voicemail" }), { duplicate: true }))).toBe("Already saved · voicemail left");
  });

  it("falls back to the outcome label", () => {
    expect(savedToast(response(activity()))).toBe("Saved · no answer");
  });

  it("mentions the handoff, retirements and do-not-contact", () => {
    expect(savedToast(response(activity({ outcome: "meeting_booked" }), { handoffId: "h_1" }))).toBe("Saved · meeting · handoff drafted");
    expect(savedToast(response(activity({ outcome: "wrong_number", numberDisconnected: true })))).toBe("Saved · number retired");
    expect(savedToast(response(activity({ outcome: "wrong_number", wrongPerson: true })))).toBe("Saved · contact–number pairing retired");
    expect(savedToast(response(activity({ outcome: "disqualified" })), draft({ dnc: true }))).toBe("Saved · do not contact");
  });

  it("uses the draft's callback when the response has only an id", () => {
    const d = draft({ outcome: "callback_agreed", cbDate: "2026-11-19", cbTime: "10:00" });
    expect(savedToast(response(activity({ outcome: "callback_agreed" }), { followUpId: "fu_9" }), d)).toBe("Saved · callback Thu 10:00 AM PT");
  });
});

describe("time helpers", () => {
  it("formats weekday + time with a short zone", () => {
    expect(fmtWeekdayTime("2026-11-19T18:00:00Z", TZ)).toBe("Thu 10:00 AM PT");
    expect(fmtWeekdayTime("2026-11-19T18:00:00Z", "America/New_York")).toBe("Thu 1:00 PM ET");
    expect(fmtDayTime("2026-11-19T18:00:00Z", TZ)).toBe("Thu, Nov 19 · 10:00 AM PT");
    expect(fmtWeekdayTime("not a date", TZ)).toBe("");
  });

  it("offers quick dates in the facility zone and skips weekends", () => {
    // Friday 2026-11-20, 10:00 PT.
    expect(quickDates(new Date("2026-11-20T18:00:00Z"), TZ, 4)).toEqual([
      { date: "2026-11-20", label: "Today" },
      { date: "2026-11-23", label: "Mon" },
      { date: "2026-11-24", label: "Tue" },
      { date: "2026-11-25", label: "Wed" },
    ]);
    // 07:30 UTC Thursday is still Wednesday evening in California.
    expect(quickDates(new Date("2026-11-19T07:30:00Z"), TZ, 3)).toEqual([
      { date: "2026-11-18", label: "Today" },
      { date: "2026-11-19", label: "Tomorrow" },
      { date: "2026-11-20", label: "Fri" },
    ]);
  });

  it("adds the facility zone when it is not a common US zone", () => {
    const z = zoneOptions("America/Boise");
    expect(z[0].tz).toBe("America/Boise");
    expect(zoneOptions(TZ).filter((o) => o.tz === TZ)).toHaveLength(1);
    expect(zoneOptions("Not/AZone").some((o) => o.tz === "Not/AZone")).toBe(false);
  });
});
