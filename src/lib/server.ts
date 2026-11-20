import "server-only";
import { getDb, type DB } from "./db";
import { ensureWorkspace } from "./batch/bootstrap";

type G = typeof globalThis & { __sdrWorkspaceReady?: string };

/**
 * Database handle for route handlers and server components. Migrates the schema and bootstraps the
 * workspace (territory, first-batch run slots, saved research, Formic references) exactly once per
 * database file; ensureWorkspace itself is idempotent so concurrent first requests are safe.
 */
export function appDb(): DB {
  const db = getDb();
  const g = globalThis as G;
  const marker = db.name;
  if (g.__sdrWorkspaceReady !== marker) {
    ensureWorkspace(db);
    g.__sdrWorkspaceReady = marker;
  }
  return db;
}
