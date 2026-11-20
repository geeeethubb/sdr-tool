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
 * Variables a test server never inherits from the shell or .env.local (a scenario may set them explicitly). They are
 * set to "" rather than deleted: Next.js fills a variable from .env.local only when it is undefined, and the Anthropic
 * SDK treats "" as unset (default https://api.anthropic.com, no bearer token).
 */
export const BLANK_BY_DEFAULT = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"];

/**
 * Environment for a spawned test server. Live research is off unless the scenario turns it on:
 * ANTHROPIC_API_KEY / ANTHROPIC_MODEL / ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN / SEARCH_PROVIDER / APOLLO_API_KEY
 * are "" (an empty value also stops Next.js from filling them in from .env.local); the unrelated BRAVE_* / OPENAI_*
 * keys are removed. In `env`, a value of null or undefined removes that variable (so .env.local may fill it in again).
 */
export function serverEnv({ dbPath, env = {} }) {
  const out = { ...process.env };
  for (const k of BLANK_BY_DEFAULT) out[k] = "";
  for (const k of Object.keys(out)) if (/^BRAVE_|^OPENAI_/.test(k)) delete out[k];
  Object.assign(out, {
    NODE_ENV: "production",
    SDR_DB_PATH: dbPath,
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_MODEL: "",
    SEARCH_PROVIDER: "",
    APOLLO_API_KEY: "",
    GEOCODER: "none",
    SDR_ALLOW_CLOCK_OVERRIDE: "1",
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
