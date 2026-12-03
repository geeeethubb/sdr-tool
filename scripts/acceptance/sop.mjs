// SOP acceptance (docs/audit/Formic_SDR_Claude_Code_System_Prompt.md §6.4) in a real browser.
//
//   npm run build && npm run acceptance:sop          (node scripts/acceptance/sop.mjs [--shots <dir>])
//
// Every workspace is a NEW database under os.tmpdir() served by `next start` on a free port (never 3000) with the
// local mock of the Anthropic API (TEST DATA); ./data is never opened. Checks:
//   1. Contextual help round trips through client-side navigation: a brief's "How to read this brief", the matches'
//      "How to evaluate matches" (filters kept) and the calls panel's "How to log a call" land on /workflow with ONLY
//      that chapter open and its summary focused; "Back to …" returns to the exact place.
//   2. The Quick start in a FRESH workspace (no batch) and after a COMPLETED batch (live mock research, and saved
//      research without a key): step 1 adapts, and every control it names is on the Research screen. Every bold label
//      of every Quick start step maps to a guide control (guide.quickStartControl) that was found on its page (V29).
//   3. Every internal link in the Workflow tab resolves (page status and #anchor on the target page).
//   4. Every control the guide names (CONTROLS in src/components/workflow/guide.ts, the guide's machine-readable data)
//      exists with that role and accessible name on its page, found while walking the states the guide describes
//      (fresh, running, saved-only, run pending, failed, completed, selection, Add to campaign, held / linked records,
//      the contact form, do-not-contact, the outcome form for every outcome, a failed save, a due callback, a handoff
//      and one with a blank field, a reference brief whose local search is all held, metrics, settings, narrow header).
//      Controls whose state the test data cannot produce are listed with the reason.
//   5. World Pantry's brief answers the four SOP questions: which site is documented, which number is usable (route
//      type + routing line), what work remains unverified, and what to do next (Local matches, then Verify the site).
//   The walk follows the pilot-pass labels (docs/pilot/IMPLEMENTATION_PLAN.md decision 11): Edit this search, the
//   selection toggle, the campaign dialog (New campaign name, Create campaign with N facilities, Add N to <campaign>,
//   Already in <campaign> · Open in queue), the reference brief (Local matches, Contact the reference company) and the
//   Calls start shortcut.
// Results: test-results/acceptance/sop.json (+ sop-controls.json), screenshots in test-results/acceptance/sop.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { startMockAnthropic } from "../lib/mock-anthropic.mjs";
import { Checks, ROOT, eligibleOf, findChrome, laToUtc, newContext, nextWeekdayLocalDate, requireBuild, squish, startWorkspace, waitFor, watchErrors, writeResults } from "./lib.mjs";

const shotsArg = process.argv.indexOf("--shots");
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(ROOT, "test-results", "acceptance", "sop");
fs.mkdirSync(SHOTS, { recursive: true });
const buildId = requireBuild();
const executablePath = findChrome();
if (!executablePath) {
  console.error("No Chrome/Edge found; set CHROME_PATH");
  process.exit(2);
}
const c = new Checks("SOP (spec §6.4) · real browser · temp DBs · mock Anthropic");
const errors = [];
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
console.log(`\n=== ${c.title} (build ${buildId}) ===`);

/* ------------------------------------------------------------------ */
/* The guide's machine-readable data (bundled from the TypeScript source) */
/* ------------------------------------------------------------------ */

async function loadGuide() {
  const out = path.join(os.tmpdir(), `sdr-guide-${process.pid}-${Date.now()}.mjs`);
  await build({
    entryPoints: [path.join(ROOT, "src", "components", "workflow", "guide.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: out,
    tsconfig: path.join(ROOT, "tsconfig.json"),
    jsx: "automatic",
    logLevel: "silent",
  });
  try {
    return await import(pathToFileURL(out).href);
  } finally {
    fs.rmSync(out, { force: true });
  }
}
const guide = await loadGuide();
const CONTROL_LIST = Object.entries(guide.CONTROLS).flatMap(([group, set]) => Object.entries(set).map(([key, ctl]) => ({ id: `${group}.${key}`, ...ctl })));
const usedIds = new Set(
  guide.GUIDE_CHAPTERS.flatMap((ch) => guide.chapterControls(ch)).map((ctl) => CONTROL_LIST.find((x) => x.page === ctl.page && x.role === ctl.role && x.name === ctl.name && x.label === ctl.label)?.id),
);
c.ok("the guide's control data loads (CONTROLS, GUIDE_CHAPTERS)", CONTROL_LIST.length > 100 && guide.GUIDE_CHAPTERS.length === 8, { controls: CONTROL_LIST.length, chapters: guide.GUIDE_CHAPTERS.length, namedInChapters: usedIds.size });

/* ------------------------------------------------------------------ */
/* Control inventory                                                   */
/* ------------------------------------------------------------------ */

const ROUTES = [
  ["/research/briefs/[id]", /^\/research\/briefs\/[^/]+$/],
  ["/research/searches/[id]", /^\/research\/searches\/[^/]+$/],
  ["/research", /^\/research$/],
  ["/facilities/[id]", /^\/facilities\/[^/]+$/],
  ["/campaigns/[id]", /^\/campaigns\/[^/]+$/],
  ["/campaigns", /^\/campaigns$/],
  ["/handoffs/[id]", /^\/handoffs\/[^/]+$/],
  ["/handoffs", /^\/handoffs$/],
  ["/calls", /^\/calls$/],
  ["/metrics", /^\/metrics$/],
  ["/settings", /^\/settings$/],
  ["/workflow", /^\/workflow$/],
];
const routeOf = (url) => {
  const p = new URL(url).pathname;
  return ROUTES.find(([, re]) => re.test(p))?.[0] ?? null;
};
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Found controls: id → { how: "visible" | "in-dom", route, state, url }. */
const found = new Map();

async function probe(page, ctl) {
  const re = ctl.pattern ? new RegExp(ctl.name) : null;
  const tries = [];
  switch (ctl.role) {
    case "disclosure":
      tries.push(page.locator("summary").filter({ hasText: re ?? new RegExp(`^\\s*${reEsc(ctl.name)}`) }));
      break;
    case "field":
      tries.push(page.getByLabel(re ?? ctl.name, { exact: !re }));
      break;
    case "text":
      tries.push(page.getByText(re ?? ctl.name, { exact: !re }));
      if (!re) tries.push(page.getByText(ctl.name));
      break;
    default:
      tries.push(page.getByRole(ctl.role, { name: re ?? ctl.name, exact: !re, includeHidden: true }));
  }
  for (const loc of tries) {
    const n = await loc.count().catch(() => 0);
    if (!n) continue;
    const vis = await loc
      .filter({ visible: true })
      .count()
      .catch(() => 0);
    return { how: vis ? "visible" : "in-dom", count: n };
  }
  return null;
}

/** Record every guide control of this page (and the app header) present right now. */
async function inventory(page, state, { settle = 250 } = {}) {
  if (settle) await page.waitForTimeout(settle);
  const route = routeOf(page.url());
  if (!route) return;
  // Cheap prefilter: a control can only be present if its name occurs in the page text or a label attribute.
  const hay = await page
    .evaluate(() => {
      const attrs = [...document.querySelectorAll("[aria-label], [title], [placeholder]")].map((e) => [e.getAttribute("aria-label"), e.getAttribute("title"), e.getAttribute("placeholder")].filter(Boolean).join(" "));
      return `${document.body.textContent}\n${attrs.join("\n")}`.replace(/\s+/g, " ");
    })
    .catch(() => "");
  const mayBeHere = (ctl) => {
    try {
      return new RegExp(ctl.pattern ? ctl.name.replace(/^\^/, "").replace(/\$$/, "") : reEsc(ctl.name)).test(hay);
    } catch {
      return true;
    }
  };
  for (const ctl of CONTROL_LIST) {
    if (ctl.page !== route && ctl.page !== "*") continue;
    const prev = found.get(ctl.id);
    if (prev?.how === "visible") continue;
    if (!mayBeHere(ctl)) continue;
    const r = await probe(page, ctl);
    if (r && (!prev || r.how === "visible")) found.set(ctl.id, { ...r, route, state, url: new URL(page.url()).pathname + new URL(page.url()).search });
  }
}

async function goto(page, url, { wait } = {}) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  if (wait) await page.locator(wait).first().waitFor({ timeout: 20000 });
  else await page.locator("h1").first().waitFor({ timeout: 20000 }).catch(() => {});
}

/** Wait until the targeted chapter is open and its summary (or the admin heading) holds focus. */
async function chapterSettled(page, id, focusSel = `#${id} > summary`) {
  await page.waitForSelector(`details#${id}[open]`, { timeout: 15000 });
  await page.waitForFunction((q) => document.activeElement === document.querySelector(q), focusSel, { timeout: 10000 });
  return page.evaluate((cid) => {
    const open = [...document.querySelectorAll("details[data-chapter]")].filter((d) => d.open).map((d) => d.id);
    const el = document.getElementById(cid);
    const top = el ? Math.round(el.getBoundingClientRect().top) : null;
    const back = [...document.querySelectorAll("[data-guide-back]")].map((b) => ({ kind: b.getAttribute("data-guide-back"), text: b.textContent?.trim(), href: b.getAttribute("href"), inChapter: !!b.closest(`#${cid}`) }));
    return { open, top, back, focusVisible: document.activeElement?.matches(":focus-visible") ?? false };
  }, id);
}

/* ------------------------------------------------------------------ */
/* Quick start                                                         */
/* ------------------------------------------------------------------ */

async function quickStart(page, base) {
  await goto(page, `${base}/workflow`, { wait: "#quick-start" });
  return page.evaluate(() => {
    const qs = document.querySelector("#quick-start");
    const step = document.querySelector("#step-1");
    return {
      phase: qs?.getAttribute("data-research-phase") ?? null,
      title: document.querySelector("#step-1-title")?.textContent?.trim() ?? null,
      text: (step?.textContent ?? "").replace(/\s+/g, " ").trim(),
      named: [...(step?.querySelectorAll("strong") ?? [])].map((s) => s.textContent.trim()),
      links: [...(step?.querySelectorAll("a[href]") ?? [])].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href") })),
      // Every bold label of every step (V29), and step 1's note under its links (why saved research is shown).
      allNamed: [...(qs?.querySelectorAll("li[id^='step-'] strong") ?? [])].map((s) => s.textContent.trim()),
      note: (step?.querySelector("p:not(:first-of-type)")?.textContent ?? "").trim(),
    };
  });
}

/** Quick start bold labels seen in any state → the guide control each one names (null when none: a failure). */
const quickStartNamed = new Map();
function rememberQuickStart(q) {
  for (const n of q.allNamed ?? []) {
    const ctl = guide.quickStartControl(n);
    quickStartNamed.set(n, ctl ? CONTROL_LIST.find((x) => x.page === ctl.page && x.role === ctl.role && x.name === ctl.name && x.label === ctl.label)?.id ?? null : null);
  }
}

/** Every name the adaptive step 1 prints in bold is a control on the Research screen right now. */
async function namedOnResearch(page, base, named) {
  await goto(page, `${base}/research`, { wait: "h1" });
  await page.waitForTimeout(800);
  const res = {};
  for (const n of named) {
    if (/^Research$|^Reference companies$/.test(n)) {
      res[n] = (await page.getByText(n, { exact: true }).count()) > 0;
      continue;
    }
    // Link names may carry a screen-reader prefix ("Mary’s Gone Crackers East Bay matches: 2 saved matches").
    const re = new RegExp(`(^|: )${reEsc(n)}`);
    res[n] = (await page.getByRole("link", { name: re }).filter({ visible: true }).count()) + (await page.getByRole("button", { name: re }).filter({ visible: true }).count()) > 0;
  }
  return res;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

const browser = await chromium.launch({ executablePath, headless: true });
const wsList = [];
let extraMock = null;
try {
  /* ============ Workspace F: fresh, no key ============ */
  const F = await startWorkspace({ label: "sop-fresh", key: false, launch: false });
  wsList.push(F);
  const fctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  const fp = await fctx.newPage();
  watchErrors(fp, errors);

  const q0 = await quickStart(fp, F.srv.url);
  rememberQuickStart(q0);
  c.ok("fresh workspace: Quick start step 1 is “1. Run the research”, naming Run first research batch", q0.phase === "fresh" && q0.title === "1. Run the research" && q0.named.includes("Run first research batch"), q0);
  await inventory(fp, "fresh");
  await shot(fp, "01-workflow-fresh");
  const named0 = await namedOnResearch(fp, F.srv.url, q0.named);
  c.ok("fresh workspace: every control step 1 names is on the Research screen", Object.values(named0).every(Boolean), named0);
  await inventory(fp, "fresh");
  for (const p of ["/campaigns", "/handoffs", "/metrics", "/calls"]) {
    await goto(fp, F.srv.url + p);
    await fp.waitForTimeout(600);
    await inventory(fp, "fresh");
  }
  // Settings: provider status without a key, territory edits on demand, CRM import preview.
  await goto(fp, F.srv.url + "/settings");
  await fp.waitForTimeout(600);
  await inventory(fp, "fresh · settings");
  await fp.getByText("Edit territory details").first().click({ timeout: 5000 }).catch(() => {});
  await fp.getByRole("button", { name: /^Edit\b/ }).first().click({ timeout: 5000 }).catch(() => {});
  await fp.waitForTimeout(300);
  await inventory(fp, "settings · editors open");
  await fp.getByRole("button", { name: "Save territory" }).click({ timeout: 3000 }).catch(() => {});
  await fp.waitForTimeout(800);
  await inventory(fp, "settings · saved");
  const csvPath = path.join(F.dir, "crm-test.csv");
  fs.writeFileSync(
    csvPath,
    "Account Name,Type,Account Owner,Billing City,Billing State\nBayline Snack Works (Fixture),Customer,Test Owner,Oakland,CA\nAshby Cracker Works (Fixture),Prospect,,Berkeley,CA\n",
  );
  await fp.getByLabel("Workbook or CSV").setInputFiles(csvPath);
  await fp.getByRole("button", { name: "Preview", exact: true }).click();
  await fp.waitForTimeout(1500);
  await inventory(fp, "settings · CRM preview");
  await shot(fp, "02-settings-crm-preview");
  await fp.getByRole("button", { name: "Cancel", exact: true }).first().click().catch(() => {});

  // Launch without a key: saved briefs, live work pending.
  await goto(fp, F.srv.url + "/research");
  await fp.getByRole("button", { name: "Run first research batch" }).click();
  await waitFor(async () => ((await F.api("GET", "/api/batch")).data?.runs ?? []).every((r) => !["defined", "queued", "running"].includes(r.status)), { what: "no-key batch" });
  await goto(fp, F.srv.url + "/research");
  await fp.waitForTimeout(1500);
  await inventory(fp, "saved only (no key)");
  await shot(fp, "03-research-no-key");
  const q1 = await quickStart(fp, F.srv.url);
  rememberQuickStart(q1);
  const named1 = await namedOnResearch(fp, F.srv.url, q1.named);
  c.ok(
    "completed batch without a key: step 1 is “1. Reopen the research”, one sentence naming the saved matches shown on Research, with why in a note",
    q1.title === "1. Reopen the research" && q1.named.some((n) => /saved match/.test(n)) && /saved versions/.test(q1.text) && Object.values(named1).every(Boolean),
    { q1, named1 },
  );
  // Empty Calls with saved research: one next step from research (Review N eligible in <search>); opening it adds nothing.
  await goto(fp, F.srv.url + "/calls");
  await fp.locator("[data-empty-state]").first().waitFor({ timeout: 15000 }).catch(() => {});
  await fp.waitForTimeout(600);
  await inventory(fp, "calls · start from saved research");
  await goto(fp, F.srv.url + "/campaigns");
  await fp.waitForTimeout(600);
  await inventory(fp, "campaigns · empty with saved research");
  // Live research configured after the batch ran: Run pending research.
  extraMock = await startMockAnthropic({ scenario: "observed" });
  await F.restart({ ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: extraMock.url });
  await goto(fp, F.srv.url + "/research");
  await fp.waitForTimeout(1200);
  await inventory(fp, "key added after the batch");
  await fctx.close();
  await F.stop();
  wsList.splice(wsList.indexOf(F), 1);

  /* ============ Workspace C: observed research, completed through the UI ============ */
  const C = await startWorkspace({ label: "sop-done", scenario: "observed", launch: false });
  wsList.push(C);
  C.mock.setScenario({ scenario: "observed", latencyMs: 2500 });
  const ctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  await goto(page, C.srv.url + "/research");
  await page.getByRole("button", { name: "Run first research batch" }).click();
  for (let i = 0; i < 12; i++) {
    await inventory(page, "batch running", { settle: 400 });
    if (i === 1) await shot(page, "04-research-running");
    const runs = (await C.api("GET", "/api/batch")).data?.runs ?? [];
    if (runs.length && runs.every((r) => !["defined", "queued", "running"].includes(r.status))) break;
  }
  await C.launch(); // idempotent: waits for the batch the UI started
  C.mock.setScenario({ scenario: "observed" });
  await goto(page, C.srv.url + "/research");
  await page.waitForTimeout(2500); // the table polls
  await inventory(page, "completed");
  const q2 = await quickStart(page, C.srv.url);
  rememberQuickStart(q2);
  const named2 = await namedOnResearch(page, C.srv.url, q2.named);
  c.ok(
    "completed batch: step 1 is “1. Reopen the research”, naming the count label shown on Research (View N eligible / Review N held / 0 matches)",
    q2.phase === "ready" && q2.title === "1. Reopen the research" && q2.named.some((n) => /^(View \d+ eligible|Review \d+ held|0 matches|Open brief)$/.test(n)) && Object.values(named2).every(Boolean),
    { q2, named2 },
  );
  await shot(page, "05-workflow-completed");

  // Every internal link in the Workflow tab resolves (status and anchor).
  await goto(page, `${C.srv.url}/workflow`, { wait: "#operating-guide" });
  const hrefs = await page.locator("#quick-start a[href], #operating-guide a[href], nav[aria-label='On this page'] a[href]").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")))]);
  const internal = hrefs.filter((h) => h && (h.startsWith("/") || h.startsWith("#")));
  const external = hrefs.filter((h) => h && !h.startsWith("/") && !h.startsWith("#"));
  const linkProblems = [];
  const checker = await ctx.newPage();
  for (const h of internal) {
    const u = new URL(h, `${C.srv.url}/workflow`);
    await checker.goto("about:blank"); // a same-document #hash jump makes no request; always load the page
    const res = await checker.goto(u.href, { waitUntil: "domcontentloaded" });
    if (!res || res.status() >= 400) {
      linkProblems.push(`${h}: HTTP ${res?.status()}`);
      continue;
    }
    if (u.hash) {
      const id = decodeURIComponent(u.hash.slice(1));
      const ok = await checker
        .waitForFunction((x) => !!document.getElementById(x), id, { timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      if (!ok) linkProblems.push(`${h}: no #${id} on the page`);
    }
  }
  await checker.close();
  c.ok(`every internal Workflow link resolves (${internal.length} links, anchors included)`, internal.length >= 10 && linkProblems.length === 0 && external.length === 0, { linkProblems, external, internal });

  // Data for the walk.
  const bySlot = C.bySlot;
  const snack = (await C.api("GET", `/api/searches/${bySlot[4].savedSearchId}`)).data;
  const rows = snack.results;
  const eligible = rows.filter(eligibleOf);
  const best30 = rows.find((r) => /^Best \d+/.test(r.facility.name));
  const linkedRow = rows.find((r) => r.reviewStatus === "linked" || r.facility.reviewStatus === "linked");
  const firebrand = rows.find((r) => /^Firebrand/.test(r.facility.name));
  const wpBriefId = bySlot[2].outputBriefId;
  const wpBrief = (await C.api("GET", `/api/briefs/${wpBriefId}`)).data;

  /* ---- 1a. Brief → How to read this brief → Back (client-side navigation from Research) ---- */
  await goto(page, `${C.srv.url}/research`);
  await page.getByRole("link", { name: /^Open brief\b.*World Pantry/ }).click();
  await page.waitForURL(new RegExp(`/research/briefs/${wpBriefId}$`));
  const briefUrl = page.url();
  await page.locator("#call-prep").waitFor({ timeout: 20000 });
  await inventory(page, "World Pantry brief");
  await page.getByRole("link", { name: "How to read this brief" }).click();
  await page.waitForURL(/\/workflow\?from=/);
  const st1 = await chapterSettled(page, "read-a-brief");
  c.ok(
    "brief → “How to read this brief” opens only chapter #read-a-brief, focused, below the header",
    page.url().endsWith(`/workflow?from=${encodeURIComponent(`/research/briefs/${wpBriefId}`)}#read-a-brief`) && JSON.stringify(st1.open) === '["read-a-brief"]' && st1.top >= 0 && st1.top < 200,
    { url: page.url(), ...st1 },
  );
  await shot(page, "06-chapter-read-a-brief");
  const back1 = page.locator('#read-a-brief [data-guide-back="from"]');
  c.ok("the chapter offers “Back to World Pantry brief” at its top", (await back1.innerText()).trim() === "Back to World Pantry brief" && st1.back.length === 1 && st1.back[0].inChapter, st1.back);
  // A reader can answer the SOP questions from the chapter's worked example too.
  const ch2 = squish(await page.locator("#read-a-brief").innerText());
  c.ok(
    "chapter 2's worked example is World Pantry's Newark brief (identity, local matches, route, unknown, next step)",
    /Newark/.test(ch2) && /Reference site/.test(ch2) && /Local matches/.test(ch2) && /Contact the reference company/.test(ch2) && /Corporate office/.test(ch2) && /Union City/.test(ch2) && /Verify the site/.test(ch2),
    ch2.slice(0, 500),
  );
  await back1.click();
  await page.waitForURL(briefUrl);
  await page.locator("#call-prep").waitFor({ timeout: 20000 });
  c.ok("Back returns to the same brief", page.url() === briefUrl, page.url());

  /* ---- 5. World Pantry's brief answers the four SOP questions ---- */
  const prep = async (k) => squish(await page.locator(`[data-prep="${k}"]`).innerText().catch(() => ""));
  const site = await prep("site");
  const fact = await prep("fact");
  const unknown = await prep("unknown");
  const route = await prep("route");
  const say = await prep("say");
  const routeLine = await prep("route-line");
  const identity = squish(await page.locator('[data-field="identity-line"]').first().innerText().catch(() => ""));
  const localActions = squish(await page.locator("#local-matches").locator("a.btn, button.btn").allInnerTexts().then((a) => a.join(" | ")));
  const refActions = squish(await page.locator("#reference-contact").locator("a.btn, button.btn").allInnerTexts().then((a) => a.join(" | ")));
  // The fact's source is an in-page attribution ("Publisher · year") that focuses the saved excerpt (UB6).
  const factSource = await page.locator('[data-prep="fact"] [data-field="claim-attribution"][href^="#ex-"]').count();
  const bestRoute = wpBrief?.content?.whoKnowsTheWork?.bestRoute ?? null;
  c.ok(
    "SOP · which site is documented: Newark, as a ship point with its source; the site itself unverified; a reference outside the territory",
    /Newark/.test(site) && /Site unverified/.test(site) && /Newark/.test(fact) && factSource > 0 && /^Reference site · .* · Outside territory$/.test(identity),
    { site, fact, factSource, identity },
  );
  c.ok(
    "SOP · which number is usable: the Corporate office line with its number, and the routing line right under it",
    /Corporate office/.test(route) && /\(516\) 518-4781/.test(route) && /Ask/.test(routeLine) && bestRoute?.routeType === "corporate_office",
    { route, routeLine, bestRoute: bestRoute && { routeType: bestRoute.routeType, summary: bestRoute.summary } },
  );
  c.ok("SOP · what remains unverified: who operates Newark and what work happens there", /Newark/.test(unknown) && /(operat|who runs)/i.test(`${unknown} ${say}`) && /what work happens there|what happens/i.test(`${unknown} ${say}`), { unknown, say });
  c.ok(
    "SOP · what to do next: ask the Verify first question; the Local matches action leads, and Verify the site qualifies the reference",
    /^Verify first/.test(say) && /\?/.test(say) && /View \d+ eligible|Review \d+ held|Edit this search|Open search|Find similar plants/.test(localActions) && /Verify the site/.test(refActions),
    { say, localActions, refActions },
  );
  // V28: the brief's help link round-trips with ?from (checked above); the reference's Add to campaign never leads.
  c.ok("the reference brief's Add to campaign is secondary (never the filled button)", (await page.locator('#reference-contact button.btn-primary', { hasText: "Add to campaign" }).count()) === 0, refActions);
  await shot(page, "07-world-pantry-brief");

  /* ---- 1b. Matches → How to evaluate matches → Back, filters kept ---- */
  await goto(page, `${C.srv.url}/research/searches/${snack.id}`, { wait: '[aria-label="Matches"]' });
  const matchesUrl = page.url();
  const chip = page.getByRole("group", { name: "Match kind" }).getByRole("button", { name: /^Company peer\b/ });
  await chip.click();
  await page.getByRole("checkbox", { name: `Select ${firebrand.facility.name}` }).check();
  const shownBefore = await page.getByRole("list", { name: "Matches" }).locator(":scope > li").count();
  await page.getByRole("link", { name: "How to evaluate matches" }).click();
  await page.waitForURL(/\/workflow\?from=/);
  const st2 = await chapterSettled(page, "evaluate-matches");
  c.ok("matches → “How to evaluate matches” opens only chapter #evaluate-matches, focused", JSON.stringify(st2.open) === '["evaluate-matches"]' && st2.top >= 0 && st2.top < 200, { url: page.url(), ...st2 });
  const back2 = page.locator('#evaluate-matches [data-guide-back="from"]');
  c.ok("the chapter offers “Back to East Bay snack & bakery plants”", (await back2.innerText()).trim() === `Back to ${snack.name}`, await back2.innerText());
  await back2.click();
  await page.waitForURL(matchesUrl);
  await page.getByRole("list", { name: "Matches" }).waitFor();
  await page.waitForTimeout(400);
  c.ok(
    "Back returns to the same matches with the filter and the selection kept",
    page.url() === matchesUrl && (await chip.getAttribute("aria-pressed")) === "true" && (await page.getByRole("list", { name: "Matches" }).locator(":scope > li").count()) === shownBefore && (await page.getByRole("checkbox", { name: `Select ${firebrand.facility.name}` }).isChecked()),
    { url: page.url(), pressed: await chip.getAttribute("aria-pressed") },
  );

  /* ---- Matches: filters, selection, hidden selection, Evidence & details, Add to campaign ---- */
  await inventory(page, "matches · filtered + selected");
  await page.getByRole("searchbox", { name: "Filter matches" }).fill("Bayline");
  await page.waitForTimeout(200);
  await inventory(page, "matches · selection hidden");
  await page.getByRole("button", { name: "Show them" }).click();
  // The "{n} selected" toggle opens the selected names (Remove, Clear selection).
  await page.locator('[data-action="selection-toggle"]').click();
  await inventory(page, "matches · selected names open");
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await page.getByRole("button", { name: "Match criteria" }).first().click();
  await page.getByRole("button", { name: "Match types" }).first().click();
  const firstRow = page.locator("[data-result]:not([data-review]):not([data-blocked])").first();
  await firstRow.getByRole("button", { name: /^Evidence & details\b/ }).click();
  for (const r of await page.locator('[data-field="source-row"] > summary, [data-field="evidence"] > summary').all()) await r.click().catch(() => {});
  const process = page.locator("summary").filter({ hasText: /^\s*Process/ });
  if (await process.count()) await process.first().click();
  await inventory(page, "matches · details open");
  // Start a campaign with Firebrand alone (the dialog: New campaign name prefilled, Create campaign with 1 facility).
  const region = page.getByRole("region", { name: "Selection" });
  if (!(await page.getByRole("button", { name: "Clear selection" }).isVisible().catch(() => false))) await page.locator('[data-action="selection-toggle"]').click().catch(() => {});
  await page.getByRole("button", { name: "Clear selection" }).click();
  await page.getByRole("checkbox", { name: `Select ${firebrand.facility.name}` }).check();
  await region.getByRole("button", { name: "Add to campaign" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Create campaign with \d+ facilit/ }).waitFor({ timeout: 15000 });
  const prefilled = await dialog.getByLabel("New campaign name").inputValue();
  c.ok("the campaign dialog prefills New campaign name with the stored search name and says what will be added", prefilled === snack.name && (await dialog.getByRole("button", { name: "Create campaign with 1 facility" }).count()) === 1, { prefilled, search: snack.name });
  await inventory(page, "matches · Add to campaign dialog");
  await dialog.getByLabel("New campaign name").fill("SOP test campaign");
  await dialog.getByRole("button", { name: /^Create campaign with \d+ facilit/ }).click();
  await page.locator(".status-note").filter({ hasText: /SOP test campaign/ }).waitFor({ timeout: 15000 });
  await inventory(page, "matches · added");
  // Add the rest to that campaign: "Add N to SOP test campaign" with "1 already in this campaign".
  await page.getByRole("checkbox", { name: /^Select all \d+ shown$/ }).check();
  await region.getByRole("button", { name: "Add to campaign" }).click();
  await dialog.getByRole("button", { name: /^Add \d+ to SOP test campaign/ }).waitFor({ timeout: 15000 });
  await inventory(page, "matches · Add to campaign dialog (existing campaign)");
  await dialog.getByRole("button", { name: /^Add \d+ to SOP test campaign/ }).click();
  await page.locator(".status-note").filter({ hasText: /already in/ }).waitFor({ timeout: 15000 });
  await inventory(page, "matches · added again");
  await shot(page, "08-matches-added-again");
  // Everything is in it now: the dialog offers "Already in SOP test campaign · Open in queue" and adds nothing.
  await region.getByRole("button", { name: "Add to campaign" }).click();
  await dialog.getByRole("link", { name: /^Already in SOP test campaign · Open in queue$/ }).waitFor({ timeout: 15000 });
  await inventory(page, "matches · Add to campaign dialog (all already in)");
  await page.keyboard.press("Escape");
  const camp = ((await C.api("GET", "/api/campaigns")).data ?? []).find((x) => x.name === "SOP test campaign");
  // World Pantry's brief: its Newark site is held, so Add to campaign is disabled with the reason beside it
  // ("Held for review: confirm this site …"), as the guide's brief chapter says.
  await goto(page, `${C.srv.url}/research/briefs/${wpBriefId}`, { wait: "#call-prep" });
  const addBlocked = page.locator('#reference-contact [data-field="add-blocked"], #call-prep [data-field="add-blocked"]');
  await addBlocked.first().waitFor({ timeout: 15000 }).catch(() => {});
  await inventory(page, "brief · held site, Add to campaign disabled");
  const heldOnBrief = await addBlocked.getByText(/held for review/i).count();
  if (heldOnBrief && !found.has("campaign.held")) found.set("campaign.held", { how: "visible", route: "/research/briefs/[id]", state: "Add to campaign disabled on a held brief site, with the held-for-review reason", url: new URL(page.url()).pathname });
  for (const slot of [1, 3]) {
    if (!bySlot[slot]?.outputBriefId) continue;
    await goto(page, `${C.srv.url}/research/briefs/${bySlot[slot].outputBriefId}`, { wait: "#call-prep" });
    for (const s of await page.locator(".disclosure > summary, details > summary").all()) await s.click().catch(() => {});
    await inventory(page, `brief ${slot}`);
  }
  for (const slot of [5, 6]) {
    await goto(page, `${C.srv.url}/research/searches/${bySlot[slot].savedSearchId}`);
    await page.waitForTimeout(800);
    await inventory(page, `matches ${slot}`);
  }
  // Edit this search (/research?edit=<id>#find-similar): the same form, prefilled, territory read-only; nothing runs.
  {
    const editId = bySlot[5].savedSearchId;
    const writes = [];
    const onReq = (r) => {
      if (r.method() !== "GET" && new URL(r.url()).pathname.startsWith("/api/")) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    };
    page.on("request", onReq);
    await goto(page, `${C.srv.url}/research?edit=${encodeURIComponent(editId)}#find-similar`, { wait: "h1" });
    await page.getByRole("button", { name: "Run edited search" }).waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400);
    await inventory(page, "research · Edit this search");
    const query = await page.getByLabel("What to find").inputValue().catch(() => "");
    page.off("request", onReq);
    c.ok("Edit this search opens the Research form prefilled from the saved search, with no write", query.trim().length > 0 && writes.length === 0, { query, writes });
    await page.getByRole("button", { name: "Cancel edit" }).click().catch(() => {});
  }
  // "Removed by validation (N)" holds only automatic evidence failures (rep rejections have their own group), so
  // visit a search whose removed rows the review produced, before any rep decision is made below.
  {
    const isRepRejected = (r) => [...(r.reviewReasons ?? []), ...(r.facility?.reviewReasons ?? [])].some((x) => x.code === "rep_rejected");
    const summaries = (await C.api("GET", "/api/searches")).data ?? [];
    for (const sum of summaries.filter((x) => (x.removedCount ?? 0) > 0)) {
      const view = (await C.api("GET", `/api/searches/${sum.id}`)).data;
      if (!(view?.results ?? []).some((r) => r.reviewStatus === "unsupported" && !isRepRejected(r))) continue;
      await goto(page, `${C.srv.url}/research/searches/${sum.id}`, { wait: "h1" });
      await page.waitForTimeout(800);
      await inventory(page, "matches · removed by validation");
      break;
    }
  }

  /* ---- Facility records: from a search, held, linked, contacts, do not contact ---- */
  await goto(page, `${C.srv.url}/research/searches/${snack.id}`, { wait: '[aria-label="Matches"]' });
  await page.getByRole("button", { name: "Clear filters" }).first().click().catch(() => {});
  await page.getByRole("list", { name: "Matches" }).getByRole("link", { name: firebrand.facility.name, exact: true }).click();
  await page.waitForURL(/\/facilities\//);
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.waitForTimeout(500);
  for (const s of await page.locator("main details > summary").all()) await s.click().catch(() => {});
  await inventory(page, "facility from a search");
  await page.getByRole("button", { name: "Add or correct contact" }).first().click();
  await inventory(page, "facility · contact form");
  await page.getByLabel("Name", { exact: true }).fill("Pat Example", { timeout: 5000 }).catch(() => {});
  await page.getByLabel("Title", { exact: true }).fill("Production manager (test)", { timeout: 5000 }).catch(() => {});
  await page.getByLabel("Phone", { exact: true }).fill("(510) 555-0199", { timeout: 5000 }).catch(() => {});
  await page.getByLabel("Source", { exact: true }).fill("Rep test entry", { timeout: 3000 }).catch(() => {});
  await page.getByRole("button", { name: "Save contact" }).click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await inventory(page, "facility · rep-confirmed contact");
  // Open (never toggle) the do-not-contact disclosure: the loop above may already have opened it.
  await page.locator("summary#dnc-h").evaluate((s) => (s.parentElement.open = true)).catch(() => {});
  const dncBody = page.locator('section[aria-labelledby="dnc-h"]');
  await dncBody.getByRole("button", { name: "Mark do not contact" }).click();
  await dncBody.getByLabel("Reason").fill("Test only");
  await dncBody.getByRole("button", { name: "Mark do not contact" }).click();
  await page.getByText("Suppressed in every campaign").first().waitFor({ timeout: 10000 });
  await inventory(page, "facility · do not contact");
  await dncBody.getByRole("button", { name: "Remove do-not-contact" }).click();
  await dncBody.getByRole("button", { name: "Confirm remove" }).click();
  await page.waitForTimeout(800);
  for (const r of [best30, linkedRow]) {
    if (!r) continue;
    await goto(page, `${C.srv.url}/facilities/${r.facility.id}`);
    await page.waitForTimeout(600);
    for (const s of await page.locator("main details > summary").all()) await s.click().catch(() => {});
    await inventory(page, `facility · ${r.reviewStatus}`);
  }
  const marysFac = (await C.api("GET", `/api/briefs/${bySlot[1].outputBriefId}`)).data?.facilityId;
  if (marysFac) {
    await goto(page, `${C.srv.url}/facilities/${marysFac}`);
    await page.waitForTimeout(600);
    for (const s of await page.locator("main details > summary").all()) await s.click().catch(() => {});
    await inventory(page, "facility · Mary's plant");
  }

  /* ---- Campaigns and calls ---- */
  await goto(page, `${C.srv.url}/campaigns`);
  await page.waitForTimeout(500);
  await inventory(page, "campaigns");
  await goto(page, `${C.srv.url}/campaigns/${camp.id}?view=members`);
  await page.waitForTimeout(800);
  await inventory(page, "campaign members");
  await goto(page, `${C.srv.url}/calls?campaign=${camp.id}`, { wait: '[aria-label="To call"]' });
  const panel = page.getByRole("region", { name: "Selected facility" });
  await panel.getByRole("heading", { level: 2 }).waitFor();
  await inventory(page, "calls · queue");
  await panel.getByRole("button", { name: "Copy number" }).click().catch(() => {});
  for (const tab of ["Follow-ups", "Voicemail", "Opener"]) await panel.getByRole("button", { name: tab, exact: true }).click().catch(() => {});
  await panel.getByText("History").first().click().catch(() => {});
  await inventory(page, "calls · dialed");

  /* ---- 1c. Calls → How to log a call → Back to the exact queue URL ---- */
  const callsUrl = page.url();
  const selName = squish(await panel.getByRole("heading", { level: 2 }).innerText());
  await panel.getByRole("link", { name: "How to log a call" }).click();
  await page.waitForURL(/\/workflow\?from=/);
  const st3 = await chapterSettled(page, "call-and-log");
  c.ok("calls → “How to log a call” opens only chapter #call-and-log, focused", JSON.stringify(st3.open) === '["call-and-log"]' && st3.top >= 0 && st3.top < 200, { url: page.url(), ...st3 });
  const back3 = page.locator('#call-and-log [data-guide-back="from"]');
  const backHref = await back3.getAttribute("href");
  c.ok("“Back to Calls” carries the queue URL with ?campaign and ?f", (await back3.innerText()).trim() === "Back to Calls" && /[?&]campaign=/.test(backHref ?? "") && /[?&]f=/.test(backHref ?? ""), { backHref, callsUrl });
  await back3.click();
  await page.waitForURL((u) => u.pathname === "/calls" && u.searchParams.get("campaign") === camp.id && !!u.searchParams.get("f"));
  await panel.getByRole("heading", { level: 2 }).waitFor();
  c.ok("Back returns to the same call with the same facility selected", squish(await panel.getByRole("heading", { level: 2 }).innerText()) === selName && page.url() === `${C.srv.origin ?? C.srv.url}${backHref}`, { url: page.url(), backHref, selName });

  /* ---- Outcome form: every outcome's fields, a failed save, then a real referral + callback ---- */
  await panel.getByRole("button", { name: "Log outcome" }).click();
  await inventory(page, "outcome form");
  for (const o of ["Gatekeeper", "Wrong number", "Meeting booked", "Disqualified", "Live conversation", "Callback agreed", "Referral", "No answer", "Voicemail left"]) {
    // The outcome button comes before the "+ Referral" toggle of the same name.
    await page.getByRole("button", { name: o, exact: true }).first().click();
    await page.waitForTimeout(120);
    await inventory(page, `outcome · ${o}`);
  }
  await page.getByRole("button", { name: "Gatekeeper", exact: true }).first().click();
  // Turn the referral and callback toggles ON (never toggle blindly: earlier outcomes may have left them on).
  const ensureOn = async (btn) => {
    if ((await btn.getAttribute("aria-pressed")) !== "true") await btn.click();
  };
  const refButtons = page.getByRole("button", { name: /^\s*Referral\s*$/ });
  await ensureOn(refButtons.nth((await refButtons.count()) - 1));
  await ensureOn(page.getByRole("button", { name: "Add callback" }));
  await inventory(page, "outcome · referral + callback");
  const calledFacilityId = new URL(page.url()).searchParams.get("f");
  await page.getByLabel("Ask for (name)").fill("Dana Example");
  await page.getByLabel("Role/title").fill("Plant manager");
  await page.getByLabel("Referrer role").fill("Receptionist");
  await page.getByLabel("Direct line (optional)").fill("(510) 555-0123");
  const dueDate = nextWeekdayLocalDate(4);
  await page.getByLabel("Date", { exact: true }).first().fill(dueDate);
  await page.getByLabel("Time", { exact: true }).first().fill("10:00");
  await page.getByLabel("Notes", { exact: true }).fill("SOP test: call Dana Thursday after 10.");
  // A save that fails (simulated outage): Not saved + Retry, then the real save.
  await page.route("**/api/calls", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Simulated outage (test)" }) }) : r.continue()));
  await page.getByRole("button", { name: "Save & next" }).click();
  await page.getByText(/^Not saved: /).first().waitFor({ timeout: 10000 });
  await inventory(page, "outcome · save failed");
  await page.unroute("**/api/calls");
  await page.getByRole("button", { name: "Retry" }).last().click();
  await page.getByRole("status").filter({ hasText: /^Saved/ }).first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  await inventory(page, "calls · after a save");
  // The next call has a disconnected number: it is retired, and the facility moves under "Needs a number" (the guide's
  // calls.needsNumber control, inventoried below), never back into the queue.
  const disconnectedId = new URL(page.url()).searchParams.get("f");
  await panel.getByRole("button", { name: "Log outcome" }).click();
  await page.getByRole("button", { name: "Wrong number", exact: true }).first().click();
  await page.getByRole("radio", { name: /Line disconnected/ }).check();
  await page.getByRole("button", { name: "Save & next" }).click();
  await page.getByRole("status").filter({ hasText: /number retired/ }).first().waitFor({ timeout: 15000 });
  // A No answer stays in this block's Done list (a callback moves to Upcoming, a retired number to Needs a number).
  await panel.getByRole("button", { name: "Log outcome" }).click();
  await page.getByRole("button", { name: "No answer", exact: true }).first().click();
  await page.getByRole("button", { name: "Save & next" }).click();
  await page.getByRole("status").filter({ hasText: /no answer/ }).first().waitFor({ timeout: 15000 }).catch(() => {});
  const doneSummary = page.locator("summary").filter({ hasText: /^s*Done/ }).first();
  await doneSummary.evaluate((el) => (el.parentElement.open = true)).catch(() => {});
  await inventory(page, "calls · two saved");
  if (disconnectedId) {
    // Same call block: pick the facility from Done; its number was retired, so nothing is dialable.
    await page.getByRole("list", { name: "Done" }).locator(`[data-row="${disconnectedId}"] a[data-qrow]`).click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(800);
    await inventory(page, "calls · facility without a callable number");
    await shot(page, "08b-no-callable-number");
  }
  // A facility with a company brief in the queue (Mary's Reno plant): its panel links to Open brief.
  const marysFacId = (await C.api("GET", `/api/briefs/${bySlot[1].outputBriefId}`)).data?.facilityId;
  if (marysFacId) {
    await C.api("POST", `/api/campaigns/${camp.id}/members`, { facilityIds: [marysFacId] });
    await goto(page, `${C.srv.url}/calls?campaign=${camp.id}&f=${encodeURIComponent(marysFacId)}`, { wait: '[aria-label="To call"]' });
    await page.waitForTimeout(800);
    await inventory(page, "calls · facility with a brief");
  }
  // The facility the referral was logged on: the direct line is call-confirmed.
  if (calledFacilityId) {
    await goto(page, `${C.srv.url}/facilities/${calledFacilityId}`);
    await page.waitForTimeout(800);
    await inventory(page, "facility · after the call");
  }
  await goto(page, `${C.srv.url}/calls?campaign=${camp.id}`, { wait: '[aria-label="To call"]' });
  await page.getByRole("list", { name: "To call" }).waitFor({ timeout: 20000 });
  await page.getByText(/Upcoming callbacks/).first().click().catch(() => {});
  await inventory(page, "calls · callback scheduled");

  // At the due time: the callback, who referred, then a meeting → handoff.
  const dueNow = new Date(new Date(laToUtc(`${dueDate}T10:00`)).getTime() + 5 * 60000).toISOString();
  const tctx = await newContext(browser, { viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-sdr-now": dueNow } });
  const tp = await tctx.newPage();
  watchErrors(tp, errors);
  await goto(tp, `${C.srv.url}/calls?campaign=${camp.id}`, { wait: '[aria-label="To call"]' });
  await tp.getByRole("note", { name: "Callback due" }).waitFor({ timeout: 15000 });
  await inventory(tp, "calls · callback due");
  // Unavailable route: when every number for the site has been retired, the due callback is not dialable; it leaves
  // the active queue and waits under "Needs a number" with what to do (find a working number). Then restore.
  if (calledFacilityId) {
    const d = (await C.api("GET", `/api/facilities/${calledFacilityId}`)).data;
    const routes = [...new Map([...(d?.routes ?? []), ...(d?.contacts ?? []).flatMap((x) => x.routes ?? [])].filter((r) => r.status === "active" && r.phone).map((r) => [r.id, r])).values()];
    for (const r of routes) await C.api("PATCH", `/api/routes/${r.id}`, { status: "retired", reason: "manual" });
    await tp.reload();
    const needs = tp.locator("details").filter({ has: tp.locator("summary", { hasText: /Needs a number/ }) }).first();
    await needs.waitFor({ timeout: 15000 });
    await needs.evaluate((el) => (el.open = true));
    const needsText = squish(await needs.innerText());
    c.ok("unavailable: a due callback with no working number waits under Needs a number, saying to find one", /Callback due/.test(needsText) && /find a working number/.test(needsText), needsText.slice(0, 300));
    await shot(tp, "08c-due-callback-no-number");
    for (const r of routes) await C.api("PATCH", `/api/routes/${r.id}`, { status: "active" });
    await tp.reload();
    await tp.getByRole("note", { name: "Callback due" }).waitFor({ timeout: 15000 });
  }
  await tp.getByRole("region", { name: "Selected facility" }).getByRole("button", { name: "Log outcome" }).click();
  await tp.getByRole("button", { name: "Meeting booked", exact: true }).click();
  await tp.getByLabel("Date", { exact: true }).first().fill(nextWeekdayLocalDate(2, new Date(Date.parse(dueNow))));
  await tp.getByLabel("Time", { exact: true }).first().fill("14:00");
  await tp.getByLabel("Automation interest").fill("Case packing (test)");
  await tp.getByRole("button", { name: "Save & next" }).click();
  await tp.getByRole("status").filter({ hasText: /handoff drafted/ }).first().waitFor({ timeout: 15000 });
  await tctx.close();
  await goto(page, `${C.srv.url}/handoffs`);
  await page.locator("tbody tr").first().waitFor({ timeout: 15000 });
  await inventory(page, "handoffs");
  await page.locator("tbody tr").first().getByRole("link").first().click();
  await page.getByText("Next commitment").first().waitFor({ timeout: 15000 });
  await inventory(page, "handoff");
  // A blank summary field reads "Not recorded" (the owner alone reads "Unassigned"): clear the contact in the editor,
  // as a rep would when the referral named the wrong person, and save.
  for (const label of ["Contact name", "Contact title", "Contact phone", "Contact email"]) await page.getByLabel(label, { exact: true }).fill("").catch(() => {});
  const contactCell = page.locator('[data-field="contact"]');
  await contactCell.getByText("Not recorded", { exact: true }).waitFor({ timeout: 5000 }).catch(() => {});
  await page.getByRole("button", { name: "Save", exact: true }).click({ timeout: 5000 }).catch(() => {});
  await page.getByText("Unsaved changes").waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Next commitment").first().waitFor({ timeout: 15000 });
  await inventory(page, "handoff · contact cleared and saved");
  c.ok("a blank handoff field reads “Not recorded” after a reload (the owner stays “Unassigned”)", squish(await contactCell.innerText().catch(() => "")) === "Not recorded" && (await page.locator('[data-field="owner"]').innerText().catch(() => "")).includes("Unassigned"), {
    contact: await contactCell.innerText().catch(() => null),
    owner: await page.locator('[data-field="owner"]').innerText().catch(() => null),
  });
  await goto(page, `${C.srv.url}/metrics`);
  await page.locator('[data-figure="attempts"]').waitFor({ timeout: 15000 });
  await inventory(page, "metrics with data");
  await goto(page, `${C.srv.url}/settings`);
  await page.waitForTimeout(600);
  await inventory(page, "settings · configured");
  // Admin CRM import through the UI (test rows): one account a Formic customer, one a prospect.
  const crmCsv = path.join(C.dir, "crm-accounts.csv");
  fs.writeFileSync(crmCsv, "Account Name,Type,Account Owner,Billing City,Billing State\nBayline Snack Works (Fixture),Customer,Test Owner,Oakland,CA\nAshby Cracker Works (Fixture),Prospect,,Berkeley,CA\n");
  await page.getByLabel("Workbook or CSV").setInputFiles(crmCsv);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("button", { name: "Import", exact: true }).waitFor({ timeout: 15000 }).catch(() => {});
  await inventory(page, "settings · CRM preview");
  await page.getByRole("button", { name: "Import", exact: true }).click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await inventory(page, "settings · CRM imported");
  for (const re of [/^Bayline/, /^Ashby/]) {
    const r = rows.find((x) => re.test(x.facility.name));
    if (!r) continue;
    await goto(page, `${C.srv.url}/facilities/${r.facility.id}`);
    await page.waitForTimeout(600);
    await inventory(page, "facility · after CRM import");
  }

  // Rep decisions that empty a search's eligible list or remove a row: Review N held or 0 matches, Removed by validation (N).
  const protein = (await C.api("GET", `/api/searches/${bySlot[6].savedSearchId}`)).data;
  const proteinEligible = (protein?.results ?? []).filter(eligibleOf);
  const decide = async (searchId, facilityId, note) => {
    const res = await C.api("POST", "/api/review-decisions", { subjectType: "search_result", subjectKey: `${searchId}|${facilityId}`, decision: "reject", note });
    if (res.status >= 300) throw new Error(`review decision refused: ${res.status} ${JSON.stringify(res.data)}`);
  };
  for (const r of proteinEligible) await decide(protein.id, r.facility.id, "SOP test: show the all-held state");
  const somersault = rows.find((r) => /^Somersault/.test(r.facility.name));
  if (somersault) await decide(snack.id, somersault.facility.id, "SOP test: removed row");
  await goto(page, `${C.srv.url}/research`);
  await page.waitForTimeout(1500);
  await inventory(page, "research · after rep decisions");
  await goto(page, `${C.srv.url}/research/searches/${snack.id}`, { wait: "h1" });
  await page.waitForTimeout(800);
  await inventory(page, "matches · after rep decisions");
  // The protein search now holds everything for review, so its reference brief (True Story, slot 3) leads Local
  // matches with "Review N held in <search>" (the guide's brief.reviewHeld).
  for (const slot of [3, 1, 2]) {
    if (!bySlot[slot]?.outputBriefId) continue;
    await goto(page, `${C.srv.url}/research/briefs/${bySlot[slot].outputBriefId}`, { wait: "#local-matches, #call-prep" });
    await page.waitForTimeout(600);
    await inventory(page, `brief ${slot} · after rep decisions`);
  }
  c.ok(
    "a reference brief whose local search holds everything for review leads with “Review N held in <search>”",
    found.get("brief.reviewHeld")?.route === "/research/briefs/[id]",
    found.get("brief.reviewHeld") ?? { proteinEligibleRejected: proteinEligible.length },
  );

  // Narrow header: More.
  await page.setViewportSize({ width: 855, height: 643 });
  await goto(page, `${C.srv.url}/research`);
  await inventory(page, "855 px header");
  await goto(page, `${C.srv.url}/research/briefs/${wpBriefId}`, { wait: "#call-prep" });
  await inventory(page, "855 px brief");
  await ctx.close();

  // Saved-shaped data: a research-extracted contact name that starts with page text ("Before …"), as older runs
  // stored it. Seeded into THIS temp database with the server stopped; the restart's review pass holds the name.
  await C.srv.stop();
  {
    const { default: Database } = await import("better-sqlite3");
    const db = new Database(C.dbPath);
    try {
      const fac = db.prepare(`SELECT id, operator_org_id AS org_id FROM facilities WHERE id = ?`).get(firebrand.facility.id);
      const ct = fac ? { id: `ct_soptest_${Date.now()}`, facility_id: fac.id, full_name: "Before Pat Example (Fixture)" } : null;
      if (ct) {
        const ts = new Date().toISOString();
        db.prepare(
          `INSERT INTO contacts (id, dedupe_key, facility_id, org_id, full_name, title, role_category, status, provenance, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'production manager', 'plant_ops', 'active', 'live', ?, ?)`,
        ).run(ct.id, `${fac.id}|soptest-before-pat`, fac.id, fac.org_id, ct.full_name, ts, ts);
        db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES ('credibility_rules_version', '0', ?) ON CONFLICT(key) DO UPDATE SET value_json = '0'`).run(new Date().toISOString());
        C.seededContact = ct;
      }
      // Saved-shaped match rows, as an older run stored them: protein-search facilities listed on Mary's snack search
      // with no accepted evidence for its criteria. The restart's review pass removes them by validation, which is the
      // only way a "Removed by validation (N)" group arises (new runs never store unsupported rows; rep rejections
      // have their own "Rejected by a rep" group).
      const ref = db.prepare(`SELECT reference_org_id, reference_brief_id FROM search_results WHERE saved_search_id = ? LIMIT 1`).get(snack.id);
      const inSnack = new Set(db.prepare(`SELECT facility_id FROM search_results WHERE saved_search_id = ?`).all(snack.id).map((r) => r.facility_id));
      const candidates = [...new Set((protein?.results ?? []).map((r) => r.facility.id))].filter((id) => !inSnack.has(id)).slice(0, 3);
      const ins = db.prepare(
        `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, reference_org_id,
           reference_brief_id, evidence_ids_json, unconfirmed_json, next_action, provenance, created_at)
         VALUES (?, ?, ?, ?, 'company_peer', 'Listed by an older run (saved-shaped SOP test row).', NULL, ?, ?, '[]', '[]', NULL, 'live', ?)`,
      );
      candidates.forEach((fid, i) => ins.run(`sr_soptest_${Date.now()}_${i}`, snack.id, fid, 900 + i, ref?.reference_org_id ?? null, ref?.reference_brief_id ?? null, new Date().toISOString()));
      C.seededRemoved = candidates.length;
      if (candidates.length) {
        db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES ('credibility_rules_version', '0', ?) ON CONFLICT(key) DO UPDATE SET value_json = '0'`).run(new Date().toISOString());
      }
    } finally {
      db.close();
    }
  }
  await C.restart();
  if (C.seededRemoved) {
    const view = (await C.api("GET", `/api/searches/${snack.id}`)).data;
    const isRepRejected = (r) => [...(r.reviewReasons ?? []), ...(r.facility?.reviewReasons ?? [])].some((x) => x.code === "rep_rejected");
    const removedByValidation = (view?.results ?? []).filter((r) => r.reviewStatus === "unsupported" && !isRepRejected(r));
    c.ok(
      "saved-shaped rows with no accepted evidence are removed by validation on restart (kept, not counted)",
      removedByValidation.length >= 1 && (view?.removedCount ?? 0) >= 1,
      { seeded: C.seededRemoved, removedByValidation: removedByValidation.map((r) => `${r.facility.name}: ${r.reviewReasons?.map((x) => x.code).join(",")}`), removedCount: view?.removedCount },
    );
    const rctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
    const rp = await rctx.newPage();
    watchErrors(rp, errors);
    await goto(rp, `${C.srv.url}/research/searches/${snack.id}`, { wait: "h1" });
    await rp.waitForTimeout(800);
    await rp.locator("details#removed-by-validation > summary").click().catch(() => {});
    await inventory(rp, "matches · removed by validation (saved-shaped)");
    await shot(rp, "10-removed-by-validation");
    await rctx.close();
  }
  if (C.seededContact) {
    const sctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
    const sp = await sctx.newPage();
    watchErrors(sp, errors);
    await goto(sp, `${C.srv.url}/facilities/${C.seededContact.facility_id}`);
    await sp.waitForTimeout(800);
    for (const s of await sp.locator("main details > summary").all()) await s.click().catch(() => {});
    await inventory(sp, "facility · research contact name held for review (saved-shaped)");
    await shot(sp, "09-contact-name-review");
    await sctx.close();
  }
  await C.stop();
  wsList.splice(wsList.indexOf(C), 1);

  /* ============ Workspace X: discovery fails (Retry) · Workspace FX: fixture provider ============ */
  for (const [label, opts, state] of [
    ["sop-failed", { scenario: "interrupt_then_ok", key: true }, "discovery interrupted (partial, Retry)"],
    ["sop-fixture", { key: false, env: { SEARCH_PROVIDER: "fixture" } }, "fixture search"],
  ]) {
    const W = await startWorkspace({ label, ...opts, launch: false });
    wsList.push(W);
    if (opts.scenario) W.mock.setScenario({ scenario: opts.scenario, scope: "discovery" });
    await W.launch();
    const xctx = await newContext(browser, { viewport: { width: 1440, height: 900 } });
    const xp = await xctx.newPage();
    watchErrors(xp, errors);
    await goto(xp, `${W.srv.url}/research`);
    await xp.waitForTimeout(1500);
    for (const s of await xp.locator("main details > summary").all()) await s.click().catch(() => {});
    await inventory(xp, state);
    // Their match lists too (the fixture corpus has workflow comparisons and a site that needs a number).
    for (const slot of [4, 5, 6]) {
      if (!W.bySlot[slot]?.savedSearchId) continue;
      await goto(xp, `${W.srv.url}/research/searches/${W.bySlot[slot].savedSearchId}`);
      await xp.waitForTimeout(800);
      await inventory(xp, `${state} · matches ${slot}`);
    }
    await xctx.close();
    await W.stop();
    wsList.splice(wsList.indexOf(W), 1);
  }
} catch (e) {
  c.ok("SOP walk completed without exceptions", false, String(e?.stack ?? e));
} finally {
  await browser.close().catch(() => {});
  for (const w of wsList) await w.stop().catch(() => {});
  await extraMock?.close().catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Control coverage                                                    */
/* ------------------------------------------------------------------ */

/** States the test data cannot produce, with the reason (never silently skipped). */
const UNREACHABLE = {
  "research.pick": "needs a company lookup that returns several candidate sites (status needs_site_selection); no mock scenario produces one",
  "brief.pickSite": "same: needs_site_selection brief",
  "brief.useSite": "same: needs_site_selection brief",
  "research.yourResearch":
    "needs a company researched by name (Research a company) after the reference batch launched; the SOP walk only runs the reference batch and discovery (tests/ui-research-layout.test.ts renders it with an ad-hoc brief)",
  "research.seeAllBriefs": "same: shown only under Your research",
  "facility.apolloBasis": "needs a route enriched by Apollo; the tests never call Apollo (APOLLO_API_KEY unset)",
  "facility.findPeople": "needs a configured Apollo key; the tests never call Apollo",
  "facility.enrich": "needs Apollo search results; the tests never call Apollo",
  "research.blocked":
    "a discovery run is Blocked only when its reference brief is missing or has no operating facts; every reference company ships a saved brief, so the test batches never block (the running batch shows Waiting on brief instead)",
  "matches.workflowComparison":
    "the filter chip appears only when an eligible list mixes kinds; in the test corpora every list with a workflow comparison holds that kind alone (rows still carry the kind tag and the match types are explained beside the filters)",
};
const coverage = CONTROL_LIST.map((ctl) => {
  const f = found.get(ctl.id);
  return { id: ctl.id, page: ctl.page, role: ctl.role, name: ctl.name, when: ctl.when ?? null, inGuideText: usedIds.has(ctl.id), result: f ? f.how : UNREACHABLE[ctl.id] ? "not reachable" : "MISSING", state: f?.state ?? null, url: f?.url ?? null, reason: f ? null : (UNREACHABLE[ctl.id] ?? null) };
});
const missing = coverage.filter((x) => x.result === "MISSING");
const unreachable = coverage.filter((x) => x.result === "not reachable");
fs.mkdirSync(path.join(ROOT, "test-results", "acceptance"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "test-results", "acceptance", "sop-controls.json"), JSON.stringify({ total: coverage.length, visible: coverage.filter((x) => x.result === "visible").length, inDom: coverage.filter((x) => x.result === "in-dom").length, unreachable: unreachable.length, missing: missing.length, coverage }, null, 2));
c.ok(
  `every control the guide names is on its page with that role and name (${coverage.length - missing.length - unreachable.length}/${coverage.length} found; ${unreachable.length} need states the test data cannot produce)`,
  missing.length === 0,
  missing.map((m) => `${m.id} [${m.role} "${m.name}" on ${m.page}${m.when ? ` when ${m.when}` : ""}]`),
);
c.ok("unreachable states are few and explained", unreachable.length <= 10, unreachable.map((u) => `${u.id}: ${u.reason}`));
// V29: every bold label the Quick start printed (all six steps, in each workspace state seen) names a guide control,
// and that control was found on its page during the walk.
const qsProblems = [...quickStartNamed].filter(([, id]) => !id || !(found.has(id) || UNREACHABLE[id])).map(([n, id]) => `${n} → ${id ?? "no guide control"}`);
c.ok(`every Quick start label names a control that is on its page (${quickStartNamed.size} labels)`, quickStartNamed.size >= 10 && qsProblems.length === 0, { problems: qsProblems, labels: Object.fromEntries(quickStartNamed) });
const realErrors = errors.filter((e) => !/status of 503/.test(e)); // the simulated outage above answers 503 on purpose
c.ok("no page errors or console errors (besides the simulated 503)", realErrors.length === 0, realErrors.slice(0, 8));
const ok = writeResults("sop", c, { buildId, shots: SHOTS, controls: { total: coverage.length, missing: missing.length, unreachable: unreachable.map((u) => ({ id: u.id, reason: u.reason })) } });
process.exit(ok ? 0 : 1);
