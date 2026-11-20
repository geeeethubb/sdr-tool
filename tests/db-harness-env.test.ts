/**
 * The e2e / acceptance server harness (scripts/lib/server.mjs serverEnv) and the database driver: a test server
 * always uses its temp SDR_DB_PATH — TURSO_DATABASE_URL / TURSO_AUTH_TOKEN from the shell (or .env.local) are blanked —
 * and the harness's SDR_DB_DRIVER passes through, so `SDR_DB_DRIVER=libsql npm run e2e:api` runs the server on libsql.
 * Computed in a child process (server.mjs is an ES module); no server is started. Values are placeholders.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.join(ROOT, "scripts", "lib", "server.mjs");

function serverEnvFor(parent: Record<string, string | undefined>, envExpr = "{}"): Record<string, string> {
  const code = `
    import { serverEnv } from ${JSON.stringify(pathToFileURL(SERVER).href)};
    process.stdout.write(JSON.stringify(serverEnv({ dbPath: "temp.sqlite", env: ${envExpr} })));
  `;
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "SDR_DB_DRIVER"]) delete env[k];
  for (const [k, v] of Object.entries(parent)) if (v !== undefined) env[k] = v;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { cwd: ROOT, env, encoding: "utf8" }).trim());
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
