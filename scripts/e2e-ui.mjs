// Browser acceptance checks (desktop 1280×800 and phone 390×844) against a production build.
//
//   npm run build && node scripts/e2e-ui.mjs [--shots <dir>]
//
// Uses the installed Chrome (or Edge) through playwright-core, a fresh temporary database and the labeled fixture
// search corpus (SEARCH_PROVIDER=fixture). The x-sdr-now header (honored only because the spawned test server sets
// SDR_ALLOW_CLOCK_OVERRIDE=1) fast-forwards to the callback's due time. Screenshots go to --shots (default
// test-results/screens). Results: test-results/e2e-ui.json.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { ROOT, Checks, makeClient, startServer, tempDir, waitFor } from "./lib/server.mjs";

const shotsArg = process.argv.indexOf("--shots");
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(ROOT, "test-results", "screens");
fs.mkdirSync(SHOTS, { recursive: true });

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const executablePath = process.env.CHROME_PATH || BROWSERS.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error("No Chrome/Edge found; set CHROME_PATH");

const c = new Checks("UI · desktop + mobile (fixture corpus)");
const terminal = new Set(["succeeded", "partial", "pending", "blocked", "failed", "needs_selection"]);

function thursdayLocal() {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
  for (let i = 1; i <= 8; i++) {
    const d = new Date(Date.now() + i * 86400000);
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    if (p.weekday === "Thu") return `${p.year}-${p.month}-${p.day}`;
  }
  throw new Error("no Thursday");
}

async function shot(page, name) {
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

/** Facility name shown as the selected brief's heading. */
async function briefTitle(page) {
  const h = page.getByRole("region", { name: "Selected facility" }).getByRole("heading").first();
  await h.waitFor({ timeout: 15000 });
  return (await h.innerText()).trim();
}

async function noHorizontalScroll(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

/** True when the element's center is on screen and not covered by another element. */
async function unobscured(locator) {
  const box = await locator.boundingBox();
  if (!box) return false;
  return locator.evaluate((el, b) => {
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    if (y > window.innerHeight || x > window.innerWidth || y < 0) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit));
  }, box);
}

async function fillOutcome(page, { dueDate }) {
  await page.getByRole("button", { name: "Log outcome" }).first().click();
  await page.getByRole("button", { name: "Gatekeeper", exact: true }).click();
  // The "Referral" outcome button and the "+ Referral" toggle share an accessible name; the toggle comes last.
  const refButtons = page.getByRole("button", { name: /^\s*Referral\s*$/ });
  await refButtons.nth((await refButtons.count()) - 1).click();
  await page.getByLabel("Ask for (name)").fill("Dana Example");
  await page.getByLabel("Role/title").fill("Fulfillment lead");
  await page.getByLabel("Referrer role").fill("Receptionist");
  await page.getByRole("button", { name: "Add callback" }).click();
  await page.getByLabel("Date", { exact: true }).first().fill(dueDate);
  await page.getByLabel("Time", { exact: true }).first().fill("10:00");
  await page.getByLabel("Window").fill("after 10");
  await page.getByLabel("Notes", { exact: true }).fill("Receptionist: Dana runs repeat assortments. Call Thursday after 10.");
}

const dir = tempDir("e2e-ui");
const dbPath = path.join(dir, "sdr.sqlite");
const srv = await startServer({ dbPath, env: { SEARCH_PROVIDER: "fixture" }, label: "ui" });
const api = makeClient(srv.url);
const browser = await chromium.launch({ executablePath, headless: true });
const dueDate = thursdayLocal();
const dueNow = new Date(new Date(`${dueDate}T10:05:00-08:00`).getTime()).toISOString();
let campaignUrl = null;

try {
  /* ---------------------------- desktop ---------------------------- */
  console.log(`\n=== ${c.title} — desktop 1280×800 ===`);
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await desk.newPage();
  const consoleErrors = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => consoleErrors.push(String(e)));

  await page.goto(srv.url + "/");
  await page.waitForURL(/\/research$/);
  c.ok("fresh workspace opens Research", /\/research$/.test(page.url()), page.url());
  const runBtn = page.getByRole("button", { name: "Run first research batch" });
  await runBtn.waitFor({ timeout: 20000 }).catch(() => {});
  c.ok("Run first research batch is the primary action", await runBtn.isVisible());
  const rowsText = await page.locator("body").innerText();
  c.ok("three reference rows in order", /Mary[’']s Gone Crackers[\s\S]*World Pantry[\s\S]*True Story Foods/.test(rowsText));
  await shot(page, "d01-research-fresh");

  // Fresh workspace: Workflow step 1 names the control that is on screen; empty Handoffs and Campaigns say what to do.
  await page.goto(srv.url + "/workflow");
  const step1Fresh = (await page.locator("#step-1-title").innerText().catch(() => "")).trim();
  const step1FreshText = await page.locator("#step-1").innerText().catch(() => "");
  c.ok("fresh: Workflow step 1 is Run the research, naming Run first research batch", step1Fresh === "1. Run the research" && /Run first research batch/.test(step1FreshText), { step1Fresh, step1FreshText: step1FreshText.slice(0, 300) });
  await page.goto(srv.url + "/handoffs");
  await page.getByText("No handoffs yet").waitFor({ timeout: 15000 }).catch(() => {});
  const openCalls = page.getByRole("link", { name: "Open Calls" });
  c.ok("empty Handoffs: No handoffs yet, with Open Calls", (await page.getByText("No handoffs yet").isVisible()) && (await openCalls.getAttribute("href")) === "/calls");
  // Empty Calls (pilot UC1, K12): one empty state whose primary action comes from GET /api/calls/start; opening it
  // never adds or dials (the only write is the call block the Calls screen opens on load).
  const writes = [];
  const onWrite = (r) => {
    if (r.method() !== "GET" && r.url().startsWith(srv.url) && !/\/api\/queue\/block$/.test(new URL(r.url()).pathname)) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  };
  page.on("request", onWrite);
  await page.goto(srv.url + "/calls");
  const callsStart = page.locator('[data-field="calls-start"]');
  await callsStart.waitFor({ timeout: 20000 }).catch(() => {});
  const startPrimary = page.locator('[data-action="calls-start-primary"]').first();
  const startText = (await startPrimary.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
  const startHref = await startPrimary.getAttribute("href").catch(() => null);
  c.ok(
    "empty Calls: one empty state with one primary action into Research (Review N eligible in <search> or Find plants)",
    (await page.locator("[data-empty-state]").count()) === 1 && (/^Review \d+ eligible in .+/.test(startText) || startText === "Find plants") && /^\/research/.test(startHref ?? "") && (await page.locator("main .btn-primary").count()) === 1,
    { startText, startHref, emptyStates: await page.locator("[data-empty-state]").count() },
  );
  await shot(page, "d00-calls-empty");
  page.off("request", onWrite);
  c.ok("empty Calls wrote nothing (no add, no dial)", writes.length === 0, writes);
  await page.goto(srv.url + "/campaigns");
  await page.getByText("No campaigns yet").waitFor({ timeout: 15000 }).catch(() => {});
  const campPrimary = page.locator("[data-empty-state] a.btn-primary").first();
  c.ok(
    "empty Campaigns: one entry into Research (the Calls start primary)",
    (await page.getByText("No campaigns yet").isVisible()) && (await page.locator("[data-empty-state]").count()) === 1 && /^\/research/.test((await campPrimary.getAttribute("href").catch(() => "")) ?? ""),
    { primary: await campPrimary.innerText().catch(() => null), href: await campPrimary.getAttribute("href").catch(() => null) },
  );
  await page.getByText("Create an empty campaign").click();
  await page.getByLabel("Campaign name").fill("Empty list (test)");
  await page.getByRole("button", { name: "New campaign" }).click();
  const emptyRow = page.getByRole("link", { name: "Empty list (test) — open call queue" });
  await emptyRow.waitFor({ timeout: 10000 }).catch(() => {});
  c.ok("an empty campaign is created inside the Create an empty campaign disclosure", await emptyRow.isVisible());
  await shot(page, "d01b-campaigns-empty-created");
  await page.goto(srv.url + "/research");
  await runBtn.waitFor({ timeout: 20000 });

  await runBtn.click();
  const settled = await waitFor(async () => {
    const r = await api("GET", "/api/batch");
    return r.data?.runs?.every((x) => terminal.has(x.status)) ? r.data : null;
  }, { what: "batch", timeoutMs: 180000 });
  const searchHref = (slot) => `/research/searches/${settled.runs.find((r) => r.slot === slot).savedSearchId}`;
  // A reference row's match action ("View N eligible — <company> matches"). Scoped to the Reference companies section:
  // the same href is also a history link inside a closed <details> (ResearchLists.tsx), and that list can render before
  // the reference rows (ResearchHome.tsx seeds them from /api/workspace in an effect), so an unscoped .first() could
  // resolve to the hidden history link and wait 30 s for it to become visible. Exactly one match: no .first().
  const referenceMatchLink = (slot) =>
    page.getByRole("region", { name: "Reference companies", exact: true }).locator(`a[data-field="match-action"][href="${searchHref(slot)}"]`);
  await page.waitForTimeout(2500); // UI polls every 2s
  const doneText = await page.locator("body").innerText();
  c.ok("rows show real match counts (View N eligible / Review N held / 0 matches)", (doneText.match(/\b(View \d+ eligible|Review \d+ held|0 matches|View \d+ match(es)?)\b/g) ?? []).length >= 3, doneText.slice(0, 600));
  await shot(page, "d02-research-done");

  // Open World Pantry's East Bay matches.
  await referenceMatchLink(5).click(); // World Pantry row → East Bay matches
  await page.waitForURL(/\/research\/searches\//);
  await page.waitForSelector('input[type="checkbox"][aria-label^="Select "]');
  await shot(page, "d03-world-pantry-matches");
  const pageText = await page.locator("body").innerText();
  c.ok("matches show a shared workflow phrase", /variety-pack|kitting|assembly/i.test(pageText), pageText.slice(0, 400));
  for (const name of ["Estuary Kitting", "Harbor Provisions"]) {
    await page.getByRole("checkbox", { name: new RegExp(`Select ${name}`) }).check();
  }
  const addBtn = page.getByRole("button", { name: /Add to campaign/ }).first();
  c.ok("selecting results reveals Add to campaign", await addBtn.isVisible());
  await addBtn.click();
  const dlgName = page.getByRole("dialog").locator('[data-field="campaign-name"]');
  await dlgName.waitFor({ timeout: 10000 });
  await page.waitForFunction(() => !!document.querySelector('[data-field="campaign-name"]')?.value, null, { timeout: 10000 }).catch(() => {});
  const suggested = await dlgName.inputValue();
  const commitLabel = ((await page.getByRole("dialog").locator('[data-action="create-campaign"]').innerText()) ?? "").replace(/\s+/g, " ").trim();
  c.ok("the dialog prefills the stored search name and says \"Create campaign with 2 facilities\"", suggested.length > 0 && commitLabel === "Create campaign with 2 facilities", { suggested, commitLabel });
  await dlgName.fill("Thursday East Bay block");
  await page.getByRole("dialog").getByRole("button", { name: /^Create campaign with \d+ facilit/ }).click();
  // The result stays on screen (a status note, not a timed toast) with the counts and Open call queue.
  const note = page.getByRole("region", { name: "Selection" }).locator(".status-note").filter({ hasText: /Added 2 to Thursday East Bay block/ });
  await note.waitFor({ timeout: 10000 }).catch(() => {});
  await shot(page, "d04-added-to-campaign");
  const camps = await api("GET", "/api/campaigns");
  const camp = (camps.data ?? []).find((x) => x.name === "Thursday East Bay block");
  c.ok("campaign created with the two selected sites", camp?.memberCount === 2, camps.data);
  const openQueue = note.getByRole("link", { name: "Open call queue" });
  c.ok("add result stays on screen: Added 2 … with Open call queue to that campaign's entry", (await note.isVisible()) && new RegExp(`^/campaigns/${camp?.id}\\?f=`).test((await openQueue.getAttribute("href")) ?? ""), { note: await note.innerText().catch(() => "(no note)"), href: await openQueue.getAttribute("href").catch(() => null) });
  await page.waitForTimeout(3600); // longer than any toast: the note must still be there
  c.ok("add result is persistent (not a timed toast)", await note.isVisible());
  campaignUrl = `/calls?campaign=${camp?.id}`;
  // Rows held for review are never selectable.
  c.ok("rows held for review have no checkbox", (await page.locator('[data-review] input[type="checkbox"]').count()) === 0);

  // Add Mary's lookalike from a different list into the same campaign; re-add one duplicate.
  await page.goto(srv.url + "/research");
  await referenceMatchLink(4).click(); // Mary’s Gone Crackers row → East Bay matches
  await page.waitForSelector('input[type="checkbox"][aria-label^="Select "]');
  await page.getByRole("checkbox", { name: /Select Bayline/ }).check();
  await page.getByRole("button", { name: /Add to campaign/ }).first().click();
  await page.getByRole("dialog").locator('[data-action="add-to-campaign"]').filter({ hasText: "Thursday East Bay block" }).click();
  await page.getByRole("region", { name: "Selection" }).locator(".status-note").filter({ hasText: /Thursday East Bay block/ }).waitFor({ timeout: 10000 }).catch(() => {});
  const camp2 = (await api("GET", `/api/campaigns/${camp.id}`)).data;
  c.ok("selection across lists lands in one campaign", camp2?.members?.length === 3, camp2?.members?.map((m) => m.facility.name));
  // Adding the same site again: the dialog links to its queue entry ("Already in … · Open in queue"); nothing is added.
  await page.getByRole("button", { name: /Add to campaign/ }).first().click();
  const again = page.getByRole("dialog").locator('[data-field="already-in"]').filter({ hasText: /Already in Thursday East Bay block · Open in queue/ });
  await again.waitFor({ timeout: 10000 }).catch(() => {});
  const againText = await again.innerText().catch(() => null);
  const againHref = await again.getAttribute("href").catch(() => null);
  await page.keyboard.press("Escape");
  const camp3 = (await api("GET", `/api/campaigns/${camp.id}`)).data;
  c.ok("adding the same site again shows Already in … · Open in queue and adds nothing", !!againText && new RegExp(`^/campaigns/${camp.id}\\?f=`).test(againHref ?? "") && camp3?.members?.length === 3, { note: againText, href: againHref, members: camp3?.members?.length });
  c.ok("rows held for review have no checkbox (Mary's list)", (await page.locator('[data-review] input[type="checkbox"]').count()) === 0);

  // True Story (Courage) brief, fixture mode: the site is unverified, so call prep opens with the verify question.
  const tsBriefId = settled.runs.find((r) => r.slot === 3)?.outputBriefId;
  if (tsBriefId) {
    const ts = (await api("GET", `/api/briefs/${tsBriefId}`)).data;
    await page.goto(`${srv.url}/research/briefs/${tsBriefId}`);
    const say = page.locator('[data-prep="say"]');
    await say.waitFor({ timeout: 15000 });
    const sayText = (await say.innerText()).replace(/\s+/g, " ");
    const vq = ts?.callPrep?.verifyQuestion ?? ts?.content?.talkTrack?.verifyQuestion ?? "";
    const verified = ts?.callPrep ? !ts.callPrep.verifyQuestion : ts?.content?.talkTrack?.siteVerified;
    c.ok(
      "True Story (Courage) brief opens with the site-verification question",
      verified === false ? /^Verify first/.test(sayText) && !!vq && sayText.includes(vq.slice(0, 60)) : /^Say this/.test(sayText),
      { siteVerified: verified, verifyQuestion: vq, shown: sayText.slice(0, 300) },
    );
    await shot(page, "d04b-true-story-brief");
  } else c.ok("True Story brief exists", false, settled.runs.find((r) => r.slot === 3));

  // Calls: call prep above the fold.
  await page.goto(srv.url + campaignUrl);
  const call = page.getByRole("link", { name: /^Call\b/ }).first();
  await call.waitFor({ timeout: 20000 });
  await shot(page, "d05-calls-prep");
  const callBox = await call.boundingBox();
  c.ok("Call button visible without scrolling at 1280×800", !!callBox && callBox.y + callBox.height <= 800, callBox);
  const panel = page.getByRole("region", { name: "Selected facility" });
  const panelText = await panel.innerText();
  c.ok("phone number, route type, reason and opener visible together", /\(\d{3}\) \d{3}-\d{4}/.test(panelText) && /switchboard|direct|corporate|line/i.test(panelText) && /this is .+ with Formic/i.test(panelText), panelText.slice(0, 700));
  const openerBox = await page.getByText(/this is .+ with Formic/i).first().boundingBox();
  c.ok("opener above the fold", !!openerBox && openerBox.y + openerBox.height <= 800, openerBox);
  const selectedName = await briefTitle(page);

  // Keyboard focus is visible.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const outline = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "none";
    const cs = getComputedStyle(el);
    return `${cs.outlineStyle} ${cs.outlineWidth}`;
  });
  c.ok("keyboard focus is visible", !/^none/.test(outline), outline);

  // Log a gatekeeper referral plus a callback in one save.
  await fillOutcome(page, { dueDate });
  const save = page.getByRole("button", { name: "Save & next" });
  c.ok("primary action becomes Save & next", await save.isVisible());
  await shot(page, "d06-outcome-form");
  await save.click();
  await page.getByRole("status").filter({ hasText: /Saved/ }).first().waitFor({ timeout: 15000 });
  const toast = await page.getByRole("status").filter({ hasText: /Saved/ }).first().innerText();
  c.ok("save confirms referral + callback together", /referral/i.test(toast) && /callback/i.test(toast), toast);
  await page.waitForTimeout(500);
  const nextName = await briefTitle(page);
  c.ok("advanced to the next call", nextName && nextName !== selectedName, { selectedName, nextName });
  await shot(page, "d07-after-save");

  await page.reload();
  await page.getByRole("link", { name: /^Call\b/ }).first().waitFor();
  await page.getByText(/Upcoming callbacks/).first().click();
  const upcoming = await page.getByRole("region", { name: "Not in the queue" }).or(page.locator("details").filter({ hasText: /Upcoming callbacks/ })).first().innerText();
  const shortName = selectedName.split(" — ")[0];
  c.ok("after reload the callback waits in Upcoming callbacks", upcoming.includes(shortName), upcoming.slice(0, 600));
  await shot(page, "d07b-upcoming-callbacks");
  const apiActs = (await api("GET", "/api/metrics")).data;
  c.ok("exactly one attempt recorded", apiActs?.completedAttempts === 1, apiActs);

  // Thursday 10:05 PT: the callback resurfaces with its context.
  const thu = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { "x-sdr-now": dueNow } });
  const tpage = await thu.newPage();
  await tpage.goto(srv.url + campaignUrl);
  await tpage.getByRole("link", { name: /^Call\b/ }).first().waitFor();
  const firstRow = await tpage.getByRole("list", { name: "To call" }).locator("li").first().innerText();
  c.ok("due callback is first in the queue with its time", firstRow.includes(selectedName) && /Callback · 10:00 AM PT/.test(firstRow), firstRow);
  const due = await tpage.getByRole("region", { name: "Selected facility" }).innerText();
  c.ok("callback shows the person, who referred the rep and prior notes", /Dana Example/.test(due) && /Receptionist/i.test(due) && /repeat assortments/i.test(due), due.slice(0, 800));
  await shot(tpage, "d08-callback-due-thursday");
  await thu.close();

  // Workflow tab: every step names a control and links to a working screen.
  await page.goto(srv.url + "/workflow");
  await shot(page, "d09-workflow");
  const wfLinks = await page.locator("main a[href^='/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")))]);
  let allOk = wfLinks.length >= 4;
  for (const href of wfLinks) {
    const r = await fetch(srv.url + href);
    if (r.status >= 400) allOk = false;
  }
  c.ok("Workflow tab links to working screens", allOk, wfLinks);
  const wfText = await page.locator("main").innerText();
  // After the batch, step 1 adapts: it names the controls now on the Research screen ("Open brief", "View N matches").
  c.ok(
    "Workflow tab: six steps, step 1 adapted to the completed batch",
    /1\.?\s*Reopen the research/.test(wfText) && /Open brief/.test(wfText) && /View \d+ (match|eligible)/.test(wfText) && !/Run first research batch/.test(await page.locator("#quick-start").innerText()) && /Pick up the conversation/.test(wfText) && /Save & next/.test(wfText),
    wfText.slice(0, 400),
  );
  c.ok("Workflow tab: the operating guide has its 8 chapters", (await page.locator("details[data-chapter]").count()) === 8);

  c.ok("no browser console errors on desktop", consoleErrors.length === 0, consoleErrors.slice(0, 5));
  await desk.close();

  /* ----------------------------- mobile ----------------------------- */
  console.log(`\n=== ${c.title} — phone 390×844 ===`);
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const m = await mob.newPage();
  const mErrors = [];
  m.on("pageerror", (e) => mErrors.push(String(e)));
  await m.goto(srv.url + campaignUrl);
  await m.getByRole("list", { name: "To call" }).waitFor();
  c.ok("phone: queue list without horizontal scroll", await noHorizontalScroll(m));
  await shot(m, "m01-queue");
  const more = m.getByRole("button", { name: /More/ }).or(m.locator("summary[aria-label^='More']"));
  await more.first().click();
  c.ok("phone: Handoffs, metrics and Settings reachable via More", await m.getByRole("link", { name: "Settings" }).isVisible());
  await more.first().click();

  await m.evaluate(() => window.scrollTo(0, 120));
  await m.getByRole("list", { name: "To call" }).locator("li").first().click();
  await m.getByRole("link", { name: /^Call\b/ }).first().waitFor();
  c.ok("phone: list → brief", /[?&]f=/.test(m.url()), m.url());
  const rowName = await briefTitle(m);
  c.ok("phone: brief without horizontal scroll", await noHorizontalScroll(m));
  await shot(m, "m02-brief");
  await fillOutcome(m, { dueDate });
  const mSave = m.getByRole("button", { name: "Save & next" });
  c.ok("phone: outcome form without horizontal scroll", await noHorizontalScroll(m));
  c.ok("phone: Save & next visible and not obscured", await unobscured(mSave));
  await shot(m, "m03-outcome");
  await mSave.click();
  await m.getByRole("status").filter({ hasText: /Saved/ }).first().waitFor({ timeout: 15000 });
  await shot(m, "m04-saved");
  const back = m.getByRole("button", { name: /Back|Queue/ }).or(m.getByRole("link", { name: /Back|Queue/ }));
  if (await back.first().isVisible().catch(() => false)) {
    await back.first().click();
    await m.getByRole("list", { name: "To call" }).waitFor();
    c.ok("phone: back returns to the list", !/[?&]f=/.test(m.url()) || (await m.getByRole("list", { name: "To call" }).isVisible()), m.url());
  } else c.ok("phone: back control present after save", false);
  c.ok("phone: callback stored for the facility it was logged on", ((await api("GET", "/api/followups?status=open")).data ?? []).some((f) => rowName.startsWith(f.facilityName) || f.facilityName.startsWith(rowName)), rowName);
  for (const p of ["/research", "/campaigns", "/workflow", "/settings"]) {
    await m.goto(srv.url + p);
    await m.waitForLoadState("networkidle");
    c.ok(`phone: ${p} without horizontal scroll`, await noHorizontalScroll(m));
    await shot(m, `m05${p.replace(/\//g, "-")}`);
  }
  c.ok("no page errors on phone", mErrors.length === 0, mErrors.slice(0, 5));
  await mob.close();
} catch (e) {
  c.ok("UI scenario completed without exceptions", false, String(e?.stack ?? e));
} finally {
  await browser.close();
  await srv.stop();
}

fs.mkdirSync(path.join(ROOT, "test-results"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "test-results", "e2e-ui.json"), JSON.stringify({ shots: SHOTS, results: c.results }, null, 2));
const failed = c.failed;
console.log(`\n${c.results.length - failed.length}/${c.results.length} checks passed · screenshots in ${SHOTS}`);
if (failed.length) process.exit(1);
