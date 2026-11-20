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
  const viewMatches = page.getByRole("link", { name: /^View \d+ match(es)?\b.*Mary/ });
  await viewMatches.first().waitFor({ timeout: 20000 });
  await viewMatches.first().click();
  await page.waitForURL(new RegExp(`/research/searches/${snackId}$`));
  const searchUrl = page.url();
  const list = page.getByRole("list", { name: "Matches" });
  await list.waitFor();
  const shown = () => list.locator(":scope > li").count();
  c.ok("Research → View N matches opens the snack/bakery matches", (await shown()) === eligible.length, { shown: await shown(), eligible: eligible.length });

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
  const willAdd = squish(await bar.locator('[data-field="will-add"]').innerText().catch(() => ""));
  c.ok(
    "changing the filter hides the selected row: the bar says 1 selected row hidden by filters",
    (await shown()) === 1 && (await list.innerText()).includes("Bayline") && /1 selected row hidden by filters/.test(await hiddenNote.innerText().catch(() => "")),
    { shown: await shown(), note: await hiddenNote.innerText().catch(() => null) },
  );
  c.ok("the bar states what Add to campaign will add, hidden row included", /^Add to campaign adds 1 facility: Firebrand.*\(1 hidden by filters\)\.$/.test(willAdd), willAdd);
  await bar.getByRole("button", { name: "Review selection" }).click();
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
  await bar.getByRole("button", { name: "Add to campaign" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Campaign name").fill(CAMPAIGN);
  await dialog.getByRole("button", { name: "Create" }).click();
  const note = bar.locator(".status-note");
  await note.filter({ hasText: CAMPAIGN }).waitFor({ timeout: 15000 });
  const note1 = squish(await note.innerText());
  const camp = ((await api()("GET", "/api/campaigns")).data ?? []).find((x) => x.name === CAMPAIGN);
  const members1 = (await api()("GET", `/api/campaigns/${camp?.id}`)).data?.members ?? [];
  c.ok(`first add: "Added ${eligible.length} to ${CAMPAIGN}" and every eligible facility is a member`, note1.startsWith(`Added ${eligible.length} to ${CAMPAIGN}`) && members1.length === eligible.length && eligible.every((r) => members1.some((m) => m.facility.id === r.facility.id)), {
    note1,
    members: members1.map((m) => m.facility.name),
  });
  const openQueue = note.getByRole("link", { name: "Open call queue" });
  c.ok("the result offers Open call queue for that campaign", (await openQueue.getAttribute("href")) === `/campaigns/${camp?.id}`, await openQueue.getAttribute("href"));
  await shot(page, "03-added-to-campaign");
  await bar.getByRole("button", { name: "Add to campaign" }).click();
  await dialog.getByRole("button", { name: new RegExp(CAMPAIGN) }).click();
  await note.filter({ hasText: /already in/i }).waitFor({ timeout: 15000 });
  const note2 = squish(await note.innerText());
  const members2 = (await api()("GET", `/api/campaigns/${camp?.id}`)).data?.members ?? [];
  c.ok(`second add: "All ${eligible.length} already in ${CAMPAIGN}", nothing duplicated`, note2.startsWith(`All ${eligible.length} already in ${CAMPAIGN}`) && members2.length === eligible.length, { note2, members: members2.length });
  await note.getByRole("link", { name: "Open call queue" }).click();
  await page.waitForURL(new RegExp(`/campaigns/${camp.id}$`));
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
  await page.locator("#call-prep").waitFor({ timeout: 20000 });
  const briefAdd = page.locator("#call-prep").getByRole("button", { name: "Add to campaign" });
  await briefAdd.waitFor({ timeout: 10000 }).catch(() => {});
  if (wpFacility && (await briefAdd.count())) {
    if (wpStatus === "needs_review") {
      const bblocked = page.locator('#call-prep [data-field="add-blocked"]').first();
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
      const bnote = page.locator("#call-prep .status-note");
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
  await page.getByRole("button", { name: "Save & next" }).click();
  await page.getByRole("status").filter({ hasText: /number retired/ }).first().waitFor({ timeout: 15000 });
  const m2 = await metricsNow("wrong number (disconnected)");
  c.ok("metrics: two completed attempts after the second save", m2?.completedAttempts === 2, m2);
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
  await shot(tp, "08-callback-due");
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
  c.ok("the handoff leads with next commitment, contact, meeting and owner", /Next commitment/.test(hText) && /Contact/.test(hText) && /Dana Example/.test(hText) && /Meeting/.test(hText) && /Test Territory Rep/.test(hText) && /End-of-line case packing/.test(hText), hText.slice(0, 700));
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
