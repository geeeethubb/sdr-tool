/**
 * Sign-in hardening (src/lib/auth/env.ts):
 *  - Secrets: a SDR_PASSWORD / SDR_SESSION_SECRET that is blank after trimming counts as unset (fail closed on a hosted
 *    deployment); any other value is used exactly as given, never trimmed.
 *  - Hosting signals: VERCEL, VERCEL_ENV, VERCEL_URL, VERCEL_BRANCH_URL, VERCEL_PROJECT_PRODUCTION_URL or
 *    TURSO_DATABASE_URL non-empty -> a password is required (setup_required without one). With none of them and no
 *    password the local pilot stays open, exactly as before.
 *  - The 503 / Setup needed wording names the right place: the Vercel project (redeploy) when a Vercel signal is set;
 *    with only TURSO_DATABASE_URL, both places (this computer's .env.local and restart, or the Vercel project and
 *    redeploy), because a Vercel deployment that does not expose its system variables looks the same.
 * Checked on the pure helpers, the gate decision, the real proxy() and handle(). Throwaway placeholder values only.
 */
import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  authMode,
  onVercel,
  passwordConfigured,
  passwordRequired,
  sdrPassword,
  sdrSessionSecret,
  SETUP_REQUIRED_MESSAGE,
  SETUP_REQUIRED_MESSAGE_TURSO,
  SETUP_REQUIRED_MESSAGE_VERCEL,
  setupPlace,
  setupRequiredMessage,
  sharedDatabase,
  VERCEL_SIGNALS,
} from "@/lib/auth/env";
import { gateDecision } from "@/lib/auth/gate";
import { hasValidSession, passwordMatches, SESSION_COOKIE, sessionKey, signSession, verifySession } from "@/lib/auth/session";
import { handle, json } from "@/lib/http";
import { proxy } from "@/proxy";

type Env = Record<string, string | undefined>;

const PW = "test-password-not-real";
const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const TURSO_URL = "libsql://placeholder-db-zz9.turso.io";
const BLANKS = ["", " ", "   ", "\t", "\n", " \r\n\t ", "\u00a0", "\ufeff", "\u2003 \u3000"];

/** Every variable the gate reads; each test starts with all of them unset. */
const KEYS = ["SDR_PASSWORD", "SDR_SESSION_SECRET", "TURSO_DATABASE_URL", ...VERCEL_SIGNALS];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
function setEnv(e: Env) {
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(e)) if (v !== undefined) process.env[k] = v;
}

/** One environment per hosting signal (each alone), with a placeholder value of the kind Vercel / Turso would set. */
const SIGNALS: [string, Env][] = [
  ["VERCEL", { VERCEL: "1" }],
  ["VERCEL_ENV", { VERCEL_ENV: "production" }],
  ["VERCEL_ENV (preview)", { VERCEL_ENV: "preview" }],
  ["VERCEL_URL", { VERCEL_URL: "your-project-abc123-your-team.vercel.app" }],
  ["VERCEL_BRANCH_URL", { VERCEL_BRANCH_URL: "your-project-git-main-your-team.vercel.app" }],
  ["VERCEL_PROJECT_PRODUCTION_URL", { VERCEL_PROJECT_PRODUCTION_URL: "your-project.vercel.app" }],
  ["TURSO_DATABASE_URL", { TURSO_DATABASE_URL: TURSO_URL }],
];
const VERCEL_ONLY = SIGNALS.filter(([n]) => n.startsWith("VERCEL"));

/** "No hosting signal": unset, or every signal present but empty (how the test harness blanks them). */
const LOCAL: [string, Env][] = [
  ["nothing set", {}],
  ["every signal empty", Object.fromEntries([...VERCEL_SIGNALS, "TURSO_DATABASE_URL"].map((k) => [k, ""]))],
  ["unrelated variables only", { SDR_ALLOWED_HOSTS: "sdr-laptop.local", SDR_DB_DRIVER: "libsql", TURSO_AUTH_TOKEN: "PLACEHOLDER_TOKEN" }],
];

describe("secrets: blank after trimming counts as unset; anything else is used exactly as given", () => {
  it.each(BLANKS.map((b) => [JSON.stringify(b), b]))("SDR_PASSWORD=%s is not a password", (_, blank) => {
    expect(sdrPassword({ SDR_PASSWORD: blank })).toBeNull();
    expect(passwordConfigured({ SDR_PASSWORD: blank })).toBe(false);
    expect(sessionKey({ SDR_PASSWORD: blank })).toBeNull();
    // Locally it stays open (as with no password at all); hosted it fails closed instead of accepting the blank.
    expect(authMode({ SDR_PASSWORD: blank })).toBe("open");
    expect(authMode({ SDR_PASSWORD: blank, VERCEL: "1" })).toBe("setup_required");
    expect(authMode({ SDR_PASSWORD: blank, TURSO_DATABASE_URL: TURSO_URL })).toBe("setup_required");
    // Nothing verifies, and typing the blank never matches.
    expect(passwordMatches(blank, sdrPassword({ SDR_PASSWORD: blank }))).toBe(false);
    const forged = signSession(sessionKey({ SDR_PASSWORD: PW })!, NOW);
    expect(hasValidSession(`${SESSION_COOKIE}=${forged}`, { SDR_PASSWORD: blank, VERCEL: "1" }, NOW)).toBe(false);
  });

  it.each([" leading-space-pw", "trailing-space-pw ", " both-ends-pw ", "inner space pw", "\ttab-pw\n", "x"])(
    "SDR_PASSWORD=%j is used exactly as given (never trimmed)",
    (pw) => {
      const env = { SDR_PASSWORD: pw, VERCEL: "1" };
      expect(sdrPassword(env)).toBe(pw);
      expect(authMode(env)).toBe("password");
      expect(passwordMatches(pw, sdrPassword(env))).toBe(true);
      if (pw.trim() !== pw) expect(passwordMatches(pw.trim(), sdrPassword(env))).toBe(false);
      expect(passwordMatches(` ${pw}`, sdrPassword(env))).toBe(false);
    },
  );

  it.each(BLANKS.map((b) => [JSON.stringify(b), b]))("SDR_SESSION_SECRET=%s falls back to the password-derived key", (_, blank) => {
    expect(sdrSessionSecret({ SDR_SESSION_SECRET: blank })).toBeNull();
    const withBlank = sessionKey({ SDR_PASSWORD: PW, SDR_SESSION_SECRET: blank })!;
    const without = sessionKey({ SDR_PASSWORD: PW })!;
    expect(withBlank.equals(without)).toBe(true);
    // A cookie signed under either verifies under the other: setting a blank secret signs nobody out.
    expect(verifySession(signSession(without, NOW), withBlank, NOW)).toBe(true);
  });

  it("a non-blank SDR_SESSION_SECRET is used exactly as given (edge spaces are part of it)", () => {
    const secret = " test-secret-0123456789abcdef ";
    expect(sdrSessionSecret({ SDR_SESSION_SECRET: secret })).toBe(secret);
    const exact = sessionKey({ SDR_PASSWORD: PW, SDR_SESSION_SECRET: secret })!;
    const trimmed = sessionKey({ SDR_PASSWORD: PW, SDR_SESSION_SECRET: secret.trim() })!;
    const none = sessionKey({ SDR_PASSWORD: PW })!;
    expect(exact.equals(trimmed)).toBe(false);
    expect(exact.equals(none)).toBe(false);
  });

  it("reads the same rule from process.env (no env argument)", () => {
    setEnv({ SDR_PASSWORD: "  ", SDR_SESSION_SECRET: "\t" });
    expect(sdrPassword()).toBeNull();
    expect(sdrSessionSecret()).toBeNull();
    expect(authMode()).toBe("open");
    setEnv({ SDR_PASSWORD: " pw-with-edges-not-real " });
    expect(sdrPassword()).toBe(" pw-with-edges-not-real ");
    expect(authMode()).toBe("password");
  });
});

describe("hosting signals: any one requires a password (fail closed)", () => {
  it.each(LOCAL)("local default (%s): open", (_, env) => {
    expect(onVercel(env)).toBe(false);
    expect(sharedDatabase(env)).toBe(false);
    expect(passwordRequired(env)).toBe(false);
    expect(authMode(env)).toBe("open");
    expect(authMode({ ...env, SDR_PASSWORD: PW })).toBe("password");
  });

  it.each(SIGNALS)("%s alone: setup_required without a password, password with one", (name, env) => {
    expect(passwordRequired(env)).toBe(true);
    expect(authMode(env)).toBe("setup_required");
    expect(authMode({ ...env, SDR_PASSWORD: "" })).toBe("setup_required");
    expect(authMode({ ...env, SDR_PASSWORD: " " })).toBe("setup_required");
    expect(authMode({ ...env, SDR_PASSWORD: PW })).toBe("password");
    expect(onVercel(env)).toBe(name.startsWith("VERCEL"));
    expect(sharedDatabase(env)).toBe(name === "TURSO_DATABASE_URL");
  });

  it("any non-empty value counts, even one that looks like 'off' (the gate fails closed)", () => {
    for (const v of ["0", "false", " ", "\t"]) {
      for (const k of [...VERCEL_SIGNALS, "TURSO_DATABASE_URL"]) expect(authMode({ [k]: v }), `${k}=${JSON.stringify(v)}`).toBe("setup_required");
    }
  });

  it("names exactly the Vercel system variables the app reads", () => {
    expect([...VERCEL_SIGNALS]).toEqual(["VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"]);
  });
});

describe("setup text names the right place, never a value", () => {
  it("Vercel (any Vercel signal, with or without Turso): Environment Variables, then redeploy", () => {
    for (const [name, env] of [...VERCEL_ONLY, ["VERCEL + Turso", { VERCEL: "1", TURSO_DATABASE_URL: TURSO_URL }] as [string, Env]]) {
      expect(setupPlace(env), name).toBe("vercel");
      expect(setupRequiredMessage(env), name).toBe(SETUP_REQUIRED_MESSAGE_VERCEL);
    }
    expect(SETUP_REQUIRED_MESSAGE_VERCEL).toContain("SDR_PASSWORD");
    expect(SETUP_REQUIRED_MESSAGE_VERCEL).toContain("Settings → Environment Variables");
    expect(SETUP_REQUIRED_MESSAGE_VERCEL).toMatch(/then redeploy\.$/);
    expect(SETUP_REQUIRED_MESSAGE_VERCEL).not.toMatch(/\.env\.local|restart/);
  });

  it("only Turso (this computer, or Vercel without its system variables): both places, .env.local + restart and Vercel + redeploy", () => {
    // TURSO_DATABASE_URL alone (with the unrelated variables a Vercel deployment would still have) cannot say where the
    // server runs, so neither place may be left out: a Vercel operator told "only .env.local" would be stuck.
    for (const env of [{ TURSO_DATABASE_URL: TURSO_URL }, { TURSO_DATABASE_URL: TURSO_URL, TURSO_AUTH_TOKEN: "PLACEHOLDER_TOKEN", NODE_ENV: "production" }]) {
      const why = JSON.stringify(Object.keys(env));
      expect(setupPlace(env), why).toBe("either");
      expect(setupRequiredMessage(env), why).toBe(SETUP_REQUIRED_MESSAGE_TURSO);
      expect(setupRequiredMessage(env), why).not.toContain(TURSO_URL);
      expect(setupRequiredMessage(env), why).not.toContain("PLACEHOLDER_TOKEN");
    }
    expect(SETUP_REQUIRED_MESSAGE_TURSO).toContain("SDR_PASSWORD");
    expect(SETUP_REQUIRED_MESSAGE_TURSO).toContain("TURSO_DATABASE_URL");
    expect(SETUP_REQUIRED_MESSAGE_TURSO).toMatch(/on this computer to \.env\.local, then restart the app/);
    expect(SETUP_REQUIRED_MESSAGE_TURSO).toMatch(/on Vercel in Project → Settings → Environment Variables, then redeploy/);
    // A Vercel signal settles it: the Vercel text, never .env.local.
    expect(setupPlace({ TURSO_DATABASE_URL: TURSO_URL, VERCEL_ENV: "production" })).toBe("vercel");
  });

  it("the shared constant (for callers without the environment) is right in both places", () => {
    expect(SETUP_REQUIRED_MESSAGE).toContain("SDR_PASSWORD");
    expect(SETUP_REQUIRED_MESSAGE).toMatch(/on Vercel in Project → Settings → Environment Variables, then redeploy/);
    expect(SETUP_REQUIRED_MESSAGE).toMatch(/on this computer to \.env\.local, then restart the app/);
  });
});

describe("gate decision for each signal", () => {
  const cookie = `${SESSION_COOKIE}=${signSession(sessionKey({ SDR_PASSWORD: PW })!, NOW)}`;
  const decide = (pathname: string, env: Env, cookieHeader: string | null = null) => gateDecision({ pathname, cookieHeader, env, nowMs: NOW });

  it.each(LOCAL)("local default (%s): pages and APIs pass, exactly as before", (_, env) => {
    for (const p of ["/", "/calls", "/api/workspace", "/api/batch/launch"]) expect(decide(p, env), p).toEqual({ action: "next" });
  });

  it.each(SIGNALS)("%s without a password: pages -> /setup, APIs -> 503 with the place's text, whatever the cookie", (_, env) => {
    for (const c of [null, cookie]) {
      expect(decide("/calls", env, c)).toEqual({ action: "redirect", location: "/setup" });
      expect(decide("/api/workspace", env, c)).toEqual({
        action: "json",
        status: 503,
        body: { error: setupRequiredMessage(env), code: "setup_required" },
      });
    }
    // Still reachable without signing in: sign-in, setup, the auth API and cron (which checks CRON_SECRET itself).
    for (const p of ["/login", "/setup", "/api/auth/login", "/api/auth/logout", "/api/cron/runs"]) expect(decide(p, env), p).toEqual({ action: "next" });
  });

  it.each(SIGNALS)("%s with a whitespace-only password: still setup_required", (_, env) => {
    expect(decide("/api/workspace", { ...env, SDR_PASSWORD: "   " })).toMatchObject({ action: "json", status: 503 });
    expect(decide("/calls", { ...env, SDR_PASSWORD: "\t" })).toEqual({ action: "redirect", location: "/setup" });
  });

  it.each(SIGNALS)("%s with a password: the normal sign-in gate", (_, env) => {
    const e = { ...env, SDR_PASSWORD: PW };
    expect(decide("/api/workspace", e)).toMatchObject({ action: "json", status: 401, body: { code: "unauthorized" } });
    expect(decide("/calls", e)).toEqual({ action: "redirect", location: "/login?next=%2Fcalls" });
    expect(decide("/api/workspace", e, cookie)).toEqual({ action: "next" });
  });
});

describe("proxy() and handle() read the signals from process.env", () => {
  const call = (url: string) => proxy(new NextRequest(url));
  let ran = 0;
  const route = handle(async () => {
    ran++;
    return json({ ok: true });
  });
  const ctx = { params: Promise.resolve({}) };
  const api = (p: string) => route(new Request(`http://127.0.0.1:3000${p}`), ctx);

  it("local default: the proxy passes everything and handle() runs the route", async () => {
    setEnv({});
    expect(call("http://127.0.0.1:3000/calls").headers.get("x-middleware-next")).toBe("1");
    expect(call("http://127.0.0.1:3000/api/workspace").headers.get("x-middleware-next")).toBe("1");
    ran = 0;
    expect((await api("/api/workspace")).status).toBe(200);
    expect(ran).toBe(1);
  });

  it("whitespace-only SDR_PASSWORD locally: still open (it counts as unset)", async () => {
    setEnv({ SDR_PASSWORD: "   " });
    expect(call("http://127.0.0.1:3000/api/workspace").headers.get("x-middleware-next")).toBe("1");
    ran = 0;
    expect((await api("/api/workspace")).status).toBe(200);
    expect(ran).toBe(1);
  });

  it.each(SIGNALS)("%s without a password: proxy -> /setup and 503; handle() -> 503 and the route never runs", async (_, env) => {
    for (const pw of [undefined, " "]) {
      setEnv({ ...env, SDR_PASSWORD: pw });
      const page = call("http://127.0.0.1:3000/calls");
      expect(page.status).toBe(307);
      expect(new URL(page.headers.get("location")!).pathname).toBe("/setup");
      const viaProxy = call("http://127.0.0.1:3000/api/workspace");
      expect(viaProxy.status).toBe(503);
      const proxied = await viaProxy.json();
      expect(proxied).toEqual({ error: setupRequiredMessage(env), code: "setup_required" });
      // Any of these may be a Vercel deployment, so the Vercel step is always there; .env.local only without a Vercel signal.
      expect(proxied.error).toMatch(/Settings → Environment Variables, then redeploy/);
      expect(proxied.error.includes(".env.local")).toBe(!onVercel(env));
      ran = 0;
      const res = await api("/api/workspace");
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.code).toBe("setup_required");
      expect(body.error).toContain("SDR_PASSWORD");
      for (const v of Object.values(env)) if (v!.length > 8) expect(JSON.stringify(body)).not.toContain(v!); // never a value
      expect(ran).toBe(0);
    }
  });
});
