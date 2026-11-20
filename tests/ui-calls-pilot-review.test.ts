/**
 * Pilot review fixes, round 1 (UI-CALLS), each checked without a browser:
 *   #2 Calls shows the clock the shared call prep shows: a line with a clock of its own reads "Local time … ET" beside
 *      the number (as on the facility page and the brief); the site's clock ("Site time … PT") stays with the place
 *      only when the line has no clock of its own;
 *   #4 Settings › Providers at phone width: each row stays a grid (name; value | status; detail), never one run of text;
 *   #5 Pilot metrics at <=720: every lead number starts at the same x (two equal tracks, nothing sized by content);
 *   #8 Empty Calls, Campaigns, Handoffs and Metrics sit the same --space-task under the h1 (one composition).
 * Layout is resolved by tests/helpers/css-cascade.ts over the real stylesheets; markup comes from tsxRenderer.
 * No database, no ./data, no providers.
 */
import { describe, expect, it } from "vitest";
import type { CallPrepView, FollowUpView, ProviderStatus, QueueItem } from "@/lib/api-types";
import { defaultCallbackZone } from "@/components/calls/outcome";
import { computed, el, loadSheet, resolveVars, specificity, type El, type Sheet } from "./helpers/css-cascade";
import { metrics } from "./ui-daily-workflow-fixtures";
import { queueItem } from "./ui-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
/** textContent as the browser builds it: tags add no space (adjacent inline spans run together). */
const textContent = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const PHONE = 390;
const DESKTOP = 1366;

/* ------------------------------------------------------------------ */
/* #2 The route's own clock, as the shared call prep shows it          */
/* ------------------------------------------------------------------ */

const ET = /\d{1,2}:\d{2} [AP]M ET\b/;
const PT = /\d{1,2}:\d{2} [AP]M PT\b/;

function prepWith(route: Partial<NonNullable<CallPrepView["route"]>>): CallPrepView {
  return {
    siteVerified: true,
    whyThisSite: null,
    route: {
      routeId: "rt_direct",
      routeType: "direct_line",
      phoneDisplay: "(289) 555-0100",
      telUri: "tel:+12895550100",
      dates: "Published · Page date unknown · Retrieved Nov 18, 2026",
      datedAt: null,
      timeZone: "America/New_York",
      timeScope: "route",
      ...route,
    },
    askFor: { text: "the production or packing manager", kind: "role" },
    routeLine: "Direct line · Ask for the production or packing manager",
    routingInstruction: "Direct line · Ask for the production or packing manager",
    opener: "Hi, this is Sam Rep (Fixture) with Formic. I'm trying to reach whoever oversees packing at the Reno plant. Are you the right person?",
    question: null,
    questionCaveat: null,
    verifyQuestion: null,
    followUps: [],
    voicemail: null,
    caveats: [],
    restriction: null,
  };
}

/** Mary's Reno plant (invented numbers): a Pacific site whose direct line the call prep documents on Eastern time. */
function renoItem(over: Partial<QueueItem> = {}): QueueItem {
  const base = queueItem();
  return queueItem({
    facilityId: "fac_reno",
    facilityName: "Sierra Pantry Foods (Fixture) — Reno plant",
    operatorName: "Sierra Pantry Foods (Fixture)",
    city: "Reno",
    state: "NV",
    timezone: "America/Los_Angeles",
    territoryStatus: "outside",
    route: {
      ...base.route!,
      routeId: "rt_direct",
      routeType: "direct_line",
      label: "Direct line",
      phone: { ...base.route!.phone!, id: "ph_direct", e164: "+12895550100", display: "(289) 555-0100", kind: "direct" },
      telUri: "tel:+12895550100",
    },
    callPrep: prepWith({}),
    ...over,
  });
}

function renderBrief(item: QueueItem) {
  return tsxRenderer("src/components/calls/FacilityBriefPanel.tsx")("FacilityBriefPanel", {
    item,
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

/** The text of the element carrying `data-field="<field>"` (a span: up to its matching close). */
function fieldText(html: string, field: string): string | null {
  const at = html.indexOf(`data-field="${field}"`);
  if (at < 0) return null;
  const start = html.lastIndexOf("<", at);
  const tag = /^<(\w+)/.exec(html.slice(start))![1];
  let depth = 0;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  re.lastIndex = start;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return text(html.slice(start, m.index + m[0].length));
  }
  return null;
}

describe("#2 Calls shows the route's own clock, as the call prep does (K35, decision 6)", () => {
  it("Reno plant, Eastern direct line: Local time … ET beside the number, no Pacific site clock", () => {
    const html = renderBrief(renoItem());
    const local = fieldText(html, "local-time");
    expect(local).toMatch(/^Local time /);
    expect(local).toMatch(ET);
    // It sits with the number, inside the dial block, before the routing instruction.
    const dial = html.indexOf('data-field="dial-block"');
    const at = html.indexOf('data-field="local-time"');
    expect(at).toBeGreaterThan(html.indexOf('data-prep="number"'));
    expect(at).toBeGreaterThan(dial);
    expect(at).toBeLessThan(html.indexOf('data-prep="route-line"'));
    // The plant's Pacific clock is not offered as the time to call.
    expect(html).not.toContain('data-field="site-time"');
    expect(text(html)).not.toMatch(/Site time/);
    expect(text(html)).not.toMatch(PT);
  });

  it("shows the same label and zone as the shared call-prep block on the facility page and the brief", () => {
    const item = renoItem();
    const facilityPage = tsxRenderer("src/components/facility/CallPrepBlock.tsx")("CallPrepBlock", { prep: item.callPrep });
    const there = fieldText(facilityPage, "local-time")!;
    const here = fieldText(renderBrief(item), "local-time")!;
    const labelAndZone = (s: string) => s.replace(/\d{1,2}:\d{2} [AP]M/, "<time>");
    expect(labelAndZone(here)).toBe(labelAndZone(there));
    expect(labelAndZone(here)).toBe("Local time <time> ET");
  });

  it("a line with only the site's clock keeps Site time … PT with the place, and no Local time", () => {
    const base = queueItem();
    const html = renderBrief(
      queueItem({
        route: { ...base.route!, routeType: "company_line" },
        callPrep: prepWith({ routeId: base.route!.routeId, routeType: "company_line", timeZone: "America/Los_Angeles", timeScope: "site" }),
      }),
    );
    expect(fieldText(html, "site-time")).toMatch(/^Site time /);
    expect(fieldText(html, "site-time")).toMatch(PT);
    expect(html.indexOf('data-field="site-time"')).toBeLessThan(html.indexOf('data-field="dial-block"'));
    expect(html).not.toContain('data-field="local-time"');
    expect(text(html)).not.toMatch(/Local time/);
  });

  it("the site's own switchboard rings at the site: Local time … PT beside the number, as on the facility page", () => {
    const html = renderBrief(queueItem());
    expect(fieldText(html, "local-time")).toMatch(/^Local time /);
    expect(fieldText(html, "local-time")).toMatch(PT);
    expect(html).not.toContain('data-field="site-time"');
  });

  it("a callback whose line documents Eastern time shows that clock, the zone its callback defaults to", () => {
    const base = queueItem();
    const due: FollowUpView = {
      id: "fu_1",
      facilityId: "fac_1",
      facilityName: base.facilityName,
      contactId: null,
      contactLabel: "Dana — Plant manager",
      kind: "callback",
      dueAt: "2026-11-20T15:00:00.000Z",
      dueTimezone: "America/New_York",
      dueLocal: "2026-11-20T10:00",
      windowNote: null,
      owner: "Sam Rep (Fixture)",
      action: "Call back Dana",
      status: "open",
      attempts: 0,
      isDue: true,
      priorNotes: null,
      referrer: null,
      createdAt: "2026-11-18T17:00:00.000Z",
    };
    const item = queueItem({
      bucket: "due_callback",
      dueFollowUp: due,
      route: { ...base.route!, routeType: "direct_line", label: "Preferred phone in the filing (signature block: Cambridge, ON — Eastern time)" },
      callPrep: null,
    });
    expect(defaultCallbackZone(item)).toBe("America/New_York");
    const html = renderBrief(item);
    expect(fieldText(html, "local-time")).toMatch(ET);
    expect(html).not.toContain('data-field="site-time"');
  });

  it("a call prep for another route never lends its clock to the number on screen", () => {
    const base = queueItem();
    const html = renderBrief(
      queueItem({
        route: { ...base.route!, routeType: "company_line", label: "Office" },
        callPrep: prepWith({ routeId: "rt_other", timeZone: "America/New_York", timeScope: "route" }),
      }),
    );
    expect(fieldText(html, "site-time")).toMatch(PT);
    expect(html).not.toContain('data-field="local-time"');
  });

  it("with no callable number the site clock stays in the header", () => {
    const html = renderBrief(renoItem({ route: { ...renoItem().route!, phone: null, telUri: null } }));
    expect(fieldText(html, "site-time")).toMatch(PT);
    expect(html).not.toContain('data-field="local-time"');
  });
});

/* ------------------------------------------------------------------ */
/* #4 Settings › Providers at phone width                              */
/* ------------------------------------------------------------------ */

const GLOBALS = loadSheet("src/app/globals.css");

function providerStatus(): ProviderStatus {
  return {
    search: { provider: "claude", configured: true, label: "Claude web search", model: "claude-opus-5-5", lastSetupError: null },
    apollo: { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: { provider: "none", configured: false },
    sdrName: "Sam Rep (Fixture)",
    callbackNumber: null,
  };
}

describe("#4 Settings › Providers: name, value and status stay apart at phone width", () => {
  const SETTINGS = loadSheet("src/components/settings/settings.module.css", { module: "settings" });
  const list = el("ul", ["grid-list", "settings__providers"], el("section", ["settings__section"], el("main", ["app-main"])));
  const row = el("li", ["grid-row", "settings__provider"], list);
  const cell = (cls: string, tag = "span") => el(tag, [cls], row);

  it("each row stays a grid at 390, whichever stylesheet loads first", () => {
    for (const sheets of [
      [GLOBALS, SETTINGS],
      [SETTINGS, GLOBALS],
    ]) {
      expect(computed(sheets, row, "display", PHONE)?.value).toBe("grid");
      expect(computed(sheets, row, "grid-template-columns", PHONE)?.value).toBe("minmax(0, 1fr) auto");
      // Name on its own line, the value with its status at the end, then the detail.
      expect(computed(sheets, cell("settings__providerName"), "grid-column", PHONE)?.value).toBe("1 / -1");
      expect(computed(sheets, cell("settings__providerDetail", "div"), "grid-column", PHONE)?.value).toBe("1 / -1");
      expect(computed(sheets, cell("settings__providerState"), "justify-self", PHONE)?.value).toBe("end");
    }
    // The module rule wins on specificity, not on load order.
    const winner = computed([SETTINGS, GLOBALS], row, "display", PHONE)!.rule;
    expect(winner.sheet).toContain("settings.module.css");
    expect(specificity(winner.selector)).toEqual([0, 2, 2]);
  });

  it("keeps the shared .grid-list tracks on wider screens", () => {
    expect(computed([GLOBALS, SETTINGS], row, "display", DESKTOP)?.value).toBe("grid");
    expect(computed([GLOBALS, SETTINGS], row, "grid-template-columns", DESKTOP)?.value).toBe("subgrid");
    expect(computed([GLOBALS, SETTINGS], list, "display", DESKTOP)?.value).toBe("grid");
  });

  it("the row's text keeps a space between name, value and status (never 'Live researchClaude …')", () => {
    const html = tsxRenderer("src/components/settings/ProvidersPanel.tsx")("ProvidersList", { status: providerStatus() });
    const rowText = (key: string) => {
      const start = html.indexOf(`data-provider="${key}"`);
      return textContent(html.slice(start, html.indexOf("</li>", start)).replace(/^[^>]*>/, ""));
    };
    expect(rowText("research")).toMatch(/^Live research Claude web search · claude-opus-5-5 Configured/);
    expect(rowText("apollo")).toMatch(/^Contact lookup \(optional\) Apollo — add APOLLO_API_KEY Optional/);
    expect(rowText("geocoder")).toMatch(/^Territory geocoding \(optional\) Off Optional/);
  });
});

/* ------------------------------------------------------------------ */
/* #5 Pilot metrics: aligned numbers at <=720                          */
/* ------------------------------------------------------------------ */

describe("#5 Pilot metrics at <=720: the lead numbers line up", () => {
  const METRICS = loadSheet("src/components/calls/metrics.module.css", { module: "metrics" });
  const sheets = [GLOBALS, METRICS];
  const dl = el("dl", ["metrics__figures"], el("section", [], el("div", ["stack-task"], el("main", ["app-main"]))));
  const figure = el("div", ["metrics__figure"], dl);
  const quiet = el("div", ["metrics__figure", "metrics__quiet"], dl);

  it("every figure is a label | number row on the same two content-independent tracks", () => {
    for (const f of [figure, quiet]) {
      expect(computed(sheets, f, "display", PHONE)?.value).toBe("grid");
      const tracks = computed(sheets, f, "grid-template-columns", PHONE)!.value;
      expect(tracks).toBe("minmax(0, 1fr) minmax(0, 1fr)");
      // Nothing sized by its content, nothing wrapping or spreading by content width.
      expect(tracks).not.toMatch(/auto|content|fit-content/);
      expect(computed(sheets, f, "flex-wrap", PHONE)).toBeNull();
      expect(computed(sheets, f, "justify-content", PHONE)).toBeNull();
    }
    // One figure per row, so each row's two tracks are the same width on every figure.
    expect(computed(sheets, dl, "grid-template-columns", PHONE)?.value).toBe("minmax(0, 1fr)");
  });

  it("each figure is exactly a label then its number (dd starts with the number), whatever the sub-line", () => {
    const r = (count: number, denominator: number) => ({ count, denominator, label: "of completed attempts" });
    const html = tsxRenderer("src/components/calls/PilotMetrics.tsx")("MetricsBody", {
      data: metrics({ completedAttempts: 40, reachedPerson: r(12, 40), openedNextStep: r(5, 40), dialsOpened: 55 }),
    });
    const dlHtml = html.slice(html.indexOf("<dl"), html.indexOf("</dl>"));
    const figures = dlHtml.split(/<div class="[^"]*" data-(?:quiet-)?figure="/).slice(1);
    expect(figures).toHaveLength(4);
    for (const f of figures) {
      // Two grid items per figure: <dt> then <dd>, the number first inside the dd.
      const children = f.replace(/^[^>]*>/, "").match(/<(dt|dd)\b/g);
      expect(children).toEqual(["<dt", "<dd"]);
      expect(f.slice(f.indexOf("<dd>"))).toMatch(/^<dd><span class="[^"]*figureNum[^"]*">\d+<\/span>/);
    }
  });

  it("wider screens keep the one hairline row", () => {
    expect(computed(sheets, dl, "grid-template-columns", DESKTOP)?.value).toBe("repeat(3, minmax(0, 1fr)) minmax(0, 0.8fr)");
    expect(computed(sheets, figure, "display", DESKTOP)?.value).toBe("flex");
    expect(computed(sheets, figure, "flex-direction", DESKTOP)?.value).toBe("column");
  });
});

/* ------------------------------------------------------------------ */
/* #8 One empty-state composition under the h1                         */
/* ------------------------------------------------------------------ */

describe("#8 empty Calls, Campaigns, Handoffs and Metrics sit the same distance under the h1", () => {
  const CALLS = loadSheet("src/components/calls/calls.module.css", { module: "calls" });
  const CAMPAIGNS = loadSheet("src/components/campaigns/campaigns.module.css", { module: "campaigns" });
  const HANDOFF = loadSheet("src/components/handoff/handoff.module.css", { module: "handoff" });
  const METRICS = loadSheet("src/components/calls/metrics.module.css", { module: "metrics" });
  const sheets: Sheet[] = [GLOBALS, CALLS, CAMPAIGNS, HANDOFF, METRICS];
  const empty = (parent: El) => el("section", ["empty-page"], parent);
  const main = () => el("main", ["app-main"]);

  // The h1's block and the empty state as each page renders them (CallWorkbench EntirelyEmpty, CampaignList
  // CampaignsEmpty, HandoffList HandoffsEmpty, PilotMetrics MetricsBody).
  const callsMain = main();
  const callsWb = el("div", ["calls__wb"], callsMain);
  const pages = {
    calls: { head: el("div", ["calls__head"], callsWb), empty: empty(el("div", ["calls__start"], callsWb)) },
    campaigns: (() => {
      const m = main();
      return { head: el("div", ["campaigns__head"], m), empty: empty(el("div", ["calls__start"], el("div", ["campaigns__emptyBlock"], m))) };
    })(),
    handoffs: (() => {
      const m = main();
      return { head: el("div", ["handoff__head"], m), empty: empty(m) };
    })(),
  };
  const px = (v: string, width: number) => {
    const r = resolveVars(sheets, v, width).trim();
    const m = /^(-?[\d.]+)px$/.exec(r);
    if (!m) throw new Error(`not a px length: ${v} → ${r}`);
    return Number(m[1]);
  };

  for (const width of [DESKTOP, 840, PHONE]) {
    it(`uses the shared --space-task offset on every page at ${width}px`, () => {
      const task = px("var(--space-task)", width);
      for (const [name, p] of Object.entries(pages)) {
        expect(computed(sheets, p.empty, "margin-top", width)?.value, name).toBe("var(--space-task)");
      }
      const metricsEmpty = empty(el("div", ["stack-task"], main()));
      expect(computed(sheets, metricsEmpty, "margin-top", width)?.value).toBe("var(--space-task)");
      // The page is block flow: the head's bottom margin and the empty state's top margin collapse to the larger one,
      // so the gap under the title is the same on all three tabs.
      const gaps = Object.fromEntries(
        Object.entries(pages).map(([name, p]) => [name, Math.max(px(computed(sheets, p.head, "margin-bottom", width)!.value, width), px(computed(sheets, p.empty, "margin-top", width)!.value, width))]),
      );
      expect(gaps).toEqual({ calls: task, campaigns: task, handoffs: task });
    });
  }

  it("inside a column the start keeps its tighter offsets (brief column flush, phone queue panel 12px)", () => {
    const grid = el("div", ["calls__grid"], el("div", ["calls__wb"], main()));
    const briefStart = empty(el("div", ["calls__start"], el("div", ["calls__briefStart"], el("section", ["calls__briefCol"], grid))));
    const queueStart = empty(el("div", ["calls__start"], el("div", ["calls__qempty"], el("section", ["calls__queueCol"], grid))));
    for (const width of [DESKTOP, PHONE]) {
      expect(computed(sheets, briefStart, "margin-top", width)?.value).toBe("0");
      expect(computed(sheets, queueStart, "margin-top", width)?.value).toBe("var(--space-md)");
    }
  });
});
