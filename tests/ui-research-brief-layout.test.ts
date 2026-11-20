/**
 * Company Brief in a real browser (spec §1, §2, §6.1; pilot pass docs/pilot/IMPLEMENTATION_PLAN.md decision 5, UB1–UB6,
 * UB9). Sizes: the pilot's 1366×768, 840×900 and 390×844, plus the earlier 390×844, 855×643 and 1440×900.
 * - Reference brief: the identity line (city + "Outside territory") and the primary Local matches control are in the
 *   first view at every size, and that control opens the derived search; "Contact the reference company" brings the
 *   reference site's route and opener into view below the sticky header.
 * - Evidence: one closed row per document, no quotation visible until a source opens, no Markdown or meta tags in the
 *   summaries; a claim attribution focuses its exact excerpt and the excerpt leads back to the claim, with the
 *   keyboard (and browser Back).
 * - Call prep surfaces are white; only the opener callout is pale peach (reference contact and local target).
 * DOM order = reading and keyboard order; 16 px body; no horizontal scroll even with every disclosure open. Runs
 * BriefView inside the real root layout (header included) in headless Chrome against canned API answers (TEST DATA
 * ONLY; no app server, no ./data, no network). Skipped when no Chrome/Edge is installed. Screenshots: UI_SHOTS_DIR.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  MARYS_KEY_UNKNOWN,
  MARYS_OPENER,
  PILOT_SIZES,
  SIZES,
  chrome,
  localTargetBrief,
  longReferenceBrief,
  noHorizontalScroll,
  openPage,
  readingOrderViolation,
  referenceSiteDetail,
  referenceWithPrep,
  shipPointDetail,
  startPages,
  unresolvedBrief,
  type Pages,
} from "./ui-brief-layout-fixtures";
import { facilityDetail } from "./ui-brief-render-fixtures";

const answer = ({ method, path: p }: { method: string; path: string }): unknown => {
  if (method !== "GET") return undefined;
  if (p === "/api/briefs/brf_long") return longReferenceBrief();
  if (p === "/api/briefs/brf_refprep") return referenceWithPrep();
  if (p === "/api/briefs/brf_local") return localTargetBrief();
  if (p === "/api/briefs/brf_ship") return unresolvedBrief();
  if (p === "/api/facilities/fac_ref") return referenceSiteDetail();
  if (p === "/api/facilities/fac_ship") return shipPointDetail();
  if (p === "/api/facilities/fac_x") return facilityDetail();
  if (p === "/api/settings/providers")
    return { search: { provider: "claude", configured: true, label: "Claude web search", model: null, lastSetupError: null }, apollo: { configured: false, missing: "APOLLO_API_KEY" }, geocoder: { provider: "none", configured: false }, sdrName: "Sam Rep (Fixture)", callbackNumber: null };
  if (p === "/api/campaigns") return [];
  return undefined;
};

const shotDir = process.env.UI_SHOTS_DIR;
const shot = async (page: Page, name: string, fullPage = false) => {
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `${name}.png`), fullPage });
};

/** Bottom (viewport px, page not scrolled) of an element, or null. */
const bottomOf = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    return el ? Math.round(el.getBoundingClientRect().bottom + window.scrollY) : null;
  }, sel);

const PEACH = "rgb(255, 243, 232)";
const WHITE = "rgb(255, 255, 255)";

let pages: Pages | null = null;

describe.skipIf(!chrome)("Company Brief in a real browser", () => {
  beforeAll(async () => {
    pages = await startPages(answer);
  }, 120000);
  afterAll(async () => {
    await pages?.close();
  });

  for (const [w, h] of [...PILOT_SIZES, ...SIZES.filter(([sw]) => sw !== 390)]) {
    it(`${w}×${h}: the identity line and the primary Local matches control are in the first view; the control opens the derived search`, async () => {
      const { page, errors } = await openPage(pages!, "/research/briefs/brf_long", w, h);
      await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
      const identity = page.locator('[data-field="identity-line"]');
      expect(await identity.innerText()).toBe("Reference site · Reno plant, Reno, NV · Outside territory");
      const primary = page.locator("#local-matches a.btn-primary");
      expect(await primary.count()).toBe(1);
      expect(await primary.innerText()).toBe("View 2 eligible · Harbor district (Fixture)");
      expect(await primary.getAttribute("href")).toBe("/research/searches/ss_snack");
      expect(await primary.getAttribute("aria-label")).toBe("View 2 eligible · Harbor district (Fixture) in Harbor snack & bakery plants (Fixture)");
      const idBottom = (await bottomOf(page, '[data-field="identity-line"]'))!;
      const primaryBottom = (await bottomOf(page, "#local-matches a.btn-primary"))!;
      console.log(`[brief ${w}x${h}] identityBottom=${idBottom} primaryBottom=${primaryBottom}`);
      expect(idBottom).toBeLessThanOrEqual(h);
      expect(primaryBottom).toBeLessThanOrEqual(h);
      // One filled button on the page.
      expect(await page.locator("main .btn-primary").count()).toBe(1);
      // The header link brings the reference site's route and opener below the sticky header.
      await page.getByRole("link", { name: "Contact the reference company" }).click();
      await page.waitForFunction(() => window.scrollY > 0 || document.documentElement.scrollHeight <= window.innerHeight);
      const after = await page.evaluate(() => {
        const header = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
        const sec = document.querySelector("#reference-contact")!.getBoundingClientRect();
        return { header, top: sec.top };
      });
      expect(after.top).toBeGreaterThanOrEqual(after.header - 1);
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await page.getByText(MARYS_OPENER).count()).toBe(1);
      expect(await page.getByText(MARYS_KEY_UNKNOWN).count()).toBe(1);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("16px");
      expect(await readingOrderViolation(page)).toBeNull();
      await shot(page, `brief-${w}x${h}`);
      expect(errors).toEqual([]);
      await page.context().close();
    });
  }

  it("evidence at 1366×768: one closed row per document, no quotation visible until a source opens, no raw Markdown or meta tags in summaries", async () => {
    const { page, errors } = await openPage(pages!, "/research/briefs/brf_long", 1366, 768);
    await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
    await page.locator("summary#sec-evidence").click();
    const rows = page.locator('section[aria-labelledby="sec-evidence"] [data-field="source-row"]');
    const n = await rows.count();
    // Filing, about page, menu-link page, FAQ (one shared row for two excerpts), trade article.
    expect(n).toBe(5);
    expect(await page.locator('section[aria-labelledby="sec-evidence"] [data-field="excerpt"]').evaluateAll((els) => els.filter((e) => (e as HTMLElement).checkVisibility()).length)).toBe(0);
    const summaries = await rows.locator(":scope > summary").allInnerTexts();
    expect(summaries).toHaveLength(n);    for (const s of summaries) {
      expect(s).not.toMatch(/\]\(|meta-og/);
      expect(s).toMatch(/· \d+ excerpts? ·/);
    }
    // The FAQ is undated; the shared filing supports address, type and the operator relationship.
    expect(summaries.join("\n")).toContain("FAQ page · ridge-crackers-and-baked-snacks-of-northern-nevada.fixture.example · Page date unknown · 2 excerpts");
    expect(summaries.join("\n")).toContain("State expansion filing (Fixture) · filing.fixture.example · Dated Aug 7, 2025 · 3 excerpts · Saved public record · Supports: Facility type, Address, Relationship");
    const height = await page.locator('section[aria-labelledby="sec-evidence"]').evaluate((el) => el.getBoundingClientRect().height);
    console.log(`[brief evidence 1366x768] rows=${n} height=${Math.round(height)}`);
    expect(height).toBeLessThan(900);
    // Opening a source shows its excerpts: a company-wide claim says so in words.
    await rows.filter({ hasText: "Improvements breed confidence" }).locator("summary").click();
    expect(await rows.filter({ hasText: "Improvements breed confidence" }).innerText()).toMatch(/Company-wide/);
    expect(errors).toEqual([]);
    await page.context().close();
  });

  it("keyboard: a claim attribution focuses its exact excerpt (source and Evidence opened), and the excerpt leads back to the claim; browser Back returns too", async () => {
    const { page, errors } = await openPage(pages!, "/research/briefs/brf_long", 1366, 768);
    await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
    const attr = page.locator('[data-prep="fact"] [data-field="claim-attribution"]');
    expect(await attr.innerText()).toBe("filing.fixture.example · 2025");
    expect(await attr.getAttribute("title")).toBe("State expansion filing (Fixture) · Published Aug 7, 2025 · Retrieved Nov 18, 2026");
    // Reach it with Tab only.
    let found = false;
    for (let i = 0; i < 60 && !found; i++) {
      await page.keyboard.press("Tab");
      found = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest('[data-prep="fact"]') != null && document.activeElement?.getAttribute("data-field") === "claim-attribution");
    }
    expect(found).toBe(true);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "ex-e_site");
    const state = await page.evaluate(() => ({
      hash: location.hash,
      evidenceOpen: (document.querySelector("summary#sec-evidence")!.parentElement as HTMLDetailsElement).open,
      sourceOpen: (document.getElementById("ex-e_site")!.closest("details[data-field='source-row']") as HTMLDetailsElement).open,
      focused: document.getElementById("ex-e_site")!.getAttribute("data-focused"),
      back: document.querySelector("#ex-e_site [data-field='back-to-claim']")?.textContent ?? null,
      inView: (() => {
        const r = document.getElementById("ex-e_site")!.getBoundingClientRect();
        return r.top >= 0 && r.top < window.innerHeight;
      })(),
    }));
    expect(state).toEqual({ hash: "#ex-e_site", evidenceOpen: true, sourceOpen: true, focused: "true", back: "Back to Production plant — crackers", inView: true });
    // Tab moves to the excerpt's way back; Enter returns focus to the claim's attribution.
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-field"))).toBe("back-to-claim");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "claim-2");
    expect(await page.evaluate(() => location.hash)).toBe("#claim-2");
    // Browser Back returns to the excerpt.
    await page.goBack();
    await page.waitForFunction(() => location.hash === "#ex-e_site" && document.activeElement?.id === "ex-e_site");
    expect(errors).toEqual([]);
    await page.context().close();
  });

  it("390: with every disclosure open the page still has no horizontal scroll and reading order holds", async () => {
    const { page, errors } = await openPage(pages!, "/research/briefs/brf_long", 390, 844);
    await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await readingOrderViolation(page)).toBeNull();
    const evidence = page.locator('section[aria-labelledby="sec-evidence"]');
    const grouped = await evidence.evaluate((el) => {
      const all = el.querySelector(":scope > div > details:last-of-type");
      const t = el.textContent ?? "";
      return all ? t.slice(0, t.indexOf(all.textContent ?? "")) : t;
    });
    expect(grouped.match(/We bake {1,2}crackers in Reno\./g)).toHaveLength(1);
    expect(grouped).toContain("Weak evidence");
    expect(grouped).toContain("Not used as support");
    await shot(page, "brief-390-open", true);
    expect(errors).toEqual([]);
    await page.context().close();
  });

  it("keyboard order: the header links, then Local matches, then the reference site's links, then the disclosures; a focused disclosure shows a 2 px ring", async () => {
    const { page } = await openPage(pages!, "/research/briefs/brf_long", 855, 643);
    await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
    const order: string[] = [];
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press("Tab");
      const name = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return "";
        return `${el.tagName.toLowerCase()}:${(el.innerText || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 40)}`;
      });
      order.push(name);
      if (name.startsWith("summary:Scripts")) break;
    }
    const at = (re: RegExp) => order.findIndex((n) => re.test(n));
    expect(at(/^a:Contact the reference company/)).toBeGreaterThan(-1);
    expect(at(/^a:Contact the reference company/)).toBeLessThan(at(/^a:How to read this brief/));
    expect(at(/^a:How to read this brief/)).toBeLessThan(at(/^a:View 2 eligible/));
    expect(at(/^a:View 2 eligible/)).toBeLessThan(at(/^a:2 need review/));
    expect(at(/^a:2 need review/)).toBeLessThan(at(/^a:Ridge Crackers \(Fixture\) — Reno plant/));
    expect(at(/^a:Ridge Crackers \(Fixture\) — Reno plant/)).toBeLessThan(at(/^summary:Scripts/));
    const ring = await page.evaluate(() => {
      const cs = getComputedStyle(document.activeElement!);
      return { style: cs.outlineStyle, width: cs.outlineWidth };
    });
    expect(ring).toEqual({ style: "solid", width: "2px" });
    await page.keyboard.press("Enter");
    expect(await page.locator("details:has(> summary#sec-say)").evaluate((d) => (d as HTMLDetailsElement).open)).toBe(true);
    await page.context().close();
  });

  it("call-prep surfaces are white; only the opener callout is pale peach (reference contact and local target)", async () => {
    for (const [url, wait] of [
      ["/research/briefs/brf_refprep", "(289) 555-0100"],
      ["/research/briefs/brf_local", "(510) 555-0142"],
    ] as const) {
      const { page, errors } = await openPage(pages!, url, 1366, 768);
      await page.locator('[data-field="call-prep"]').getByText(wait).waitFor();
      const bg = await page.evaluate(() => ({
        block: getComputedStyle(document.querySelector('[data-field="call-prep"]')!).backgroundColor,
        say: getComputedStyle(document.querySelector('[data-prep="say"]')!).backgroundColor,
        peach: [...document.querySelectorAll('[data-field="call-prep"] *')].filter((e) => getComputedStyle(e).backgroundColor === "rgb(255, 243, 232)").length,
      }));
      expect(bg).toEqual({ block: WHITE, say: PEACH, peach: 1 });
      expect(errors).toEqual([]);
      await page.context().close();
    }
  });

  it("local target (fixture only): call prep first; the number, routing instruction and routed question are in the first view at 1366×768", async () => {
    const { page, errors } = await openPage(pages!, "/research/briefs/brf_local", 1366, 768);
    await page.locator('[data-prep="number"]').waitFor();
    for (const sel of ['[data-prep="number"]', '[data-prep="route-line"]', '[data-prep="question"]']) expect((await bottomOf(page, sel))!).toBeLessThanOrEqual(768);
    expect(await page.locator('[data-prep="route-line"]').innerText()).toBe("Company line · Ask for the Alameda Point bakery, then the production or packing manager");
    // The stored question presupposing bagging is in no visible script (it is a research note in the closed Evidence).
    expect(await page.locator("main").innerText()).not.toMatch(/bagg/i);
    expect(await page.locator("main .btn-primary").count()).toBe(1);
    expect(await readingOrderViolation(page)).toBeNull();
    await shot(page, "brief-local-1366x768");
    expect(errors).toEqual([]);
    await page.context().close();
  });

  it("unresolved site: Verify first with the site question; Local matches lead and Verify the site is offered", async () => {
    for (const [w, h] of SIZES) {
      const { page, errors } = await openPage(pages!, "/research/briefs/brf_ship", w, h);
      await page.locator('[data-prep="route"]').getByText("(516) 555-0181").waitFor();
      const say = page.locator('[data-prep="say"]');
      expect(await say.locator("h3").innerText()).toBe("Verify first");
      expect(await say.innerText()).toContain("Does your team operate a site there, and who could confirm what work happens there?");
      expect(await say.innerText()).not.toMatch(/oversees packaging/);
      const actions = await page.locator("main [data-action]").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-action")}:${e.className}`));
      expect(actions[0]).toMatch(/^view-matches:.*btn-primary/);
      expect(actions.find((a) => a.startsWith("verify-site"))).toMatch(/^verify-site:btn$/);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await readingOrderViolation(page)).toBeNull();
      await shot(page, `brief-unresolved-${w}x${h}`);
      expect(errors).toEqual([]);
      await page.context().close();
    }
  });
});
