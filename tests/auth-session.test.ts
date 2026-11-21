/**
 * Sign-in session module (DESIGN.md §3): the signed `sdr_session` cookie (sign, verify, tamper, expiry, rotation when
 * the password or the session secret changes), the constant-time password check, `next=` sanitising, cookie
 * attributes and the auth mode read from the environment. Throwaway test values only.
 */
import { describe, expect, it } from "vitest";
import { authMode, isAuthExemptApiPath, onVercel, passwordConfigured, sdrPassword } from "@/lib/auth/env";
import {
  clearedSessionCookie,
  DEFAULT_NEXT,
  hasValidSession,
  passwordMatches,
  readCookie,
  sanitizeNext,
  SESSION_COOKIE,
  SESSION_MAX_AGE_S,
  sessionCookie,
  sessionKey,
  signSession,
  verifySession,
  wantsSecureCookie,
} from "@/lib/auth/session";

const PW = "test-password-not-real";
const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const env = (e: Record<string, string>) => e;

describe("auth mode from the environment", () => {
  it.each([
    [{}, "open"],
    [{ SDR_PASSWORD: "" }, "open"],
    [{ VERCEL: "" }, "open"],
    [{ VERCEL: "0" }, "setup_required"], // any non-empty value counts (fail closed), like the rest of src
    [{ VERCEL: "1" }, "setup_required"],
    [{ VERCEL: "1", SDR_PASSWORD: "" }, "setup_required"],
    [{ SDR_PASSWORD: PW }, "password"],
    [{ SDR_PASSWORD: PW, VERCEL: "1" }, "password"],
    // Blank after trimming counts as unset (open locally, fail closed when hosted); anything else is used as given.
    [{ SDR_PASSWORD: "   " }, "open"],
    [{ SDR_PASSWORD: " \t\n" }, "open"],
    [{ SDR_PASSWORD: "   ", VERCEL: "1" }, "setup_required"],
    [{ SDR_PASSWORD: ` ${PW} ` }, "password"],
    // Every hosting signal fails closed, not only VERCEL.
    [{ VERCEL_ENV: "production" }, "setup_required"],
    [{ VERCEL_URL: "your-project-abc123-your-team.vercel.app" }, "setup_required"],
    [{ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" }, "setup_required"],
    [{ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io", SDR_PASSWORD: PW }, "password"],
    [{ TURSO_DATABASE_URL: "", VERCEL_ENV: "", VERCEL_URL: "" }, "open"],
  ])("%j -> %s", (e, mode) => {
    expect(authMode(e)).toBe(mode);
    expect(passwordConfigured(e)).toBe(mode === "password");
  });

  it("reads VERCEL and SDR_PASSWORD without exposing more than a boolean/mode", () => {
    expect(onVercel({ VERCEL: "1" })).toBe(true);
    expect(onVercel({ VERCEL: "" })).toBe(false);
    expect(onVercel({})).toBe(false);
    expect(onVercel({ VERCEL_ENV: "preview" })).toBe(true);
    expect(onVercel({ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" })).toBe(false); // Turso is not Vercel
    expect(sdrPassword({ SDR_PASSWORD: PW })).toBe(PW);
    expect(sdrPassword({ SDR_PASSWORD: ` ${PW} ` })).toBe(` ${PW} `);
    expect(sdrPassword({ SDR_PASSWORD: "  " })).toBeNull();
    expect(sdrPassword({})).toBeNull();
  });

  it("exempts only /api/auth/* and /api/cron/* from the API session check", () => {
    expect(isAuthExemptApiPath("/api/auth/login")).toBe(true);
    expect(isAuthExemptApiPath("/api/cron/runs")).toBe(true);
    expect(isAuthExemptApiPath("/api/auth")).toBe(false);
    expect(isAuthExemptApiPath("/api/authx/login")).toBe(false);
    expect(isAuthExemptApiPath("/api/workspace")).toBe(false);
  });
});

describe("session cookie", () => {
  const key = sessionKey(env({ SDR_PASSWORD: PW }))!;

  it("has no key (and so verifies nothing) without a password", () => {
    expect(sessionKey({})).toBeNull();
    expect(verifySession(signSession(key, NOW), null, NOW)).toBe(false);
    expect(hasValidSession(`${SESSION_COOKIE}=${signSession(key, NOW)}`, {}, NOW)).toBe(false);
  });

  it("signs <exp>.<hmac> with a 30-day expiry and verifies it", () => {
    const v = signSession(key, NOW);
    expect(v).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/);
    expect(Number(v.split(".")[0])).toBe(Math.floor(NOW / 1000) + SESSION_MAX_AGE_S);
    expect(SESSION_MAX_AGE_S).toBe(30 * 24 * 3600);
    expect(verifySession(v, key, NOW)).toBe(true);
    expect(verifySession(v, key, NOW + 29 * 24 * 3600 * 1000)).toBe(true);
  });

  it("rejects an expired value (at and after the expiry second)", () => {
    const v = signSession(key, NOW);
    expect(verifySession(v, key, NOW + SESSION_MAX_AGE_S * 1000 - 1000)).toBe(true);
    expect(verifySession(v, key, NOW + SESSION_MAX_AGE_S * 1000)).toBe(false);
    expect(verifySession(v, key, NOW + 31 * 24 * 3600 * 1000)).toBe(false);
  });

  it("rejects tampering: a changed signature, a moved expiry, a swapped signature", () => {
    const v = signSession(key, NOW);
    const [exp, sig] = v.split(".");
    const flipped = sig.slice(0, 10) + (sig[10] === "A" ? "B" : "A") + sig.slice(11);
    expect(verifySession(`${exp}.${flipped}`, key, NOW)).toBe(false);
    expect(verifySession(`${Number(exp) + 3600}.${sig}`, key, NOW)).toBe(false);
    const other = signSession(key, NOW + 5000).split(".")[1];
    if (other !== sig) expect(verifySession(`${exp}.${other}`, key, NOW)).toBe(false);
  });

  it("rejects malformed values before comparing", () => {
    const sig = signSession(key, NOW).split(".")[1];
    for (const bad of [
      "",
      "abc",
      ".",
      `.${sig}`,
      `123.`,
      `-1.${sig}`,
      `12.5.${sig}`,
      `1e9.${sig}`,
      `${Math.floor(NOW / 1000) + 100}.${sig}=`,
      `${Math.floor(NOW / 1000) + 100}.${sig}x`,
      `${Math.floor(NOW / 1000) + 100}.${sig.slice(1)}`,
      `${Math.floor(NOW / 1000) + 100}.${sig.replace(/./, "+")}`,
      ` ${signSession(key, NOW)}`,
      `${"9".repeat(13)}.${sig}`,
    ]) {
      expect(verifySession(bad, key, NOW), JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [undefined, null, 123, {}, ["x"]]) expect(verifySession(bad, key, NOW)).toBe(false);
  });

  it("rejects an expiry impossibly far ahead (more than 30 days plus skew)", () => {
    // Only someone holding the key could sign one; still never accept it.
    const farKey = key;
    const far = signSession(farKey, NOW + 60 * 24 * 3600 * 1000);
    expect(verifySession(far, farKey, NOW)).toBe(false);
  });

  it("changing the password signs everyone out (no session secret)", () => {
    const v = signSession(key, NOW);
    const rotated = sessionKey(env({ SDR_PASSWORD: "test-password-rotated" }))!;
    expect(verifySession(v, rotated, NOW)).toBe(false);
    expect(hasValidSession(`${SESSION_COOKIE}=${v}`, { SDR_PASSWORD: "test-password-rotated" }, NOW)).toBe(false);
    expect(hasValidSession(`${SESSION_COOKIE}=${v}`, { SDR_PASSWORD: PW }, NOW)).toBe(true);
  });

  it("with SDR_SESSION_SECRET: signs with the secret, and changing either the secret or the password signs everyone out", () => {
    const a = { SDR_PASSWORD: PW, SDR_SESSION_SECRET: "test-secret-aaaaaaaaaaaaaaaaaaaaaaaa" };
    const v = signSession(sessionKey(a)!, NOW);
    expect(hasValidSession(`${SESSION_COOKIE}=${v}`, a, NOW)).toBe(true);
    // A key derived from the password alone does not verify a secret-signed cookie (the secret really is used).
    expect(hasValidSession(`${SESSION_COOKIE}=${v}`, { SDR_PASSWORD: PW }, NOW)).toBe(false);
    expect(hasValidSession(`${SESSION_COOKIE}=${v}`, { ...a, SDR_SESSION_SECRET: "test-secret-bbbbbbbbbbbbbbbbbbbbbbbb" }, NOW)).toBe(false);
    expect(hasValidSession(`${SESSION_COOKIE}=${v}`, { ...a, SDR_PASSWORD: "test-password-rotated" }, NOW)).toBe(false);
  });

  it("reads the session from a Cookie header among other cookies (and ignores look-alike names)", () => {
    const v = signSession(key, NOW);
    expect(readCookie(`a=1; ${SESSION_COOKIE}=${v}; b=2`, SESSION_COOKIE)).toBe(v);
    expect(readCookie(`x${SESSION_COOKIE}=${v}`, SESSION_COOKIE)).toBeNull();
    expect(readCookie("", SESSION_COOKIE)).toBeNull();
    expect(readCookie(null, SESSION_COOKIE)).toBeNull();
    expect(hasValidSession(`theme=dark; ${SESSION_COOKIE}=${v}`, { SDR_PASSWORD: PW }, NOW)).toBe(true);
    expect(hasValidSession(`theme=dark`, { SDR_PASSWORD: PW }, NOW)).toBe(false);
    expect(hasValidSession(null, { SDR_PASSWORD: PW }, NOW)).toBe(false);
  });
});

describe("password check", () => {
  it("matches only the exact password (any length, unicode included)", () => {
    expect(passwordMatches(PW, PW)).toBe(true);
    expect(passwordMatches("test-password-not-rea", PW)).toBe(false);
    expect(passwordMatches(PW + " ", PW)).toBe(false);
    expect(passwordMatches("", PW)).toBe(false);
    expect(passwordMatches("x".repeat(5000), PW)).toBe(false);
    expect(passwordMatches("pässwörd-tést", "pässwörd-tést")).toBe(true);
  });

  it("never matches without a configured password or with non-string input", () => {
    expect(passwordMatches("", null)).toBe(false);
    expect(passwordMatches(PW, null)).toBe(false);
    for (const bad of [undefined, null, 123, {}, [PW]]) expect(passwordMatches(bad, PW)).toBe(false);
  });

  it("compares equal-length digests with crypto.timingSafeEqual (source check)", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const src = fs.readFileSync(path.join(__dirname, "..", "src", "lib", "auth", "session.ts"), "utf8");
    const fn = src.slice(src.indexOf("export function passwordMatches"), src.indexOf("\n}\n", src.indexOf("export function passwordMatches")));
    expect(fn).toContain('createHash("sha256")');
    expect(fn).toContain("timingSafeEqual(a, b)");
    expect(fn).not.toMatch(/input\s*[!=]==?\s*password|password\s*[!=]==?\s*input/);
  });
});

describe("next= sanitising", () => {
  it.each([
    ["/calls", "/calls"],
    ["/calls?campaignId=c1&view=today", "/calls?campaignId=c1&view=today"],
    ["/research/searches/s%2F1#top", "/research/searches/s%2F1#top"],
    ["/", "/"],
    ["/campaigns/c1", "/campaigns/c1"],
  ])("keeps the same-site path %s", (raw, want) => {
    expect(sanitizeNext(raw)).toBe(want);
  });

  it.each([
    "//evil.com",
    "//evil.com/calls",
    "///evil.com",
    "/\\evil.com",
    "/\\/evil.com",
    "\\\\evil.com",
    "https://evil.com",
    "http://127.0.0.1:3000/calls",
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,hi",
    "evil.com",
    " /calls",
    "/\t/evil.com",
    "/\n/evil.com",
    "/calls\r\nSet-Cookie: x=1",
    "/a\\b",
    "/login",
    "/login?next=/calls",
    "/setup",
    "/calls/../login",
    "",
  ])("rejects %j", (raw) => {
    expect(sanitizeNext(raw)).toBe(DEFAULT_NEXT);
  });

  it("rejects non-strings and very long values", () => {
    for (const bad of [undefined, null, 1, {}, ["/calls"]]) expect(sanitizeNext(bad)).toBe(DEFAULT_NEXT);
    expect(sanitizeNext("/" + "a".repeat(3000))).toBe(DEFAULT_NEXT);
    expect(DEFAULT_NEXT).toBe("/");
  });
});

describe("cookie attributes", () => {
  it("sets an httpOnly, SameSite=Lax, Path=/ cookie for 30 days, Secure only when asked", () => {
    const c = sessionCookie("v", false, NOW);
    expect(c).toMatchObject({ name: "sdr_session", value: "v", httpOnly: true, sameSite: "lax", path: "/", secure: false, maxAge: SESSION_MAX_AGE_S });
    expect(c.expires.getTime()).toBe(NOW + SESSION_MAX_AGE_S * 1000);
    expect(sessionCookie("v", true, NOW).secure).toBe(true);
    expect(clearedSessionCookie(true)).toMatchObject({ name: "sdr_session", value: "", maxAge: 0, httpOnly: true, path: "/", secure: true });
  });

  it("wants Secure on https, behind an https proxy, or on Vercel", () => {
    expect(wantsSecureCookie(new Request("http://127.0.0.1:3000/api/auth/login"), false)).toBe(false);
    expect(wantsSecureCookie(new Request("https://sdr.example/api/auth/login"), false)).toBe(true);
    expect(wantsSecureCookie(new Request("http://127.0.0.1/api/auth/login", { headers: { "x-forwarded-proto": "https" } }), false)).toBe(true);
    expect(wantsSecureCookie(new Request("http://127.0.0.1/api/auth/login", { headers: { "x-forwarded-proto": "http" } }), false)).toBe(false);
    expect(wantsSecureCookie(new Request("http://127.0.0.1/api/auth/login"), true)).toBe(true);
  });
});
