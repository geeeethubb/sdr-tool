// Shared helpers for the browser acceptance scripts (research-to-call.mjs, sop.mjs). Every workspace is a NEW
// database under os.tmpdir() served by `next start` on a free port (never 3000) with the local mock of the Anthropic
// API; ./data is never opened.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, Checks, makeClient, startServer, tempDir, waitFor } from "../lib/server.mjs";
import { startMockAnthropic } from "../lib/mock-anthropic.mjs";

export { ROOT, Checks, makeClient, waitFor };

export const TERMINAL = new Set(["succeeded", "partial", "pending", "blocked", "failed", "needs_selection"]);
const DATA_DIR = path.join(ROOT, "data").toLowerCase();

export function findChrome() {
  return (
    process.env.CHROME_PATH ||
    [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
      "/usr/bin/google-chrome",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((p) => fs.existsSync(p)) ||
    null
  );
}

export function requireBuild() {
  try {
    return fs.readFileSync(path.join(ROOT, ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    console.error("No production build found (.next/BUILD_ID). Run `npm run build` first.");
    process.exit(2);
  }
}

/** Refuse anything but a fresh database file under os.tmpdir() (never ./data). */
export function assertTempDb(dbPath) {
  const p = path.resolve(dbPath).toLowerCase();
  if (!p.startsWith(path.resolve(os.tmpdir()).toLowerCase())) throw new Error(`temp DB outside os.tmpdir(): ${dbPath}`);
  if (p.startsWith(DATA_DIR)) throw new Error(`refusing to use ./data: ${dbPath}`);
}

export async function waitForBatch(api, { timeoutMs = 180000 } = {}) {
  return waitFor(
    async () => {
      const r = await api("GET", "/api/batch");
      const runs = r.data?.runs ?? [];
      return runs.length === 6 && runs.every((x) => TERMINAL.has(x.status)) ? r.data : null;
    },
    { what: "batch to settle", timeoutMs, intervalMs: 750 },
  );
}

/**
 * A temp workspace: mock Anthropic (when `key`), `next start` on a free port, optionally the first batch.
 * Returns { srv, api, mock, dbPath, batch, bySlot, restart(env), stop() }.
 */
export async function startWorkspace({ label, scenario = "observed", key = true, launch = true, env = {} }) {
  const mock = key ? await startMockAnthropic({ scenario }) : null;
  const dir = tempDir(label);
  const dbPath = path.join(dir, "sdr.sqlite");
  assertTempDb(dbPath);
  const keyEnv = key ? { ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: mock.url } : {};
  const ws = { mock, dir, dbPath, batch: null, bySlot: {} };
  ws.srv = await startServer({ dbPath, env: { ...keyEnv, ...env }, label });
  if (ws.srv.port === 3000) throw new Error("port 3000 is reserved for the user's server");
  ws.api = makeClient(ws.srv.url);
  ws.launch = async () => {
    const r = await ws.api("POST", "/api/batch/launch");
    if (r.status >= 400) throw new Error(`batch launch failed: ${r.status} ${JSON.stringify(r.data)}`);
    ws.batch = await waitForBatch(ws.api);
    ws.bySlot = Object.fromEntries(ws.batch.runs.map((x) => [x.slot, x]));
    return ws.batch;
  };
  if (launch) await ws.launch();
  /** Restart the server on the same database (optionally with a different provider environment). */
  ws.restart = async (nextEnv = { ...keyEnv, ...env }) => {
    await ws.srv.stop();
    ws.srv = await startServer({ dbPath, env: nextEnv, label: `${label}-2` });
    ws.api = makeClient(ws.srv.url);
  };
  ws.stop = async () => {
    await ws.srv?.stop();
    await mock?.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may still hold the file briefly */
    }
  };
  return ws;
}

/** "YYYY-MM-DD" of the next given weekday (0=Sun … 6=Sat) in America/Los_Angeles. */
export function nextWeekdayLocalDate(dayIdx, from = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
  for (let i = 1; i <= 8; i++) {
    const d = new Date(from.getTime() + i * 86400000);
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    if (["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) === dayIdx) return `${p.year}-${p.month}-${p.day}`;
  }
  throw new Error("no weekday");
}

/** Local wall time in America/Los_Angeles ("YYYY-MM-DDTHH:mm") → UTC ISO. */
export function laToUtc(local) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  for (const off of ["-07:00", "-08:00"]) {
    const d = new Date(`${local}:00${off}`);
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    if (`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}` === local) return d.toISOString();
  }
  return new Date(`${local}:00-08:00`).toISOString();
}

export const squish = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
// The product's selectable set (searchFilters.ts contactBlock / read.ts searchCounts): passed review, not do not contact,
// and not outside or unverified for the territory.
export const eligibleOf = (r) =>
  (r?.reviewStatus ?? "eligible") === "eligible" &&
  (r?.facility?.reviewStatus ?? "eligible") === "eligible" &&
  !r?.facility?.dnc &&
  r?.facility?.territoryStatus !== "outside" &&
  r?.facility?.territoryStatus !== "unverified";

/** A context that never writes to the real clipboard (Copy number always succeeds) and records non-HTTP navigations. */
export async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, acceptDownloads: true, ...opts });
  await ctx.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => ({ writeText: async () => {}, readText: async () => "" }) });
  });
  return ctx;
}

/** Collect page errors and console errors for a final "no errors" check. */
export function watchErrors(page, sink) {
  page.on("pageerror", (e) => sink.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on("console", (m) => {
    if (m.type() === "error") sink.push(`console: ${m.text().slice(0, 300)}`);
  });
}

export function writeResults(name, checks, extra = {}) {
  const dir = path.join(ROOT, "test-results", "acceptance");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ title: checks.title, finishedAt: new Date().toISOString(), ...extra, results: checks.results }, null, 2));
  const failed = checks.failed;
  console.log(`\n${checks.results.length - failed.length}/${checks.results.length} checks passed · ${path.relative(ROOT, file)}`);
  if (failed.length) console.log("Failed:\n- " + failed.map((f) => f.name).join("\n- "));
  return failed.length === 0;
}

/* ------------------------------------------------------------------ */
/* Pilot pass: temp copies of the workspace snapshot                   */
/* ------------------------------------------------------------------ */

/** The rules-v2 snapshot of the rep's workspace the pilot captures run on (gitignored; never written). */
export const PILOT_DB = path.join(ROOT, "test-results", "pilot-baseline", "workspace-copy.sqlite");

/**
 * Copy `src` (default PILOT_DB) into a new folder under os.tmpdir() with the SQLite backup API from a READONLY
 * connection, so the source is never opened for writing. Returns { dir, dbPath, cleanup }.
 */
export async function copyWorkspaceDb(label, src = PILOT_DB) {
  if (!fs.existsSync(src)) throw new Error(`workspace snapshot not found: ${path.relative(ROOT, src)} (see docs/pilot/analysis/baseline.md)`);
  const dir = tempDir(label);
  const dbPath = path.join(dir, "sdr.sqlite");
  assertTempDb(dbPath);
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(src, { readonly: true, fileMustExist: true });
  try {
    await db.backup(dbPath);
  } finally {
    db.close();
  }
  return {
    dir,
    dbPath,
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* Windows may hold the file briefly */
      }
    },
  };
}

/** Row counts from a READONLY connection on a temp database (`tables` default: the call and campaign tables). */
export async function rowCounts(dbPath, tables = ["campaigns", "campaign_members", "dial_events", "call_activities", "follow_ups", "saved_searches", "search_results"]) {
  assertTempDb(dbPath);
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
  } finally {
    db.close();
  }
}

/** Visible-focus probe for the element that has focus (keyboard acceptance). */
export async function focusState(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { tag: "BODY" };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      text: (el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 80),
      label: el.getAttribute("aria-label"),
      action: el.getAttribute("data-action"),
      field: el.getAttribute("data-field"),
      haspopup: el.getAttribute("aria-haspopup"),
      expanded: el.getAttribute("aria-expanded"),
      checked: el.type === "checkbox" ? el.checked : undefined,
      visible: el.matches(":focus-visible") && ((cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== "none") && r.width > 0 && r.height > 0,
    };
  });
}

/** Press Tab until `want(focusState)` holds (at most `max` presses); returns the state or null. */
export async function tabUntil(page, want, max = 150) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const f = await focusState(page);
    if (want(f)) return f;
  }
  return null;
}
