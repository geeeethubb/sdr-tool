/**
 * The e2e / acceptance server harness (scripts/lib/server.mjs serverEnv) and the database driver: a test server
 * always uses its temp SDR_DB_PATH — TURSO_DATABASE_URL / TURSO_AUTH_TOKEN from the shell (or .env.local) are blanked —
 * and the harness's SDR_DB_DRIVER passes through, so `SDR_DB_DRIVER=libsql npm run e2e:api` runs the server on libsql.
 * The sign-in and Vercel variables are blanked too, so a test server is always open and local unless a scenario (such as
 * scripts/e2e-auth.mjs) passes a value explicitly, which wins.
 * Computed in a child process (server.mjs is an ES module); no server is started. Values are placeholders.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.join(ROOT, "scripts", "lib", "server.mjs");

/** Every variable a test server must not inherit, with a placeholder a shell or .env* might carry. Not real values. */
const INHERITED: Record<string, string> = {
  TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io",
  TURSO_AUTH_TOKEN: "PLACEHOLDER_TOKEN",
  SDR_PASSWORD: "test-password-not-real",
  SDR_SESSION_SECRET: "test-session-secret-not-real",
  CRON_SECRET: "test-cron-secret-not-real",
  VERCEL: "1",
  VERCEL_ENV: "preview",
  VERCEL_URL: "placeholder-preview.vercel.app",
  VERCEL_BRANCH_URL: "placeholder-branch.vercel.app",
  VERCEL_PROJECT_PRODUCTION_URL: "placeholder-production.example",
};
const SIGN_IN_AND_VERCEL = ["SDR_PASSWORD", "SDR_SESSION_SECRET", "CRON_SECRET", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"];

function runModule(code: string, parent: Record<string, string | undefined>): string {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The test's own shell must not decide the result: start from none of the harness-controlled names.
  for (const k of [...Object.keys(INHERITED), "SDR_DB_DRIVER"]) delete env[k];
  for (const [k, v] of Object.entries(parent)) if (v !== undefined) env[k] = v;
  return execFileSync(process.execPath, ["--input-type=module", "-e", code], { cwd: ROOT, env, encoding: "utf8" }).trim();
}

function serverEnvFor(parent: Record<string, string | undefined>, envExpr = "{}"): Record<string, string> {
  const code = `
    import { serverEnv } from ${JSON.stringify(pathToFileURL(SERVER).href)};
    process.stdout.write(JSON.stringify(serverEnv({ dbPath: "temp.sqlite", env: ${envExpr} })));
  `;
  return JSON.parse(runModule(code, parent));
}

describe("serverEnv and the database driver", () => {
  it("blanks a Turso database from the shell: the test server uses its temp file", () => {
    const env = serverEnvFor({ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io", TURSO_AUTH_TOKEN: "PLACEHOLDER_TOKEN" });
    expect(env.TURSO_DATABASE_URL).toBe("");
    expect(env.TURSO_AUTH_TOKEN).toBe("");
    expect(env.SDR_DB_PATH).toBe("temp.sqlite");
  });

  it("passes the harness's SDR_DB_DRIVER through; unset becomes '' (better-sqlite3, not .env.local's choice)", () => {
    expect(serverEnvFor({ SDR_DB_DRIVER: "libsql" }).SDR_DB_DRIVER).toBe("libsql");
    expect(serverEnvFor({}).SDR_DB_DRIVER).toBe("");
  });

  it("a scenario can still set them explicitly", () => {
    const env = serverEnvFor({}, `{ SDR_DB_DRIVER: "libsql", TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" }`);
    expect(env.SDR_DB_DRIVER).toBe("libsql");
    expect(env.TURSO_DATABASE_URL).toBe("libsql://placeholder-db.turso.io");
  });
});

describe("serverEnv: sign-in and Vercel variables (a test server is open and local by default)", () => {
  it("BLANK_BY_DEFAULT names every sign-in, Vercel and Turso variable", () => {
    const code = `
      import { BLANK_BY_DEFAULT } from ${JSON.stringify(pathToFileURL(SERVER).href)};
      process.stdout.write(JSON.stringify(BLANK_BY_DEFAULT));
    `;
    const names: string[] = JSON.parse(runModule(code, {}));
    for (const k of Object.keys(INHERITED)) expect(names, k).toContain(k);
  });

  it("blanks each one when the shell (or .env*) sets it: '' keeps Next.js from filling it in", () => {
    const env = serverEnvFor(INHERITED);
    for (const k of Object.keys(INHERITED)) {
      expect(Object.prototype.hasOwnProperty.call(env, k), `${k} is present (blank), not removed`).toBe(true);
      expect(env[k], k).toBe("");
    }
    // Still on its own temp database, with the clock override the e2e scripts rely on.
    expect(env.SDR_DB_PATH).toBe("temp.sqlite");
    expect(env.SDR_ALLOW_CLOCK_OVERRIDE).toBe("1");
  });

  it("blanks each one when the shell does not set it either", () => {
    const env = serverEnvFor({});
    for (const k of Object.keys(INHERITED)) expect(env[k], k).toBe("");
  });

  it.each(SIGN_IN_AND_VERCEL)("an explicit %s from the scenario wins over the blank and over the shell", (k) => {
    const explicit = `explicit-${k.toLowerCase()}-placeholder`;
    const fromShell = serverEnvFor(INHERITED, `{ ${k}: ${JSON.stringify(explicit)} }`);
    expect(fromShell[k]).toBe(explicit);
    const noShell = serverEnvFor({}, `{ ${k}: ${JSON.stringify(explicit)} }`);
    expect(noShell[k]).toBe(explicit);
    // Only that one is set; the others stay blank.
    for (const other of SIGN_IN_AND_VERCEL.filter((o) => o !== k)) expect(fromShell[other], other).toBe("");
  });

  it("the e2e:auth scenarios' explicit env reaches the server as given", () => {
    // Scenario A (password) and B (Vercel, no password) pass the blanks plus their own values (scripts/e2e-auth.mjs).
    const blankAuth = `{ SDR_PASSWORD: "", SDR_SESSION_SECRET: "", CRON_SECRET: "", VERCEL: "", VERCEL_ENV: "", VERCEL_URL: "", VERCEL_BRANCH_URL: "", VERCEL_PROJECT_PRODUCTION_URL: "", SDR_ALLOWED_HOSTS: "" }`;
    const a = serverEnvFor(INHERITED, `{ ...${blankAuth}, SDR_PASSWORD: "test-password-not-real-a", SDR_SESSION_SECRET: "test-secret-not-real-a", CRON_SECRET: "test-cron-not-real-a" }`);
    expect([a.SDR_PASSWORD, a.SDR_SESSION_SECRET, a.CRON_SECRET]).toEqual(["test-password-not-real-a", "test-secret-not-real-a", "test-cron-not-real-a"]);
    expect([a.VERCEL, a.VERCEL_ENV, a.VERCEL_URL]).toEqual(["", "", ""]);
    const b = serverEnvFor(INHERITED, `{ ...${blankAuth}, VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: "sdr-e2e-preview-test.vercel.app", CRON_SECRET: "test-cron-not-real-b" }`);
    expect([b.VERCEL, b.VERCEL_ENV, b.VERCEL_URL, b.CRON_SECRET]).toEqual(["1", "preview", "sdr-e2e-preview-test.vercel.app", "test-cron-not-real-b"]);
    expect([b.SDR_PASSWORD, b.SDR_SESSION_SECRET, b.VERCEL_BRANCH_URL, b.VERCEL_PROJECT_PRODUCTION_URL]).toEqual(["", "", "", ""]);
  });

  it("null in the scenario's env still removes a variable (so .env.local may fill it in again)", () => {
    const env = serverEnvFor(INHERITED, `{ VERCEL: null, SDR_PASSWORD: undefined }`);
    expect(Object.prototype.hasOwnProperty.call(env, "VERCEL")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(env, "SDR_PASSWORD")).toBe(false);
    expect(env.CRON_SECRET).toBe("");
  });
});
