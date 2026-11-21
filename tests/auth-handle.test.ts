/**
 * Defence in depth behind the proxy (DESIGN.md §3): src/lib/http.ts handle() re-verifies the session on every API
 * route when a password is configured (not under /api/auth/ or /api/cron/), fails closed on Vercel without a
 * password, and changes nothing locally without one. Also: every API route goes through handle(), and the host
 * allowlist includes the Vercel deployment hosts (DESIGN.md §4). Throwaway test values only.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { allowedHostnames, authFailure, guardRequest, handle, json } from "@/lib/http";
import { SESSION_COOKIE, sessionKey, signSession } from "@/lib/auth/session";

const PW = "test-password-not-real";
const KEYS = [
  "SDR_PASSWORD",
  "SDR_SESSION_SECRET",
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "TURSO_DATABASE_URL",
  "SDR_ALLOWED_HOSTS",
];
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

let calls = 0;
const ok = handle(async () => {
  calls++;
  return json({ ok: true });
});
const ctx = { params: Promise.resolve({}) };
const req = (p: string, headers: Record<string, string> = {}, method = "GET") =>
  new Request(`http://127.0.0.1:3000${p}`, { method, headers, body: method === "GET" ? undefined : "{}" });
const cookie = () => `${SESSION_COOKIE}=${signSession(sessionKey()!)}`;

describe("handle() session re-check", () => {
  it("locally without a password: every request passes exactly as before", async () => {
    setEnv({});
    calls = 0;
    expect((await ok(req("/api/workspace"), ctx)).status).toBe(200);
    expect((await ok(req("/api/workspace", { cookie: `${SESSION_COOKIE}=garbage` }), ctx)).status).toBe(200);
    expect(authFailure(req("/api/workspace"))).toBeNull();
    expect(calls).toBe(2);
  });

  it("with a password: 401 unauthorized without a valid session, and the handler never runs", async () => {
    setEnv({ SDR_PASSWORD: PW });
    calls = 0;
    const variants: Record<string, string>[] = [
      {},
      { cookie: `${SESSION_COOKIE}=garbage` },
      { cookie: `${SESSION_COOKIE}=${signSession(sessionKey({ SDR_PASSWORD: "test-other" })!)}` },
    ];
    for (const h of variants) {
      const res = await ok(req("/api/workspace", h), ctx);
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ error: "Sign in to continue.", code: "unauthorized" });
    }
    const post = await ok(req("/api/batch/launch", { "sec-fetch-site": "same-origin" }, "POST"), ctx);
    expect(post.status).toBe(401);
    expect(calls).toBe(0);
  });

  it("with a password and a valid session: the handler runs", async () => {
    setEnv({ SDR_PASSWORD: PW, SDR_SESSION_SECRET: "test-secret-0123456789abcdef0123456789" });
    calls = 0;
    expect((await ok(req("/api/workspace", { cookie: `a=1; ${cookie()}` }), ctx)).status).toBe(200);
    expect((await ok(req("/api/batch/launch", { cookie: cookie(), "sec-fetch-site": "same-origin" }, "POST"), ctx)).status).toBe(200);
    expect(calls).toBe(2);
  });

  it("skips the session check under /api/auth/ and /api/cron/ (those routes check for themselves)", async () => {
    setEnv({ SDR_PASSWORD: PW });
    calls = 0;
    expect((await ok(req("/api/auth/login", {}, "POST"), ctx)).status).toBe(200);
    expect((await ok(req("/api/auth/logout", {}, "POST"), ctx)).status).toBe(200);
    expect((await ok(req("/api/cron/runs"), ctx)).status).toBe(200);
    // Look-alikes are not exempt.
    expect((await ok(req("/api/auth"), ctx)).status).toBe(401);
    expect((await ok(req("/api/authx/login"), ctx)).status).toBe(401);
    expect((await ok(req("/api/cronjob"), ctx)).status).toBe(401);
    expect(calls).toBe(3);
  });

  it("on Vercel without a password: 503 setup_required (fail closed), even with a cookie; /api/auth and /api/cron still reach their routes", async () => {
    setEnv({ VERCEL: "1" });
    calls = 0;
    const res = await ok(req("/api/workspace", { cookie: `${SESSION_COOKIE}=1.x` }), ctx);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("setup_required");
    expect(body.error).toContain("SDR_PASSWORD");
    expect((await ok(req("/api/auth/login", {}, "POST"), ctx)).status).toBe(200);
    expect((await ok(req("/api/cron/runs"), ctx)).status).toBe(200);
    expect(calls).toBe(2);
  });

  it("the host and cross-site checks still run first", async () => {
    setEnv({ SDR_PASSWORD: PW });
    expect((await ok(req("/api/workspace", { host: "attacker.example" }), ctx)).status).toBe(403);
    const cross = await ok(req("/api/auth/login", { host: "127.0.0.1:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" }, "POST"), ctx);
    expect(cross.status).toBe(403);
  });
});

describe("host allowlist (DESIGN.md §4)", () => {
  it("allows the Vercel deployment, branch and production hosts (hostnames, scheme tolerated)", async () => {
    setEnv({
      VERCEL_URL: "sdr-tool-abc123-team.vercel.app",
      VERCEL_BRANCH_URL: "sdr-tool-git-main-team.vercel.app",
      VERCEL_PROJECT_PRODUCTION_URL: "https://SDR-Tool.example.com/",
    });
    const hosts = allowedHostnames();
    for (const h of ["localhost", "127.0.0.1", "[::1]", "sdr-tool-abc123-team.vercel.app", "sdr-tool-git-main-team.vercel.app", "sdr-tool.example.com"]) {
      expect(hosts.has(h), h).toBe(true);
    }
    for (const host of ["sdr-tool-abc123-team.vercel.app", "sdr-tool-git-main-team.vercel.app:443", "sdr-tool.example.com"]) {
      expect(guardRequest(new Request("https://x/api/workspace", { headers: { host } })), host).toBeNull();
    }
  });

  it("refuses other hosts with the new message", async () => {
    setEnv({ VERCEL_URL: "sdr-tool-abc123-team.vercel.app" });
    const res = guardRequest(new Request("https://x/api/workspace", { headers: { host: "evil.vercel.app" } }))!;
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "This workbench only answers on its configured hosts.", code: "forbidden" });
  });

  it("adds nothing when the Vercel variables are unset or empty, and keeps SDR_ALLOWED_HOSTS as before", () => {
    setEnv({ VERCEL_URL: "", SDR_ALLOWED_HOSTS: "sdr-laptop.local, Other.Local" });
    expect([...allowedHostnames()].sort()).toEqual(["127.0.0.1", "[::1]", "localhost", "other.local", "sdr-laptop.local"]);
  });
});

describe("every API route goes through handle()", () => {
  function routeFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const p = path.join(dir, d.name);
      return d.isDirectory() ? routeFiles(p) : d.name === "route.ts" ? [p] : [];
    });
  }

  it("exports every HTTP method as handle(...) (so the session re-check covers it)", () => {
    const apiDir = path.join(__dirname, "..", "src", "app", "api");
    const files = routeFiles(apiDir);
    expect(files.length).toBeGreaterThan(40);
    const offenders: string[] = [];
    for (const f of files) {
      const rel = path.relative(apiDir, f).replace(/\\/g, "/");
      // Vercel Cron's route is exempt from the session check; it authenticates with CRON_SECRET itself.
      if (rel.startsWith("cron/")) continue;
      const src = fs.readFileSync(f, "utf8");
      const methods = [...src.matchAll(/export\s+(?:async\s+)?(?:const|function|let|var)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b([^\n]*)/g)];
      expect(methods.length, rel).toBeGreaterThan(0);
      for (const m of methods) if (!/^\s*=\s*handle\s*[<(]/.test(m[2])) offenders.push(`${rel} ${m[1]}`);
      if (/export\s*\{[^}]*\b(GET|POST|PUT|PATCH|DELETE)\b/.test(src)) offenders.push(`${rel} (re-export)`);
    }
    expect(offenders).toEqual([]);
  });
});
