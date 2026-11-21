/**
 * Remote (Turso) connection recovery in the libsql wrapper (src/lib/db/libsqlCompat.ts, note 9), against a fake native
 * module: no network, no real database. On Vercel a warm instance kept its one connection across an idle minute and the
 * cron's first statement failed with Hrana(Http("connection closed before message completed")).
 */
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LibsqlCompatDatabase, isRemoteTransportError, setLibsqlModuleForTests } from "@/lib/db/libsqlCompat";

const TRANSPORT = 'Hrana(Http("connection closed before message completed"))';
const TOKEN = "test-token-placeholder-not-real";
const URL = "libsql://placeholder-db.turso.io";

interface Failure {
  op: "prepare" | "exec" | "run" | "get" | "all";
  message?: string;
}

/** tokens: what each native open received (kept here, not on the fake, like the real module). */
const ctl = { conns: [] as FakeConn[], failures: [] as Failure[], log: [] as string[], tokens: [] as (string | undefined)[] };

class FakeStmt {
  readonly reader: boolean;
  rawOn = false;
  safe: boolean | undefined;
  constructor(
    private readonly conn: FakeConn,
    private readonly sql: string,
  ) {
    this.reader = /^\s*(SELECT|PRAGMA|VALUES)/i.test(sql);
  }
  private step(op: Failure["op"]): void {
    this.conn.check(op);
    ctl.log.push(`${op}#${this.conn.id} ${this.sql}`);
  }
  run(): { changes: number; lastInsertRowid: number } {
    this.step("run");
    return { changes: 1, lastInsertRowid: 1 };
  }
  get(): unknown {
    this.step("get");
    return { v: this.conn.id };
  }
  all(): unknown[] {
    this.step("all");
    return [{ v: this.conn.id }];
  }
  iterate(): IterableIterator<unknown> {
    this.step("all");
    return [{ v: this.conn.id }][Symbol.iterator]();
  }
  raw(on?: boolean): this {
    this.rawOn = on ?? true;
    return this;
  }
  columns(): never[] {
    return [];
  }
  safeIntegers(on?: boolean): this {
    this.safe = on ?? true;
    return this;
  }
}

class FakeConn {
  static SqliteError = class extends Error {
    constructor(
      message: string,
      readonly code: string,
    ) {
      super(message);
    }
  };
  readonly id: number;
  closed = false;
  inTransaction = false;
  readonly open = true;
  defSafe: boolean | undefined;
  constructor(
    readonly path: string,
    opts?: { authToken?: string },
  ) {
    ctl.conns.push(this);
    ctl.tokens.push(opts?.authToken);
    this.id = ctl.conns.length;
  }
  check(op: Failure["op"]): void {
    if (this.closed) throw new Error(`fake: connection #${this.id} used after close`);
    const i = ctl.failures.findIndex((f) => f.op === op);
    if (i >= 0) {
      const [f] = ctl.failures.splice(i, 1);
      throw Object.assign(new Error(f.message ?? TRANSPORT), { code: "" });
    }
  }
  prepare(sql: string): FakeStmt {
    this.check("prepare");
    return new FakeStmt(this, sql);
  }
  exec(sql: string): void {
    this.check("exec");
    ctl.log.push(`exec#${this.id} ${sql}`);
    if (/^BEGIN/i.test(sql)) this.inTransaction = true;
    else if (/^(COMMIT|ROLLBACK)$/i.test(sql)) this.inTransaction = false;
  }
  close(): void {
    this.closed = true;
  }
  interrupt(): void {}
  defaultSafeIntegers(on?: boolean): void {
    this.defSafe = on;
  }
}

function remote(idleReconnectMs = 1000): LibsqlCompatDatabase {
  return new LibsqlCompatDatabase(URL, { mode: "remote", authToken: TOKEN, idleReconnectMs });
}

let now = 0;
const advance = (ms: number) => vi.setSystemTime((now += ms));

beforeEach(() => {
  ctl.conns = [];
  ctl.failures = [];
  ctl.log = [];
  ctl.tokens = [];
  setLibsqlModuleForTests(FakeConn);
  vi.useFakeTimers({ toFake: ["Date"] });
  now = Date.UTC(2026, 10, 21, 12, 0, 0);
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
  setLibsqlModuleForTests(null);
});

describe("remote connection recovery (libsql wrapper)", () => {
  it("classifies transport failures apart from errors about the statement itself", () => {
    expect(isRemoteTransportError(new Error(TRANSPORT))).toBe(true);
    expect(isRemoteTransportError(new Error('Hrana(Stream("stream expired"))'))).toBe(true);
    expect(isRemoteTransportError(new Error("Hrana(Http(\"error sending request for url\"))"))).toBe(true);
    expect(isRemoteTransportError(new Error("The stream has expired due to inactivity"))).toBe(true);
    expect(isRemoteTransportError(new Error("SQLITE_CONSTRAINT: UNIQUE constraint failed: t.id"))).toBe(false);
    expect(isRemoteTransportError(new Error('Hrana(Api("SQLite error: no such table: t"))'))).toBe(false);
    expect(isRemoteTransportError(new Error("Unauthorized"))).toBe(false);
    expect(isRemoteTransportError(null)).toBe(false);
  });

  it("replaces a connection idle longer than idleReconnectMs before its next use, and keeps a busy one", () => {
    const db = remote(1000);
    const s = db.prepare("SELECT 1 AS v");
    expect(s.get()).toEqual({ v: 1 });
    advance(500);
    expect(s.get()).toEqual({ v: 1 });
    advance(900); // 900 ms since the last use: still fresh
    expect(s.get()).toEqual({ v: 1 });
    advance(1500);
    expect(s.get()).toEqual({ v: 2 }); // re-prepared on a fresh connection
    expect(ctl.conns).toHaveLength(2);
    expect(ctl.conns[0].closed).toBe(true);
    expect(db.reconnects).toBe(1);
  });

  it("retries a prepare that hit a dropped connection once, on a fresh connection", () => {
    const db = remote();
    ctl.failures.push({ op: "prepare" });
    expect(db.prepare("SELECT 1 AS v").get()).toEqual({ v: 2 });
    expect(ctl.conns).toHaveLength(2);
    expect(ctl.conns[0].closed).toBe(true);
  });

  it("retries a pure read once on a fresh connection", () => {
    const db = remote();
    const s = db.prepare("SELECT 1 AS v");
    ctl.failures.push({ op: "all" });
    expect(s.all()).toEqual([{ v: 2 }]);
    expect(ctl.log.filter((l) => l.startsWith("all#"))).toEqual(["all#2 SELECT 1 AS v"]);
  });

  it("never repeats a write: it throws, and the next statement starts on a fresh connection", () => {
    const db = remote();
    const w = db.prepare("INSERT INTO t (id) VALUES (?)");
    ctl.failures.push({ op: "run" });
    expect(() => w.run("a")).toThrow(/connection closed before message completed/);
    expect(ctl.log.filter((l) => l.startsWith("run#"))).toEqual([]); // the failed attempt never reached the fake's log
    expect(ctl.conns).toHaveLength(1);
    expect(db.prepare("SELECT 1 AS v").get()).toEqual({ v: 2 });
    expect(w.run("b").changes).toBe(1);
    expect(ctl.log.filter((l) => l.startsWith("run#"))).toEqual(["run#2 INSERT INTO t (id) VALUES (?)"]);
  });

  it("treats INSERT ... RETURNING and WITH as writes (never repeated)", () => {
    const db = remote();
    const cases: [string, unknown[]][] = [
      ["INSERT INTO t (id) VALUES (?) RETURNING id", ["a"]],
      ["WITH x AS (SELECT 1) DELETE FROM t WHERE id IN (SELECT * FROM x) RETURNING id", []],
    ];
    for (const [sql, args] of cases) {
      ctl.failures.push({ op: "get" });
      expect(() => db.prepare(sql).get(...args)).toThrow(/connection closed/);
    }
    expect(ctl.log.filter((l) => l.startsWith("get#"))).toEqual([]); // neither was repeated
  });

  it("never reconnects or retries inside a transaction, and keeps the caller's error", () => {
    const db = remote(1000);
    const read = db.prepare("SELECT 1 AS v");
    // Idle inside a transaction: the transaction's state lives on its connection, so no reconnect.
    const r = db.transaction(() => {
      advance(5000);
      return read.get();
    }).immediate();
    expect(r).toEqual({ v: 1 });
    expect(ctl.conns).toHaveLength(1);

    ctl.failures.push({ op: "get" });
    expect(() => db.transaction(() => read.get()).immediate()).toThrow(/connection closed before message completed/);
    expect(ctl.conns).toHaveLength(1);
    expect(ctl.log.filter((l) => /^exec#1 ROLLBACK/.test(l))).toEqual([]); // no rollback on a lost stream
    // Next use, outside a transaction: a fresh connection.
    expect(read.get()).toEqual({ v: 2 });
    expect(db.inTransaction).toBe(false);
  });

  it("after a stream lost inside a transaction, the next transaction begins (not a savepoint) on a fresh connection", () => {
    const db = remote();
    ctl.failures.push({ op: "run" });
    expect(() => db.transaction(() => db.prepare("UPDATE t SET v = 1").run()).immediate()).toThrow(/connection closed/);
    expect(ctl.conns[0].inTransaction).toBe(true); // the native flag is stuck, as after a lost stream
    expect(db.transaction(() => db.prepare("UPDATE t SET v = 2").run().changes).immediate()).toBe(1);
    expect(ctl.log.slice(-3)).toEqual(["exec#2 BEGIN IMMEDIATE", "run#2 UPDATE t SET v = 2", "exec#2 COMMIT"]);
    expect(ctl.log.some((l) => l.includes("SAVEPOINT"))).toBe(false);
  });

  it("retries the BEGIN of a top-level transaction, which then commits on the fresh connection", () => {
    const db = remote();
    ctl.failures.push({ op: "exec" });
    const out = db.transaction(() => db.prepare("INSERT INTO t (id) VALUES (?)").run("x").changes).immediate();
    expect(out).toBe(1);
    expect(ctl.log).toEqual(["exec#2 BEGIN IMMEDIATE", "run#2 INSERT INTO t (id) VALUES (?)", "exec#2 COMMIT"]);
  });

  it("leaves errors about the statement itself alone: no retry, no reconnect", () => {
    const db = remote();
    ctl.failures.push({ op: "get", message: "SQLITE_CONSTRAINT: UNIQUE constraint failed: t.id" });
    expect(() => db.prepare("SELECT 1 AS v").get()).toThrow(/UNIQUE constraint failed/);
    expect(db.prepare("SELECT 1 AS v").get()).toEqual({ v: 1 });
    expect(ctl.conns).toHaveLength(1);
    expect(db.reconnects).toBe(0);
  });

  it("re-prepares an older statement on the new connection with its raw and safeIntegers modes", () => {
    const db = remote(1000);
    db.defaultSafeIntegers(false);
    const s = db.prepare("SELECT 1 AS v").raw().safeIntegers(true);
    s.get();
    advance(2000);
    s.get();
    const conn2 = ctl.conns[1];
    expect(conn2.defSafe).toBe(false);
    expect(ctl.log.at(-1)).toBe("get#2 SELECT 1 AS v");
    // The re-prepared native statement got both modes.
    const fresh = (s as unknown as { inner: FakeStmt }).inner;
    expect(fresh.rawOn).toBe(true);
    expect(fresh.safe).toBe(true);
  });

  it("keeps the auth token off the instance, before and after a reconnect", () => {
    const db = remote(1000);
    db.prepare("SELECT 1").get();
    advance(2000);
    db.prepare("SELECT 1").get();
    expect(ctl.tokens).toEqual([TOKEN, TOKEN]);
    expect(JSON.stringify(db)).not.toContain(TOKEN);
    expect(Object.values(db as object).some((v) => v === TOKEN)).toBe(false);
    expect(inspect(db, { depth: 4 })).not.toContain(TOKEN);
    expect(db.name).toBe(URL);
  });

  it("local mode never reconnects or retries", () => {
    const db = new LibsqlCompatDatabase("/tmp/fake.sqlite", { mode: "local", idleReconnectMs: 1 });
    ctl.failures.push({ op: "prepare" });
    expect(() => db.prepare("SELECT 1 AS v")).toThrow(/connection closed/);
    advance(10_000);
    expect(db.prepare("SELECT 1 AS v").get()).toEqual({ v: 1 });
    expect(ctl.conns).toHaveLength(1);
    expect(db.reconnects).toBe(0);
  });
});
