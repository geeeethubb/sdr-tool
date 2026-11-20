import { describe, expect, it } from "vitest";
import { chipCounts, contactLine, groupQueue, matchesChip, moveInOrder, placeLabel, resolveSelection } from "../src/components/calls/queue";
import { queueItem } from "./ui-fixtures";
import { followUp, queueView } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const callback = queueItem({ facilityId: "a", bucket: "due_callback", lastTouch: { at: "2026-11-17T18:00:00Z", outcome: "gatekeeper", notes: null, campaignName: null } });
const warm = queueItem({ facilityId: "b", bucket: "warm", lastTouch: { at: "2026-11-16T18:00:00Z", outcome: "referral", notes: null, campaignName: null } });
const fresh = queueItem({ facilityId: "c", bucket: "prospect" });
const tried = queueItem({ facilityId: "d", bucket: "prospect", lastTouch: { at: "2026-11-10T18:00:00Z", outcome: "no_answer", notes: null, campaignName: null } });
const skipped = queueItem({ facilityId: "e", blockState: "skipped" });
const done = queueItem({ facilityId: "f", blockState: "done", lastTouch: { at: "2026-11-18T18:00:00Z", outcome: "voicemail", notes: null, campaignName: null } });
const items = [callback, warm, fresh, tried, skipped, done];

describe("queue grouping and filters", () => {
  it("splits pending, skipped and done in server order", () => {
    const g = groupQueue(items);
    expect(g.pending.map((i) => i.facilityId)).toEqual(["a", "b", "c", "d"]);
    expect(g.skipped.map((i) => i.facilityId)).toEqual(["e"]);
    expect(g.done.map((i) => i.facilityId)).toEqual(["f"]);
  });

  it("names chips after real attributes and counts pending items only", () => {
    expect(matchesChip(callback, "callbacks")).toBe(true);
    expect(matchesChip(warm, "referrals")).toBe(true);
    expect(matchesChip(fresh, "new")).toBe(true);
    expect(matchesChip(tried, "new")).toBe(false);
    expect(chipCounts(items)).toEqual({ all: 4, callbacks: 1, referrals: 1, new: 1 });
    expect(chipCounts([])).toEqual({ all: 0, callbacks: 0, referrals: 0, new: 0 });
  });
});

describe("moveInOrder", () => {
  const ids = ["a", "b", "c", "d"];
  it("moves up, down and to the top", () => {
    expect(moveInOrder(ids, "c", -1)).toEqual(["a", "c", "b", "d"]);
    expect(moveInOrder(ids, "b", 1)).toEqual(["a", "c", "b", "d"]);
    expect(moveInOrder(ids, "d", "top")).toEqual(["d", "a", "b", "c"]);
  });
  it("returns null for no-ops", () => {
    expect(moveInOrder(ids, "a", -1)).toBeNull();
    expect(moveInOrder(ids, "d", 1)).toBeNull();
    expect(moveInOrder(ids, "a", "top")).toBeNull();
    expect(moveInOrder(ids, "zz", 1)).toBeNull();
  });
  it("does not mutate the input", () => {
    const copy = ids.slice();
    moveInOrder(ids, "c", -1);
    expect(ids).toEqual(copy);
  });
});

describe("resolveSelection", () => {
  const q = { items, current: callback };
  it("uses the URL selection when it is in the queue (including skipped / done)", () => {
    expect(resolveSelection(q, "f", true)).toEqual({ item: done, missing: false });
    expect(resolveSelection(q, "c", false).item).toBe(fresh);
  });
  it("flags a selection that is not in this queue", () => {
    expect(resolveSelection(q, "nope", true)).toEqual({ item: null, missing: true });
  });
  it("falls back to the current item on desktop only", () => {
    expect(resolveSelection(q, null, true).item).toBe(callback);
    expect(resolveSelection(q, null, false).item).toBeNull();
    expect(resolveSelection(null, "a", true)).toEqual({ item: null, missing: false });
  });
});

describe("labels", () => {
  it("keeps unknown contact as a question mark", () => {
    expect(contactLine({ id: null, name: null, title: null, targetRole: null })).toEqual({ primary: "?", secondary: null, known: false });
    expect(contactLine({ id: "c", name: "Dana", title: "Fulfillment lead", targetRole: null })).toEqual({ primary: "Dana", secondary: "Fulfillment lead", known: true });
    expect(contactLine({ id: "c", name: null, title: null, targetRole: "Packaging lead" })).toEqual({ primary: "Packaging lead", secondary: null, known: true });
  });
  it("joins only known place parts", () => {
    expect(placeLabel("Oakland", "CA")).toBe("Oakland, CA");
    expect(placeLabel(null, "CA")).toBe("CA");
    expect(placeLabel(null, null)).toBe("");
  });
});

describe("phone list: start with the due callback (K11)", () => {
  const NOW = new Date("2026-11-19T17:00:00Z"); // Thu 9:00 AM PT
  const due = followUp({ dueAt: "2026-11-19T18:00:00.000Z", status: "open", isDue: true });
  const render = (props: Record<string, unknown>) =>
    tsxRenderer("src/components/calls/QueuePanel.tsx")("QueuePanel", {
      chip: "all",
      selectedId: null,
      busyId: null,
      autoScroll: false,
      showEmptyAction: true,
      hrefFor: (id: string) => `/calls?f=${id}`,
      onSelect: () => {},
      onSkip: () => {},
      onMove: () => {},
      now: NOW,
      ...props,
    });
  const cb = queueItem({ facilityId: "cb", bucket: "due_callback", dueFollowUp: due, contact: { id: "c", name: "Dana", title: "Fulfillment lead", targetRole: null } });
  const fresh = queueItem({ facilityId: "new", bucket: "prospect" });

  it("the first pending call is a due callback: one primary button names when and who, and opens it", () => {
    const html = render({ queue: queueView({ items: [cb, fresh], generatedAt: NOW.toISOString() }) });
    const btn = html.match(/<a [^>]*data-action="start-with-callback"[^>]*>[^<]*<\/a>/)![0];
    expect(btn).toContain('href="/calls?f=cb"');
    expect(btn).toContain('class="btn btn-primary"');
    expect(btn).toContain(">Start with callback due 10:00 AM PT · Dana</a>");
    expect(html.indexOf('data-action="start-with-callback"')).toBeLessThan(html.indexOf('data-row="cb"'));
    expect(html.match(/btn-primary/g)).toHaveLength(1);
  });

  it("no button on desktop, under a filter, or when the first call is not a due callback", () => {
    expect(render({ queue: queueView({ items: [cb, fresh] }), showEmptyAction: false })).not.toContain("start-with-callback");
    expect(render({ queue: queueView({ items: [cb, fresh] }), chip: "callbacks" })).not.toContain("start-with-callback");
    expect(render({ queue: queueView({ items: [fresh, cb] }) })).not.toContain("start-with-callback");
  });
});
