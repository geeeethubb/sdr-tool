/**
 * Child process for tests/vercel-runs-claims.test.ts (run with `node --import tsx`): one "instance" calling the cron
 * resume (src/lib/batch/cron.ts) against a shared temp database until no run is queued or running, after a file
 * barrier so several instances start at the same moment. Its own process means its own per-process maps, so only
 * the database claims keep two instances from running the same run. Prints one JSON line (counts only).
 *
 * The parent sets VERCEL=1 and SEARCH_PROVIDER=fixture (offline fixture corpus; no network). next/server after() is
 * called outside a request scope here and must be ignored. Never touches ./data: the path must be under the OS temp dir.
 *
 *   node --import tsx tests/helpers/cron-worker.ts <dbFile> <barrierDir> <id>
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../../src/lib/db";
import { cronResume } from "../../src/lib/batch/cron";
import { awaitBatchIdle } from "../../src/lib/batch/runner";

async function main(): Promise<void> {
  const [file, barrier, id] = process.argv.slice(2);
  const rel = path.relative(path.resolve(os.tmpdir()), path.resolve(file));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`refusing a database outside the temp directory: ${file}`);
  fs.writeFileSync(path.join(barrier, `ready-${id}`), String(process.pid));
  while (!fs.existsSync(path.join(barrier, "go"))) await new Promise((r) => setTimeout(r, 2));

  const db = openDb(file);
  const t0 = Date.now();
  const totals = { calls: 0, requeued: 0, started: 0, runners: 0 };
  while (Date.now() - t0 < 60_000) {
    const s = cronResume(db);
    totals.calls++;
    totals.requeued += s.requeued;
    totals.started += s.started;
    totals.runners += s.batchRunnerStarted ? 1 : 0;
    await awaitBatchIdle(db);
    const left = (db.prepare(`SELECT COUNT(*) AS n FROM runs WHERE status IN ('queued', 'running')`).get() as { n: number }).n;
    if (!left) break;
    await new Promise((r) => setTimeout(r, 20 + Math.floor(Math.random() * 30)));
  }
  db.close();
  process.stdout.write(`${JSON.stringify({ id, ok: true, ...totals })}\n`);
}

main().catch((e) => {
  process.stderr.write(`worker failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
