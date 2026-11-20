/**
 * Company Brief in a real browser at 390×844, 855×643 and 1440×900 (spec §1, §2 and §6.1): the first view shows the
 * site and the most important unknown, and the route and the opener or a labeled shortcut that brings them into view
 * below the sticky header; DOM order = reading and keyboard order; 16 px body; no horizontal scroll even with every
 * disclosure open; visible focus on a disclosure; evidence grouped by source. Runs BriefView inside the real root
 * layout (header included) in headless Chrome against canned API answers (TEST DATA ONLY; no app server, no ./data,
 * no network). Skipped when no Chrome/Edge is installed. Optional screenshots: set UI_SHOTS_DIR=<dir>.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  MARYS_KEY_UNKNOWN,
  MARYS_OPENER,
  SIZES,
  chrome,
  longReferenceBrief,
  noHorizontalScroll,
  openPage,
  readingOrderViolation,
  referenceSiteDetail,
  shipPointDetail,
  startPages,
  unresolvedBrief,
  type Pages,
} from "./ui-brief-layout-fixtures";

const answer = ({ method, path: p }: { method: string; path: string }): unknown => {
  if (method !== "GET") return undefined;
  if (p === "/api/briefs/brf_long") return longReferenceBrief();
  if (p === "/api/briefs/brf_ship") return unresolvedBrief();
  if (p === "/api/facilities/fac_ref") return referenceSiteDetail();
  if (p === "/api/facilities/fac_ship") return shipPointDetail();
  if (p === "/api/settings/providers")
    return { search: { provider: "claude", configured: true, label: "Claude web search", model: null, lastSetupError: null }, apollo: { configured: false, missing: "APOLLO_API_KEY" }, geocoder: { provider: "none", configured: false }, sdrName: "Nick", callbackNumber: null };
  if (p === "/api/campaigns") return [];
  return undefined;
};

/** Top/bottom (viewport px, page not scrolled) of each call-prep row and of the texts a rep reads in it. */
async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top + window.scrollY), bottom: Math.round(r.bottom + window.scrollY) };
    };
    return {
      site: box('[data-prep="site"]'),
      fact: box('[data-prep="fact"]'),
      unknown: box('[data-prep="unknown"] p'),
      route: box('[data-prep="route"] h3'),
      routePhone: box('[data-prep="route"] [class*="routePhone"]'),
      say: box('[data-prep="say"] p'),
      shortcut: box('a[href="#prep-route"]'),
      shortcutShown: (() => {
        const a = document.querySelector<HTMLElement>('a[href="#prep-route"]');
        return !!a && a.getBoundingClientRect().width > 0;
      })(),
      height: document.documentElement.scrollHeight,
    };
  });
}

const shotDir = process.env.UI_SHOTS_DIR;
const shot = async (page: Page, name: string, fullPage = false) => {
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `${name}.png`), fullPage });
};

let pages: Pages | null = null;

describe.skipIf(!chrome)("Company Brief in a real browser", () => {
  beforeAll(async () => {
    pages = await startPages(answer);
  }, 120000);
  afterAll(async () => {
    await pages?.close();
  });

  for (const [w, h] of SIZES) {
    it(`${w}×${h}: the first view shows the site and the key unknown, then the route and opener or a labeled shortcut to them`, async () => {
      const { page, errors } = await openPage(pages!, "/research/briefs/brf_long", w, h);
      // The route row fills in once the site record loads (number, type, origin).
      await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
      await page.getByText(MARYS_KEY_UNKNOWN).waitFor();
      const m = await measure(page);
      // For the report: compare with BEFORE (docs/audit/analysis/U3-fixture.md: key unknown 3684/2421/1488, opener 1363/881/808).
      console.log(`[brief ${w}x${h}] site=${m.site?.top} unknownBottom=${m.unknown?.bottom} route=${m.route?.top} openerBottom=${m.say?.bottom} shortcut=${m.shortcutShown ? m.shortcut?.top : "hidden"} pageHeight=${m.height}`);
      expect(m.site!.top).toBeLessThan(h);
      expect(m.unknown!.bottom).toBeLessThanOrEqual(h);
      const routeAndOpenerInView = m.routePhone!.bottom <= h && m.say!.bottom <= h;
      if (w >= 1100) {
        // Wide desktop: everything in the first view, so the shortcut is not shown.
        expect(routeAndOpenerInView).toBe(true);
        expect(m.shortcutShown).toBe(false);
      } else if (!routeAndOpenerInView) {
        // Side panel and phone: a labeled shortcut in the first view brings the route and opener into view.
        const jump = page.getByRole("link", { name: "Jump to route and opener" });
        expect(await jump.isVisible()).toBe(true);
        expect(m.shortcut!.bottom).toBeLessThanOrEqual(h);
        await jump.click();
        await page.waitForFunction(() => window.scrollY > 0);
        const after = await page.evaluate(() => {
          const r = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
          const header = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
          return { header, routeTop: r('[data-prep="route"] h3').top, phoneBottom: r('[data-prep="route"] [class*="routePhone"]').bottom, sayBottom: r('[data-prep="say"] p').bottom };
        });
        // Not hidden under the sticky header, and the opener fits on the same screen.
        expect(after.routeTop).toBeGreaterThanOrEqual(after.header);
        expect(after.phoneBottom).toBeLessThanOrEqual(h);
        expect(after.sayBottom).toBeLessThanOrEqual(h);
        await page.evaluate(() => window.scrollTo(0, 0));
      }
      expect(await page.getByText(MARYS_OPENER).count()).toBe(1);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("16px");
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('[data-prep="unknown"] p')!).fontSize)).toBe("16px");
      expect(await readingOrderViolation(page)).toBeNull();
      await shot(page, `brief-${w}x${h}`);
      expect(errors).toEqual([]);
      await page.context().close();
    });
  }

  it("390: with every disclosure open the page still has no horizontal scroll and reading order holds; evidence is grouped by source", async () => {
    const { page, errors } = await openPage(pages!, "/research/briefs/brf_long", 390, 844);
    await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await readingOrderViolation(page)).toBeNull();
    const evidence = page.locator('section[aria-labelledby="sec-evidence"]');
    // One heading per source page (filing, about page, FAQ, trade article, other fixture pages), each excerpt once.
    const heads = (await evidence.locator("h3").allInnerTexts()).map((t) => t.replace(/\(opens in new tab\)/g, "").replace(/\s+/g, " ").trim());
    expect(heads.join(" | ")).toContain("FAQ · ridge-crackers-and-baked-snacks-of-northern-nevada.fixture.example · Page date unknown · Retrieved Nov 18, 2026 · 2 excerpts");
    expect(heads.join(" | ")).toContain("Improvements breed confidence at a cracker bakery (Fixture) · trade-press.fixture.example · Documented in 2024 · Retrieved Nov 18, 2026 · 2 excerpts");
    const grouped = await evidence.evaluate((el) => {
      const all = el.querySelector("details");
      return (el.textContent ?? "").slice(0, all ? (el.textContent ?? "").indexOf(all.textContent ?? "") : undefined);
    });
    expect(grouped.match(/We bake {1,2}crackers in Reno\./g)).toHaveLength(1);
    expect(grouped).toContain("Weak evidence");
    expect(grouped).toContain("Not used as support");
    await shot(page, "brief-390-open", true);
    expect(errors).toEqual([]);
    await page.context().close();
  });

  it("keyboard: Tab reaches the shortcut and guide link before the call-prep links, then the disclosures; a focused disclosure shows a 2 px ring and opens with Enter", async () => {
    const { page } = await openPage(pages!, "/research/briefs/brf_long", 855, 643);
    await page.locator('[data-prep="route"]').getByText("(289) 555-0100").waitFor();
    const order: string[] = [];
    for (let i = 0; i < 40; i++) {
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
    expect(at(/^a:Jump to route and opener/)).toBeGreaterThan(-1);
    expect(at(/^a:Jump to route and opener/)).toBeLessThan(at(/^a:How to read this brief/));
    expect(at(/^a:How to read this brief/)).toBeLessThan(at(/^a:Ridge Crackers \(Fixture\) — Reno plant/));
    expect(at(/^a:Ridge Crackers \(Fixture\) — Reno plant/)).toBeLessThan(at(/^a:View East Bay matches/));
    expect(at(/^a:View East Bay matches/)).toBeLessThan(at(/^summary:Scripts/));
    const ring = await page.evaluate(() => {
      const cs = getComputedStyle(document.activeElement!);
      return { style: cs.outlineStyle, width: cs.outlineWidth };
    });
    expect(ring).toEqual({ style: "solid", width: "2px" });
    await page.keyboard.press("Enter");
    expect(await page.locator('details:has(> summary#sec-say)').evaluate((d) => (d as HTMLDetailsElement).open)).toBe(true);
    await page.context().close();
  });

  it("unresolved site: Verify first with the site question in the first view; View East Bay matches leads and Verify the site is offered", async () => {
    for (const [w, h] of SIZES) {
      const { page, errors } = await openPage(pages!, "/research/briefs/brf_ship", w, h);
      await page.locator('[data-prep="route"]').getByText("(516) 555-0181").waitFor();
      const say = page.locator('[data-prep="say"]');
      expect(await say.locator("h3").innerText()).toBe("Verify first");
      expect(await say.innerText()).toContain("Does your team operate a site there, and who could confirm what work happens there?");
      expect(await say.innerText()).not.toMatch(/oversees packaging/);
      const actions = await page.locator("#call-prep [data-action]").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-action")}:${e.className}`));
      expect(actions[0]).toMatch(/^view-matches:.*btn-primary/);
      expect(actions[1]).toMatch(/^verify-site:btn$/);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await readingOrderViolation(page)).toBeNull();
      await shot(page, `brief-unresolved-${w}x${h}`);
      expect(errors).toEqual([]);
      await page.context().close();
    }
  });
});
