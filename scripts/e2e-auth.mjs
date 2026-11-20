// End-to-end checks of shared-password sign-in (docs/vercel/DESIGN.md §3) against a production build.
//
//   npm run build && node scripts/e2e-auth.mjs [A] [B]      (no argument = both scenarios)
//
// Scenario A (PASSWORD): SDR_PASSWORD, SDR_SESSION_SECRET and CRON_SECRET set to throwaway random test values made up
//   for this run. Unauthenticated pages -> 307 /login?next=..., APIs -> 401; wrong password -> 401 after the delay;
//   right password -> cookie, then pages/APIs 200; logout -> 401 again; /api/cron/runs needs the bearer; static
//   assets stay reachable; plus a real-Chrome sign-in by keyboard (Enter) that lands on `next`, and Sign out.
// Scenario B (VERCEL, NO PASSWORD): VERCEL=1 and no SDR_PASSWORD -> fail closed: pages -> /setup, APIs -> 503
//   setup_required; the VERCEL_URL host is allowed and another host is refused.
// Each scenario runs `next start` through scripts/lib/server.mjs on its own temporary database (./data is never
// touched; provider keys are blanked by the harness). No real secrets are used or printed. A summary goes to the OS
// temp dir.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { Checks, startServer, tempDir } from "./lib/server.mjs";

const only = new Set(process.argv.slice(2).map((a) => a.toUpperCase()));
const want = (s) => only.size === 0 || only.has(s);
const rand = (label) => `${label}-${crypto.randomBytes(9).toString("hex")}`;

// Throwaway values for this run only.
const PASSWORD = rand("e2e-test-password");
const SESSION_SECRET = rand("e2e-test-session-secret");
const CRON = rand("e2e-test-cron-secret");
const VERCEL_HOST = "sdr-e2e-preview-test.vercel.app";

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/** Blank everything sign-in related so neither the shell nor .env.local can leak in; a scenario sets its own. */
const BLANK_AUTH = {
  SDR_PASSWORD: "",
  SDR_SESSION_SECRET: "",
  CRON_SECRET: "",
  VERCEL: "",
  VERCEL_ENV: "",
  VERCEL_URL: "",
  VERCEL_BRANCH_URL: "",
  VERCEL_PROJECT_PRODUCTION_URL: "",
  SDR_ALLOWED_HOSTS: "",
};

/** fetch with a manual redirect policy and an optional cookie; returns status, headers, text, json, elapsed ms. */
async function req(base, method, p, { cookie, json, headers = {} } = {}) {
  const t0 = performance.now();
  const res = await fetch(base + p, {
    method,
    redirect: "manual",
    headers: {
      ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, headers: res.headers, text, data, ms: performance.now() - t0, setCookie: res.headers.getSetCookie?.() ?? [] };
}

/** Raw HTTP request with an explicit Host header (fetch does not let a script choose Host). */
function rawReq(port, method, p, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => {
        let data = null;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, data, text });
      });
    });
    r.on("error", reject);
    if (body) r.write(body);
    r.end();
  });
}

/** Path + query of a Location header (relative or absolute). */
function locPath(base, res) {
  const l = res.headers.get("location");
  if (!l) return null;
  const u = new URL(l, base);
  return u.origin === new URL(base).origin ? u.pathname + u.search : `OTHER ORIGIN ${u.href}`;
}

const sessionOf = (res) => {
  const c = res.setCookie.find((s) => s.startsWith("sdr_session="));
  return c ? c.slice("sdr_session=".length).split(";")[0] : null;
};

const results = [];

/* ------------------------------------------------------------------ */
/* Scenario A: password configured                                     */
/* ------------------------------------------------------------------ */
async function scenarioPassword() {
  const c = new Checks("A · SDR_PASSWORD set (sign-in on)");
  console.log(`\n=== ${c.title} ===`);
  const dir = tempDir("e2e-auth-a");
  const srv = await startServer({
    dbPath: path.join(dir, "sdr.sqlite"),
    env: { ...BLANK_AUTH, SDR_PASSWORD: PASSWORD, SDR_SESSION_SECRET: SESSION_SECRET, CRON_SECRET: CRON },
    label: "auth-password",
  });
  const base = srv.url;
  let browser = null;
  try {
    // Unauthenticated: pages redirect to /login?next=<path+query>, APIs answer 401.
    for (const [p, next] of [
      ["/calls", "/calls"],
      ["/campaigns?tab=members&x=1", "/campaigns?tab=members&x=1"],
      ["/research", "/research"],
      ["/settings", "/settings"],
      ["/", "/"],
    ]) {
      const r = await req(base, "GET", p);
      c.ok(`unauthenticated ${p} -> 307 /login?next=…`, r.status === 307 && locPath(base, r) === `/login?next=${encodeURIComponent(next)}`, { status: r.status, location: r.headers.get("location") });
    }
    for (const [m, p] of [
      ["GET", "/api/workspace"],
      ["GET", "/api/handoffs/csv"],
      ["POST", "/api/batch/launch"],
    ]) {
      const r = await req(base, m, p, m === "POST" ? { json: {} } : {});
      c.ok(`unauthenticated ${m} ${p} -> 401 unauthorized JSON`, r.status === 401 && r.data?.code === "unauthorized" && !!r.data?.error, { status: r.status, body: r.text.slice(0, 200) });
    }

    // Public paths: the login page and static assets stay reachable.
    const loginPage = await req(base, "GET", "/login?next=%2Fcalls");
    c.ok("GET /login -> 200 with one password field", loginPage.status === 200 && /type="password"/.test(loginPage.text) && /Sign in/.test(loginPage.text), loginPage.status);
    c.ok("login page has no navigation header", !/class="app-header"/.test(loginPage.text));
    const chunk = /\/_next\/static\/[^"'\s]+\.js/.exec(loginPage.text)?.[0];
    const css = /\/_next\/static\/[^"'\s]+\.css/.exec(loginPage.text)?.[0];
    for (const p of [chunk, css, "/icon.svg", "/logo.svg", "/logo-mark.svg"]) {
      const r = p ? await req(base, "GET", p) : { status: 0 };
      c.ok(`static ${p ?? "(asset not found in HTML)"} -> 200 without a session`, r.status === 200, r.status);
    }
    const setupWithPw = await req(base, "GET", "/setup");
    c.ok("GET /setup with a password configured -> 307 /login", setupWithPw.status === 307 && locPath(base, setupWithPw) === "/login", { status: setupWithPw.status, location: setupWithPw.headers.get("location") });

    // Wrong password: 401 after the fixed delay, no cookie.
    const wrong = await req(base, "POST", "/api/auth/login", { json: { password: "not-the-password", next: "/calls" } });
    c.ok("wrong password -> 401 invalid_password", wrong.status === 401 && wrong.data?.code === "invalid_password", { status: wrong.status, body: wrong.data });
    c.ok("wrong password answered after the ~500 ms delay", wrong.ms >= 450, `${Math.round(wrong.ms)} ms`);
    c.ok("wrong password sets no cookie", !sessionOf(wrong), wrong.setCookie);

    // Cross-site sign-in refused.
    const cross = await req(base, "POST", "/api/auth/login", { json: { password: PASSWORD }, headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" } });
    c.ok("cross-site sign-in -> 403, no cookie", cross.status === 403 && !sessionOf(cross), cross.status);

    // Right password: cookie with the expected attributes; next sanitised.
    const ok = await req(base, "POST", "/api/auth/login", { json: { password: PASSWORD, next: "/calls?view=today" } });
    const sc = ok.setCookie.find((s) => s.startsWith("sdr_session=")) ?? "";
    c.ok("right password -> 200 {ok:true, next}", ok.status === 200 && ok.data?.ok === true && ok.data?.next === "/calls?view=today", ok.data);
    c.ok("cookie is HttpOnly, SameSite=Lax, Path=/, 30 days", /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && /Path=\/(;|$)/.test(sc) && /Max-Age=2592000/.test(sc), sc.replace(/=[^;]*/, "=<value>"));
    c.ok("cookie not Secure on plain local http (no VERCEL)", !/;\s*Secure/i.test(sc));
    c.ok("cookie value is <exp>.<hmac>", /^\d+\.[A-Za-z0-9_-]{43}$/.test(sessionOf(ok) ?? ""));
    for (const evil of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)"]) {
      const r = await req(base, "POST", "/api/auth/login", { json: { password: PASSWORD, next: evil } });
      c.ok(`next=${evil} sanitised to /`, r.status === 200 && r.data?.next === "/", r.data);
    }
    const cookie = `sdr_session=${sessionOf(ok)}`;

    // Signed in: pages and APIs answer.
    for (const p of ["/calls", "/campaigns", "/research", "/settings"]) {
      const r = await req(base, "GET", p, { cookie });
      c.ok(`signed in: GET ${p} -> 200`, r.status === 200, { status: r.status, location: r.headers.get("location") });
    }
    const callsHtml = await req(base, "GET", "/calls", { cookie });
    c.ok("signed in: header shows Sign out (server boolean)", /Sign out/.test(callsHtml.text));
    c.ok("page HTML never contains the password or secrets", ![PASSWORD, SESSION_SECRET, CRON].some((s) => callsHtml.text.includes(s) || loginPage.text.includes(s)));
    for (const p of ["/api/workspace", "/api/briefs", "/api/campaigns"]) {
      const r = await req(base, "GET", p, { cookie });
      c.ok(`signed in: GET ${p} -> 200`, r.status === 200, { status: r.status, body: r.text.slice(0, 200) });
    }
    const loginAgain = await req(base, "GET", "/login?next=%2Fcampaigns", { cookie });
    c.ok("signed in: /login goes straight on to next", loginAgain.status === 307 && locPath(base, loginAgain) === "/campaigns", { status: loginAgain.status, location: loginAgain.headers.get("location") });
    const tampered = cookie.replace(/\.(.)/, (_, ch) => `.${ch === "A" ? "B" : "A"}`);
    const t = await req(base, "GET", "/api/workspace", { cookie: tampered });
    c.ok("tampered cookie -> 401", t.status === 401 && t.data?.code === "unauthorized", t.status);

    // Sign out clears the cookie; afterwards the browser has none -> 401 / redirect again.
    const out = await req(base, "POST", "/api/auth/logout", { cookie });
    const outSc = out.setCookie.find((s) => s.startsWith("sdr_session=")) ?? "";
    c.ok("logout -> 200 and clears the cookie (Max-Age=0)", out.status === 200 && /^sdr_session=;/.test(outSc) && /Max-Age=0/.test(outSc), { status: out.status, sc: outSc });
    const after = await req(base, "GET", "/api/workspace");
    c.ok("after logout (cookie dropped): API -> 401", after.status === 401 && after.data?.code === "unauthorized", after.status);
    const afterPage = await req(base, "GET", "/calls");
    c.ok("after logout: page -> 307 /login", afterPage.status === 307 && locPath(base, afterPage) === "/login?next=%2Fcalls", afterPage.headers.get("location"));

    // Vercel Cron route: not behind the session, but needs the bearer.
    const cronNone = await req(base, "GET", "/api/cron/runs");
    c.ok("/api/cron/runs without bearer -> 401", cronNone.status === 401, { status: cronNone.status, body: cronNone.text.slice(0, 200) });
    const cronWrong = await req(base, "GET", "/api/cron/runs", { headers: { Authorization: "Bearer wrong-value" } });
    c.ok("/api/cron/runs with a wrong bearer -> 401", cronWrong.status === 401, cronWrong.status);
    const cronOk = await req(base, "GET", "/api/cron/runs", { headers: { Authorization: `Bearer ${CRON}` } });
    c.ok("/api/cron/runs with the test CRON_SECRET -> 200 (no session needed)", cronOk.status === 200, { status: cronOk.status, body: cronOk.text.slice(0, 300) });
    c.ok("cron response carries no secret", ![PASSWORD, SESSION_SECRET, CRON].some((s) => cronOk.text.includes(s)));

    // Real Chrome: keyboard sign-in (Enter) lands on next; Sign out returns to /login.
    const executablePath = process.env.CHROME_PATH || BROWSERS.find((p) => fs.existsSync(p));
    if (!c.ok("Chrome/Edge found for the browser check", !!executablePath, "set CHROME_PATH")) return c;
    browser = await chromium.launch({ executablePath, headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(base + "/campaigns?from=e2e");
    c.ok("browser: unauthenticated /campaigns lands on /login?next=…", page.url() === `${base}/login?next=${encodeURIComponent("/campaigns?from=e2e")}`, page.url());
    const field = page.getByLabel("Password");
    await field.waitFor({ timeout: 15000 });
    c.ok("browser: the password field has focus on arrival", await field.evaluate((el) => el === document.activeElement));
    await page.keyboard.type("not-the-password");
    await page.keyboard.press("Enter");
    const submit = page.locator('button[type="submit"]');
    let sawDisabled = false;
    for (let i = 0; i < 20 && !sawDisabled; i++) {
      sawDisabled = await submit.isDisabled();
      if (!sawDisabled) await page.waitForTimeout(20);
    }
    c.ok("browser: the button is disabled while signing in", sawDisabled);
    // The form's own alert (Next's route announcer is also role="alert", so locate the form's by id).
    const alert = page.locator('#login-error[role="alert"]');
    await alert.waitFor({ timeout: 10000 });
    await submit.waitFor({ state: "attached" });
    await page.waitForFunction(() => !document.querySelector('button[type="submit"]')?.disabled, null, { timeout: 10000 });
    c.ok("browser: a wrong password shows the error text and stays on /login", /password is not right/i.test(await alert.innerText()) && page.url().includes("/login"), await alert.innerText());
    c.ok("browser: the button is enabled again after the failure", await submit.isEnabled());
    await field.focus();
    await page.keyboard.type(PASSWORD);
    await Promise.all([page.waitForURL(`${base}/campaigns?from=e2e`, { timeout: 20000 }), page.keyboard.press("Enter")]);
    c.ok("browser: Enter with the right password lands on next (/campaigns?from=e2e)", page.url() === `${base}/campaigns?from=e2e`, page.url());
    const jar = await ctx.cookies(base);
    const sess = jar.find((k) => k.name === "sdr_session");
    c.ok("browser: session cookie is httpOnly + Lax", !!sess && sess.httpOnly && sess.sameSite === "Lax", sess && { httpOnly: sess.httpOnly, sameSite: sess.sameSite });
    c.ok("browser: document.cookie cannot read the session", !(await page.evaluate(() => document.cookie)).includes("sdr_session"));
    const signOut = page.getByRole("button", { name: "Sign out" }).first();
    await signOut.waitFor({ timeout: 15000 });
    c.ok("browser: header shows Sign out", await signOut.isVisible());
    await Promise.all([page.waitForURL(/\/login(\?|$)/, { timeout: 20000 }), signOut.click()]);
    c.ok("browser: Sign out lands on /login", new URL(page.url()).pathname === "/login", page.url());
    c.ok("browser: the session cookie is gone after Sign out", !(await ctx.cookies(base)).some((k) => k.name === "sdr_session"));
    await page.goto(base + "/calls");
    c.ok("browser: /calls after Sign out goes back to /login", page.url() === `${base}/login?next=%2Fcalls`, page.url());
    c.ok("browser: no page errors", errors.length === 0, errors.slice(0, 3));
    await ctx.close();

    c.ok("server log never contains the password or secrets", ![PASSWORD, SESSION_SECRET, CRON].some((s) => srv.log().includes(s)));
  } catch (e) {
    c.ok("scenario A completed without exceptions", false, String(e?.stack ?? e));
  } finally {
    if (browser) await browser.close().catch(() => {});
    await srv.stop();
  }
  return c;
}

/* ------------------------------------------------------------------ */
/* Scenario B: on Vercel without a password -> fail closed             */
/* ------------------------------------------------------------------ */
async function scenarioVercelNoPassword() {
  const c = new Checks("B · VERCEL=1, no SDR_PASSWORD (fail closed)");
  console.log(`\n=== ${c.title} ===`);
  const dir = tempDir("e2e-auth-b");
  // The harness waits for /api/workspace to answer below 500; it answers 503 here, so start-up waits out its timeout.
  console.log("  (starting; the harness readiness probe gets 503 setup_required by design, so this takes about a minute)");
  const srv = await startServer({
    dbPath: path.join(dir, "sdr.sqlite"),
    env: { ...BLANK_AUTH, VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: VERCEL_HOST, CRON_SECRET: CRON },
    label: "auth-vercel",
  });
  const base = srv.url;
  try {
    for (const p of ["/", "/calls", "/research", "/settings", "/login"]) {
      const r = await req(base, "GET", p);
      c.ok(`GET ${p} -> 307 /setup`, r.status === 307 && locPath(base, r) === "/setup", { status: r.status, location: r.headers.get("location") });
    }
    for (const [m, p] of [
      ["GET", "/api/workspace"],
      ["POST", "/api/batch/launch"],
    ]) {
      const r = await req(base, m, p, m === "POST" ? { json: {} } : {});
      c.ok(`${m} ${p} -> 503 setup_required`, r.status === 503 && r.data?.code === "setup_required" && /SDR_PASSWORD/.test(r.data?.error ?? ""), { status: r.status, body: r.text.slice(0, 200) });
    }
    const forged = await req(base, "GET", "/api/workspace", { cookie: "sdr_session=9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    c.ok("a forged cookie changes nothing (503)", forged.status === 503, forged.status);
    const setup = await req(base, "GET", "/setup");
    c.ok("GET /setup -> 200 'Setup needed'", setup.status === 200 && /Setup needed/.test(setup.text), setup.status);
    for (const name of ["SDR_PASSWORD", "SDR_SESSION_SECRET", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "CRON_SECRET"]) {
      c.ok(`setup page names ${name}`, setup.text.includes(name));
    }
    c.ok("setup page shows no values (test CRON_SECRET absent)", !setup.text.includes(CRON));
    for (const p of ["/icon.svg", "/logo.svg"]) {
      const r = await req(base, "GET", p);
      c.ok(`static ${p} -> 200`, r.status === 200, r.status);
    }
    const login = await req(base, "POST", "/api/auth/login", { json: { password: "" } });
    c.ok("POST /api/auth/login -> 503 setup_required", login.status === 503 && login.data?.code === "setup_required", login.data);

    // Hosts: the VERCEL_URL host is allowed (reaches the route), another host is refused with the new message.
    const body = JSON.stringify({ password: "x" });
    const onVercelHost = await rawReq(srv.port, "POST", "/api/auth/login", { Host: VERCEL_HOST, Origin: `https://${VERCEL_HOST}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }, body);
    c.ok(`Host ${VERCEL_HOST} allowed (503 setup_required, not 403)`, onVercelHost.status === 503 && onVercelHost.data?.code === "setup_required", { status: onVercelHost.status, body: onVercelHost.data });
    const cronOnHost = await rawReq(srv.port, "GET", "/api/cron/runs", { Host: VERCEL_HOST, Authorization: `Bearer ${CRON}` });
    c.ok(`Host ${VERCEL_HOST}: /api/cron/runs with the bearer -> 200`, cronOnHost.status === 200, { status: cronOnHost.status, body: cronOnHost.text.slice(0, 200) });
    const evil = await rawReq(srv.port, "GET", "/api/cron/runs", { Host: "evil.example", Authorization: `Bearer ${CRON}` });
    c.ok("another Host -> 403 'only answers on its configured hosts'", evil.status === 403 && evil.data?.error === "This workbench only answers on its configured hosts.", { status: evil.status, body: evil.data });
    c.ok("server log never contains the test CRON_SECRET", !srv.log().includes(CRON));
  } catch (e) {
    c.ok("scenario B completed without exceptions", false, String(e?.stack ?? e));
  } finally {
    await srv.stop();
  }
  return c;
}

if (want("A")) results.push(await scenarioPassword());
if (want("B")) results.push(await scenarioVercelNoPassword());

const all = results.flatMap((c) => c.results.map((r) => ({ scenario: c.title, ...r })));
const failed = all.filter((r) => !r.pass);
const out = path.join(os.tmpdir(), "sdr-e2e-auth.json");
fs.writeFileSync(out, JSON.stringify({ results: all }, null, 2));
console.log(`\n${all.length - failed.length}/${all.length} checks passed · summary in ${out}`);
if (failed.length) process.exit(1);
