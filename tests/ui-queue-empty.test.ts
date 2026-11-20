/**
 * Calls: one empty state with one next action per situation (spec §5), the facilities held out of the queue for
 * review explained in one line with a link to each record, and the call screen's route type + basis wording.
 */
import { describe, expect, it } from "vitest";
import type { QueueItem } from "../src/lib/api-types";
import { excludedSummary, queueEmptyState } from "../src/components/calls/queue";
import { NOW, followUp, queueItem, queueView } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

describe("queueEmptyState: one message, one next action", () => {
  it("a chip filter that hides pending calls offers Show all", () => {
    const q = queueView({ items: [queueItem({ facilityId: "a", bucket: "prospect" })] });
    expect(queueEmptyState({ queue: q, chip: "callbacks", campaignId: null })).toEqual({
      title: "No callbacks due",
      detail: null,
      action: { label: "Show all", showAll: true },
    });
  });

  it("an empty campaign reads differently from a cleared queue", () => {
    const empty = queueEmptyState({ queue: queueView(), chip: "all", campaignId: "c1", memberCount: 0 });
    expect(empty.title).toBe("This campaign has no facilities");
    expect(empty.action).toEqual({ label: "Add from Research", href: "/research" });

    const cleared = queueView(
      { items: [queueItem({ facilityId: "a", blockState: "done" })] },
      { futureCallbacks: [followUp()] },
    );
    const done = queueEmptyState({ queue: cleared, chip: "all", campaignId: "c1", memberCount: 3, formatCallback: () => "Thu 10:00 AM PT" });
    expect(done.title).toBe("Queue clear for this block");
    expect(done.detail).toBe("Next callback Thu 10:00 AM PT · Harbor Provisions (Fixture) — Emeryville site");
    expect(done.action).toBeNull();
  });

  it("facilities without a number point to the campaign members (or Research when unscoped)", () => {
    // The server's free-text emptyAction is not shown: the state comes from what it kept out (excluded).
    const needs = [1, 2, 3].map((i) => ({ facilityId: `f${i}`, facilityName: `F${i}`, nextAction: "Research the packaging lead" }));
    const q = queueView({ emptyAction: "3 facilities need a phone route — open Research" }, { needsContactRoute: needs });
    expect(queueEmptyState({ queue: q, chip: "all", campaignId: "c1", memberCount: 3 })).toEqual({
      title: "Nothing to call in this campaign",
      detail: "Not in the queue: 3 need a number",
      action: { label: "Open members", href: "/campaigns/c1?view=members" },
    });
    expect(queueEmptyState({ queue: q, chip: "all", campaignId: null })).toEqual({
      title: "Queue clear",
      detail: "Not in the queue: 3 need a number",
      action: { label: "Find facilities in Research", href: "/research" },
    });
  });

  it("a fresh workspace with no campaigns offers Find facilities in Research", () => {
    expect(queueEmptyState({ queue: queueView(), chip: "all", campaignId: null, campaignCount: 0 })).toEqual({
      title: "No campaigns yet",
      detail: null,
      action: { label: "Find facilities in Research", href: "/research" },
    });
    // Facilities the server kept out are explained instead.
    const held = queueEmptyState({ queue: queueView({}, { dnc: 1 }), chip: "all", campaignId: null, campaignCount: 0 });
    expect(held).toEqual({ title: "Queue clear", detail: "Not in the queue: 1 do not contact", action: { label: "Find facilities in Research", href: "/research" } });
  });

  it("a campaign whose members are all held out says why", () => {
    const q = queueView({}, { needsReview: [{ facilityId: "f1", facilityName: "A", reason: "r" }, { facilityId: "f2", facilityName: "B", reason: "r" }], dnc: 1 });
    const e = queueEmptyState({ queue: q, chip: "all", campaignId: "c1", memberCount: 3 });
    expect(e.title).toBe("Nothing to call in this campaign");
    expect(e.detail).toBe("Not in the queue: 2 need review · 1 do not contact");
    expect(excludedSummary(q.excluded)).toBe("2 need review · 1 do not contact");
  });
});

/* ------------------------------------------------------------------ */
/* QueuePanel markup                                                   */
/* ------------------------------------------------------------------ */

function renderQueue(props: Record<string, unknown>) {
  return tsxRenderer("src/components/calls/QueuePanel.tsx")("QueuePanel", {
    chip: "all",
    selectedId: null,
    busyId: null,
    autoScroll: false,
    showEmptyAction: false,
    hrefFor: (id: string) => `/calls?f=${id}`,
    onSelect: () => {},
    onSkip: () => {},
    onMove: () => {},
    ...props,
  });
}

describe("queue: facilities held for review", () => {
  const held = [
    { facilityId: "fac_dir", facilityName: "Best 30 Wholesale Bakeries in Oakland (sample)", reason: "Directory page title, not a named site." },
    { facilityId: "fac_map", facilityName: "Interactive Properties Map (sample)", reason: "Map page; no operator named." },
  ];
  const q = queueView({ items: [queueItem({ facilityId: "fac_ok" })], current: queueItem({ facilityId: "fac_ok" }) }, { needsReview: held });

  it("lists each held facility with a link to its record and the reason, after one explaining line", () => {
    const html = renderQueue({ queue: q });
    const t = text(html);
    expect(t).toContain("Needs review (2)");
    expect(t).toContain("Held out of new calls until someone confirms the site or identity. Due callbacks and referrals still appear above.");
    expect(html).toContain('href="/facilities/fac_dir"');
    expect(html).toContain('href="/facilities/fac_map"');
    expect(t).toContain("Directory page title, not a named site.");
    // Held facilities are not rows to call.
    expect(html).not.toContain('data-row="fac_dir"');
    expect(html).toContain('data-row="fac_ok"');
  });

  it("positive control: no review group when nothing is held", () => {
    const html = renderQueue({ queue: queueView({ items: [queueItem({ facilityId: "fac_ok" })] }) });
    expect(html).not.toContain('data-excluded="needs-review"');
    expect(text(html)).not.toContain("Needs review");
  });

  it("due callbacks and referrals keep the server's order at the top of the list", () => {
    const items: QueueItem[] = [
      queueItem({ facilityId: "cb", bucket: "due_callback", shortReason: "Callback · 10:00 AM PT" }),
      queueItem({ facilityId: "ref", bucket: "warm", shortReason: "Referral · ask for Dana" }),
      queueItem({ facilityId: "new", bucket: "prospect" }),
    ];
    const html = renderQueue({ queue: queueView({ items }, { needsReview: held }) });
    const order = ["cb", "ref", "new"].map((id) => html.indexOf(`data-row="${id}"`));
    expect(order.every((i) => i > -1)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html.indexOf('data-row="new"')).toBeLessThan(html.indexOf('data-excluded="needs-review"'));
  });
});

describe("queue: the empty state shows once", () => {
  const empty = queueEmptyState({ queue: queueView(), chip: "all", campaignId: "c1", memberCount: 0 });

  it("desktop: the queue column says Nothing to call; the brief column carries the message and action", () => {
    const t = text(renderQueue({ queue: queueView(), showEmptyAction: false, empty }));
    expect(t).toContain("Nothing to call");
    expect(t).not.toContain("This campaign has no facilities");
  });

  it("phone: the list shows the full message with its one action", () => {
    const html = renderQueue({ queue: queueView(), showEmptyAction: true, empty });
    expect(text(html)).toContain("This campaign has no facilities");
    expect(html).toMatch(/<a [^>]*href="\/research"[^>]*>Add from Research<\/a>/);
  });

  it("a filtered list offers Show all at every width", () => {
    const q = queueView({ items: [queueItem({ facilityId: "a" })] });
    const html = renderQueue({ queue: q, chip: "referrals", onShowAll: () => {}, empty: queueEmptyState({ queue: q, chip: "referrals", campaignId: null }) });
    expect(text(html)).toContain("No referrals waiting");
    expect(html).toMatch(/<button [^>]*>Show all<\/button>/);
  });
});

/* ------------------------------------------------------------------ */
/* Call screen wording                                                 */
/* ------------------------------------------------------------------ */

function renderBrief(over: Partial<QueueItem>) {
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
  });
}

describe("call screen: route, opener, prior note and outcome action", () => {
  it("labels the route type and its basis in shared words", () => {
    const t = text(renderBrief({}));
    expect(t).toContain("Facility switchboard");
    // A stored date of unknown kind is never shown as the publication date (it is often the retrieval date).
    expect(t).toContain("Published · Source date Nov 11, 2026");
    expect(t).not.toMatch(/Published Nov 11/);
    const base = queueItem().route!;
    expect(text(renderBrief({ route: { ...base, dates: "Dated Nov 11, 2026 · Retrieved Nov 18, 2026" } }))).toContain(
      "Published · Dated Nov 11, 2026 · Retrieved Nov 18, 2026",
    );
  });

  it("a company line says to ask for the site; a rep-entered route says Rep-confirmed", () => {
    const base = queueItem();
    const t = text(renderBrief({ route: { ...base.route!, routeType: "company_line", provenance: "manual" } }));
    expect(t).toContain("Company line");
    expect(t).toContain("Ask to be routed to the site.");
    expect(t).toContain("Rep-confirmed · Confirmed by rep Nov 11, 2026");
  });

  it("uses the shared territory label, never a bare question mark", () => {
    const t = text(renderBrief({ territoryStatus: "unverified" }));
    expect(t).toContain("Territory unverified");
    expect(t).not.toContain("Territory ?");
  });

  it("reads why → number → opener → prior note → Log outcome, in that order", () => {
    const html = renderBrief({ lastTouch: { at: NOW.toISOString(), outcome: "voicemail", notes: "Left a message for the plant manager", campaignName: null } });
    const t = text(html);
    const at = (s: string) => t.indexOf(s);
    const seq = [
      at("Roasting plant with a published office line."),
      at("(510) 763-1763"),
      at("Who oversees packaging at the Oakland plant?"),
      at("Left a message for the plant manager"),
      at("Log outcome"),
    ];
    expect(seq.every((i) => i > -1)).toBe(true);
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
  });

  it("shows no numeric lead score anywhere on the call screen or queue", () => {
    const html = renderBrief({}) + renderQueue({ queue: queueView({ items: [queueItem()] }) });
    expect(html).not.toMatch(/\bscore\b/i);
    expect(text(html)).not.toMatch(/\b\d{1,3}\s*\/\s*100\b/);
  });
});
