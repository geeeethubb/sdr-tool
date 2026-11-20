/**
 * The Workflow tab in headless Chrome (no Next server): the real WorkflowPage component bundled with esbuild, served
 * with the props the server page would compute (validated ?from → "Back to …"). Checks what static rendering cannot:
 * opening /workflow#chapter opens, scrolls to and focuses that chapter; #admin-setup lands on the admin subsection;
 * the contents links open chapters (also the one already in the hash); "Back to …" returns to the exact URL; an
 * invalid from shows nothing; a same-origin referrer offers history back; the phone width never scrolls sideways.
 * Skipped when no Chrome/Edge is installed. Nothing touches ./data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build, type Plugin } from "esbuild";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright-core";
import { backLabel, safeFrom } from "@/components/workflow/guideNav";
import { FRESH_STATE, type ResearchState } from "@/components/workflow/researchState";
import { findChrome } from "./browser-harness";

const ROOT = path.resolve(__dirname, "..");
const chrome = findChrome();

const ENTRY = `
import "@/app/globals.css";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { WorkflowPage } from "@/components/workflow/WorkflowPage";
createRoot(document.getElementById("root")).render(h(WorkflowPage, window.__PROPS__));
`;

const shims: Plugin = {
  name: "workflow-shims",
  setup(b) {
    b.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-link.tsx") }));
    b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-navigation.ts") }));
  },
};

const READY: ResearchState = {
  phase: "ready",
  progress: { done: 6, total: 6 },
  example: {
    company: "Mary’s Gone Crackers",
    brief: { label: "Open brief", href: "/research/briefs/brief_1" },
    matches: { label: "View 3 eligible", href: "/research/searches/ss_1" },
    briefState: "Ready",
    matchesState: "Ready",
  },
  primary: null,
  setupNeeded: false,
};

const NAMES = { briefs: new Map([["brief_wp", "World Pantry"]]), searches: new Map([["ss_1", "East Bay snack & bakery plants"]]) };

function propsFor(u: URL) {
  const from = safeFrom(u.searchParams.get("from"));
  return {
    research: u.searchParams.get("state") === "ready" ? READY : FRESH_STATE,
    back: from ? { href: from, label: backLabel(from, NAMES) } : null,
  };
}

const esc = (s: string) => s.replace(/</g, "\\u003c");

describe.skipIf(!chrome)("Workflow tab in a real browser", () => {
  let server: http.Server;
  let browser: Browser;
  let url = "";

  beforeAll(async () => {
    const out = await build({
      stdin: { contents: ENTRY, resolveDir: ROOT, loader: "tsx", sourcefile: "workflow-entry.tsx" },
      bundle: true,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      write: false,
      outdir: path.join(ROOT, ".workflow-browser"), // virtual; write:false keeps everything in memory
      loader: { ".module.css": "local-css", ".css": "css" },
      define: { "process.env.NODE_ENV": '"development"' },
      plugins: [shims],
      tsconfig: path.join(ROOT, "tsconfig.json"),
      logLevel: "silent",
    });
    const js = out.outputFiles.find((f) => f.path.endsWith(".js"))!.text;
    const css = out.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      const send = (type: string, body: string) => {
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
        res.end(body);
      };
      if (u.pathname === "/__app.js") return send("text/javascript; charset=utf-8", js);
      if (u.pathname === "/__app.css") return send("text/css; charset=utf-8", css);
      if (u.pathname === "/workflow") {
        return send(
          "text/html; charset=utf-8",
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/__app.css"></head><body><div id="root"></div><script>window.__PROPS__=${esc(JSON.stringify(propsFor(u)))}</script><script src="/__app.js"></script></body></html>`,
        );
      }
      // Any other app page: a stand-in with a help link, as the brief, matches and calls have.
      return send(
        "text/html; charset=utf-8",
        `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><h1 id="place">${esc(u.pathname + u.search)}</h1><a id="help" href="/workflow#call-and-log">How to log a call</a></body></html>`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ executablePath: chrome!, headless: true });
  }, 60000);

  afterAll(async () => {
    await browser?.close().catch(() => {});
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  });

  async function open(path: string, width = 1280, height = 800): Promise<Page> {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(url + path);
    await page.waitForSelector("#operating-guide");
    return page;
  }

  const openIds = (page: Page) => page.$$eval("details[data-chapter]", (els) => els.filter((e) => (e as HTMLDetailsElement).open).map((e) => e.id));
  /** Opening is synchronous; focus and scroll follow on the next frame. */
  const settled = (page: Page, sel: string) => page.waitForFunction((q) => document.activeElement === document.querySelector(q), sel);
  const focused = (page: Page) => page.evaluate(() => `${document.activeElement?.tagName.toLowerCase()}#${document.activeElement?.closest("[id]")?.id ?? ""}`);

  it("a help link with a valid from opens its chapter, focuses it, and Back returns to the exact place", async () => {
    const page = await open(`/workflow?from=${encodeURIComponent("/research/searches/ss_1")}#evaluate-matches`);
    await page.waitForSelector("details#evaluate-matches[open]");
    await settled(page, "#evaluate-matches > summary");
    expect(await openIds(page)).toEqual(["evaluate-matches"]);
    expect(await focused(page)).toBe("summary#evaluate-matches");
    const top = await page.$eval("#evaluate-matches", (e) => e.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(200);
    // One way back, at the top of the opened chapter.
    expect(await page.locator("[data-guide-back]").count()).toBe(1);
    const back = page.locator('#evaluate-matches [data-guide-back="from"]');
    expect(await back.textContent()).toBe("Back to East Bay snack & bakery plants");
    expect(await back.getAttribute("href")).toBe("/research/searches/ss_1");
    await back.click();
    await page.waitForURL(`${url}/research/searches/ss_1`);
    expect(await page.textContent("#place")).toBe("/research/searches/ss_1");
    await page.close();
  });

  it("the calls queue URL survives the round trip, query included", async () => {
    const from = "/calls?campaign=cmp_1&f=fac_2";
    const page = await open(`/workflow?from=${encodeURIComponent(from)}#call-and-log`);
    await page.waitForSelector("details#call-and-log[open]");
    const back = page.locator('#call-and-log [data-guide-back="from"]');
    expect(await back.textContent()).toBe("Back to Calls");
    await back.click();
    await page.waitForURL(`${url}${from}`);
    expect(await page.textContent("#place")).toBe(from);
    await page.close();
  });

  it("#admin-setup opens chapter 8 and lands on the admin subsection", async () => {
    const page = await open("/workflow#admin-setup");
    await page.waitForSelector("details#metrics-and-setup[open]");
    await settled(page, "#admin-setup-title");
    expect(await openIds(page)).toEqual(["metrics-and-setup"]);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("admin-setup-title");
    const top = await page.$eval("#admin-setup", (e) => e.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(200);
    await page.close();
  });

  for (const bad of ["//evil.example", "https://evil.example/research", "/\\evil.example", "javascript:alert(1)"]) {
    it(`an invalid from (${bad}) shows no way back`, async () => {
      const page = await open(`/workflow?from=${encodeURIComponent(bad)}#read-a-brief`);
      await page.waitForSelector("details#read-a-brief[open]");
      expect(await page.locator("[data-guide-back]").count()).toBe(0);
      expect(await page.locator('a[href*="evil"]').count()).toBe(0);
      await page.close();
    });
  }

  it("without from, a same-origin referrer offers history back", async () => {
    const page = await browser.newPage();
    await page.goto(`${url}/calls?f=fac_9`);
    await page.click("#help");
    await page.waitForSelector("details#call-and-log[open]");
    const back = page.locator('#call-and-log [data-guide-back="history"]');
    expect(await back.textContent()).toBe("Back to the previous page");
    await back.click();
    await page.waitForURL(`${url}/calls?f=fac_9`);
    await page.close();
  });

  it("contents links open chapters, including the one already in the hash", async () => {
    const page = await open("/workflow");
    expect(await openIds(page)).toEqual([]);
    expect(await page.locator("[data-guide-back]").count()).toBe(0);
    const toc = page.locator('nav[aria-label="Guide chapters"] a', { hasText: "Evaluate matches" });
    await toc.click();
    await page.waitForSelector("details#evaluate-matches[open]");
    await settled(page, "#evaluate-matches > summary");
    expect(await focused(page)).toBe("summary#evaluate-matches");
    // Close it with the keyboard (native disclosure), then use the same contents link again.
    await page.keyboard.press("Enter");
    await page.waitForSelector("details#evaluate-matches:not([open])");
    await toc.click();
    await page.waitForSelector("details#evaluate-matches[open]");
    await page.close();
  });

  it("step 1 follows the workspace: fresh vs completed batches", async () => {
    const fresh = await open("/workflow");
    expect(await fresh.textContent("#step-1-title")).toBe("1. Run the research");
    await fresh.close();
    const ready = await open("/workflow?state=ready");
    expect(await ready.textContent("#step-1-title")).toBe("1. Reopen the research");
    expect(await ready.locator("#step-1 strong", { hasText: "View 3 eligible" }).count()).toBe(1);
    await ready.close();
  });

  it("the Quick start is compact at 1366 (page ≤ 1800 px with the chapters closed) and its pictures never look like live controls", async () => {
    for (const state of ["", "?state=ready"]) {
      const page = await open(`/workflow${state}`, 1366, 768);
      const m = await page.evaluate(() => {
        const frames = [...document.querySelectorAll('#quick-start [role="img"]')];
        const canvas = frames.map((f) => f.querySelector(".illus") as HTMLElement | null);
        const fills = [...document.querySelectorAll("#quick-start .illus .btn")].map((b) => getComputedStyle(b).backgroundColor);
        const rings = frames.map((f) => f.querySelectorAll(".illus-target").length);
        return {
          height: document.documentElement.scrollHeight,
          frames: frames.length,
          dashed: canvas.every((c) => !!c && getComputedStyle(c).borderTopStyle === "dashed" && getComputedStyle(c).pointerEvents === "none"),
          fills,
          rings,
          exampleTags: frames.map((f) => (f.textContent ?? "").trim().startsWith("Example")),
        };
      });
      if (process.env.WORKFLOW_SHOTS) await page.screenshot({ path: path.join(process.env.WORKFLOW_SHOTS, `workflow-1366${state ? "-ready" : ""}.png`), fullPage: true });
      expect(m.frames).toBe(6);
      expect(m.height, state || "fresh").toBeLessThanOrEqual(1800);
      expect(m.dashed).toBe(true);
      // Unfilled buttons: no illustration button carries a fill (the live primary action is the only filled one).
      for (const bg of m.fills) expect(bg).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      expect(m.rings).toEqual([1, 1, 1, 1, 1, 1]);
      expect(m.exampleTags.every(Boolean)).toBe(true);
      await page.close();
    }
  });

  for (const [w, h] of [
    [390, 844],
    [855, 643],
    [1440, 900],
  ] as const) {
    it(`no sideways scroll at ${w}×${h} with a chapter open`, async () => {
      const page = await open(`/workflow?from=${encodeURIComponent("/research/briefs/brief_wp")}#read-a-brief`, w, h);
      await page.waitForSelector("details#read-a-brief[open]");
      const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      expect(scroll).toBeLessThanOrEqual(client);
      expect(await page.locator('#read-a-brief [data-guide-back="from"]').textContent()).toBe("Back to World Pantry brief");
      await page.close();
    });
  }
});
