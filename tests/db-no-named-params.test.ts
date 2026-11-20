/**
 * No object-bound named parameters in src (docs/vercel/DESIGN.md §1): in Turso remote mode libsql 0.5.29 binds no
 * named parameters at all, so `@name` / `:name` / `$name` with an object argument would silently run with NULLs.
 * Every statement binds positional `?` values. This scans every .ts/.tsx file under src with the TypeScript parser:
 *  - no `.run({...})` / `.get({...})` / `.all({...})` / `.iterate({...})` object-literal argument;
 *  - no SQL text (string or template literal) with a named or numbered parameter.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { analyzeSql } from "@/lib/db/libsqlCompat";
import { repoPath, scan, sourceFiles } from "./helpers/sourceScan";

const SQL_HINT = /\b(SELECT|INSERT|UPDATE|DELETE|REPLACE|VALUES|WHERE|PRAGMA)\b/;

function findings(fileName: string, text: string): string[] {
  const { literals, calls } = scan(fileName, text);
  const out: { line: number; what: string }[] = [];
  for (const c of calls) if (c.objectLiteralArg) out.push({ line: c.line, what: `.${c.method}({...}) binds an object (named parameters)` });
  for (const l of literals) {
    if (!SQL_HINT.test(l.text)) continue;
    const named = analyzeSql(l.text).named;
    if (named.length) out.push({ line: l.line, what: `SQL uses named parameters ${named.join(", ")}` });
  }
  return out.sort((a, b) => a.line - b.line).map((f) => `${fileName}:${f.line} ${f.what}`);
}

describe("no object-bound named parameters in src", () => {
  it("the scanner finds both forms (self-check)", () => {
    const sample = [
      "db.prepare(`UPDATE t SET a = @a WHERE id = @id`).run({ a: 1, id: 2 });",
      "db.prepare('SELECT * FROM t WHERE x = :x').get(params);",
      "db.prepare(`SELECT * FROM t WHERE x = $x AND y IN (${list})`).all(o);",
      "db.prepare(`SELECT * FROM t WHERE id = ?`).get(id);",
      "db.prepare(`SELECT json_extract(v, '$.a') FROM t WHERE email = 'a@b.c' AND id = ?`).get(id);",
      "// db.prepare(`SELECT * FROM t WHERE id = @commented`)",
    ].join("\n");
    expect(findings("sample.ts", sample)).toEqual([
      "sample.ts:1 .run({...}) binds an object (named parameters)",
      "sample.ts:1 SQL uses named parameters @a, @id",
      "sample.ts:2 SQL uses named parameters :x",
      "sample.ts:3 SQL uses named parameters $x",
    ]);
  });

  it("src has none", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((f) => findings(repoPath(f), fs.readFileSync(f, "utf8")))).toEqual([]);
  });
});
