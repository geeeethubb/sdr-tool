/**
 * better-sqlite3-compatible wrapper over `libsql` 0.5.29 (its synchronous API), used when TURSO_DATABASE_URL is set
 * (remote mode, Turso) or SDR_DB_DRIVER=libsql (a local file; the test suite runs on it in the gate). The app's code
 * keeps its synchronous better-sqlite3 style; this class closes the gaps measured in docs/vercel/research-spike.md
 * (docs/vercel/DESIGN.md §1):
 *
 * 1. transaction(): better-sqlite3 semantics. The outermost call issues BEGIN [DEFERRED|IMMEDIATE|EXCLUSIVE]; a nested
 *    call uses a SAVEPOINT (libsql would send a second BEGIN and fail). A failing inner call rolls back only to its
 *    savepoint. A transaction function that returns a promise is rolled back and throws a TypeError.
 * 2. Positional binding only. Values are always handed to libsql as ONE array, so a lone `null` binds NULL (libsql
 *    treats any lone "object" as a named-parameter map) and nothing can reach the native code paths that panic and abort
 *    the process. A lone plain object (named parameters), a boolean, a Date, a Buffer / Uint8Array or any other object
 *    throws a TypeError; nothing is silently coerced. SQL with named parameters (@x, :x, $x, ?NNN) is refused at
 *    prepare(): in remote mode libsql 0.5.29 binds no named parameters at all and SQLite would run with NULLs.
 * 3. Wrong argument counts throw RangeError("Too few/many parameter values were provided") like better-sqlite3 (libsql
 *    silently binds NULL / ignores extras). More than one statement in prepare() throws RangeError too.
 * 4. get() / all() / iterate() on a statement that returns no data throw TypeError("This statement does not return
 *    data. Use run() instead"). get() rows lose libsql's `_metadata`; run() results lose `duration`.
 * 5. db.name is the file path as given (like better-sqlite3) or, remotely, the URL without credentials or query
 *    string (never the auth token). The app keys per-database state by it (server.ts, batch/runs.ts, batch/runner.ts).
 * 6. pragma(source, { simple }) returns rows or the first column of the first row, as better-sqlite3 does.
 * 7. No statement is left mid-execution (local mode). better-sqlite3 resets a statement after every step; libsql 0.5.29
 *    has no reset() and resets a statement only when it next runs. A statement that failed with SQLITE_BUSY* (SQLite
 *    keeps it active so the step can be retried), a run() of a statement that returns rows (libsql steps it once) and
 *    an iterate() closed early would keep the connection's read snapshot (or, for INSERT ... RETURNING, its write lock)
 *    after ROLLBACK, so every later write failed with SQLITE_BUSY_SNAPSHOT and reads were stale until restart. The
 *    wrapper puts such a statement back to rest at once (settle()); run() of a row-returning statement steps it once and
 *    resets it like better-sqlite3.
 * 8. A closed connection never reaches native code. libsql 0.5.29 panics and aborts the process when inTransaction or
 *    interrupt() is used after close(), and a statement prepared before close() still runs (and writes). The wrapper
 *    keeps its own open flag: prepare / exec / pragma / a transaction call / run / get / all / iterate / columns / bind
 *    throw better-sqlite3's TypeError("The database connection is not open"); inTransaction is false, close() rolls back
 *    a transaction left open and a second close() is a no-op, as in better-sqlite3. The checks run in better-sqlite3's
 *    order: argument types (and, for get / all / iterate / columns, "returns data") first, then the open flag, and only
 *    then the wrapper's own SQL checks (several statements, named parameters), so a closed connection reports the same
 *    error on both drivers.
 * 9. Remote mode survives a dropped connection. The app keeps one connection per process (getDb), and on Vercel a warm
 *    instance can sit idle for a minute or more between requests (the every-minute cron, a research run waiting on
 *    Claude). Its pooled HTTP connection or Hrana stream is then gone, and the next statement failed with
 *    `Hrana(Http("connection closed before message completed"))`. So, outside a transaction only: a connection idle for
 *    longer than `idleReconnectMs` (default REMOTE_IDLE_RECONNECT_MS) is replaced before its next use; a transport
 *    failure (isRemoteTransportError) of something that cannot change data (prepare, a SELECT / PRAGMA / VALUES /
 *    EXPLAIN read, a pragma, the BEGIN of a top-level transaction) is retried once on a fresh connection; any other
 *    transport failure (a write, anything inside a transaction) is thrown as is, never repeated, and the next statement
 *    starts on a fresh connection. Statements prepared before a reconnect re-prepare themselves on the new connection.
 *    The auth token lives only in the reopen closure, never on the instance.
 * 10. Remote mode never saves a partial transaction. A transaction whose stream was lost, or that the server ended
 *    (sqld rolls back a write transaction older than 5 s when another writer waits), is marked lost: every later
 *    statement in it throws RemoteTransactionLostError, even if an inner caller caught the first error, and it never
 *    commits. Rollback failures never replace the caller's error. isRetryableTransactionError() tells callers when a
 *    whole unit of work may simply be run again.
 *
 * The `libsql` module is loaded on first use only, so the default better-sqlite3 driver never loads its native binary.
 * Every connection counts its statements (stats()) so read paths can be costed for remote mode (~2 round trips per
 * statement: a describe at prepare and the execution).
 */
import type BetterSqlite3 from "better-sqlite3";

/* ------------------------------------------------------------------ */
/* Native libsql surface (only what this wrapper uses)                 */
/* ------------------------------------------------------------------ */

interface NativeRunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

interface NativeStatement {
  readonly reader: boolean;
  run(params: unknown[]): NativeRunResult;
  get(params: unknown[]): unknown;
  all(params: unknown[]): unknown[];
  iterate(params: unknown[]): IterableIterator<unknown>;
  raw(on?: boolean): unknown;
  columns(): BetterSqlite3.ColumnDefinition[];
  safeIntegers(on?: boolean): unknown;
}

interface NativeDatabase {
  readonly inTransaction: boolean;
  readonly open: boolean;
  prepare(sql: string): NativeStatement;
  exec(sql: string): void;
  close(): void;
  interrupt(): void;
  defaultSafeIntegers(on?: boolean): unknown;
}

interface NativeModule {
  new (path: string, opts?: { authToken?: string; timeout?: number }): NativeDatabase;
  SqliteError: new (message: string, code: string, rawCode?: number) => Error;
}

let nativeModule: NativeModule | null = null;

/** Test seam: replace the native module (a fake remote server); null restores the real one on next use. */
export function setLibsqlModuleForTests(mod: unknown): void {
  nativeModule = mod as NativeModule | null;
}

/**
 * Remote: how long a connection may sit idle before it is replaced on its next use (outside a transaction). Turso
 * expires an idle Hrana stream after about 10 seconds, and a paused Vercel instance can lose its TCP connection at any
 * time, so a connection unused for this long is not trusted.
 */
export const REMOTE_IDLE_RECONNECT_MS = 8000;

/**
 * Remote: a failure of the transport (the HTTP connection or the Hrana stream), as opposed to an error SQLite or the
 * server reported for the statement itself (constraint, syntax, auth): those are never retried.
 */
export function isRemoteTransportError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : String((e as { message?: unknown } | null)?.message ?? "");
  return /Hrana\((?:Http|Stream)\b|connection closed before message completed|error sending request|connection reset|broken pipe|tcp connect error|STREAM_EXPIRED|stream (?:has )?expired|expired due to inactivity|stream not found/i.test(
    msg,
  );
}

/**
 * Remote: the server ended the transaction this statement ran in (as opposed to an error about the statement). sqld
 * rolls back a write transaction older than its timeout (5 s) when another writer waits for the lock; the statements
 * after it then report the missing transaction or savepoint (docs/vercel/research-docs.md).
 */
export function isRemoteTransactionAbort(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : String((e as { message?: unknown } | null)?.message ?? "");
  return /TRANSACTION_TIMEOUT|transaction (?:has )?timed[- ]?out|no transaction is active|no such savepoint/i.test(msg);
}

/**
 * Thrown for a statement issued inside a transaction the server has already ended (a lost stream or a server-side
 * abort that an inner caller caught). Without it the statement would run in autocommit and save a partial write.
 */
export class RemoteTransactionLostError extends Error {
  constructor(readonly causeError: unknown) {
    const why = causeError instanceof Error ? causeError.message : String(causeError);
    super(`The database ended this transaction before it finished; nothing in it was saved (${why})`);
    this.name = "RemoteTransactionLostError";
  }
}

/**
 * A failure that may go away if the work runs again: a lost connection, a transaction the server ended (lock
 * timeout), or a busy database. Usually nothing was saved, but not always (a COMMIT whose reply was lost may have
 * committed), so callers retry only work that is safe to repeat as a whole and never promise the rep it was not saved.
 */
export function isRetryableTransactionError(e: unknown): boolean {
  if (e instanceof RemoteTransactionLostError || (e as { name?: unknown } | null)?.name === "RemoteTransactionLostError") return true;
  if (isRemoteTransportError(e) || isRemoteTransactionAbort(e)) return true;
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  return (typeof code === "string" && /^SQLITE_BUSY(_|$)/.test(code)) || (typeof message === "string" && /database is locked/i.test(message));
}

/** Statements whose execution cannot change data (safe to repeat after a transport failure). */
const PURE_READ_KEYWORDS = new Set(["SELECT", "PRAGMA", "VALUES", "EXPLAIN"]);

function libsql(): NativeModule {
  if (!nativeModule) {
    // Lazy: a plain require (bundlers and Next's output tracing see "libsql"; it is a built-in server external).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    nativeModule = require("libsql") as NativeModule;
  }
  return nativeModule;
}

/** libsql's own iterate() does not convert native errors; do it the way its run/get/all do. */
function convertError(e: unknown): unknown {
  const err = e as { libsqlError?: boolean; message?: string; code?: string; rawCode?: number } | null;
  if (err && err.libsqlError && typeof err.code === "string") return new (libsql().SqliteError)(String(err.message), err.code, err.rawCode);
  return e;
}

/**
 * Whether a failed step leaves the native statement active. SQLite halts a statement on every error except the
 * SQLITE_BUSY family (SQLITE_BUSY, _RECOVERY, _SNAPSHOT, _TIMEOUT): those keep it running so the step can be retried,
 * which keeps the connection's read snapshot alive until the statement is reset.
 */
export function leavesStatementActive(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const { rawCode, code } = e as { rawCode?: unknown; code?: unknown };
  if (typeof rawCode === "number") return (rawCode & 0xff) === 5;
  return typeof code === "string" && /^SQLITE_BUSY(_|$)/.test(code);
}

/** Transaction control: never re-executed by settle() (a COMMIT would commit). */
const TX_CONTROL = new Set(["BEGIN", "COMMIT", "END", "ROLLBACK", "SAVEPOINT", "RELEASE"]);

/* ------------------------------------------------------------------ */
/* SQL shape: parameters, statement count, first keyword               */
/* ------------------------------------------------------------------ */

export interface SqlShape {
  /** Number of bare `?` placeholders (the values a positional call must supply). */
  positional: number;
  /** Named or numbered parameters (`@x`, `:x`, `$x`, `?1`), in order of first appearance. */
  named: string[];
  /** A second statement follows the first `;`. */
  multiple: boolean;
  /** First keyword, upper-cased ("SELECT", "INSERT", "WITH", ...). */
  firstKeyword: string;
  /** A RETURNING keyword appears (the statement returns rows even though it writes). */
  returning: boolean;
}

const isSpace = (c: string) => c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f" || c === "\v";
const isIdentChar = (c: string | undefined) => !!c && (/[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) > 0x7f);

/**
 * Tokenize just enough SQL (SQLite rules) to count parameters outside string literals, quoted identifiers and comments.
 * Stops at the end of the first statement.
 */
export function analyzeSql(sql: string): SqlShape {
  const n = sql.length;
  let positional = 0;
  const named: string[] = [];
  let firstKeyword = "";
  let returning = false;
  let ended = false;
  let multiple = false;
  let i = 0;
  while (i < n) {
    const c = sql[i];
    if (isSpace(c)) {
      i++;
      continue;
    }
    if (c === "-" && sql[i + 1] === "-") {
      const j = sql.indexOf("\n", i + 2);
      i = j < 0 ? n : j + 1;
      continue;
    }
    if (c === "/" && sql[i + 1] === "*") {
      const j = sql.indexOf("*/", i + 2);
      i = j < 0 ? n : j + 2;
      continue;
    }
    if (ended) {
      if (c === ";") {
        i++;
        continue;
      }
      multiple = true;
      break;
    }
    if (c === "'" || c === '"' || c === "`") {
      // Quoted: a doubled quote is an escaped quote.
      let j = i + 1;
      while (j < n) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      i = j + 1;
      continue;
    }
    if (c === "[") {
      const j = sql.indexOf("]", i + 1);
      i = j < 0 ? n : j + 1;
      continue;
    }
    if (c === ";") {
      ended = true;
      i++;
      continue;
    }
    if (c === "?") {
      let j = i + 1;
      while (j < n && sql[j] >= "0" && sql[j] <= "9") j++;
      if (j > i + 1) {
        const name = sql.slice(i, j);
        if (!named.includes(name)) named.push(name);
      } else positional++;
      i = j;
      continue;
    }
    if ((c === ":" || c === "@" || c === "$") && isIdentChar(sql[i + 1])) {
      let j = i + 1;
      while (j < n && isIdentChar(sql[j])) j++;
      const name = sql.slice(i, j);
      if (!named.includes(name)) named.push(name);
      i = j;
      continue;
    }
    if (isIdentChar(c)) {
      let j = i + 1;
      while (j < n && isIdentChar(sql[j])) j++;
      const word = sql.slice(i, j).toUpperCase();
      if (!firstKeyword) firstKeyword = word;
      else if (word === "RETURNING") returning = true;
      i = j;
      continue;
    }
    i++;
  }
  return { positional, named, multiple, firstKeyword, returning };
}

const WRITE_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "REPLACE",
  "CREATE",
  "DROP",
  "ALTER",
  "BEGIN",
  "COMMIT",
  "END",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
  "VACUUM",
  "REINDEX",
  "ANALYZE",
  "ATTACH",
  "DETACH",
]);

/**
 * Whether a statement returns data, judged from its text (remote mode, where the native flag is unverified). Lenient:
 * only a statement that clearly writes and has no RETURNING counts as a non-reader; SELECT / WITH / PRAGMA / VALUES /
 * EXPLAIN count as readers.
 */
export function sqlIsReader(shape: SqlShape): boolean {
  return !(WRITE_KEYWORDS.has(shape.firstKeyword) && !shape.returning);
}

const shapeCache = new Map<string, SqlShape>();
const SHAPE_CACHE_MAX = 4000;

function shapeOf(sql: string): SqlShape {
  let s = shapeCache.get(sql);
  if (!s) {
    s = analyzeSql(sql);
    if (shapeCache.size >= SHAPE_CACHE_MAX) shapeCache.clear();
    shapeCache.set(sql, s);
  }
  return s;
}

/* ------------------------------------------------------------------ */
/* Binding                                                             */
/* ------------------------------------------------------------------ */

export const BIND_ERROR = "SQLite3 can only bind numbers, strings, bigints, buffers, and null";
export const NAMED_ERROR =
  "Named parameters are not supported by the libsql driver: use positional ? placeholders and pass the values in order";
export const BINARY_ERROR = "The libsql driver does not bind binary values (Buffer / Uint8Array): pass a string or a number";
export const NOT_READER_ERROR = "This statement does not return data. Use run() instead";
/** better-sqlite3's message (a TypeError) for any use of a closed connection. */
export const NOT_OPEN_ERROR = "The database connection is not open";

function isPlainObject(v: unknown): boolean {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function checkValue(v: unknown): unknown {
  if (v === null || v === undefined) return null; // better-sqlite3 binds undefined as NULL
  const t = typeof v;
  if (t === "number" || t === "string" || t === "bigint") return v;
  if (isPlainObject(v)) throw new TypeError(NAMED_ERROR);
  if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) throw new TypeError(BINARY_ERROR);
  throw new TypeError(BIND_ERROR); // boolean, Date, symbol, function, nested array, class instance
}

/** better-sqlite3 argument rules (top-level arrays are spread), positional only, every value checked. */
export function bindValues(args: unknown[]): unknown[] {
  if (args.length === 1 && isPlainObject(args[0])) throw new TypeError(NAMED_ERROR);
  const out: unknown[] = [];
  for (const a of args) {
    if (Array.isArray(a)) for (const v of a) out.push(checkValue(v));
    else out.push(checkValue(a));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Statement                                                           */
/* ------------------------------------------------------------------ */

export interface DbStats {
  /** prepare() calls (remote: one describe round trip each) and pragma() calls. */
  prepared: number;
  /** Statement executions: run / get / all / iterate (remote: one round trip each). */
  executed: number;
  /** exec() calls, including BEGIN / COMMIT / SAVEPOINT / RELEASE / ROLLBACK issued by transaction(). */
  exec: number;
}

function stripRow(row: unknown): unknown {
  if (row && typeof row === "object" && !Array.isArray(row) && "_metadata" in row) delete (row as Record<string, unknown>)._metadata;
  return row;
}

export class LibsqlCompatStatement {
  readonly source: string;
  readonly database: LibsqlCompatDatabase;
  readonly readonly = false;
  readonly busy = false;
  private pluckMode = false;
  private rawMode = false;
  /** Last value passed to safeIntegers() (re-applied when the statement re-prepares on a new connection). */
  private safeInts: boolean | undefined;
  /** Remote: a failed execution may be repeated on a fresh connection (it cannot change data). */
  private readonly repeatable: boolean;

  constructor(
    database: LibsqlCompatDatabase,
    private inner: NativeStatement,
    sql: string,
    private readonly expected: number,
    private readonly isReader: boolean,
    /** The connection generation `inner` was prepared on (remote reconnects bump it). */
    private gen: number,
  ) {
    this.database = database;
    this.source = sql;
    const shape = shapeOf(sql);
    this.repeatable = PURE_READ_KEYWORDS.has(shape.firstKeyword) && !shape.returning;
  }

  /** The native statement on the current connection: re-prepared (with its modes) after a remote reconnect. */
  private native(): NativeStatement {
    const db = this.database;
    if (this.gen !== db.generation) {
      // Preparing changes nothing, so it may be retried on a fresh connection even for a statement that writes.
      const inner = db.withRetry(() => db.nativePrepare(this.source), true);
      if (this.rawMode) inner.raw(true);
      if (this.safeInts !== undefined) inner.safeIntegers(this.safeInts);
      this.inner = inner;
      this.gen = db.generation;
    }
    return this.inner;
  }

  /** One execution with the remote rules (fresh connection after idle; one retry when it cannot change data). */
  private execute<T>(values: unknown[], repeatable: boolean, fn: (inner: NativeStatement) => T): T {
    const db = this.database;
    db.freshen();
    return db.withRetry(() => this.guarded(values, () => fn(this.native())), repeatable);
  }

  get reader(): boolean {
    return this.isReader;
  }

  private values(args: unknown[]): unknown[] {
    const values = bindValues(args);
    if (values.length < this.expected) throw new RangeError("Too few parameter values were provided");
    if (values.length > this.expected) throw new RangeError("Too many parameter values were provided");
    return values;
  }

  private requireReader(): void {
    if (!this.isReader) throw new TypeError(NOT_READER_ERROR);
  }

  private shape(row: unknown): unknown {
    stripRow(row);
    if (!this.pluckMode || row == null || typeof row !== "object") return row;
    if (Array.isArray(row)) return row[0];
    return (row as Record<string, unknown>)[Object.keys(row)[0]];
  }

  /**
   * One native execution. If it fails in a way that leaves the native statement active (SQLITE_BUSY*), put the
   * statement back to rest before the error reaches the caller, so a ROLLBACK can end the read snapshot.
   */
  private guarded<T>(values: unknown[], exec: () => T): T {
    try {
      return exec();
    } catch (e) {
      const err = convertError(e);
      if (leavesStatementActive(err)) this.database.settle(this.inner, this.source, values, this.isReader);
      throw err;
    }
  }

  run(...args: unknown[]): BetterSqlite3.RunResult {
    this.database.assertOpen();
    const values = this.values(args);
    this.database.count("executed");
    // libsql's run() steps a row-returning statement once and leaves it active; better-sqlite3 steps once and resets.
    if (this.isReader && this.database.mode === "local") return this.database.runOnce(this.inner, (fn) => this.guarded(values, fn), values);
    const r = this.execute(values, this.repeatable, (inner) => inner.run(values));
    return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
  }

  // get / all / iterate / columns: the returns-data check comes before the open check, as in better-sqlite3
  // (STATEMENT_START); it reads only the wrapper's own flag, so nothing reaches native code either way.
  get(...args: unknown[]): unknown {
    this.requireReader();
    this.database.assertOpen();
    const values = this.values(args);
    this.database.count("executed");
    return this.shape(this.execute(values, this.repeatable, (inner) => inner.get(values)));
  }

  all(...args: unknown[]): unknown[] {
    this.requireReader();
    this.database.assertOpen();
    const values = this.values(args);
    this.database.count("executed");
    const rows = this.execute(values, this.repeatable, (inner) => inner.all(values));
    if (rows.length && rows[0] && typeof rows[0] === "object" && "_metadata" in (rows[0] as object)) for (const r of rows) stripRow(r);
    if (!this.pluckMode) return rows;
    return rows.map((r) => this.shape(r));
  }

  /**
   * Like better-sqlite3, nothing runs until the first next(). libsql's iterator has no return(), so an iterator closed
   * before its last row (break / return / throw in a for...of) would leave the native statement active: settle it.
   * A connection closed between two rows throws instead of stepping the native iterator.
   */
  iterate(...args: unknown[]): IterableIterator<unknown> {
    this.requireReader();
    this.database.assertOpen();
    const values = this.values(args);
    this.database.count("executed");
    const self = this;
    function* rows(): IterableIterator<unknown> {
      let finished = false;
      try {
        self.database.assertOpen();
        // Rows stream from one native iterator, so only its start follows the remote rules (fresh connection, retry).
        const it = self.execute(values, self.repeatable, (inner) => inner.iterate(values));
        for (;;) {
          self.database.assertOpen();
          const next = self.guarded(values, () => it.next());
          if (next.done) break;
          yield self.shape(next.value);
        }
        finished = true;
      } catch (e) {
        finished = true; // guarded() already settled the statement if the error left it active
        throw e;
      } finally {
        if (!finished) self.database.settle(self.inner, self.source, values, self.isReader);
      }
    }
    return rows();
  }

  pluck(toggle?: boolean): this {
    this.pluckMode = toggle ?? true;
    if (this.pluckMode) this.rawMode = false;
    return this;
  }

  /** Like better-sqlite3, allowed on a closed connection (nothing reaches the native statement then). */
  raw(toggle?: boolean): this {
    this.rawMode = toggle ?? true;
    if (this.rawMode) this.pluckMode = false;
    if (this.database.open) this.inner.raw(this.rawMode);
    return this;
  }

  columns(): BetterSqlite3.ColumnDefinition[] {
    if (!this.isReader) throw new TypeError("The columns() method is only for statements that return data");
    this.database.assertOpen();
    this.database.freshen();
    return this.database.withRetry(() => this.native().columns(), true);
  }

  /** Like better-sqlite3, allowed on a closed connection (nothing reaches the native statement then). */
  safeIntegers(toggle?: boolean): this {
    this.safeInts = toggle ?? true;
    if (this.database.open) this.inner.safeIntegers(this.safeInts);
    return this;
  }

  expand(): this {
    throw new TypeError("expand() is not supported by the libsql driver");
  }

  bind(): this {
    this.database.assertOpen();
    throw new TypeError("bind() is not supported by the libsql driver: pass the values to run/get/all");
  }
}

/* ------------------------------------------------------------------ */
/* Database                                                            */
/* ------------------------------------------------------------------ */

export interface LibsqlCompatOptions {
  /** "remote": a libsql:// / https:// URL (Turso). "local": a file path or ":memory:". */
  mode: "local" | "remote";
  /** Remote only. Never stored on the instance. */
  authToken?: string;
  /** Local only: busy timeout in milliseconds (libsql's `timeout` option). */
  timeoutMs?: number;
  /** Remote only: replace a connection idle this long before its next use (default REMOTE_IDLE_RECONNECT_MS). */
  idleReconnectMs?: number;
}

/** A remote URL without user info, query string (e.g. ?authToken=) or fragment. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    const pathname = u.pathname === "/" ? "" : u.pathname;
    return `${u.protocol}//${u.host}${pathname}`;
  } catch {
    return "libsql:remote";
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TxFn = (...args: any[]) => unknown;

export class LibsqlCompatDatabase {
  readonly name: string;
  readonly memory: boolean;
  readonly readonly = false;
  readonly mode: "local" | "remote";
  private inner: NativeDatabase;
  private depth = 0;
  private savepointSeq = 0;
  /** Cleared by close(); checked before every native call (libsql panics on some calls once closed). */
  private isOpen = true;
  private readonly counters: DbStats = { prepared: 0, executed: 0, exec: 0 };
  /** Remote: opens a fresh native connection (the auth token lives only in this closure). Null locally. */
  private readonly reopen: (() => NativeDatabase) | null;
  /** Remote: bumped on every reconnect; statements re-prepare when theirs is older. */
  private gen = 0;
  private lastActive = Date.now();
  /** Remote: a transport failure left the connection unusable; replace it before the next use outside a transaction. */
  private stale = false;
  /**
   * Remote: the open transaction is gone (its stream was lost, or the server ended it) although an inner caller may
   * have caught the error. Every later statement in it throws RemoteTransactionLostError and it never commits.
   * Cleared when the outermost transaction call returns.
   */
  private txLost: unknown = null;
  private readonly idleMs: number;
  private reconnectCount = 0;
  /** Last value passed to defaultSafeIntegers() (re-applied to a new connection). */
  private defaultSafe: boolean | undefined;

  constructor(target: string, opts: LibsqlCompatOptions) {
    const Native = libsql();
    this.mode = opts.mode;
    this.idleMs = opts.idleReconnectMs ?? REMOTE_IDLE_RECONNECT_MS;
    if (opts.mode === "remote") {
      const token = opts.authToken ?? "";
      this.reopen = () => new Native(target, { authToken: token });
      this.inner = this.reopen();
      this.name = redactUrl(target);
      this.memory = false;
    } else {
      this.reopen = null;
      this.inner = opts.timeoutMs != null ? new Native(target, { timeout: opts.timeoutMs }) : new Native(target);
      this.name = target;
      this.memory = target === ":memory:" || target === "";
    }
  }

  /** @internal The connection generation (remote reconnects bump it). */
  get generation(): number {
    return this.gen;
  }

  /** Remote connections replaced so far (idle or after a transport failure). */
  get reconnects(): number {
    return this.reconnectCount;
  }

  /** @internal Prepare on the current native connection (no checks, no counting). */
  nativePrepare(sql: string): NativeStatement {
    return this.inner.prepare(sql);
  }

  /** Whether a transaction is open, without touching a connection the wrapper has closed. */
  private inTx(): boolean {
    return this.depth > 0 || (this.isOpen && this.inner.inTransaction);
  }

  /**
   * @internal Remote, outside a transaction: replace a connection that has been idle longer than idleReconnectMs or
   * that a transport failure left unusable. Never inside a transaction (its state lives on that connection).
   */
  freshen(): void {
    if (this.mode !== "remote" || !this.isOpen) return;
    if (this.depth > 0) {
      // Never reconnect inside a transaction; and never let a statement run after the transaction is gone (it would
      // autocommit on its own and leave a partial write behind).
      if (this.txLost) throw new RemoteTransactionLostError(this.txLost);
      return;
    }
    // A broken connection is replaced on the wrapper's own depth alone: after a lost stream the native flag can still
    // say "in a transaction" although the server has ended it, and trusting it would keep the dead connection forever.
    if (this.stale) this.reconnect();
    else if (Date.now() - this.lastActive > this.idleMs && !this.inner.inTransaction) this.reconnect();
  }

  private reconnect(): void {
    const old = this.inner;
    this.inner = this.reopen!();
    if (this.defaultSafe !== undefined) this.inner.defaultSafeIntegers(this.defaultSafe);
    this.gen++;
    this.reconnectCount++;
    this.stale = false;
    this.lastActive = Date.now();
    try {
      old.close();
    } catch {
      /* the old connection is already gone */
    }
  }

  /**
   * @internal Run one native operation. Remote: on a transport failure, `repeatable` work outside a transaction is
   * retried once on a fresh connection; anything else is thrown unchanged and the next use gets a fresh connection.
   */
  withRetry<T>(op: () => T, repeatable: boolean): T {
    if (this.mode !== "remote") return op();
    try {
      const r = op();
      this.lastActive = Date.now();
      return r;
    } catch (e) {
      if (!isRemoteTransportError(e)) {
        // The server ended the transaction (lock timeout): nothing more may run in it, even if a caller catches this.
        if (this.depth > 0 && isRemoteTransactionAbort(e)) this.txLost ??= e;
        throw e;
      }
      if (!repeatable || !this.isOpen || this.inTx()) {
        this.stale = true;
        // The server discards a transaction whose stream is lost.
        if (this.depth > 0) this.txLost ??= e;
        throw e;
      }
      this.reconnect();
      const r = op();
      this.lastActive = Date.now();
      return r;
    }
  }

  get open(): boolean {
    return this.isOpen;
  }

  /** False on a closed connection, as in better-sqlite3 (libsql 0.5.29 panics and aborts the process instead). */
  get inTransaction(): boolean {
    return this.isOpen && this.inner.inTransaction;
  }

  /** @internal Throw better-sqlite3's catchable TypeError before anything reaches a closed native connection. */
  assertOpen(): void {
    if (!this.isOpen) throw new TypeError(NOT_OPEN_ERROR);
  }

  /** @internal statement counter (see stats()). */
  count(k: keyof DbStats): void {
    this.counters[k]++;
  }

  /** Statement counts since the connection opened or the last resetStats(). */
  stats(): DbStats {
    return { ...this.counters };
  }

  resetStats(): void {
    this.counters.prepared = 0;
    this.counters.executed = 0;
    this.counters.exec = 0;
  }

  prepare(sql: string): LibsqlCompatStatement {
    if (typeof sql !== "string") throw new TypeError("Expected first argument to be a string");
    this.assertOpen(); // before the SQL checks below: better-sqlite3 reports a closed connection first, whatever the SQL
    const shape = shapeOf(sql);
    if (shape.multiple) throw new RangeError("The supplied SQL string contains more than one statement");
    if (shape.named.length) throw new TypeError(`${NAMED_ERROR} (found ${shape.named.join(", ")})`);
    this.counters.prepared++;
    this.freshen();
    // Preparing changes nothing (remote: a describe round trip), so a transport failure is retried on a fresh connection.
    const inner = this.withRetry(() => this.inner.prepare(sql), true);
    // Locally the native flag is exact (sqlite3_column_count); remotely it is unverified, so judge from the SQL text.
    const reader = this.mode === "remote" ? sqlIsReader(shape) : inner.reader;
    return new LibsqlCompatStatement(this, inner, sql, shape.positional, reader, this.gen);
  }

  exec(sql: string): this {
    if (typeof sql !== "string") throw new TypeError("Expected first argument to be a string");
    this.assertOpen();
    this.counters.exec++;
    this.freshen();
    // Only a BEGIN outside any transaction is safe to repeat (it changes nothing until something runs inside it).
    const repeatable = shapeOf(sql).firstKeyword === "BEGIN" && !this.inTx();
    this.withRetry(() => this.inner.exec(sql), repeatable);
    return this;
  }

  /**
   * @internal Put a native statement that was left mid-execution back to rest without repeating what it does (local
   * mode). libsql 0.5.29 has no Statement.reset() and resets a statement only at the start of its next execution, so
   * execute it once more with the connection in query_only mode: a statement that writes stops with SQLITE_READONLY at
   * its first instruction (before any lock or change), and a plain read just reads one row; both leave it reset. Without
   * this the statement keeps the connection's read snapshot after ROLLBACK: every later write on the connection fails
   * at once with SQLITE_BUSY_SNAPSHOT and its reads are stale, until the process restarts (better-sqlite3 resets
   * statements itself). Never throws: the caller's own error is what matters.
   */
  settle(inner: NativeStatement, sql: string, values: unknown[], reader: boolean): void {
    if (this.mode !== "local" || TX_CONTROL.has(shapeOf(sql).firstKeyword)) return;
    try {
      if (!this.isOpen) return;
      this.counters.prepared++;
      this.counters.executed += 2;
      const wasQueryOnly = Number((this.inner.prepare("PRAGMA query_only").get([]) as Record<string, unknown> | undefined)?.query_only) === 1;
      if (!wasQueryOnly) {
        this.counters.exec += 2;
        this.inner.exec("PRAGMA query_only = ON");
      }
      try {
        if (reader) inner.get(values);
        else inner.run(values);
      } catch {
        /* SQLITE_READONLY: the statement stopped before doing anything */
      } finally {
        if (!wasQueryOnly) this.inner.exec("PRAGMA query_only = OFF");
      }
    } catch {
      /* the connection is unusable anyway; the caller rethrows its own error */
    }
  }

  /**
   * @internal run() of a statement that returns rows (SELECT, INSERT ... RETURNING), local mode: step it once and reset
   * it, with better-sqlite3's result (changes only when the statement changed rows; the connection's last rowid).
   * libsql's get() is exactly "step once, reset" (an INSERT ... RETURNING does all its writes on the first step).
   */
  runOnce(inner: NativeStatement, guard: <T>(fn: () => T) => T, values: unknown[]): BetterSqlite3.RunResult {
    const totalChanges = () => Number((this.inner.prepare("SELECT total_changes() AS t").get([]) as { t: number }).t);
    this.counters.prepared += 2;
    this.counters.executed += 2;
    const before = totalChanges();
    guard(() => inner.get(values));
    const after = this.inner.prepare("SELECT total_changes() AS t, changes() AS c, last_insert_rowid() AS r").get([]) as {
      t: number;
      c: number;
      r: number | bigint;
    };
    return { changes: Number(after.t) === before ? 0 : Number(after.c), lastInsertRowid: after.r };
  }

  /** Argument checks as in better-sqlite3 (null options are {}; "simple" must be a boolean), then the open check. */
  pragma(source: string, options?: BetterSqlite3.PragmaOptions | null): unknown {
    if (options == null) options = {};
    if (typeof source !== "string") throw new TypeError("Expected first argument to be a string");
    if (typeof options !== "object") throw new TypeError("Expected second argument to be an options object");
    if ("simple" in options && typeof options.simple !== "boolean") throw new TypeError(`Expected the "simple" option to be a boolean`);
    this.assertOpen();
    this.counters.prepared++;
    this.counters.executed++;
    this.freshen();
    // Like better-sqlite3, a pragma may return no rows (e.g. "foreign_keys = ON"): no reader check here. Repeating a
    // pragma gives the same result, so a transport failure is retried on a fresh connection.
    const rows = this.withRetry(() => this.inner.prepare(`PRAGMA ${source}`).all([]), true) as Record<string, unknown>[];
    for (const r of rows) stripRow(r);
    if (!options.simple) return rows;
    const first = rows[0];
    return first ? first[Object.keys(first)[0]] : undefined;
  }

  /**
   * better-sqlite3 transaction semantics: BEGIN <mode> at the top level, SAVEPOINT when nested whatever the variant
   * (.immediate() / .exclusive() inside a transaction is a savepoint, as in better-sqlite3); ROLLBACK (or ROLLBACK TO +
   * RELEASE) only while a transaction is still open; a promise-returning function is rolled back and rejected. Calling
   * it on a closed connection throws the not-open TypeError (creating it does not, like better-sqlite3 once a
   * transaction has been made on the connection).
   */
  transaction<F extends TxFn>(fn: F): BetterSqlite3.Transaction<F> {
    if (typeof fn !== "function") throw new TypeError("Expected first argument to be a function");
    const db = this;
    const variant = (begin: string) =>
      function (this: unknown, ...args: unknown[]): unknown {
        return db.runTransaction(begin, fn as unknown as (...a: unknown[]) => unknown, this, args);
      };
    const def = variant("BEGIN");
    const props: PropertyDescriptorMap = {
      default: { value: def },
      deferred: { value: variant("BEGIN DEFERRED") },
      immediate: { value: variant("BEGIN IMMEDIATE") },
      exclusive: { value: variant("BEGIN EXCLUSIVE") },
      database: { value: this, enumerable: true },
    };
    for (const k of ["default", "deferred", "immediate", "exclusive"]) Object.defineProperties(props[k].value, props);
    return def as unknown as BetterSqlite3.Transaction<F>;
  }

  private runTransaction(begin: string, fn: (...a: unknown[]) => unknown, self: unknown, args: unknown[]): unknown {
    this.assertOpen();
    // Remote: replace an idle or broken connection first, so a native flag stuck after a lost stream cannot turn this
    // top-level transaction into a SAVEPOINT.
    this.freshen();
    const nested = this.depth > 0 || this.inner.inTransaction;
    const sp = nested ? `sdr_sp_${++this.savepointSeq}` : "";
    this.exec(nested ? `SAVEPOINT ${sp}` : begin);
    this.depth++;
    try {
      const result = fn.apply(self, args);
      if (result && typeof (result as { then?: unknown }).then === "function") {
        throw new TypeError("Transaction function cannot return a promise");
      }
      // Remote: the function caught an error that ended the transaction on the server. Committing now would commit
      // nothing (or only the statements that ran in autocommit after it): fail instead.
      if (this.txLost) throw new RemoteTransactionLostError(this.txLost);
      this.exec(nested ? `RELEASE ${sp}` : "COMMIT");
      return result;
    } catch (e) {
      this.undo(nested, sp);
      throw e;
    } finally {
      this.depth--;
      if (this.depth === 0) this.txLost = null;
    }
  }

  private undo(nested: boolean, sp: string): void {
    // Closed inside the transaction function: nothing to undo here (closing ended the transaction), and the native
    // connection must not be touched.
    if (!this.isOpen) return;
    if (this.mode === "remote") {
      this.undoRemote(nested, sp);
      return;
    }
    if (this.inner.inTransaction) {
      if (nested) {
        this.exec(`ROLLBACK TO ${sp}`);
        this.exec(`RELEASE ${sp}`);
      } else this.exec("ROLLBACK");
      return;
    }
  }

  /**
   * Remote rollback. Never replaces the caller's error: a failed ROLLBACK TO / ROLLBACK only tells us the server has
   * already ended the transaction (lock timeout) or the stream is gone.
   * - Transport gone (stale): the server discards a transaction whose stream is lost; rolling back would only fail
   *   again. The next use outside a transaction reconnects.
   * - Nested: roll back to the savepoint. If that fails, the whole transaction is gone: mark it lost so the outer
   *   level fails too instead of carrying on in autocommit.
   * - Top level: ROLLBACK; when the transaction was lost or the ROLLBACK fails, replace the connection before its next
   *   use, because the native "in a transaction" flag may lag behind the server after a failed request.
   */
  private undoRemote(nested: boolean, sp: string): void {
    if (this.stale) return;
    const raw = (sql: string) => {
      this.counters.exec++;
      this.inner.exec(sql);
    };
    if (nested) {
      if (this.txLost) return;
      try {
        raw(`ROLLBACK TO ${sp}`);
        raw(`RELEASE ${sp}`);
      } catch (e) {
        this.txLost = e;
      }
      return;
    }
    try {
      raw("ROLLBACK");
    } catch {
      this.stale = true; // nothing was open on the server, or the stream is gone
      return;
    }
    if (this.txLost) this.stale = true;
  }

  /**
   * Closing twice is a no-op, as in better-sqlite3. A transaction still open is rolled back first, as sqlite3_close()
   * does for better-sqlite3: libsql's native statements keep the connection (and so its write lock) alive after
   * close() until they are garbage-collected.
   */
  close(): this {
    if (!this.isOpen) return this;
    try {
      if (this.inner.inTransaction) this.inner.exec("ROLLBACK");
    } catch {
      /* nothing left to roll back */
    }
    this.isOpen = false; // before the native close: whatever happens there, nothing reaches the connection again
    this.inner.close();
    return this;
  }

  /** Not in better-sqlite3; on a closed connection it throws the not-open TypeError (libsql would panic). */
  interrupt(): void {
    this.assertOpen();
    this.inner.interrupt();
  }

  /** Like better-sqlite3, allowed on a closed connection (nothing reaches the native connection then). */
  defaultSafeIntegers(toggle?: boolean): this {
    this.defaultSafe = toggle ?? true;
    if (this.isOpen) this.inner.defaultSafeIntegers(this.defaultSafe);
    return this;
  }

  backup(): never {
    this.assertOpen();
    throw new Error("backup() is not supported by the libsql driver");
  }

  serialize(): never {
    this.assertOpen();
    throw new Error("serialize() is not supported by the libsql driver");
  }

  function(): never {
    this.assertOpen();
    throw new Error("function() (user-defined SQL functions) is not supported by the libsql driver");
  }

  aggregate(): never {
    this.assertOpen();
    throw new Error("aggregate() is not supported by the libsql driver");
  }

  table(): never {
    this.assertOpen();
    throw new Error("table() is not supported by the libsql driver");
  }

  loadExtension(): never {
    this.assertOpen();
    throw new Error("loadExtension() is not supported by the libsql driver");
  }

  unsafeMode(): never {
    this.assertOpen();
    throw new Error("unsafeMode() is not supported by the libsql driver");
  }
}
