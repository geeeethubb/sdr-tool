/**
 * The sign-in gate (src/proxy.ts + src/lib/auth/gate.ts; DESIGN.md §3), table-driven over paths × password configured
 * or not × on Vercel or not × session cookie present or not. Also checks that the proxy matcher (evaluated by Next's
 * own matcher code) skips exactly the paths the gate treats as public. Throwaway test values only.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { gateDecision, isPublicPath, loginLocation } from "@/lib/auth/gate";
import { SESSION_COOKIE, sessionKey, signSession } from "@/lib/auth/session";
import { config, proxy } from "@/proxy";

const PW = "test-password-not-real";
const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const validCookie = (pw = PW) => `${SESSION_COOKIE}=${signSession(sessionKey({ SDR_PASSWORD: pw })!, NOW)}`;

type Kind = "page" | "api" | "public";
const PATHS: [string, Kind][] = [
  ["/", "page"],
  ["/calls", "page"],
  ["/research", "page"],
  ["/research/searches/s1", "page"],
  ["/facilities/f1", "page"],
  ["/settings", "page"],
  ["/workflow", "page"],
  ["/facilities/logo.svg", "page"], // only root-level logo files are public
  ["/loginx", "page"],
  ["/login.php", "page"],
  ["/setupx", "page"],
  ["/_next/staticx/a.js", "page"],
  ["/_next/imagex", "page"],
  ["/icon.svg/x", "page"],
  ["/api/workspace", "api"],
  ["/api/batch/launch", "api"],
  ["/api/handoffs/csv", "api"],
  ["/api/runs/r1", "api"],
  ["/api", "api"],
  ["/api/auth", "api"],
  ["/api/authx/login", "api"],
  ["/api/cronx", "api"],
  ["/login", "public"],
  ["/login/", "public"],
  ["/setup", "public"],
  ["/api/auth/login", "public"],
  ["/api/auth/logout", "public"],
  ["/api/cron/runs", "public"],
  ["/_next/static/chunks/main.js", "public"],
  ["/_next/static/media/inter.woff2", "public"],
  ["/_next/image", "public"],
  ["/icon.svg", "public"],
  ["/logo.svg", "public"],
  ["/logo-mark.svg", "public"],
  ["/favicon.ico", "public"],
];

const MODES = [
  { name: "local, no password", env: {}, mode: "open" },
  { name: "Vercel, no password", env: { VERCEL: "1" }, mode: "setup_required" },
  { name: "local, password", env: { SDR_PASSWORD: PW }, mode: "password" },
  { name: "Vercel, password", env: { VERCEL: "1", SDR_PASSWORD: PW }, mode: "password" },
  { name: "Vercel (VERCEL_ENV only), no password", env: { VERCEL_ENV: "production" }, mode: "setup_required" },
  { name: "Vercel, whitespace-only password", env: { VERCEL: "1", SDR_PASSWORD: "   " }, mode: "setup_required" },
  { name: "local Turso, no password", env: { TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" }, mode: "setup_required" },
  { name: "local Turso, password", env: { TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io", SDR_PASSWORD: PW }, mode: "password" },
  { name: "local, whitespace-only password", env: { SDR_PASSWORD: " " }, mode: "open" },
] as const;

describe("gate decision (paths × configured × Vercel × cookie)", () => {
  for (const m of MODES) {
    for (const withCookie of [false, true]) {
      it(`${m.name}, ${withCookie ? "valid session" : "no session"}`, () => {
        for (const [p, kind] of PATHS) {
          const d = gateDecision({ pathname: p, search: "", cookieHeader: withCookie ? validCookie() : null, env: m.env, nowMs: NOW });
          const why = `${m.name} ${p}`;
          if (kind === "public" || m.mode === "open") {
            expect(d, why).toEqual({ action: "next" });
          } else if (m.mode === "setup_required") {
            // Fail closed whatever the cookie says.
            if (kind === "api") expect(d, why).toMatchObject({ action: "json", status: 503, body: { code: "setup_required" } });
            else expect(d, why).toEqual({ action: "redirect", location: "/setup" });
          } else if (withCookie) {
            expect(d, why).toEqual({ action: "next" });
          } else if (kind === "api") {
            expect(d, why).toMatchObject({ action: "json", status: 401, body: { code: "unauthorized" } });
            expect((d as { body: { error: string } }).body.error, why).toBeTruthy();
          } else {
            expect(d, why).toEqual({ action: "redirect", location: `/login?next=${encodeURIComponent(p)}` });
          }
        }
      });
    }
  }

  it("rejects a cookie signed for another password, an expired cookie and a tampered cookie", () => {
    const env = { SDR_PASSWORD: PW };
    const at = (cookieHeader: string, nowMs = NOW) => gateDecision({ pathname: "/api/workspace", cookieHeader, env, nowMs }).action;
    expect(at(validCookie())).toBe("next");
    expect(at(validCookie("test-other-password"))).toBe("json");
    expect(at(validCookie(), NOW + 31 * 24 * 3600 * 1000)).toBe("json");
    expect(at(validCookie().replace(/\.(.)/, (_, c) => `.${c === "A" ? "B" : "A"}`))).toBe("json");
    expect(at(`${SESSION_COOKIE}=garbage`)).toBe("json");
  });

  it("keeps the query in next= and never lets the path turn into another site", () => {
    expect(loginLocation("/calls", "?campaignId=c1&view=today")).toBe(`/login?next=${encodeURIComponent("/calls?campaignId=c1&view=today")}`);
    expect(loginLocation("//evil.com", "")).toBe("/login?next=%2F");
    expect(loginLocation("/\\evil.com", "")).toBe("/login?next=%2F");
    const d = gateDecision({ pathname: "/research", search: "?q=1", env: { SDR_PASSWORD: PW }, nowMs: NOW });
    expect(d).toEqual({ action: "redirect", location: "/login?next=%2Fresearch%3Fq%3D1" });
  });
});

describe("proxy matcher", () => {
  it("skips exactly the public paths (Next's own matcher logic agrees with isPublicPath)", () => {
    for (const [p, kind] of PATHS) {
      const matched = unstable_doesMiddlewareMatch({ config, url: p });
      expect(matched, p).toBe(kind !== "public");
      expect(isPublicPath(p), p).toBe(kind === "public");
    }
    // A query string never changes the decision.
    expect(unstable_doesMiddlewareMatch({ config, url: "/login?next=/calls" })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config, url: "/calls?x=1" })).toBe(true);
    expect(unstable_doesMiddlewareMatch({ config, url: "/_next/image?url=%2Flogo.svg&w=64&q=75" })).toBe(false);
  });
});

describe("proxy()", () => {
  const saved = { ...process.env };
  // Every variable the gate reads: each test starts from none of them, so a shell value cannot change the outcome.
  const GATE_KEYS = ["SDR_PASSWORD", "SDR_SESSION_SECRET", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL", "TURSO_DATABASE_URL"];
  beforeEach(() => {
    for (const k of GATE_KEYS) delete process.env[k];
  });
  afterEach(() => {
    for (const k of GATE_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const call = (url: string, cookie?: string) => proxy(new NextRequest(url, { headers: cookie ? { cookie } : {} }));

  it("passes everything through locally without a password (unchanged behaviour)", () => {
    delete process.env.SDR_PASSWORD;
    delete process.env.VERCEL;
    for (const u of ["http://127.0.0.1:3000/calls", "http://127.0.0.1:3000/api/workspace"]) {
      const r = call(u);
      expect(r.headers.get("x-middleware-next")).toBe("1");
      expect(r.status).toBe(200);
    }
  });

  it("with a password: 307 to /login?next= for pages, 401 JSON for APIs, pass-through with a valid session", async () => {
    process.env.SDR_PASSWORD = PW;
    delete process.env.VERCEL;
    const page = call("http://127.0.0.1:3000/campaigns/c1?tab=members");
    expect(page.status).toBe(307);
    // NextRequest normalises 127.0.0.1 to localhost; the real server then relativises a same-host Location (e2e:auth).
    const loc = new URL(page.headers.get("location")!);
    expect(loc.pathname + loc.search).toBe(`/login?next=${encodeURIComponent("/campaigns/c1?tab=members")}`);
    const api = call("http://127.0.0.1:3000/api/workspace");
    expect(api.status).toBe(401);
    expect(api.headers.get("cache-control")).toBe("no-store");
    expect(await api.json()).toEqual({ error: "Sign in to continue.", code: "unauthorized" });
    const cookie = `${SESSION_COOKIE}=${signSession(sessionKey()!)}`;
    expect(call("http://127.0.0.1:3000/campaigns/c1", cookie).headers.get("x-middleware-next")).toBe("1");
    expect(call("http://127.0.0.1:3000/api/workspace", cookie).headers.get("x-middleware-next")).toBe("1");
  });

  it("on Vercel without a password: pages go to /setup, APIs answer 503 setup_required (fail closed)", async () => {
    delete process.env.SDR_PASSWORD;
    process.env.VERCEL = "1";
    const page = call("https://sdr.example/calls");
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toBe("https://sdr.example/setup");
    const api = call("https://sdr.example/api/workspace");
    expect(api.status).toBe(503);
    const body = await api.json();
    expect(body.code).toBe("setup_required");
    expect(body.error).toContain("SDR_PASSWORD");
    expect(body.error).toContain("Settings → Environment Variables");
  });

  it("with a Turso database, no password and no Vercel variable: /setup and 503 naming both places", async () => {
    // This computer, or a Vercel deployment that does not expose Vercel's system variables: the proxy cannot tell.
    process.env.TURSO_DATABASE_URL = "libsql://placeholder-db.turso.io";
    const page = call("http://127.0.0.1:3000/calls");
    expect(page.status).toBe(307);
    expect(new URL(page.headers.get("location")!).pathname).toBe("/setup");
    const api = call("http://127.0.0.1:3000/api/workspace");
    expect(api.status).toBe(503);
    const body = await api.json();
    expect(body.code).toBe("setup_required");
    expect(body.error).toMatch(/on this computer to \.env\.local, then restart the app/);
    expect(body.error).toMatch(/on Vercel in Project → Settings → Environment Variables, then redeploy/);
    expect(body.error).not.toContain("placeholder-db");
  });
});
