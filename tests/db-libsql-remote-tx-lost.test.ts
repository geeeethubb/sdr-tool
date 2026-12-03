/**
 * Remote (Turso) transactions that end early (libsqlCompat note 10), against a fake native module with savepoint
 * semantics: no network. On Vercel the select-site write transaction ran for seconds; Turso ends a write transaction
 * older than 5 s when another writer waits, and an inner caller (the best-effort credibility review) caught the error,
 * so the outer function carried on in autocommit and then failed at COMMIT. A lost transaction must fail as a whole,
 * keep the first error visible, and leave the connection usable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LibsqlCompatDatabase,
  RemoteTransactionLostError,
  isRemoteTransactionAbort,
  isRetryableTransactionError,
  setLibsqlModuleForTests,
} from "@/lib/db/libsqlCompat";

const TRANSPORT = 'Hrana(Http("connection closed before message completed"))';
const TIMEOUT = 'Hrana(StreamError(StreamResponseError { error: Error { message: "Transaction timed-out", code: "TRANSACTION_TIMEOUT" } }))';
const URL = "libsql://placeholder-db.turso.io";

interface Failure {
  op: "run" | "get" | "exec";
  sql?: RegExp;
  /** "transport": the stream is lost; "abort": the server ends the transaction (rolls it back) and reports it. */
  kind: "transport" | "abort";
}

const ctl = { conns: [] as FakeConn[], failures: [] as Failure[], log: [] as string[] };

class FakeStmt {
  readonly reader: boolean;
  constructor(
    private readonly conn: FakeConn,
    private readonly sql: string,
  ) {
    this.reader = /^\s*(SELECT|PRAGMA|VALUES)/i.test(sql);
  }
  run(): { changes: number; lastInsertRowid: number } {
    this.conn.step("run", this.sql);
    return { changes: 1, lastInsertRowid: 1 };
  }
  get(): unknown {
    this.conn.step("get", this.sql);
    return { v: this.conn.id };
  }
  all(): unknown[] {
    this.conn.step("get", this.sql);
    return [{ v: this.conn.id }];
  }
  iterate(): IterableIterator<unknown> {
    return this.all()[Symbol.iterator]() as IterableIterator<unknown>;
  }
  raw(): this {
    return this;
  }
  columns(): never[] {
    return [];
  }
  safeIntegers(): this {
    return this;
  }
}

/** A server connection with a transaction flag and a savepoint stack, as SQLite keeps them. */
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
  savepoints: string[] = [];
  constructor(readonly path: string) {
    ctl.conns.push(this);
    this.id = ctl.conns.length;
  }
  private fail(op: Failure["op"], sql: string): void {
    if (this.closed) throw new Error(`fake: connection #${this.id} used after close`);
    const i = ctl.failures.findIndex((f) => f.op === op && (!f.sql || f.sql.test(sql)));
    if (i < 0) return;
    const [f] = ctl.failures.splice(i, 1);
    if (f.kind === "abort") {
      // The server rolled the transaction back before answering.
      this.inTransaction = false;
      this.savepoints = [];
      throw Object.assign(new Error(TIMEOUT), { code: "SQLITE_UNKNOWN" });
    }
    throw Object.assign(new Error(TRANSPORT), { code: "" });
  }
  step(op: "run" | "get", sql: string): void {
    this.fail(op, sql);
    ctl.log.push(`${op}#${this.id}${this.inTransaction ? "" : "(autocommit)"} ${sql}`);
  }
  prepare(sql: string): FakeStmt {
    if (this.closed) throw new Error(`fake: connection #${this.id} used after close`);
    return new FakeStmt(this, sql);
  }
  exec(sql: string): void {
    this.fail("exec", sql);
    const m = /^(BEGIN|COMMIT|ROLLBACK TO|ROLLBACK|SAVEPOINT|RELEASE)\b\s*(\w*)/i.exec(sql);
    const kw = m?.[1].toUpperCase();
    if (kw === "BEGIN") {
      if (this.inTransaction) throw new FakeConn.SqliteError("cannot start a transaction within a transaction", "SQLITE_ERROR");
      this.inTransaction = true;
    } else if (kw === "COMMIT" || kw === "ROLLBACK") {
      if (!this.inTransaction) throw new FakeConn.SqliteError(`cannot ${kw.toLowerCase()} - no transaction is active`, "SQLITE_ERROR");
      this.inTransaction = false;
      this.savepoints = [];
    } else if (kw === "SAVEPOINT") {
      this.savepoints.push(m![2]);
      this.inTransaction = true;
    } else if (kw === "ROLLBACK TO" || kw === "RELEASE") {
      const name = m![2];
      const at = this.savepoints.lastIndexOf(name);
      if (at < 0) throw new FakeConn.SqliteError(`no such savepoint: ${name}`, "SQLITE_ERROR");
      if (kw === "RELEASE") this.savepoints = this.savepoints.slice(0, at);
    }
    ctl.log.push(`exec#${this.id} ${sql}`);
  }
  close(): void {
    this.closed = true;
  }
  interrupt(): void {}
  defaultSafeIntegers(): void {}
}

function remote(): LibsqlCompatDatabase {
  return new LibsqlCompatDatabase(URL, { mode: "remote", authToken: "test-token-placeholder", idleReconnectMs: 60_000 });
}

/** The best-effort pattern of revalidateAfterWrite: a nested transaction whose failure the caller swallows. */
function bestEffort(db: LibsqlCompatDatabase, fn: () => void): void {
  try {
    db.transaction(fn).immediate();
  } catch {
    /* logged and ignored by the caller */
  }
}

beforeEach(() => {
  ctl.conns = [];
  ctl.failures = [];
  ctl.log = [];
  setLibsqlModuleForTests(FakeConn);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 3, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  setLibsqlModuleForTests(null);
});

describe("remote transactions that end early (libsql wrapper)", () => {
  it("classifies a server-side abort and the retryable failures", () => {
    expect(isRemoteTransactionAbort(new Error(TIMEOUT))).toBe(true);
    expect(isRemoteTransactionAbort(new Error("SQLite error: cannot commit - no transaction is active"))).toBe(true);
    expect(isRemoteTransactionAbort(new Error("no such savepoint: sdr_sp_9"))).toBe(true);
    // The formats libsql 0.9.30 (libsql-js 0.5.29) gives sqld's lock steal: a plain Error with a Debug-formatted message.
    expect(isRemoteTransactionAbort(new Error('Hrana(Api("SQLite error: cannot rollback - no transaction is active"))'))).toBe(true);
    expect(isRemoteTransactionAbort(new Error('Hrana(Api("SQLite error: cannot commit - no transaction is active"))'))).toBe(true);
    expect(isRemoteTransactionAbort(new Error('Hrana(Api("Transaction timed out"))'))).toBe(true);
    expect(isRemoteTransactionAbort(new Error('Hrana(StreamError(Error { message: "Transaction timed out", code: "TRANSACTION_TIMEOUT" }))'))).toBe(true);
    expect(isRemoteTransactionAbort(new Error("UNIQUE constraint failed: t.id"))).toBe(false);
    expect(isRetryableTransactionError(new Error(TRANSPORT))).toBe(true);
    expect(isRetryableTransactionError(new Error(TIMEOUT))).toBe(true);
    expect(isRetryableTransactionError(new RemoteTransactionLostError(new Error(TIMEOUT)))).toBe(true);
    expect(isRetryableTransactionError(Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }))).toBe(true);
    expect(isRetryableTransactionError(Object.assign(new Error("UNIQUE constraint failed: t.id"), { code: "SQLITE_CONSTRAINT_UNIQUE" }))).toBe(false);
    expect(isRetryableTransactionError(new TypeError("x is not a function"))).toBe(false);
  });

  it("a server abort inside a swallowed nested transaction fails the outer one: no autocommitted write, no COMMIT", () => {
    const db = remote();
    ctl.failures.push({ op: "get", sql: /review/, kind: "abort" });
    let err: unknown = null;
    try {
      db.transaction(() => {
        db.prepare("UPDATE briefs SET status = 'ready'").run();
        bestEffort(db, () => void db.prepare("SELECT review FROM facilities").get());
        db.prepare("UPDATE runs SET input_json = '{}'").run(); // must not run in autocommit
      }).immediate();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RemoteTransactionLostError);
    expect(String((err as Error).message)).toMatch(/Transaction timed-out/);
    expect(ctl.log.some((l) => l.includes("UPDATE runs"))).toBe(false);
    expect(ctl.log.some((l) => l.includes("COMMIT"))).toBe(false);
    // The connection is replaced before its next use, and works.
    expect(db.prepare("SELECT 1 AS v").get()).toEqual({ v: 2 });
    expect(db.inTransaction).toBe(false);
    expect(db.transaction(() => db.prepare("UPDATE t SET v = 1").run().changes).immediate()).toBe(1);
    expect(ctl.log.slice(-3)).toEqual(["exec#2 BEGIN IMMEDIATE", "run#2 UPDATE t SET v = 1", "exec#2 COMMIT"]);
  });

  it("a lost stream inside a swallowed nested transaction fails the outer one with the transport error kept", () => {
    const db = remote();
    ctl.failures.push({ op: "get", sql: /review/, kind: "transport" });
    let err: unknown = null;
    try {
      db.transaction(() => {
        db.prepare("UPDATE briefs SET status = 'ready'").run();
        bestEffort(db, () => void db.prepare("SELECT review FROM facilities").get());
        db.prepare("UPDATE runs SET input_json = '{}'").run();
      }).immediate();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RemoteTransactionLostError);
    expect(String((err as Error).message)).toMatch(/connection closed before message completed/);
    expect(isRetryableTransactionError(err)).toBe(true);
    expect(ctl.log.some((l) => l.includes("UPDATE runs"))).toBe(false);
    expect(ctl.log.some((l) => /ROLLBACK|COMMIT/.test(l))).toBe(false); // nothing sent on the dead stream
    expect(db.prepare("SELECT 1 AS v").get()).toEqual({ v: 2 });
  });

  it("a nested function that swallows the abort and returns normally cannot commit", () => {
    const db = remote();
    ctl.failures.push({ op: "run", sql: /inner/, kind: "abort" });
    expect(() =>
      db.transaction(() => {
        db.transaction(() => {
          try {
            db.prepare("UPDATE inner SET v = 1").run();
          } catch {
            /* swallowed */
          }
        }).immediate();
      }).immediate(),
    ).toThrow(RemoteTransactionLostError);
    expect(ctl.log.some((l) => l.includes("COMMIT") || l.includes("RELEASE"))).toBe(false);
  });

  it("an abort at COMMIT keeps the server's error (not a rollback error) and the next transaction starts fresh", () => {
    const db = remote();
    ctl.failures.push({ op: "exec", sql: /^COMMIT/, kind: "abort" });
    expect(() => db.transaction(() => db.prepare("UPDATE t SET v = 1").run()).immediate()).toThrow(/Transaction timed-out/);
    expect(db.transaction(() => db.prepare("UPDATE t SET v = 2").run().changes).immediate()).toBe(1);
    expect(ctl.log.slice(-3)).toEqual(["exec#2 BEGIN IMMEDIATE", "run#2 UPDATE t SET v = 2", "exec#2 COMMIT"]);
  });

  it("an ordinary error inside a nested transaction still rolls back only to its savepoint", () => {
    const db = remote();
    const out = db.transaction(() => {
      db.prepare("UPDATE a SET v = 1").run();
      bestEffort(db, () => {
        db.prepare("UPDATE b SET v = 1").run();
        throw new Error("rule failed");
      });
      db.prepare("UPDATE c SET v = 1").run();
      return "done";
    }).immediate();
    expect(out).toBe("done");
    const execs = ctl.log.filter((l) => l.startsWith("exec#"));
    expect(execs).toEqual([
      "exec#1 BEGIN IMMEDIATE",
      expect.stringMatching(/^exec#1 SAVEPOINT sdr_sp_\d+$/),
      expect.stringMatching(/^exec#1 ROLLBACK TO sdr_sp_\d+$/),
      expect.stringMatching(/^exec#1 RELEASE sdr_sp_\d+$/),
      "exec#1 COMMIT",
    ]);
    expect(ctl.log.some((l) => l.includes("(autocommit)"))).toBe(false);
  });
});
