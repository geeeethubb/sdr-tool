/**
 * How an SDR_PASSWORD written in .env.local reaches the app. The app never trims a non-blank password
 * (src/lib/auth/env.ts), but Next's own .env loader (@next/env, the one `next dev` / `next start` use) rewrites some
 * values before the app sees them: an unquoted value loses its edge spaces and everything from a `#`, and `$NAME` is
 * expanded even inside quotes. So "used exactly as typed" is not true of .env.local, and the docs (.env.example,
 * SETUP.md, docs/DEPLOY_VERCEL.md) and the Setup needed page give one rule instead: double quotes, no `$`, `\` or `"`.
 *
 * The loader runs in a child process on a temp folder (never ./data, never this process's environment, never the
 * repo's own .env files). Throwaway placeholder values only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { passwordMatches, sessionKey } from "@/lib/auth/session";
import { authMode, sdrPassword } from "@/lib/auth/env";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** The passphrase the docs' form must keep exactly: edge spaces, a `#`, a `'` and most punctuation. */
const INTENDED = "  edge spaces # and punctuation !%^&*()-_=+[]{};:',.<>/?|~ not-real ";

const ENV_LOCAL = [
  "# The documented form: double quotes, no $ \\ or \".",
  `SDR_PASSWORD="${INTENDED}"`,
  // What the docs warn about.
  "SDR_PROBE_UNQUOTED_EDGES= edge-pw-not-real ",
  "SDR_PROBE_UNQUOTED_HASH=abc #def-not-real",
  "SDR_PROBE_UNQUOTED_HASH_INSIDE=abc#def-not-real",
  "SDR_PROBE_UNQUOTED_DOLLAR=pa$word-not-real",
  'SDR_PROBE_DOUBLE_DOLLAR="pa$word-not-real"',
  "SDR_PROBE_SINGLE_DOLLAR='pa$word-not-real'",
  'SDR_PROBE_DOUBLE_BACKSLASH_N="a\\nb-not-real"',
  'SDR_PROBE_DOUBLE_ESCAPED_QUOTE="say \\"hi\\" not-real"',
  'SDR_PROBE_DOUBLE_EDGES=" edge-pw-not-real "',
  "",
].join("\n");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sdr-auth-envfile-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
fs.writeFileSync(path.join(tmp, ".env.local"), ENV_LOCAL);

/** Run @next/env's loadEnvConfig on the temp folder in a clean child process; return what it put in process.env. */
function loadLikeNext(dev: boolean): Record<string, string> {
  const script = [
    "const { loadEnvConfig } = require(process.argv[1]);",
    'loadEnvConfig(process.argv[2], process.argv[3] === "dev", { info() {}, error(...a) { console.error(...a); } });',
    "const out = {};",
    'for (const k of Object.keys(process.env)) if (k === "SDR_PASSWORD" || k.startsWith("SDR_PROBE_")) out[k] = process.env[k];',
    "process.stdout.write(JSON.stringify(out));",
  ].join("\n");
  const r = spawnSync(process.execPath, ["-e", script, path.join(ROOT, "node_modules", "@next", "env"), tmp, dev ? "dev" : "start"], {
    // Only what node needs to start, and the NODE_ENV that command runs with (never "test": Next then skips .env.local).
    // No SDR_* from this process, so the file's values are the ones loaded.
    env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", NODE_ENV: dev ? "development" : "production" },
    encoding: "utf8",
    timeout: 30_000,
  });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout);
}

describe.each([
  ["next start", false],
  ["next dev", true],
])("Next's .env loader (%s) on a password in .env.local", (_, dev) => {
  let loaded: Record<string, string> = {};
  beforeAll(() => {
    loaded = loadLikeNext(dev);
  });

  it("keeps a double-quoted value without $, \\ or \" exactly, and the app then accepts exactly that password", () => {
    expect(loaded.SDR_PASSWORD).toBe(INTENDED);
    const env = { SDR_PASSWORD: loaded.SDR_PASSWORD, VERCEL: "1" };
    expect(sdrPassword(env)).toBe(INTENDED);
    expect(authMode(env)).toBe("password");
    expect(sessionKey(env)).not.toBeNull();
    expect(passwordMatches(INTENDED, sdrPassword(env))).toBe(true);
    expect(passwordMatches(INTENDED.trim(), sdrPassword(env))).toBe(false);
    expect(loaded.SDR_PROBE_DOUBLE_EDGES).toBe(" edge-pw-not-real ");
  });

  it("changes what the docs warn about: unquoted edges and #, $ in any quotes, \\ and \" inside double quotes", () => {
    expect(loaded.SDR_PROBE_UNQUOTED_EDGES).toBe("edge-pw-not-real");
    expect(loaded.SDR_PROBE_UNQUOTED_HASH).toBe("abc");
    expect(loaded.SDR_PROBE_UNQUOTED_HASH_INSIDE).toBe("abc");
    for (const k of ["SDR_PROBE_UNQUOTED_DOLLAR", "SDR_PROBE_DOUBLE_DOLLAR", "SDR_PROBE_SINGLE_DOLLAR"]) {
      expect(loaded[k], k).not.toBe("pa$word-not-real");
    }
    expect(loaded.SDR_PROBE_DOUBLE_BACKSLASH_N).toBe("a\nb-not-real");
    expect(loaded.SDR_PROBE_DOUBLE_ESCAPED_QUOTE).not.toBe('say "hi" not-real');
  });
});

describe("the docs give that rule, not 'used exactly as typed'", () => {
  it(".env.example: the line above SDR_PASSWORD says double quotes and names $ \\ \"", () => {
    const lines = read(".env.example").split(/\r?\n/);
    const at = lines.findIndex((l) => /^#\s*SDR_PASSWORD=/.test(l));
    expect(at).toBeGreaterThan(0);
    const rule = lines[at - 1];
    expect(rule).toMatch(/blank or spaces-only value counts as unset/);
    expect(rule).toMatch(/double quotes/);
    expect(rule).toMatch(/\$ \\ and "/);
    expect(read(".env.example")).not.toMatch(/exactly as typed/);
  });

  it("SETUP.md: the SDR_PASSWORD row says double quotes in .env.local and names $ \\ \"", () => {
    const row = read("SETUP.md")
      .split(/\r?\n/)
      .find((l) => l.startsWith("| `SDR_PASSWORD` |"));
    expect(row).toBeDefined();
    expect(row).toMatch(/blank or spaces-only value counts as not set/);
    expect(row).toMatch(/In `\.env\.local`, write it in double quotes and leave out `\$`, `\\` and `"`/);
    expect(row).not.toMatch(/exactly as typed/);
  });

  it("DEPLOY_VERCEL.md: no 'exactly as entered/typed' promise; the .env.local form and the symptom are there", () => {
    const doc = read("docs/DEPLOY_VERCEL.md");
    expect(doc).not.toMatch(/used exactly as (entered|typed)/);
    expect(doc).toMatch(/The app never trims any other value/);
    expect(doc.replace(/\s+/g, " ")).toMatch(/In `\.env\.local`, write the password in double quotes \(`SDR_PASSWORD="…"`\) and leave out `\$`, `\\` and `"`/);
    expect(doc).toMatch(/sign-in always answers "That password is not right"/);
  });
});
