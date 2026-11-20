/**
 * Thin better-sqlite3-compatibility layer over libsql 0.5.29, closing the gaps the spike measured
 * (out/probe-api.md, out/vitest-libsql-classified.json). NOT production code — it shows how much of the gap is
 * mechanical. Alias "better-sqlite3" to this file (SPIKE_DRIVER=libsql-compat) to run the repo against it.
 *
 *  1. transaction(): nested calls use SAVEPOINTs (better-sqlite3 semantics) instead of a second BEGIN, and
 *     ROLLBACK only when a transaction is still open.
 *  2. A single positional argument that is null / undefined / Buffer is bound positionally (libsql treats any single
 *     "object" as a named-parameter map: null -> TypeError "failed to downcast any to object"; Buffer -> Rust panic).
 *  3. Values libsql cannot bind (boolean, Date, typed arrays, plain objects in positional slots) throw the same
 *     TypeError better-sqlite3 throws instead of a Rust panic that aborts the whole process.
 *  4. get() rows lose libsql's enumerable `_metadata` key; run() results lose `duration`; pluck() is honoured by get().
 *  5. db.name is the resolved file path (libsql sets ""), which the repo uses as a per-database key.
 *  6. pragma(x, { simple: true }) returns the scalar.
 */
"use strict";
const path = require("node:path");
const Libsql = require("libsql");

const BIND_ERR = "SQLite3 can only bind numbers, strings, bigints, buffers, and null";
function checkValue(v) {
  if (v === null || v === undefined) return;
  const t = typeof v;
  if (t === "number" || t === "string" || t === "bigint") return;
  if (Buffer.isBuffer(v)) return;
  throw new TypeError(BIND_ERR);
}
function isNamedMap(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v) && !(v instanceof Date) && !ArrayBuffer.isView(v) && Object.getPrototypeOf(v) === Object.prototype;
}
/** Normalise better-sqlite3 style bind arguments to what libsql handles safely. */
function normalize(args) {
  if (args.length === 1 && isNamedMap(args[0])) {
    for (const v of Object.values(args[0])) checkValue(v);
    return [args[0]];
  }
  const flat = args.flat();
  for (const v of flat) {
    if (isNamedMap(v)) throw new RangeError("Too few parameter values were provided");
    checkValue(v);
  }
  return [flat]; // always an array -> positional binding in libsql
}
function stripRow(row) {
  if (row && typeof row === "object" && "_metadata" in row) delete row._metadata;
  return row;
}

class Statement {
  constructor(inner) {
    this.inner = inner;
    this.pluckMode = false;
  }
  get reader() {
    return this.inner.reader;
  }
  pluck(on) {
    this.pluckMode = on ?? true;
    this.inner.pluck(this.pluckMode);
    return this;
  }
  raw(on) {
    this.inner.raw(on);
    return this;
  }
  safeIntegers(on) {
    this.inner.safeIntegers(on);
    return this;
  }
  columns() {
    return this.inner.columns();
  }
  run(...args) {
    const r = this.inner.run(...normalize(args));
    return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
  }
  get(...args) {
    const row = stripRow(this.inner.get(...normalize(args)));
    if (this.pluckMode && row && typeof row === "object" && !Array.isArray(row)) return row[Object.keys(row)[0]];
    return row;
  }
  all(...args) {
    return this.inner.all(...normalize(args));
  }
  iterate(...args) {
    return this.inner.iterate(...normalize(args));
  }
}

let savepointSeq = 0;
class Database {
  constructor(file, opts) {
    this.inner = new Libsql(file, opts);
    this.name = file === ":memory:" || file === "" ? file : path.resolve(file);
    this.memory = this.inner.memory;
    this.readonly = false;
  }
  get open() {
    return this.inner.open;
  }
  get inTransaction() {
    return this.inner.inTransaction;
  }
  prepare(sql) {
    return new Statement(this.inner.prepare(sql));
  }
  exec(sql) {
    this.inner.exec(sql);
    return this;
  }
  pragma(source, options = {}) {
    // Spike-only switch: on Windows libsql keeps WAL-mode files open after close(), so the repo tests' temp-file
    // cleanup fails with EPERM. SPIKE_COMPAT_NO_WAL=1 skips "journal_mode = WAL" to show the tests' own logic passes.
    if (process.env.SPIKE_COMPAT_NO_WAL === "1" && /^\s*journal_mode\s*=\s*wal\s*$/i.test(source)) return [{ journal_mode: "delete" }];
    const rows = this.inner.prepare(`PRAGMA ${source}`).all();
    if (options.simple) return rows[0] ? rows[0][Object.keys(rows[0])[0]] : undefined;
    return rows;
  }
  close() {
    this.inner.close();
    return this;
  }
  sync() {
    return this.inner.sync();
  }
  function() {
    throw new Error("libsql: user-defined functions are not implemented");
  }
  transaction(fn) {
    if (typeof fn !== "function") throw new TypeError("Expected first argument to be a function");
    const db = this;
    const wrap = (mode) =>
      function (...args) {
        if (db.inner.inTransaction) {
          const sp = `bsq_compat_${++savepointSeq}`;
          db.inner.exec(`SAVEPOINT ${sp}`);
          try {
            const r = fn.apply(this, args);
            db.inner.exec(`RELEASE ${sp}`);
            return r;
          } catch (e) {
            if (db.inner.inTransaction) {
              db.inner.exec(`ROLLBACK TO ${sp}`);
              db.inner.exec(`RELEASE ${sp}`);
            }
            throw e;
          }
        }
        db.inner.exec(`BEGIN ${mode}`);
        try {
          const r = fn.apply(this, args);
          db.inner.exec("COMMIT");
          return r;
        } catch (e) {
          if (db.inner.inTransaction) db.inner.exec("ROLLBACK");
          throw e;
        }
      };
    const def = wrap("");
    const props = {
      default: { value: def },
      deferred: { value: wrap("DEFERRED") },
      immediate: { value: wrap("IMMEDIATE") },
      exclusive: { value: wrap("EXCLUSIVE") },
      database: { value: this, enumerable: true },
    };
    for (const k of ["default", "deferred", "immediate", "exclusive"]) Object.defineProperties(props[k].value, props);
    return def;
  }
}

module.exports = Database;
module.exports.default = Database;
module.exports.SqliteError = Libsql.SqliteError;
