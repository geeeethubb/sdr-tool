/**
 * Daily-workflow date and empty-state regressions (audit "daily-ui" findings):
 *   - every client date formatter reads a timestamp in the workspace zone, so one instant is one day on every screen,
 *     whatever the browser's zone, and agrees with server-built text (an evening run in Oakland is not "tomorrow");
 *   - the Calls route line says what kind of date it shows (page date / retrieval / rep confirmation), never
 *     "Published <retrieval date>", and the call Sources list says "Documented in 2022" for an old record;
 *   - callback times carry their date beyond six days ("Mon, Nov 30 · 10:00 AM PT"), like the server's labels;
 *   - "Last" / "Last activity" ages are calendar days, not rounded hours;
 *   - Calls empty states come from the queue's structured facts (one title, one detail, one matching action), checked
 *     against real computeQueue output; a due callback with no working number is counted and explained;
 *   - an empty campaign's Members view offers one action.
 * Every database is a temp file (calls-fixtures), never ./data.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { computeQueue } from "@/lib/calls/queue";
import { retireRoute } from "@/lib/calls/retire";
import { saveCall } from "@/lib/calls/save";
import { parseRange } from "@/lib/calls/metrics";
import { pageOrRetrievedDate } from "@/lib/review/dates";
import { fmtDate, fmtShortDate, fmtSourceDate, relativeDays } from "@/lib/client/format";
import { WORKSPACE_TZ, calendarDate, evidenceDates, fmtDateWithYear } from "@/lib/client/vocabulary";
import { shortDate } from "@/components/research/labels";
import { metricsPath } from "@/components/calls/metricsFormat";
import { daysOverdue, defaultCallbackZone, fmtCallbackWhen, savedToast } from "@/components/calls/outcome";
import { chipCounts, dateWithAge, notInQueueState, queueEmptyState, routeDatesLine } from "@/components/calls/queue";
import { lastActivityLabel } from "@/components/campaigns/messages";
import { callsStartModel, queueIsEntirelyEmpty } from "@/components/calls/start";
import type { ActivityView, FollowUpView, QueueView } from "@/lib/api-types";
import { call, seedCampaign, seedFacility, tmpDb } from "./calls-fixtures";
import { callsStartView, card, campaignView, followUp, member, queueItem, queueView, startSource } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** 7:21 PM Pacific on Thu Nov 19, 2026 — already Nov 20 in UTC. */
const EVENING = "2026-11-20T03:21:37.000Z";

/* ------------------------------------------------------------------ */
/* One calendar day per instant                                        */
/* ------------------------------------------------------------------ */

describe("every date formatter reads a timestamp in the workspace zone", () => {
  const all = (iso: string) => ({
    fmtDateWithYear: fmtDateWithYear(iso),
    fmtSourceDate: fmtSourceDate(iso),
    fmtDate: fmtDate(iso),
    researchShortDate: shortDate(iso),
    retrieved: evidenceDates({ retrievedAt: iso }).checked,
    confirmed: evidenceDates({ confirmedAt: iso, confirmedBy: "rep" }).checked,
    fmtShortDate: fmtShortDate(iso),
    serverRouteWords: pageOrRetrievedDate(null, iso),
  });
  const expected = {
    fmtDateWithYear: "Nov 19, 2026",
    fmtSourceDate: "Nov 19, 2026",
    fmtDate: "Nov 19, 2026",
    researchShortDate: "Nov 19, 2026",
    retrieved: "Retrieved Nov 19, 2026",
    confirmed: "Confirmed by rep Nov 19, 2026",
    fmtShortDate: "Nov 19",
    serverRouteWords: "page date unknown, retrieved Nov 19, 2026",
  };

  it("an evening research run in Oakland reads as that day on the brief, Research history, match rows and the server text", () => {
    expect(WORKSPACE_TZ).toBe("America/Los_Angeles");
    expect(all(EVENING)).toEqual(expected);
    expect(calendarDate(EVENING)).toEqual({ year: 2026, month: 10, day: 19 });
  });

  it("does not depend on the browser's (process) zone", () => {
    const before = process.env.TZ;
    try {
      for (const tz of ["UTC", "Asia/Tokyo", "America/New_York", "America/Los_Angeles"]) {
        process.env.TZ = tz;
        // The process zone really moved (a browser-local formatter would now say Nov 20)…
        if (tz === "Asia/Tokyo") expect(new Date(EVENING).getDate()).toBe(20);
        // …and every formatter still reads the workspace day.
        expect(all(EVENING), tz).toEqual(expected);
        // Date-only values are calendar dates already and never shift.
        expect(fmtDateWithYear("2026-11-18"), tz).toBe("Nov 18, 2026");
        expect(fmtSourceDate("2022-09-20"), tz).toBe("Sep 20, 2022");
        expect(shortDate("2026-11-18"), tz).toBe("Nov 18, 2026");
        // A saved corpus date (stored as noon UTC) and a page date parsed to midnight UTC stay on their day.
        expect(fmtDateWithYear("2026-11-18T12:00:00.000Z"), tz).toBe("Nov 18, 2026");
        expect(fmtDateWithYear("2026-03-01T00:00:00.000Z"), tz).toBe("Mar 1, 2026");
        expect(evidenceDates({ publishedAt: "2026-03-01T00:00:00.000Z", field: "phone" }).source, tz).toBe("Dated Mar 1, 2026");
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it("positive control: a midday timestamp is the same day everywhere; a missing or unreadable value is honest", () => {
    expect(fmtDateWithYear("2026-11-18T20:00:00Z")).toBe("Nov 18, 2026");
    expect(fmtDateWithYear(null)).toBeNull();
    expect(fmtSourceDate(null)).toBe("Date unknown");
    expect(fmtDate("not a date")).toBe("not a date");
    expect(shortDate("not a date")).toBeNull();
  });

  it("an old source's year comes from the same calendar (Documented in YYYY)", () => {
    expect(evidenceDates({ publishedAt: "2022-09-20", field: "equipment", now: new Date("2026-11-19T12:00:00Z") }).source).toBe("Documented in 2022");
    // New Year's Eve evening in Oakland is still that year.
    expect(evidenceDates({ publishedAt: "2023-01-01T05:00:00Z", field: "equipment", now: new Date("2026-11-19T12:00:00Z") }).source).toBe("Documented in 2022");
  });

  it('metrics "Today" is the workspace day, resolved by the server in the same zone (not the browser\'s midnight)', () => {
    expect(metricsPath("today", new Date(EVENING))).toBe("/api/metrics?from=2026-11-19");
    expect(parseRange("2026-11-19", null).fromIso).toBe("2026-11-19T08:00:00.000Z");
    expect(metricsPath("today", new Date("2026-11-18T17:00:00Z"))).toBe("/api/metrics?from=2026-11-18");
    expect(metricsPath("7d", new Date("2026-11-18T17:00:00Z"))).toBe(`/api/metrics?from=${encodeURIComponent("2026-11-11T17:00:00.000Z")}`);
  });
});

describe('"Last" and "Last activity" ages are calendar days', () => {
  it("a call this morning is today all evening; last night's 11 PM call is yesterday this morning", () => {
    const morning = "2026-11-19T16:00:00Z"; // 8 AM PT Nov 19
    const evening = new Date("2026-11-20T05:00:00Z"); // 9 PM PT Nov 19
    expect(relativeDays(morning, evening)).toBe("today");
    expect(dateWithAge(morning, evening)).toEqual({ date: "Nov 19", age: "today" });
    expect(lastActivityLabel(morning, evening)).toBe("Nov 19 · today");

    const lateCall = "2026-11-19T07:00:00Z"; // 11 PM PT Nov 18
    const nextMorning = new Date("2026-11-19T16:00:00Z"); // 8 AM PT Nov 19
    expect(dateWithAge(lateCall, nextMorning)).toEqual({ date: "Nov 18", age: "yesterday" });
  });

  it("positive control: days ago and the date alone from 30 days", () => {
    const now = new Date("2026-11-19T20:00:00Z");
    expect(relativeDays("2026-11-16T20:00:00Z", now)).toBe("3d ago");
    expect(dateWithAge("2026-10-01T18:00:00Z", now)).toEqual({ date: "Oct 1", age: null });
  });
});

/* ------------------------------------------------------------------ */
/* Callback times                                                      */
/* ------------------------------------------------------------------ */

describe("callback times carry their date beyond six days (same rule as the server)", () => {
  const TZ = "America/Los_Angeles";
  const fri = new Date("2026-11-20T20:00:00Z"); // Fri Nov 20, noon PT

  it("today: time only; within six days: weekday; otherwise weekday and date", () => {
    expect(fmtCallbackWhen("2026-11-20T23:00:00Z", TZ, fri)).toBe("3:00 PM PT");
    expect(fmtCallbackWhen("2026-11-23T18:00:00Z", TZ, fri)).toBe("Mon 10:00 AM PT");
    expect(fmtCallbackWhen("2026-11-30T18:00:00Z", TZ, fri)).toBe("Mon, Nov 30 · 10:00 AM PT");
    // Thursday evening → next Thursday is a week out, not "Thu" (today).
    const thuEvening = new Date("2026-11-20T03:30:00Z");
    expect(fmtCallbackWhen("2026-11-26T18:00:00Z", TZ, thuEvening)).toBe("Thu, Nov 26 · 10:00 AM PT");
  });

  it("the save toast words next week's callback with its date, relative to the saved call", () => {
    const a = {
      id: "act_1",
      occurredAt: "2026-11-20T03:30:00.000Z", // Thu Nov 19, 7:30 PM PT
      outcome: "referral",
      referral: { askFor: "Dana", referrer: "Maria", reason: null, referredContactId: null },
      followUp: followUp({ dueAt: "2026-11-26T18:00:00.000Z", dueLocal: "2026-11-26T10:00" }),
      wrongPerson: false,
      numberDisconnected: false,
    } as unknown as ActivityView;
    expect(savedToast({ activity: a, duplicate: false, handoffId: null, followUpId: "fu_1" })).toBe("Saved · referral + callback Thu, Nov 26 · 10:00 AM PT");
    // Positive control: tomorrow's callback stays a weekday.
    const b = { ...a, followUp: followUp({ dueAt: "2026-11-20T18:00:00.000Z" }) } as ActivityView;
    expect(savedToast({ activity: b, duplicate: false, handoffId: null, followUpId: "fu_1" })).toBe("Saved · referral + callback Fri 10:00 AM PT");
  });

  it("an overdue callback says by how many days", () => {
    expect(daysOverdue("2026-11-18T18:00:00Z", TZ, fri)).toBe(2);
    expect(daysOverdue("2026-11-20T18:00:00Z", TZ, fri)).toBe(0); // due this morning: due, not overdue
    expect(daysOverdue("2026-11-23T18:00:00Z", TZ, fri)).toBe(0);
  });

  it("Upcoming callbacks, the call banner, history and campaign members use the dated rule", () => {
    const later = followUp({ dueAt: "2026-11-30T18:00:00.000Z", dueLocal: "2026-11-30T10:00", facilityId: "fac_cb" });
    const q = queueView({ generatedAt: fri.toISOString() }, { futureCallbacks: [later] });
    const panel = text(
      tsxRenderer("src/components/calls/QueuePanel.tsx")("Excluded", { excluded: q.excluded, now: fri }),
    );
    expect(panel).toContain("Mon, Nov 30 · 10:00 AM PT");
    expect(panel).not.toMatch(/Mon 10:00 AM PT/);

    const overdue = followUp({ dueAt: "2026-11-18T18:00:00.000Z", status: "open", isDue: true });
    const banner = text(renderBrief({ dueFollowUp: overdue, bucket: "due_callback" }, fri));
    expect(banner).toContain("Callback due · Wed 10:00 AM PT");
    expect(banner).toContain("2 days overdue");

    const camp = campaignView([{ ...member(card({ id: "fac_m" })), openFollowUp: later }]);
    const members = text(tsxRenderer("src/components/campaigns/CampaignMembers.tsx")("CampaignMembers", { campaign: camp, onChange: () => {}, now: fri }));
    expect(members).toContain("Upcoming callback Mon, Nov 30 · 10:00 AM PT");
  });

  it("an upcoming callback says it is not due yet and carries the person, the referrer, the time and its zone (K32, K33)", () => {
    const later = followUp({ dueAt: "2026-11-30T18:00:00.000Z", dueLocal: "2026-11-30T10:00", referrer: "Maria", createdAt: "2026-11-18T19:00:00.000Z", priorNotes: "Ask about the second line" });
    const ex = tsxRenderer("src/components/calls/QueuePanel.tsx")("Excluded", { excluded: queueView({}, { futureCallbacks: [later] }).excluded, now: fri });
    expect(text(ex)).toContain("Upcoming callbacks · not due yet (1)");
    const row = ex.slice(ex.indexOf('data-field="upcoming-callback"'));
    const rowText = text(row.slice(0, row.indexOf("</li>")));
    for (const part of ["Mon, Nov 30 · 10:00 AM PT", "Dana — Fulfillment lead", "Referred by Maria on Nov 18", "Ask about the second line"]) expect(rowText).toContain(part);

    // Campaign members: the same words; a due one reads "Callback due".
    const membersOf = (fu: ReturnType<typeof followUp>) =>
      tsxRenderer("src/components/campaigns/CampaignMembers.tsx")("CampaignMembers", { campaign: campaignView([{ ...member(card({ id: "fac_m" })), openFollowUp: fu }]), onChange: () => {}, now: fri });
    const upcoming = membersOf(later);
    expect(upcoming).toContain('data-field="upcoming-callback"');
    expect(text(upcoming)).toContain("Upcoming callback Mon, Nov 30 · 10:00 AM PT · Dana — Fulfillment lead · Referred by Maria on Nov 18");
    const dueNow = membersOf(followUp({ dueAt: "2026-11-20T18:00:00.000Z", isDue: true }));
    expect(dueNow).toContain('data-field="callback-due"');
    expect(text(dueNow)).toContain("Callback due 10:00 AM PT · Dana — Fulfillment lead");
    expect(text(dueNow)).not.toContain("Upcoming callback");
  });
});

/* ------------------------------------------------------------------ */
/* Call screen: route dates with their kind, sources with their kind   */
/* ------------------------------------------------------------------ */

function renderBrief(over: Parameters<typeof queueItem>[0], now?: Date) {
  return tsxRenderer("src/components/calls/FacilityBriefPanel.tsx")("FacilityBriefPanel", {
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
    now,
  });
}

describe("call screen route line: the date says its kind", () => {
  const base = queueItem().route!;

  it("a callback defaults to the zone the route's label documents, otherwise the site's zone", () => {
    const base = queueItem();
    expect(defaultCallbackZone({ timezone: "America/Los_Angeles", route: { ...base.route!, label: "Preferred phone in the filing (signature block: Cambridge, ON — Eastern time)" } })).toBe("America/New_York");
    expect(defaultCallbackZone({ timezone: "America/Los_Angeles", route: { ...base.route!, label: "Main office, Mon–Fri 9–5 CT" } })).toBe("America/Chicago");
    // Positive controls: no stated zone (a state abbreviation is not one), or no route at all, keeps the site's zone.
    expect(defaultCallbackZone({ timezone: "America/Los_Angeles", route: { ...base.route!, label: "Hartford, CT office" } })).toBe("America/Los_Angeles");
    expect(defaultCallbackZone({ timezone: "America/Denver", route: null })).toBe("America/Denver");
  });

  it("the site clock says whose clock it is on screen: Site time, never a bare time beside the person", () => {
    // A company line may ring elsewhere: only the site's clock is known (the site's own switchboard reads "Local time"
    // beside its number, as on the facility page: tests/ui-calls-pilot-review.test.ts).
    const t = text(renderBrief({ route: { ...queueItem().route!, routeType: "company_line" } }));
    expect(t).toMatch(/Site time \d{1,2}:\d{2}\s?[AP]M [A-Z]{2,4}/);
    expect(t).not.toMatch(/Local time \d/);
  });

  it("an undated page reads Page date unknown · Retrieved, never Published <retrieval date>", () => {
    const t = text(renderBrief({ route: { ...base, routeType: "company_line", sourceDate: "2026-11-18", dates: "Page date unknown · Retrieved Nov 18, 2026" } }));
    expect(t).toContain("Published · Page date unknown · Retrieved Nov 18, 2026");
    expect(t).not.toMatch(/Published Nov 18/);
  });

  it("a dated page, a rep-confirmed route and a legacy payload", () => {
    expect(routeDatesLine({ ...base, dates: "Dated Feb 27, 2024 · Retrieved Nov 18, 2026" })).toBe("Published · Dated Feb 27, 2024 · Retrieved Nov 18, 2026");
    expect(routeDatesLine({ ...base, provenance: "manual", sourceDate: "2026-11-11", dates: undefined })).toBe("Rep-confirmed · Confirmed by rep Nov 11, 2026");
    expect(routeDatesLine({ ...base, provenance: "call", sourceDate: "2026-11-11", dates: undefined })).toBe("Confirmed on call · Confirmed on a call Nov 11, 2026");
    // An older payload without the kind: the stored date is a "Source date", never "Published <date>".
    expect(routeDatesLine({ ...base, dates: undefined })).toBe("Published · Source date Nov 11, 2026");
    expect(routeDatesLine({ ...base, sourceDate: null, phone: null, dates: null })).toBe("Published · date unknown");
  });

  it("the server sends the kind on QueueRoute (page date unknown → retrieval date, in the workspace day)", () => {
    const { db, cleanup } = tmpDb();
    try {
      const s = seedFacility(db, { name: "Footer Number Bakery (sample)", phone: "510-555-0911", routeType: "company_line" });
      const sourceOfRoute = `(SELECT e.source_id FROM contact_routes r JOIN evidence e ON e.id = r.evidence_id WHERE r.id = ?)`;
      db.prepare(`UPDATE sources SET published_at = NULL, retrieved_at = ? WHERE id = ${sourceOfRoute}`).run(EVENING, s.routeId);
      seedCampaign(db, "Bakeries", [s.facilityId]);
      const item = computeQueue(db, { campaignId: null, now: new Date("2026-11-20T18:00:00Z") }).items[0];
      expect(item.route?.dates).toBe("Page date unknown · Retrieved Nov 19, 2026");
      expect(routeDatesLine(item.route!)).toBe("Published · Page date unknown · Retrieved Nov 19, 2026");
      // Positive control: a page with its own date keeps it, then the retrieval.
      db.prepare(`UPDATE sources SET published_at = '2026-10-15' WHERE id = ${sourceOfRoute}`).run(s.routeId);
      expect(computeQueue(db, { campaignId: null, now: new Date("2026-11-20T18:00:00Z") }).items[0].route?.dates).toBe("Dated Oct 15, 2026 · Retrieved Nov 19, 2026");
    } finally {
      cleanup();
    }
  });

  it("call Sources: an old equipment record reads Documented in 2022; an undated page says so", () => {
    const ui = tsxRenderer("src/components/ui/index.tsx");
    const old = text(
      ui("SourceLink", {
        source: { url: "https://example.org/permit", title: "City permit", domain: "example.org", publishedAt: "2022-09-20", retrievedAt: "2026-11-18T19:00:00Z" },
        field: "equipment",
      }),
    );
    expect(old).toBe("City permit (opens in new tab) · Documented in 2022 · Retrieved Nov 18, 2026");
    const undated = text(
      ui("SourceLink", { source: { url: "https://example.org/contact", title: null, domain: "example.org", publishedAt: null, retrievedAt: "2026-11-18T19:00:00Z" }, compact: true }),
    );
    expect(undated).toBe("example.org (opens in new tab) · Page date unknown · Retrieved Nov 18, 2026");
    expect(undated).not.toMatch(/example\.org · Nov 18, 2026/);
    const confirmed = text(
      ui("SourceLink", {
        source: { url: "https://example.org/contact", title: "Contact", domain: "example.org", publishedAt: null, retrievedAt: "2026-11-01T19:00:00Z" },
        status: "rep_confirmed",
        observedAt: "2026-11-19T18:00:00Z",
      }),
    );
    expect(confirmed).toContain("Confirmed by rep Nov 19, 2026");
  });
});

/* ------------------------------------------------------------------ */
/* Calls empty states from real queue output                           */
/* ------------------------------------------------------------------ */

describe("Calls empty states: one title, one detail, one matching action (real computeQueue output)", () => {
  let db: DB;
  let cleanup: () => void;
  beforeEach(() => {
    ({ db, cleanup } = tmpDb());
  });
  afterEach(() => cleanup());

  it("a campaign whose members all need a number: the text and the single action agree", () => {
    const ids = ["North Bay Snacks (sample)", "Estuary Foods (sample)", "Point Bakery (sample)"].map((name, i) => seedFacility(db, { name, zip: `9450${i}` }).facilityId);
    const camp = seedCampaign(db, "Need numbers", ids);
    const q = computeQueue(db, { campaignId: camp, now: new Date("2026-11-20T18:00:00Z") });
    expect(q.emptyAction).toMatch(/open Research/); // the server's sentence, no longer shown
    // Facilities held out of the queue keep the two columns (not the Calls start).
    expect(queueIsEntirelyEmpty(q)).toBe(false);
    const e = queueEmptyState({ queue: q, chip: "all", campaignId: camp, memberCount: 3 });
    expect(e).toEqual({
      title: "Nothing to call in this campaign",
      detail: "Not in the queue: 3 need a number",
      action: { label: "Open members", href: `/campaigns/${camp}?view=members` },
    });
  });

  it("a campaign waiting on a callback 10 days out names it once, with its date", () => {
    const s = seedFacility(db, { name: "Chocolate Works (sample) — Berkeley factory", phone: "510-555-0921", city: "Berkeley", zip: "94710" });
    const camp = seedCampaign(db, "Callback only", [s.facilityId]);
    saveCall(
      db,
      call(s.facilityId, "callback_agreed", {
        campaignId: camp,
        routeId: s.routeId,
        followUp: { kind: "callback", dueLocal: "2026-11-30T10:00", timezone: "America/Los_Angeles", action: "Call back the plant manager", contact: "current" },
      }),
      new Date("2026-11-18T18:30:00Z"),
    );
    const q = computeQueue(db, { campaignId: camp, now: new Date("2026-11-20T20:00:00Z") });
    expect(q.emptyAction).toContain("Nov 30");
    const e = queueEmptyState({ queue: q, chip: "all", campaignId: camp, memberCount: 1 });
    expect(e.title).toBe("Nothing to call in this campaign");
    expect(e.detail).toBe("Next callback Mon, Nov 30 · 10:00 AM PT · Chocolate Works (sample) — Berkeley factory");
    expect(e.action).toEqual({ label: "Open members", href: `/campaigns/${camp}?view=members` });
    expect(`${e.title} ${e.detail}`.match(/Next callback/g)).toHaveLength(1);
  });

  it("a fresh workspace shows No campaigns yet (the server's sentence does not preempt it)", () => {
    const q = computeQueue(db, { campaignId: null, now: new Date("2026-11-20T20:00:00Z") });
    expect(q.emptyAction).not.toBeNull();
    expect(queueEmptyState({ queue: q, chip: "all", campaignId: null, campaignCount: 0 })).toEqual({
      title: "No campaigns yet",
      detail: null,
      action: { label: "Find facilities in Research", href: "/research" },
    });
    // Pilot pass (UC1): that queue is entirely empty, so Calls shows one Calls start instead, from the start view.
    expect(queueIsEntirelyEmpty(q)).toBe(true);
    const start = callsStartModel({ queue: q, scopeId: null, campaigns: [], start: callsStartView() });
    expect(start).toMatchObject({ state: "no_research", primary: { label: "Find plants", href: "/research#find-similar" } });
  });

  it("a due callback with no working number is counted, explained and opened by default", () => {
    const name = "Footer Number Bakery (sample)";
    const s = seedFacility(db, { name, phone: "510-555-0931" });
    const camp = seedCampaign(db, "Due", [s.facilityId]);
    saveCall(
      db,
      call(s.facilityId, "callback_agreed", {
        campaignId: camp,
        routeId: s.routeId,
        followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", action: "Call back the plant manager", contact: "current" },
      }),
      new Date("2026-11-18T18:30:00Z"),
    );
    retireRoute(db, s.routeId!, "manual", new Date("2026-11-19T17:00:00Z"));
    const now = new Date("2026-11-19T18:05:00Z"); // Thu 10:05 AM PT
    const q = computeQueue(db, { campaignId: camp, now });
    expect(q.items).toHaveLength(0);
    expect(q.excluded.needsContactRoute[0]).toMatchObject({ facilityId: s.facilityId, dueCallback: { dueAt: "2026-11-19T18:00:00.000Z", dueTimezone: "America/Los_Angeles" } });

    // The chip counts it, and its filtered view says which callback needs a number, with one action.
    expect(chipCounts(q.items, q.excluded).callbacks).toBe(1);
    expect(queueEmptyState({ queue: q, chip: "callbacks", campaignId: camp, memberCount: 1 })).toEqual({
      title: "1 due callback needs a number",
      detail: `${name} · callback due 10:00 AM PT — find a working number`,
      action: { label: "Add a number on the facility page", href: `/facilities/${s.facilityId}` },
    });
    const all = queueEmptyState({ queue: q, chip: "all", campaignId: camp, memberCount: 1 });
    expect(all.detail).toBe(`${name} · callback due 10:00 AM PT — find a working number`);
    expect(all.action).toEqual({ label: "Add a number on the facility page", href: `/facilities/${s.facilityId}` });

    // Opened from a link: the pane says why it is not in the queue, with the one action.
    const pane = tsxRenderer("src/components/calls/QueuePanel.tsx")("NotInQueuePanel", { queue: q, facilityId: s.facilityId, onNext: () => {} });
    expect(text(pane)).toContain("Not in this queue Needs a number: Callback due 10:00 AM PT — find a working number");
    expect(pane.match(/class="btn[^"]*"/g)).toHaveLength(1);
    expect(pane).toMatch(new RegExp(`<a [^>]*href="/facilities/${s.facilityId}"[^>]*>Add a number on the facility page</a>`));
    expect(text(pane)).not.toContain("Next call");

    // The Needs a number group is open by default while it holds a due callback.
    const ex = tsxRenderer("src/components/calls/QueuePanel.tsx")("Excluded", { excluded: q.excluded, now });
    expect(ex).toMatch(/<details[^>]*open=""[^>]*data-excluded="needs-number"/);
  });

  it("positive control: a facility the queue does not know keeps Open facility and Next call", () => {
    const q = queueView();
    expect(notInQueueState(q.excluded, "fac_x", () => "")).toBeNull();
    const pane = tsxRenderer("src/components/calls/QueuePanel.tsx")("NotInQueuePanel", { queue: q, facilityId: "fac_x", onNext: () => {} });
    expect(text(pane)).toBe("Not in this queue Open facility Next call");
    // Without held due callbacks the Needs a number group stays closed and the chip counts only callable ones.
    const plain: QueueView["excluded"] = { ...q.excluded, needsContactRoute: [{ facilityId: "f1", facilityName: "A", nextAction: "Research the packaging lead" }] };
    expect(tsxRenderer("src/components/calls/QueuePanel.tsx")("Excluded", { excluded: plain })).not.toMatch(/<details[^>]*open=""[^>]*data-excluded="needs-number"/);
    expect(chipCounts([queueItem({ bucket: "due_callback" })], plain).callbacks).toBe(1);
  });

  it("held for review, scheduled and customer facilities each say why", () => {
    const fmt = () => "Mon, Nov 30 · 10:00 AM PT";
    const ex: QueueView["excluded"] = {
      futureCallbacks: [followUp({ facilityId: "fac_cb" }) as FollowUpView],
      needsContactRoute: [],
      closed: 0,
      dnc: 0,
      customers: [{ facilityId: "fac_c", facilityName: "C", owner: "Alex" }],
      needsReview: [{ facilityId: "fac_r", facilityName: "R", reason: "Directory page title, not a named site." }],
    };
    expect(notInQueueState(ex, "fac_r", fmt)).toEqual({ reason: "Needs review: Directory page title, not a named site.", action: { label: "Review it on the facility page", href: "/facilities/fac_r" } });
    expect(notInQueueState(ex, "fac_cb", fmt)?.reason).toBe("Next callback Mon, Nov 30 · 10:00 AM PT · Dana — Fulfillment lead · Call back Dana");
    expect(notInQueueState(ex, "fac_c", fmt)?.reason).toBe("Formic customer: route through the account owner (Alex)");
  });
});

/* ------------------------------------------------------------------ */
/* Campaign Members: one action when empty                             */
/* ------------------------------------------------------------------ */

describe("an empty campaign's Members view offers one action", () => {
  const detail = () => tsxRenderer("src/components/campaigns/CampaignDetail.tsx");
  const membersOf = (c: ReturnType<typeof campaignView>, start: unknown = null) =>
    tsxRenderer("src/components/campaigns/CampaignMembers.tsx")("CampaignMembers", { campaign: c, onChange: () => {}, start });

  it("no header link while empty; the empty state carries the one way back to research (UC2, UC7)", () => {
    const empty = campaignView([]);
    expect(detail()("MembersToolbar", { campaign: empty })).toBe("");
    expect(detail()("MembersToolbar", { campaign: null })).toBe("");
    const html = membersOf(empty);
    expect(html).toMatch(/<section class="empty-page" data-empty-state="" data-state="empty_campaign"><h2[^>]*>No facilities in this campaign<\/h2>/);
    expect(html.match(/href="\/research[^"]*"/g)).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*href="\/research#find-similar"[^>]*>Add from Research<\/a>/);
    // With saved research in scope it names the top list instead.
    const withStart = membersOf(empty, callsStartView({ sources: [startSource()] }));
    expect(withStart).toMatch(/<a [^>]*href="\/research\/searches\/srch_bakery"[^>]*>Add more from Harbor snack &amp; bakery plants<\/a>/);
  });

  it("with members the header link returns, naming the search most members came from (K29)", () => {
    const c = campaignView([member(card())]);
    expect(detail()("MembersToolbar", { campaign: c })).toMatch(/<a [^>]*href="\/research#find-similar"[^>]*>Add from Research<\/a>/);
    expect(membersOf(c)).not.toContain('href="/research');
    const from = (id: string, name: string) => ({ id, name });
    const sourced = campaignView([
      { ...member(card({ id: "f1" }), 1), addedFromSearch: from("s_a", "Bakeries A") },
      { ...member(card({ id: "f2" }), 2), addedFromSearch: from("s_b", "Snacks B") },
      { ...member(card({ id: "f3" }), 3), addedFromSearch: from("s_b", "Snacks B") },
    ]);
    expect(detail()("MembersToolbar", { campaign: sourced })).toMatch(/<a [^>]*href="\/research\/searches\/s_b"[^>]*>Add more from Snacks B<\/a>/);
  });

  it("campaign not found uses the page composition with the way back", () => {
    const html = detail()("CampaignNotFound", {});
    expect(html).toMatch(/<section class="empty-page" data-empty-state="" data-state="not_found"><h2[^>]*>Campaign not found<\/h2>/);
    expect(html).toMatch(/<a [^>]*href="\/campaigns"[^>]*>All campaigns<\/a>/);
  });
});
