import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MIGRATIONS } from "./migrations";
import { LibsqlCompatDatabase, type DbStats } from "./libsqlCompat";

/**
 * The connection type every domain function takes. better-sqlite3's type is the contract; the libsql driver
 * (libsqlCompat.ts) implements the part of it the app uses (prepare / run / get / all / iterate / exec / transaction /
 * pragma / close / name / inTransaction) with the same semantics, and refuses the rest with a clear error.
 */
export type DB = Database.Database;

/**
 * Driver for new connections (docs/vercel/DESIGN.md §1):
 * - "libsql-remote": TURSO_DATABASE_URL is set (Turso; TURSO_AUTH_TOKEN is the token).
 * - "libsql": SDR_DB_DRIVER=libsql, a local file through libsql (the test gate runs the suite on it).
 * - "better-sqlite3": everything else (the local default, unchanged).
 */
export type DbDriver = "better-sqlite3" | "libsql" | "libsql-remote";

type Env = Record<string, string | undefined>;

export function dbDriver(env: Env = process.env): DbDriver {
  if (env.TURSO_DATABASE_URL) return "libsql-remote";
  if (env.SDR_DB_DRIVER === "libsql") return "libsql";
  return "better-sqlite3";
}

/**
 * Where saved work lives, for the settings screen (server-only: reads the environment):
 * - "turso": TURSO_DATABASE_URL is set; work is kept.
 * - "temporary": on Vercel without Turso; the database is a file in the instance's /tmp and is lost when the instance
 *   stops (show "Storage is temporary").
 * - "local": a database file on this computer (SDR_DB_PATH or ./data/sdr.sqlite).
 */
export type StorageMode = "turso" | "local" | "temporary";

export function storageMode(env: Env = process.env): StorageMode {
  if (env.TURSO_DATABASE_URL) return "turso";
  if (env.VERCEL) return "temporary";
  return "local";
}

/** Default database file on Vercel without Turso: the only writable place in a function is /tmp. */
export const VERCEL_TMP_DB_PATH = "/tmp/sdr.sqlite";

/**
 * Location of the local SQLite database file. Private data stays under ./data (git-ignored). SDR_DB_PATH overrides it;
 * on Vercel (VERCEL set) the default is /tmp/sdr.sqlite because the deployment directory is read-only.
 */
export function dbPath(): string {
  if (process.env.SDR_DB_PATH) return process.env.SDR_DB_PATH;
  if (process.env.VERCEL) return VERCEL_TMP_DB_PATH;
  return path.join(process.cwd(), "data", "sdr.sqlite");
}

const MIGRATIONS_TABLE = `CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`;

function pendingMigrations(db: DB): typeof MIGRATIONS {
  const applied = new Set<number>((db.prepare(`SELECT id FROM schema_migrations`).all() as { id: number }[]).map((r) => r.id));
  return MIGRATIONS.filter((m) => !applied.has(m.id));
}

/**
 * Apply pending migrations. An up-to-date database costs one CREATE IF NOT EXISTS and one SELECT. Otherwise the whole
 * loop runs in ONE `BEGIN IMMEDIATE` that re-reads schema_migrations under the write lock, so two instances (or
 * processes) starting at once never both apply a migration: the second waits, then finds nothing left to do.
 */
export function migrate(db: DB): void {
  db.exec(MIGRATIONS_TABLE);
  if (pendingMigrations(db).length === 0) return;
  db.transaction(() => {
    const appliedAt = new Date().toISOString();
    for (const m of pendingMigrations(db)) {
      db.exec(m.sql);
      db.prepare(`INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)`).run(m.id, m.name, appliedAt);
    }
  }).immediate();
}

function isInside(dir: string, root: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Create the database file's folder (never on Vercel outside /tmp: the deployment directory is read-only). */
function ensureDir(file: string): void {
  if (file === ":memory:" || file === "") return;
  const dir = path.dirname(path.resolve(file));
  if (process.env.VERCEL && !isInside(dir, os.tmpdir()) && !isInside(dir, "/tmp")) {
    if (!fs.existsSync(dir)) {
      throw new Error(
        `The database folder ${dir} does not exist and cannot be created on Vercel (only /tmp is writable). ` +
          `Set TURSO_DATABASE_URL for lasting storage, or point SDR_DB_PATH under /tmp.`,
      );
    }
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Switch a file to WAL. On a brand-new file that another process is opening at the same moment, SQLite can answer
 * SQLITE_BUSY at once (the switch needs an exclusive lock and does not wait on the busy timeout), so retry briefly.
 * Once any connection has switched, the pragma is a no-op for the others.
 */
function enableWal(db: DB): void {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      db.pragma("journal_mode = WAL");
      return;
    } catch (e) {
      if ((e as { code?: string }).code !== "SQLITE_BUSY" || Date.now() > deadline) throw e;
      sleepSync(20);
    }
  }
}

/**
 * better-sqlite3's compiled defaults (SQLITE_DEFAULT_CACHE_SIZE=-16000; SQLITE_DEFAULT_WAL_SYNCHRONOUS=1, which it
 * applies whenever it opens a WAL file), set explicitly because libsql 0.5.29's SQLite is built with SQLite's own (a
 * 2 MB page cache; synchronous FULL in WAL mode). With 2 MB, a table that outgrows the cache is re-read from disk on
 * every full scan (an evidence scan per route made the credibility pass about 10x slower on 1,000 sites before that
 * pass read in bulk). Local files only: Turso manages its own.
 */
export const LOCAL_CACHE_SIZE_KIB = 16000;
export const LOCAL_WAL_SYNCHRONOUS = 1; // NORMAL

/**
 * Local-file pragmas (both local drivers): WAL for files, enforced foreign keys, wait up to 5 s for the write lock, and
 * better-sqlite3's page cache and WAL sync level, so both drivers run a file the same way.
 */
function applyLocalPragmas(db: DB, file: string): void {
  if (file !== ":memory:" && file !== "") {
    enableWal(db);
    db.pragma(`synchronous = ${LOCAL_WAL_SYNCHRONOUS}`);
  }
  db.pragma(`cache_size = -${LOCAL_CACHE_SIZE_KIB}`);
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
}

/**
 * Open (and migrate) a local database file. Use ':memory:' or a temp file in tests. SDR_DB_DRIVER=libsql opens it
 * through libsql (wrapped); otherwise better-sqlite3. Never connects to Turso (see getDb()).
 */
export function openDb(file: string): DB {
  ensureDir(file);
  const db: DB =
    process.env.SDR_DB_DRIVER === "libsql"
      ? // better-sqlite3 waits up to 5 s for a lock from the moment it opens (its default timeout); libsql's default is 0,
        // which would fail a concurrent first start's "journal_mode = WAL" at once.
        (new LibsqlCompatDatabase(file, { mode: "local", timeoutMs: 5000 }) as unknown as DB)
      : new Database(file);
  applyLocalPragmas(db, file);
  migrate(db);
  return db;
}

/**
 * Open (and migrate) a remote libSQL database (Turso). No WAL / busy_timeout / foreign_keys pragmas: Turso does not
 * support the first two, and outside a transaction each statement may run on a fresh server connection, so a
 * connection-level foreign_keys setting would not hold (deletes remove child rows explicitly instead).
 */
export function openRemoteDb(url: string, authToken: string | undefined): DB {
  const db = new LibsqlCompatDatabase(url, { mode: "remote", authToken }) as unknown as DB;
  migrate(db);
  return db;
}

type GlobalWithDb = typeof globalThis & { __sdrDb?: DB; __sdrDbPath?: string };

/**
 * Process-wide connection (survives Next.js dev hot reloads). Domain functions never call this
 * themselves: they take `db` as their first argument. Route handlers obtain it via `appDb()`
 * in src/lib/server.ts, which also ensures the workspace is bootstrapped.
 */
export function getDb(): DB {
  const g = globalThis as GlobalWithDb;
  const url = process.env.TURSO_DATABASE_URL;
  const target = url ? `remote:${url}` : `${dbDriver()}:${dbPath()}`;
  if (!g.__sdrDb || g.__sdrDbPath !== target) {
    g.__sdrDb = url ? openRemoteDb(url, process.env.TURSO_AUTH_TOKEN) : openDb(dbPath());
    g.__sdrDbPath = target;
  }
  return g.__sdrDb;
}

/**
 * Statement counts of a libsql connection (null for better-sqlite3). Remote cost is roughly 2 round trips per prepared
 * statement plus one per execution and per exec() (BEGIN / COMMIT / SAVEPOINT included).
 */
export function dbStats(db: DB): DbStats | null {
  return db instanceof LibsqlCompatDatabase ? db.stats() : null;
}

export function resetDbStats(db: DB): void {
  if (db instanceof LibsqlCompatDatabase) db.resetStats();
}

/**
 * Run fn inside a single SQLite write transaction (synchronous; better-sqlite3 semantics). It begins IMMEDIATE so it
 * waits up to busy_timeout for another writer (another instance on Turso, another process locally) instead of
 * failing with SQLITE_BUSY when a read inside it is followed by a write; nested, it is a savepoint.
 */
export function tx<T>(db: DB, fn: () => T): T {
  return db.transaction(fn).immediate();
}

/** Parse a JSON column, tolerating NULL. */
export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (value == null || value === "") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
