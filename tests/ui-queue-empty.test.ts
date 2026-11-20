/**
 * Calls: one empty state with one next action per situation (spec §5), the facilities held out of the queue for
 * review explained in one line with a link to each record, and the call screen's route type + basis wording.
 * Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md UC1, UC4): the Calls start for every state and its case order, and
 * the populated call screen's dial block (number, then the routing instruction), prior note before the opener.
 */
import { describe, expect, it } from "vitest";
import type { CallPrepView, QueueItem } from "../src/lib/api-types";
import { excludedSummary, queueEmptyState } from "../src/components/calls/queue";
import { callsStartModel, queueForScope, queueIsEntirelyEmpty } from "../src/components/calls/start";
import { NOW, callsStartView, campaignSummary, followUp, queueItem, queueView, startSource } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";
import { readText } from "./helpers/sourceText";

/** The attributes of the first <a> or <button> whose visible text is exactly `label` (any attribute order). */
const control = (html: string, label: string): string | null => {
  const re = /<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g;
  for (const m of html.matchAll(re)) {
    if (m[3].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim() === label) return m[2];
  }
  return null;
};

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
    // The routing instruction names the route type in the call-prep words (src/lib/callprep.ts).
    expect(t).toContain("Site switchboard · Ask for the packaging lead");
    // A stored date of unknown kind is never shown as the publication date (it is often the retrieval date).
    expect(t).toContain("Published · Source date Nov 11, 2026");
    expect(t).not.toMatch(/Published Nov 11/);
    const base = queueItem().route!;
    expect(text(renderBrief({ route: { ...base, dates: "Dated Nov 11, 2026 · Retrieved Nov 18, 2026" } }))).toContain(
      "Published · Dated Nov 11, 2026 · Retrieved Nov 18, 2026",
    );
  });

  it("a company line says to ask for the site, then the role; a rep-entered route says Rep-confirmed", () => {
    const base = queueItem();
    const t = text(renderBrief({ route: { ...base.route!, routeType: "company_line", provenance: "manual" } }));
    expect(t).toContain("Company line · Ask for the Oakland site, then the packaging lead");
    expect(t).toContain("Rep-confirmed · Confirmed by rep Nov 11, 2026");
    // The route's own label moved to Sources (no pill, no repeat in the dial block).
    expect(t).toContain("Number · Company line · Office");
  });

  it("uses the shared territory label, never a bare question mark", () => {
    const t = text(renderBrief({ territoryStatus: "unverified" }));
    expect(t).toContain("Territory unverified");
    expect(t).not.toContain("Territory ?");
  });

  it("reads why → number → routing → prior note → opener → Log outcome, in that order (K34)", () => {
    const html = renderBrief({ lastTouch: { at: NOW.toISOString(), outcome: "voicemail", notes: "Left a message for the plant manager", campaignName: null } });
    const t = text(html);
    const at = (s: string) => t.indexOf(s);
    const seq = [
      at("Roasting plant with a published office line."),
      at("(510) 763-1763"),
      at("Site switchboard · Ask for the packaging lead"),
      at("Left a message for the plant manager"),
      at("I'm trying to reach whoever oversees packing at the Oakland plant."),
      at("Log outcome"),
    ];
    expect(seq.every((i) => i > -1)).toBe(true);
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
  });

  it("a first call keeps No calls yet below the opener", () => {
    const t = text(renderBrief({}));
    expect(t.indexOf("No calls yet")).toBeGreaterThan(t.indexOf("Are you the right person?"));
  });

  it("shows no numeric lead score anywhere on the call screen or queue", () => {
    const html = renderBrief({}) + renderQueue({ queue: queueView({ items: [queueItem()] }) });
    expect(html).not.toMatch(/\bscore\b/i);
    expect(text(html)).not.toMatch(/\b\d{1,3}\s*\/\s*100\b/);
  });
});

/* ------------------------------------------------------------------ */
/* Populated Calls (UC4): dial block, call prep, banner                 */
/* ------------------------------------------------------------------ */

const PREP: CallPrepView = {
  siteVerified: true,
  whyThisSite: { text: "Baking and mixing documented here in 2022.", year: 2022, scope: "historical", evidenceIds: ["ev_1"], caveat: "Packing method unconfirmed" },
  route: { routeId: "rt_1", routeType: "company_line", phoneDisplay: "(510) 763-1763", telUri: "tel:+15107631763", dates: null, datedAt: "2021-03-01", timeZone: null, timeScope: null },
  askFor: { text: "the production or packing manager", kind: "role" },
  routeLine: "Company line · Ask for the production or packing manager",
  routingInstruction: "Company line · Ask for the Pier bakery, then the production or packing manager",
  opener: "Hi, this is Sam with Formic. I'm trying to reach whoever oversees packing at the Pier bakery. Are you the right person?",
  question: "How do finished loaves get packed for wholesale orders today?",
  questionCaveat: "Packing method unconfirmed",
  verifyQuestion: null,
  followUps: [],
  voicemail: null,
  caveats: ["Company line", "Number dated 2021"],
  restriction: null,
};

describe("populated Calls: the dial block groups number, route type and role (K30, K35)", () => {
  const prospect = (over: Partial<QueueItem> = {}) =>
    renderBrief({ callPrep: PREP, opener: PREP.opener!, route: { ...queueItem().route!, routeType: "company_line" }, ...over });

  it("the routing instruction sits directly under the number, before the basis line", () => {
    const html = prospect();
    const block = html.slice(html.indexOf('data-field="dial-block"'));
    const number = block.indexOf('data-prep="number"');
    const routeLine = block.indexOf('data-prep="route-line"');
    expect(number).toBeGreaterThan(-1);
    expect(routeLine).toBeGreaterThan(number);
    // Only the Call / Copy number buttons sit between the number and the routing line.
    // Only the Call / Copy number buttons sit between the number and the routing line's own <p>.
    const between = block.slice(number, routeLine);
    expect(between.match(/<p\b/g)).toHaveLength(1);
    expect(text(block)).toContain("Company line · Ask for the Pier bakery, then the production or packing manager");
    expect(text(block).indexOf("Published")).toBeGreaterThan(text(block).indexOf("then the production or packing manager"));
  });

  it("a prospect shows the supported fact with its year and the caveat in amber words, not the generic reason", () => {
    const html = prospect();
    const t = text(html);
    expect(t).toContain("Baking and mixing documented here in 2022.");
    expect(html).toMatch(/data-field="packing-caveat"[^>]*><span class="uncertain/);
    expect(t).not.toContain("Roasting plant with a published office line.");
    // The number's page is old: the age caveat is visible beside the basis line.
    expect(html).toContain('data-field="route-age"');
    expect(t).toContain("Number dated 2021");
  });

  it("the opener is the one peach callout, with the routed question on its own line", () => {
    const html = prospect();
    expect(html.match(/class="say /g)).toHaveLength(1);
    expect(html).toMatch(/data-prep="say"/);
    expect(text(html)).toContain("Once routed, ask: How do finished loaves get packed for wholesale orders today?");
  });

  it("a prospect with no phone route says it needs a number and who to ask for", () => {
    const html = renderBrief({ callPrep: { ...PREP, route: null, restriction: { kind: "needs_number", text: "Find a number for the Pier bakery" } }, route: null });
    expect(html).toContain('data-field="needs-number"');
    expect(text(html)).toContain("Needs a number");
    expect(text(html)).toContain("Find a number for the Pier bakery");
  });

  it("callbacks keep their personal routing (the contact), not the prospect call prep", () => {
    const t = text(renderBrief({ bucket: "due_callback", callPrep: PREP, contact: { id: "c", name: "Dana", title: "Fulfillment lead", targetRole: null } }));
    expect(t).toContain("Site switchboard · Ask for Dana, Fulfillment lead");
    expect(t).not.toContain("Baking and mixing documented here in 2022.");
  });

  it("the due banner reads when, then person + referrer, then the prior note (K32)", () => {
    const due = followUp({ status: "open", isDue: true, dueAt: "2026-11-18T18:00:00.000Z", referrer: "Maria", priorNotes: "Call after the morning bake", createdAt: "2026-11-16T18:00:00.000Z" });
    const html = renderBrief({ bucket: "due_callback", dueFollowUp: due, contact: { id: "c", name: "Dana", title: "Fulfillment lead", targetRole: null } });
    const banner = text(html.slice(html.lastIndexOf("<div", html.indexOf('data-field="callback-banner"')), html.lastIndexOf("<div", html.indexOf('data-field="dial-block"'))));
    expect(banner).toMatch(/^Callback due · /);
    expect(banner).toContain("Dana · Fulfillment lead · Referred by Maria on Nov 16");
    expect(banner.indexOf("Referred by Maria")).toBeLessThan(banner.indexOf("Call after the morning bake"));
    // The banner's note is not repeated in Last.
    const withLast = renderBrief({
      bucket: "due_callback",
      dueFollowUp: due,
      lastTouch: { at: "2026-11-16T18:00:00.000Z", outcome: "referral", notes: "Call after the morning bake", campaignName: null },
    });
    expect(text(withLast).match(/Call after the morning bake/g)).toHaveLength(1);
  });

  it("outcome controls sit after the hairline gap, separate from the opener (K31)", () => {
    const css = readText("src/components/calls/calls.module.css");
    const actions = css.slice(css.indexOf("\n.actions {"), css.indexOf("}", css.indexOf("\n.actions {")));
    expect(actions).toContain("margin-top: calc(var(--space-task) - 14px)");
    expect(actions).toContain("border-top: 1px solid var(--divider)");
    const context = css.slice(css.indexOf("\n.context {"), css.indexOf("}", css.indexOf("\n.context {")));
    expect(context).toContain("gap: 14px");
  });
});

/* ------------------------------------------------------------------ */
/* Calls start (UC1): one empty state, its action derived from data     */
/* ------------------------------------------------------------------ */

const renderStart = (model: unknown, extra: Record<string, unknown> = {}) =>
  tsxRenderer("src/components/calls/CallsStart.tsx")("CallsStart", { model, onShowAll: () => {}, ...extra });

const live = startSource();
const saved = startSource({
  searchId: "srch_saved",
  name: "Saved public records · bakeries",
  kind: "saved_records",
  provenance: "saved",
  executedAt: "2026-11-18T12:00:00.000Z",
  eligibleCount: 3,
  notInCampaignCount: 1,
  overlapCount: 1,
  // fac_b is also in the live list (fac_a, fac_b): the 1 overlap.
  facilityIds: ["fac_b", "fac_c", "fac_d"],
});

describe("Calls start: every state", () => {
  it("eligible research, no campaign: Build your first call list with one shortcut named after the stored search (K2, K4, K5)", () => {
    const start = callsStartView({ sources: [live, saved], distinctEligible: 4, state: "eligible_research" });
    const model = callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start })!;
    expect(model.state).toBe("eligible_research");
    expect(model.title).toBe("Build your first call list");
    expect(model.primary).toMatchObject({ label: "Review 2 eligible in Harbor snack & bakery plants", href: "/research/searches/srch_bakery?from=calls" });
    const html = renderStart(model);
    const t = text(html);
    expect(html.match(/data-empty-state=""/g)).toHaveLength(1);
    expect(html).toContain('data-state="eligible_research"');
    expect(html.match(/class="btn btn-primary"/g)).toHaveLength(1);
    const primary = control(html, "Review 2 eligible in Harbor snack & bakery plants");
    expect(primary).toContain('href="/research/searches/srch_bakery?from=calls"');
    expect(primary).toContain('data-action="calls-start-primary"');
    expect(primary).toContain('class="btn btn-primary"');
    expect(t).toContain("Live research · Nov 19, 2026");
    // The other list keeps its provenance and says how much it overlaps (never a summed count).
    expect(t).toContain("Other saved lists Saved public records · bakeries · Saved public record · Nov 18, 2026 · 3 eligible · 1 also in the list above");
    expect(html).toContain('data-field="calls-start-source" data-search-id="srch_saved"');
    expect(html).toMatch(/<a [^>]*href="\/research#find-similar"[^>]*>Find other plants<\/a>/);
    expect(t).not.toMatch(/\b5 eligible\b/);
  });

  it("prefers a list that is not yet in a campaign; the stored name is used verbatim", () => {
    const inCampaign = startSource({ searchId: "s1", name: "First list", notInCampaignCount: 0 });
    const fresh = startSource({ searchId: "s2", name: "A very long stored search name that is never shortened by any heuristic", notInCampaignCount: 2 });
    const model = callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView({ sources: [inCampaign, fresh] }) })!;
    expect(model.primary).toMatchObject({ label: "Review 2 eligible in A very long stored search name that is never shortened by any heuristic" });
  });

  it("a list below the primary says how many of its facilities the lists above already counted, whatever the response order (pilot finding 1)", () => {
    // Ranked first by the server but fully in a campaign; its overlap was charged to the list ranked below it.
    const snack = startSource({ searchId: "s_snack", name: "Harbor snack & bakery plants", eligibleCount: 2, notInCampaignCount: 0, overlapCount: 0, facilityIds: ["fac_t", "fac_f"] });
    const records = startSource({
      searchId: "s_records",
      name: "Saved harbor public records",
      kind: "saved_records",
      provenance: "saved",
      executedAt: "2026-11-18T12:00:00.000Z",
      eligibleCount: 5,
      notInCampaignCount: 3,
      overlapCount: 2,
      facilityIds: ["fac_t", "fac_f", "fac_1", "fac_2", "fac_3"],
    });
    const model = callsStartModel({
      queue: queueView(),
      scopeId: "cY",
      scopeName: "Empty campaign",
      memberCount: 0,
      campaigns: [],
      start: callsStartView({ sources: [snack, records], distinctEligible: 5, state: "eligible_research" }),
    })!;
    expect(model.primary).toMatchObject({ label: "Review 5 eligible in Saved harbor public records" });
    expect(model.primarySource).toMatchObject({ searchId: "s_records", overlapCount: 0 });
    expect(model.otherSources.map((s) => [s.searchId, s.overlapCount])).toEqual([["s_snack", 2]]);
    // The lines never add up to more than the distinct facilities.
    const shown = [model.primarySource!, ...model.otherSources];
    expect(shown.reduce((n, s) => n + s.eligibleCount - s.overlapCount, 0)).toBe(5);
    const t = text(renderStart(model));
    expect(t).toContain("Other saved lists Harbor snack & bakery plants · Live research · Nov 19, 2026 · 2 eligible · 2 also in the list above");
    // When the server's first list is the primary (as on the baseline, before anything is in a campaign), the display
    // order is the server's order and the counts are kept as sent.
    const ordered = callsStartModel({
      queue: queueView(),
      scopeId: null,
      campaigns: [],
      start: callsStartView({ sources: [{ ...records, overlapCount: 0 }, { ...snack, overlapCount: 2 }], distinctEligible: 5, state: "eligible_research" }),
    })!;
    expect(ordered.otherSources.map((s) => [s.searchId, s.overlapCount])).toEqual([["s_snack", 2]]);
  });

  it("an empty campaign: Add facilities to <campaign>, same shortcut (K8)", () => {
    const model = callsStartModel({ queue: queueView(), scopeId: "c1", scopeName: "Harbor snacks", memberCount: 0, campaigns: [campaignSummary()], start: callsStartView({ sources: [live] }) })!;
    expect(model.title).toBe("Add facilities to Harbor snacks");
    expect(model.state).toBe("eligible_research");
  });

  it("nothing eligible: review the held list, or edit a search that found nothing (K7)", () => {
    const held = startSource({ searchId: "s_held", name: "Protein plants", eligibleCount: 0, reviewCount: 3, facilityIds: [] });
    const m1 = callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView({ sources: [held] }) })!;
    expect(m1.state).toBe("no_eligible");
    expect(m1.title).toBe("No eligible facilities yet");
    expect(m1.primary).toMatchObject({ label: "Review 3 held in Protein plants", href: "/research/searches/s_held?from=calls#needs-review" });
    const zero = startSource({ searchId: "s_zero", name: "Fulfillment centers", eligibleCount: 0, reviewCount: 0, facilityIds: [] });
    const m2 = callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView({ sources: [zero] }) })!;
    expect(m2.primary).toMatchObject({ label: "Edit this search", href: "/research?edit=s_zero#find-similar" });
    expect(text(renderStart(m2))).toContain("Find other plants");
  });

  it("no research: a scoped search, the territory named as a value (K6, lead answer G2)", () => {
    const model = callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView() })!;
    expect(model.state).toBe("no_research");
    expect(model.title).toBe("No research yet · Harbor district");
    const html = renderStart(model);
    expect(html).toMatch(/<a [^>]*href="\/research#find-similar"[^>]*class="btn btn-primary"[^>]*>Find plants<\/a>|<a [^>]*class="btn btn-primary"[^>]*href="\/research#find-similar"[^>]*>Find plants<\/a>/);
    expect(html).toMatch(/<a [^>]*href="\/research#research-company"[^>]*>Research a company<\/a>/);
    expect(text(html)).not.toMatch(/in the Harbor/);
    const unnamed = callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView({ territory: null }) })!;
    expect(unnamed.title).toBe("No research yet");
  });

  it("callbacks due elsewhere: Resume the campaign with the most, All due callbacks when several (K11, lead answer G3)", () => {
    const start = callsStartView({ dueByCampaign: [{ id: "B", name: "Bakeries", count: 2 }, { id: "C", name: "Coffee", count: 1 }], sources: [live] });
    const model = callsStartModel({ queue: queueView(), scopeId: "c1", scopeName: "Harbor snacks", memberCount: 0, campaigns: [campaignSummary()], start })!;
    expect(model.state).toBe("callbacks_due");
    expect(model.primary).toMatchObject({ label: "Resume 2 callbacks due", href: "/campaigns/B", action: "resume-callbacks", campaignId: "B" });
    expect(model.secondary).toEqual([{ label: "All due callbacks", href: "/calls", action: "all-due-callbacks" }]);
    const html = renderStart(model);
    const resume = control(html, "Resume 2 callbacks due");
    expect(resume).toContain('href="/campaigns/B"');
    expect(resume).toContain('data-action="resume-callbacks"');
    expect(resume).toContain('data-campaign-id="B"');
    expect(html).toMatch(/<a [^>]*href="\/calls"[^>]*>All due callbacks<\/a>/);
    // The scoped campaign's own entry is ignored; one other campaign → no "All due callbacks".
    const own = callsStartView({ dueByCampaign: [{ id: "c1", name: "Harbor snacks", count: 5 }, { id: "B", name: "Bakeries", count: 1 }] });
    const m2 = callsStartModel({ queue: queueView(), scopeId: "c1", memberCount: 0, campaigns: [], start: own })!;
    expect(m2.primary).toMatchObject({ label: "Resume 1 callback due", href: "/campaigns/B" });
    expect(m2.secondary).toEqual([]);
    // Only the scoped campaign has due callbacks: not this case.
    const onlyOwn = callsStartView({ dueByCampaign: [{ id: "c1", name: "Harbor snacks", count: 5 }] });
    expect(callsStartModel({ queue: queueView(), scopeId: "c1", memberCount: 0, campaigns: [], start: onlyOwn })!.state).toBe("no_research");
  });

  it("case order: callbacks due beats a finished campaign and an empty filter", () => {
    const start = callsStartView({ dueByCampaign: [{ id: "B", name: "Bakeries", count: 2 }] });
    const worked = queueView({ items: [queueItem({ facilityId: "a", blockState: "done" })] });
    const others = [campaignSummary({ id: "D", name: "Dairies", callableCount: 4 })];
    expect(callsStartModel({ queue: worked, scopeId: "c1", memberCount: 3, campaigns: others, start })!.state).toBe("callbacks_due");
    // A chip filter that hides pending calls: callbacks due still lead, with Show all kept beside them.
    const filtered = queueView({ items: [queueItem({ facilityId: "a", bucket: "prospect", lastTouch: { at: NOW.toISOString(), outcome: "no_answer", notes: null, campaignName: null } })] });
    const m = callsStartModel({ queue: filtered, chip: "new", scopeId: "c1", memberCount: 3, campaigns: others, start })!;
    expect(m.state).toBe("callbacks_due");
    expect(m.secondary.map((l) => l.action)).toContain("show-all");
    // Without callbacks due elsewhere: finished → another campaign; filter → Show all.
    const none = callsStartView();
    expect(callsStartModel({ queue: worked, scopeId: "c1", memberCount: 3, campaigns: others, start: none })!.state).toBe("campaign_finished");
    expect(callsStartModel({ queue: filtered, chip: "new", scopeId: "c1", memberCount: 3, campaigns: others, start: none })).toMatchObject({
      state: "filter_empty",
      primary: { label: "Show all", showAll: true },
    });
    // Pending calls in view: no start at all.
    expect(callsStartModel({ queue: filtered, scopeId: "c1", memberCount: 3, campaigns: others, start: none })).toBeNull();
  });

  it("a worked-through campaign offers up to 3 other campaigns with something to call, keeping the queue's detail (K9)", () => {
    const worked = queueView({ items: [queueItem({ facilityId: "a", blockState: "done" })] });
    const campaigns = [
      campaignSummary({ id: "c1", name: "Harbor snacks", callableCount: 9 }),
      campaignSummary({ id: "A", name: "Alpha", callableCount: 1 }),
      campaignSummary({ id: "B", name: "Bravo", callableCount: 5 }),
      campaignSummary({ id: "C", name: "Charlie", callableCount: 3 }),
      campaignSummary({ id: "D", name: "Delta", callableCount: 2 }),
      campaignSummary({ id: "Z", name: "Zero", callableCount: 0 }),
      campaignSummary({ id: "X", name: "Archived", callableCount: 7, status: "archived" }),
    ];
    const model = callsStartModel({ queue: worked, scopeId: "c1", memberCount: 3, campaigns, start: callsStartView(), detail: "Next callback Thu 10:00 AM PT · Harbor Provisions" })!;
    expect(model.state).toBe("campaign_finished");
    expect(model.title).toBe("Queue clear for this block");
    expect(model.sentence).toBe("Next callback Thu 10:00 AM PT · Harbor Provisions");
    expect(model.campaignLinks.map((l) => l.label)).toEqual(["Bravo · 5 callable", "Charlie · 3 callable", "Delta · 2 callable"]);
    const html = renderStart(model);
    expect(text(html)).toContain("Call another campaign");
    expect(html.match(/class="btn btn-primary"/g)).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*href="\/campaigns\/B"[^>]*class="btn btn-primary"|<a [^>]*class="btn btn-primary"[^>]*href="\/campaigns\/B"/);
    // No other campaign with a callable member: Choose a campaign.
    const alone = callsStartModel({ queue: worked, scopeId: "c1", memberCount: 3, campaigns: [campaigns[0]], start: callsStartView() })!;
    expect(alone.primary).toMatchObject({ label: "Choose a campaign", href: "/campaigns" });
  });

  it("opening the start never adds or dials: every action is a plain link or Show all (K12)", () => {
    const models = [
      callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView({ sources: [live, saved] }) })!,
      callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView() })!,
      callsStartModel({ queue: queueView(), scopeId: "c1", memberCount: 0, campaigns: [], start: callsStartView({ dueByCampaign: [{ id: "B", name: "B", count: 1 }] }) })!,
    ];
    for (const m of models) {
      const html = renderStart(m);
      expect(html).not.toContain("<form");
      expect(html).not.toMatch(/href="\/api\//);
      expect(html).not.toMatch(/href="tel:/);
    }
  });

  it("a long stored name in the start actions wraps instead of scrolling the phone page sideways (QA finding 1)", () => {
    const longName = "Harbor snack and bakery plants with long stored name (fixture)".slice(0, 80);
    const model = callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: callsStartView({ sources: [startSource({ name: longName })] }) })!;
    const html = renderStart(model);
    expect(html).toContain('class="empty-page-actions"');
    expect(html).toMatch(/class="btn btn-primary"[^>]*data-action="calls-start-primary"/);
    const css = readText("src/components/calls/calls.module.css");
    const at = css.indexOf(".start :global(.empty-page-actions .btn)");
    expect(at).toBeGreaterThan(-1);
    const rule = css.slice(at, css.indexOf("}", at));
    expect(rule).toContain("white-space: normal");
    expect(rule).toContain("max-width: 100%");
    expect(rule).toContain("min-width: 0");
    expect(rule).toContain("overflow-wrap: anywhere");
  });

  it("the queue is entirely empty only with no items, nothing held out and no future callback (K1)", () => {
    expect(queueIsEntirelyEmpty(queueView())).toBe(true);
    expect(queueIsEntirelyEmpty(queueView({}, { dnc: 1 }))).toBe(false);
    expect(queueIsEntirelyEmpty(queueView({}, { futureCallbacks: [followUp()] }))).toBe(false);
    expect(queueIsEntirelyEmpty(queueView({ items: [queueItem({ blockState: "done" })] }))).toBe(false);
  });

  it("without the start view, the queue's own message shows as the page composition", () => {
    expect(callsStartModel({ queue: queueView(), scopeId: null, campaigns: [], start: null })).toBeNull();
    const empty = queueEmptyState({ queue: queueView(), chip: "all", campaignId: null, campaignCount: 0 });
    const html = tsxRenderer("src/components/calls/QueuePanel.tsx")("QueueEmptyState", { empty, page: true });
    expect(html).toMatch(/<section class="empty-page" data-empty-state="" data-state="queue"><h2[^>]*>No campaigns yet<\/h2>/);
    expect(html.match(/class="btn btn-primary"/g)).toHaveLength(1);
  });
});

describe("switching the campaign filter never shows the previous campaign's items (K38)", () => {
  const a = queueView({ scope: { campaignId: "A", campaignName: "Alpha" }, items: [queueItem({ facilityId: "fac_alpha" })] });
  const b = queueView({ scope: { campaignId: "B", campaignName: "Bravo" } });

  it("a queue loaded for one scope is not shown under another", () => {
    expect(queueForScope({ scopeId: "A", queue: a }, "A")).toBe(a);
    expect(queueForScope({ scopeId: "A", queue: a }, "B")).toBeNull();
    expect(queueForScope({ scopeId: null, queue: a }, null)).toBe(a);
    expect(queueForScope(null, "A")).toBeNull();
  });

  it("each campaign shows its own items, and the empty one its own empty state", () => {
    const listA = renderQueue({ queue: queueForScope({ scopeId: "A", queue: a }, "A") });
    expect(listA).toContain('data-row="fac_alpha"');
    const shownB = queueForScope({ scopeId: "B", queue: b }, "B")!;
    const model = callsStartModel({ queue: shownB, scopeId: "B", scopeName: "Bravo", memberCount: 0, campaigns: [campaignSummary({ id: "B", name: "Bravo" })], start: callsStartView({ sources: [live] }) })!;
    const htmlB = renderStart(model);
    expect(text(htmlB)).toContain("Add facilities to Bravo");
    expect(htmlB).not.toContain("fac_alpha");
  });
});
