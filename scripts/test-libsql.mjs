#!/usr/bin/env node
// npm run test:libsql — the non-browser Vitest suite on the libsql driver (SDR_DB_DRIVER=libsql; docs/vercel/DESIGN.md
// §5). Cross-platform, no extra dependencies. Browser suites (those that load playwright-core, directly or through a
// local helper) are excluded: they test rendering, not the data layer. Extra arguments are passed to `vitest run`.
// On Windows, tests/setup/libsql-eperm.ts tolerates EPERM when a test deletes its own temp database (libsql keeps the
// file open after close()).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TESTS = path.join(ROOT, "tests");

/** A file (or a local module it imports, recursively) imports playwright-core. */
function loadsBrowser(file, seen = new Set()) {
  if (seen.has(file) || !fs.existsSync(file)) return false;
  seen.add(file);
  const src = fs.readFileSync(file, "utf8");
  if (/from\s+["']playwright-core["']|require\(["']playwright-core["']\)/.test(src)) return true;
  for (const m of src.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)) {
    const base = path.resolve(path.dirname(file), m[1]);
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile() && loadsBrowser(cand, seen)) return true;
    }
  }
  return false;
}

const browserSuites = fs
  .readdirSync(TESTS)
  .filter((f) => f.endsWith(".test.ts") && loadsBrowser(path.join(TESTS, f)))
  .sort();

const vitest = path.join(ROOT, "node_modules", "vitest", "vitest.mjs");
const args = [vitest, "run", ...browserSuites.flatMap((f) => ["--exclude", `tests/${f}`]), ...process.argv.slice(2)];
console.log(`[test:libsql] SDR_DB_DRIVER=libsql; excluding ${browserSuites.length} browser suite(s): ${browserSuites.join(", ")}`);
const child = spawn(process.execPath, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, SDR_DB_DRIVER: "libsql" } });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
