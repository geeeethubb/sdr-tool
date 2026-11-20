/**
 * Static scans of src for the database audits (tests/db-no-named-params.test.ts, tests/db-foreign-keys.test.ts):
 * walks .ts/.tsx files with the TypeScript parser, so string and template literals are found reliably (comments,
 * regular expressions and JSX text are not mistaken for SQL).
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

export const SRC_DIR = path.resolve(__dirname, "..", "..", "src");

export function sourceFiles(dir: string = SRC_DIR): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** Path relative to the repo root, with forward slashes. */
export function repoPath(file: string): string {
  return path.relative(path.resolve(SRC_DIR, ".."), file).replace(/\\/g, "/");
}

export interface Literal {
  line: number;
  /** The literal's text; each `${...}` of a template becomes " 0 " so the SQL around it still parses. */
  text: string;
}

export interface BoundCall {
  line: number;
  method: string;
  objectLiteralArg: boolean;
}

export function parse(fileName: string, text: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** Every string / template literal (templates as one text) and every `.run/.get/.all/.iterate(...)` call. */
export function scan(fileName: string, text: string): { literals: Literal[]; calls: BoundCall[] } {
  const sf = parse(fileName, text);
  const literals: Literal[] = [];
  const calls: BoundCall[] = [];
  const at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ["run", "get", "all", "iterate"].includes(node.expression.name.text)) {
      calls.push({ line: at(node), method: node.expression.name.text, objectLiteralArg: node.arguments.some((a) => ts.isObjectLiteralExpression(a)) });
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literals.push({ line: at(node), text: node.text });
    if (ts.isTemplateExpression(node)) {
      literals.push({ line: at(node), text: node.head.text + node.templateSpans.map((s) => ` 0 ${s.literal.text}`).join("") });
      for (const s of node.templateSpans) visit(s.expression);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { literals, calls };
}
