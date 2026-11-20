/**
 * Vitest setupFile (spike only, SPIKE_TOLERATE_EPERM=1): libsql keeps a database file open after close() on Windows,
 * so the repo tests' temp-file cleanup (fs.rmSync / fs.unlinkSync on os.tmpdir()/sdr-*.sqlite*) throws EPERM.
 * This swallows EPERM/EBUSY for those temp files only, so a run shows whether the test bodies themselves pass.
 */
import fs from "node:fs";
import os from "node:os";
const tmp = os.tmpdir().toLowerCase();
const isTempDb = (p) => typeof p === "string" && p.toLowerCase().startsWith(tmp) && /sdr-[^\/]*\.sqlite/i.test(p);
for (const k of ["rmSync", "unlinkSync"]) {
  const orig = fs[k];
  fs[k] = function (p, ...rest) {
    try {
      return orig.call(this, p, ...rest);
    } catch (e) {
      if ((e.code === "EPERM" || e.code === "EBUSY") && isTempDb(String(p))) {
        globalThis.__spikeEpermSwallowed = (globalThis.__spikeEpermSwallowed || 0) + 1;
        return undefined;
      }
      throw e;
    }
  };
}
import { syncBuiltinESMExports } from "node:module";
syncBuiltinESMExports();
