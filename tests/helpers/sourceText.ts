/**
 * Test helper (not a test): read a repository file as text with CRLF line endings turned into LF.
 *
 * A Windows checkout with core.autocrlf=true writes src/ (and docs, scripts) with CRLF endings, while the source scans
 * in tests/ search for LF strings such as "html,\nbody {" or "\n}". Every test that reads a source file as text goes
 * through readText so those scans give the same answer on an LF and a CRLF checkout. Binary reads (fixture CSVs fed to
 * an importer, file hashes) keep using fs directly: their bytes are the point.
 */
import fs from "node:fs";
import path from "node:path";

/** The repository root (the directory that holds tests/ and src/). */
export const REPO_ROOT = path.resolve(__dirname, "..", "..");

/** The file's text with every CRLF turned into LF. `file` is absolute or relative to the repository root. */
export function readText(file: string): string {
  return fs.readFileSync(path.resolve(REPO_ROOT, file), "utf8").replace(/\r\n/g, "\n");
}
