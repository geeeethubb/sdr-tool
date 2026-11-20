// Capture every screen at desktop (1280×800), side panel (855×643) and phone (390×844) sizes in a populated fixture
// workspace.
//
//   npm run build && node scripts/screens.mjs [--out <dir>]
//
// Builds a fresh temporary workspace through the API (batch, campaign, one referral + callback, one meeting) using
// the labeled fixture corpus, then screenshots each page above the fold and full page. The empty screens (fresh
// Research, Campaigns, Handoffs, Pilot metrics, Workflow) are captured before anything is created. ./data is never
// touched; the server runs on a free port (never 3000).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { chromium } from "playwright-core";
import { ROOT, makeClient, startServer, tempDir, waitFor } from "./lib/server.mjs";
import { nextWeekdayLocalDate } from "./acceptance/lib.mjs";

const outArg = process.argv.indexOf("--out");
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : path.join(ROOT, "test-results", "screens-all");
fs.mkdirSync(OUT, { recursive: true });
const executablePath =
  process.env.CHROME_PATH ||
  ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome"].find((p) =>
    fs.existsSync(p),
  );
const SIZES = [
  ["desktop", { width: 1280, height: 800 }],
  ["side", { width: 855, height: 643 }],
  ["phone", { width: 390, height: 844 }],
];

const dir = tempDir("screens");
const srv = await startServer({ dbPath: path.join(dir, "sdr.sqlite"), env: { SEARCH_PROVIDER: "fixture" }, label: "screens" });
const api = makeClient(srv.url);
const browser = await chromium.launch({ executablePath, headless: true });

async function capture(pages) {
  for (const [size, vp] of SIZES) {
    const phone = size === "phone";
    const ctx = await browser.newContext({ viewport: vp, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 });
    const page = await ctx.newPage();
    for (const [name, p] of pages) {
      await page.goto(srv.url + p);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(OUT, `${size}-${name}.png`) });
      await page.screenshot({ path: path.join(OUT, `${size}-${name}-full.png`), fullPage: true });
    }
    await ctx.close();
  }
}

try {
  // Empty workspace first: the empty states and the fresh Quick start.
  await capture([
    ["research-fresh", "/research"],
    ["campaigns-empty", "/campaigns"],
    ["handoffs-empty", "/handoffs"],
    ["metrics-empty", "/metrics"],
    ["workflow-fresh", "/workflow"],
  ]);

  await api("POST", "/api/batch/launch");
  const batch = await waitFor(async () => {
    const r = await api("GET", "/api/batch");
    return r.data?.runs?.every((x) => !["defined", "queued", "running"].includes(x.status)) ? r.data : null;
  }, { what: "batch", timeoutMs: 180000 });
  const by = Object.fromEntries(batch.runs.map((r) => [r.slot, r]));
  const s5 = (await api("GET", `/api/searches/${by[5].savedSearchId}`)).data;
  const s4 = (await api("GET", `/api/searches/${by[4].savedSearchId}`)).data;
  const camp = (await api("POST", "/api/campaigns", { name: "Thursday East Bay block" })).data;
  // Facilities held for review are reported back (held) and not added.
  await api("POST", `/api/campaigns/${camp.id}/members`, { facilityIds: [...s5.results, ...s4.results].map((r) => r.facility.id), fromSearchId: s5.id });
  const q = (await api("POST", "/api/queue/block", { campaignId: camp.id })).data;
  const it = q.current;
  await api("POST", "/api/calls", {
    idempotencyKey: crypto.randomUUID(), facilityId: it.facilityId, campaignId: camp.id, callBlockId: q.block.id,
    contactId: it.contact?.id ?? null, routeId: it.route?.routeId ?? null, phoneId: it.route?.phone?.id ?? null, outcome: "gatekeeper",
    answeredBy: "Receptionist", notes: "Dana runs repeat assortments.",
    referral: { referrerRole: "Receptionist", askForName: "Dana Example", askForTitle: "Fulfillment lead" },
    followUp: { kind: "callback", dueLocal: `${nextWeekdayLocalDate(4)}T10:00`, timezone: "America/Los_Angeles", windowNote: "after 10", action: "Call Dana", contact: "referred" },
  });
  const q2 = (await api("GET", `/api/queue?campaignId=${camp.id}`)).data;
  const it2 = q2.current;
  const mt = (await api("POST", "/api/calls", {
    idempotencyKey: crypto.randomUUID(), facilityId: it2.facilityId, campaignId: camp.id, contactId: it2.contact?.id ?? null,
    routeId: it2.route?.routeId ?? null, phoneId: it2.route?.phone?.id ?? null, outcome: "meeting_booked",
    meeting: { startLocal: `${nextWeekdayLocalDate(2)}T14:00`, timezone: "America/Los_Angeles", automationInterest: "Case packing" },
  })).data;
  await capture([
    ["research-done", "/research"],
    ["brief-marys", `/research/briefs/${by[1].outputBriefId}`],
    ["brief-worldpantry", `/research/briefs/${by[2].outputBriefId}`],
    ["search-worldpantry", `/research/searches/${s5.id}`],
    ["search-marys", `/research/searches/${s4.id}`],
    ["facility", `/facilities/${it.facilityId}`],
    ["calls", `/calls?campaign=${camp.id}`],
    ["campaigns", "/campaigns"],
    ["campaign", `/campaigns/${camp.id}`],
    ["campaign-members", `/campaigns/${camp.id}?view=members`],
    ["handoffs", "/handoffs"],
    ["handoff", `/handoffs/${mt.handoffId}`],
    ["metrics", "/metrics"],
    ["settings", "/settings"],
    ["workflow", "/workflow"],
    ["workflow-chapter", `/workflow?from=${encodeURIComponent(`/research/briefs/${by[2].outputBriefId}`)}#read-a-brief`],
  ]);
  console.log(`Screens written to ${OUT}`);
} finally {
  await browser.close();
  await srv.stop();
}
