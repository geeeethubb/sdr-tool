// Interrupted-work acceptance (docs/pilot/IMPLEMENTATION_PLAN.md QA4b; K21, K23, K38, R27(c)) in a real browser.
//
//   npm run build && npm run acceptance:interrupted     (node scripts/acceptance/interrupted.mjs [--db <sqlite>])
//
// Runs on a TEMP COPY of test-results/pilot-baseline/workspace-copy.sqlite (or --db), made with the SQLite backup API
// from a read-only connection; the source is never opened for writing and ./data is never touched. `next start` on a
// free port (never 3000), every provider key blank.
//   (a) retry after a failed save: the first POST /api/campaigns is answered 500 (Playwright route); the dialog shows
//       the error with Retry; Retry resends the SAME requestKey; exactly one new campaign row exists;
//   (b) return to the match list: on the snack search, a filter set and two rows selected, the page scrolled; a facility
//       record opened and Back → the filter, the selection and the scroll position are restored;
//   (c) switch the Calls campaign scope between two campaigns and back (1366x768 and 390x844): each shows its own
//       items, the empty one its empty state, no stale rows;
//   (d) a returned search keeps its scope: from a search to a facility and back (same URL, "Research" back link); from
//       /calls (?from=calls, "Calls" back link) to a facility and back (still ?from=calls); Edit this search prefills
//       the same reference and shows the original search's territory read-only, sending nothing.
// Results: test-results/acceptance/interrupted.json, screenshots in test-results/acceptance/interrupted/.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startServer } from "../lib/server.mjs";
import { Checks, PILOT_DB, ROOT, copyWorkspaceDb, eligibleOf, findChrome, makeClient, newContext, requireBuild, rowCounts, squish, watchErrors, writeResults } from "./lib.mjs";

const argv = process.argv.slice(2);
const dbArg = argv.indexOf("--db");
const SRC = dbArg >= 0 ? path.resolve(argv[dbArg + 1]) : PILOT_DB;
const SHOTS = path.join(ROOT, "test-results", "acceptance", "interrupted");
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
const crypto = await import("node:crypto");
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const srcHash = sha(SRC);

const c = new Checks(`Interrupted work (QA4b) · real browser · temp copy of ${path.relative(ROOT, SRC)}`);
const errors = [];
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
console.log(`\n=== ${c.title} (build ${buildId}) ===`);

const copy = await copyWorkspaceDb("interrupted", SRC);
const srv = await startServer({ dbPath: copy.dbPath, label: "interrupted" });
if (srv.port === 3000) throw new Error("port 3000 is reserved for the user's server");
const api = makeClient(srv.url);
const browser = await chromium.launch({ executablePath, headless: true });

async function pageAt(size) {
  const phone = size.width < 600;
  const ctx = await newContext(browser, { viewport: size, isMobile: phone, hasTouch: phone });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  return { ctx, page };
}

try {
  const start = (await api("GET", "/api/calls/start")).data;
  const snackSrc = (start?.sources ?? []).find((s) => s.kind === "discovery" && s.eligibleCount > 1) ?? (start?.sources ?? []).find((s) => s.eligibleCount > 1);
  const snack = snackSrc ? (await api("GET", `/api/searches/${encodeURIComponent(snackSrc.searchId)}`)).data : null;
  const eligible = (snack?.results ?? []).filter(eligibleOf);
  c.ok("the snapshot has a live search with at least two eligible facilities", !!snack && eligible.length >= 2, { search: snack?.name, eligible: eligible.map((r) => r.facility.name) });
  if (!snack || eligible.length < 2) throw new Error("no usable search");
  const listUrl = `${srv.url}/research/searches/${snack.id}`;

  /* (a) Retry after a failed save */
  {
    const { ctx, page } = await pageAt({ width: 1366, height: 768 });
    const bodies = [];
    let failed = 0;
    await page.route("**/api/campaigns", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      bodies.push(req.postDataJSON());
      if (failed === 0) {
        failed++;
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Simulated server error (test)" }) });
      }
      return route.continue();
    });
    const before = await rowCounts(copy.dbPath);
    await page.goto(listUrl);
    await page.getByRole("list", { name: "Matches" }).waitFor({ timeout: 20000 });
    await page.getByRole("checkbox", { name: `Select ${eligible[0].facility.name}` }).check();
    const bar = page.locator('[data-field="selection-bar"]');
    await bar.getByRole("button", { name: /Add to campaign/ }).click();
    const dialog = page.locator('[data-field="campaign-dialog"]');
    await dialog.waitFor({ timeout: 10000 });
    const commit = dialog.locator('[data-action="create-campaign"]');
    await page.waitForFunction(() => !!document.querySelector('[data-field="campaign-name"]')?.value, null, { timeout: 15000 }).catch(() => {});
    await commit.click();
    const alert = dialog.getByRole("alert");
    const shown = await alert.waitFor({ timeout: 10000 }).then(() => true, () => false);
    const alertText = squish(await alert.innerText().catch(() => ""));
    const mid = await rowCounts(copy.dbPath);
    await shot(page, "a-failed-create");
    c.ok("(a) a failed create shows the error with Retry inside the dialog; no campaign row was written", shown && /Campaign not created/.test(alertText) && (await alert.getByRole("button", { name: /Retry/ }).count()) === 1 && mid.campaigns === before.campaigns, { alertText, before: before.campaigns, mid: mid.campaigns });
    await alert.getByRole("button", { name: /Retry/ }).click();
    const note = bar.getByRole("status").filter({ hasText: /Added 1 to / });
    const done = await note.waitFor({ timeout: 15000 }).then(() => true, () => false);
    const after = await rowCounts(copy.dbPath);
    c.ok(
      "(a) Retry resends the same requestKey; exactly one new campaign; one success note",
      done && bodies.length === 2 && !!bodies[0]?.requestKey && bodies[1]?.requestKey === bodies[0].requestKey && after.campaigns === before.campaigns + 1 && (await bar.getByRole("status").filter({ hasText: /Added \d+ to / }).count()) === 1,
      { keys: bodies.map((b) => b?.requestKey), campaigns: [before.campaigns, after.campaigns] },
    );
    await shot(page, "a-retried");
    await ctx.close();
    // The browser logs the simulated 500 itself; that one line is expected, anything else is not.
    for (let i = errors.length - 1; i >= 0; i--) if (/status of 500/.test(errors[i])) errors.splice(i, 1);
  }

  /* (b) Return to the match list: filter, selection and scroll restored */
  {
    const { ctx, page } = await pageAt({ width: 1366, height: 768 });
    await page.goto(listUrl);
    const list = page.getByRole("list", { name: "Matches" });
    await list.waitFor({ timeout: 20000 });
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await list.waitFor({ timeout: 20000 });
    const [r1, r2] = eligible;
    await page.getByRole("checkbox", { name: `Select ${r1.facility.name}` }).check();
    await page.getByRole("checkbox", { name: `Select ${r2.facility.name}` }).check();
    // A filter that keeps both rows: the shared word of their names, else the city of the first.
    const filter = page.getByRole("searchbox", { name: "Filter matches" }).or(page.getByLabel("Filter matches")).first();
    const term = r2.facility.city ?? r2.facility.name.split(/\s+/)[0];
    await filter.fill(term);
    await page.waitForTimeout(300);
    const target = page.getByRole("link", { name: r2.facility.name, exact: true }).first();
    await target.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 160));
    await page.waitForTimeout(200);
    const y0 = await page.evaluate(() => Math.round(window.scrollY));
    const sel0 = squish(await page.locator('[data-action="selection-toggle"]').innerText());
    await target.click();
    await page.waitForURL(/\/facilities\//, { timeout: 20000 });
    await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 20000 });
    await page.goBack();
    await page.waitForURL(new RegExp(`/research/searches/${snack.id}`), { timeout: 20000 });
    await list.waitFor({ timeout: 20000 });
    await page.waitForTimeout(800);
    const y1 = await page.evaluate(() => Math.round(window.scrollY));
    const restored = {
      filter: await filter.inputValue(),
      selection: squish(await page.locator('[data-action="selection-toggle"]').innerText().catch(() => "")),
      r2: await page.getByRole("checkbox", { name: `Select ${r2.facility.name}` }).isChecked().catch(() => null),
      lastOpened: await page.locator("li[data-last]").count(),
      y0,
      y1,
    };
    await shot(page, "b-returned");
    c.ok("(b) Back from a facility record keeps the filter and the selection, and marks the row opened", restored.filter === term && restored.selection === sel0 && sel0 === "2 selected" && restored.r2 === true && restored.lastOpened === 1, restored);
    c.ok("(b) Back from a facility record restores the scroll position (within 80 px)", y0 > 0 && Math.abs(y1 - y0) <= 80, { y0, y1 });
    await ctx.close();
  }

  /* (c) Calls campaign scope switching at 1366x768 and 390x844 */
  {
    const camps = (await api("GET", "/api/campaigns")).data ?? [];
    const full = camps.find((x) => x.memberCount > 0);
    const empty = (await api("POST", "/api/campaigns", { name: "Interrupted · empty campaign (test)" })).data;
    if (full) await api("POST", `/api/campaigns/${full.id}/members`, { facilityIds: eligible.map((r) => r.facility.id), fromSearchId: snack.id });
    const fullMembers = full ? ((await api("GET", `/api/campaigns/${full.id}`)).data?.members ?? []).map((m) => m.facility.name.split(" — ")[0]) : [];
    for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
      const key = `${size.width}x${size.height}`;
      const { ctx, page } = await pageAt(size);
      try {
        await page.goto(`${srv.url}/calls`);
        const scope = page.locator("#calls-scope");
        await scope.waitFor({ timeout: 20000 });
        const listText = async () => squish(await page.getByRole("list", { name: "To call" }).innerText({ timeout: 3000 }).catch(() => ""));
        const settle = () => page.waitForTimeout(900);
        await scope.selectOption(full.id);
        await page.getByRole("list", { name: "To call" }).waitFor({ timeout: 15000 }).catch(() => {});
        await settle();
        const a1 = await listText();
        await scope.selectOption(empty.id);
        await page.locator("[data-empty-state]").first().waitFor({ timeout: 15000 }).catch(() => {});
        await settle();
        const b1 = { list: await listText(), empty: await page.locator("[data-empty-state]").count() };
        await shot(page, `c-empty-scope--${key}`);
        await scope.selectOption(full.id);
        await page.getByRole("list", { name: "To call" }).waitFor({ timeout: 15000 }).catch(() => {});
        await settle();
        const a2 = await listText();
        c.ok(`(c) ${key} · switching the Calls scope: each campaign shows its own items, the empty one its empty state, nothing stale`, a1.length > 0 && fullMembers.some((n) => a1.includes(n)) && b1.list === "" && b1.empty === 1 && a2 === a1, { a1: a1.slice(0, 160), b1, a2: a2.slice(0, 160) });
      } catch (e) {
        c.ok(`(c) ${key} · scope switching ran`, false, String(e?.message ?? e).slice(0, 300));
      } finally {
        await ctx.close();
      }
    }
  }

  /* (d) A returned search keeps its scope; Edit this search keeps the reference and territory */
  {
    const { ctx, page } = await pageAt({ width: 1366, height: 768 });
    const writes = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (r.method() !== "GET" && u.origin === srv.url && u.pathname !== "/api/queue/block") writes.push(`${r.method()} ${u.pathname}`);
    });
    const fac = eligible[0].facility;
    const backLink = () => page.locator("main a").filter({ has: page.locator("svg") }).first();
    // From Research.
    await page.goto(listUrl);
    await page.getByRole("list", { name: "Matches" }).waitFor({ timeout: 20000 });
    const back1 = squish(await backLink().innerText());
    await page.getByRole("link", { name: fac.name, exact: true }).first().click();
    await page.waitForURL(/\/facilities\//);
    c.ok("(d) the facility record knows the search it came from (?from=search:<id>)", page.url().includes(`from=search%3A${snack.id}`) || page.url().includes(`from=search:${snack.id}`), page.url());
    await page.goBack();
    await page.waitForURL(new RegExp(`/research/searches/${snack.id}$`), { timeout: 15000 });
    c.ok("(d) back from the facility: the same search URL and the Research back link", back1 === "Research" && squish(await backLink().innerText()) === "Research", { back1, url: page.url() });
    // From Calls.
    await page.goto(`${srv.url}/research/searches/${snack.id}?from=calls`);
    await page.getByRole("list", { name: "Matches" }).waitFor({ timeout: 20000 });
    const back2 = backLink();
    const back2Text = squish(await back2.innerText());
    const back2Href = await back2.getAttribute("href");
    await page.getByRole("link", { name: fac.name, exact: true }).first().click();
    await page.waitForURL(/\/facilities\//);
    await page.goBack();
    await page.waitForURL(new RegExp(`/research/searches/${snack.id}\\?from=calls$`), { timeout: 15000 });
    c.ok("(d) opened from Calls: the back link reads Calls (→ /calls) and survives a trip to a facility", back2Text === "Calls" && back2Href === "/calls" && squish(await backLink().innerText()) === "Calls", { back2Text, back2Href, url: page.url() });
    // Edit this search.
    const sv = (await api("GET", `/api/searches/${snack.id}`)).data;
    await page.goto(`${srv.url}/research?edit=${encodeURIComponent(snack.id)}#find-similar`);
    const form = page.locator("#find-similar[data-mode='edit']");
    await form.waitFor({ timeout: 20000 });
    await page.waitForFunction(() => {
      const s = document.querySelector("#find-similar select");
      return !!s && s.value !== "";
    }, null, { timeout: 15000 }).catch(() => {});
    const ref = await form.locator("select").first().inputValue();
    const territory = squish(await form.locator('[data-field="edit-territory"]').innerText().catch(() => ""));
    const name = await form.getByLabel("Search name").inputValue().catch(() => null);
    await shot(page, "d-edit-search");
    c.ok(
      "(d) Edit this search keeps the original reference, shows its territory read-only and the stored name; nothing sent",
      ref === (sv?.editDraft?.referenceBriefId ?? sv?.referenceBriefId ?? "") && !!sv?.editDraft?.territoryName && territory.includes(sv.editDraft.territoryName) && name === sv?.editDraft?.name && writes.length === 0,
      { ref, expectedRef: sv?.editDraft?.referenceBriefId, territory, expectedTerritory: sv?.editDraft?.territoryName, name, writes },
    );
    await ctx.close();
  }
} catch (e) {
  c.ok("interrupted-work scenario completed without exceptions", false, String(e?.stack ?? e).slice(0, 800));
} finally {
  c.ok("no page errors or console errors", errors.length === 0, errors.slice(0, 8));
  await browser.close().catch(() => {});
  await srv.stop();
  copy.cleanup();
  c.ok("the workspace snapshot is unchanged", sha(SRC) === srcHash);
}
const ok = writeResults("interrupted", c, { buildId, source: path.relative(ROOT, SRC), shots: SHOTS });
process.exit(ok ? 0 : 1);
