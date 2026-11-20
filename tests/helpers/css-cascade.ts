/**
 * Test helper (not a test): a small CSS cascade for layout assertions without a browser.
 *
 * It parses src/app/globals.css and CSS modules (a module's local class names are namespaced `<module>__<name>`, the
 * way CSS modules hash them; `:global(...)` is unwrapped), evaluates width media queries, matches simple selectors
 * (tag, `*`, `.class`, `#id`, `[attr]`, `[attr="v"]`, `:root`, `:not(...)`, descendant and child combinators) against
 * a described element chain, and resolves one property by !important, specificity and source order. Other
 * pseudo-classes, pseudo-elements and sibling combinators never match (static layout only). `@supports not (...)`,
 * `@container`, `@keyframes` and `@font-face` blocks are skipped (a modern engine, no container width). `margin` and
 * `padding` shorthands are expanded to their sides. `var(--x)` resolves against :root at the same width.
 */
import { readText } from "./sourceText";

export interface El {
  tag: string;
  classes?: string[];
  id?: string;
  attrs?: Record<string, string>;
  parent?: El | null;
}

interface Decl {
  value: string;
  important: boolean;
}

export interface Rule {
  sheet: string;
  media: string | null;
  selector: string;
  decls: Map<string, Decl>;
  order: number;
}

export interface Sheet {
  name: string;
  rules: Rule[];
}

/** Element chain helper: el("li", ["grid-row", "settings__provider"], parentEl). */
export function el(tag: string, classes: string[] = [], parent: El | null = null, attrs?: Record<string, string>): El {
  return { tag, classes, parent, attrs };
}

/** Load a stylesheet relative to the repo root; pass `module` for a CSS module (e.g. "settings"). */
export function loadSheet(rel: string, opts: { module?: string } = {}): Sheet {
  const css = readText(rel);
  return parseSheet(css, rel, opts.module ?? null);
}

export function parseSheet(css: string, name: string, module: string | null): Sheet {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  let order = 0;

  const block = (from: number, to: number, media: string | null) => {
    let i = from;
    while (i < to) {
      while (i < to && /\s/.test(src[i])) i++;
      if (i >= to) break;
      const brace = indexOutside(src, "{", i, to);
      const semi = indexOutside(src, ";", i, to);
      if (brace < 0 || (semi >= 0 && semi < brace)) {
        // A statement at-rule (@import, @charset) or stray text: skip it.
        i = semi < 0 ? to : semi + 1;
        continue;
      }
      const prelude = src.slice(i, brace).trim();
      const close = matching(src, brace);
      if (prelude.startsWith("@media")) {
        const cond = prelude.slice("@media".length).trim();
        block(brace + 1, close, media ? `${media} and ${cond}` : cond);
      } else if (prelude.startsWith("@supports")) {
        if (!/^@supports\s+not\b/.test(prelude)) block(brace + 1, close, media);
      } else if (prelude.startsWith("@")) {
        // @keyframes, @font-face, @container, @layer …: not modeled.
      } else {
        const decls = parseDecls(src.slice(brace + 1, close));
        for (const sel of splitTop(prelude, ",")) {
          const selector = module ? localize(sel.trim(), module) : unwrapGlobal(sel.trim());
          rules.push({ sheet: name, media, selector, decls, order: order++ });
        }
      }
      i = close + 1;
    }
  };
  block(0, src.length, null);
  return { name, rules };
}

/** Resolve `prop` for `target` at viewport `width`, sheets in load order. Returns null when nothing sets it. */
export function computed(sheets: Sheet[], target: El, prop: string, width: number): { value: string; rule: Rule } | null {
  let best: { value: string; rule: Rule; important: boolean; spec: number[]; seq: number } | null = null;
  let seq = 0;
  for (const sheet of sheets) {
    for (const rule of sheet.rules) {
      seq++;
      if (rule.media && !mediaMatches(rule.media, width)) continue;
      const d = rule.decls.get(prop);
      if (!d) continue;
      const spec = matchSpecificity(rule.selector, target);
      if (!spec) continue;
      const cand = { value: d.value, rule, important: d.important, spec, seq };
      if (!best || beats(cand, best)) best = cand;
    }
  }
  return best ? { value: best.value, rule: best.rule } : null;
}

/** The value with every var(--x) replaced by :root's value at that width (one level of nesting is enough here). */
export function resolveVars(sheets: Sheet[], value: string, width: number): string {
  const root = el("html");
  return value.replace(/var\((--[\w-]+)(?:\s*,\s*([^)]+))?\)/g, (_m, name: string, fallback?: string) => {
    const hit = computed(sheets, root, name, width);
    return hit ? resolveVars(sheets, hit.value, width) : (fallback ?? "");
  });
}

/** Specificity of a complex selector as [ids, classes/attrs/pseudo-classes, tags]. */
export function specificity(selector: string): number[] {
  const out = [0, 0, 0];
  for (const part of compounds(selector)) {
    if (part === ">" || part === " ") continue;
    const s = compoundSpecificity(part);
    out[0] += s[0];
    out[1] += s[1];
    out[2] += s[2];
  }
  return out;
}

/* ------------------------------------------------------------------ */

function beats(a: { important: boolean; spec: number[]; seq: number }, b: { important: boolean; spec: number[]; seq: number }): boolean {
  if (a.important !== b.important) return a.important;
  for (let k = 0; k < 3; k++) if (a.spec[k] !== b.spec[k]) return a.spec[k] > b.spec[k];
  return a.seq > b.seq;
}

function indexOutside(s: string, ch: string, from: number, to: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < to; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote && s[i - 1] !== "\\") quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === ch && depth === 0) return i;
  }
  return -1;
}

function matching(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return i;
  }
  throw new Error("Unbalanced braces in stylesheet");
}

function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === sep && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out.filter((x) => x.trim());
}

function parseDecls(body: string): Map<string, Decl> {
  const out = new Map<string, Decl>();
  for (const raw of splitTop(body, ";")) {
    const colon = raw.indexOf(":");
    if (colon < 0) continue;
    const prop = raw.slice(0, colon).trim().toLowerCase();
    let value = raw.slice(colon + 1).trim();
    const important = /!important\s*$/.test(value);
    if (important) value = value.replace(/\s*!important\s*$/, "");
    if (prop === "margin" || prop === "padding") {
      const v = splitValues(value);
      const [t, r = t, b = t, l = r] = v;
      out.set(`${prop}-top`, { value: t, important });
      out.set(`${prop}-right`, { value: r, important });
      out.set(`${prop}-bottom`, { value: b, important });
      out.set(`${prop}-left`, { value: l, important });
    }
    out.set(prop, { value, important });
  }
  return out;
}

/** Split a value on top-level whitespace ("0 var(--x) 4px" → three parts). */
function splitValues(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of v) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (/\s/.test(c) && depth === 0) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

function unwrapGlobal(sel: string): string {
  let out = "";
  let i = 0;
  while (i < sel.length) {
    if (sel.startsWith(":global(", i)) {
      const open = i + ":global".length;
      const close = closeParen(sel, open);
      out += sel.slice(open + 1, close);
      i = close + 1;
    } else out += sel[i++];
  }
  return out;
}

/** CSS modules: namespace local class names; `:global(...)` contents stay global. */
function localize(sel: string, module: string): string {
  let out = "";
  let i = 0;
  let local = "";
  const flush = () => {
    out += local.replace(/\.(-?[A-Za-z_][\w-]*)/g, `.${module}__$1`);
    local = "";
  };
  while (i < sel.length) {
    if (sel.startsWith(":global(", i)) {
      flush();
      const open = i + ":global".length;
      const close = closeParen(sel, open);
      out += sel.slice(open + 1, close);
      i = close + 1;
    } else local += sel[i++];
  }
  flush();
  return out;
}

function closeParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i;
  }
  throw new Error(`Unbalanced parentheses in selector ${s}`);
}

function mediaMatches(media: string, width: number): boolean {
  // "a and b" from nesting; a comma list is "or".
  return splitTop(media, ",").some((alt) =>
    alt
      .split(/\band\b/)
      .map((x) => x.trim())
      .filter(Boolean)
      .every((cond) => {
        if (/^(screen|all)$/.test(cond)) return true;
        const m = /^\((min|max)-width:\s*([\d.]+)(px|rem|em)\)$/.exec(cond);
        if (!m) return false; // print, prefers-*, hover …: not this viewport
        const px = Number(m[2]) * (m[3] === "px" ? 1 : 16);
        return m[1] === "min" ? width >= px : width <= px;
      }),
  );
}

/** Split a complex selector into compounds and combinators (" " or ">"); "+" / "~" become "!" (never matches). */
function compounds(selector: string): string[] {
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let pendingSpace = false;
  for (const c of selector.trim()) {
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (depth === 0 && (c === ">" || c === "+" || c === "~")) {
      if (cur) out.push(cur);
      cur = "";
      out.push(c === ">" ? ">" : "!");
      pendingSpace = false;
      continue;
    }
    if (depth === 0 && /\s/.test(c)) {
      if (cur) {
        out.push(cur);
        cur = "";
        pendingSpace = true;
      }
      continue;
    }
    if (pendingSpace) {
      const last = out[out.length - 1];
      if (last !== ">" && last !== "!") out.push(" ");
      pendingSpace = false;
    }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

interface SimpleSel {
  kind: "tag" | "class" | "id" | "attr" | "pseudo";
  name: string;
  value?: string;
  arg?: string;
}

function simples(compound: string): SimpleSel[] {
  const out: SimpleSel[] = [];
  let i = 0;
  const ident = () => {
    const m = /^-?[A-Za-z_*][\w-]*|^\*/.exec(compound.slice(i));
    const name = m ? m[0] : "";
    i += name.length;
    return name;
  };
  while (i < compound.length) {
    const c = compound[i];
    if (c === ".") {
      i++;
      out.push({ kind: "class", name: ident() });
    } else if (c === "#") {
      i++;
      out.push({ kind: "id", name: ident() });
    } else if (c === "[") {
      const close = compound.indexOf("]", i);
      const body = compound.slice(i + 1, close);
      const m = /^([\w-]+)\s*(?:=\s*["']?([^"']*)["']?)?$/.exec(body.trim());
      out.push({ kind: "attr", name: m ? m[1] : body, value: m?.[2] });
      i = close + 1;
    } else if (c === ":") {
      const pseudoEl = compound[i + 1] === ":";
      i += pseudoEl ? 2 : 1;
      const name = ident();
      let arg: string | undefined;
      if (compound[i] === "(") {
        const close = closeParen(compound, i);
        arg = compound.slice(i + 1, close);
        i = close + 1;
      }
      out.push({ kind: "pseudo", name: pseudoEl ? `:${name}` : name, arg });
    } else {
      out.push({ kind: "tag", name: ident() || compound[i++] });
    }
  }
  return out;
}

function compoundSpecificity(compound: string): number[] {
  const s = [0, 0, 0];
  for (const x of simples(compound)) {
    if (x.kind === "id") s[0]++;
    else if (x.kind === "class" || x.kind === "attr") s[1]++;
    else if (x.kind === "pseudo") {
      if (x.name === "not" || x.name === "is" || x.name === "has") {
        const inner = splitTop(x.arg ?? "", ",").map((a) => specificity(a));
        const max = inner.reduce((a, b) => (cmp(a, b) >= 0 ? a : b), [0, 0, 0]);
        s[0] += max[0];
        s[1] += max[1];
        s[2] += max[2];
      } else if (x.name === "where") {
        // zero specificity
      } else if (x.name.startsWith(":")) s[2]++;
      else s[1]++;
    } else if (x.kind === "tag" && x.name !== "*") s[2]++;
  }
  return s;
}

function cmp(a: number[], b: number[]): number {
  for (let k = 0; k < 3; k++) if (a[k] !== b[k]) return a[k] - b[k];
  return 0;
}

function compoundMatches(compound: string, e: El): boolean {
  for (const x of simples(compound)) {
    if (x.kind === "tag") {
      if (x.name !== "*" && x.name.toLowerCase() !== e.tag.toLowerCase()) return false;
    } else if (x.kind === "class") {
      if (!(e.classes ?? []).includes(x.name)) return false;
    } else if (x.kind === "id") {
      if (e.id !== x.name) return false;
    } else if (x.kind === "attr") {
      const v = e.attrs?.[x.name];
      if (v === undefined || (x.value !== undefined && v !== x.value)) return false;
    } else if (x.kind === "pseudo") {
      if (x.name === "root") {
        if (e.tag !== "html") return false;
      } else if (x.name === "not") {
        if (splitTop(x.arg ?? "", ",").some((a) => matchSpecificity(a.trim(), e))) return false;
      } else if (x.name === "is" || x.name === "where") {
        if (!splitTop(x.arg ?? "", ",").some((a) => matchSpecificity(a.trim(), e))) return false;
      } else return false; // :hover, :focus-visible, :empty, ::before …: not static layout
    }
  }
  return true;
}

/** Specificity when `selector` matches `e`, else null. */
function matchSpecificity(selector: string, e: El): number[] | null {
  const parts = compounds(selector);
  if (parts.includes("!")) return null;
  const go = (idx: number, node: El | null | undefined): boolean => {
    if (!node) return false;
    if (!compoundMatches(parts[idx], node)) return false;
    if (idx === 0) return true;
    const comb = parts[idx - 1];
    if (comb === ">") return go(idx - 2, node.parent);
    for (let p = node.parent; p; p = p.parent) if (go(idx - 2, p)) return true;
    return false;
  };
  return go(parts.length - 1, e) ? specificity(selector) : null;
}
