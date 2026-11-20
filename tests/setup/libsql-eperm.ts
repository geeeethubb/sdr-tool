/**
 * Vitest setup (all suites; active ONLY when SDR_DB_DRIVER=libsql on Windows): libsql keeps a database file open after
 * close() on Windows, so a test's cleanup of its own temp database (os.tmpdir()/sdr-*.sqlite and its -wal / -shm /
 * -journal files, or a temp sdr-* folder holding one) fails with EPERM / EBUSY. That one error is swallowed for those
 * files only; every other error, path or driver still throws. Ported from docs/vercel/spike/tolerate-eperm.setup.mjs.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";

type G = typeof globalThis & { __sdrEpermTolerated?: boolean; __sdrEpermSwallowed?: number };

/** A SQLite file of a test database under the OS temp directory (some path segment below it starts with "sdr-"). */
export function isTempTestDbFile(p: string, tmp: string = os.tmpdir()): boolean {
  const abs = path.resolve(p);
  const rel = path.relative(path.resolve(tmp), abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  if (!/\.sqlite(-wal|-shm|-journal)?$/i.test(abs)) return false;
  return rel.split(/[\\/]/).some((seg) => /^sdr-/i.test(seg));
}

/**
 * A temp test folder (under the OS temp directory, its name starts with "sdr-") whose only remaining entries are test
 * database files: removing it fails while libsql still holds such a file (deleting the file itself was only queued).
 */
export function isTempTestDbFolder(p: string, tmp: string = os.tmpdir()): boolean {
  const abs = path.resolve(p);
  const rel = path.relative(path.resolve(tmp), abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  if (!/^sdr-/i.test(path.basename(abs))) return false;
  let entries: string[];
  try {
    if (!fs.statSync(abs).isDirectory()) return false;
    entries = fs.readdirSync(abs);
  } catch {
    return false;
  }
  return entries.every((name) => /\.sqlite(-wal|-shm|-journal)?$/i.test(name));
}

export function isToleratedCleanupError(e: unknown, target: string): boolean {
  const err = e as NodeJS.ErrnoException | null;
  if (!err || (err.code !== "EPERM" && err.code !== "EBUSY")) return false;
  if (!isUnderTmp(target)) return false;
  // A recursive folder removal reports the file (or the folder) that could not be deleted; a direct removal the target.
  const failed = typeof err.path === "string" ? err.path.replace(/^\\\\\?\\/, "") : target;
  return isTempTestDbFile(failed) || isTempTestDbFolder(failed);
}

function isUnderTmp(p: string): boolean {
  const rel = path.relative(path.resolve(os.tmpdir()), path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

const g = globalThis as G;
if (process.env.SDR_DB_DRIVER === "libsql" && process.platform === "win32" && !g.__sdrEpermTolerated) {
  g.__sdrEpermTolerated = true;
  for (const k of ["rmSync", "unlinkSync"] as const) {
    const orig = fs[k] as (p: fs.PathLike, ...rest: unknown[]) => void;
    (fs as unknown as Record<string, unknown>)[k] = function (this: unknown, p: fs.PathLike, ...rest: unknown[]) {
      try {
        return orig.call(this, p, ...rest);
      } catch (e) {
        if (isToleratedCleanupError(e, String(p))) {
          g.__sdrEpermSwallowed = (g.__sdrEpermSwallowed ?? 0) + 1;
          return undefined;
        }
        throw e;
      }
    };
  }
  syncBuiltinESMExports();
}
