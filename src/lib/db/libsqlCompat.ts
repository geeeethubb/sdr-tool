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

  constructor(
    database: LibsqlCompatDatabase,
    private readonly inner: NativeStatement,
    sql: string,
    private readonly expected: number,
    private readonly isReader: boolean,
  ) {
    this.database = database;
    this.source = sql;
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
    const values = this.values(args);
    this.database.count("executed");
    // libsql's run() steps a row-returning statement once and leaves it active; better-sqlite3 steps once and resets.
    if (this.isReader && this.database.mode === "local") return this.database.runOnce(this.inner, (fn) => this.guarded(values, fn), values);
    const r = this.guarded(values, () => this.inner.run(values));
    return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
  }

  get(...args: unknown[]): unknown {
    this.requireReader();
    const values = this.values(args);
    this.database.count("executed");
    return this.shape(this.guarded(values, () => this.inner.get(values)));
  }

  all(...args: unknown[]): unknown[] {
    this.requireReader();
    const values = this.values(args);
    this.database.count("executed");
    const rows = this.guarded(values, () => this.inner.all(values));
    if (rows.length && rows[0] && typeof rows[0] === "object" && "_metadata" in (rows[0] as object)) for (const r of rows) stripRow(r);
    if (!this.pluckMode) return rows;
    return rows.map((r) => this.shape(r));
  }

  /**
   * Like better-sqlite3, nothing runs until the first next(). libsql's iterator has no return(), so an iterator closed
   * before its last row (break / return / throw in a for...of) would leave the native statement active: settle it.
   */
  iterate(...args: unknown[]): IterableIterator<unknown> {
    this.requireReader();
    const values = this.values(args);
    this.database.count("executed");
    const self = this;
    function* rows(): IterableIterator<unknown> {
      let finished = false;
      try {
        const it = self.guarded(values, () => self.inner.iterate(values));
        for (;;) {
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

  raw(toggle?: boolean): this {
    this.rawMode = toggle ?? true;
    if (this.rawMode) this.pluckMode = false;
    this.inner.raw(this.rawMode);
    return this;
  }

  columns(): BetterSqlite3.ColumnDefinition[] {
    return this.inner.columns();
  }

  safeIntegers(toggle?: boolean): this {
    this.inner.safeIntegers(toggle ?? true);
    return this;
  }

  expand(): this {
    throw new TypeError("expand() is not supported by the libsql driver");
  }

  bind(): this {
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
  private readonly inner: NativeDatabase;
  private depth = 0;
  private savepointSeq = 0;
  private readonly counters: DbStats = { prepared: 0, executed: 0, exec: 0 };

  constructor(target: string, opts: LibsqlCompatOptions) {
    const Native = libsql();
    this.mode = opts.mode;
    if (opts.mode === "remote") {
      this.inner = new Native(target, { authToken: opts.authToken ?? "" });
      this.name = redactUrl(target);
      this.memory = false;
    } else {
      this.inner = opts.timeoutMs != null ? new Native(target, { timeout: opts.timeoutMs }) : new Native(target);
      this.name = target;
      this.memory = target === ":memory:" || target === "";
    }
  }

  get open(): boolean {
    return this.inner.open;
  }

  get inTransaction(): boolean {
    return this.inner.inTransaction;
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
    const shape = shapeOf(sql);
    if (shape.multiple) throw new RangeError("The supplied SQL string contains more than one statement");
    if (shape.named.length) throw new TypeError(`${NAMED_ERROR} (found ${shape.named.join(", ")})`);
    this.counters.prepared++;
    const inner = this.inner.prepare(sql);
    // Locally the native flag is exact (sqlite3_column_count); remotely it is unverified, so judge from the SQL text.
    const reader = this.mode === "remote" ? sqlIsReader(shape) : inner.reader;
    return new LibsqlCompatStatement(this, inner, sql, shape.positional, reader);
  }

  exec(sql: string): this {
    if (typeof sql !== "string") throw new TypeError("Expected first argument to be a string");
    this.counters.exec++;
    this.inner.exec(sql);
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
      if (!this.inner.open) return;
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

  pragma(source: string, options: BetterSqlite3.PragmaOptions = {}): unknown {
    if (typeof source !== "string") throw new TypeError("Expected first argument to be a string");
    if (options == null || typeof options !== "object") throw new TypeError("Expected second argument to be an options object");
    this.counters.prepared++;
    this.counters.executed++;
    // Like better-sqlite3, a pragma may return no rows (e.g. "foreign_keys = ON"): no reader check here.
    const rows = this.inner.prepare(`PRAGMA ${source}`).all([]) as Record<string, unknown>[];
    for (const r of rows) stripRow(r);
    if (!options.simple) return rows;
    const first = rows[0];
    return first ? first[Object.keys(first)[0]] : undefined;
  }

  /**
   * better-sqlite3 transaction semantics: BEGIN <mode> at the top level, SAVEPOINT when nested; ROLLBACK (or ROLLBACK TO
   * + RELEASE) only while a transaction is still open; a promise-returning function is rolled back and rejected.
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
    const nested = this.depth > 0 || this.inner.inTransaction;
    const sp = nested ? `sdr_sp_${++this.savepointSeq}` : "";
    this.exec(nested ? `SAVEPOINT ${sp}` : begin);
    this.depth++;
    try {
      const result = fn.apply(self, args);
      if (result && typeof (result as { then?: unknown }).then === "function") {
        throw new TypeError("Transaction function cannot return a promise");
      }
      this.exec(nested ? `RELEASE ${sp}` : "COMMIT");
      return result;
    } catch (e) {
      this.undo(nested, sp);
      throw e;
    } finally {
      this.depth--;
    }
  }

  private undo(nested: boolean, sp: string): void {
    if (this.inner.inTransaction) {
      if (nested) {
        this.exec(`ROLLBACK TO ${sp}`);
        this.exec(`RELEASE ${sp}`);
      } else this.exec("ROLLBACK");
      return;
    }
    // Remote: the native flag mirrors the server's autocommit state; if it ever lags, still try to end our own
    // transaction so the connection is not left inside it. An error here only means nothing was open.
    if (this.mode === "remote" && !nested) {
      try {
        this.exec("ROLLBACK");
      } catch {
        /* no transaction was open */
      }
    }
  }

  close(): this {
    this.inner.close();
    return this;
  }

  interrupt(): void {
    this.inner.interrupt();
  }

  defaultSafeIntegers(toggle?: boolean): this {
    this.inner.defaultSafeIntegers(toggle ?? true);
    return this;
  }

  backup(): never {
    throw new Error("backup() is not supported by the libsql driver");
  }

  serialize(): never {
    throw new Error("serialize() is not supported by the libsql driver");
  }

  function(): never {
    throw new Error("function() (user-defined SQL functions) is not supported by the libsql driver");
  }

  aggregate(): never {
    throw new Error("aggregate() is not supported by the libsql driver");
  }

  table(): never {
    throw new Error("table() is not supported by the libsql driver");
  }

  loadExtension(): never {
    throw new Error("loadExtension() is not supported by the libsql driver");
  }

  unsafeMode(): never {
    throw new Error("unsafeMode() is not supported by the libsql driver");
  }
}
