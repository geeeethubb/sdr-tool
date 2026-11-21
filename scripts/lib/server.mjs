// Test harness helpers: start/stop `next start` against an isolated database, plus a tiny assertion log.
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

// fileURLToPath decodes the URL: a checkout under "C:\Users\John Doe\…" must not become ".../John%20Doe/...".
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function tempDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `sdr-${label}-`));
}

export async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

/**
 * Variables a test server never inherits from the shell or .env / .env.local (a scenario may set them explicitly
 * through `env`, which wins). They are set to "" rather than deleted: Next.js fills a variable from .env* only when it
 * is undefined, and both the Anthropic SDK and the app treat "" as unset (default https://api.anthropic.com, no bearer
 * token; no password, not on Vercel). So a test server is always open, local and on its own temp database.
 */
export const BLANK_BY_DEFAULT = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  // A test server always uses its own temp SDR_DB_PATH, never a Turso database from the shell or .env.local.
  "TURSO_DATABASE_URL",
  "TURSO_AUTH_TOKEN",
  // Sign-in (docs/vercel/DESIGN.md §3): a password would gate every page and API; scripts/e2e-auth.mjs sets its own.
  "SDR_PASSWORD",
  "SDR_SESSION_SECRET",
  "CRON_SECRET",
  // Vercel mode: VERCEL fails closed without a password and switches storage, run leases and the clock override;
  // the URL names widen the Host allowlist. A local test server is never "on Vercel".
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
];

/**
 * A provider variable the app never reads: any BRAVE_* variable, and any other vendor's *_API_KEY / *_BASE_URL /
 * *_AUTH_TOKEN / *_ORG_ID / *_ORGANIZATION / *_PROJECT_ID. The app reads only ANTHROPIC_*, APOLLO_API_KEY,
 * SEARCH_PROVIDER, GEOCODER and SDR_*; the generic rule keeps a stray model-vendor key in the shell out of a test server
 * without naming each vendor here.
 */
export function isForeignProviderVar(k) {
  if (/^BRAVE_/.test(k)) return true;
  if (/^(ANTHROPIC|APOLLO)_/.test(k)) return false;
  return /_(API_KEY|BASE_URL|AUTH_TOKEN|ORG_ID|ORGANIZATION|PROJECT_ID)$/.test(k);
}

/**
 * Environment for a spawned test server. Live research is off unless the scenario turns it on:
 * ANTHROPIC_API_KEY / ANTHROPIC_MODEL / ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN / SEARCH_PROVIDER / APOLLO_API_KEY
 * are "" (an empty value also stops Next.js from filling them in from .env.local); the unrelated BRAVE_* variables and
 * every other vendor's key / base URL / token (see isForeignProviderVar) are removed; Turso, sign-in and Vercel
 * variables are "" (BLANK_BY_DEFAULT). In `env`, a value wins over all of that; null or undefined removes that
 * variable (so .env.local may fill it in again).
 */
export function serverEnv({ dbPath, env = {} }) {
  const out = { ...process.env };
  for (const k of Object.keys(out)) if (isForeignProviderVar(k)) delete out[k];
  // After the removal above (TURSO_AUTH_TOKEN also looks like a foreign *_AUTH_TOKEN): blank, so .env.local cannot fill it.
  for (const k of BLANK_BY_DEFAULT) out[k] = "";
  Object.assign(out, {
    NODE_ENV: "production",
    SDR_DB_PATH: dbPath,
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_MODEL: "",
    SEARCH_PROVIDER: "",
    APOLLO_API_KEY: "",
    GEOCODER: "none",
    SDR_ALLOW_CLOCK_OVERRIDE: "1",
    // The harness's own driver choice passes through (SDR_DB_DRIVER=libsql runs the server on libsql); unset means
    // better-sqlite3, and "" keeps .env.local from choosing a driver for a test server.
    SDR_DB_DRIVER: process.env.SDR_DB_DRIVER ?? "",
  });
  for (const [k, v] of Object.entries(env)) {
    if (v === null || v === undefined) delete out[k];
    else out[k] = String(v);
  }
  return out;
}

/** Start the production server (requires `next build` first). Returns { url, stop, log }. */
export async function startServer({ dbPath, env = {}, label = "server" }) {
  const port = await freePort();
  const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: ROOT,
    env: serverEnv({ dbPath, env }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d.toString()));
  child.stderr.on("data", (d) => (log += d.toString()));
  const url = `http://127.0.0.1:${port}`;
  const started = Date.now();
  while (Date.now() - started < 60000) {
    if (child.exitCode != null) throw new Error(`${label} exited early:\n${log}`);
    try {
      const r = await fetch(url + "/api/workspace");
      if (r.status < 500) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return {
    url,
    port,
    log: () => log,
    async stop() {
      if (child.exitCode != null) return;
      if (process.platform === "win32") {
        try {
          execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
        } catch {
          /* already gone */
        }
      } else child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 500));
    },
  };
}

export function makeClient(base, defaults = {}) {
  return async function call(method, p, body, headers = {}) {
    const res = await fetch(base + p, {
      method,
      headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...defaults, ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  };
}

export class Checks {
  constructor(title) {
    this.title = title;
    this.results = [];
  }
  ok(name, cond, detail = "") {
    this.results.push({ name, pass: !!cond, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
    console.log(`${cond ? "  PASS" : "  FAIL"}  ${name}${!cond && detail ? `\n        ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 600)}` : ""}`);
    return !!cond;
  }
  get failed() {
    return this.results.filter((r) => !r.pass);
  }
}

export async function waitFor(fn, { timeoutMs = 120000, intervalMs = 750, what = "condition" } = {}) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
