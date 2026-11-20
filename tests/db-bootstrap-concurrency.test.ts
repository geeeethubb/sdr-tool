/**
 * Two cold instances starting on the same database at once (docs/vercel/DESIGN.md §1): migrations run in one
 * BEGIN IMMEDIATE that re-reads schema_migrations, and the workspace bootstrap (default territory and first batch, the
 * saved corpus, the startup credibility review) claims the write lock and re-checks under it. No migration is applied
 * twice, no row is duplicated and no UNIQUE error surfaces. Real separate processes (tests/helpers/bootstrap-worker.ts)
 * on both drivers; temp files only (never ./data).
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { migrate, openDb, type DB } from "@/lib/db";
import { MIGRATIONS } from "@/lib/db/migrations";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING } from "@/lib/review/version";
import { SAVED_CORPUS_HASH_KEY } from "@/lib/saved/load";

const ROOT = path.resolve(__dirname, "..");
const WORKER = path.join(ROOT, "tests", "helpers", "bootstrap-worker.ts");
const DRIVERS = ["better-sqlite3", "libsql"] as const;
type Driver = (typeof DRIVERS)[number];

const dirs: string[] = [];
const conns: { close(): unknown }[] = [];
afterEach(() => {
  for (const c of conns.splice(0)) {
    try {
      c.close();
    } catch {
      /* closed */
    }
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sdr-boot-"));
  dirs.push(d);
  fs.mkdirSync(path.join(d, "barrier"));
  return d;
}

interface WorkerResult {
  code: number | null;
  stdout: string;
  stderr: string;
  out: { id: string; ok: boolean; migrateMs: number; totalMs: number; applied: number[] } | null;
}

function startWorker(driver: Driver, mode: "migrate" | "bootstrap", file: string, barrier: string, id: string): Promise<WorkerResult> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SDR_DB_DRIVER: driver === "libsql" ? "libsql" : "",
    TURSO_DATABASE_URL: "",
    TURSO_AUTH_TOKEN: "",
    ANTHROPIC_API_KEY: "",
    APOLLO_API_KEY: "",
    GEOCODER: "none",
  };
  delete env.VERCEL;
  const child = spawn(process.execPath, ["--import", "tsx", WORKER, mode, file, barrier, id], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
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
      resolve({ code, stdout, stderr, out });
    });
  });
}

async function waitFor(cond: () => boolean, what: string, ms = 30000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const TABLES_EXCLUDED_FROM_COUNTS = new Set(["audit_log"]); // the review may log its (no-op) second pass
function tableCounts(db: { prepare(sql: string): { all(): unknown[]; get(): unknown } }): Record<string, number> {
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[])
    .map((t) => t.name)
    .filter((t) => !TABLES_EXCLUDED_FROM_COUNTS.has(t));
  return Object.fromEntries(tables.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n]));
}

/** The same bootstrap on one connection, for comparison. */
let reference: Record<string, number> | null = null;
function referenceCounts(): Record<string, number> {
  if (reference) return reference;
  const d = tempDir();
  const db = openDb(path.join(d, "reference.sqlite"));
  conns.push(db);
  ensureWorkspace(db);
  reference = tableCounts(db);
  return reference;
}

describe.each(DRIVERS)("concurrent cold starts (%s)", (driver) => {
  it("four processes bootstrap one fresh database at the same moment: one copy of everything, no errors", async () => {
    const expected = referenceCounts();
    const d = tempDir();
    const file = path.join(d, "workspace.sqlite");
    const barrier = path.join(d, "barrier");
    const ids = ["a", "b", "c", "d"];
    const running = ids.map((id) => startWorker(driver, "bootstrap", file, barrier, id));
    await waitFor(() => ids.every((id) => fs.existsSync(path.join(barrier, `ready-${id}`))), "workers to load");
    fs.writeFileSync(path.join(barrier, "go"), "");
    const results = await Promise.all(running);
    for (const r of results) {
      expect(r.code, r.stderr).toBe(0);
      expect(r.out?.ok).toBe(true);
      expect(r.out?.applied).toEqual(MIGRATIONS.map((m) => m.id));
      expect(r.stderr).not.toMatch(/UNIQUE|SQLITE_|failed|\[review\]/i);
    }
    const db = new Database(file, { readonly: true, fileMustExist: true });
    conns.push(db);
    expect((db.prepare(`SELECT id FROM schema_migrations ORDER BY id`).all() as { id: number }[]).map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
    expect(tableCounts(db)).toEqual(expected);
    const setting = (k: string) => (db.prepare(`SELECT value_json FROM settings WHERE key = ?`).get(k) as { value_json: string } | undefined)?.value_json;
    expect(JSON.parse(setting(RULES_VERSION_SETTING) ?? "null")).toBe(CREDIBILITY_RULES_VERSION);
    expect(setting(SAVED_CORPUS_HASH_KEY)).toBeTruthy();
  }, 120_000);

  it("a migration that read 'pending' while another connection held the write lock re-reads and applies nothing twice", async () => {
    const d = tempDir();
    const file = path.join(d, "workspace.sqlite");
    const barrier = path.join(d, "barrier");
    // "Instance one": an empty database, mid-migration (holds the write lock).
    const one = new Database(file);
    conns.push(one);
    one.pragma("journal_mode = WAL");
    one.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
    one.exec("BEGIN IMMEDIATE");
    // "Instance two" starts: its quick check sees every migration pending, then it waits for the lock.
    const two = startWorker(driver, "migrate", file, barrier, "two");
    await waitFor(() => fs.existsSync(path.join(barrier, "ready-two")), "worker to load");
    await new Promise((r) => setTimeout(r, 700));
    migrate(one as unknown as DB); // nested in the open transaction: applies everything as savepoints
    one.exec("COMMIT");
    const r = await two;
    expect(r.code, r.stderr).toBe(0);
    expect(r.out?.applied).toEqual(MIGRATIONS.map((m) => m.id));
    expect(r.out!.migrateMs).toBeGreaterThan(400); // it really waited for instance one's lock
    const rows = one.prepare(`SELECT id, COUNT(*) AS n FROM schema_migrations GROUP BY id ORDER BY id`).all() as { id: number; n: number }[];
    expect(rows).toEqual(MIGRATIONS.map((m) => ({ id: m.id, n: 1 })));
  }, 60_000);
});

describe("bootstrap twice on two connections to the same file (one process)", () => {
  it("interleaved migrate + ensureWorkspace on two connections converge on one copy", () => {
    const expected = referenceCounts();
    const d = tempDir();
    const file = path.join(d, `two-${crypto.randomUUID()}.sqlite`);
    const a = openDb(file);
    conns.push(a);
    const b = openDb(file); // migrations already applied by a: b's quick check finds nothing to do
    conns.push(b);
    ensureWorkspace(a);
    ensureWorkspace(b);
    ensureWorkspace(a);
    expect(tableCounts(a)).toEqual(expected);
    expect(tableCounts(b)).toEqual(expected);
  });
});
