/**
 * verify:live and the e2e server harness (scripts/, no build and no network needed):
 *  - the real key can only reach https://api.anthropic.com: ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN are forced to ""
 *    so `next start` cannot fill them in from .env.local (a scenario may still point the base URL at the mock);
 *  - the live report counts and cites only matches qualified by the live search, never saved records as live proof;
 *  - ROOT resolves for a checkout whose path has a space or a non-ASCII character.
 */
import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readText } from "./helpers/sourceText";

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.join(ROOT, "scripts", "lib", "server.mjs");
const LIVE_VERIFY = path.join(ROOT, "scripts", "lib", "live-verify.mjs");
const FAKE_KEY = "sk-ant-test-not-a-real-key";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sdr-live-verify-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** Run an ES module snippet in a fresh node process and return its stdout. */
function runModule(code: string, opts: { env?: Record<string, string | undefined>; cwd?: string } = {}): string {
  return execFileSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: opts.cwd ?? ROOT,
    env: (opts.env ?? process.env) as NodeJS.ProcessEnv,
    encoding: "utf8",
  }).trim();
}

/** serverEnv({ dbPath, env }) from scripts/lib/server.mjs, computed in a child process. */
function serverEnvFor(envExpr: string): Record<string, string> {
  const code = `
    import { serverEnv } from ${JSON.stringify(pathToFileURL(SERVER).href)};
    import { liveServerEnv } from ${JSON.stringify(pathToFileURL(LIVE_VERIFY).href)};
    process.stdout.write(JSON.stringify(serverEnv({ dbPath: "sdr.sqlite", env: ${envExpr} })));
  `;
  // The developer's shell may carry a base URL / token: they must not reach the server either.
  const parent = { ...process.env, ANTHROPIC_BASE_URL: "http://127.0.0.1:1/shell", ANTHROPIC_AUTH_TOKEN: "shell-token" };
  return JSON.parse(runModule(code, { env: parent }));
}

/** What `next start` sees after @next/env loads .env.local from `dir` into the given environment. */
function afterEnvLoad(env: Record<string, string>, dir: string) {
  const child = { ...env };
  delete child.__NEXT_PROCESSED_ENV; // the documented shell-key path: .env files not loaded yet
  const code = `
    import { createRequire } from "node:module";
    const require = createRequire(${JSON.stringify(pathToFileURL(path.join(ROOT, "package.json")).href)});
    require("@next/env").loadEnvConfig(${JSON.stringify(dir)}, false, { info() {}, error() {}, warn() {} });
    const pick = (k) => (k in process.env ? process.env[k] : "<unset>");
    process.stdout.write(JSON.stringify({ base: pick("ANTHROPIC_BASE_URL"), token: pick("ANTHROPIC_AUTH_TOKEN"), keySet: !!process.env.ANTHROPIC_API_KEY }));
  `;
  return JSON.parse(runModule(code, { env: child })) as { base: string; token: string; keySet: boolean };
}

describe("verify:live keeps the real key on the real API", () => {
  // A developer's .env.local pointing at the local mock (as `npm run mock:anthropic` suggests).
  const envDir = path.join(tmp, "app");
  fs.mkdirSync(envDir, { recursive: true });
  fs.writeFileSync(path.join(envDir, ".env.local"), "ANTHROPIC_BASE_URL=http://127.0.0.1:9999\nANTHROPIC_AUTH_TOKEN=mock-token\n");

  it("forces ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN empty, so .env.local cannot fill them in", () => {
    const env = serverEnvFor(`liveServerEnv({ key: ${JSON.stringify(FAKE_KEY)}, model: "" })`);
    expect(env.ANTHROPIC_BASE_URL).toBe("");
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("");
    expect(env.ANTHROPIC_API_KEY).toBe(FAKE_KEY);
    expect(afterEnvLoad(env, envDir)).toEqual({ base: "", token: "", keySet: true });
  });

  it("a removed variable would be filled from .env.local (why the harness blanks instead of deleting)", () => {
    const env = serverEnvFor(`{ ...liveServerEnv({ key: ${JSON.stringify(FAKE_KEY)}, model: "" }), ANTHROPIC_BASE_URL: null }`);
    expect("ANTHROPIC_BASE_URL" in env).toBe(false);
    expect(afterEnvLoad(env, envDir).base).toBe("http://127.0.0.1:9999");
  });

  it("test servers blank them by default; a scenario can still point the base URL at the mock", () => {
    const plain = serverEnvFor("{}");
    expect(plain).toMatchObject({ ANTHROPIC_BASE_URL: "", ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: "" });
    expect(afterEnvLoad(plain, envDir)).toMatchObject({ base: "", token: "" });
    const mock = serverEnvFor(`{ ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: "http://127.0.0.1:4555" }`);
    expect(afterEnvLoad(mock, envDir)).toMatchObject({ base: "http://127.0.0.1:4555", token: "" });
  });

  it("live-batch.mjs starts its server with liveServerEnv (no null base URL)", () => {
    const src = readText(path.join(ROOT, "scripts", "live-batch.mjs"));
    expect(src).toMatch(/env:\s*liveServerEnv\(\{ key: KEY, model: MODEL_OVERRIDE \}\)/);
    expect(src).not.toMatch(/ANTHROPIC_BASE_URL:\s*null/);
  });
});

interface Split {
  total: number;
  live: number;
  saved: number;
  cited: { facility: { name: string }; provenance: string } | null;
}
type LiveVerify = { splitMatches: (results: unknown) => Split; qualifiedLine: (split: Split) => string };

describe("live report: only live-search matches count as live proof", () => {
  const load = async () => (await import(pathToFileURL(LIVE_VERIFY).href)) as LiveVerify;
  const src = (url: string) => ({ url });
  const match = (name: string, provenance: string, cited = true) => ({
    facility: { name },
    provenance,
    addressClaim: cited ? { text: "1 Main St", source: src(`https://${name}.example/contact`) } : null,
    whatHappens: cited ? { text: "Bakes", source: src(`https://${name}.example/about`) } : null,
  });

  it("never picks a saved record as the example match, and splits the count", async () => {
    const { splitMatches, qualifiedLine } = await load();
    // The Mary's search lists saved Firebrand + TCHO even when the live search qualified nothing.
    const savedOnly = splitMatches([match("firebrand", "saved"), match("tcho", "saved")]);
    expect(savedOnly).toEqual({ total: 2, live: 0, saved: 2, cited: null });
    expect(qualifiedLine(savedOnly)).toBe("qualified facilities: 2 (0 from this live search, 2 saved)");

    const mixed = splitMatches([match("firebrand", "saved"), match("plant-a", "live", false), match("plant-b", "live")]);
    expect(mixed).toMatchObject({ total: 3, live: 2, saved: 1 });
    expect(mixed.cited?.facility.name).toBe("plant-b"); // live and fully cited first
    expect(splitMatches([match("firebrand", "saved"), match("plant-a", "live", false)]).cited?.facility.name).toBe("plant-a");
    expect(splitMatches(undefined)).toEqual({ total: 0, live: 0, saved: 0, cited: null });
  });
});

describe("scripts ROOT", () => {
  const rootOf = (serverPath: string) =>
    runModule(`import { ROOT } from ${JSON.stringify(pathToFileURL(serverPath).href)}; process.stdout.write(ROOT);`);

  it("is the project root", () => {
    expect(rootOf(SERVER)).toBe(ROOT);
  });

  it("decodes checkout paths with a space or non-ASCII character", () => {
    const checkout = path.join(tmp, "John Doe ü", "sdr tool");
    const copy = path.join(checkout, "scripts", "lib", "server.mjs");
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(SERVER, copy);
    expect(rootOf(copy)).toBe(path.resolve(checkout));
  });
});
