/**
 * Overlapping cron calls from separate instances never run the same run twice (docs/vercel/DESIGN.md §2).
 *
 * Three real processes (tests/helpers/cron-worker.ts via `node --import tsx`) with VERCEL=1 each keep calling the cron
 * resume on one shared temp database, released at the same instant by a file barrier. Each process has its own
 * per-process maps, so only the database claims (conditional UPDATE + changes) keep them apart. Research is the
 * offline fixture corpus (SEARCH_PROVIDER=fixture; no network). Also: the real next/server after() outside a request
 * scope is ignored. Temp files only (never ./data).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "@/lib/db";
import { ensureWorkspace, firstBatchRunId } from "@/lib/batch/bootstrap";
import { createRun, getRunRow, INTERRUPTED_ERROR, startRun } from "@/lib/batch/runs";
import { awaitBatchIdle } from "@/lib/batch/runner";
import { keepAlive } from "@/lib/batch/platform";
import { resetProviderCache } from "@/lib/research/providers";
import { attemptsOf, interruptedClaim, LONG_AGO, queueFirstBatch, removeDbFiles, tempDbFile } from "./helpers/vercel-runs";

const ROOT = path.resolve(__dirname, "..");
const WORKER = path.join(ROOT, "tests", "helpers", "cron-worker.ts");

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  resetProviderCache();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

interface WorkerResult {
  code: number | null;
  stderr: string;
  out: { id: string; ok: boolean; calls: number; requeued: number; started: number; runners: number } | null;
}

function startWorker(file: string, barrier: string, id: string): Promise<WorkerResult> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    VERCEL: "1",
    SEARCH_PROVIDER: "fixture",
    GEOCODER: "none",
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_BASE_URL: "",
    ANTHROPIC_AUTH_TOKEN: "",
    APOLLO_API_KEY: "",
    TURSO_DATABASE_URL: "",
    TURSO_AUTH_TOKEN: "",
    SDR_DB_DRIVER: process.env.SDR_DB_DRIVER ?? "",
    SDR_RUN_TIMEOUT_MS: "",
  };
  const child = spawn(process.execPath, ["--import", "tsx", WORKER, file, barrier, id], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d.toString()));
  child.stderr.on("data", (d) => (stderr += d.toString()));
  return new Promise((resolve) => {
    child.on("close", (code) => {
      const line = stdout.trim().split(/\r?\n/).pop() ?? "";
      let out: WorkerResult["out"] = null;
      try {
        out = JSON.parse(line);
      } catch {
        out = null;
      }
      resolve({ code, stderr, out });
    });
  });
}

async function waitFor(cond: () => boolean, what: string, ms = 60_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

// Runs on both drivers (npm run test:libsql included): the libsql wrapper recovers from SQLITE_BUSY_SNAPSHOT like
// better-sqlite3 since the DRIVER review fix (tests/db-libsql-settle.test.ts), so this test is no longer skipped there.
describe("overlapping cron calls across instances", () => {
  it("three instances resuming the same interrupted work at once execute every run exactly once", { timeout: 120_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdr-cron-claims-"));
    dirs.push(dir);
    const barrier = path.join(dir, "barrier");
    fs.mkdirSync(barrier);
    const file = path.join(dir, "workspace.sqlite");

    // Interrupted work of every kind: the whole first batch queued with slot 1 left running by a stopped instance,
    // an ad-hoc run left running by a stopped instance, and an ad-hoc run queued long ago that nobody started.
    const setup = openDb(file);
    ensureWorkspace(setup);
    queueFirstBatch(setup);
    interruptedClaim(setup, firstBatchRunId(1));
    const staleAdHoc = createRun(setup, { kind: "company_research", label: "Research: World Pantry", input: { query: "World Pantry" } });
    interruptedClaim(setup, staleAdHoc);
    const orphan = createRun(setup, { kind: "company_research", label: "Research: True Story Foods", input: { query: "True Story Foods" } });
    setup.prepare(`UPDATE runs SET updated_at = ? WHERE id = ?`).run(LONG_AGO, orphan);
    const batchIds = [1, 2, 3, 4, 5, 6].map(firstBatchRunId);
    const all = [...batchIds, staleAdHoc, orphan];
    const interruptedBefore = new Set([firstBatchRunId(1), staleAdHoc]);
    setup.close();

    const ids = ["a", "b", "c"];
    const running = ids.map((id) => startWorker(file, barrier, id));
    await waitFor(() => ids.every((id) => fs.existsSync(path.join(barrier, `ready-${id}`))), "workers to load");
    fs.writeFileSync(path.join(barrier, "go"), "");
    const results = await Promise.all(running);
    for (const r of results) {
      expect(r.code, r.stderr).toBe(0);
      expect(r.out?.ok, r.stderr).toBe(true);
      expect(r.stderr).not.toMatch(/SQLITE_|UNIQUE constraint|worker failed/);
    }

    const db = openDb(file);
    try {
      for (const id of all) {
        const row = getRunRow(db, id)!;
        expect(["queued", "running"], id).not.toContain(row.status);
        const attempts = attemptsOf(db, id);
        const executed = attempts.filter((a) => !(a.status === "failed" && a.error === INTERRUPTED_ERROR));
        // Exactly one execution per run; the interrupted attempt (if any) is the only other one.
        expect(executed, `${id}: ${JSON.stringify(attempts)}`).toHaveLength(1);
        expect(attempts, id).toHaveLength(interruptedBefore.has(id) ? 2 : 1);
        expect(row.attempt_count, id).toBe(attempts.length);
      }
      const superseded = db.prepare(`SELECT COUNT(*) AS n FROM run_attempts WHERE error = 'Superseded by a newer attempt'`).get() as { n: number };
      expect(superseded.n).toBe(0);
      const resumed = db.prepare(`SELECT entity_id, COUNT(*) AS n FROM audit_log WHERE action = 'resumed' GROUP BY entity_id`).all() as {
        entity_id: string;
        n: number;
      }[];
      // Each stale run was re-queued by exactly one instance.
      expect(Object.fromEntries(resumed.map((r) => [r.entity_id, r.n]))).toEqual({ [firstBatchRunId(1)]: 1, [staleAdHoc]: 1 });
      // Across instances: the stale batch run re-queued once, the two ad-hoc runs claimed once each.
      expect(results.reduce((n, r) => n + (r.out?.requeued ?? 0), 0)).toBe(1);
      expect(results.reduce((n, r) => n + (r.out?.started ?? 0), 0)).toBe(2);
    } finally {
      db.close();
    }
  });
});

describe("real next/server after() outside a request scope", () => {
  it("is ignored on Vercel: keepAlive reports false and runs still execute", async () => {
    expect(keepAlive(Promise.resolve(), { VERCEL: "1" })).toBe(false);
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("SEARCH_PROVIDER", "fixture");
    vi.stubEnv("GEOCODER", "none");
    resetProviderCache();
    const file = tempDbFile("after");
    const db = openDb(file);
    try {
      ensureWorkspace(db);
      const id = createRun(db, { kind: "company_research", label: "Research: True Story Foods", input: { query: "True Story Foods" } });
      expect(() => startRun(db, id)).not.toThrow();
      await awaitBatchIdle(db);
      expect(["queued", "running"]).not.toContain(getRunRow(db, id)!.status);
      expect(attemptsOf(db, id)).toHaveLength(1);
    } finally {
      await awaitBatchIdle(db);
      db.close();
      removeDbFiles(file);
    }
  });
});
