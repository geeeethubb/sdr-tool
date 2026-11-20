/**
 * Driver selection and storage location (docs/vercel/DESIGN.md §1): TURSO_DATABASE_URL -> libsql remote;
 * SDR_DB_DRIVER=libsql -> libsql local file; otherwise better-sqlite3 (the unchanged local default). On Vercel without
 * Turso the default file is /tmp/sdr.sqlite and no folder is created under the deployment directory; storageMode()
 * tells Settings when storage is temporary. getDb() / appDb() key their singletons by driver + path and db.name.
 * No network: remote mode is only selected here, never opened. Temp files only (never ./data).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { dbDriver, dbPath, getDb, openDb, storageMode, VERCEL_TMP_DB_PATH, type DB } from "@/lib/db";
import { LibsqlCompatDatabase } from "@/lib/db/libsqlCompat";

vi.mock("server-only", () => ({}));

const ENV_KEYS = ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "SDR_DB_DRIVER", "SDR_DB_PATH", "VERCEL"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const files: string[] = [];
const dirs: string[] = [];

type G = typeof globalThis & { __sdrDb?: DB; __sdrDbPath?: string; __sdrWorkspaceReady?: string };

function rmQuiet(p: string, recursive = false): void {
  try {
    fs.rmSync(p, { force: true, recursive });
  } catch (e) {
    // libsql keeps the file open after close() on Windows; these are this test's own temp files.
    if ((e as NodeJS.ErrnoException).code !== "EPERM" && (e as NodeJS.ErrnoException).code !== "EBUSY") throw e;
  }
}

afterEach(() => {
  const g = globalThis as G;
  try {
    g.__sdrDb?.close();
  } catch {
    /* closed */
  }
  delete g.__sdrDb;
  delete g.__sdrDbPath;
  delete g.__sdrWorkspaceReady;
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  for (const f of files.splice(0)) for (const x of [f, `${f}-wal`, `${f}-shm`]) rmQuiet(x);
  for (const d of dirs.splice(0)) rmQuiet(d, true);
});

function tmpFile(): string {
  const f = path.join(os.tmpdir(), `sdr-driver-${crypto.randomUUID()}.sqlite`);
  files.push(f);
  return f;
}

describe("dbDriver() / storageMode()", () => {
  it("TURSO_DATABASE_URL wins, then SDR_DB_DRIVER=libsql, else better-sqlite3", () => {
    expect(dbDriver({})).toBe("better-sqlite3");
    expect(dbDriver({ SDR_DB_DRIVER: "libsql" })).toBe("libsql");
    expect(dbDriver({ SDR_DB_DRIVER: "better-sqlite3" })).toBe("better-sqlite3");
    expect(dbDriver({ SDR_DB_DRIVER: "something-else" })).toBe("better-sqlite3");
    expect(dbDriver({ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" })).toBe("libsql-remote");
    expect(dbDriver({ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io", SDR_DB_DRIVER: "libsql" })).toBe("libsql-remote");
    expect(dbDriver({ TURSO_DATABASE_URL: "" })).toBe("better-sqlite3"); // blank = unset (the test harness blanks it)
  });

  it("turso when Turso is configured; temporary on Vercel without it; local otherwise", () => {
    expect(storageMode({})).toBe("local");
    expect(storageMode({ SDR_DB_DRIVER: "libsql" })).toBe("local");
    expect(storageMode({ VERCEL: "1" })).toBe("temporary");
    expect(storageMode({ VERCEL: "1", SDR_DB_PATH: "/tmp/x.sqlite" })).toBe("temporary");
    expect(storageMode({ VERCEL: "1", TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" })).toBe("turso");
    expect(storageMode({ TURSO_DATABASE_URL: "libsql://placeholder-db.turso.io" })).toBe("turso");
  });
});

describe("dbPath() and the database folder", () => {
  it("defaults to ./data/sdr.sqlite locally, /tmp/sdr.sqlite on Vercel; SDR_DB_PATH always wins", () => {
    delete process.env.SDR_DB_PATH;
    delete process.env.VERCEL;
    expect(dbPath()).toBe(path.join(process.cwd(), "data", "sdr.sqlite"));
    process.env.VERCEL = "1";
    expect(dbPath()).toBe(VERCEL_TMP_DB_PATH);
    expect(VERCEL_TMP_DB_PATH).toBe("/tmp/sdr.sqlite");
    process.env.SDR_DB_PATH = "/tmp/custom.sqlite";
    expect(dbPath()).toBe("/tmp/custom.sqlite");
  });

  it("on Vercel never creates a folder outside the temp directory (the deployment directory is read-only)", () => {
    process.env.VERCEL = "1";
    const outside = path.join(os.homedir(), `.sdr-vercel-check-${crypto.randomUUID()}`);
    dirs.push(outside);
    expect(() => openDb(path.join(outside, "nested", "sdr.sqlite"))).toThrow(/cannot be created on Vercel/);
    expect(fs.existsSync(outside)).toBe(false);
    // Under the temp directory it still creates the folder and opens the file.
    const insideDir = path.join(os.tmpdir(), `sdr-vercel-${crypto.randomUUID()}`);
    dirs.push(insideDir);
    const file = path.join(insideDir, "sdr.sqlite");
    const db = openDb(file);
    expect(fs.existsSync(file)).toBe(true);
    db.close();
  });
});

describe("getDb() picks the driver and keys the singleton by driver and path", () => {
  it("better-sqlite3 by default; a libsql wrapper with SDR_DB_DRIVER=libsql; switching reopens", () => {
    delete process.env.TURSO_DATABASE_URL;
    delete process.env.VERCEL;
    const file = tmpFile();
    process.env.SDR_DB_PATH = file;
    delete process.env.SDR_DB_DRIVER;
    const a = getDb();
    expect(a).toBeInstanceOf(Database);
    expect(a.name).toBe(file);
    expect(getDb()).toBe(a);
    a.close();

    process.env.SDR_DB_DRIVER = "libsql";
    const b = getDb();
    expect(b).not.toBe(a);
    expect(b).toBeInstanceOf(LibsqlCompatDatabase);
    expect(b.name).toBe(file);
    expect(getDb()).toBe(b);
    expect((b.prepare(`SELECT COUNT(*) AS n FROM schema_migrations`).get() as { n: number }).n).toBeGreaterThan(0);
  });

  it("appDb() bootstraps once per database, keyed by db.name (works through the libsql wrapper)", async () => {
    delete process.env.TURSO_DATABASE_URL;
    delete process.env.VERCEL;
    process.env.SDR_DB_DRIVER = "libsql";
    process.env.SDR_DB_PATH = tmpFile();
    const { appDb } = await import("@/lib/server");
    const db = appDb();
    expect((globalThis as G).__sdrWorkspaceReady).toBe(db.name);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM runs`).get() as { n: number }).n).toBe(6);
    expect(appDb()).toBe(db);
  });
});
