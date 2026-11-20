/**
 * The libsql wrapper never leaves a native statement mid-execution (src/lib/db/libsqlCompat.ts, item 7; DRIVER review
 * fix). libsql 0.5.29 has no Statement.reset(): a write that failed with SQLITE_BUSY_SNAPSHOT / SQLITE_BUSY, a run() of
 * a row-returning statement and an iterate() closed early used to keep the connection's read snapshot (or write lock),
 * so every later write failed with SQLITE_BUSY_SNAPSHOT and reads were stale until restart. better-sqlite3 recovers.
 *
 * Every scenario runs on BOTH drivers with two connections A and B on one temp WAL file, and expects the
 * better-sqlite3 behaviour. Always runs (whatever SDR_DB_DRIVER says); temp files only, never ./data.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LibsqlCompatDatabase, leavesStatementActive } from "@/lib/db/libsqlCompat";
import { openDb, type DB } from "@/lib/db";

type Driver = "better-sqlite3" | "libsql";
const DRIVERS: Driver[] = ["better-sqlite3", "libsql"];

const opened: DB[] = [];
const dirs: string[] = [];

/** libsql keeps a file open after close() on Windows: removing our own temp folder may fail with EPERM / EBUSY. */
function rmQuiet(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EBUSY") throw e;
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const db of opened.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0)) rmQuiet(d);
});

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdr-settle-"));
  dirs.push(dir);
  return path.join(dir, "t.sqlite");
}

/** A raw connection on `file` (WAL, busy timeout), like openDb() but without the app schema. */
function connect(driver: Driver, file: string, busyMs = 5000): DB {
  const db =
    driver === "libsql"
      ? (new LibsqlCompatDatabase(file, { mode: "local", timeoutMs: busyMs }) as unknown as DB)
      : (new Database(file) as DB);
  db.pragma("journal_mode = WAL");
  db.pragma(`busy_timeout = ${busyMs}`);
  opened.push(db);
  return db;
}

function pair(driver: Driver, busyA = 5000, busyB = 5000): { A: DB; B: DB } {
  const file = tempFile();
  const A = connect(driver, file, busyA);
  A.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)`);
  const B = connect(driver, file, busyB);
  return { A, B };
}

const insert = (db: DB, v: string) => db.prepare(`INSERT INTO t (v) VALUES (?)`).run(v);
const values = (db: DB) => (db.prepare(`SELECT v FROM t ORDER BY id`).all() as { v: string }[]).map((r) => r.v);
const count = (db: DB) => (db.prepare(`SELECT COUNT(*) AS n FROM t`).get() as { n: number }).n;

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
  return undefined;
}

/** A deferred read-then-write on A after B committed: SQLITE_BUSY_SNAPSHOT on both drivers. */
function failWithBusySnapshot(A: DB, B: DB, label = "a1"): string | undefined {
  return errorCode(() =>
    A.transaction(() => {
      A.prepare(`SELECT COUNT(*) AS n FROM t`).get();
      insert(B, "b1");
      insert(A, label);
    })(),
  );
}

/** A is healthy again: a BEGIN IMMEDIATE write succeeds at once, an autocommit write too, reads are fresh. */
function expectHealthy(A: DB, B: DB): void {
  insert(B, "b2");
  expect(errorCode(() => A.transaction(() => insert(A, "a2")).immediate())).toBeUndefined();
  expect(errorCode(() => insert(A, "a3"))).toBeUndefined();
  expect(values(A)).toEqual(values(B));
  expect(values(A).slice(-3)).toEqual(["b2", "a2", "a3"]);
  expect(A.pragma("query_only", { simple: true })).toBe(0);
}

describe("leavesStatementActive", () => {
  it("is true for the SQLITE_BUSY family only", () => {
    for (const rawCode of [5, 261, 517, 773]) expect(leavesStatementActive({ rawCode, code: "x" })).toBe(true);
    for (const rawCode of [6, 8, 19, 1, 0]) expect(leavesStatementActive({ rawCode, code: "SQLITE_BUSY" })).toBe(false);
    expect(leavesStatementActive({ code: "SQLITE_BUSY_SNAPSHOT" })).toBe(true);
    expect(leavesStatementActive({ code: "SQLITE_BUSY" })).toBe(true);
    expect(leavesStatementActive({ code: "SQLITE_BUSYNESS" })).toBe(false);
    expect(leavesStatementActive({ code: "SQLITE_CONSTRAINT_UNIQUE" })).toBe(false);
    expect(leavesStatementActive(new Error("x"))).toBe(false);
    expect(leavesStatementActive(null)).toBe(false);
  });
});

describe.each(DRIVERS)("%s: a connection recovers like better-sqlite3", (driver) => {
  it("after SQLITE_BUSY_SNAPSHOT in a deferred read-then-write transaction (the reported repro)", () => {
    const { A, B } = pair(driver);
    expect(failWithBusySnapshot(A, B)).toBe("SQLITE_BUSY_SNAPSHOT");
    expect(A.inTransaction).toBe(false);
    expectHealthy(A, B);
    // The failed write was not repeated by the recovery (query_only replay) and nothing else was written.
    expect(values(A)).toEqual(["b1", "b2", "a2", "a3"]);
    // Again: the recovery works every time, not just once.
    expect(failWithBusySnapshot(A, B, "a4")).toBe("SQLITE_BUSY_SNAPSHOT");
    expect(errorCode(() => A.transaction(() => insert(A, "a5")).immediate())).toBeUndefined();
    expect(values(A)).not.toContain("a4");
  });

  it("with two openDb() connections on the app schema (SDR_DB_DRIVER as the driver)", () => {
    vi.stubEnv("SDR_DB_DRIVER", driver === "libsql" ? "libsql" : "");
    const file = tempFile();
    const A = openDb(file);
    opened.push(A);
    const B = openDb(file);
    opened.push(B);
    expect(A.constructor === LibsqlCompatDatabase).toBe(driver === "libsql");
    const audit = (db: DB, action: string) =>
      db
        .prepare(`INSERT INTO audit_log (id, created_at, entity_type, entity_id, action, detail_json) VALUES (?, ?, 'test', 'x', ?, '{}')`)
        .run(`${action}-${Math.random()}`, new Date().toISOString(), action);
    const err = errorCode(() =>
      A.transaction(() => {
        A.prepare(`SELECT COUNT(*) AS n FROM audit_log`).get();
        audit(B, "b1");
        audit(A, "a1");
      })(),
    );
    expect(err).toBe("SQLITE_BUSY_SNAPSHOT");
    audit(B, "b2");
    for (let i = 0; i < 3; i++) expect(errorCode(() => A.transaction(() => audit(A, `a2-${i}`)).immediate())).toBeUndefined();
    const actions = (db: DB) =>
      (db.prepare(`SELECT action FROM audit_log WHERE entity_type = 'test' ORDER BY rowid`).all() as { action: string }[]).map((r) => r.action);
    expect(actions(A)).toEqual(["b1", "b2", "a2-0", "a2-1", "a2-2"]);
    expect(actions(B)).toEqual(actions(A));
  });

  it("after SQLITE_BUSY_SNAPSHOT inside a nested transaction (savepoint) that the outer one catches", () => {
    const { A, B } = pair(driver);
    const caught: (string | undefined)[] = [];
    A.transaction(() => {
      A.prepare(`SELECT COUNT(*) AS n FROM t`).get();
      insert(B, "b1");
      caught.push(errorCode(() => A.transaction(() => insert(A, "a1"))()));
    })();
    expect(caught).toEqual(["SQLITE_BUSY_SNAPSHOT"]);
    expect(A.inTransaction).toBe(false);
    expectHealthy(A, B);
    expect(values(A)).toEqual(["b1", "b2", "a2", "a3"]);
  });

  it("after an autocommit write times out with SQLITE_BUSY", () => {
    const { A, B } = pair(driver, 50);
    B.exec("BEGIN IMMEDIATE");
    insert(B, "b0");
    expect(errorCode(() => insert(A, "a0"))).toBe("SQLITE_BUSY");
    B.exec("COMMIT");
    expectHealthy(A, B);
    expect(values(A)).toEqual(["b0", "b2", "a2", "a3"]);
  });

  it("after BEGIN IMMEDIATE times out with SQLITE_BUSY", () => {
    const { A, B } = pair(driver, 50);
    B.exec("BEGIN IMMEDIATE");
    insert(B, "b0");
    expect(errorCode(() => A.transaction(() => insert(A, "a0")).immediate())).toBe("SQLITE_BUSY");
    expect(A.inTransaction).toBe(false);
    B.exec("COMMIT");
    expectHealthy(A, B);
  });

  it("after run() of a SELECT (steps once and resets; changes 0, the connection's last rowid)", () => {
    const { A, B } = pair(driver);
    for (const v of ["x1", "x2", "x3"]) insert(A, v);
    expect(A.prepare(`SELECT v FROM t ORDER BY id`).run()).toEqual({ changes: 0, lastInsertRowid: 3 });
    expectHealthy(A, B);
    expect(count(A)).toBe(6);
  });

  it("after run() of INSERT ... RETURNING (every row written, write lock released)", () => {
    const { A, B } = pair(driver, 5000, 50);
    insert(A, "x1");
    expect(A.prepare(`INSERT INTO t (v) VALUES (?), (?) RETURNING id`).run("r1", "r2")).toEqual({ changes: 2, lastInsertRowid: 3 });
    // B's busy timeout is 50 ms: it can only write if A released its write lock.
    expect(errorCode(() => insert(B, "b1"))).toBeUndefined();
    expectHealthy(A, B);
    expect(values(A)).toEqual(["x1", "r1", "r2", "b1", "b2", "a2", "a3"]);
  });

  it("after an iterate() closed early (break), and a full iterate() still returns every row", () => {
    const { A, B } = pair(driver);
    A.exec(`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 250) INSERT INTO t (v) SELECT 'x' || i FROM c`);
    const seen: string[] = [];
    for (const row of A.prepare(`SELECT v FROM t ORDER BY id`).iterate() as IterableIterator<{ v: string }>) {
      seen.push(row.v);
      if (seen.length === 2) break;
    }
    expect(seen).toEqual(["x1", "x2"]);
    expectHealthy(A, B);
    const all = [...(A.prepare(`SELECT v FROM t ORDER BY id`).iterate() as IterableIterator<{ v: string }>)].map((r) => r.v);
    expect(all).toHaveLength(253);
    expect(all.slice(-3)).toEqual(["b2", "a2", "a3"]);
  });

  it("after exec() of a SELECT", () => {
    const { A, B } = pair(driver);
    insert(A, "x1");
    A.exec(`SELECT v FROM t`);
    expectHealthy(A, B);
  });
});

describe("libsql recovery details", () => {
  type NativeStmt = Parameters<LibsqlCompatDatabase["settle"]>[0];

  /** A stand-in native statement that records each replay and the connection's query_only flag at that moment. */
  function recorder(db: LibsqlCompatDatabase): { stmt: NativeStmt; calls: string[] } {
    const calls: string[] = [];
    const seen = (kind: string) => calls.push(`${kind}:query_only=${db.pragma("query_only", { simple: true })}`);
    const stmt = {
      run: () => {
        seen("run");
        throw Object.assign(new Error("attempt to write a readonly database"), { code: "SQLITE_READONLY", rawCode: 8 });
      },
      get: () => {
        seen("get");
        return undefined;
      },
    } as unknown as NativeStmt;
    return { stmt, calls };
  }

  it("replays a write once under query_only, a read through get(), and never replays transaction control", () => {
    const db = new LibsqlCompatDatabase(":memory:", { mode: "local" });
    opened.push(db as unknown as DB);
    const w = recorder(db);
    db.settle(w.stmt, `INSERT INTO t (v) VALUES (?)`, ["x"], false);
    expect(w.calls).toEqual(["run:query_only=1"]);
    const r = recorder(db);
    db.settle(r.stmt, `SELECT v FROM t`, [], true);
    expect(r.calls).toEqual(["get:query_only=1"]);
    for (const sql of ["BEGIN IMMEDIATE", "COMMIT", "END", "ROLLBACK", "SAVEPOINT s1", "RELEASE s1"]) {
      const c = recorder(db);
      db.settle(c.stmt, sql, [], false);
      expect(c.calls, sql).toEqual([]);
    }
    expect(db.pragma("query_only", { simple: true })).toBe(0);
  });

  it("leaves a query_only the caller had set on", () => {
    const db = new LibsqlCompatDatabase(":memory:", { mode: "local" });
    opened.push(db as unknown as DB);
    db.pragma("query_only = ON");
    const w = recorder(db);
    db.settle(w.stmt, `INSERT INTO t (v) VALUES (?)`, ["x"], false);
    expect(w.calls).toEqual(["run:query_only=1"]);
    expect(db.pragma("query_only", { simple: true })).toBe(1);
  });

  it("does nothing in remote mode (no local statement or lock to release)", () => {
    const db = new LibsqlCompatDatabase(":memory:", { mode: "local" });
    opened.push(db as unknown as DB);
    Object.defineProperty(db, "mode", { value: "remote" });
    const w = recorder(db);
    db.settle(w.stmt, `INSERT INTO t (v) VALUES (?)`, ["x"], false);
    expect(w.calls).toEqual([]);
  });

  it("counts the recovery's statements and restores query_only", () => {
    const { A, B } = pair("libsql");
    const lib = A as unknown as LibsqlCompatDatabase;
    lib.resetStats();
    expect(failWithBusySnapshot(A, B)).toBe("SQLITE_BUSY_SNAPSHOT");
    // exec: BEGIN and ROLLBACK from transaction(), plus the recovery's query_only ON and OFF.
    expect(lib.stats().exec).toBe(4);
    expect(A.pragma("query_only", { simple: true })).toBe(0);
  });
});
