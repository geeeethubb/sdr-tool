import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { MIGRATIONS } from "./migrations";

export type DB = Database.Database;

/** Location of the single-user SQLite database. Private data stays under ./data (git-ignored). */
export function dbPath(): string {
  return process.env.SDR_DB_PATH || path.join(process.cwd(), "data", "sdr.sqlite");
}

export function migrate(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const applied = new Set<number>(
    (db.prepare(`SELECT id FROM schema_migrations`).all() as { id: number }[]).map((r) => r.id),
  );
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare(`INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)`).run(
        m.id,
        m.name,
        new Date().toISOString(),
      );
    })();
  }
}

/** Open (and migrate) a database file. Use ':memory:' or a temp file in tests. */
export function openDb(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  if (file !== ":memory:") db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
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
  const p = dbPath();
  if (!g.__sdrDb || g.__sdrDbPath !== p) {
    g.__sdrDb = openDb(p);
    g.__sdrDbPath = p;
  }
  return g.__sdrDb;
}

/** Run fn inside a single SQLite transaction (synchronous; better-sqlite3 semantics). */
export function tx<T>(db: DB, fn: () => T): T {
  return db.transaction(fn)();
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
