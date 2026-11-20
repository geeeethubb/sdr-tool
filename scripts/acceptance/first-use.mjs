// First-use acceptance (docs/pilot/IMPLEMENTATION_PLAN.md QA4, QA5; K45, K12, K24, K27, K37) in a real browser.
//
//   npm run build && npm run acceptance:first-use     (node scripts/acceptance/first-use.mjs [--keyboard] [--db <sqlite>])
//
// Runs on a TEMP COPY of test-results/pilot-baseline/workspace-copy.sqlite (or --db), made with the SQLite backup API
// from a read-only connection; the source is never opened for writing and ./data is never touched. Each pass gets its
// own copy and its own `next start` on a free port (never 3000), with every provider key blank.
//
// Mouse pass, at 1366x768 and 390x844 — a rep with no campaign yet:
//   /calls → the one primary shortcut ("Review N eligible in <stored search name>") → the search (?from=calls); opening
//   it changed no campaign member, dial or call activity → Evidence & details on Firebrand → select Firebrand → Add to
//   campaign: the name is prefilled with the stored search name and the commit reads "Create campaign with 1 facility"
//   → submit (one POST) → Open call queue → /campaigns/<id>?f=<Firebrand> shows Firebrand with Call, Log outcome and
//   the call-prep cues (fit line, routing instruction, opener) → the same add again → "Already in … · Open in queue",
//   still one member → a held record of the same search cannot be added (the preview says "Nothing to add: …" with
//   the commit disabled, or the trigger is disabled with the reason; never a POST) → K37 at 390x844: with the search's
//   eligible facilities in the campaign, the last queue item, its Call / Log outcome and the form's Save are reachable.
// Keyboard pass (--keyboard, also run by default), 1366x768: Tab to Firebrand's checkbox, Space selects it; the
//   "{n} selected" toggle opens with Enter and closes with Escape (focus back on it); Tab to Add to campaign, Enter
//   opens, Escape cancels (focus back on the trigger, selection kept, nothing posted); Enter reopens, Tab to the commit,
//   Enter creates; the result is announced (role=status). Visible focus on each step.
// Results: test-results/acceptance/first-use.json, screenshots in test-results/acceptance/first-use/.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startServer } from "../lib/server.mjs";
import { Checks, PILOT_DB, ROOT, copyWorkspaceDb, eligibleOf, findChrome, focusState, makeClient, newContext, requireBuild, rowCounts, squish, tabUntil, watchErrors, writeResults } from "./lib.mjs";

const argv = process.argv.slice(2);
const KEYBOARD_ONLY = argv.includes("--keyboard");
const dbArg = argv.indexOf("--db");
const SRC = dbArg >= 0 ? path.resolve(argv[dbArg + 1]) : PILOT_DB;
const SHOTS = path.join(ROOT, "test-results", "acceptance", "first-use");
fs.mkdirSync(SHOTS, { recursive: true });
const buildId = requireBuild();
const executablePath = findChrome();
if (!executablePath) {
  console.error("No Chrome/Edge found; set CHROME_PATH");
  process.exit(2);
}
if (!fs.existsSync(SRC)) {
  console.error(`Workspace snapshot not found: ${path.relative(ROOT, SRC)}. The pilot gate requires it (docs/pilot/analysis/baseline.md).`);
  process.exit(2);
}
const sha = async (p) => (await import("node:crypto")).createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const srcHash = await sha(SRC);

const c = new Checks(`First use (K45) and keyboard (K27) · real browser · temp copy of ${path.relative(ROOT, SRC)}`);
const errors = [];
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
console.log(`\n=== ${c.title} (build ${buildId}) ===`);
const browser = await chromium.launch({ executablePath, headless: true });

/** A temp copy + server; `writes` records every non-GET request the pages send. */
async function workspace(label) {
  const copy = await copyWorkspaceDb(label, SRC);
  const srv = await startServer({ dbPath: copy.dbPath, label });
  if (srv.port === 3000) throw new Error("port 3000 is reserved for the user's server");
  return { ...copy, srv, api: makeClient(srv.url), async stop() { await srv.stop(); copy.cleanup(); } };
}
function trackWrites(page, origin) {
  const writes = [];
  page.on("request", (r) => {
    if (r.method() === "GET" || r.method() === "HEAD" || r.method() === "OPTIONS") return;
    const u = new URL(r.url());
    if (u.origin !== origin) return;
    writes.push({ method: r.method(), path: u.pathname, body: (() => { try { return r.postDataJSON(); } catch { return null; } })() });
  });
  return writes;
}
const nonBlock = (ws) => ws.filter((w) => !(w.method === "POST" && w.path === "/api/queue/block"));

async function records(api) {
  const searches = (await api("GET", "/api/searches")).data ?? [];
  const start = (await api("GET", "/api/calls/start")).data;
  const primary = (start?.sources ?? []).find((s) => s.eligibleCount > 0 && s.notInCampaignCount > 0) ?? (start?.sources ?? []).find((s) => s.eligibleCount > 0) ?? null;
  const search = primary ? (await api("GET", `/api/searches/${encodeURIComponent(primary.searchId)}`)).data : null;
  const rows = search?.results ?? [];
  const firebrand = rows.find((r) => /^Firebrand/i.test(r.facility.name) && eligibleOf(r)) ?? rows.find(eligibleOf) ?? null;
  const held = rows.find((r) => (r.reviewStatus ?? "eligible") === "needs_review" || r.facility?.reviewStatus === "needs_review") ?? null;
  return { searches, start, primary, search, firebrand, held, eligible: rows.filter(eligibleOf) };
}

/* ---------------- mouse pass ---------------- */
async function mousePass(size) {
  const key = `${size.width}x${size.height}`;
  const ws = await workspace(`first-use-${key}`);
  const phone = size.width < 600;
  const ctx = await newContext(browser, { viewport: size, isMobile: phone, hasTouch: phone });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  const writes = trackWrites(page, ws.srv.url);
  try {
    const R = await records(ws.api);
    c.ok(`${key} · the snapshot has an eligible saved search with Firebrand and a held record`, !!R.primary && !!R.firebrand && /^Firebrand/i.test(R.firebrand.facility.name) && !!R.held, { primary: R.primary?.name, firebrand: R.firebrand?.facility.name, held: R.held?.facility.name });
    if (!R.primary || !R.firebrand) return;
    const before = await rowCounts(ws.dbPath);

    // 1. Empty Calls → the named shortcut.
    await page.goto(`${ws.srv.url}/calls`);
    const primary = page.locator('[data-action="calls-start-primary"]');
    await primary.waitFor({ timeout: 30000 });
    const pText = squish(await primary.innerText());
    c.ok(`${key} · empty Calls: one empty state; the primary names the stored search ("Review N eligible in <name>")`, (await page.locator("[data-empty-state]").count()) === 1 && pText === `Review ${R.primary.eligibleCount} eligible in ${R.primary.name}`, { pText, expected: `Review ${R.primary.eligibleCount} eligible in ${R.primary.name}` });
    await shot(page, `01-calls-empty--${key}`);
    await primary.click();
    await page.waitForURL(new RegExp(`/research/searches/${R.primary.searchId}(\\?from=calls)?$`), { timeout: 20000 });
    await page.getByRole("list", { name: "Matches" }).waitFor({ timeout: 20000 });
    const after = await rowCounts(ws.dbPath);
    c.ok(`${key} · the shortcut opens the search (?from=calls); nothing was added or dialed (K12)`, /\?from=calls$/.test(page.url()) && after.campaign_members === before.campaign_members && after.dial_events === before.dial_events && after.call_activities === before.call_activities && nonBlock(writes).length === 0, { url: page.url(), before, after, writes: nonBlock(writes) });

    // 2. Evidence & details on Firebrand, then select it.
    const fbName = R.firebrand.facility.name;
    const fbRow = page.locator("li[data-result]").filter({ has: page.locator(`a[href*="/facilities/${R.firebrand.facility.id}"]`) }).first();
    await fbRow.scrollIntoViewIfNeeded();
    await fbRow.locator('[data-action="evidence-details"]').click();
    const details = fbRow.locator('[data-field="details"]');
    await details.waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
    c.ok(`${key} · Firebrand's Evidence & details opens (sources and the opening question inside)`, await details.isVisible(), squish(await details.innerText().catch(() => "")).slice(0, 240));
    await shot(page, `02-evidence-details--${key}`);
    await page.getByRole("checkbox", { name: `Select ${fbName}` }).check();
    const bar = page.locator('[data-field="selection-bar"]');
    await bar.waitFor({ timeout: 8000 });
    await bar.getByRole("button", { name: /Add to campaign/ }).click();
    const dialog = page.locator('[data-field="campaign-dialog"]');
    await dialog.waitFor({ timeout: 10000 });
    const nameField = dialog.locator('[data-field="campaign-name"]');
    const commit = dialog.locator('[data-action="create-campaign"]');
    await page.waitForFunction(() => !!document.querySelector('[data-field="campaign-name"]')?.value, null, { timeout: 15000 }).catch(() => {});
    const prefilled = await nameField.inputValue();
    const commitText = squish(await commit.innerText());
    c.ok(`${key} · the dialog prefills the stored search name and reads "Create campaign with 1 facility"`, prefilled === R.search.name.slice(0, 80) && commitText === "Create campaign with 1 facility", { prefilled, stored: R.search.name, commitText });
    c.ok(`${key} · opening the dialog sent nothing (the preview is a GET)`, nonBlock(writes).length === 0, nonBlock(writes));
    await shot(page, `03-dialog--${key}`);
    await commit.click();
    const note = bar.getByRole("status").filter({ hasText: /Added 1 to / });
    await note.waitFor({ timeout: 15000 });
    const posts = nonBlock(writes);
    c.ok(`${key} · one POST /api/campaigns with Firebrand, the search and a requestKey`, posts.length === 1 && posts[0].path === "/api/campaigns" && JSON.stringify(posts[0].body?.facilityIds) === JSON.stringify([R.firebrand.facility.id]) && posts[0].body?.fromSearchId === R.primary.searchId && /^[A-Za-z0-9_-]{8,100}$/.test(posts[0].body?.requestKey ?? ""), posts);
    const oq = bar.locator('[data-action="open-queue"]');
    const oqHref = await oq.getAttribute("href");
    await shot(page, `04-added--${key}`);
    await oq.click();
    await page.waitForURL(/\/campaigns\/[^/?]+\?f=/, { timeout: 20000 });
    const campId = new URL(page.url()).pathname.split("/")[2];
    const panel = page.getByRole("region", { name: "Selected facility" });
    await panel.getByRole("heading", { level: 2 }).waitFor({ timeout: 20000 });
    const heading = squish(await panel.getByRole("heading", { level: 2 }).innerText());
    const cues = await panel.evaluate((el) => {
      const t = (s) => (el.querySelector(s)?.innerText ?? "").replace(/\s+/g, " ").trim();
      return { fit: t('[data-field="fit"]'), route: t('[data-prep="route-line"]'), number: t('[data-prep="number"]'), say: t('[data-prep="say"]') };
    });
    c.ok(
      `${key} · Open call queue lands on Firebrand's entry with Call, Log outcome and the call-prep cues`,
      oqHref === `/campaigns/${campId}?f=${R.firebrand.facility.id}` && heading.startsWith(fbName.split(" — ")[0]) && (await panel.getByRole("link", { name: /Call/ }).count()) > 0 && (await panel.getByRole("button", { name: "Log outcome" }).count()) > 0 && cues.fit.length > 0 && /^(Company line|Site switchboard|Corporate office|Direct line) · /.test(cues.route) && /^Hi, this is .+ with Formic\./.test(cues.say),
      { oqHref, heading, cues },
    );
    await shot(page, `05-queue-entry--${key}`);

    // 3. The same add again: already in, one member.
    await page.goto(`${ws.srv.url}/research/searches/${R.primary.searchId}?from=calls`);
    await page.getByRole("list", { name: "Matches" }).waitFor({ timeout: 20000 });
    const box = page.getByRole("checkbox", { name: `Select ${fbName}` });
    if (!(await box.isChecked())) await box.check();
    await page.locator('[data-field="selection-bar"]').getByRole("button", { name: /Add to campaign/ }).click();
    const already = page.locator(`[data-field="already-in"][data-campaign-id="${campId}"]`);
    await already.waitFor({ timeout: 15000 }).catch(() => {});
    const alreadyText = squish(await already.innerText().catch(() => ""));
    await page.keyboard.press("Escape");
    const members = (await ws.api("GET", `/api/campaigns/${campId}`)).data?.members ?? [];
    c.ok(`${key} · the same add again: "Already in <campaign> · Open in queue", one member, nothing posted`, /^Already in .+ · Open in queue$/.test(alreadyText) && members.length === 1 && nonBlock(writes).length === 1, { alreadyText, members: members.length, posts: nonBlock(writes).length });

    // 4. A held record of the same search cannot be added.
    if (R.held) {
      await page.goto(`${ws.srv.url}/facilities/${R.held.facility.id}?from=search:${R.primary.searchId}`);
      await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 20000 });
      const trig = page.getByRole("button", { name: /Add to campaign/ }).first();
      await trig.waitFor({ timeout: 10000 }).catch(() => {});
      let outcome;
      if ((await trig.count()) && (await trig.isEnabled())) {
        await trig.click();
        const nothing = page.locator('[data-field="nothing-to-add"]');
        await nothing.waitFor({ timeout: 10000 }).catch(() => {});
        outcome = { via: "preview", nothing: squish(await nothing.innerText().catch(() => "")), commitDisabled: await page.locator('[data-action="create-campaign"]').isDisabled().catch(() => null) };
        await page.keyboard.press("Escape");
      } else {
        outcome = { via: "disabled trigger", reason: squish(await page.locator('[data-field="add-blocked"]').first().innerText().catch(() => "")) };
      }
      const ok = outcome.via === "preview" ? /^Nothing to add: \d+ held for review/.test(outcome.nothing) && outcome.commitDisabled === true : (await trig.count()) > 0 && outcome.reason.length > 0;
      c.ok(`${key} · a held record cannot be added: "Nothing to add: …" with the commit disabled, or a disabled trigger with the reason (no POST)`, ok && nonBlock(writes).length === 1, { held: R.held.facility.name, ...outcome });
      await shot(page, `06-held--${key}`);
    }

    // 5. K37 on a phone: a populated queue's last item and its controls are reachable.
    if (phone) {
      await ws.api("POST", `/api/campaigns/${campId}/members`, { facilityIds: R.eligible.map((r) => r.facility.id), fromSearchId: R.primary.searchId });
      await page.goto(`${ws.srv.url}/campaigns/${campId}`);
      const list = page.getByRole("list", { name: "To call" });
      await list.waitFor({ timeout: 20000 });
      const items = await list.locator(":scope > li").count();
      const last = list.locator(":scope > li").last();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(250);
      const reach = (loc) =>
        loc.evaluate((el) => {
          const b = el.getBoundingClientRect();
          const covers = [...document.querySelectorAll("body *")].filter((x) => {
            const cs = getComputedStyle(x);
            if ((cs.position !== "fixed" && cs.position !== "sticky") || x.contains(el)) return false;
            const r = x.getBoundingClientRect();
            return r.height > 0 && r.bottom >= innerHeight - 2 && r.top > innerHeight / 2;
          });
          const coverTop = covers.length ? Math.min(...covers.map((x) => x.getBoundingClientRect().top)) : innerHeight;
          return { top: Math.round(b.top), bottom: Math.round(b.bottom), coverTop: Math.round(coverTop), reachable: b.top >= 0 && b.bottom <= coverTop + 0.5 };
        });
      const lastReach = await reach(last);
      await shot(page, `07-last-item--${key}`);
      await last.locator("a").first().click();
      const p2 = page.getByRole("region", { name: "Selected facility" });
      await p2.getByRole("heading", { level: 2 }).waitFor({ timeout: 15000 });
      const callLink = p2.getByRole("link", { name: /Call/ }).first();
      const log = p2.getByRole("button", { name: "Log outcome" }).first();
      const r2 = {};
      for (const [k2, loc] of [["call", callLink], ["log", log]]) {
        if (await loc.count()) {
          await loc.scrollIntoViewIfNeeded();
          r2[k2] = await reach(loc);
        } else r2[k2] = { missing: true };
      }
      if (await log.count()) {
        await log.click();
        const save = page.getByRole("button", { name: "Save & next" });
        await save.waitFor({ timeout: 10000 });
        await save.scrollIntoViewIfNeeded();
        r2.save = await reach(save);
        await shot(page, `08-last-item-form--${key}`);
      }
      c.ok(`${key} · K37: the last of ${items} queue items, its Call and Log outcome and the form's Save are reachable above the bottom bar`, items > 1 && lastReach.reachable && (r2.call?.reachable ?? !!r2.call?.missing) && r2.log?.reachable && r2.save?.reachable, { items, lastReach, ...r2 });
    }
    c.ok(`${key} · no horizontal page scroll at the end of the pass`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  } catch (e) {
    c.ok(`${key} · first-use pass completed without exceptions`, false, String(e?.stack ?? e).slice(0, 800));
  } finally {
    await ctx.close().catch(() => {});
    await ws.stop();
  }
}

/* ---------------- keyboard pass ---------------- */
async function keyboardPass(size) {
  const key = `${size.width}x${size.height}`;
  const ws = await workspace(`first-use-kb-${key}`);
  const ctx = await newContext(browser, { viewport: size });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  const writes = trackWrites(page, ws.srv.url);
  try {
    const R = await records(ws.api);
    if (!R.primary || !R.firebrand) {
      c.ok(`keyboard ${key} · records present`, false, { primary: R.primary?.name, firebrand: R.firebrand?.facility.name });
      return;
    }
    await page.goto(`${ws.srv.url}/research/searches/${R.primary.searchId}`);
    await page.getByRole("list", { name: "Matches" }).waitFor({ timeout: 20000 });
    const steps = [];
    const step = (name, f) => {
      steps.push({ name, visible: !!f?.visible, tag: f?.tag, text: f?.text });
      return f;
    };
    const fbLabel = `Select ${R.firebrand.facility.name}`;
    let f = step("Tab to Firebrand's checkbox", await tabUntil(page, (x) => x.label === fbLabel, 250));
    await page.keyboard.press("Space");
    const checked = await page.getByRole("checkbox", { name: fbLabel }).isChecked();
    c.ok(`keyboard ${key} · Tab reaches the row checkbox with visible focus; Space selects it`, !!f && f.visible && checked, { f, checked });

    f = step("Tab to the selection toggle", await tabUntil(page, (x) => x.action === "selection-toggle", 250));
    await page.keyboard.press("Enter");
    const panel = page.locator('[data-field="selection-panel"]');
    const opened = await panel.isVisible();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    const back = await focusState(page);
    c.ok(`keyboard ${key} · the "{n} selected" toggle opens with Enter and closes with Escape, focus back on it`, !!f && f.visible && opened && !(await panel.isVisible()) && back.action === "selection-toggle", { opened, back });

    f = step("Tab to Add to campaign", await tabUntil(page, (x) => x.haspopup === "dialog", 20));
    await page.keyboard.press("Enter");
    const dialog = page.locator('[data-field="campaign-dialog"]');
    await dialog.waitFor({ timeout: 10000 });
    await page.waitForFunction(() => !!document.querySelector('[data-field="campaign-name"]')?.value, null, { timeout: 15000 }).catch(() => {});
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    const afterEsc = await focusState(page);
    c.ok(`keyboard ${key} · Enter opens the dialog; Escape cancels with focus back on Add to campaign, the selection kept, nothing posted`, !!f && f.visible && afterEsc.haspopup === "dialog" && afterEsc.visible && (await page.getByRole("checkbox", { name: fbLabel }).isChecked()) && nonBlock(writes).length === 0, { trigger: f, afterEsc, writes: nonBlock(writes) });

    await page.keyboard.press("Enter");
    await dialog.waitFor({ timeout: 10000 });
    await page.waitForFunction(() => !!document.querySelector('[data-field="campaign-name"]')?.value, null, { timeout: 15000 }).catch(() => {});
    f = step("Tab to the commit", await tabUntil(page, (x) => x.action === "create-campaign", 8));
    const commitText = f?.text ?? "";
    await page.keyboard.press("Enter");
    const note = page.locator('[data-field="selection-bar"]').getByRole("status").filter({ hasText: /Added 1 to / });
    const announced = await note.waitFor({ timeout: 15000 }).then(() => true, () => false);
    await shot(page, `09-keyboard-created--${key}`);
    c.ok(`keyboard ${key} · Tab reaches "Create campaign with 1 facility"; Enter creates once; the result is announced (role=status)`, !!f && f.visible && commitText === "Create campaign with 1 facility" && announced && nonBlock(writes).length === 1, { commit: f, announced, writes: nonBlock(writes).map((w) => w.path) });
    c.ok(`keyboard ${key} · visible focus on every step`, steps.every((s) => s.visible), steps);
  } catch (e) {
    c.ok(`keyboard ${key} · pass completed without exceptions`, false, String(e?.stack ?? e).slice(0, 800));
  } finally {
    await ctx.close().catch(() => {});
    await ws.stop();
  }
}

try {
  if (!KEYBOARD_ONLY) {
    for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) await mousePass(size);
  }
  await keyboardPass({ width: 1366, height: 768 });
} finally {
  c.ok("no page errors or console errors", errors.length === 0, errors.slice(0, 8));
  c.ok("the workspace snapshot is unchanged", (await sha(SRC)) === srcHash);
  await browser.close().catch(() => {});
}
const ok = writeResults(KEYBOARD_ONLY ? "first-use-keyboard" : "first-use", c, { buildId, source: path.relative(ROOT, SRC), shots: SHOTS });
process.exit(ok ? 0 : 1);
