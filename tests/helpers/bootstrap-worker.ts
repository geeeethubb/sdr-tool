/**
 * Child process for tests/db-bootstrap-concurrency.test.ts (run with `node --import tsx`): opens a temp database the
 * way a cold app instance does (openDb = pragmas + migrations) and, in "bootstrap" mode, runs ensureWorkspace — after a
 * file barrier, so several workers start at the same moment. Prints one JSON line. The driver comes from
 * SDR_DB_DRIVER. Never touches ./data: the test passes a path under the OS temp directory.
 *
 *   node --import tsx tests/helpers/bootstrap-worker.ts <mode: migrate|bootstrap> <dbFile> <barrierDir> <id>
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../../src/lib/db";
import { ensureWorkspace } from "../../src/lib/batch/bootstrap";

async function main(): Promise<void> {
  const [mode, file, barrier, id] = process.argv.slice(2);
  const rel = path.relative(path.resolve(os.tmpdir()), path.resolve(file));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`refusing a database outside the temp directory: ${file}`);
  fs.writeFileSync(path.join(barrier, `ready-${id}`), String(process.pid));
  if (mode === "bootstrap") {
    while (!fs.existsSync(path.join(barrier, "go"))) await new Promise((r) => setTimeout(r, 2));
  }
  const t0 = performance.now();
  const db = openDb(file);
  const migrateMs = performance.now() - t0;
  if (mode === "bootstrap") ensureWorkspace(db);
  const totalMs = performance.now() - t0;
  const applied = (db.prepare(`SELECT id FROM schema_migrations ORDER BY id`).all() as { id: number }[]).map((r) => r.id);
  db.close();
  process.stdout.write(`${JSON.stringify({ id, ok: true, migrateMs, totalMs, applied })}\n`);
}

main().catch((e) => {
  process.stderr.write(`worker failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
