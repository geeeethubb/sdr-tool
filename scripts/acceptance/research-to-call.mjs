// Research-to-call acceptance (docs/audit/Formic_SDR_Claude_Code_System_Prompt.md §6.3) in a real browser.
//
//   npm run build && npm run acceptance:flow        (node scripts/acceptance/research-to-call.mjs [--shots <dir>])
//
// One temp workspace (NEW database under os.tmpdir(), `next start` on a free port, never 3000; ./data is never
// opened) researched through the local mock of the Anthropic API, scenario "observed" (TEST DATA with held, linked and
// eligible records). In Chrome/Edge via playwright-core, the rep:
//   1. filters the snack/bakery matches, selects a result, changes the filter so it is hidden (the bar says
//      "1 selected row hidden by filters"; Review selection lists the actual selection; Show them reveals it),
//      restores the filters, opens a facility and comes back (URL, filter and selection kept);
//   2. adds every eligible result to a test campaign twice (added / already-present counts, no duplicates, the
//      persistent result with Open call queue) and checks held (Best 30, World Pantry's site) and mapped (linked TCHO
//      record) handling — in the API response and on screen;
//   3. covers blocked and unavailable routes without dialing: Call is a tel: link that is never followed (Copy number
//      logs a dial, not an attempt), a do-not-contact account leaves the queue and shows "Do not contact", a
//      disconnected number is retired;
//   4. logs a gatekeeper referral plus a dated Pacific-time callback, reloads (the callback waits under Upcoming
//      callbacks), and at the due time (x-sdr-now clock override, honored only by the spawned test server) resumes the
//      referred contact first in the queue with who referred them and the prior notes, then books a meeting;
//   5. checks the drafted handoff (summary + Download CSV + Export CSV) and that Pilot metrics counted every saved
//      call exactly once (attempts, reached a person, next step; dials separate).
// Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md QA3): the new labels (View N eligible, the "{n} selected" toggle and
// panel, the dialog's prefilled name and "Create campaign with N facilities", Open call queue → /campaigns/<id>?f=…,
// a repeat add → "Already in … · Open in queue" with one membership each); returning-rep checks (the callback banner's
// person, referrer, time and zone, the same four on the upcoming row, the prior note once and above the opener, Save &
// next saving once on a double click, campaign Attempts = metrics Completed attempts = saved outcomes, the handoff's
// agreed next step and research to verify, an unassigned owner reading "Unassigned"); campaign scope switching (K38);
// and the populated Calls captures at 1366x768, 840x900 and 390x844 with their geometry in <shots>/populated.json
// (dial block, banner, prep spacing, the last queue item reachable on a phone), read by pilot-capture.mjs --check.
// Results: test-results/acceptance/research-to-call.json, screenshots in test-results/acceptance/r2c (or --shots).
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { Checks, ROOT, eligibleOf, findChrome, laToUtc, newContext, nextWeekdayLocalDate, requireBuild, squish, startWorkspace, watchErrors, writeResults } from "./lib.mjs";

const shotsArg = process.argv.indexOf("--shots");
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(ROOT, "test-results", "acceptance", "r2c");
fs.mkdirSync(SHOTS, { recursive: true });
const buildId = requireBuild();
const executablePath = findChrome();
if (!executablePath) {
  console.error("No Chrome/Edge found; set CHROME_PATH");
  process.exit(2);
}

const c = new Checks("Research-to-call (spec §6.3) · real browser · temp DB · mock Anthropic (observed)");
const errors = [];
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
const CAMPAIGN = "R2C test campaign";

console.log(`\n=== ${c.title} (build ${buildId}) ===`);
const ws = await startWorkspace({ label: "r2c", scenario: "observed" });
const api = () => ws.api;
const browser = await chromium.launch({ executablePath, headless: true });
const metricsTrail = [];
async function metricsNow(label) {
  const m = (await api()("GET", "/api/metrics")).data;
  metricsTrail.push({ after: label, completedAttempts: m?.completedAttempts, reached: m?.reachedPerson?.count, nextStep: m?.openedNextStep?.count, dials: m?.dialsOpened });
  return m;
}


/* ---------------- Pilot pass helpers (QA3) ---------------- */

const POPULATED_SIZES = [
  { width: 1366, height: 768 },
  { width: 840, height: 900 },
  { width: 390, height: 844 },
];
const populated = { generatedAt: null, buildId, sizes: {} };

/** Geometry of the populated Calls panel (dial block, banner, prep spacing), measured in the page. */
function measurePopulatedPanel() {
  const r = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY), left: Math.round(b.left), right: Math.round(b.right), height: Math.round(b.height) };
  };
  const t = (el) => (el?.innerText ?? "").replace(/\s+/g, " ").trim();
  const panel = document.querySelector('[aria-label="Selected facility"]') ?? document;
  const dial = panel.querySelector('[data-field="dial-block"]');
  const num = panel.querySelector('[data-prep="number"]');
  const route = panel.querySelector('[data-prep="route-line"]');
  // The element that holds the number (and its Call / Copy buttons): the route line must be its next sibling.
  let numRow = num;
  while (numRow && numRow.parentElement && numRow.parentElement !== dial) numRow = numRow.parentElement;
  const say = panel.querySelector('[data-prep="say"]');
  const logBtn = [...panel.querySelectorAll("button")].find((b) => /^(Log outcome|Next call)$/.test(t(b)));
  let actions = logBtn?.parentElement ?? null;
  while (actions && actions.parentElement && actions.parentElement !== say?.closest("section, article, div[aria-label]") && getComputedStyle(actions).borderTopStyle === "none" && actions !== panel) actions = actions.parentElement;
  const acs = actions ? getComputedStyle(actions) : null;
  const banner = panel.querySelector('[data-field="callback-banner"]');
  const bannerLines = banner ? [...banner.querySelectorAll(":scope > p")].map(t) : [];
  const vw = innerWidth;
  const spaceTask = vw <= 720 ? 28 : 32;
  const sayR = r(say);
  const actR = r(actions);
  return {
    viewport: { width: innerWidth, height: innerHeight },
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    number: { text: t(num), rect: r(num) },
    routeLine: { text: t(route), rect: r(route) },
    routeDirectlyUnderNumber: !!numRow && !!route && numRow.nextElementSibling === route,
    numberRouteRoleGrouped: !!dial && !!num && !!route && dial.contains(num) && dial.contains(route) && /^(Company line|Corporate office|Site switchboard|Direct line|Referral|Email|Web contact form)\b/.test(t(route)) && (/Ask (for|who)/.test(t(route)) || /^Direct line · .+/.test(t(route))),
    say: { text: t(say).slice(0, 300), rect: sayR, background: say ? getComputedStyle(say).backgroundColor : null },
    actions: { rect: actR, borderTop: acs ? `${acs.borderTopWidth} ${acs.borderTopStyle}` : null, hairline: !!acs && acs.borderTopStyle !== "none" && parseFloat(acs.borderTopWidth) > 0 },
    gapSayToActions: sayR && actR ? actR.top - sayR.bottom : null,
    spaceTask,
    banner: banner ? { lines: bannerLines, rect: r(banner) } : null,
    bannerLine2PersonAndReferrer: bannerLines.length >= 2 && /\S/.test(bannerLines[1]) && /Referred by /.test(bannerLines[1]) && !/^Referred by/.test(bannerLines[1]),
  };
}

async function capturePopulated(dueNow, campaignId) {
  populated.generatedAt = new Date().toISOString();
  const members = (await api()("GET", `/api/campaigns/${campaignId}`)).data?.members ?? [];
  for (const size of POPULATED_SIZES) {
    const key = `${size.width}x${size.height}`;
    const phone = size.width < 600;
    const ctx = await newContext(browser, { viewport: size, isMobile: phone, hasTouch: phone, extraHTTPHeaders: { "x-sdr-now": dueNow } });
    const pg = await ctx.newPage();
    watchErrors(pg, errors);
    const out = { size: key };
    try {
      await pg.goto(`${ws.srv.url}/campaigns/${campaignId}`);
      const list = pg.getByRole("list", { name: "To call" });
      await list.waitFor({ timeout: 20000 });
      // The first queue item is the due callback: open it (a phone shows the list first).
      const first = list.locator("li a[data-qrow], li a").first();
      if (phone) {
        await first.click();
        await pg.getByRole("region", { name: "Selected facility" }).getByRole("heading", { level: 2 }).waitFor({ timeout: 15000 });
      }
      await pg.locator('[data-field="dial-block"]').first().waitFor({ timeout: 15000 });
      await pg.waitForTimeout(300);
      out.panel = await pg.evaluate(measurePopulatedPanel);
      await pg.screenshot({ path: path.join(SHOTS, `populated--${key}.png`) });
      await pg.screenshot({ path: path.join(SHOTS, `populated--${key}--full.png`), fullPage: true });
      if (phone) {
        // K37: the last queue item and its outcome controls are reachable above the bottom bar / safe-area inset.
        await pg.goto(`${ws.srv.url}/campaigns/${campaignId}`);
        await list.waitFor({ timeout: 20000 });
        const last = list.locator(":scope > li").last();
        await last.scrollIntoViewIfNeeded();
        await pg.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await pg.waitForTimeout(250);
        const reach = await last.evaluate((li) => {
          const b = li.getBoundingClientRect();
          // Anything fixed at the bottom of the screen (tab bar, sticky actions) that could cover the row.
          const fixed = [...document.querySelectorAll("body *")].filter((el) => {
            const cs = getComputedStyle(el);
            if (cs.position !== "fixed" && cs.position !== "sticky") return false;
            const r = el.getBoundingClientRect();
            return r.height > 0 && r.bottom >= innerHeight - 2 && r.top > innerHeight / 2;
          });
          const coverTop = fixed.length ? Math.min(...fixed.map((el) => el.getBoundingClientRect().top)) : innerHeight;
          return { name: (li.innerText ?? "").split("\n")[0].trim().slice(0, 80), top: Math.round(b.top), bottom: Math.round(b.bottom), coverTop: Math.round(coverTop), reachable: b.top >= 0 && b.bottom <= coverTop + 0.5 };
        });
        out.lastItem = reach;
        await pg.screenshot({ path: path.join(SHOTS, `populated-last-item--${key}.png`) });
        await last.locator("a").first().click();
        const panel = pg.getByRole("region", { name: "Selected facility" });
        await panel.getByRole("heading", { level: 2 }).waitFor({ timeout: 15000 });
        const call = panel.getByRole("link", { name: /^Call$/ }).or(panel.getByRole("link", { name: /Call/ })).first();
        const log = panel.getByRole("button", { name: "Log outcome" }).first();
        const ctlReach = async (loc) => {
          if (!(await loc.count())) return { found: false };
          await loc.scrollIntoViewIfNeeded();
          await pg.waitForTimeout(150);
          return loc.evaluate((el) => {
            const b = el.getBoundingClientRect();
            const fixed = [...document.querySelectorAll("body *")].filter((x) => {
              const cs = getComputedStyle(x);
              if (cs.position !== "fixed" && cs.position !== "sticky") return false;
              if (x.contains(el)) return false;
              const r = x.getBoundingClientRect();
              return r.height > 0 && r.bottom >= innerHeight - 2 && r.top > innerHeight / 2;
            });
            const coverTop = fixed.length ? Math.min(...fixed.map((x) => x.getBoundingClientRect().top)) : innerHeight;
            return { found: true, top: Math.round(b.top), bottom: Math.round(b.bottom), coverTop: Math.round(coverTop), reachable: b.top >= 0 && b.bottom <= coverTop + 0.5 };
          });
        };
        out.lastItemCall = await ctlReach(call);
        out.lastItemLogOutcome = await ctlReach(log);
        if (await log.count()) {
          await log.click();
          const save = pg.getByRole("button", { name: "Save & next" });
          await save.waitFor({ timeout: 10000 });
          out.lastItemSave = await ctlReach(save);
          await pg.screenshot({ path: path.join(SHOTS, `populated-last-item-form--${key}.png`) });
        }
      }
    } catch (e) {
      out.error = String(e?.message ?? e).slice(0, 400);
    } finally {
      await ctx.close().catch(() => {});
    }
    populated.sizes[key] = out;
  }
  fs.writeFileSync(path.join(SHOTS, "populated.json"), JSON.stringify(populated, null, 2));
  for (const [key, o] of Object.entries(populated.sizes)) {
    const p = o.panel ?? {};
    c.ok(`populated Calls ${key}: the routing instruction sits directly under the number, with route type and role`, p.routeDirectlyUnderNumber === true && p.numberRouteRoleGrouped === true, { route: p.routeLine?.text, error: o.error });
    c.ok(`populated Calls ${key}: ≥ ${p.spaceTask ?? 32}px and a hairline between the opener and the outcome controls`, typeof p.gapSayToActions === "number" && p.gapSayToActions >= (p.spaceTask ?? 32) && p.actions?.hairline === true, { gap: p.gapSayToActions, border: p.actions?.borderTop });
    c.ok(`populated Calls ${key}: due banner line 2 carries the person and the referrer`, p.bannerLine2PersonAndReferrer === true, p.banner?.lines);
    if (key === "390x844") {
      c.ok("phone: the last queue item, its Call and Log outcome controls and the form's Save are reachable (K37)", !!o.lastItem?.reachable && !!o.lastItemCall?.reachable && !!o.lastItemLogOutcome?.reachable && !!o.lastItemSave?.reachable, { lastItem: o.lastItem, call: o.lastItemCall, log: o.lastItemLogOutcome, save: o.lastItemSave });
    }
    c.ok(`populated Calls ${key}: no horizontal page scroll`, p.overflowX === false, p.overflowX);
  }
  void members;
}

/** Book a meeting with the territory rep left blank on the campaign's current call; the handoff owner reads Unassigned. */
async function bookUnassigned(campaignId) {
  const pg = await (await newContext(browser, { viewport: { width: 1280, height: 800 } })).newPage();
  watchErrors(pg, errors);
  try {
    await pg.goto(`${ws.srv.url}/campaigns/${campaignId}`);
    const panel = pg.getByRole("region", { name: "Selected facility" });
    await panel.getByRole("heading", { level: 2 }).waitFor({ timeout: 20000 });
    const name = squish(await panel.getByRole("heading", { level: 2 }).innerText());
    await panel.getByRole("button", { name: "Log outcome" }).click();
    await pg.getByRole("button", { name: "Meeting booked", exact: true }).click();
    await pg.getByLabel("Date", { exact: true }).first().fill(nextWeekdayLocalDate(3));
    await pg.getByLabel("Time", { exact: true }).first().fill("11:00");
    const placeholder = await pg.getByLabel("Territory rep").getAttribute("placeholder");
    await pg.getByLabel("Automation interest").fill("Case erecting (test)");
    await pg.getByRole("button", { name: "Save & next" }).click();
    await pg.getByRole("status").filter({ hasText: /meeting/ }).first().waitFor({ timeout: 15000 });
    await pg.goto(`${ws.srv.url}/handoffs`);
    const short = name.split(" — ")[0];
    const row = pg.locator("tbody tr").filter({ hasText: short }).first();
    await row.waitFor({ timeout: 15000 });
    const rowText = squish(await row.innerText());
    await row.getByRole("link").first().click();
    await pg.waitForURL(/\/handoffs\/[^/]+$/);
    await pg.locator("dt[data-summary]").first().waitFor({ timeout: 15000 });
    const owner = squish(await pg.locator('[data-field="owner"]').first().innerText().catch(() => ""));
    await shot(pg, "11-handoff-unassigned");
    return { ok: /Unassigned/.test(rowText) && /^Unassigned/.test(owner) && placeholder === "Unassigned", facility: name, rowText, owner, placeholder };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 300) };
  } finally {
    await pg.context().close().catch(() => {});
  }
}

/** K38: switch the Calls scope between two campaigns and back; each shows its own items, no stale rows. */
async function scopeSwitch(campA, campB) {
  if (!campB) {
    c.ok("scope switching: a second campaign exists", false, campB);
    return;
  }
  const pg = await (await newContext(browser, { viewport: { width: 1280, height: 800 } })).newPage();
  watchErrors(pg, errors);
  try {
    await pg.goto(`${ws.srv.url}/calls`);
    const scope = pg.locator("#calls-scope");
    await scope.waitFor({ timeout: 20000 });
    const membersA = ((await api()("GET", `/api/campaigns/${campA}`)).data?.members ?? []).map((m) => m.facility.name.split(" — ")[0]);
    const listText = async () => squish(await pg.getByRole("list", { name: "To call" }).innerText({ timeout: 4000 }).catch(() => ""));
    await scope.selectOption(campA);
    await pg.getByRole("list", { name: "To call" }).waitFor({ timeout: 15000 }).catch(() => {});
    await pg.waitForTimeout(500);
    const a1 = await listText();
    await scope.selectOption(campB);
    await pg.locator("[data-empty-state]").first().waitFor({ timeout: 15000 }).catch(() => {});
    await pg.waitForTimeout(500);
    const b1 = { list: await listText(), empty: await pg.locator("[data-empty-state]").count() };
    await scope.selectOption(campA);
    await pg.getByRole("list", { name: "To call" }).waitFor({ timeout: 15000 }).catch(() => {});
    await pg.waitForTimeout(500);
    const a2 = await listText();
    await shot(pg, "12-scope-switch");
    const aHasOwn = a1.length > 0 && membersA.some((n) => a1.includes(n));
    c.ok(
      "scope switching (K38): each campaign shows its own items, the empty one its empty state, no stale rows after switching back",
      aHasOwn && b1.list === "" && b1.empty === 1 && a2 === a1,
      { a1: a1.slice(0, 200), b1, a2: a2.slice(0, 200) },
    );
  } catch (e) {
    c.ok("scope switching (K38) ran", false, String(e?.message ?? e).slice(0, 300));
  } finally {
    await pg.context().close().catch(() => {});
  }
}

try {
  const snackId = ws.bySlot[4]?.savedSearchId;
  const wpBriefId = ws.bySlot[2]?.outputBriefId;
  c.ok("batch finished with the snack search and World Pantry's brief", !!snackId && !!wpBriefId, ws.batch.runs.map((r) => [r.slot, r.status]));
  const snack = (await api()("GET", `/api/searches/${snackId}`)).data;
  const rows = snack?.results ?? [];
  const eligible = rows.filter(eligibleOf);
  const held = rows.filter((r) => r.reviewStatus === "needs_review");
  const linked = rows.filter((r) => r.reviewStatus === "linked" || r.facility?.reviewStatus === "linked");
  const byName = (re) => rows.find((r) => re.test(r.facility.name));
  const firebrand = byName(/^Firebrand/);
  const bayline = byName(/^Bayline/);
  c.ok("observed data: eligible, held and linked rows to work with", eligible.length >= 3 && held.length >= 1 && linked.length >= 1 && !!firebrand && !!bayline, {
    eligible: eligible.map((r) => r.facility.name),
    held: held.map((r) => r.facility.name),
    linked: linked.map((r) => r.facility.name),
  });

  const ctx = await newContext(browser, { viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  const nonHttp = [];
  page.on("request", (r) => {
    if (!/^(https?|data|blob):/.test(r.url())) nonHttp.push(r.url());
  });

  /* ---------------- 1. Filter, select, hide, review, restore, open a facility and return ---------------- */
  await page.goto(ws.srv.url + "/research");
  const viewMatches = page.locator(`a[data-field="match-action"][href^="/research/searches/${snackId}"]`).or(page.getByRole("link", { name: /^View \d+ (eligible|match(es)?)\b.*Mary/ }));
  await viewMatches.first().waitFor({ timeout: 20000 });
  const vmText = squish(await viewMatches.first().innerText());
  await viewMatches.first().click();
  await page.waitForURL(new RegExp(`/research/searches/${snackId}$`));
  const searchUrl = page.url();
  const list = page.getByRole("list", { name: "Matches" });
  await list.waitFor();
  const shown = () => list.locator(":scope > li").count();
  c.ok("Research → View N eligible opens the snack/bakery matches", (await shown()) === eligible.length && /^View \d+ eligible\b/.test(vmText), { vmText, shown: await shown(), eligible: eligible.length });

  const filter = page.getByRole("searchbox", { name: "Filter matches" });
  await filter.fill("Firebrand");
  await page.waitForTimeout(200);
  c.ok("text filter narrows the list to Firebrand", (await shown()) === 1 && (await list.innerText()).includes("Firebrand"), await shown());
  const fbBox = page.getByRole("checkbox", { name: `Select ${firebrand.facility.name}` });
  await fbBox.check();
  const bar = page.getByRole("region", { name: "Selection" });
  await bar.waitFor();
  await filter.fill("Bayline");
  await page.waitForTimeout(200);
  const hiddenNote = bar.locator('[data-field="hidden-selection"]');
  c.ok(
    "changing the filter hides the selected row: the bar says 1 hidden by filters",
    (await shown()) === 1 && (await list.innerText()).includes("Bayline") && /1 hidden by filters/.test(await hiddenNote.innerText().catch(() => "")),
    { shown: await shown(), note: await hiddenNote.innerText().catch(() => null) },
  );
  const barText = squish(await bar.innerText());
  c.ok("the bar is one compact line: \"1 selected\" and Add to campaign, no will-add sentence", /^1 selected\b/.test(squish(await bar.locator('[data-action="selection-toggle"]').innerText())) && !/adds \d+ facilit/i.test(barText) && (await bar.locator('[data-field="will-add"]').count()) === 0, barText);
  await bar.locator('[data-action="selection-toggle"]').click();
  const review = page.getByRole("list", { name: "Selected facilities" });
  await review.waitFor();
  const reviewText = squish(await review.innerText());
  c.ok("Review selection lists the actual selection (and marks it hidden by filters)", reviewText.includes(firebrand.facility.name) && /hidden by filters/.test(reviewText) && (await review.locator("li").count()) === 1, reviewText);
  await bar.getByRole("button", { name: "Show them" }).click();
  await page.waitForTimeout(200);
  c.ok("Show them reveals the hidden selected row, marked outside these filters", (await shown()) === 2 && /Selected · outside these filters/.test(await list.innerText()), await shown());
  await shot(page, "01-hidden-selection-reviewed");
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await page.waitForTimeout(200);
  c.ok("Clear filters restores every eligible row with the selection kept", (await shown()) === eligible.length && (await fbBox.isChecked()) && !(await hiddenNote.isVisible().catch(() => false)), { shown: await shown() });

  // A filter that must survive the trip to a facility and back.
  const peerChip = page.getByRole("group", { name: "Match kind" }).getByRole("button", { name: /^Company peer\b/ });
  await peerChip.click();
  await page.waitForTimeout(200);
  const peersShown = await shown();
  await list.getByRole("link", { name: firebrand.facility.name, exact: true }).click();
  await page.waitForURL(/\/facilities\//);
  await page.getByRole("heading", { level: 1 }).waitFor();
  c.ok("the facility name opens the facility record (with the search it came from)", page.url().includes(`/facilities/${firebrand.facility.id}`) && page.url().includes(`from=search%3A${snackId}`), page.url());
  await shot(page, "02-facility-from-matches");
  const back = page.getByRole("button", { name: /^Back\b/ }).first();
  const backText = squish(await back.innerText());
  await back.click();
  await page.waitForURL(searchUrl);
  await list.waitFor();
  await page.waitForTimeout(300);
  c.ok(
    "Back returns to the same search URL with the filter and the selection kept",
    page.url() === searchUrl && (await peerChip.getAttribute("aria-pressed")) === "true" && (await shown()) === peersShown && (await fbBox.isChecked()),
    { backText, url: page.url(), pressed: await peerChip.getAttribute("aria-pressed"), shown: await shown(), peersShown },
  );
  await page.getByRole("button", { name: "Clear filters" }).first().click();

  /* ---------------- 2. Add eligible results to a test campaign, twice ---------------- */
  await page.getByRole("checkbox", { name: new RegExp(`^Select all ${eligible.length} shown$`) }).check();
  await bar.getByRole("button", { name: /Add to campaign/ }).click();
  const dialog = page.getByRole("dialog");
  const nameField = dialog.locator('[data-field="campaign-name"]');
  await nameField.waitFor({ timeout: 15000 });
  await page.waitForFunction(() => !!document.querySelector('[data-field="campaign-name"]')?.value, null, { timeout: 15000 }).catch(() => {});
  const prefilled = await nameField.inputValue();
  const commitBtn = dialog.locator('[data-action="create-campaign"]');
  const commitText = squish(await commitBtn.innerText());
  c.ok("the dialog's name is prefilled with the stored search name; the commit says what will be added", prefilled === snack.name.slice(0, 80) && commitText === `Create campaign with ${eligible.length} ${eligible.length === 1 ? "facility" : "facilities"}`, { prefilled, stored: snack.name, commitText });
  await nameField.fill(CAMPAIGN);
  const createReqs = [];
  const onReq = (r) => {
    if (r.method() === "POST" && /\/api\/campaigns(\/[^/]+\/members)?$/.test(new URL(r.url()).pathname)) createReqs.push({ path: new URL(r.url()).pathname, body: r.postDataJSON?.() ?? null });
  };
  page.on("request", onReq);
  await commitBtn.click();
  const note = bar.locator(".status-note");
  await note.filter({ hasText: CAMPAIGN }).waitFor({ timeout: 15000 });
  const note1 = squish(await note.innerText());
  const camp = ((await api()("GET", "/api/campaigns")).data ?? []).find((x) => x.name === CAMPAIGN);
  const members1 = (await api()("GET", `/api/campaigns/${camp?.id}`)).data?.members ?? [];
  c.ok(`first add: "Added ${eligible.length} to ${CAMPAIGN}" and every eligible facility is a member`, note1.startsWith(`Added ${eligible.length} to ${CAMPAIGN}`) && members1.length === eligible.length && eligible.every((r) => members1.some((m) => m.facility.id === r.facility.id)), {
    note1,
    members: members1.map((m) => m.facility.name),
  });
  c.ok("one create request: POST /api/campaigns with facilityIds and a requestKey (no separate members POST)", createReqs.length === 1 && createReqs[0].path === "/api/campaigns" && Array.isArray(createReqs[0].body?.facilityIds) && /^[A-Za-z0-9_-]{8,100}$/.test(createReqs[0].body?.requestKey ?? ""), createReqs);
  const openQueue = note.getByRole("link", { name: "Open call queue" });
  const oqHref = await openQueue.getAttribute("href");
  c.ok("the result offers Open call queue on that campaign's entry (/campaigns/<id>?f=<facility>)", new RegExp(`^/campaigns/${camp?.id}\\?f=fac_`).test(oqHref ?? "") && eligible.some((r) => (oqHref ?? "").endsWith(`f=${r.facility.id}`)), oqHref);
  await shot(page, "03-added-to-campaign");
  // A repeat add: every selected facility is already there, so the dialog links to the queue instead of adding.
  createReqs.length = 0;
  await bar.getByRole("button", { name: /Add to campaign/ }).click();
  const already = dialog.locator(`[data-field="already-in"][data-campaign-id="${camp.id}"]`);
  await already.waitFor({ timeout: 15000 });
  const alreadyText = squish(await already.innerText());
  const alreadyHref = await already.getAttribute("href");
  await page.keyboard.press("Escape");
  page.off("request", onReq);
  const members2 = (await api()("GET", `/api/campaigns/${camp?.id}`)).data?.members ?? [];
  const ids2 = members2.map((m) => m.facility.id);
  c.ok(
    `repeat add: "Already in ${CAMPAIGN} · Open in queue", nothing posted, one membership each`,
    alreadyText === `Already in ${CAMPAIGN} · Open in queue` && new RegExp(`^/campaigns/${camp.id}\\?f=`).test(alreadyHref ?? "") && createReqs.length === 0 && members2.length === eligible.length && new Set(ids2).size === ids2.length,
    { alreadyText, alreadyHref, posts: createReqs, members: members2.length },
  );
  await note.getByRole("link", { name: "Open call queue" }).click();
  await page.waitForURL(new RegExp(`/campaigns/${camp.id}\\?f=`));
  const queueOk = await page.getByRole("list", { name: "To call" }).waitFor({ timeout: 20000 }).then(() => true, () => false);
  c.ok("Open call queue opens that campaign's call queue", queueOk && (await page.getByRole("list", { name: "To call" }).locator(":scope > li").count()) === eligible.length, page.url());

  // Held and mapped: a held record and a record linked to its same-site twin (API — the list offers no checkbox).
  const heldRow = held.find((r) => /^Best \d+/.test(r.facility.name)) ?? held[0];
  const add3 = (await api()("POST", `/api/campaigns/${camp.id}/members`, { facilityIds: [heldRow.facility.id, linked[0].facility.id], fromSearchId: snackId })).data;
  c.ok("held: a record that needs review is held back with its reason; a linked record maps to its site (already present)", add3?.added === 0 && add3?.held?.length === 1 && add3.held[0].facilityId === heldRow.facility.id && !!add3.held[0].reason && add3?.mapped?.length === 1 && add3?.alreadyPresent === 1 && add3?.campaign?.members?.length === eligible.length, {
    added: add3?.added,
    alreadyPresent: add3?.alreadyPresent,
    held: add3?.held,
    mapped: add3?.mapped,
  });
  // On screen: the held facility's record offers no add (the reason is shown instead).
  await page.goto(`${ws.srv.url}/facilities/${heldRow.facility.id}`);
  const addBtn = page.getByRole("button", { name: "Add to campaign" }).first();
  await addBtn.waitFor({ timeout: 15000 });
  const blocked = squish(await page.locator('[data-field="add-blocked"]').first().innerText().catch(() => ""));
  c.ok("a held facility record shows Add to campaign disabled with the reason in words", (await addBtn.isDisabled()) && /held for review|confirm this site/i.test(blocked), blocked);
  // World Pantry's brief: its unverified Newark site is held, so Add to campaign is disabled with the reason in words
  // (as on the facility record); an eligible site is added.
  const wpFacility = (await api()("GET", `/api/briefs/${wpBriefId}`)).data?.facilityId ?? null;
  const wpStatus = wpFacility ? (await api()("GET", `/api/facilities/${wpFacility}`)).data?.facility?.reviewStatus : null;
  await page.goto(`${ws.srv.url}/research/briefs/${wpBriefId}`);
  const prepSec = page.locator("#reference-contact, #call-prep").first();
  await prepSec.waitFor({ timeout: 20000 });
  const briefAdd = prepSec.getByRole("button", { name: /Add to campaign/ });
  await briefAdd.waitFor({ timeout: 10000 }).catch(() => {});
  if (wpFacility && (await briefAdd.count())) {
    if (wpStatus === "needs_review") {
      const bblocked = prepSec.locator('[data-field="add-blocked"]').first();
      await bblocked.waitFor({ timeout: 15000 }).catch(() => {});
      const btxt = squish(await bblocked.innerText().catch(() => ""));
      c.ok(
        "from World Pantry's brief, Add to campaign is disabled for the held site with the reason in words (not silently added)",
        (await briefAdd.isDisabled()) && /held for review/i.test(btxt) && /confirm this site/i.test(btxt),
        { reviewStatus: wpStatus, note: btxt },
      );
    } else {
      await briefAdd.click();
      await page.getByRole("dialog").getByRole("button", { name: new RegExp(CAMPAIGN) }).click();
      const bnote = prepSec.locator(".status-note");
      await bnote.waitFor({ timeout: 15000 });
      const btxt = squish(await bnote.innerText());
      c.ok("from World Pantry's brief, Add to campaign adds its eligible site", /Added 1 to/.test(btxt), { reviewStatus: wpStatus, note: btxt });
    }
    await shot(page, "04-brief-add-held");
  } else c.ok("World Pantry's brief offers Add to campaign for its site record", false, { wpFacility, buttons: await briefAdd.count() });
  const membersAfterHeld = (await api()("GET", `/api/campaigns/${camp.id}`)).data?.members ?? [];
  c.ok("held facilities never became campaign members", membersAfterHeld.length === eligible.length + (wpStatus === "needs_review" || !wpFacility ? 0 : 1) && !membersAfterHeld.some((m) => m.facility.id === heldRow.facility.id), membersAfterHeld.map((m) => m.facility.name));

  /* ---------------- 3. Routes without dialing: dial vs attempt, do not contact, disconnected ---------------- */
  // Blocked: mark one member's account do not contact on its record before the call block.
  const dncTarget = eligible.find((r) => /Ashby/.test(r.facility.name)) ?? eligible[eligible.length - 1];
  await page.goto(`${ws.srv.url}/facilities/${dncTarget.facility.id}`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  const dncSummary = page.locator("summary#dnc-h");
  await dncSummary.click();
  const dncBody = page.locator('section[aria-labelledby="dnc-h"]');
  await dncBody.getByRole("button", { name: "Mark do not contact" }).click();
  await dncBody.getByLabel("Reason").fill("Asked not to be called (test)");
  await dncBody.getByRole("button", { name: "Mark do not contact" }).click();
  await page.getByText("Suppressed in every campaign").first().waitFor({ timeout: 10000 });
  c.ok("blocked: the account is marked Do not contact on its record", await page.getByText("Suppressed in every campaign").first().isVisible());

  await metricsNow("start");
  await page.goto(`${ws.srv.url}/campaigns/${camp.id}`);
  const toCall = page.getByRole("list", { name: "To call" });
  await toCall.waitFor({ timeout: 20000 });
  const panel = page.getByRole("region", { name: "Selected facility" });
  await panel.getByRole("heading", { level: 2 }).waitFor();
  await shot(page, "05-call-queue");
  const queueText = squish(await toCall.innerText());
  c.ok("blocked: the do-not-contact facility is not in the call queue", !queueText.includes(dncTarget.facility.name.split(" — ")[0]), queueText.slice(0, 400));
  const tels = await page.locator('a[href^="tel:"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  c.ok("Call is a tel: link with an E.164 number (never followed by this test)", tels.length > 0 && tels.every((h) => /^tel:\+1\d{10}/.test(h ?? "")), tels);
  await panel.getByRole("button", { name: "Copy number" }).click();
  await panel.getByText("Logged as a dial, not an attempt.").waitFor({ timeout: 10000 });
  const m0 = await metricsNow("copy number");
  c.ok("Copy number logs a dial, not an attempt", m0?.completedAttempts === 0 && m0?.dialsOpened >= 1, m0);

  /* ---------------- 4. Referral + callback, reload, resume at the due time, meeting ---------------- */
  const first = squish(await panel.getByRole("heading", { level: 2 }).innerText());
  const dueDate = nextWeekdayLocalDate(4); // Thursday, Pacific
  await panel.getByRole("button", { name: "Log outcome" }).click();
  await page.getByRole("button", { name: "Gatekeeper", exact: true }).click();
  const refButtons = page.getByRole("button", { name: /^\s*Referral\s*$/ });
  await refButtons.nth((await refButtons.count()) - 1).click();
  await page.getByLabel("Ask for (name)").fill("Dana Example");
  await page.getByLabel("Role/title").fill("Plant manager");
  await page.getByLabel("Referrer role").fill("Receptionist");
  await page.getByRole("button", { name: "Add callback" }).click();
  await page.getByLabel("Date", { exact: true }).first().fill(dueDate);
  await page.getByLabel("Time", { exact: true }).first().fill("10:00");
  await page.getByLabel("Window").fill("after 10");
  await page.getByLabel("Notes", { exact: true }).fill("Receptionist: Dana owns the bagging-to-case step. Call Thursday after 10.");
  await shot(page, "06-referral-callback-form");
  await page.getByRole("button", { name: "Save & next" }).click();
  const saved = page.getByRole("status").filter({ hasText: /^Saved/ }).first();
  await saved.waitFor({ timeout: 15000 });
  const savedText = squish(await saved.innerText());
  c.ok("referral + Pacific-time callback saved together", /referral/.test(savedText) && /callback/.test(savedText), savedText);
  const m1 = await metricsNow("referral + callback");
  c.ok("metrics: one completed attempt after the first save", m1?.completedAttempts === 1, m1);

  // Unavailable: the next call is a disconnected number; it is retired, never dialed again.
  await page.waitForTimeout(400);
  const second = squish(await panel.getByRole("heading", { level: 2 }).innerText());
  const secondId = (await api()("GET", `/api/campaigns/${camp.id}`)).data?.members?.find((m) => second.startsWith(m.facility.name) || m.facility.name.startsWith(second))?.facility.id ?? null;
  c.ok("the queue advanced to the next facility", second && second !== first, { first, second });
  await panel.getByRole("button", { name: "Log outcome" }).click();
  await page.getByRole("button", { name: "Wrong number", exact: true }).click();
  await page.getByRole("radio", { name: /Line disconnected/ }).check();
  // K36: a double click on Save & next saves once (the second click is ignored while the first is in flight).
  await page.getByRole("button", { name: "Save & next" }).dblclick();
  await page.getByRole("status").filter({ hasText: /number retired/ }).first().waitFor({ timeout: 15000 });
  const m2 = await metricsNow("wrong number (disconnected)");
  c.ok("metrics: two completed attempts after the second save (a double click on Save & next saved once)", m2?.completedAttempts === 2, m2);
  if (secondId) {
    const fd = (await api()("GET", `/api/facilities/${secondId}`)).data;
    const callable = (fd?.routes ?? []).filter((r) => r.callable);
    c.ok("unavailable: the disconnected number is retired and no longer callable", callable.length === 0, (fd?.routes ?? []).map((r) => [r.routeType, r.status, r.callable]));
    await page.goto(`${ws.srv.url}/facilities/${secondId}`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    c.ok("unavailable: the facility record offers no tel: link for the retired number", (await page.locator('a[href^="tel:"]').count()) === 0);
  } else c.ok("second facility identified", false, second);

  // Reload: the callback waits under Upcoming callbacks, not in the active queue.
  await page.goto(`${ws.srv.url}/campaigns/${camp.id}`);
  await toCall.waitFor({ timeout: 20000 }).catch(() => {});
  const upcoming = page.locator("details").filter({ has: page.locator("summary", { hasText: /Upcoming callbacks/ }) }).first();
  await upcoming.locator("summary").click();
  const upText = squish(await upcoming.innerText());
  const firstShort = first.split(" — ")[0];
  c.ok("after reload the callback waits under Upcoming callbacks", upText.includes(firstShort) && !squish(await toCall.innerText().catch(() => "")).includes(firstShort), upText.slice(0, 300));
  const upRow = squish(await upcoming.locator('[data-field="upcoming-callback"]').filter({ hasText: firstShort }).first().innerText().catch(() => ""));
  c.ok("the upcoming row carries the person, the referrer, the time and the zone (K32, C28)", /Dana Example/.test(upRow) && /Referred by /.test(upRow) && /Receptionist/.test(upRow) && /10:00\s?AM/.test(upRow) && /\bPT\b|Pacific/.test(upRow), upRow);
  await shot(page, "07-upcoming-callback");

  // Thursday 10:05 PT: the referred contact comes back first, with who referred them and the notes.
  const dueNow = new Date(new Date(laToUtc(`${dueDate}T10:00`)).getTime() + 5 * 60000).toISOString();
  const thu = await newContext(browser, { viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { "x-sdr-now": dueNow } });
  const tp = await thu.newPage();
  watchErrors(tp, errors);
  await tp.goto(`${ws.srv.url}/campaigns/${camp.id}`);
  const tList = tp.getByRole("list", { name: "To call" });
  await tList.waitFor({ timeout: 20000 });
  const firstRow = squish(await tList.locator("li").first().innerText());
  c.ok("at the due time the callback is first in the queue with its Pacific time", firstRow.includes(firstShort) && /Callback · 10:00 AM PT/.test(firstRow), firstRow);
  const tPanel = tp.getByRole("region", { name: "Selected facility" });
  await tPanel.getByRole("note", { name: "Callback due" }).waitFor({ timeout: 10000 });
  const dueText = squish(await tPanel.innerText());
  c.ok("resume: the referred person, who referred them and the prior notes are on screen", /Dana Example/.test(dueText) && /Referred by .*Receptionist/i.test(dueText) && /bagging-to-case/.test(dueText) && /Callback due · /.test(dueText), dueText.slice(0, 600));
  const banner = tPanel.locator('[data-field="callback-banner"]');
  const bannerTitle = squish(await banner.locator("p").first().innerText());
  const bannerWho = squish(await banner.locator('[data-field="callback-who"]').innerText().catch(() => ""));
  c.ok("due banner: line 1 time and Pacific zone; line 2 the person and the referrer (C28, K32)", /^Callback due · .*10:00\s?AM.*\b(PT|Pacific)\b/.test(bannerTitle) && /Dana Example/.test(bannerWho) && /Referred by .*Receptionist/.test(bannerWho), { bannerTitle, bannerWho });
  const notePos = await tPanel.evaluate((root) => {
    const hits = [...root.querySelectorAll("*")].filter((el) => !el.children.length && /bagging-to-case/.test(el.textContent ?? ""));
    const visible = hits.filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
    const say = root.querySelector('[data-prep="say"]');
    return { count: visible.length, noteY: visible[0]?.getBoundingClientRect().top ?? null, sayY: say?.getBoundingClientRect().top ?? null };
  });
  c.ok("the prior note shows once, above the opener (K34)", notePos.count === 1 && notePos.noteY !== null && notePos.sayY !== null && notePos.noteY < notePos.sayY, notePos);
  await shot(tp, "08-callback-due");
  await capturePopulated(dueNow, camp.id);
  await tPanel.getByRole("button", { name: "Log outcome" }).click();
  await tp.getByRole("button", { name: "Meeting booked", exact: true }).click();
  const mtgDate = nextWeekdayLocalDate(2, new Date(Date.parse(dueNow))); // the Tuesday after
  await tp.getByLabel("Date", { exact: true }).first().fill(mtgDate);
  await tp.getByLabel("Time", { exact: true }).first().fill("14:00");
  await tp.getByLabel("Territory rep").fill("Test Territory Rep");
  await tp.getByLabel("Automation interest").fill("End-of-line case packing");
  await tp.getByLabel("Meeting notes").fill("Dana wants to see a case-packing cell (test).");
  await tp.getByRole("button", { name: "Save & next" }).click();
  await tp.getByRole("status").filter({ hasText: /meeting/ }).first().waitFor({ timeout: 15000 });
  const mtgSaved = squish(await tp.getByRole("status").filter({ hasText: /meeting/ }).first().innerText());
  c.ok("meeting booked from the resumed callback drafts a handoff", /handoff drafted/.test(mtgSaved), mtgSaved);
  const m3 = await metricsNow("meeting booked");
  c.ok("metrics: three completed attempts after the third save", m3?.completedAttempts === 3, m3);
  const openFu = (await api()("GET", "/api/followups?status=open", undefined, { "x-sdr-now": dueNow })).data ?? [];
  c.ok("the completed callback is no longer open", !openFu.some((f) => firstShort && String(f.facilityName ?? "").startsWith(firstShort)), openFu.map((f) => f.facilityName));
  await thu.close();

  /* ---------------- 5. Handoff + CSV; metrics exactly once ---------------- */
  await page.goto(`${ws.srv.url}/handoffs`);
  const hrow = page.locator("tbody tr").filter({ hasText: firstShort }).first();
  await hrow.waitFor({ timeout: 15000 });
  c.ok("Handoffs lists the meeting's facility", await hrow.isVisible(), squish(await hrow.innerText()));
  await hrow.getByRole("link").first().click();
  await page.waitForURL(/\/handoffs\/[^/]+$/);
  await page.getByText("Next commitment").first().waitFor({ timeout: 15000 });
  const hText = squish(await page.locator("main").innerText());
  const hFields = (await api()("GET", `/api/handoffs/${page.url().split("/").pop()}`)).data?.fields ?? {};
  c.ok("the handoff leads with next commitment, contact, meeting and owner (the automation interest kept in its field)", /Next commitment/.test(hText) && /Contact/.test(hText) && /Dana Example/.test(hText) && /Meeting/.test(hText) && /Test Territory Rep/.test(hText) && hFields.automationInterest === "End-of-line case packing", { text: hText.slice(0, 500), automationInterest: hFields.automationInterest, nextStep: hFields.nextStep });
  await shot(page, "09-handoff");
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.getByRole("button", { name: "Download CSV" }).click()]);
  const csvPath = path.join(SHOTS, "handoff.csv");
  await download.saveAs(csvPath);
  const csv = fs.readFileSync(csvPath, "utf8");
  c.ok("Download CSV saves the handoff with the contact, rep and interest", /Dana Example/.test(csv) && /Test Territory Rep/.test(csv) && /End-of-line case packing/.test(csv) && csv.split(/\r?\n/).filter(Boolean).length >= 2, csv.slice(0, 300));
  const all = await fetch(`${ws.srv.url}/api/handoffs/csv`);
  const allCsv = await all.text();
  c.ok("Export CSV (all handoffs) carries the same handoff once", all.status === 200 && (allCsv.match(/Dana Example/g) ?? []).length >= 1 && allCsv.split(/\r?\n/).filter(Boolean).length === 2, allCsv.slice(0, 300));

  await page.goto(`${ws.srv.url}/metrics`);
  await page.getByRole("group", { name: "Date range" }).getByRole("button", { name: "All time" }).click().catch(() => {});
  const fig = async (k) => Number((await page.locator(`[data-figure="${k}"] dd span`).first().innerText().catch(() => "NaN")).trim());
  await page.locator('[data-figure="attempts"]').waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  const ui1 = { attempts: await fig("attempts"), reached: await fig("reached"), nextStep: await fig("next-step") };
  await page.reload();
  await page.locator('[data-figure="attempts"]').waitFor({ timeout: 15000 });
  await page.getByRole("group", { name: "Date range" }).getByRole("button", { name: "All time" }).click().catch(() => {});
  await page.waitForTimeout(500);
  const ui2 = { attempts: await fig("attempts"), reached: await fig("reached"), nextStep: await fig("next-step") };
  const mEnd = await metricsNow("end");
  await shot(page, "10-metrics");
  c.ok(
    "Pilot metrics counted each saved call exactly once: 3 attempts, 2 reached a person, 2 next steps (dials separate)",
    JSON.stringify(ui1) === JSON.stringify({ attempts: 3, reached: 2, nextStep: 2 }) && JSON.stringify(ui2) === JSON.stringify(ui1) && mEnd?.completedAttempts === 3 && mEnd?.reachedPerson?.count === 2 && mEnd?.openedNextStep?.count === 2,
    { ui1, ui2, api: { attempts: mEnd?.completedAttempts, reached: mEnd?.reachedPerson, nextStep: mEnd?.openedNextStep, dials: mEnd?.dialsOpened }, trail: metricsTrail },
  );
  c.ok("the attempt counter rose by exactly one per saved call", metricsTrail.map((m) => m.completedAttempts).join(",") === "0,0,1,2,3,3", metricsTrail);
  const campAfter = ((await api()("GET", "/api/campaigns")).data ?? []).find((x) => x.id === camp.id);
  c.ok("campaign Attempts = metrics Completed attempts = saved outcomes (3), dials kept apart (K44)", campAfter?.attemptCount === 3 && mEnd?.completedAttempts === 3 && (mEnd?.dialsOpened ?? 0) >= 1, { campaignAttempts: campAfter?.attemptCount, completed: mEnd?.completedAttempts, dials: mEnd?.dialsOpened });

  /* ---------------- 6. Returning rep: handoff fields, an unassigned owner, scope switching ---------------- */
  const hid = ((await api()("GET", "/api/handoffs")).data ?? []).find((h) => String(h.facilityName ?? "").startsWith(firstShort))?.id ?? null;
  const hv = hid ? (await api()("GET", `/api/handoffs/${hid}`)).data : null;
  c.ok("the drafted handoff carries the agreed next step and research to verify (K41/K42 fields)", !!hv && typeof hv.fields?.nextStep === "string" && typeof hv.fields?.researchToVerify === "string", hv ? { nextStep: hv.fields.nextStep, researchToVerify: hv.fields.researchToVerify } : hid);
  if (hid) {
    await page.goto(`${ws.srv.url}/handoffs/${hid}`);
    const ns = page.getByLabel("Agreed next step");
    await ns.waitFor({ timeout: 15000 });
    await ns.fill("Site walk of the case-packing line (test)");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForTimeout(800);
    const hv2 = (await api()("GET", `/api/handoffs/${hid}`)).data;
    const csv2 = await (await fetch(`${ws.srv.url}/api/handoffs/csv`)).text();
    const head = csv2.split(/\r?\n/)[0] ?? "";
    c.ok("the agreed next step is saved and leads Next commitment; the CSV ends with its two new columns", hv2?.fields?.nextStep === "Site walk of the case-packing line (test)" && /Site walk of the case-packing line/.test(squish(await page.locator("dt[data-summary] + dd").first().innerText().catch(() => ""))) && /Agreed next step,Unverified from research\s*$/.test(head), { nextStep: hv2?.fields?.nextStep, head: head.slice(-120) });
  }
  // A meeting booked with no territory rep: its handoff owner reads "Unassigned" (never guessed).
  const camp2 = (await api()("POST", "/api/campaigns", { name: "R2C second campaign" })).data;
  const unassignedTarget = eligible.find((r) => r.facility.id !== dncTarget.facility.id && !membersAfterHeld.some((m) => m.facility.id === r.facility.id)) ?? null;
  // K38 first (the campaign still has a call left), then the unassigned meeting uses that call.
  await scopeSwitch(camp.id, camp2?.id ?? null);
  const ownerProbe = await bookUnassigned(camp.id);
  c.ok("returning rep: a meeting with no territory rep shows the owner as Unassigned (list and detail)", ownerProbe.ok, ownerProbe);
  void unassignedTarget;
  c.ok("no tel: (or other non-HTTP) navigation was ever attempted", nonHttp.length === 0, nonHttp);
  await ctx.close();
} catch (e) {
  c.ok("research-to-call scenario completed without exceptions", false, String(e?.stack ?? e));
} finally {
  c.ok("no page errors or console errors", errors.length === 0, errors.slice(0, 8));
  await browser.close().catch(() => {});
  await ws.stop();
}
const ok = writeResults("research-to-call", c, { buildId, shots: SHOTS, metricsTrail });
process.exit(ok ? 0 : 1);
