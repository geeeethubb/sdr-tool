/**
 * Real-browser checks for layout, focus and copy that static rendering cannot see: the phone Calls flow
 * (list → brief → back keeps the selection and focus; toasts clear of the opener and of Save & next, one line wide),
 * the skip link, the campaign Calls / Members toggle focus ring, the member remove confirm, and the campaign /
 * handoff list copy. Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md QA4b, QA5, QA6): empty Calls / Campaigns from a
 * stubbed GET /api/calls/start, the handoff owner and metrics figures, keyboard-only selection -> campaign creation ->
 * cancel on a match list, retry after a failed create (500 then 201, same requestKey, one success note), and the
 * return trip from a facility record (filters, selection and scroll kept). Runs the actual client components in headless
 * Chrome against fixture API answers (tests/browser-harness.ts; invented names only); skipped when no Chrome/Edge is
 * installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright-core";
import type {
  AddPlanFacility,
  CampaignSummary,
  CampaignView,
  CreateCampaignRequest,
  CreateCampaignWithMembersResponse,
  FacilityCard,
  HandoffView,
  MetricsView,
  ProviderStatus,
  QueueItem,
  QueueView,
  SavedSearchView,
} from "../src/lib/api-types";
import { HANDOFF_FIELD_LABELS, type HandoffFields } from "../src/lib/types";
import { findChrome, startHarness, type ApiHandler, type Harness } from "./browser-harness";
import { queueItem } from "./ui-fixtures";
import {
  TERRITORY_SETTINGS,
  addPreview,
  callsStartView,
  handoff as handoffFixture,
  metrics as metricsFixture,
  planFacility,
  startSource,
} from "./ui-daily-workflow-fixtures";
import { BAYLINE, CACAO, COCOA, DIRECTORY, HEARTH, NO_PHONE, SAVED_ROW, search as searchFixture } from "./ui-research-matches-fixtures";

const NOW = new Date();
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86400000).toISOString();

const base = queueItem();
/**
 * The rep name comes from the shared queue fixture's opener (tests/ui-fixtures.ts, UI-CALLS), so the stubbed sdrName
 * and the opener check follow whatever invented name that fixture uses; no rep name is written here (rule 4).
 */
const OPENER_GREETING = /^Hi, this is [^.]+? with Formic/.exec(base.opener ?? "")?.[0] ?? "";
const FIXTURE_REP = OPENER_GREETING.replace(/^Hi, this is /, "").replace(/ with Formic$/, "");
if (!FIXTURE_REP) throw new Error("tests/ui-fixtures.ts queueItem().opener must start \"Hi, this is <name> with Formic\"");
const items: QueueItem[] = [
  queueItem({
    facilityId: "fac_a",
    facilityName: "Bayline Snack Works (Fixture) — Oakland site",
    operatorName: "Bayline Snack Works (Fixture)",
    route: { ...base.route!, phone: { ...base.route!.phone!, extension: "4410" } },
  }),
  ...Array.from({ length: 9 }, (_, i) =>
    queueItem({ facilityId: `fac_${i}`, facilityName: `Harbor Provisions ${i} — Emeryville site`, operatorName: `Harbor Provisions ${i}` }),
  ),
];
const queue: QueueView = {
  block: { id: "blk_1", campaignId: null, campaignName: null, startedAt: iso(0) },
  scope: { campaignId: null, campaignName: null },
  items,
  current: items[0],
  excluded: { futureCallbacks: [], needsContactRoute: [], closed: 0, dnc: 0, customers: [] },
  emptyAction: null,
  generatedAt: iso(0),
};

function card(id: string, name: string, operatorName: string): FacilityCard {
  return {
    id,
    name,
    operatorName,
    brandName: null,
    addressLine: null,
    city: "Oakland",
    state: "CA",
    zip: null,
    facilityType: "production_plant",
    territoryStatus: "inside",
    provenance: "saved",
    isDemo: false,
    crmStatus: "unknown",
    accountOwner: null,
    dnc: false,
    leadStatus: "new",
    bestPhone: base.route!.phone,
    callable: true,
  };
}
const summary = (id: string, name: string, lastActivityAt: string | null): CampaignSummary => ({
  id,
  name,
  description: null,
  status: "active",
  memberCount: 2,
  callableCount: 2,
  attemptCount: 3,
  lastActivityAt,
  createdAt: iso(90),
  updatedAt: iso(1),
});
const OLD = iso(48);
const summaries = [summary("c_old", "Old list", OLD), summary("c_new", "Fresh list", iso(0))];
const campaign: CampaignView = {
  ...summary("c1", "East Bay snacks", null),
  members: [
    { id: "m1", position: 1, facility: card("fac_m1", "Bayline Snack Works — Oakland site", "Bayline Snack Works"), addedFromSearch: null, addedAt: iso(2), lastTouch: null, openFollowUp: null },
    { id: "m2", position: 2, facility: card("fac_m2", "Harbor Provisions — Emeryville site", "Harbor Provisions"), addedFromSearch: null, addedAt: iso(2), lastTouch: null, openFollowUp: null },
  ],
};
function handoff(id: string, facilityName: string, accountName: string): HandoffView {
  const fields = Object.fromEntries(Object.keys(HANDOFF_FIELD_LABELS).map((k) => [k, ""])) as unknown as HandoffFields;
  return { id, activityId: `act_${id}`, facilityId: `fac_${id}`, facilityName, status: "draft", fields: { ...fields, accountName }, copyText: "", createdAt: iso(1), updatedAt: iso(1) };
}
const handoffs = [
  handoff("h1", "Harbor Provisions (Fixture) — Emeryville site", "Harbor Provisions (Fixture)"),
  handoff("h2", "Emeryville bakery", "Harbor Provisions"),
];

// A booked meeting with some fields left blank (sample data): the summary leads, blanks read "Not recorded".
const booked = handoffFixture("h9", "Harbor Provisions (Fixture) — Emeryville site", {
  accountName: "Harbor Provisions (Fixture)",
  contactName: "Dana Example",
  contactTitle: "Plant manager",
  meetingStart: "2026-11-24T14:00",
  meetingTimeZone: "America/Los_Angeles",
  automationInterest: "End-of-line case packing",
});
const providers: ProviderStatus = {
  search: { provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY" },
  apollo: { configured: false, missing: "APOLLO_API_KEY" },
  geocoder: { provider: "none", configured: false },
  sdrName: FIXTURE_REP,
  callbackNumber: null,
};
/** Switched per test: an empty workspace (no campaigns, no handoffs, no attempts) or one with data. */
const state: { empty: boolean; metrics: MetricsView } = { empty: false, metrics: metricsFixture() };

/* Pilot pass: the read-only Calls start view, a match list, the add preview and create-with-members. */
const START_SOURCE = startSource({ searchId: "ss_qa", name: "Harbor snack plants (QA fixture)", eligibleCount: 6, callableCount: 5, notInCampaignCount: 6 });
const startView = callsStartView({
  state: "eligible_research",
  sources: [START_SOURCE, startSource({ searchId: "ss_saved", name: "Saved harbor records (QA fixture)", kind: "saved_records", provenance: "saved", eligibleCount: 3, overlapCount: 1 })],
  distinctEligible: 8,
  distinctNotInCampaign: 8,
});
const QA_SEARCH: SavedSearchView = searchFixture({
  id: "ss_qa",
  name: "Harbor snack plants (QA fixture)",
  queryText: "Harbor snack plants packing into cartons",
  referenceOrgName: "Northwind Breads (sample)",
  territoryName: "Harbor district",
  resultCount: 7,
  eligibleCount: 6,
  reviewCount: 1,
  removedCount: 0,
  callableCount: 5,
  results: [BAYLINE, HEARTH, CACAO, COCOA, NO_PHONE, SAVED_ROW, DIRECTORY],
});
const emptyQueue: QueueView = { ...queue, items: [], current: null };
/** Create-with-members: each request body, and how many of the next requests answer 500. */
const create = { bodies: [] as CreateCampaignRequest[], failNext: 0, keys: new Map<string, CreateCampaignWithMembersResponse>() };

function previewFor(ids: string[]) {
  const facilities: AddPlanFacility[] = ids.map((id) => {
    const r = QA_SEARCH.results.find((x) => x.facility.id === id);
    return planFacility({ facilityId: id, canonicalId: id, name: r?.facility.name ?? id, outcome: r?.reviewStatus === "needs_review" ? "held" : "add" });
  });
  return addPreview(facilities, { suggestedName: QA_SEARCH.name, fromSearch: { id: QA_SEARCH.id, name: QA_SEARCH.name } });
}

function createWithMembers(body: CreateCampaignRequest): unknown {
  create.bodies.push(body);
  if (create.failNext > 0) {
    create.failNext--;
    return { status: 500, json: { error: "Server unavailable (test)" } };
  }
  const replay = create.keys.get(body.requestKey ?? "");
  if (replay) return { status: 200, json: { ...replay, created: false } };
  const plan = previewFor(body.facilityIds ?? []).newCampaign;
  const view: CampaignView = { ...summary(`c_qa${create.keys.size + 1}`, body.name, null), memberCount: plan.willAdd, members: [] };
  const res: CreateCampaignWithMembersResponse = { created: true, added: plan.willAdd, alreadyPresent: 0, held: [], mapped: [], plan: { ...plan, campaignId: view.id }, campaign: view };
  create.keys.set(body.requestKey ?? "", res);
  return { status: 201, json: res };
}

const api: ApiHandler = ({ method, path, search, body }) => {
  if (path === "/api/queue/block" && method === "POST") return state.empty ? emptyQueue : queue;
  if (path === "/api/queue") return state.empty ? emptyQueue : queue;
  if (path === "/api/calls/start") return startView;
  if (path === "/api/campaigns/add-preview") return previewFor((search.get("ids") ?? "").split(",").filter(Boolean));
  if (path === "/api/campaigns" && method === "POST") return createWithMembers(body as CreateCampaignRequest);
  if (path === "/api/searches/ss_qa") return QA_SEARCH;
  if (path === "/api/campaigns") return state.empty ? [] : summaries;
  if (path === "/api/campaigns/c1") return campaign;
  if (path === "/api/handoffs") return state.empty ? [] : handoffs;
  if (path === "/api/handoffs/h9") return method === "PATCH" ? { ...booked, status: "reviewed" } : booked;
  if (path === "/api/metrics") return state.metrics;
  if (path === "/api/settings/providers") return providers;
  if (path === "/api/settings/territory") return TERRITORY_SETTINGS;
  if (path === "/api/dial") return { ok: true };
  return undefined;
};

const chrome = findChrome();

describe.skipIf(!chrome)("client pages in a real browser", () => {
  let h: Harness;
  const contexts: BrowserContext[] = [];

  beforeAll(async () => {
    const started = await startHarness(api);
    if (!started) throw new Error("browser harness did not start");
    h = started;
  }, 90_000);

  afterAll(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await h?.close();
  });

  async function open(path: string, viewport: { width: number; height: number }): Promise<Page> {
    const ctx = await h.browser.newContext({ viewport, deviceScaleFactor: 1 });
    contexts.push(ctx);
    // Copy number always succeeds, so the toast text is predictable.
    await ctx.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => ({ writeText: async () => {} }) });
    });
    const page = await ctx.newPage();
    await page.goto(h.url + path);
    return page;
  }
  const phone = (path: string) => open(path, { width: 390, height: 844 });
  const desktop = (path: string) => open(path, { width: 1280, height: 800 });
  const active = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return {
        tag: el?.tagName ?? "",
        text: el?.textContent?.trim() ?? "",
        label: el?.getAttribute("aria-label") ?? "",
        row: el?.closest("[data-row]")?.getAttribute("data-row") ?? null,
      };
    });

  it("phone: opening a row focuses the brief; Back keeps the row selected and focused", async () => {
    const page = await phone("/calls");
    const list = page.getByRole("list", { name: "To call" });
    await list.waitFor();
    await list.locator('[data-row="fac_3"] a[data-qrow]').click();
    const heading = page.getByRole("region", { name: "Selected facility" }).getByRole("heading", { level: 2 });
    await heading.waitFor();
    expect(page.url()).toContain("f=fac_3");
    await expect.poll(() => active(page)).toMatchObject({ tag: "H2", text: "Harbor Provisions 3 — Emeryville site" });

    await page.getByRole("button", { name: "Queue", exact: true }).click();
    await list.waitFor();
    expect(page.url()).not.toContain("f=");
    await expect.poll(() => list.locator('[data-row="fac_3"] a[data-qrow]').getAttribute("aria-current")).toBe("true");
    await expect.poll(() => active(page)).toMatchObject({ tag: "A", row: "fac_3" });
  }, 60_000);

  it("phone: toasts are one line, clear of the opener, and above Save & next while the form is open", async () => {
    const page = await phone("/calls?f=fac_a");
    const opener = page.getByText(OPENER_GREETING).first();
    await opener.waitFor();
    const toast = page.getByRole("status").filter({ hasText: "Copied" });

    await page.getByRole("button", { name: "Copy number" }).click();
    await toast.waitFor();
    const t = (await toast.boundingBox())!;
    const o = (await opener.boundingBox())!;
    expect(await toast.innerText()).toBe("Copied (510) 763-1763 ext. 4410");
    // One line and wider than half the viewport (left: 50% used to cap it at 195px and wrap it).
    expect(t.height).toBeLessThan(48);
    expect(t.width).toBeGreaterThan(195);
    expect(t.x).toBeGreaterThanOrEqual(15.5);
    expect(t.x + t.width).toBeLessThanOrEqual(390 - 15.5);
    // Form closed: no Save & next bar to clear, so the toast sits under the header, not on the opener.
    expect(t.y).toBeLessThan(140);
    expect(t.y + t.height <= o.y || t.y >= o.y + o.height).toBe(true);
    // Taps go through to the Queue button underneath.
    expect(await toast.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
    await toast.waitFor({ state: "detached", timeout: 8000 });

    await page.getByRole("button", { name: "Log outcome" }).click();
    const save = page.getByRole("button", { name: "Save & next" });
    await save.waitFor();
    await page.getByRole("button", { name: "Copy number" }).click();
    await toast.waitFor();
    const t2 = (await toast.boundingBox())!;
    const bar = (await save.locator("..").boundingBox())!;
    expect(t2.y).toBeGreaterThan(844 / 2);
    expect(t2.y + t2.height <= bar.y || t2.y >= bar.y + bar.height).toBe(true);
  }, 60_000);

  it("the skip link is visible when it takes focus", async () => {
    const page = await desktop("/campaigns");
    await page.getByRole("heading", { name: "Campaigns", level: 1 }).waitFor();
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement;
      const r = a.getBoundingClientRect();
      return { text: a.textContent?.trim(), w: r.width, h: r.height, x: r.x, y: r.y };
    });
    expect(info.text).toBe("Skip to content");
    expect(info.w).toBeGreaterThan(60);
    expect(info.h).toBeGreaterThan(20);
    expect(info.x).toBeGreaterThanOrEqual(0);
    expect(info.y).toBeGreaterThanOrEqual(0);
  }, 60_000);

  it("campaign last activity never prints the same date twice", async () => {
    const page = await desktop("/campaigns");
    const cells = page.locator('td[data-label="Last activity"]');
    await cells.first().waitFor();
    const texts = (await cells.allInnerTexts()).map((s) => s.trim());
    expect(texts).toHaveLength(2);
    expect(texts[0]).not.toContain("·"); // 48 days old: the date alone
    expect(texts[1]).toMatch(/ · today$/);
    for (const s of texts) expect(s).not.toMatch(/^(.+) · \1$/);
  }, 60_000);

  it("handoff rows drop an account line that only repeats the facility name", async () => {
    const page = await desktop("/handoffs");
    const rows = page.locator("tbody tr");
    await rows.first().waitFor();
    expect((await rows.nth(0).locator("td").first().innerText()).trim()).toBe("Harbor Provisions (Fixture) — Emeryville site");
    expect(await rows.nth(1).locator("td").first().innerText()).toContain("Harbor Provisions");
  }, 60_000);

  it("campaign view toggle shows a focus ring inside its clipped edges", async () => {
    const page = await desktop("/campaigns/c1?view=members");
    const group = page.getByRole("group", { name: "Campaign view" });
    await group.getByRole("button", { name: /^Members/ }).waitFor();
    const ring = async () =>
      page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const cs = getComputedStyle(el);
        return {
          inToggle: !!el.closest('[aria-label="Campaign view"]'),
          text: el.textContent?.trim() ?? "",
          visible: el.matches(":focus-visible"),
          offset: cs.outlineOffset,
          color: cs.outlineColor,
          style: cs.outlineStyle,
        };
      });
    let r = await ring();
    for (let i = 0; i < 40 && !r.inToggle; i++) {
      await page.keyboard.press("Tab");
      r = await ring();
    }
    expect(r).toMatchObject({ inToggle: true, text: "Calls", visible: true, style: "solid", offset: "-4px" });
    await page.keyboard.press("Tab");
    r = await ring();
    // Members is pressed (charcoal fill): the inset ring turns white.
    expect(r).toMatchObject({ inToggle: true, visible: true, style: "solid", offset: "-4px", color: "rgb(255, 255, 255)" });
    expect(r.text.startsWith("Members")).toBe(true);
  }, 60_000);

  it("member remove confirm returns focus to the trash button on Keep and on timeout", async () => {
    const page = await desktop("/campaigns/c1?view=members");
    const trashName = "Remove Harbor Provisions — Emeryville site from campaign";
    const trash = page.getByRole("button", { name: trashName });
    await trash.waitFor();
    await trash.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => active(page)).toMatchObject({ tag: "BUTTON", text: "Remove" });
    await page.keyboard.press("Tab");
    expect(await active(page)).toMatchObject({ text: "Keep" });
    await page.keyboard.press("Enter");
    await expect.poll(() => active(page)).toMatchObject({ tag: "BUTTON", label: trashName });

    // Let the 6 s confirm window lapse with focus on Remove.
    await page.keyboard.press("Enter");
    await expect.poll(() => active(page)).toMatchObject({ text: "Remove" });
    await expect.poll(() => active(page), { timeout: 9000, interval: 250 }).toMatchObject({ tag: "BUTTON", label: trashName });
  }, 60_000);

  const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

  it("empty Campaigns: one way into Research (the Calls start shortcut), and an empty campaign is created inside its disclosure", async () => {
    state.empty = true;
    try {
      const page = await phone("/campaigns");
      await page.getByText("No campaigns yet").waitFor();
      const primary = page.getByRole("link", { name: "Review 6 eligible in Harbor snack plants (QA fixture)" });
      await primary.waitFor();
      expect(await primary.getAttribute("href")).toMatch(/^\/research\/searches\/ss_qa(\?from=calls)?$/);
      expect(await page.locator("[data-empty-state]").count()).toBe(1);
      const form = page.getByLabel("Campaign name");
      expect(await form.isVisible()).toBe(false); // behind "Create an empty campaign"
      await page.getByText("Create an empty campaign").click();
      expect(await form.isVisible()).toBe(true);
      expect(await page.getByRole("button", { name: "New campaign" }).isDisabled()).toBe(true);
      // A long stored search name in the primary must wrap, not push the page sideways at 390 px.
      expect(await noSideScroll(page)).toBe(true);
    } finally {
      state.empty = false;
    }
  }, 60_000);

  it("empty Handoffs: says what creates a handoff and links to Calls", async () => {
    state.empty = true;
    try {
      const page = await desktop("/handoffs");
      await page.getByText("No handoffs yet").waitFor();
      expect(await page.getByRole("link", { name: "Open Calls" }).getAttribute("href")).toBe("/calls");
      expect(await page.locator("main").innerText()).toContain("Meeting booked");
      expect(await page.locator("table").count()).toBe(0);
    } finally {
      state.empty = false;
    }
  }, 60_000);

  it("handoff detail leads with next commitment, contact, meeting and owner; a blank owner reads Unassigned", async () => {
    const page = await phone("/handoffs/h9");
    await page.getByRole("heading", { name: "Harbor Provisions (Fixture) — Emeryville site", level: 1 }).waitFor();
    const terms = await page.locator("dt[data-summary]").allInnerTexts();
    expect(terms).toEqual(["Next commitment", "Contact", "Meeting", "Owner"]);
    const values = (await page.locator("dt[data-summary] + dd").allInnerTexts()).map((s) => s.trim());
    // No agreed next step in this draft: the automation interest stands in, labeled as such.
    expect(values[0]).toBe("Interest: End-of-line case packing");
    expect(values[1]).toBe("Dana Example · Plant manager");
    expect(values[2]).toMatch(/Nov 24/);
    expect(values[3]).toBe("Unassigned · add the territory rep"); // no territory rep yet: never guessed
    for (const name of ["Save", "Mark reviewed", "Copy", "Download CSV"]) expect(await page.getByRole("button", { name, exact: true }).count()).toBe(1);
    // The summary sits above the editable fields.
    const sumY = (await page.locator("dt[data-summary]").first().boundingBox())!.y;
    const fieldY = (await page.getByLabel("Account name").boundingBox())!.y;
    expect(sumY).toBeLessThan(fieldY);
    expect(await noSideScroll(page)).toBe(true);
  }, 60_000);

  it("Pilot metrics: a fresh range leads with the three figures and says when data appears", async () => {
    state.metrics = metricsFixture();
    const page = await phone("/metrics");
    await page.locator('[data-figure="attempts"]').waitFor();
    expect(await page.locator("[data-figure] dt").allInnerTexts()).toEqual(["Completed attempts", "Reached a person", "Opened a next step"]);
    expect(await page.getByText("No completed attempts in this range.").isVisible()).toBe(true);
    expect(await page.getByRole("link", { name: "Open Calls" }).getAttribute("href")).toBe("/calls");
    // Two tables of zeroes stay folded away on a fresh pilot.
    expect(await page.locator("details", { hasText: "Detailed tables" }).evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
    expect(await page.getByRole("group", { name: "Date range" }).getByRole("button").allInnerTexts()).toEqual(["All time", "Today", "Last 7 days", "Last 30 days"]);
    expect(await noSideScroll(page)).toBe(true);
  }, 60_000);

  it("Pilot metrics with attempts: figures with plain-language denominators, dials kept apart, tables open", async () => {
    const r = (count: number, denominator: number) => ({ count, denominator, label: "of completed attempts" });
    state.metrics = metricsFixture({ completedAttempts: 3, reachedPerson: r(2, 3), openedNextStep: r(2, 3), dialsOpened: 4 });
    try {
      const page = await desktop("/metrics");
      await page.locator('[data-figure="attempts"] dd').waitFor();
      expect((await page.locator('[data-figure="attempts"] dd span').first().innerText()).trim()).toBe("3");
      expect(await page.locator('[data-figure="reached"] dd').innerText()).toMatch(/^2\s/);
      // Dials stay a quieter fourth figure beside the three, never counted as attempts.
      expect(await page.locator("[data-figure]").count()).toBe(3);
      expect((await page.locator('[data-quiet-figure="dials"] dd').innerText()).trim()).toMatch(/^4\b/);
      expect(await page.locator('[data-field="counting-definition"]').count()).toBe(1);
      expect(await page.getByText("How these are counted").count()).toBeGreaterThan(0);
      expect(await page.getByText("No completed attempts in this range.").count()).toBe(0);
      expect(await page.locator("details", { hasText: "Detailed tables" }).evaluate((d) => (d as HTMLDetailsElement).open)).toBe(true);
    } finally {
      state.metrics = metricsFixture();
    }
  }, 60_000);

  it("Settings: provider status, the four zones in a summary, edits and polygons only on demand", async () => {
    const page = await phone("/settings");
    await page.getByRole("heading", { name: "Providers", level: 2 }).waitFor();
    for (const h of ["Providers", "Territory", "CRM import"]) expect(await page.getByRole("heading", { name: h, level: 2 }).count()).toBe(1);
    await page.locator("tr[data-zone]").first().waitFor();
    expect(await page.locator("tr[data-zone]").count()).toBe(4);
    expect(await page.locator("main").innerText()).toMatch(/Setup needed/);
    // Polygon coordinates and the zone editor stay closed until asked for.
    const polygon = page.getByText("Advanced: polygon coordinates");
    expect(await polygon.isVisible().catch(() => false)).toBe(false);
    const edit = page.getByRole("button", { name: /^Edit Oakland–Alameda estuary$/ });
    expect(await edit.getAttribute("aria-expanded")).toBe("false");
    await edit.click();
    expect(await page.getByRole("button", { name: /^Close Oakland–Alameda estuary$/ }).getAttribute("aria-expanded")).toBe("true");
    await expect.poll(() => polygon.first().isVisible()).toBe(true);
    expect(await page.getByLabel("Workbook or CSV").count()).toBe(1);
    expect(await noSideScroll(page)).toBe(true);
  }, 60_000);

  /* ---------------- Pilot pass: empty Calls, keyboard-only campaign creation, interrupted work ---------------- */

  const focusInfo = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const cs = el ? getComputedStyle(el) : null;
      return {
        tag: el?.tagName ?? "",
        text: (el?.textContent ?? "").trim(),
        action: el?.getAttribute("data-action") ?? null,
        field: el?.getAttribute("data-field") ?? null,
        expanded: el?.getAttribute("aria-expanded") ?? null,
        haspopup: el?.getAttribute("aria-haspopup") ?? null,
        label: el?.getAttribute("aria-label") ?? null,
        // Visible focus: :focus-visible matches and something is drawn (an outline or a box-shadow ring).
        visible: !!el && el.matches(":focus-visible") && ((cs!.outlineStyle !== "none" && parseFloat(cs!.outlineWidth) > 0) || cs!.boxShadow !== "none"),
      };
    });
  const tabTo = async (page: Page, want: (f: Awaited<ReturnType<typeof focusInfo>>) => boolean, max = 120) => {
    for (let i = 0; i < max; i++) {
      await page.keyboard.press("Tab");
      const f = await focusInfo(page);
      if (want(f)) return f;
    }
    throw new Error("focus never reached the expected control");
  };
  const clearSearchState = (page: Page) => page.evaluate(() => sessionStorage.clear());
  const nonGet = () => h.calls.filter((c) => c.method !== "GET");

  it("empty Calls: one empty state, the named shortcut to the saved search, and nothing written", async () => {
    state.empty = true;
    const before = h.calls.length;
    try {
      const page = await desktop("/calls");
      const start = page.locator('[data-field="calls-start"]');
      await start.waitFor();
      expect(await page.locator("[data-empty-state]").count()).toBe(1);
      const primary = page.locator('[data-action="calls-start-primary"]');
      expect((await primary.innerText()).trim()).toMatch(/^Review \d+ eligible in .+/);
      expect((await primary.innerText()).trim()).toBe("Review 6 eligible in Harbor snack plants (QA fixture)");
      expect(await primary.getAttribute("href")).toBe("/research/searches/ss_qa?from=calls");
      // The other saved list is secondary, with its provenance in words.
      const other = page.locator('[data-field="calls-start-source"][data-search-id="ss_saved"]');
      expect(await other.count()).toBeGreaterThan(0);
      expect(await other.first().innerText()).toMatch(/Saved public record|Saved/);
      // One filled button, and no request other than reads (and the queue block the Calls screen always starts).
      expect(await page.locator("main .btn-primary, #main .btn-primary").count()).toBe(1);
      const writes = h.calls.slice(before).filter((c) => c.method !== "GET" && c.path !== "/api/queue/block");
      expect(writes).toEqual([]);
      expect(await noSideScroll(page)).toBe(true);
    } finally {
      state.empty = false;
    }
  }, 60_000);

  it("keyboard only: Space selects, the bar's toggle opens and closes, Add to campaign opens, Escape cancels, Enter creates", async () => {
    create.bodies.length = 0;
    const page = await desktop("/research/searches/ss_qa");
    await clearSearchState(page);
    await page.reload();
    const firstBox = page.getByRole("checkbox", { name: `Select ${HEARTH.facility.name}` });
    await firstBox.waitFor();
    // Space on a focused row checkbox selects it (focus arrives by Tab only).
    let f = await tabTo(page, (x) => x.label === `Select ${HEARTH.facility.name}`, 200);
    expect(f.visible).toBe(true);
    await page.keyboard.press("Space");
    expect(await firstBox.isChecked()).toBe(true);
    const bar = page.locator('[data-field="selection-bar"]');
    await bar.waitFor();
    expect((await bar.locator('[data-action="selection-toggle"]').innerText()).trim()).toBe("1 selected");

    // The selection toggle opens with Enter and closes with Escape, focus back on the toggle.
    f = await tabTo(page, (x) => x.action === "selection-toggle");
    expect(f.visible).toBe(true);
    await page.keyboard.press("Enter");
    await expect.poll(() => bar.locator('[data-field="selection-panel"]').isVisible()).toBe(true);
    await page.keyboard.press("Escape");
    await expect.poll(() => bar.locator('[data-field="selection-panel"]').isVisible()).toBe(false);
    expect(await focusInfo(page)).toMatchObject({ action: "selection-toggle" });

    // Tab to Add to campaign, Enter opens the dialog (name prefilled with the stored search name).
    f = await tabTo(page, (x) => x.haspopup === "dialog");
    expect(f.visible).toBe(true);
    expect(f.text).toMatch(/Add to campaign/);
    await page.keyboard.press("Enter");
    const dialog = page.locator('[data-field="campaign-dialog"]');
    await dialog.waitFor();
    const nameField = dialog.locator('[data-field="campaign-name"]');
    await expect.poll(() => nameField.inputValue()).toBe("Harbor snack plants (QA fixture)");
    expect((await dialog.locator('[data-action="create-campaign"]').innerText()).trim()).toBe("Create campaign with 1 facility");

    // Escape cancels: focus returns to the trigger and the selection is kept; nothing was posted.
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    f = await focusInfo(page);
    expect(f.haspopup).toBe("dialog");
    expect(f.visible).toBe(true);
    expect(await firstBox.isChecked()).toBe(true);
    expect(create.bodies).toHaveLength(0);

    // Reopen with Enter, Tab to the commit, Enter submits once; the result is announced (role=status).
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await expect.poll(() => nameField.inputValue()).toBe("Harbor snack plants (QA fixture)");
    f = await tabTo(page, (x) => x.action === "create-campaign", 10);
    expect(f.visible).toBe(true);
    await page.keyboard.press("Enter");
    const note = bar.getByRole("status").filter({ hasText: /Added 1 to Harbor snack plants \(QA fixture\)/ });
    await note.waitFor();
    expect(create.bodies).toHaveLength(1);
    expect(create.bodies[0]).toMatchObject({ name: "Harbor snack plants (QA fixture)", facilityIds: [HEARTH.facility.id], fromSearchId: "ss_qa" });
    expect(await bar.locator('[data-action="open-queue"]').getAttribute("href")).toMatch(/^\/campaigns\/c_qa\d+\?f=/);
  }, 90_000);

  it("interrupted: a failed create shows Retry; Retry resends the same requestKey and one success note shows", async () => {
    create.bodies.length = 0;
    create.failNext = 1;
    try {
      const page = await desktop("/research/searches/ss_qa");
      await clearSearchState(page);
      await page.reload();
      await page.getByRole("checkbox", { name: `Select ${CACAO.facility.name}` }).check();
      const bar = page.locator('[data-field="selection-bar"]');
      await bar.getByRole("button", { name: /Add to campaign/ }).click();
      const dialog = page.locator('[data-field="campaign-dialog"]');
      await dialog.waitFor();
      const commit = dialog.locator('[data-action="create-campaign"]');
      await expect.poll(() => commit.isEnabled()).toBe(true);
      await commit.click();
      const alert = dialog.getByRole("alert");
      await alert.waitFor();
      expect(await alert.innerText()).toMatch(/Campaign not created/);
      expect(create.bodies).toHaveLength(1);
      await alert.getByRole("button", { name: /Retry/ }).click();
      const note = bar.getByRole("status").filter({ hasText: /Added 1 to / });
      await note.waitFor();
      expect(create.bodies).toHaveLength(2);
      expect(create.bodies[1].requestKey).toBeTruthy();
      expect(create.bodies[1].requestKey).toBe(create.bodies[0].requestKey);
      expect(await bar.getByRole("status").filter({ hasText: /Added \d+ to / }).count()).toBe(1);
    } finally {
      create.failNext = 0;
    }
  }, 90_000);

  it("interrupted: back from a facility record keeps the filter and the selection, and marks the row opened", async () => {
    const page = await open("/research/searches/ss_qa", { width: 1280, height: 640 });
    await clearSearchState(page);
    await page.reload();
    await page.getByRole("checkbox", { name: `Select ${BAYLINE.facility.name}` }).check();
    await page.getByRole("checkbox", { name: `Select ${SAVED_ROW.facility.name}` }).check();
    const filter = page.getByRole("searchbox", { name: "Filter matches" }).or(page.getByLabel("Filter matches")).first();
    await filter.fill("Fixture");
    await expect.poll(() => page.locator('[data-action="selection-toggle"]').innerText()).toMatch(/^2 selected/);
    // Scroll so a later row is in view, then open its record by its name link.
    const target = page.getByRole("link", { name: SAVED_ROW.facility.name, exact: true }).first();
    await target.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 120));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await target.click();
    await page.getByRole("heading", { name: "Facility (test page)" }).waitFor();
    expect(page.url()).toContain(`/facilities/${SAVED_ROW.facility.id}`);
    await page.goBack();
    await page.getByRole("checkbox", { name: `Select ${BAYLINE.facility.name}` }).waitFor();
    await expect.poll(() => filter.inputValue()).toBe("Fixture");
    await expect.poll(() => page.locator('[data-action="selection-toggle"]').innerText()).toMatch(/^2 selected/);
    expect(await page.getByRole("checkbox", { name: `Select ${BAYLINE.facility.name}` }).isChecked()).toBe(true);
    expect(await page.getByRole("checkbox", { name: `Select ${SAVED_ROW.facility.name}` }).isChecked()).toBe(true);
    // The row the rep opened is marked "Last opened". The scroll position itself is checked against the real build
    // (scripts/acceptance/interrupted.mjs): this harness reloads the page on Back, so the browser's own restoration
    // runs before the list has loaded.
    const last = page.locator("li[data-last]");
    expect(await last.count()).toBe(1);
    expect(await last.locator('[data-field="last-opened"]').count()).toBe(1);
    expect(nonGet().filter((c) => c.path.startsWith("/api/searches"))).toEqual([]);
  }, 90_000);
});
