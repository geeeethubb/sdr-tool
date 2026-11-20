/**
 * The libsql compatibility wrapper (src/lib/db/libsqlCompat.ts, docs/vercel/DESIGN.md §1): better-sqlite3 transaction
 * semantics (savepoints when nested), positional-only binding with TypeErrors instead of native panics, better-sqlite3
 * argument-count RangeErrors, no `_metadata` / `duration`, get() on a writer throws, db.name. Always runs on libsql
 * (whatever SDR_DB_DRIVER says); databases are in memory or temp files (never ./data).
 */
import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  analyzeSql,
  bindValues,
  BINARY_ERROR,
  BIND_ERROR,
  LibsqlCompatDatabase,
  NAMED_ERROR,
  NOT_READER_ERROR,
  redactUrl,
  sqlIsReader,
} from "@/lib/db/libsqlCompat";
import { dbStats, openDb, resetDbStats, type DB } from "@/lib/db";

const opened: LibsqlCompatDatabase[] = [];
const files: string[] = [];

function mem(): LibsqlCompatDatabase {
  const db = new LibsqlCompatDatabase(":memory:", { mode: "local" });
  opened.push(db);
  db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)`);
  return db;
}

/** libsql keeps a file open after close() on Windows: removing our own temp file may fail with EPERM (ignored). */
function rmQuiet(file: string): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`]) {
    try {
      fs.rmSync(f, { force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EPERM" && (e as NodeJS.ErrnoException).code !== "EBUSY") throw e;
    }
  }
}

afterEach(() => {
  for (const db of opened.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
  for (const f of files.splice(0)) rmQuiet(f);
});

const count = (db: LibsqlCompatDatabase) => (db.prepare(`SELECT COUNT(*) AS n FROM t`).get() as { n: number }).n;
const values = (db: LibsqlCompatDatabase) => (db.prepare(`SELECT v FROM t ORDER BY id`).all() as { v: string }[]).map((r) => r.v);

describe("analyzeSql", () => {
  it("counts bare ? outside strings, quoted identifiers and comments", () => {
    expect(analyzeSql(`SELECT * FROM t WHERE a = ? AND b IN (?, ?)`).positional).toBe(3);
    expect(analyzeSql(`SELECT '?', "a?b", [c?], \`d?\` FROM t -- ?\n WHERE x = ? /* ? */`).positional).toBe(1);
    expect(analyzeSql(`SELECT 'it''s ?' AS q, ? AS p`).positional).toBe(1);
    expect(analyzeSql(`SELECT json_extract(x, '$.a.b'), 'user@example.com', '10:30' FROM t WHERE id = ?`)).toMatchObject({
      positional: 1,
      named: [],
    });
  });

  it("finds named and numbered parameters", () => {
    expect(analyzeSql(`UPDATE t SET v = @v, w = :w, x = $x WHERE id = @v AND y = ?2`).named).toEqual(["@v", ":w", "$x", "?2"]);
    expect(analyzeSql(`SELECT a$b FROM t`).named).toEqual([]); // $ inside an identifier is not a parameter
  });

  it("detects a second statement and reads the first keyword / RETURNING", () => {
    expect(analyzeSql(`SELECT 1; SELECT 2`).multiple).toBe(true);
    expect(analyzeSql(`SELECT 1;  ;\n -- trailing comment\n`).multiple).toBe(false);
    expect(analyzeSql(`  /* c */ insert into t (v) values (?)`).firstKeyword).toBe("INSERT");
    expect(analyzeSql(`INSERT INTO t (v) VALUES (?) RETURNING id`).returning).toBe(true);
  });

  it("judges readers from the text (remote mode): lenient for anything that may return rows", () => {
    const r = (sql: string) => sqlIsReader(analyzeSql(sql));
    expect(r(`SELECT 1`)).toBe(true);
    expect(r(`WITH x AS (SELECT 1) SELECT * FROM x`)).toBe(true);
    expect(r(`PRAGMA table_info(t)`)).toBe(true);
    expect(r(`INSERT INTO t (v) VALUES (?)`)).toBe(false);
    expect(r(`UPDATE t SET v = ?`)).toBe(false);
    expect(r(`DELETE FROM t`)).toBe(false);
    expect(r(`INSERT INTO t (v) VALUES (?) RETURNING id`)).toBe(true);
  });
});

describe("bindValues: positional only, never coerced", () => {
  it("binds numbers, strings, bigints and null; undefined is NULL; top-level arrays are spread", () => {
    expect(bindValues([1, "a", 2n, null, undefined])).toEqual([1, "a", 2n, null, null]);
    expect(bindValues([null])).toEqual([null]); // a lone null is a value, not a named-parameter map
    expect(bindValues([[1, 2], 3])).toEqual([1, 2, 3]);
    expect(bindValues([])).toEqual([]);
  });

  it("throws TypeError for a lone object, booleans, Dates, binary values, nested arrays and class instances", () => {
    expect(() => bindValues([{ id: 1 }])).toThrow(TypeError);
    expect(() => bindValues([{ id: 1 }])).toThrow(NAMED_ERROR);
    expect(() => bindValues([Object.create(null)])).toThrow(NAMED_ERROR);
    expect(() => bindValues([1, { id: 1 }])).toThrow(NAMED_ERROR);
    expect(() => bindValues([true])).toThrow(new TypeError(BIND_ERROR));
    expect(() => bindValues([1, false])).toThrow(new TypeError(BIND_ERROR));
    expect(() => bindValues([new Date()])).toThrow(new TypeError(BIND_ERROR));
    expect(() => bindValues([Buffer.from("ab")])).toThrow(new TypeError(BINARY_ERROR));
    expect(() => bindValues([1, Buffer.from("ab")])).toThrow(new TypeError(BINARY_ERROR));
    expect(() => bindValues([new Uint8Array([1, 2])])).toThrow(new TypeError(BINARY_ERROR));
    expect(() => bindValues([[1, [2]]])).toThrow(new TypeError(BIND_ERROR));
    expect(() => bindValues([new (class X {})()])).toThrow(new TypeError(BIND_ERROR));
    expect(() => bindValues([Symbol("s")])).toThrow(TypeError);
  });
});

describe("LibsqlCompatDatabase: statements", () => {
  it("binds positionally (incl. a lone null) and strips _metadata / duration", () => {
    const db = mem();
    const res = db.prepare(`INSERT INTO t (v) VALUES (?)`).run("a");
    expect(res).toEqual({ changes: 1, lastInsertRowid: 1 });
    expect(Object.keys(res).sort()).toEqual(["changes", "lastInsertRowid"]);
    const row = db.prepare(`SELECT id, v FROM t WHERE id = ?`).get(1);
    expect(row).toEqual({ id: 1, v: "a" });
    expect(Object.keys(row as object)).toEqual(["id", "v"]);
    expect(db.prepare(`SELECT id, v FROM t`).all()).toEqual([{ id: 1, v: "a" }]);
    expect([...db.prepare(`SELECT id, v FROM t`).iterate()]).toEqual([{ id: 1, v: "a" }]);
    db.prepare(`INSERT INTO t (v) VALUES (?)`).run(null);
    expect(db.prepare(`SELECT id FROM t WHERE v IS ?`).get(null)).toEqual({ id: 2 });
    expect(db.prepare(`SELECT id FROM t WHERE v = ?`).get("missing")).toBeUndefined();
    expect(db.prepare(`SELECT id FROM t WHERE id IN (?, ?)`).all([1, 2])).toHaveLength(2);
  });

  it("binding errors are TypeErrors thrown before the native driver (no process abort)", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    expect(() => ins.run({ v: "x" })).toThrow(TypeError);
    expect(() => ins.run(true)).toThrow(TypeError);
    expect(() => ins.run(new Date())).toThrow(TypeError);
    expect(() => ins.run(Buffer.from("x"))).toThrow(TypeError);
    expect(() => ins.run(new Uint8Array([1]))).toThrow(TypeError);
    expect(() => db.prepare(`SELECT ? AS a`).get(Buffer.from("x"))).toThrow(TypeError);
    expect(count(db)).toBe(0);
    // Still usable afterwards.
    ins.run("ok");
    expect(values(db)).toEqual(["ok"]);
  });

  it("wrong argument counts throw RangeError like better-sqlite3", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (id, v) VALUES (?, ?)`);
    expect(() => ins.run(1)).toThrow(new RangeError("Too few parameter values were provided"));
    expect(() => ins.run(1, "a", "b")).toThrow(new RangeError("Too many parameter values were provided"));
    expect(() => db.prepare(`SELECT 1 AS x`).get(1)).toThrow(RangeError);
    expect(count(db)).toBe(0);
  });

  it("refuses named parameters and multi-statement SQL at prepare()", () => {
    const db = mem();
    expect(() => db.prepare(`INSERT INTO t (v) VALUES (@v)`)).toThrow(TypeError);
    expect(() => db.prepare(`SELECT * FROM t WHERE id = :id`)).toThrow(/Named parameters/);
    expect(() => db.prepare(`SELECT 1; SELECT 2`)).toThrow(new RangeError("The supplied SQL string contains more than one statement"));
  });

  it("get() / all() / iterate() on a statement that returns no data throw like better-sqlite3", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    expect(ins.reader).toBe(false);
    expect(() => ins.get("x")).toThrow(new TypeError(NOT_READER_ERROR));
    expect(() => ins.all("x")).toThrow(new TypeError(NOT_READER_ERROR));
    expect(() => ins.iterate("x")).toThrow(new TypeError(NOT_READER_ERROR));
    expect(count(db)).toBe(0); // never executed
    expect(db.prepare(`SELECT 1 AS one`).reader).toBe(true);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM t`).run()).toMatchObject({ changes: 0 }); // run() on a reader is fine
  });

  it("pluck(), raw(), pragma() and SQLite errors match better-sqlite3", () => {
    const db = mem();
    db.prepare(`INSERT INTO t (id, v) VALUES (?, ?)`).run(1, "a");
    db.prepare(`INSERT INTO t (id, v) VALUES (?, ?)`).run(2, "b");
    expect(db.prepare(`SELECT v FROM t ORDER BY id`).pluck().get()).toBe("a");
    expect(db.prepare(`SELECT v FROM t ORDER BY id`).pluck().all()).toEqual(["a", "b"]);
    expect([...db.prepare(`SELECT v FROM t ORDER BY id`).pluck().iterate()]).toEqual(["a", "b"]);
    expect(db.prepare(`SELECT id, v FROM t ORDER BY id`).raw().all()).toEqual([
      [1, "a"],
      [2, "b"],
    ]);
    expect(db.pragma("user_version", { simple: true })).toBe(0);
    expect(db.pragma("table_info(t)")).toEqual([
      expect.objectContaining({ name: "id", pk: 1 }),
      expect.objectContaining({ name: "v", pk: 0 }),
    ]);
    expect(db.pragma("foreign_keys = ON")).toEqual([]);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    let err: (Error & { code?: string }) | null = null;
    try {
      db.prepare(`INSERT INTO t (id, v) VALUES (?, ?)`).run(1, "dup");
    } catch (e) {
      err = e as Error & { code?: string };
    }
    expect(err?.name).toBe("SqliteError");
    expect(err?.code).toBe("SQLITE_CONSTRAINT_PRIMARYKEY");
    expect(err?.message).toMatch(/UNIQUE constraint failed: t\.id/);
  });

  it("unsupported better-sqlite3 methods throw a clear error", () => {
    const db = mem();
    expect(() => db.backup()).toThrow(/not supported/);
    expect(() => db.function()).toThrow(/not supported/);
    expect(() => db.prepare(`SELECT ? AS a`).bind()).toThrow(/not supported/);
  });

  it("counts prepares, executions and exec() calls", () => {
    const db = mem();
    db.resetStats();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    ins.run("a");
    ins.run("b");
    db.prepare(`SELECT * FROM t`).all();
    db.transaction(() => ins.run("c"))();
    expect(db.stats()).toEqual({ prepared: 2, executed: 4, exec: 2 });
  });
});

describe("LibsqlCompatDatabase: transactions", () => {
  it("commits; a nested call is a savepoint inside the outer transaction", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    let innerSawTx = false;
    const inner = db.transaction((v: string) => {
      innerSawTx = db.inTransaction;
      ins.run(v);
    });
    const outer = db.transaction(() => {
      ins.run("outer-1");
      inner("inner");
      ins.run("outer-2");
      return "done";
    });
    expect(outer()).toBe("done");
    expect(innerSawTx).toBe(true);
    expect(db.inTransaction).toBe(false);
    expect(values(db)).toEqual(["outer-1", "inner", "outer-2"]);
  });

  it("an inner failure rolls back only its savepoint; the outer transaction continues and commits", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    const inner = db.transaction(() => {
      ins.run("inner-lost");
      throw new Error("inner boom");
    });
    db.transaction(() => {
      ins.run("kept-1");
      expect(() => inner()).toThrow("inner boom");
      expect(db.inTransaction).toBe(true);
      ins.run("kept-2");
    })();
    expect(values(db)).toEqual(["kept-1", "kept-2"]);
  });

  it("an outer failure rolls back everything, including released savepoints", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    expect(() =>
      db.transaction(() => {
        ins.run("a");
        db.transaction(() => ins.run("b")).immediate(); // nested .immediate() is a savepoint too
        throw new Error("outer boom");
      })(),
    ).toThrow("outer boom");
    expect(db.inTransaction).toBe(false);
    expect(count(db)).toBe(0);
  });

  it("three levels deep; the middle level fails and is rolled back with its child", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    db.transaction(() => {
      ins.run("top");
      try {
        db.transaction(() => {
          ins.run("middle");
          db.transaction(() => ins.run("bottom"))();
          throw new Error("middle boom");
        })();
      } catch {
        /* handled by the top level */
      }
      ins.run("top-2");
    }).exclusive();
    expect(values(db)).toEqual(["top", "top-2"]);
  });

  it("has .default / .deferred / .immediate / .exclusive and .database; passes arguments and this", () => {
    const db = mem();
    const fn = db.transaction(function (this: unknown, a: number, b: number) {
      return { sum: a + b, self: this };
    });
    for (const k of ["default", "deferred", "immediate", "exclusive"] as const) {
      expect(typeof fn[k]).toBe("function");
      expect((fn[k] as unknown as { database: unknown }).database).toBe(db);
    }
    expect((fn as unknown as { database: unknown }).database).toBe(db);
    expect(fn.immediate(2, 3).sum).toBe(5);
    const ctx = { tag: 1 };
    expect(fn.call(ctx, 1, 1).self).toBe(ctx);
    expect(() => db.transaction("nope" as unknown as () => void)).toThrow(new TypeError("Expected first argument to be a function"));
  });

  it("a transaction function that returns a promise is rolled back and throws a TypeError", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    const bad = db.transaction(async () => {
      ins.run("written before the first await");
    });
    expect(() => bad()).toThrow(new TypeError("Transaction function cannot return a promise"));
    expect(db.inTransaction).toBe(false);
    expect(count(db)).toBe(0);
    // Nested: only the savepoint is undone; the outer transaction still commits.
    db.transaction(() => {
      ins.run("outer");
      expect(() => bad()).toThrow(TypeError);
    })();
    expect(values(db)).toEqual(["outer"]);
  });

  it("an error that already ended the transaction is not followed by a failing ROLLBACK", () => {
    const db = mem();
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    expect(() =>
      db.transaction(() => {
        ins.run("a");
        db.exec("ROLLBACK"); // the transaction is gone (as after SQLITE_FULL / an interrupt)
        throw new Error("after rollback");
      })(),
    ).toThrow("after rollback");
    expect(db.inTransaction).toBe(false);
    expect(count(db)).toBe(0);
  });
});

describe("db.name and the app's openDb()", () => {
  it("is the file path as given (local) or the URL without credentials (remote, never the token)", () => {
    const file = path.join(os.tmpdir(), `sdr-compat-${crypto.randomUUID()}.sqlite`);
    files.push(file);
    const db = new LibsqlCompatDatabase(file, { mode: "local" });
    opened.push(db);
    expect(db.name).toBe(file);
    expect(db.memory).toBe(false);
    expect(mem().name).toBe(":memory:");
    expect(redactUrl("libsql://my-db-org.turso.io")).toBe("libsql://my-db-org.turso.io");
    expect(redactUrl("libsql://user:PLACEHOLDER_PASSWORD@my-db-org.turso.io/?authToken=PLACEHOLDER_TOKEN#x")).toBe("libsql://my-db-org.turso.io");
    expect(redactUrl("https://my-db-org.turso.io/v2?authToken=PLACEHOLDER_TOKEN")).toBe("https://my-db-org.turso.io/v2");
    expect(redactUrl("not a url")).toBe("libsql:remote");
  });

  it("openDb() with SDR_DB_DRIVER=libsql returns the wrapper with the local pragmas; db.name keys keep working", () => {
    const prev = process.env.SDR_DB_DRIVER;
    process.env.SDR_DB_DRIVER = "libsql";
    const file = path.join(os.tmpdir(), `sdr-compat-${crypto.randomUUID()}.sqlite`);
    files.push(file);
    let db: DB;
    try {
      db = openDb(file);
    } finally {
      if (prev === undefined) delete process.env.SDR_DB_DRIVER;
      else process.env.SDR_DB_DRIVER = prev;
    }
    opened.push(db as unknown as LibsqlCompatDatabase);
    expect(db).toBeInstanceOf(LibsqlCompatDatabase);
    expect(db.name).toBe(file);
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM schema_migrations`).get() as { n: number }).n).toBeGreaterThan(0);
    resetDbStats(db);
    db.prepare(`SELECT 1 AS x`).get();
    expect(dbStats(db)).toEqual({ prepared: 1, executed: 1, exec: 0 });
  });
});
