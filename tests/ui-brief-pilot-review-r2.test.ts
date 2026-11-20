/**
 * Pilot review fixes, round 2 (UI-BRIEF): what the independent checker still found on findings 6, 7, 16 and 18.
 *
 * - 6: every disclosure in the facility components carries a chevron; "Sent to Apollo" was still a bare grey label.
 *   Round 3 widens the scan to every <details> under src/: the history "Query", the batch "Why" and the CRM import's
 *   "Sample rows" / "Matched rows" were bare grey labels too; they are now the shared InlineDisclosure.
 * - 7: the facility's "Products and work steps" showed inferred tags as grey dashed "Bagging ?" pills; they now read
 *   as one amber "Not confirmed: …" line (decision 10, V10). The "Unconfirmed" group on the match line is back.
 * - 16: a type the research only inferred never claims a listing, with or without an identity hold.
 * - 18: pressing Retire / Restore moves focus into the confirmation; a failed change returns it to the sending button.
 *
 * No browser: pure models, server renders (react-dom/server) and source checks. Fixtures only.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { FacilityDetail } from "@/lib/api-types";
import { ROUTE_DETAILS_CLOSED, facilityTypeText, routeDetailsReducer, splitFacilityTags, type RouteDetailsState } from "@/components/facility/facilityModel";
import { tsxRenderer } from "./workflow-render-tsx";
import { NOW, callPrepView, facilityDetail, matchReason } from "./ui-brief-render-fixtures";
import { readText } from "./helpers/sourceText";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readText(rel);

const renderFacility = (detail: FacilityDetail, from: string | null = null) =>
  tsxRenderer("src/components/facility/FacilityDetail.tsx")("FacilityBody", { detail, from, onReload: () => {}, onReplace: () => {}, now: NOW });

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

function slice(html: string, from: string, to?: string): string {
  const a = html.indexOf(from);
  expect(a, from).toBeGreaterThan(-1);
  const b = to ? html.indexOf(to, a + from.length) : -1;
  return html.slice(a, b < 0 ? undefined : b);
}

/* ------------------------------------------------------------------ */
/* 6: no bare disclosure anywhere in the components (rounds 2 and 3)   */
/* ------------------------------------------------------------------ */

/** Every .tsx file under a directory. */
function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? tsxFiles(p) : d.name.endsWith(".tsx") ? [p] : [];
  });
}

/** Code without prose: doc comments and JSX comments may name <details> and <summary> in words. */
const stripComments = (src: string) =>
  src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");

/** End (exclusive) of the JSX tag or brace-balanced value that starts at `i`: the first ">" outside braces and strings. */
function tagEnd(src: string, i: number, stop = ">"): number {
  let depth = 0;
  let quote: string | null = null;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (quote) {
      if (ch === quote && src[j - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (stop === "}" && depth === 0) return j + 1;
    } else if (ch === stop && depth === 0) return j + 1;
  }
  return -1;
}

interface Cls {
  name: string;
  css: string;
}
interface Disc {
  where: string;
  details: Cls[];
  summary: Cls[];
  inner: string;
  /** Offsets of the summary's content in the comment-free source. */
  span: [number, number];
  /** The file's CSS modules by import name. */
  modules: Map<string, string>;
}

const cssText = (file: string) => readText(file).replace(/\/\*[\s\S]*?\*\//g, "");
const GLOBALS = cssText("src/app/globals.css");

/** Rules of a stylesheet (media blocks flattened), selectors split and whitespace-normalised. */
function cssRules(css: string): { sel: string[]; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((r) => ({ sel: r[1].split(",").map((x) => x.trim().replace(/\s+/g, " ")), body: r[2] }));
}

/** The classes a tag names, each with the stylesheet that defines it: `s.x` → that CSS module, "x" → globals.css. */
function classesOf(tag: string, modules: Map<string, string>): Cls[] {
  const at = tag.indexOf("className=");
  if (at < 0) return [];
  const v = at + "className=".length;
  const value = tag[v] === '"' ? tag.slice(v, tag.indexOf('"', v + 1) + 1) : tag.slice(v, tagEnd(tag, v, "}"));
  const out: Cls[] = [];
  for (const m of value.matchAll(/\b(\w+)\.([A-Za-z_]\w*)\b/g)) if (modules.has(m[1])) out.push({ name: m[2], css: modules.get(m[1])! });
  const literals = value.replace(/\$\{[^}]*\}/g, " ").match(/"[^"]*"|`[^`]*`|'[^']*'/g) ?? [];
  for (const l of literals) for (const t of l.slice(1, -1).match(/[A-Za-z][\w-]*/g) ?? []) out.push({ name: t, css: GLOBALS });
  return out;
}

/** Every <details> in a file, with its summary (which must be its first child). */
function disclosuresIn(file: string, source = readText(file)): { discs: Disc[]; code: string; summaries: number } {
  const code = stripComments(source);
  const modules = new Map<string, string>();
  for (const m of code.matchAll(/import\s+(\w+)\s+from\s+"(\.{1,2}\/[^"]+\.module\.css)"/g)) modules.set(m[1], cssText(path.resolve(path.dirname(file), m[2])));
  const where = path.relative(ROOT, file).replace(/\\/g, "/");
  const discs: Disc[] = [];
  for (const m of code.matchAll(/<details\b/g)) {
    const dEnd = tagEnd(code, m.index!);
    const lead = /^\s*<summary\b/.exec(code.slice(dEnd));
    if (!lead) {
      // No leading <summary>: the browser draws its own "Details" label, which is never the disclosure cue.
      discs.push({ where: `${where} (no leading <summary>)`, details: [], summary: [], inner: code.slice(dEnd, dEnd + 60), span: [dEnd, dEnd], modules });
      continue;
    }
    const sStart = dEnd + lead[0].length - "<summary".length;
    const sEnd = tagEnd(code, sStart);
    const close = code.indexOf("</summary>", sEnd);
    discs.push({
      where,
      details: classesOf(code.slice(m.index!, dEnd), modules),
      summary: classesOf(code.slice(sStart, sEnd), modules),
      inner: code.slice(sEnd, close),
      span: [sEnd, close],
      modules,
    });
  }
  return { discs, code, summaries: (code.match(/<summary\b/g) ?? []).length };
}

/** The icon chevron: ChevronRight first in the summary, turned a quarter by an `[open]` rule on its class. */
function iconChevron(d: Disc): boolean {
  const first = d.inner.trimStart();
  if (first.startsWith("<DisclosureChevron")) return true; // the shared one (its rule is checked below)
  if (!first.startsWith("<ChevronRight")) return false;
  const [cls] = classesOf(first.slice(0, first.indexOf("/>") + 2), d.modules);
  if (!cls) return false;
  const turned = new RegExp(`\\[open\\].*[ >]\\.${cls.name}$`);
  return cssRules(cls.css).some((r) => r.sel.some((s) => turned.test(s)) && /transform:\s*rotate\(90deg\)/.test(r.body));
}

/** The CSS chevron (.disclosure, Scripts, Route details …): a bordered ::before on the summary, turned when [open]. */
function cssChevron(d: Disc): boolean {
  for (const det of d.details) {
    const rules = cssRules(det.css);
    for (const s of ["summary", ...d.summary.filter((c) => c.css === det.css).map((c) => `.${c.name}`)]) {
      const closed = s === "summary" ? `.${det.name} > summary::before` : `${s}::before`;
      const open = `.${det.name}[open] > ${s}::before`;
      const drawn = rules.some((r) => r.sel.includes(closed) && /border-right:\s*2px solid/.test(r.body) && /border-bottom:\s*2px solid/.test(r.body) && /rotate\(-45deg\)/.test(r.body));
      const turns = rules.some((r) => r.sel.includes(open) && /rotate\(45deg\)/.test(r.body));
      if (drawn && turns) return true;
    }
  }
  return false;
}

/**
 * The two dropdown controls (the header's "More" menu and the match toolbar's "Process" filter pill, beside the
 * toolbar's other ChevronDown expand buttons) keep the dropdown cue: a trailing ChevronDown flipped when open. Any
 * other <details> needs the leading disclosure chevron; a new dropdown has to be added here on purpose.
 */
const DROPDOWNS: Record<string, RegExp> = {
  "header-more": /^\.header-more\[open\] > \.header-more-btn svg$/,
  processFilter: /^\.processFilter\[open\] > summary \.criteriaChevron$/,
};
function dropdownChevron(d: Disc): string | null {
  for (const det of d.details) {
    const sel = DROPDOWNS[det.name];
    if (sel && /<ChevronDown\b/.test(d.inner) && cssRules(det.css).some((r) => r.sel.some((s) => sel.test(s)) && /rotate\(180deg\)/.test(r.body))) return det.name;
  }
  return null;
}

/** "chevron" (the disclosure cue), the dropdown's name, or "bare". */
const cueOf = (d: Disc): string => (d.span[0] === d.span[1] ? "bare" : (dropdownChevron(d) ?? (iconChevron(d) || cssChevron(d) ? "chevron" : "bare")));

describe("finding 6 (rounds 2-3): every <details> in src/components carries the disclosure chevron", () => {
  const files = tsxFiles(path.join(ROOT, "src"));
  const scanned = files.map((file) => ({ file, ...disclosuresIn(file) }));
  const all = scanned.flatMap((s) => s.discs);

  it("each summary leads with a chevron that turns when open: ChevronRight / DisclosureChevron, or the CSS chevron", () => {
    const bare: string[] = [];
    const dropdowns: string[] = [];
    for (const d of all) {
      const cue = cueOf(d);
      if (cue === "bare") bare.push(`${d.where}: ${d.inner.replace(/\s+/g, " ").trim()}`);
      else if (cue !== "chevron") dropdowns.push(`${d.where}: ${cue}`);
    }
    expect(all.length).toBeGreaterThan(30);
    // Every <summary> in the code belongs to a <details> that was checked (none hides in another construct).
    for (const s of scanned) expect(s.summaries, path.relative(ROOT, s.file)).toBe(s.discs.length);
    expect(bare).toEqual([]);
    expect(dropdowns.sort()).toEqual(["src/components/research/SavedSearchView.tsx: processFilter", "src/components/shell/AppHeader.tsx: header-more"]);
  });

  it("the scan bites: the old bare Why / Query / Sample rows markup, a chevron that never turns, or no summary read as bare", () => {
    const file = path.join(ROOT, "src/components/research/Probe.tsx"); // never written: the text is passed in
    const probe = [
      'import s from "./research.module.css";',
      "/* a doc comment may say <details><summary>Words</summary></details> */",
      "export const A = () => (<details className={s.why}><summary>Why</summary><p /></details>);",
      "export const B = () => (<details className={s.queryDisclosure}><summary className=\"small strong muted\">Query</summary></details>);",
      "export const C = () => (<details style={{ marginTop: 6 }}><summary>Sample rows</summary></details>);",
      "export const D = () => (<details className={s.why}><summary><ChevronRight className={s.reason} />Turns never</summary></details>);",
      "export const E = () => (<details className={s.why}><summary>Trailing<ChevronRight className={s.chevron} /></summary></details>);",
      "export const F = () => (<details className={s.historyGroup} onToggle={(e) => e}><summary>History</summary></details>);",
      "export const G = () => (<details className={`disclosure ${s.why}`}><summary>Global</summary></details>);",
      "export const H = () => (<details><summary><DisclosureChevron />Shared</summary></details>);",
      'export const I = () => (<details className="disclosure"><ChevronRight className={s.why} /><p /></details>);',
    ].join("\n");
    const { discs, summaries } = disclosuresIn(file, probe);
    expect(summaries).toBe(8);
    const label = (d: Disc) => (d.where.endsWith("(no leading <summary>)") ? "no summary" : d.inner.replace(/<[^>]+>/g, ""));
    expect(discs.map((d) => `${label(d)}: ${cueOf(d)}`)).toEqual([
      "Why: bare",
      "Query: bare",
      "Sample rows: bare",
      "Turns never: bare",
      "Trailing: bare",
      "History: chevron",
      "Global: chevron",
      "Shared: chevron",
      "no summary: bare",
    ]);
  });

  it("the shared compact disclosure: InlineDisclosure leads its summary with DisclosureChevron, turned by one global rule", () => {
    const ui = stripComments(read("src/components/ui/index.tsx"));
    expect(ui).toContain('return <ChevronRight size={size} aria-hidden className="disclosure-chevron" />;');
    expect(ui).toMatch(/<details \{\.\.\.details\} className=\{className \? `disclosure-sm \$\{className\}` : "disclosure-sm"\}>\s*<summary>\s*<DisclosureChevron \/>\s*\{summary\}\s*<\/summary>/);
    const rules = cssRules(GLOBALS);
    const rule = (sel: string) => rules.filter((r) => r.sel.includes(sel)).map((r) => r.body.replace(/\s+/g, " ").trim());
    expect(rule("details[open] > summary > .disclosure-chevron")).toEqual(["transform: rotate(90deg);"]);
    // The summary is a control: inline-flex with the chevron, a 32px target (44px on phones), a hover state.
    expect(rule(".disclosure-sm > summary")[0]).toMatch(/display: inline-flex;.*min-height: 32px;/);
    expect(rule(".disclosure-sm > summary")).toContainEqual("min-height: 44px;");
    expect(rule(".disclosure-sm > summary:hover")).toEqual(["color: var(--text);"]);
  });

  it("every summary is a control with the visible focus ring: pointer cursor, and no rule takes the outline away", () => {
    const rules = cssRules(GLOBALS);
    expect(rules.find((r) => r.sel.includes(":focus-visible"))?.body).toMatch(/outline:\s*2px solid var\(--focus\);\s*outline-offset:\s*2px;/);
    expect(rules.find((r) => r.sel.includes("details > summary"))?.body).toMatch(/cursor:\s*pointer;/);
    const summaryClasses = new Set(all.flatMap((d) => d.summary.map((c) => c.name)));
    const walk = (p: string): string[] => fs.readdirSync(p, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(p, e.name)) : e.name.endsWith(".css") ? [path.join(p, e.name)] : []));
    const sheets = walk(path.join(ROOT, "src"));
    expect(sheets.length).toBeGreaterThan(5);
    const hides: string[] = [];
    for (const sheet of sheets) {
      for (const r of cssRules(cssText(sheet))) {
        const onSummary = r.sel.some((s) => /summary/i.test(s) || [...summaryClasses].some((c) => new RegExp(`\\.${c}\\b`).test(s)));
        if (onSummary && (/outline(-width)?:\s*(none|0)\b/.test(r.body) || /cursor:\s*(default|auto|text)\b/.test(r.body))) hides.push(`${path.relative(ROOT, sheet)}: ${r.sel.join(", ")}`);
      }
    }
    expect(summaryClasses.size).toBeGreaterThan(3);
    expect(hides).toEqual([]);
  });

  it("chevrons only on disclosures (B12): every ChevronRight / DisclosureChevron sits inside a <summary>", () => {
    const stray: string[] = [];
    for (const s of scanned) {
      for (const m of s.code.matchAll(/<(ChevronRight|DisclosureChevron)\b/g)) {
        const inSummary = s.discs.some((d) => m.index! >= d.span[0] && m.index! < d.span[1]);
        const isTheSharedOne = s.code.slice(m.index!).startsWith('<ChevronRight size={size} aria-hidden className="disclosure-chevron" />');
        if (!inSummary && !isTheSharedOne) stray.push(`${path.relative(ROOT, s.file)}: ${s.code.slice(m.index!, m.index! + 60)}`);
      }
      if (!s.file.endsWith(path.join("ui", "index.tsx"))) expect(s.code, path.relative(ROOT, s.file)).not.toContain("disclosure-chevron");
    }
    expect(stray).toEqual([]);
  });

  it("the history Query, the batch Why and the CRM Sample / Matched rows are InlineDisclosures (no bare grey label left)", () => {
    expect(read("src/components/research/ResearchLists.tsx")).toContain("<InlineDisclosure summary={QUERY_LABEL} className={s.queryDisclosure}>");
    expect(read("src/components/research/BatchTable.tsx")).toContain('<InlineDisclosure summary="Why" className={s.why}>');
    const crm = read("src/components/settings/CrmImport.tsx");
    expect(crm).toContain('<InlineDisclosure summary="Sample rows" style={{ marginTop: 6 }}>');
    expect(crm).toMatch(/<InlineDisclosure\s+className=\{s\.matchGroup\}\s+summary=\{\s*<>\s*Matched rows <span className="tnum">\(\{counts\.matched\}\)<\/span>\s*<\/>\s*\}\s*>/);
    expect(crm).not.toContain('<summary className="small strong muted">');
    // The old per-module summary looks are gone, so they cannot override the shared one.
    const research = cssText("src/components/research/research.module.css");
    expect(research).not.toMatch(/\.(why|queryDisclosure) > summary \{/);
  });

  it("rendered: the batch cell's Why is a disclosure whose summary leads with the turning chevron and reads 'Why'", () => {
    const cell = { label: "Live pending", detail: null, icon: "queued", tone: "neutral", href: null, reason: "Waiting for the search provider.", retryRunId: null, saved: null, busy: false };
    const html = tsxRenderer("src/components/research/BatchTable.tsx")("StateCell", { cell, context: "Acme Foods company brief" });
    const m = /<details class="disclosure-sm [^"]+"><summary>(<svg[^>]*>)[\s\S]*?<\/svg>Why<\/summary><p class="[^"]+">Waiting for the search provider\.<\/p><\/details>/.exec(html);
    expect(m, html).not.toBeNull();
    // The chevron is decoration: hidden from assistive tech, so the summary's name stays "Why".
    expect(m![1]).toContain("lucide-chevron-right");
    expect(m![1]).toContain("disclosure-chevron");
    expect(m![1]).toContain('aria-hidden="true"');
    expect(html).not.toMatch(/<details[^>]*\sopen/);
  });

  it("Sent to Apollo is a sub-disclosure with the chevron, its query indented under it", () => {
    const src = read("src/components/facility/EnrichPanel.tsx");
    expect(src).toMatch(/<details className=\{f\.subDisc\} data-field="sent-to-apollo">\s*<summary>\s*<ChevronRight size=\{ICON\} aria-hidden className=\{f\.chevron\} \/>\s*Sent to Apollo\s*<\/summary>\s*<div className=\{f\.subDiscBody\}>/);
    expect(src).not.toMatch(/<summary className="small faint">/);
  });
});

/* ------------------------------------------------------------------ */
/* 7: inferred tags in amber with their words                          */
/* ------------------------------------------------------------------ */

describe("finding 7 (round 2): inferred tags are one amber 'Not confirmed' line, never grey dashed pills", () => {
  const tags: FacilityDetail["tags"] = [
    { kind: "product", value: "bread", status: "published" },
    { kind: "work_step", value: "case packing", status: "published", acceptance: "weak" },
    { kind: "work_step", value: "Bagging", status: "hypothesis" },
    { kind: "work_step", value: "Manual case packing ?", status: "hypothesis" },
    { kind: "work_step", value: "bagging", status: "hypothesis" },
    { kind: "product", value: "Snack bars", status: "hypothesis" },
  ];

  it("splitFacilityTags keeps supported tags and names each inferred one once, with its kind, without a '?'", () => {
    const { supported, unconfirmed } = splitFacilityTags(tags);
    expect(supported.map((t) => t.value)).toEqual(["bread", "case packing"]);
    expect(unconfirmed).toEqual(["Bagging (work step)", "Manual case packing (work step)", "Snack bars (product)"]);
    expect(splitFacilityTags([])).toEqual({ supported: [], unconfirmed: [] });
  });

  it("rendered: supported tags stay tags; the inferred ones read as the amber Uncertain line, no '?' and no dashed pill", () => {
    const html = renderFacility(facilityDetail({ tags }));
    const disc = slice(html, '<summary id="tags-h"', "</details>");
    // The count is what the rep sees: the repeated "bagging" is named once.
    expect(text(disc)).toContain("Products and work steps (5)");
    const list = slice(disc, 'aria-label="Tags"', "</ul>");
    // Two plain tags (one class each: no uncertainty modifier), the weak one keeping its words.
    expect([...list.matchAll(/<li class="([^"]+)">/g)].map((m) => m[1].trim().split(/\s+/).length)).toEqual([1, 1]);
    expect(text(list)).toContain("product bread");
    expect(text(list)).toContain("work step case packing · weak evidence");
    expect(text(list)).not.toMatch(/bagging|snack bars/i);
    // Round 3: the tag line is the same named "Unconfirmed" group as every other "Not confirmed: …" line (V10).
    expect(disc).toMatch(
      /<p class="[^"]+" role="group" aria-label="Unconfirmed" data-field="unconfirmed-tags"><span class="uncertain"><svg[\s\S]*?<\/svg><span>Not confirmed: Bagging \(work step\) · Manual case packing \(work step\) · Snack bars \(product\)<\/span><\/span><\/p>/,
    );
    expect(text(disc)).not.toMatch(/\?/);
    expect(disc).not.toContain('<span aria-hidden="true">?</span>');
    expect(read("src/components/facility/facility.module.css")).not.toMatch(/\.tagQ\b/);
  });

  it("a record with only inferred tags shows the line alone (no empty tag list)", () => {
    const html = renderFacility(facilityDetail({ tags: [{ kind: "work_step", value: "case packing", status: "hypothesis" }] }));
    const disc = slice(html, '<summary id="tags-h"', "</details>");
    expect(disc).not.toContain('aria-label="Tags"');
    expect(text(disc)).toContain("Not confirmed: case packing (work step)");
  });

  it("the match line is again the named 'Unconfirmed' group, holding the one amber line", () => {
    const d = facilityDetail({ callPrep: callPrepView(), matchReasons: [matchReason("ss_snack", { unconfirmed: ["Bagging?", "Case packing?"] })] });
    const match = slice(renderFacility(d, "search:ss_snack"), 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"');
    const group = slice(match, 'role="group" aria-label="Unconfirmed"', "</p>");
    expect(text(group)).toContain("Not confirmed: Bagging · Case packing");
  });
});

/* ------------------------------------------------------------------ */
/* 16: the wording follows where the type came from                    */
/* ------------------------------------------------------------------ */

describe("finding 16 (round 2): an inferred type never claims a listing, even under an identity hold", () => {
  it("hypothesis type + identity hold: 'possibly a distribution center · identity unresolved'", () => {
    expect(facilityTypeText({ facilityType: "distribution_center", facilityTypeStatus: "hypothesis", typeConfirmed: false, typeBasis: "identity_unresolved" })).toEqual({
      text: "Type unconfirmed (possibly a distribution center · identity unresolved)",
      unconfirmed: true,
    });
    // The same record without the hold: the same source wording, only the reason differs.
    expect(facilityTypeText({ facilityType: "distribution_center", facilityTypeStatus: "hypothesis", typeConfirmed: false, typeBasis: null }).text).toBe(
      "Type unconfirmed (possibly a distribution center)",
    );
  });

  it("'listing says' only for a type a published source gave; a rep- or call-recorded type is not a listing either", () => {
    expect(facilityTypeText({ facilityType: "production_plant", facilityTypeStatus: "published", typeConfirmed: false, typeBasis: "identity_unresolved" }).text).toBe(
      "Type unconfirmed (listing says production plant · identity unresolved)",
    );
    expect(facilityTypeText({ facilityType: "production_plant", facilityTypeStatus: "rep_confirmed", typeConfirmed: false, typeBasis: "identity_unresolved" }).text).toBe(
      "Type unconfirmed (possibly a production plant · identity unresolved)",
    );
    expect(facilityTypeText({ facilityType: "production_plant", facilityTypeStatus: "call_confirmed", typeConfirmed: false, typeBasis: "weak_only" }).text).toBe(
      "Type unconfirmed (possibly a production plant · weak evidence)",
    );
    // No origin given: no listing is assumed.
    expect(facilityTypeText({ facilityType: "production_plant", typeConfirmed: false, typeBasis: "weak_only" }).text).not.toMatch(/listing says/);
  });

  it("rendered: the inferred returns center under an identity hold reads 'possibly', in and out of call prep", () => {
    const fac = { facilityType: "distribution_center" as const, facilityTypeStatus: "hypothesis" as const, typeConfirmed: false, typeBasis: "identity_unresolved" as const };
    const fallback = renderFacility(facilityDetail({}, fac));
    const site = slice(fallback, 'data-prep="site"', 'data-prep="route"');
    expect(text(site)).toContain("Type unconfirmed (possibly a distribution center · identity unresolved)");
    const withPrep = text(slice(renderFacility(facilityDetail({ callPrep: callPrepView() }, fac)), 'id="call-prep"', 'aria-labelledby="match-h"'));
    expect(withPrep).toContain("Type unconfirmed (possibly a distribution center · identity unresolved)");
    expect(text(fallback)).not.toMatch(/listing says/);
  });
});

/* ------------------------------------------------------------------ */
/* 18: focus has somewhere to go at every step                         */
/* ------------------------------------------------------------------ */

describe("finding 18 (round 2): the confirmation takes focus; a failed change gives it back to the sending button", () => {
  const run = (...events: Parameters<typeof routeDetailsReducer>[1][]) => events.reduce<RouteDetailsState>(routeDetailsReducer, ROUTE_DETAILS_CLOSED);

  it("Retire or an everyone-Restore names the confirmation as the next focus (the pressed button is about to unmount)", () => {
    expect(run({ type: "toggle", open: true }, { type: "confirm", kind: "retire" }).focus).toBe("confirm");
    expect(run({ type: "toggle", open: true }, { type: "confirm", kind: "restore" }).focus).toBe("confirm");
  });

  it("a failed Retire route / Restore number keeps the confirmation open and returns focus to its sending button", () => {
    const s = run({ type: "toggle", open: true }, { type: "confirm", kind: "retire" }, { type: "focused" }, { type: "failed" });
    expect(s).toEqual({ open: true, confirming: "retire", focus: "submit" });
  });

  it("a failed Restore with no confirmation returns focus to the Restore button", () => {
    expect(run({ type: "toggle", open: true }, { type: "failed" })).toEqual({ open: true, confirming: null, focus: "action" });
  });
});
