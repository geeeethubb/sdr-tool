/**
 * POST /api/auth/login and POST /api/auth/logout (DESIGN.md §3): constant-time password check, a fixed delay on
 * failure, the signed cookie's attributes, sanitised `next`, sign-in off locally / fail closed on Vercel without a
 * password, and a full sign-in -> API -> sign-out round trip through handle(). Throwaway test values only.
 */
import { afterEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { handle, json } from "@/lib/http";
import { LOGIN_FAILURE_DELAY_MS, SESSION_MAX_AGE_S } from "@/lib/auth/session";

const PW = "test-password-not-real";
const KEYS = ["SDR_PASSWORD", "SDR_SESSION_SECRET", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL", "TURSO_DATABASE_URL"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
function setEnv(e: Record<string, string>) {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, e);
}

const ctx = { params: Promise.resolve({}) };
const BASE = "http://127.0.0.1:3000";
function post(p: string, body?: unknown, headers: Record<string, string> = {}, base = BASE) {
  return new Request(base + p, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}
const sessionFrom = (res: Response) => /(?:^|,\s*)sdr_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? null;

describe("POST /api/auth/login", () => {
  it("wrong password: 401 invalid_password after the fixed delay, no cookie", async () => {
    setEnv({ SDR_PASSWORD: PW });
    for (const pw of ["wrong", "", PW.slice(0, -1), PW + "x"]) {
      const t0 = performance.now();
      const res = await login(post("/api/auth/login", { password: pw, next: "/calls" }), ctx);
      const ms = performance.now() - t0;
      expect(res.status).toBe(401);
      expect(ms).toBeGreaterThanOrEqual(LOGIN_FAILURE_DELAY_MS - 20);
      const body = await res.json();
      expect(body.code).toBe("invalid_password"); // not "unauthorized": the login form must not redirect to itself
      expect(body.error).toBeTruthy();
      expect(JSON.stringify(body)).not.toContain(PW);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    expect(LOGIN_FAILURE_DELAY_MS).toBeGreaterThanOrEqual(400);
  });

  it("right password: {ok, next} and an httpOnly, SameSite=Lax, Path=/, 30-day cookie (not Secure on plain local http)", async () => {
    setEnv({ SDR_PASSWORD: PW });
    const res = await login(post("/api/auth/login", { password: PW, next: "/calls?view=today" }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, next: "/calls?view=today" });
    const sc = res.headers.get("set-cookie")!;
    expect(sc).toMatch(/^sdr_session=\d+\.[A-Za-z0-9_-]{43};/);
    expect(sc).toMatch(/;\s*HttpOnly/i);
    expect(sc).toMatch(/;\s*SameSite=Lax/i);
    expect(sc).toMatch(/;\s*Path=\/(;|$)/);
    expect(sc).toMatch(new RegExp(`;\\s*Max-Age=${SESSION_MAX_AGE_S}(;|$)`));
    expect(sc).toMatch(/;\s*Expires=/);
    expect(sc).not.toMatch(/;\s*Secure/i);
    expect(sc).not.toContain(PW);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("sets Secure on https, behind an https proxy, and on Vercel", async () => {
    setEnv({ SDR_PASSWORD: PW });
    const https = await login(post("/api/auth/login", { password: PW }, {}, "https://sdr.example"), ctx);
    expect(https.headers.get("set-cookie")).toMatch(/;\s*Secure/i);
    const fwd = await login(post("/api/auth/login", { password: PW }, { "x-forwarded-proto": "https" }), ctx);
    expect(fwd.headers.get("set-cookie")).toMatch(/;\s*Secure/i);
    setEnv({ SDR_PASSWORD: PW, VERCEL: "1" });
    const vercel = await login(post("/api/auth/login", { password: PW }), ctx);
    expect(vercel.headers.get("set-cookie")).toMatch(/;\s*Secure/i);
    // Any Vercel signal counts, even when VERCEL itself is not exposed.
    setEnv({ SDR_PASSWORD: PW, VERCEL_ENV: "production" });
    const env = await login(post("/api/auth/login", { password: PW }), ctx);
    expect(env.headers.get("set-cookie")).toMatch(/;\s*Secure/i);
  });

  it.each([
    [undefined, "/"],
    [null, "/"],
    ["/campaigns/c1", "/campaigns/c1"],
    ["//evil.com", "/"],
    ["/\\evil.com", "/"],
    ["https://evil.com", "/"],
    ["javascript:alert(1)", "/"],
    ["/login", "/"],
  ])("sanitises next=%j to %j", async (next, want) => {
    setEnv({ SDR_PASSWORD: PW });
    const res = await login(post("/api/auth/login", next === undefined ? { password: PW } : { password: PW, next }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).next).toBe(want);
  });

  it("locally without a password: sign-in is off (409), nothing is set", async () => {
    setEnv({});
    const res = await login(post("/api/auth/login", { password: "anything" }), ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("sign_in_off");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("on Vercel without a password: 503 setup_required (fail closed)", async () => {
    setEnv({ VERCEL: "1" });
    const res = await login(post("/api/auth/login", { password: "" }), ctx);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("setup_required");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("a whitespace-only SDR_PASSWORD counts as unset: sign-in off locally (409), 503 when hosted, never signs in", async () => {
    for (const blank of [" ", "   ", "\t\n"]) {
      setEnv({ SDR_PASSWORD: blank });
      const local = await login(post("/api/auth/login", { password: blank }), ctx);
      expect(local.status).toBe(409);
      expect((await local.json()).code).toBe("sign_in_off");
      expect(local.headers.get("set-cookie")).toBeNull();
      const hostedEnvs: Record<string, string>[] = [{ VERCEL: "1" }, { VERCEL_ENV: "production" }, { TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" }];
      for (const hosted of hostedEnvs) {
        setEnv({ SDR_PASSWORD: blank, ...hosted });
        const res = await login(post("/api/auth/login", { password: blank }), ctx);
        expect(res.status).toBe(503);
        expect((await res.json()).code).toBe("setup_required");
        expect(res.headers.get("set-cookie")).toBeNull();
      }
    }
  });

  it("a password with spaces at the ends is used exactly as given (typing it trimmed is wrong)", async () => {
    const pw = ` ${PW} `;
    setEnv({ SDR_PASSWORD: pw, VERCEL: "1" });
    expect((await login(post("/api/auth/login", { password: PW }), ctx)).status).toBe(401);
    const ok = await login(post("/api/auth/login", { password: pw }), ctx);
    expect(ok.status).toBe(200);
    expect(sessionFrom(ok)).toBeTruthy();
  });

  it("with a Turso database on this computer and no password: 503 setup_required (fail closed)", async () => {
    setEnv({ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" });
    const res = await login(post("/api/auth/login", { password: "anything" }), ctx);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("setup_required");
    expect(body.error).toContain(".env.local"); // the shared text names both places
    expect(JSON.stringify(body)).not.toContain("placeholder-db");
  });

  it("rejects a non-JSON body and a cross-site sign-in (login CSRF)", async () => {
    setEnv({ SDR_PASSWORD: PW });
    expect((await login(post("/api/auth/login", "password=x", { "content-type": "application/x-www-form-urlencoded" }), ctx)).status).toBe(400);
    expect((await login(post("/api/auth/login", { password: 123 }), ctx)).status).toBe(400);
    const cross = await login(post("/api/auth/login", { password: PW }, { host: "127.0.0.1:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" }), ctx);
    expect(cross.status).toBe(403);
    expect(cross.headers.get("set-cookie")).toBeNull();
  });
});

describe("POST /api/auth/logout", () => {
  it("clears the cookie (Max-Age=0, same attributes), with or without a session", async () => {
    setEnv({ SDR_PASSWORD: PW });
    const res = await logout(post("/api/auth/logout"), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const sc = res.headers.get("set-cookie")!;
    expect(sc).toMatch(/^sdr_session=;/);
    expect(sc).toMatch(/;\s*Max-Age=0(;|$)/);
    expect(sc).toMatch(/;\s*Path=\/(;|$)/);
    expect(sc).toMatch(/;\s*HttpOnly/i);
    setEnv({ SDR_PASSWORD: PW, VERCEL: "1" });
    expect((await logout(post("/api/auth/logout"), ctx)).headers.get("set-cookie")).toMatch(/;\s*Secure/i);
  });

  it("refuses a cross-site sign-out", async () => {
    setEnv({ SDR_PASSWORD: PW });
    const res = await logout(post("/api/auth/logout", undefined, { host: "127.0.0.1:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" }), ctx);
    expect(res.status).toBe(403);
  });
});

describe("round trip through handle()", () => {
  it("sign in -> API 200 with the cookie -> sign out -> 401 without it; a new password invalidates the old cookie", async () => {
    setEnv({ SDR_PASSWORD: PW });
    const api = handle(async () => json({ ok: true }));
    const at = (cookie?: string) => api(new Request(`${BASE}/api/workspace`, { headers: cookie ? { cookie } : {} }), ctx);
    expect((await at()).status).toBe(401);
    const res = await login(post("/api/auth/login", { password: PW }), ctx);
    const value = sessionFrom(res)!;
    expect(value).toBeTruthy();
    expect((await at(`sdr_session=${value}`)).status).toBe(200);
    const out = await logout(post("/api/auth/logout", undefined, { cookie: `sdr_session=${value}` }), ctx);
    expect(sessionFrom(out)).toBe(""); // the browser drops the cookie
    expect((await at()).status).toBe(401);
    process.env.SDR_PASSWORD = "test-password-rotated";
    expect((await at(`sdr_session=${value}`)).status).toBe(401);
  });
});
