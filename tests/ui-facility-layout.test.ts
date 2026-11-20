/**
 * Facility record in a real browser at 390×844, 855×643 and 1440×900 (spec §1, §2 Facility detail, §3): Back names
 * the search the rep came from; the header states the territory zone, CRM status and review status in words; call
 * prep (site, route with type and origin, next action) comes first in DOM and visual order; no horizontal scroll; and
 * the review banner's rep decisions (Confirm, Use this name, Not the same site, Reject after a second confirmation)
 * POST /api/review-decisions as same-origin JSON and refresh the record. TEST DATA ONLY: canned API answers, headless
 * Chrome, no app server, no ./data, no network. Skipped when no Chrome/Edge is installed. Screenshots: UI_SHOTS_DIR.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import path from "node:path";
import type { Page } from "playwright-core";
import type { FacilityDetail } from "../src/lib/api-types";
import { PILOT_SIZES, SIZES, chrome, heldFacilityDetail, noHorizontalScroll, openPage, prepFacilityDetail, readingOrderViolation, startPages, type Pages, type ServedRequest } from "./ui-brief-layout-fixtures";
import { FIT_TEXT, GUARDED_QUESTION, REP, facilityDetail, verifyCallPrep } from "./ui-brief-render-fixtures";

/** Server state: the held record flips to eligible once the rep confirms it (as the real revalidation does). */
let held: FacilityDetail = heldFacilityDetail();
const answer = (req: ServedRequest): unknown => {
  if (req.method === "POST" && req.path === "/api/review-decisions") {
    const body = req.body as { decision?: string };
    if (body?.decision === "confirm" || body?.decision === "rename") held = heldFacilityDetail("eligible");
    return { ok: true, facilityId: "fac_dir" };
  }
  if (req.method !== "GET") return undefined;
  if (req.path === "/api/facilities/fac_x") return facilityDetail();
  if (req.path === "/api/facilities/fac_dir") return held;
  if (req.path === "/api/facilities/fac_prep") return prepFacilityDetail();
  if (req.path === "/api/facilities/fac_dirprep") {
    const d = heldFacilityDetail();
    return { ...d, callPrep: verifyCallPrep(), facility: { ...d.facility, id: "fac_dirprep", typeConfirmed: false, typeBasis: "identity_unresolved" } };
  }
  if (req.path === "/api/settings/providers")
    return { search: { provider: "claude", configured: true, label: "Claude web search", model: null, lastSetupError: null }, apollo: { configured: false, missing: "APOLLO_API_KEY" }, geocoder: { provider: "none", configured: false }, sdrName: "Nick", callbackNumber: null };
  if (req.path === "/api/campaigns") return [];
  return undefined;
};

const shotDir = process.env.UI_SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `${name}.png`) });
};

async function rows(page: Page) {
  return page.evaluate(() => {
    const top = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null;
    };
    const bottom = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? Math.round(el.getBoundingClientRect().bottom + window.scrollY) : null;
    };
    return { header: bottom("main header"), banner: top('[aria-labelledby="review-h"]'), prep: top("#call-prep"), site: top('[data-prep="site"]'), route: top('[data-prep="route"]'), next: top('[data-prep="next"]'), nextBottom: bottom('[data-prep="next"] p'), why: top('[data-prep="why"]'), whyBottom: bottom('[data-prep="why"]'), jump: bottom('a[href="#prep-next"]'), match: top('[aria-labelledby="match-h"]'), contacts: top('[aria-labelledby="contacts-h"]') };
  });
}

let pages: Pages | null = null;

describe.skipIf(!chrome)("Facility record in a real browser", () => {
  beforeAll(async () => {
    pages = await startPages(answer);
  }, 120000);
  afterAll(async () => {
    await pages?.close();
  });
  beforeEach(() => {
    held = heldFacilityDetail();
    pages?.calls.splice(0);
  });

  for (const [w, h] of SIZES) {
    it(`${w}×${h}: Back names the search; the identity line under the title; call prep first and in reading order; no horizontal scroll`, async () => {
      const { page, errors } = await openPage(pages!, "/facilities/fac_x?from=search:ss_snack", w, h);
      await page.locator("#call-prep").waitFor();
      expect(await page.getByRole("button", { name: "Back to East Bay snack & bakery plants" }).isVisible()).toBe(true);
      expect(await page.locator('[data-field="identity-line"]').innerText()).toBe("Alameda, CA · In territory · Alameda Point");
      // Only consequential status in the header: an unknown CRM status or a new lead adds nothing (decision 9).
      const status = await page.getByRole("list", { name: "Status" }).innerText();
      expect(status).not.toContain("CRM status unknown");
      expect(status).not.toContain("New lead");
      const r = await rows(page);
      console.log(`[facility ${w}x${h}] site=${r.site} route=${r.route} nextBottom=${r.nextBottom} why=${r.why} whyBottom=${r.whyBottom} jump=${r.jump} match=${r.match} contacts=${r.contacts}`);
      expect(r.prep!).toBeGreaterThan(r.header!);
      expect(r.site!).toBeLessThan(r.route!);
      expect(r.route!).toBeLessThan(r.next!);
      expect(r.next!).toBeLessThan(r.why!);
      expect(r.why!).toBeLessThan(r.match!);
      expect(r.match!).toBeLessThan(r.contacts!);
      // Wave 2 P5: site, territory zone and CRM status (header), the current route and the next action fit the first
      // view at every size, the phone included.
      expect(r.nextBottom!).toBeLessThanOrEqual(h);
      // The match reason for the search the rep came from is in call prep: in the first view on wide desktop; on the
      // phone and side panel a labeled shortcut to it is in the first view, and following it shows the whole row.
      const why = await page.locator('[data-prep="why"]').innerText();
      expect(why).toContain("Match reason");
      expect(why).toContain("From East Bay snack & bakery plants");
      const jump = page.getByRole("link", { name: "Jump to next action and match reason" });
      if (w >= 1100) {
        expect(r.whyBottom!).toBeLessThanOrEqual(h);
        expect(await jump.isVisible()).toBe(false);
      } else {
        expect(await jump.isVisible()).toBe(true);
        expect(r.jump!).toBeLessThanOrEqual(h);
        if (r.whyBottom! > h) {
          await jump.click();
          await page.waitForFunction(() => window.scrollY > 0);
          const view = await page.evaluate(() => {
            const next = document.querySelector('[data-prep="next"]')!.getBoundingClientRect();
            const row = document.querySelector('[data-prep="why"]')!.getBoundingClientRect();
            const header = document.querySelector("header")!.getBoundingClientRect();
            return { nextTop: next.top, whyBottom: row.bottom, headerBottom: header.bottom, vh: window.innerHeight };
          });
          expect(view.nextTop).toBeGreaterThanOrEqual(view.headerBottom);
          expect(view.whyBottom).toBeLessThanOrEqual(view.vh);
          await page.evaluate(() => window.scrollTo(0, 0));
        }
      }
      const route = await page.locator('[data-prep="route"]').innerText();
      expect(route).toContain("(510) 555-0142");
      expect(route).toMatch(/Company line\s+Published/);
      // A re-typed route's history is under Route details in Contacts & routes, not in call prep (B20).
      expect(route).not.toContain("Was labeled");
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await readingOrderViolation(page)).toBeNull();
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("16px");
      expect(await page.locator("main").innerText()).not.toMatch(/\bscore\b/i);
      await shot(page, `facility-${w}x${h}`);
      expect(errors).toEqual([]);
      await page.context().close();
    });
  }

  it("a held record: the banner states the reason before call prep; Confirm posts the decision as same-origin JSON and the record refreshes", async () => {
    const { page, errors } = await openPage(pages!, "/facilities/fac_dir", 855, 643);
    const banner = page.locator('section[aria-labelledby="review-h"]');
    await banner.waitFor();
    const r = await rows(page);
    expect(r.banner!).toBeLessThan(r.prep!);
    expect(r.banner!).toBeLessThan(643);
    expect(await banner.innerText()).toContain("The name is a directory page title, not a business at this address.");
    expect(await page.getByRole("list", { name: "Status" }).innerText()).toContain("Needs review");
    const group = banner.getByRole("group", { name: "Review decision" });
    const names = await group.getByRole("button").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
    expect(names).toEqual(["Confirm this site", "Use this name: Fortune Bakery (Fixture)", "Not the same site as Fortune Bakery (Fixture) — Oakland", "Reject this record"]);
    // The visible words are exactly the four actions the plan names.
    expect(await group.locator("button").evaluateAll((els) => els.map((e) => (e.firstChild?.textContent ?? "").trim()))).toEqual(["Confirm", "Use this name", "Not the same site", "Reject"]);
    await shot(page, "facility-held-855x643");

    await group.getByRole("button", { name: "Confirm this site" }).click();
    const notice = page.getByRole("status").filter({ hasText: "Confirmed. The record is updating." });
    await notice.waitFor();
    await banner.waitFor({ state: "detached" });
    const post = pages!.calls.find((c) => c.method === "POST");
    expect(post).toMatchObject({ path: "/api/review-decisions", body: { subjectType: "facility", subjectKey: "fac_dir", decision: "confirm" } });
    expect(post!.contentType).toContain("application/json");
    // The record was fetched again after the decision; the status no longer says Needs review; focus is on the outcome.
    expect(pages!.calls.filter((c) => c.method === "GET" && c.path === "/api/facilities/fac_dir").length).toBeGreaterThanOrEqual(2);
    expect(await page.getByRole("list", { name: "Status" }).innerText()).not.toContain("Needs review");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Confirmed. The record is updating.");
    expect(errors).toEqual([]);
    await page.context().close();
  });

  it("Reject asks once more before it posts; Use this name and Not the same site send the contract's requests", async () => {
    const { page } = await openPage(pages!, "/facilities/fac_dir", 390, 844);
    const group = page.getByRole("group", { name: "Review decision" });
    await group.waitFor();
    await group.getByRole("button", { name: "Reject this record" }).click();
    expect(pages!.calls.some((c) => c.method === "POST")).toBe(false);
    const ask = page.getByRole("group", { name: "Reject this record" });
    expect(await ask.innerText()).toContain("Its sources, notes and history are kept.");
    await ask.getByRole("button", { name: "Cancel" }).click();
    expect(pages!.calls.some((c) => c.method === "POST")).toBe(false);

    await group.getByRole("button", { name: "Not the same site as Fortune Bakery (Fixture) — Oakland" }).click();
    await page.getByRole("status").filter({ hasText: "Marked as a different site." }).waitFor();
    // Chrome names it "Use this name : Fortune…" (the screen-reader suffix is an out-of-flow span).
    await group.getByRole("button", { name: /^Use this name\s*: Fortune Bakery \(Fixture\)$/ }).click();
    await page.getByRole("status").filter({ hasText: "Name saved." }).waitFor();
    const posts = pages!.calls.filter((c) => c.method === "POST").map((c) => c.body);
    expect(posts).toEqual([
      { subjectType: "facility_link", subjectKey: "fac_dir|fac_main", decision: "unlink" },
      { subjectType: "facility", subjectKey: "fac_dir", decision: "rename", value: { name: "Fortune Bakery (Fixture)" } },
    ]);
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.context().close();
  });

  /* Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md UB7, UB9; decision 14 targets), call prep from the server. */

  const box = (page: Page, sel: string) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top + window.scrollY), bottom: Math.round(r.bottom + window.scrollY), left: Math.round(r.left), right: Math.round(r.right) };
    }, sel);

  for (const [w, h] of PILOT_SIZES) {
    it(`${w}×${h} with call prep: the fit leads; number, routing instruction and the routed question where the targets need them`, async () => {
      const { page, errors } = await openPage(pages!, "/facilities/fac_prep?from=search:ss_snack", w, h);
      await page.locator('[data-field="call-prep"]').waitFor();
      // The fit sentence with its year, once, in the header; "Company line" beside the number.
      expect(await page.locator('header [data-field="fit"]').innerText()).toBe(FIT_TEXT);
      expect(await page.getByText(FIT_TEXT, { exact: true }).count()).toBe(1);
      expect(await page.locator('header [data-field="packing-caveat"]').innerText()).toBe("Packing method unconfirmed");
      expect(await page.locator('[data-prep="number"]').innerText()).toMatch(/^\(510\) 555-0142\s+Company line\s+Site time/);
      expect(await page.locator('[data-prep="route-line"]').innerText()).toBe("Company line · Ask for the Alameda Point bakery, then the production or packing manager");
      expect(await page.locator('[data-prep="say"]').innerText()).toContain(`Hi, this is ${REP} with Formic.`);
      expect(await page.locator('[data-prep="question"]').innerText()).toBe(GUARDED_QUESTION);
      expect(await page.locator("#call-prep").innerText()).not.toContain("Was labeled");
      const m = {
        name: await box(page, "main h1"),
        fact: await box(page, 'header [data-field="fit"]'),
        number: await box(page, '[data-prep="number"]'),
        route: await box(page, '[data-prep="route-line"]'),
        question: await box(page, '[data-prep="question"]'),
      };
      console.log(`[facility prep ${w}x${h}] name=${m.name?.bottom} fact=${m.fact?.bottom} number=${m.number?.bottom} route=${m.route?.bottom} question=${m.question?.bottom}`);
      if (w >= 1100) {
        // 1366×768: number, routing instruction and the routed question above y = 768.
        for (const k of ["number", "route", "question"] as const) expect(m[k]!.bottom).toBeLessThanOrEqual(h);
        expect(await page.getByRole("link", { name: "Jump to number and opener" }).isVisible()).toBe(false);
      } else {
        // Phone and side panel: name, fact and number in the first view; a labeled shortcut to the rest.
        for (const k of ["name", "fact", "number"] as const) expect(m[k]!.bottom).toBeLessThanOrEqual(h);
        expect(await page.getByRole("link", { name: "Jump to number and opener" }).isVisible()).toBe(true);
      }
      // The call-prep block is white; only the opener callout is pale peach.
      const bg = await page.evaluate(() => ({
        block: getComputedStyle(document.querySelector('[data-field="call-prep"]')!).backgroundColor,
        say: getComputedStyle(document.querySelector('[data-prep="say"]')!).backgroundColor,
        peach: [...document.querySelectorAll('[data-field="call-prep"] *')].filter((e) => getComputedStyle(e).backgroundColor === "rgb(255, 243, 232)").length,
      }));
      expect(bg).toEqual({ block: "rgb(255, 255, 255)", say: "rgb(255, 243, 232)", peach: 1 });
      expect(await page.locator("main .btn-primary").count()).toBe(1);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await readingOrderViolation(page)).toBeNull();
      await shot(page, `facility-prep-${w}x${h}`);
      expect(errors).toEqual([]);
      await page.context().close();
    });
  }

  it("the fit's attribution focuses its excerpt with the keyboard, and the excerpt leads back", async () => {
    const { page, errors } = await openPage(pages!, "/facilities/fac_prep", 1366, 768);
    const attr = page.locator('header [data-field="claim-attribution"]');
    await attr.waitFor();
    expect(await attr.innerText()).toBe("city.fixture.example · 2022");
    await attr.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "ex-e_eq1");
    const where = await page.evaluate(() => {
      const ex = document.getElementById("ex-e_eq1")!;
      const chain: string[] = [];
      for (let p = ex.parentElement; p; p = p.parentElement) if (p instanceof HTMLDetailsElement) chain.push(`${p.querySelector(":scope > summary")?.id || p.id || "?"}:${p.open}`);
      return { count: document.querySelectorAll("#ex-e_eq1").length, chain };
    });
    expect(where.count).toBe(1);
    expect(where.chain.every((c) => c.endsWith(":true"))).toBe(true);
    expect(where.chain[where.chain.length - 1]).toBe("evidence-h:true");
    await page.keyboard.press("Tab");
    // The excerpt is a plain quotation, so its next stop is the way back.
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-field"))).toBe("back-to-claim");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "claim-1");
    expect(errors).toEqual([]);
    await page.context().close();
  });

  it("directory record with call prep: Verify facility identity in the first view; no Production plant · Published there; the identity sentence once", async () => {
    for (const [w, h] of PILOT_SIZES) {
      const { page, errors } = await openPage(pages!, "/facilities/fac_dirprep", w, h);
      const banner = page.locator('section[aria-labelledby="review-h"]');
      await banner.waitFor();
      expect(await banner.locator("h2").innerText()).toBe("Verify facility identity");
      expect((await box(page, "#review-h"))!.bottom).toBeLessThanOrEqual(h);
      const firstView = await page.evaluate((vh) => {
        const out: string[] = [];
        const walk = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const r = n.parentElement!.getBoundingClientRect();
          if (r.top < vh && r.bottom > 0 && n.parentElement!.checkVisibility()) out.push(n.textContent ?? "");
        }
        return out.join(" ").replace(/\s+/g, " ");
      }, h);
      expect(firstView).not.toMatch(/Production plant\s*Published/);
      expect(await page.getByText("The name is a directory page title, not a business at this address.").count()).toBe(1);
      expect(await page.locator('[data-field="verify-identity"]').innerText()).toContain("Verify first");
      // The identity question is said once (in the banner); "Verify first" refers to it (QA finding 3, E2).
      const q = verifyCallPrep().verifyQuestion!;
      const mainText = (await page.locator("main").innerText()).replace(/\s+/g, " ");
      expect(mainText.split(q).length - 1).toBe(1);
      expect(await page.locator('[data-field="verify-identity"] a[href="#verify-question"]').innerText()).toBe("Then ask the identity question above.");
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(errors).toEqual([]);
      await page.context().close();
    }
  });
});
