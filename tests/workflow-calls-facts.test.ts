/**
 * Chapters 6 and 7 of the operating guide say where a facility goes after each saved outcome, and where a due
 * callback goes when it has no working number. These tests run the real save and queue code (src/lib/calls) on a temp
 * database and check the guide's wording against what the queue does:
 *   - no answer, voicemail, gatekeeper, live conversation and a referral without a callback → Done, "Logged · <outcome>";
 *   - a callback for later → Upcoming callbacks; a meeting or a disqualification → Closed; do not contact → off the queue;
 *   - a wrong number that retires the last number → Needs a number ("Number retired — find a new route");
 *   - a due callback with no working number → Needs a number ("Callback due 10:00 AM PT — find a working number"),
 *     never under Callbacks due, and back first once a number is added on the facility record.
 * Temp database only; never ./data.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { DB } from "@/lib/db";
import { saveCall } from "@/lib/calls/save";
import { computeQueue, startOrResumeBlock } from "@/lib/calls/queue";
import { updateRouteStatus, upsertFacilityContact } from "@/lib/calls/facility";
import { routeViews } from "@/lib/read";
import { NEEDS_NUMBER_LABEL } from "@/lib/client/vocabulary";
import { chipCounts, groupQueue, outcomeLabel } from "@/components/calls/queue";
import { CONTROLS, GUIDE_CHAPTERS, chapterControls, chapterTexts, guideText } from "@/components/workflow/guide";
import { NOW, at, call, seedCampaign, seedFacility, tmpDb } from "./calls-fixtures";

const ROOT = path.resolve(__dirname, "..");

let db: DB;
let cleanup: () => void;
beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

const chapter = (id: string) => GUIDE_CHAPTERS.find((c) => c.id === id)!;
const quotes = (id: string) => chapterTexts(chapter(id)).flatMap((p) => (typeof p === "object" && "quote" in p ? [p.quote] : []));

describe("chapter 6 · where a facility goes after Save & next", () => {
  it("matches the queue for every kind of outcome, saved in one call block", () => {
    const seed = (name: string, n: number) => seedFacility(db, { name, phone: `510-555-01${String(n).padStart(2, "0")}`, zip: "94501" });
    const f = {
      noAnswer: seed("Example No Answer Co", 1),
      voicemail: seed("Example Voicemail Co", 2),
      gatekeeper: seed("Example Gatekeeper Co", 3),
      live: seed("Example Live Co", 4),
      referral: seed("Example Referral Co", 5),
      callback: seed("Example Callback Co", 6),
      meeting: seed("Example Meeting Co", 7),
      disqualified: seed("Example Disqualified Co", 8),
      dnc: seed("Example Do Not Call Co", 9),
      wrong: seed("Example Wrong Number Co", 10),
    };
    const campaignId = seedCampaign(db, "Example calls", Object.values(f).map((x) => x.facilityId));
    const block = startOrResumeBlock(db, campaignId, NOW).block!;
    const base = (s: (typeof f)[keyof typeof f]) => ({ campaignId, callBlockId: block.id, routeId: s.routeId });

    saveCall(db, call(f.noAnswer.facilityId, "no_answer", base(f.noAnswer)), NOW);
    saveCall(db, call(f.voicemail.facilityId, "voicemail", base(f.voicemail)), NOW);
    saveCall(db, call(f.gatekeeper.facilityId, "gatekeeper", { ...base(f.gatekeeper), answeredBy: "Receptionist" }), NOW);
    saveCall(db, call(f.live.facilityId, "live_conversation", { ...base(f.live), notes: "Talked about the line." }), NOW);
    saveCall(db, call(f.referral.facilityId, "referral", { ...base(f.referral), referral: { referrerRole: "Receptionist", askForName: "Jane Doe", askForTitle: "Fulfillment lead" } }), NOW);
    saveCall(
      db,
      call(f.callback.facilityId, "callback_agreed", {
        ...base(f.callback),
        followUp: { kind: "callback", dueLocal: "2026-11-20T10:00", timezone: "America/Los_Angeles", action: "Call back about the line", contact: "none" },
      }),
      NOW,
    );
    saveCall(db, call(f.meeting.facilityId, "meeting_booked", { ...base(f.meeting), meeting: { startLocal: "2026-11-24T14:00", timezone: "America/Los_Angeles" } }), NOW);
    saveCall(db, call(f.disqualified.facilityId, "disqualified", { ...base(f.disqualified), disqualifyReason: "No packaging on site" }), NOW);
    saveCall(db, call(f.dnc.facilityId, "live_conversation", { ...base(f.dnc), doNotContact: { reason: "Asked not to be called" } }), NOW);
    saveCall(db, call(f.wrong.facilityId, "wrong_number", { ...base(f.wrong), numberDisconnected: true }), NOW);

    const q = computeQueue(db, { campaignId, now: at("2026-11-18T18:45:00.000Z"), blockId: block.id });
    const groups = groupQueue(q.items);
    const doneIds = groups.done.map((i) => i.facilityId);
    const itemIds = q.items.map((i) => i.facilityId);

    // Done, marked "Logged · <outcome>" (QueuePanel's Done note).
    for (const k of ["noAnswer", "voicemail", "gatekeeper", "live", "referral"] as const) expect(doneIds, k).toContain(f[k].facilityId);
    const noAnswer = groups.done.find((i) => i.facilityId === f.noAnswer.facilityId)!;
    expect(`Logged · ${outcomeLabel(noAnswer.lastTouch!.outcome)}`).toBe("Logged · No answer");
    expect(quotes("call-and-log")).toContain("Logged · No answer");
    expect(fs.readFileSync(path.join(ROOT, "src/components/calls/QueuePanel.tsx"), "utf8")).toMatch(/Logged\{it\.lastTouch \? ` · \$\{outcomeLabel\(it\.lastTouch\.outcome\)\}`/);

    // A callback for later: Upcoming callbacks, not Done.
    expect(itemIds).not.toContain(f.callback.facilityId);
    expect(q.excluded.futureCallbacks.map((x) => x.facilityId)).toContain(f.callback.facilityId);
    // A meeting or a disqualification closes the lead; do not contact leaves every queue.
    for (const k of ["meeting", "disqualified", "dnc"] as const) expect(itemIds, k).not.toContain(f[k].facilityId);
    expect(q.excluded.closed).toBe(2);
    expect(q.excluded.dnc).toBe(1);
    // A wrong number that retired the only number: Needs a number, with what to do.
    expect(itemIds).not.toContain(f.wrong.facilityId);
    const wrong = q.excluded.needsContactRoute.find((n) => n.facilityId === f.wrong.facilityId);
    expect(wrong?.nextAction).toBe("Number retired — find a new route");
    expect(quotes("call-and-log")).toContain(wrong!.nextAction);

    // The guide's success line says the same, outcome by outcome.
    const success = guideText(chapter("call-and-log").success);
    expect(success).toMatch(/^“Saved · …” confirms the save/);
    const kept = (["no_answer", "voicemail", "gatekeeper", "live_conversation"] as const).map(outcomeLabel).join(", ");
    expect(success).toContain(`${kept} or a ${outcomeLabel("referral")} with no later callback: under Done (N), marked “Logged · <outcome>”`);
    expect(success).toMatch(/A callback for later: under Upcoming callbacks · not due yet \(N\) with its time/);
    expect(success).toMatch(/Meeting booked \(a handoff is drafted\) or Disqualified: off the queue, counted as “Closed”/);
    expect(success).toMatch(/Do not contact this account: off every queue/);
    expect(success).toMatch(/A Wrong number that retired its last number: under Needs a number \(N\)/);
    expect(success).not.toMatch(/^The facility moves to Done/);
  });
});

describe("chapters 6 and 7 · a due callback with no working number", () => {
  it("waits under Needs a number (never Callbacks due) with the guide's wording, and comes back first once a number is added", () => {
    const s = seedFacility(db, { name: "Example Kitting Co", phone: "510-555-0120", zip: "94501" });
    const other = seedFacility(db, { name: "Example Bakery Co", phone: "510-555-0121", zip: "94501" });
    const campaignId = seedCampaign(db, "Example calls", [other.facilityId, s.facilityId]);
    saveCall(
      db,
      call(s.facilityId, "referral", {
        campaignId,
        routeId: s.routeId,
        answeredBy: "Receptionist",
        referral: { referrerRole: "Receptionist", askForName: "Jane Doe", askForTitle: "Fulfillment lead" },
        followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", windowNote: "after 10", action: "Call Jane Doe", contact: "referred" },
      }),
      NOW,
    );
    // Every number for the site is retired before the callback comes due.
    for (const r of routeViews(db, s.facilityId)) if (r.status === "active") updateRouteStatus(db, r.id, { status: "retired", reason: "manual" }, NOW);

    const due = at("2026-11-19T18:05:00.000Z"); // Thu 10:05 AM PT
    const q = computeQueue(db, { campaignId, now: due });
    expect(q.items.map((i) => i.facilityId)).not.toContain(s.facilityId);
    expect(chipCounts(q.items).callbacks).toBe(0);
    const held = q.excluded.needsContactRoute.find((n) => n.facilityId === s.facilityId)!;
    expect(held.nextAction).toBe("Callback due 10:00 AM PT — find a working number");
    // Both chapters quote it exactly, and the Calls list still says it (whatever the time format).
    expect(quotes("call-and-log")).toContain(held.nextAction);
    expect(quotes("referrals-callbacks-meetings")).toContain(held.nextAction);
    expect(fs.readFileSync(path.join(ROOT, "src/components/calls/QueuePanel.tsx"), "utf8")).toContain("— find a working number");

    // Add the number on the facility record (Add or correct contact, phone only): it rejoins the queue, first.
    upsertFacilityContact(db, s.facilityId, { phone: "510-555-0122", source: "manual" }, due);
    const back = computeQueue(db, { campaignId, now: due });
    expect(back.items[0]?.facilityId).toBe(s.facilityId);
    expect(back.items[0]?.bucket).toBe("due_callback");
    expect(back.excluded.needsContactRoute.map((n) => n.facilityId)).not.toContain(s.facilityId);
  });

  it("the guide names the Needs a number group, never the panel's unreachable No callable number state", () => {
    expect(CONTROLS.calls).not.toHaveProperty("noNumber");
    expect(CONTROLS.calls.needsNumber).toMatchObject({ page: "/calls", role: "disclosure", label: `${NEEDS_NUMBER_LABEL} (N)` });
    for (const id of ["call-and-log", "referrals-callbacks-meetings"]) {
      const t = guideText(chapterTexts(chapter(id)));
      expect(t, id).not.toMatch(/No callable number/);
      expect(chapterControls(chapter(id))).toContain(CONTROLS.calls.needsNumber);
    }
    // Chapter 7 qualifies "first": only while the callback has a working number.
    const ch7 = guideText(chapter("referrals-callbacks-meetings").steps.flatMap((s) => s.parts));
    expect(ch7).toMatch(/When it is due and has a working number, Calls lists it first and under Callbacks due/);
    expect(ch7).toMatch(/A due callback with no working number waits under Needs a number \(N\) instead/);
    // Chapter 6 says how to bring it back: open it, add the number on the record, return to Calls.
    const ch6 = guideText(chapter("call-and-log").steps.flatMap((s) => s.parts));
    expect(ch6).toMatch(/Open it from its link, add the number with Add or correct contact[\s\S]*come back to Calls: it rejoins the queue/);
  });
});
