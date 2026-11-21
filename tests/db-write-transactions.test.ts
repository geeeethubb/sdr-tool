/**
 * Write transactions begin IMMEDIATE.
 *
 * On Vercel two instances write the same Turso database, and locally two processes can share one file. A deferred
 * transaction that reads and then writes (`db.transaction(fn)()`) fails AT ONCE with SQLITE_BUSY while another
 * connection holds the write lock: SQLite does not run the busy handler when a read transaction tries to become a write
 * transaction (waiting there could deadlock). `.immediate()` takes the write lock at BEGIN, where the busy handler
 * (busy_timeout) does run, so the second writer waits and then succeeds.
 *
 * 1. Static: every `.transaction(...)` call in src begins `.immediate()` / `.exclusive()` (called at once, or stored and
 *    only ever called that way), or is listed in READ_ONLY below with the reason it never writes AND carries a
 *    "never writes" comment at the call. Uses the TypeScript parser, so comments and strings are not mistaken for calls.
 * 2. Behaviour, on both drivers: two connections to one temp file, the other one in a child process holding the write
 *    lock. A deferred read-then-write fails at once with SQLITE_BUSY; an immediate one waits, then succeeds. Nested
 *    `.immediate()` / `.exclusive()` stays a savepoint. Temp files only (never ./data).
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { openDb, type DB } from "@/lib/db";
import { parse, repoPath, sourceFiles } from "./helpers/sourceScan";

/* ------------------------------------------------------------------ */
/* 1. Static scan                                                      */
/* ------------------------------------------------------------------ */

/**
 * Deferred transactions allowed because they never write, keyed `<repo path>#<enclosing function>`, with the reason.
 * The call site must also carry a one-line comment saying it never writes. Empty: every transaction in src may write.
 */
const READ_ONLY: Record<string, string> = {};

type Begin = "immediate" | "exclusive" | "deferred";

const VARIANT: Record<string, Begin> = { immediate: "immediate", exclusive: "exclusive", deferred: "deferred", default: "deferred" };

interface TxSite {
  file: string;
  line: number;
  fn: string;
  begin: Begin;
  how: string;
  /** A "never writes" comment on the call's line or the two lines above it. */
  neverWritesComment: boolean;
}

/** Name of the function (declaration, method, or arrow / function expression assigned to a variable) holding node. */
function enclosingName(node: ts.Node): string {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) return n.name.getText();
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) {
      return n.parent.name.text;
    }
  }
  return "<top level>";
}

/** How the transaction made by `call` (an `X.transaction(fn)` call) begins. */
function beginOf(call: ts.CallExpression): { begin: Begin; how: string } {
  const p = call.parent;
  if (ts.isPropertyAccessExpression(p) && p.expression === call && Object.hasOwn(VARIANT, p.name.text)) {
    return { begin: VARIANT[p.name.text], how: `.${p.name.text}` };
  }
  if (ts.isCallExpression(p) && p.expression === call) return { begin: "deferred", how: "called directly" };
  if (ts.isVariableDeclaration(p) && p.initializer === call && ts.isIdentifier(p.name)) {
    // Stored in a variable: every use must be `name.immediate(...)` / `name.exclusive(...)`.
    const name = p.name.text;
    let scope: ts.Node = p;
    while (!ts.isBlock(scope) && !ts.isSourceFile(scope) && scope.parent) scope = scope.parent;
    const uses: Begin[] = [];
    // A property name (`stmt.run(...)`, `{ run: x }`) is not a use of the variable.
    const isPropertyName = (n: ts.Identifier) =>
      (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) || (ts.isPropertyAssignment(n.parent) && n.parent.name === n);
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && n.text === name && n !== p.name && !isPropertyName(n)) {
        const q = n.parent;
        uses.push(ts.isPropertyAccessExpression(q) && q.expression === n && Object.hasOwn(VARIANT, q.name.text) ? VARIANT[q.name.text] : "deferred");
      }
      ts.forEachChild(n, visit);
    };
    visit(scope);
    if (!uses.length) return { begin: "deferred", how: `stored in \`${name}\`, never called` };
    const begin: Begin = uses.includes("deferred") ? "deferred" : uses.includes("exclusive") ? "exclusive" : "immediate";
    return { begin, how: `stored in \`${name}\`` };
  }
  return { begin: "deferred", how: `used as ${ts.SyntaxKind[p.kind]}, so how it begins cannot be checked` };
}

function transactionSites(fileName: string, text: string): TxSite[] {
  const sf = parse(fileName, text);
  const lines = text.split(/\r?\n/);
  const out: TxSite[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "transaction") {
      const line = sf.getLineAndCharacterOfPosition(node.expression.name.getStart(sf)).line + 1;
      const around = lines.slice(Math.max(0, line - 3), line).join("\n");
      out.push({
        file: fileName,
        line,
        fn: enclosingName(node),
        ...beginOf(node),
        neverWritesComment: /\/\/.*never writes|\/\*.*never writes/i.test(around),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function findings(sites: TxSite[], readOnly: Record<string, string>): string[] {
  const out: string[] = [];
  for (const s of sites) {
    if (s.begin !== "deferred") continue;
    const at = `${s.file}:${s.line} (${s.fn})`;
    const reason = readOnly[`${s.file}#${s.fn}`];
    if (!reason?.trim()) {
      out.push(`${at} begins deferred (${s.how}): use .immediate(), or list it in READ_ONLY with the reason it never writes`);
    } else if (!s.neverWritesComment) {
      out.push(`${at} is listed read-only but has no "never writes" comment at the call`);
    }
  }
  return out;
}

/** READ_ONLY entries that match no deferred transaction (stale), or carry no reason. */
function badAllowlistEntries(sites: TxSite[], readOnly: Record<string, string>): string[] {
  const deferred = new Set(sites.filter((s) => s.begin === "deferred").map((s) => `${s.file}#${s.fn}`));
  return Object.entries(readOnly)
    .filter(([key, reason]) => !deferred.has(key) || !reason.trim())
    .map(([key, reason]) => `${key}: ${!reason.trim() ? "no reason given" : "no deferred transaction there any more"}`);
}

describe("static: write transactions in src begin IMMEDIATE", () => {
  it("the scanner tells immediate / exclusive from deferred in every form (self-check)", () => {
    const sample = [
      "function a(db) { db.transaction(() => 1)(); }",
      "function b(db) { return db.transaction(() => 1).immediate(); }",
      "function c(db) {",
      "  db",
      "    .transaction(() => 1)",
      "    .exclusive();",
      "}",
      "function d(db) { db.transaction(() => 1).deferred(); }",
      "function e(db) { const run = db.transaction(() => db.prepare('INSERT INTO t VALUES (1)').run()); return { run: run.immediate() }; }",
      "function f(db) { const run = db.transaction(() => 1); return run(); }",
      "function g(db) {",
      "  // Read-only: never writes (counts rows).",
      "  return db.transaction(() => db.prepare('SELECT 1').get())();",
      "}",
      "function h(db) { return db.transaction(() => 1)(); }",
      "const k = (db) => db.transaction(() => 1).default();",
      "function m(db) { keep(db.transaction(() => 1)); }",
      "// db.transaction(() => 1)();",
      "const s = 'db.transaction(() => 1)()';",
    ].join("\n");
    const sites = transactionSites("sample.ts", sample);
    expect(sites.map((s) => `${s.line} ${s.fn} ${s.begin}`)).toEqual([
      "1 a deferred",
      "2 b immediate",
      "5 c exclusive",
      "8 d deferred",
      "9 e immediate",
      "10 f deferred",
      "13 g deferred",
      "15 h deferred",
      "16 k deferred",
      "17 m deferred",
    ]);
    const allow = { "sample.ts#g": "reads one row", "sample.ts#h": "reads only", "sample.ts#gone": "was removed", "sample.ts#a": " " };
    expect(findings(sites, allow)).toEqual([
      "sample.ts:1 (a) begins deferred (called directly): use .immediate(), or list it in READ_ONLY with the reason it never writes",
      "sample.ts:8 (d) begins deferred (.deferred): use .immediate(), or list it in READ_ONLY with the reason it never writes",
      "sample.ts:10 (f) begins deferred (stored in `run`): use .immediate(), or list it in READ_ONLY with the reason it never writes",
      'sample.ts:15 (h) is listed read-only but has no "never writes" comment at the call',
      "sample.ts:16 (k) begins deferred (.default): use .immediate(), or list it in READ_ONLY with the reason it never writes",
      "sample.ts:17 (m) begins deferred (used as CallExpression, so how it begins cannot be checked): use .immediate(), or list it in READ_ONLY with the reason it never writes",
    ]);
    expect(badAllowlistEntries(sites, allow)).toEqual(["sample.ts#gone: no deferred transaction there any more", "sample.ts#a: no reason given"]);
  });

  it("src: every transaction begins .immediate() / .exclusive(), or is a listed read-only one", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(100);
    const sites = files.flatMap((f) => transactionSites(repoPath(f), fs.readFileSync(f, "utf8")));
    // The scan does find the app's transactions (save a call, the brief store, migrations, run claims, ...).
    expect(sites.length).toBeGreaterThanOrEqual(35);
    expect(sites.map((s) => `${s.file}#${s.fn}`)).toEqual(
      expect.arrayContaining(["src/lib/research/briefStore.ts#saveBriefForRun", "src/lib/calls/save.ts#saveCall", "src/lib/db/index.ts#tx"]),
    );
    expect(findings(sites, READ_ONLY)).toEqual([]);
    expect(badAllowlistEntries(sites, READ_ONLY)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Behaviour: two writers on one file, both drivers                 */
/* ------------------------------------------------------------------ */

type Driver = "better-sqlite3" | "libsql";
const DRIVERS: Driver[] = ["better-sqlite3", "libsql"];
const ROOT = path.resolve(__dirname, "..");
const NATIVE_MODULE: Record<Driver, string> = {
  "better-sqlite3": path.join(ROOT, "node_modules", "better-sqlite3"),
  libsql: path.join(ROOT, "node_modules", "libsql"),
};
/** How long the other writer keeps the lock after it is told to let go (the immediate writer must wait that long). */
const HOLD_MS = 400;

/**
 * The other writer (a child process, so the two connections can really contend): opens the file with the same native
 * driver, BEGIN IMMEDIATE, inserts "child", prints "locked", waits for the release file, holds HOLD_MS more, commits.
 */
const HOLDER_SCRIPT = `
const fs = require("fs");
const [modulePath, file, releaseFile, holdMs] = process.argv.slice(2);
const Native = require(modulePath);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const db = new Native(file, { timeout: 5000 });
db.exec("BEGIN IMMEDIATE");
db.prepare("INSERT INTO t (v) VALUES (?)").run("child");
process.stdout.write("locked\\n");
const deadline = Date.now() + 20000;
while (!fs.existsSync(releaseFile)) {
  if (Date.now() > deadline) {
    db.exec("ROLLBACK");
    process.exit(3);
  }
  sleep(5);
}
sleep(Number(holdMs));
db.exec("COMMIT");
process.stdout.write("committed\\n");
db.close();
`;

const dbs: DB[] = [];
const files: string[] = [];
const children: ChildProcess[] = [];

/** libsql keeps a file open after close() on Windows: removing our own temp file may fail with EPERM / EBUSY (ignored). */
function rmQuiet(file: string): void {
  try {
    fs.rmSync(file, { force: true });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EBUSY") throw e;
  }
}

afterEach(() => {
  for (const c of children.splice(0)) if (c.exitCode === null && c.signalCode === null) c.kill();
  for (const db of dbs.splice(0)) {
    try {
      if (db.open) db.close();
    } catch {
      /* already closed */
    }
  }
  for (const f of files.splice(0)) rmQuiet(f);
});

function tempFile(): string {
  const file = path.join(os.tmpdir(), `sdr-wtx-${crypto.randomUUID()}.sqlite`);
  files.push(file, `${file}-wal`, `${file}-shm`, `${file}-journal`);
  return file;
}

/** openDb() with this driver (the app's WAL / busy_timeout / foreign_keys pragmas and migrations), plus a table t. */
function openWith(driver: Driver, file: string = tempFile()): DB {
  const prev = process.env.SDR_DB_DRIVER;
  if (driver === "libsql") process.env.SDR_DB_DRIVER = "libsql";
  else delete process.env.SDR_DB_DRIVER;
  let db: DB;
  try {
    db = openDb(file);
  } finally {
    if (prev === undefined) delete process.env.SDR_DB_DRIVER;
    else process.env.SDR_DB_DRIVER = prev;
  }
  dbs.push(db);
  db.exec(`CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)`);
  return db;
}

interface Holder {
  release: string;
  locked: Promise<void>;
  exited: Promise<number | null>;
}

/** Start the other writer on `file`; `locked` resolves once it holds the write lock. */
function startHolder(driver: Driver, file: string): Holder {
  const script = path.join(os.tmpdir(), `sdr-wtx-holder-${crypto.randomUUID()}.cjs`);
  const release = `${file}.release`;
  fs.writeFileSync(script, HOLDER_SCRIPT);
  files.push(script, release);
  const child = spawn(process.execPath, [script, NATIVE_MODULE[driver], file, release, String(HOLD_MS)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let out = "";
  let err = "";
  child.stderr!.on("data", (d) => (err += String(d)));
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  const locked = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the other writer did not take the lock in time: ${err}`)), 20_000);
    child.stdout!.on("data", (d) => {
      out += String(d);
      if (out.includes("locked\n")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the other writer exited (${code}) before taking the lock: ${err}`));
    });
  });
  return { release, locked, exited };
}

describe.each(DRIVERS)("two writers on one file (%s)", (driver) => {
  it("busy_timeout is set, so an IMMEDIATE writer waits for the lock and then succeeds (a deferred one fails at once)", async () => {
    const file = tempFile();
    const db = openWith(driver, file);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
    const holder = startHolder(driver, file);
    await holder.locked;

    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    // What saveBriefForRun / saveCall / ... do: read, then write what the read decided.
    const readThenWrite = () => {
      const n = (db.prepare(`SELECT COUNT(*) AS n FROM t`).get() as { n: number }).n;
      ins.run(`parent-after-${n}`);
      return n;
    };

    // Deferred: the SELECT starts a read transaction and the INSERT cannot upgrade it while the other writer holds the
    // lock. SQLite runs no busy handler on that upgrade, so it fails at once (not after busy_timeout) with SQLITE_BUSY.
    const t0 = Date.now();
    let err: (Error & { code?: string }) | null = null;
    try {
      db.transaction(readThenWrite)();
    } catch (e) {
      err = e as Error & { code?: string };
    }
    expect(err?.code).toMatch(/^SQLITE_BUSY/);
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(db.inTransaction).toBe(false);

    // Immediate: BEGIN IMMEDIATE waits on busy_timeout while the other writer keeps the lock (HOLD_MS after it is told
    // to let go), then the read sees its committed row and the write goes through.
    fs.writeFileSync(holder.release, "");
    const t1 = Date.now();
    const seen = db.transaction(readThenWrite).immediate();
    const waited = Date.now() - t1;
    expect(waited).toBeGreaterThanOrEqual(HOLD_MS / 2);
    expect(waited).toBeLessThan(5000);
    expect(seen).toBe(1);
    expect(db.inTransaction).toBe(false);
    expect(await holder.exited).toBe(0);
    expect(db.prepare(`SELECT v FROM t ORDER BY id`).pluck().all()).toEqual(["child", "parent-after-1"]);
  });

  it("nested .immediate() / .exclusive() is a savepoint: an inner failure undoes only itself, an outer one everything", () => {
    const db = openWith(driver);
    const ins = db.prepare(`INSERT INTO t (v) VALUES (?)`);
    const values = () => db.prepare(`SELECT v FROM t ORDER BY id`).pluck().all();
    const inner = db.transaction((v: string, fail: boolean) => {
      if (!db.inTransaction) throw new Error("the nested call is not inside the outer transaction");
      ins.run(v);
      if (fail) throw new Error("inner boom");
    });
    db.transaction(() => {
      ins.run("outer-1");
      inner.immediate("inner-immediate", false);
      expect(() => inner.immediate("inner-immediate-undone", true)).toThrow("inner boom");
      inner.exclusive("inner-exclusive", false);
      expect(() => inner.exclusive("inner-exclusive-undone", true)).toThrow("inner boom");
      expect(db.inTransaction).toBe(true);
      ins.run("outer-2");
    }).immediate();
    expect(db.inTransaction).toBe(false);
    expect(values()).toEqual(["outer-1", "inner-immediate", "inner-exclusive", "outer-2"]);

    expect(() =>
      db
        .transaction(() => {
          ins.run("outer-lost");
          inner.immediate("inner-lost", false);
          throw new Error("outer boom");
        })
        .immediate(),
    ).toThrow("outer boom");
    expect(db.inTransaction).toBe(false);
    expect(values()).toEqual(["outer-1", "inner-immediate", "inner-exclusive", "outer-2"]);
  });
});
