// Pilot BEFORE / AFTER capture for the usability pass and the visual redesign (docs/pilot/*.md), on the SAME records.
//
//   node scripts/acceptance/pilot-capture.mjs --db <sqlite to copy> --out <dir> [--sizes 1366x768,840x900,390x844]
//   options: --populated-from <dir>  copy that folder's *.png (e.g. test-results/acceptance/r2c) to <out>/populated and
//                                    read its populated.json (research-to-call.mjs) for the "Calls (populated)" targets
//            --check                 evaluate the docs/pilot/IMPLEMENTATION_PLAN.md E2 targets, write <out>/targets.json
//                                    and exit 1 on any miss (also on page errors or a blocked non-GET request)
//            --zoom <pct>            second pass at that root font size (e.g. 125): overlap / scroll / caveat checks
//            --long-names            rename one eligible snack facility to an invented 80+-character name in the TEMP
//                                    copy before the server starts (never the source)
//            --before <dir>          BEFORE captures for <out>/comparison.html (default test-results/pilot-before)
//            --keep-db               keep the temp copy for inspection (its path is printed)
//
// What it does (needs a production build: `npm run build`; it never builds):
//  1. Hashes --db, copies it with the SQLite backup API from a READONLY connection into a new folder under
//     os.tmpdir(), and hashes --db again (the run fails if the source changed). The source is never opened for writing,
//     so --db may be a copy of the rep's workspace; ./data is only ever read that way.
//  2. Starts `next start` on a free port (never 3000) against the temp copy, with every provider key blank.
//  3. VIEW-ONLY in Chrome/Edge via playwright-core: every request other than GET/HEAD/OPTIONS is aborted and listed,
//     except the Calls screen's own on-load POST /api/queue/block (it opens the block the screen shows; it runs against
//     the temp copy and is listed under allowedWrites). The script ticks one checkbox and opens the campaign dialog,
//     then presses Escape: nothing is submitted.
//  4. At each size, for each page, saves <page>--<W>x<H>.png (first view) and <page>--<W>x<H>--full.png and records
//     measurements and visible texts to <out>/measurements.json (raw API views in <out>/api/):
//       research     page height; y of "Reference companies"; each reference row's texts, links, counts and
//                    provenance/date strings ("Live research · Nov 19, 2026" counted per row and on the page); y of
//                    every "Research a company" / "Find similar plants" control or heading; history rows
//       snack        (the search whose reference is "Mary…") y of the first facility; per eligible row: name, city, fit
//                    sentence, match-kind label, route type, phone, "Ask for", details control label, the (possibly
//                    hidden) opening question, and whether name+fit+route+role all sit inside the first viewport;
//                    y of filters / glossary / criteria; header vs row x positions; then Firebrand selected (selection
//                    bar: height, texts, does it cover the last row) and the Add to campaign dialog (texts, buttons;
//                    closed with Escape, never submitted) -> snack-selected--*, snack-dialog--* screenshots
//       fulfillment, protein   (references "World Pantry…" and "True Story…") first-screen texts, actions, the
//                    zero-result / held-only message and how each held row looks
//       firebrand    the facility record as the snack row links it: y of phone, route type, "Ask for", opener,
//                    next action, "Why it's on your list"; call-prep texts; the route relabel note; question texts
//       directory    the "Best NN … Bakeries" directory record: first-screen texts, "Production plant · Published",
//                    identity question
//       brief        Mary's brief first view; then the Evidence disclosure opened: source rows, excerpts visible
//                    without further clicks, literal Markdown links, "meta-og" text, adjacent repeated sources, titles
//                    -> brief-evidence--* screenshots
//       calls, campaigns, handoffs, metrics, settings, workflow   first-view texts; x of the empty-state heading vs h1
//
// Selectors are text / role / href / data-field based, so the same script measures a redesigned UI; anything not
// found is recorded as "absent" (or visible:false when it is in the DOM but not rendered), never thrown.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { ROOT, assertTempDb, eligibleOf, findChrome, makeClient, requireBuild } from "./lib.mjs";
import { startServer, tempDir } from "../lib/server.mjs";

/* ------------------------------------------------------------------ */
/* Arguments and safety                                                */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const arg = (name, dflt = undefined) => {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(name);
if (flag("--help") || flag("-h") || !arg("--db") || !arg("--out")) {
  console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
  process.exit(flag("--help") || flag("-h") ? 0 : 2);
}
const SRC_DB = path.resolve(arg("--db"));
const OUT = path.resolve(arg("--out"));
const POPULATED_FROM = arg("--populated-from") ? path.resolve(arg("--populated-from")) : null;
const KEEP_DB = flag("--keep-db");
const CHECK = flag("--check");
const ZOOM = arg("--zoom") ? Number(arg("--zoom")) : null;
const LONG_NAMES = flag("--long-names");
const BEFORE_DIR = path.resolve(arg("--before", path.join(ROOT, "test-results", "pilot-before")));
const LONG_NAME = "Northwind Harbor Artisan Snack and Specialty Bakery Cooperative Production and Packing Plant — Pier Nine Annex";
const SIZES = (arg("--sizes", "1366x768,840x900,390x844") ?? "")
  .split(",")
  .map((s) => s.trim().match(/^(\d+)x(\d+)$/))
  .filter(Boolean)
  .map((m) => ({ width: Number(m[1]), height: Number(m[2]), key: `${m[1]}x${m[2]}` }));

const DATA_DIR = path.join(ROOT, "data").toLowerCase();
if (OUT.toLowerCase().startsWith(DATA_DIR)) {
  console.error("Refusing to write captures under ./data");
  process.exit(2);
}
if (!fs.existsSync(SRC_DB)) {
  console.error(`--db not found: ${SRC_DB}`);
  process.exit(2);
}
const buildId = requireBuild();
const executablePath = findChrome();
if (!executablePath) {
  console.error("No Chrome/Edge found; set CHROME_PATH");
  process.exit(2);
}
fs.mkdirSync(path.join(OUT, "api"), { recursive: true });
const writeJson = (rel, data) => fs.writeFileSync(path.join(OUT, rel), JSON.stringify(data, null, 2));
const log = (...a) => console.log(...a);
const sha256 = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A consistent copy of `src` from a READONLY connection (the backup API never writes the source). */
async function copyDb(src, dest) {
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(src, { readonly: true, fileMustExist: true });
  try {
    await db.backup(dest);
  } finally {
    db.close();
  }
}

/* ------------------------------------------------------------------ */
/* In-page helpers (installed on every document; self-contained)       */
/* ------------------------------------------------------------------ */

function installLib() {
  if (window.__pc) return;
  const pc = {};
  pc._hidden = new WeakMap();
  pc.reset = () => {
    pc._hidden = new WeakMap();
  };
  pc.norm = (s) =>
    String(s ?? "")
      .replace(/[\u2018\u2019\u02bc]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/\s+/g, " ")
      .trim();
  pc.re = (p) => (p instanceof RegExp ? new RegExp(p.source, p.flags.replace("g", "")) : new RegExp(p.source ?? p, (p.flags ?? "i").replace("g", "")));
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|svg|path|g|circle|line|rect|polyline|polygon)$/i;
  const clipHidden = (el, cs) =>
    (cs.position === "absolute" || cs.position === "fixed") &&
    ((cs.clip && cs.clip !== "auto" && /rect\(0(px)?,? ?0(px)?,? ?0(px)?,? ?0(px)?\)/.test(cs.clip)) || cs.clipPath === "inset(50%)");
  pc.selfHidden = (el) => {
    if (el.classList?.contains("sr-only")) return true;
    // Chrome still lays out a closed <details>' content (content-visibility), so rects alone do not tell.
    const p = el.parentElement;
    if (p && p.tagName === "DETAILS" && !p.open && !(el.tagName === "SUMMARY" && p.querySelector(":scope > summary") === el)) return true;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || cs.contentVisibility === "hidden") return true;
    if (parseFloat(cs.opacity) === 0) return true;
    return clipHidden(el, cs);
  };
  pc.hidden = (el) => {
    if (!el || el === document.documentElement || el === document.body) return false;
    if (pc._hidden.has(el)) return pc._hidden.get(el);
    const v = pc.selfHidden(el) || pc.hidden(el.parentElement);
    pc._hidden.set(el, v);
    return v;
  };
  pc.rendered = (el) => {
    if (!el?.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    return r.width > 1 && r.height > 1 && !pc.hidden(el);
  };
  pc.box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom + scrollY), right: Math.round(r.right + scrollX) };
  };
  pc.vrect = (el) => {
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) };
  };
  /** Inside the first viewport (measured at scrollY = 0, so document y = viewport y). */
  pc.inFirstView = (b) => !!b && b.y >= 0 && b.bottom <= innerHeight && b.x >= -1 && b.right <= innerWidth + 1;
  /** Visible text of an element: innerText without visually hidden (sr-only / clipped) descendants. */
  pc.vis = (el) => {
    if (!el) return "";
    let t = el.innerText ?? el.textContent ?? "";
    for (const d of el.querySelectorAll("*")) {
      if (d.classList?.contains("sr-only") || clipHidden(d, getComputedStyle(d))) {
        const ht = d.innerText;
        if (ht) t = t.replace(ht, " ");
      }
    }
    return pc.norm(t);
  };
  /** Rendered text runs, grouped into visual lines ({y, x, text}; " | " marks a column gap). */
  pc.lines = (root = document.body, { minY = -Infinity, maxY = Infinity, max = 400 } = {}) => {
    if (!root) return [];
    const items = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const raw = n.textContent.replace(/\s+/g, " ");
      if (!raw.trim()) continue;
      const el = n.parentElement;
      if (!el || SKIP.test(el.tagName) || pc.hidden(el)) continue;
      range.selectNodeContents(n);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
      if (!rects.length) continue;
      const r = rects[0];
      const y = Math.round(r.top + scrollY);
      if (y < minY || y >= maxY) continue;
      items.push({ y, x: Math.round(r.left + scrollX), right: Math.round((rects.length > 1 ? rects[rects.length - 1] : r).right + scrollX), h: Math.round(r.height), t: raw });
    }
    items.sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
      const last = lines[lines.length - 1];
      const c = it.y + it.h / 2;
      if (last && Math.abs(c - last.c) <= Math.max(4, Math.min(last.h, it.h) * 0.6)) last.parts.push(it);
      else lines.push({ y: it.y, c, h: it.h, parts: [it] });
    }
    return lines.slice(0, max).map((l) => {
      const parts = l.parts.sort((a, b) => a.x - b.x);
      let s = "";
      let prev = null;
      for (const p of parts) {
        if (prev) {
          const gap = p.x - prev.right;
          s += gap < 1.5 ? "" : gap < 28 ? " " : " | ";
        }
        s += p.t;
        prev = p;
      }
      return { y: l.y, x: parts[0].x, text: pc.norm(s) };
    });
  };
  pc.vtext = (root) => pc.lines(root, { max: 5000 }).map((l) => l.text).join("\n");
  pc.all = (root = document.body) => [...root.querySelectorAll("*")].filter((el) => !SKIP.test(el.tagName));
  /** Deepest elements whose text matches (textContent, so hidden text is found too). */
  pc.findEls = (pat, { root = document.body, visibleOnly = true } = {}) => {
    const re = pc.re(pat);
    const hits = pc.all(root).filter((el) => re.test(pc.norm(el.textContent)));
    const deepest = hits.filter((el) => ![...el.children].some((c) => re.test(pc.norm(c.textContent))));
    const out = visibleOnly ? deepest.filter(pc.rendered) : deepest;
    return out.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  };
  /** Elements whose whole visible text matches an anchored pattern (headings, buttons, links, summaries, labels). */
  pc.labelEls = (pat, { root = document.body, maxLen = 160 } = {}) => {
    const re = pc.re(pat);
    const loose = new RegExp(re.source.replace(/^\^/, "").replace(/\$$/, ""), re.flags);
    const cands = pc.all(root).filter((el) => {
      const t = pc.norm(el.textContent);
      return t.length <= maxLen * 3 && loose.test(t) && pc.rendered(el);
    });
    const hits = cands.filter((el) => {
      const v = pc.vis(el);
      return v.length <= maxLen && re.test(v);
    });
    const deep = hits.filter((el) => !hits.some((o) => o !== el && el.contains(o) && pc.vis(o) === pc.vis(el)));
    return deep.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  };
  /** Text of a hidden element: its text nodes joined with " | " (textContent would run words together). */
  pc.hiddenText = (el) => {
    const parts = [];
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = pc.norm(n.textContent);
      if (t && !SKIP.test(n.parentElement?.tagName ?? "")) parts.push(t);
    }
    return parts.join(" | ").replace(/ \| ([,.;:)]|·)/g, " $1");
  };
  pc.desc = (el, extra = {}) => {
    if (!el) return { found: "absent" };
    const visible = pc.rendered(el);
    const text = (visible ? pc.vis(el) : pc.hiddenText(el)).slice(0, 400);
    if (!visible) return { found: "hidden", visible: false, tag: el.tagName.toLowerCase(), text, inClosedDetails: !!el.closest("details:not([open])"), ...extra };
    const b = pc.box(el);
    return { found: "visible", visible: true, tag: el.tagName.toLowerCase(), text, ...b, inFirstView: pc.inFirstView(b), ...extra };
  };
  pc.controls = (root = document.body, { visibleOnly = true, max = 80 } = {}) => {
    if (!root) return [];
    const els = [...root.querySelectorAll('a[href], button, summary, [role="button"], [role="link"], [role="tab"], [role="checkbox"], input:not([type="hidden"]), select, textarea')];
    return els
      .filter((el) => (visibleOnly ? pc.rendered(el) || (el.type === "checkbox" && pc.rendered(el.parentElement)) : true))
      .slice(0, max)
      .map((el) => {
        const b = pc.rendered(el) ? pc.box(el) : el.parentElement && pc.rendered(el.parentElement) ? pc.box(el.parentElement) : null;
        const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
        return {
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute("type") ?? undefined,
          text: pc.vis(el).slice(0, 160) || undefined,
          name: (el.getAttribute("aria-label") || pc.norm(el.textContent) || el.getAttribute("title") || "").slice(0, 160) || undefined,
          label: label ? pc.vis(label) : undefined,
          href: el.getAttribute("href") ?? undefined,
          expanded: el.getAttribute("aria-expanded") ?? (el.tagName === "SUMMARY" ? String(!!el.parentElement?.open) : undefined),
          disabled: el.disabled || el.getAttribute("aria-disabled") === "true" || undefined,
          checked: el.type === "checkbox" ? el.checked : undefined,
          value: ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) && el.type !== "checkbox" ? el.value : undefined,
          placeholder: el.getAttribute("placeholder") ?? undefined,
          ...(b ? { x: b.x, y: b.y, bottom: b.bottom, inFirstView: pc.inFirstView(b) } : { visible: false }),
        };
      });
  };
  const ROWLIKE = 'li, tr, [role="row"], [role="listitem"], [data-result], article';
  /**
   * The row of `anchor`: its nearest row-like ancestor (li, tr, [role=row], [data-result], article) within 8 levels,
   * else the largest ancestor that holds no other row's (visible) anchor.
   */
  pc.rowOf = (anchor, others) => {
    const rowLike = anchor.closest(ROWLIKE);
    if (rowLike) {
      let depth = 0;
      for (let e = anchor; e && e !== rowLike; e = e.parentElement) depth++;
      if (depth <= 8) return rowLike;
    }
    const vis = others.filter((o) => o && o !== anchor && pc.rendered(o));
    let cur = anchor;
    for (let i = 0; i < 12 && cur.parentElement && cur.parentElement !== document.body; i++) {
      const p = cur.parentElement;
      if (p.tagName === "MAIN" || vis.some((o) => p.contains(o))) return cur;
      cur = p;
    }
    return cur;
  };
  /** The smallest visible element in `root` whose own visible text matches (shortest text wins). */
  pc.smallest = (pat, { root = document.body, maxLen = 160 } = {}) => {
    const re = pc.re(pat);
    const loose = new RegExp(re.source.replace(/^\^/, "").replace(/\$$/, ""), re.flags);
    return (
      pc
        .all(root)
        .filter((el) => loose.test(pc.norm(el.textContent)) && pc.rendered(el))
        .map((el) => ({ el, t: pc.vis(el) }))
        .filter((c) => c.t.length <= maxLen && re.test(c.t))
        .sort((a, b) => a.t.length - b.t.length)[0]?.el ?? null
    );
  };
  /** Spoken questions ("How do …?") inside a text, after any label such as 'Opening question: "'. */
  pc.QUESTION_RE = /(?:^|["“:]\s*|\.\s+)((?:How|What|Who|Whom|Which|When|Where|Why|Is|Are|Do|Does|Did|Can|Could|Would|Will|Should|Have|Has)\b[^?]{8,300}\?)/;
  pc.PROV_RE = /(Live research|Saved public record|Entered by rep|Learned on a call|CRM import|Apollo|Fixture \(test data\))\s*·\s*([A-Z][a-z]{2,8}\.? \d{1,2}, \d{4})/g;
  pc.provenance = (text) => {
    const by = {};
    for (const m of String(text).matchAll(pc.PROV_RE)) by[`${m[1]} · ${m[2]}`] = (by[`${m[1]} · ${m[2]}`] ?? 0) + 1;
    return { total: Object.values(by).reduce((a, b) => a + b, 0), byString: by };
  };
  /**
   * What a screen marks as unconfirmed (V10): each "Unconfirmed" group holds one amber line, "Not confirmed: A · B",
   * the same on the facility page, the brief, a match row and Calls. Returns its items, each once, without the label.
   */
  pc.UNCONFIRMED_GROUP = '[role="group"][aria-label="Unconfirmed"]';
  pc.unconfirmed = (root) => [
    ...new Set(
      [...root.querySelectorAll(pc.UNCONFIRMED_GROUP)].flatMap((g) =>
        pc
          .norm(g.textContent)
          .replace(/^Not confirmed:\s*/, "")
          .split(" · ")
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ),
  ];
  pc.common = () => {
    pc.reset();
    const h1 = [...document.querySelectorAll("h1")].filter(pc.rendered)[0];
    return {
      url: location.pathname + location.search,
      title: document.title,
      viewport: { width: innerWidth, height: innerHeight },
      pageHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
      overflowX: document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth : false,
      h1: pc.desc(h1),
      firstView: pc.lines(document.body, { maxY: innerHeight, max: 150 }),
    };
  };
  window.__pc = pc;
}

/* ------------------------------------------------------------------ */
/* Page measurements (run in the page; each takes a JSON spec)         */
/* ------------------------------------------------------------------ */

function measureResearch(spec) {
  const pc = window.__pc;
  const out = pc.common();
  const head = pc.labelEls(/^reference companies$/i)[0] ?? pc.findEls(/reference compan/i)[0];
  out.referenceHeading = pc.desc(head);
  const section = head ? head.closest("section") ?? head.parentElement : null;
  out.referenceSection = section ? { ...pc.desc(section, {}), text: undefined, lines: pc.lines(section).map((l) => l.text) } : { found: "absent" };
  const root = section ?? document.body;
  const anchors = spec.refNames.map((n) => {
    const re = new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]"), "i");
    return pc.findEls(re, { root })[0] ?? null;
  });
  out.referenceRows = spec.refNames.map((name, i) => {
    const a = anchors[i];
    if (!a) return { name, found: "absent" };
    const row = pc.rowOf(a, anchors);
    const text = pc.vtext(row);
    const b = pc.box(row);
    return {
      name,
      found: "visible",
      y: b.y,
      height: b.h,
      inFirstView: pc.inFirstView(b),
      lines: pc.lines(row).map((l) => l.text),
      links: pc.controls(row).map((c) => ({ text: c.text, name: c.name, href: c.href, y: c.y })),
      provenance: pc.provenance(text),
      dates: text.match(/[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4}/g) ?? [],
      counts: text.match(/\b(?:view\s+|review\s+)?\d+\s+(?:more\s+)?(?:saved\s+)?(?:eligible|matches?|need(?:s)?\s+review|in\s+review|held|records?)\b/gi) ?? [],
    };
  });
  out.referenceRows.sort((a, b) => (a.y ?? 1e9) - (b.y ?? 1e9));
  const pageText = pc.vtext(document.body);
  out.provenanceOnPage = pc.provenance(pageText);
  out.provenanceInReferenceSection = section ? pc.provenance(pc.vtext(section)) : null;
  const where = (els) => els.map((el) => pc.desc(el)).map(({ tag, text, x, y, inFirstView }) => ({ tag, text, x, y, inFirstView }));
  out.researchCompany = where(pc.labelEls(/^research a company\b.{0,20}$/i));
  out.findSimilarPlants = where(pc.labelEls(/^find (similar |other |local )?plants\b.{0,20}$/i));
  const hist = pc.labelEls(/^(research )?history$/i).find((el) => /^H[1-4]$/.test(el.tagName)) ?? pc.labelEls(/history/i).find((el) => /^H[1-4]$/.test(el.tagName));
  out.historyHeading = pc.desc(hist);
  const hs = hist ? hist.closest("section") ?? hist.parentElement : null;
  out.history = hs
    ? {
        summaries: [...hs.querySelectorAll("summary, [aria-expanded]")].map((el) => ({ text: pc.vis(el) || pc.norm(el.textContent), open: el.tagName === "SUMMARY" ? !!el.parentElement.open : el.getAttribute("aria-expanded") })),
        rows: [...hs.querySelectorAll("a[href]")].map((a) => {
          const v = pc.rendered(a);
          return { text: (v ? pc.vis(a) : pc.hiddenText(a)).slice(0, 600), title: a.querySelector("[title]")?.getAttribute("title")?.slice(0, 300) ?? undefined, href: a.getAttribute("href"), visible: v, y: v ? pc.box(a).y : undefined };
        }),
      }
    : { found: "absent" };
  out.controls = pc.controls(document.querySelector("main") ?? document.body).map(({ tag, text, href, y, inFirstView }) => ({ tag, text, href, y, inFirstView }));
  return out;
}

function measureMatches(spec) {
  const pc = window.__pc;
  const out = pc.common();
  const main = document.querySelector("main") ?? document.body;
  const anchorOf = (r) => {
    const links = [...document.querySelectorAll(`a[href*="/facilities/${r.facilityId}"]`)];
    const vis = links.filter((a) => pc.rendered(a) && !a.closest('[data-field="details"]'));
    if (vis.length) return { el: vis[0], how: "link" };
    const byName = pc.findEls(new RegExp(r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), { root: main });
    if (byName.length) return { el: byName[0], how: "name" };
    if (links.length) return { el: links[0], how: "hidden-link" };
    const hiddenName = pc.findEls(new RegExp(r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), { root: main, visibleOnly: false });
    return hiddenName.length ? { el: hiddenName[0], how: "hidden-name" } : null;
  };
  const anchors = spec.results.map(anchorOf);
  const others = anchors.filter((a) => a && !a.how.startsWith("hidden")).map((a) => a.el);
  const routeRe = new RegExp(`^(${spec.routeLabels.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");
  const kindRe = new RegExp(`^(${spec.kindLabels.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");
  const phoneRe = /\(\d{3}\)\s?\d{3}-\d{4}|\b\d{3}[-.]\d{3}[-.]\d{4}\b/;
  const within = (row, re, { visibleOnly = true } = {}) => pc.findEls(re, { root: row, visibleOnly })[0] ?? null;
  const rowInfo = (r, i) => {
    const a = anchors[i];
    if (!a) return { name: r.name, status: r.status, found: "absent" };
    const row = pc.rowOf(a.el, others);
    const visible = pc.rendered(a.el);
    const rb = pc.rendered(row) ? pc.box(row) : null;
    const info = {
      name: r.name,
      status: r.status,
      found: visible ? "visible" : "hidden",
      anchorHow: a.how,
      href: a.el.getAttribute?.("href") ?? null,
      nameEl: pc.desc(a.el),
      row: rb ? { y: rb.y, bottom: rb.bottom, height: rb.h, inFirstView: pc.inFirstView(rb) } : null,
      rowInClosedDetails: !!row.closest("details:not([open])"),
      lines: rb ? pc.lines(row).map((l) => ({ y: l.y, x: l.x, text: l.text })) : [],
      checkbox: !!row.querySelector('input[type="checkbox"], [role="checkbox"]'),
      controls: pc.controls(row).map(({ tag, text, name, href, expanded, disabled, checked, x, y }) => ({ tag, text, name, href, expanded, disabled, checked, x, y })),
    };
    // Tag the checkbox so the driver can tick it without guessing (an attribute only; nothing is sent).
    const cb = row.querySelector('input[type="checkbox"]');
    if (cb) cb.setAttribute("data-pc-check", r.facilityId);
    if (r.city) {
      const c = r.city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const cityEl = within(row, new RegExp(`\\b${c},\\s*[A-Z]{2}\\b`)) ?? pc.findEls(new RegExp(`\\b${c}\\b`, "i"), { root: row }).find((el) => !el.contains(a.el) && !a.el.contains(el)) ?? null;
      info.city = pc.desc(cityEl);
    }
    const fitEl =
      [...row.querySelectorAll('[data-field="why"] p, [data-field="fit"], [data-field="why"]')].find(pc.rendered) ??
      (r.shortReason ? within(row, new RegExp(r.shortReason.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")) : null) ??
      (r.sharedWorkflow ? within(row, new RegExp(r.sharedWorkflow.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")) : null);
    info.fit = pc.desc(fitEl);
    const kindEl = pc.labelEls(kindRe, { root: row, maxLen: 60 })[0] ?? null;
    info.matchKind = pc.desc(kindEl);
    const routeEl = pc.smallest(routeRe, { root: row, maxLen: 140 }) ?? within(row, routeRe.source.replace(/^\^/, ""));
    info.routeType = pc.desc(routeEl);
    info.phone = pc.desc(within(row, phoneRe));
    const askEl = [...row.querySelectorAll('[data-field="ask-for"]')].find(pc.rendered) ?? within(row, /ask for/i);
    info.askFor = pc.desc(askEl);
    if (!askEl) info.askForHidden = pc.desc(within(row, /ask for/i, { visibleOnly: false }));
    info.detailsControls = info.controls.filter((c) => c.tag === "button" || c.tag === "summary" || /detail|evidence|source/i.test(c.text ?? ""));
    const q = row.querySelector('[data-field="opening-question"]') ?? pc.findEls(pc.QUESTION_RE, { root: row, visibleOnly: false })[0] ?? null;
    info.openingQuestion = pc.desc(q, q ? { question: (pc.norm(q.textContent).match(pc.QUESTION_RE) ?? [])[1] ?? null } : {});
    info.unconfirmed = pc.unconfirmed(row);
    info.identityQuestion = pc.desc(row.querySelector('[data-field="verify-question"], [data-field="identity-question"]') ?? null);
    info.reviewReason = pc.desc([...row.querySelectorAll('[data-field="review-reason"]')][0] ?? null);
    const routeOrPhone = info.routeType.found === "visible" ? info.routeType : info.phone;
    const parts = { name: info.nameEl, fit: info.fit, route: routeOrPhone, role: info.askFor };
    info.missing = Object.entries(parts).filter(([, d]) => d.found !== "visible").map(([k]) => k);
    info.notInFirstView = Object.entries(parts).filter(([, d]) => d.found === "visible" && !d.inFirstView).map(([k]) => k);
    info.nameFitRouteRoleInFirstView = info.missing.length === 0 && info.notInFirstView.length === 0;
    return info;
  };
  out.rows = spec.results.map(rowInfo);
  const eligible = out.rows.filter((r) => r.status === "eligible");
  out.eligibleRowsFullyVisible = eligible.filter((r) => r.nameFitRouteRoleInFirstView).length;
  const visNames = out.rows.filter((r) => r.nameEl?.found === "visible").sort((a, b) => a.nameEl.y - b.nameEl.y);
  out.firstFacility = visNames.length ? { name: visNames[0].name, status: visNames[0].status, y: visNames[0].nameEl.y, inFirstView: visNames[0].nameEl.inFirstView } : { found: "absent" };
  const visElig = eligible.filter((r) => r.nameEl?.found === "visible").sort((a, b) => a.nameEl.y - b.nameEl.y);
  out.firstEligible = visElig.length ? { name: visElig[0].name, y: visElig[0].nameEl.y, inFirstView: visElig[0].nameEl.inFirstView } : { found: "absent" };

  const firstOf = (els) => pc.desc(els.filter(pc.rendered).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0] ?? null);
  out.filters = firstOf([
    ...document.querySelectorAll('[role="group"][aria-label*="filter" i], [role="search"], input[type="search"], input[aria-label*="filter" i], input[type="text"], select'),
    ...pc.labelEls(/^filters?\b.{0,20}$/i),
  ]);
  const gl = pc.labelEls(/what the match (types|kinds) mean|match (types|kinds)|glossary|what .{0,20} mean/i, { maxLen: 80 })[0] ?? null;
  out.glossary = pc.desc(gl, gl ? { open: gl.closest("details") ? gl.closest("details").open : gl.getAttribute("aria-expanded") } : {});
  const cr = pc.labelEls(/^(match |search )?criteria\b.{0,30}$/i)[0] ?? null;
  out.criteria = pc.desc(cr, cr ? { open: cr.closest("details") ? cr.closest("details").open : cr.getAttribute("aria-expanded") } : {});
  out.helpLink = firstOf(pc.labelEls(/^how to (evaluate|read)\b.{0,40}$|^help$/i));
  const msg = [...document.querySelectorAll('[data-field="first-screen-message"], [data-field="empty"], [data-field="no-verified-peers"]')].find(pc.rendered);
  out.firstScreenMessage = msg
    ? pc.desc(msg)
    : pc.desc(pc.findEls(/no (eligible |local )?(matches|results|plants|facilities)|nothing (eligible|to call|matched)|none of (the|these)|0 eligible|zero (matches|results)/i, { root: main })[0] ?? null);
  // Header labels on one line just above the first eligible row, vs that row's values.
  const firstRow = eligible.find((r) => r.nameEl?.found === "visible");
  const topLimit = out.h1?.bottom ?? 0;
  const headCands = pc
    .labelEls(/^(facility|facilities|site|why it fits|why|fit|why this site|route( and next step)?|contact( route)?|route and role|phone|details|evidence( & details)?)\b.{0,16}$/i, { root: main, maxLen: 40 })
    .map((el) => ({ el, b: pc.box(el), text: pc.vis(el) }))
    .filter((c) => c.b.y >= topLimit && (!firstRow || c.b.y < firstRow.nameEl.y));
  const groups = [];
  for (const c of headCands.sort((a, b) => a.b.y - b.b.y)) {
    const g = groups.find((x) => Math.abs(x.y - c.b.y) <= 8);
    if (g) g.items.push(c);
    else groups.push({ y: c.b.y, items: [c] });
  }
  const headRow = groups.filter((g) => g.items.length >= 2).sort((a, b) => b.y - a.y)[0] ?? null;
  if (headRow && firstRow) {
    const val = (label) => {
      if (/^(facility|facilities|site)/i.test(label)) return firstRow.nameEl.x;
      if (/^(why|fit)/i.test(label)) return firstRow.fit.x;
      if (/^(route|contact|phone)/i.test(label)) return Math.min(...[firstRow.routeType.x, firstRow.phone.x].filter((x) => typeof x === "number"));
      if (/^(details|evidence)/i.test(label)) return firstRow.detailsControls[0]?.x;
      return undefined;
    };
    out.headerAlignment = headRow.items
      .sort((a, b) => a.b.x - b.b.x)
      .map((c) => {
        const v = val(c.text);
        return { header: c.text, headerX: c.b.x, headerY: c.b.y, rowValueX: Number.isFinite(v) ? v : null, deltaX: Number.isFinite(v) ? v - c.b.x : null };
      });
  } else out.headerAlignment = { found: "absent", candidates: headCands.map((c) => ({ text: c.text, x: c.b.x, y: c.b.y })) };
  // Lines between the title and the first facility (counts, scope, help, filters, glossary …).
  const until = out.firstFacility.y ?? (out.h1?.bottom ?? 0) + 400;
  out.headerLines = pc.lines(main, { minY: out.h1?.y ?? 0, maxY: until }).map((l) => ({ y: l.y, x: l.x, text: l.text }));
  out.groupHeadings = [...main.querySelectorAll("h2, h3, summary")].filter(pc.rendered).map((el) => ({ tag: el.tagName.toLowerCase(), text: pc.vis(el).slice(0, 160), y: pc.box(el).y, open: el.tagName === "SUMMARY" ? el.parentElement.open : undefined }));
  out.actions = pc.controls(main).filter((c) => c.tag !== "input").map(({ tag, text, name, href, y, inFirstView, disabled }) => ({ tag, text, name: name !== text ? name : undefined, href, y, inFirstView, disabled }));
  out.selectionBarPresent = !!document.querySelector('[role="region"][aria-label="Selection"]');
  return out;
}

function measureSelection(spec) {
  const pc = window.__pc;
  pc.reset();
  const cands = pc.findEls(/\b\d+ (facilit(y|ies) )?selected\b/i);
  let bar = null;
  for (const c of cands) {
    for (let e = c; e && e !== document.body; e = e.parentElement) {
      const pos = getComputedStyle(e).position;
      if (pos === "fixed" || pos === "sticky") {
        bar = e;
        break;
      }
    }
    if (bar) break;
  }
  bar = bar ?? document.querySelector('[role="region"][aria-label="Selection"]') ?? cands[0]?.parentElement ?? null;
  if (!bar) return { found: "absent" };
  bar.setAttribute("data-pc-bar", "");
  const br = pc.vrect(bar);
  const out = {
    found: pc.rendered(bar) ? "visible" : "hidden",
    position: getComputedStyle(bar).position,
    scrollY: Math.round(scrollY),
    rect: br,
    height: br.height,
    lines: pc.lines(bar).map((l) => l.text),
    controls: pc.controls(bar).map(({ tag, text, name, expanded, disabled }) => ({ tag, text, name: name !== text ? name : undefined, expanded, disabled })),
    repeatsSelectedName: spec.selectedName ? new RegExp(spec.selectedName.split(/\s+[—-]\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(pc.vtext(bar)) : null,
  };
  // The last result row on the page and the last eligible row: covered by the bar at this scroll position?
  const rowFor = (id) => {
    const a = [...document.querySelectorAll(`a[href*="/facilities/${id}"]`)].find((x) => pc.rendered(x) && !x.closest('[data-field="details"]'));
    if (!a) return null;
    let row = a;
    for (let i = 0; i < 8 && row.parentElement && !row.matches('li, tr, [role="row"], [data-result], article'); i++) row = row.parentElement;
    return row;
  };
  const overlapOf = (r) => Math.max(0, Math.min(r.bottom, br.bottom) - Math.max(r.top, br.top));
  const cover = (id) => {
    const row = id ? rowFor(id) : null;
    if (!row) return { found: "absent" };
    const r = pc.vrect(row);
    const overlap = bar.contains(row) ? 0 : overlapOf(r);
    // The row's controls (name link, checkbox, details): is any of them under the bar?
    const ctl = [...row.querySelectorAll('a[href], button, summary, input[type="checkbox"]')].filter((c) => pc.rendered(c) || (c.type === "checkbox" && pc.rendered(c.parentElement)));
    const ctlCovered = ctl.filter((c) => overlapOf(pc.vrect(pc.rendered(c) ? c : c.parentElement)) > 0).map((c) => pc.vis(c) || c.getAttribute("aria-label") || c.tagName.toLowerCase());
    return { facilityId: id, rect: r, overlapPx: overlap, covered: overlap > 0, controlsUnderBar: ctlCovered };
  };
  out.lastEligibleRow = cover(spec.lastEligibleId);
  out.lastResultRow = cover(spec.lastResultId);
  out.pageBottomGap = Math.round(document.documentElement.scrollHeight - (scrollY + innerHeight));
  return out;
}

function measureDialog() {
  const pc = window.__pc;
  pc.reset();
  const d = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]')].find(pc.rendered);
  if (!d) return { found: "absent" };
  return {
    found: "visible",
    rect: pc.vrect(d),
    heading: pc.vis(d.querySelector('h1, h2, h3, h4, [id$="-title"]') ?? null) || null,
    lines: pc.lines(d).map((l) => l.text),
    controls: pc.controls(d).map(({ tag, type, text, name, label, value, placeholder, disabled, expanded }) => ({ tag, type, text, name: name !== text ? name : undefined, label, value, placeholder, disabled, expanded })),
    buttons: [...d.querySelectorAll('button, [role="button"], input[type="submit"]')].filter(pc.rendered).map((b) => ({ text: pc.vis(b) || b.value, disabled: !!b.disabled || b.getAttribute("aria-disabled") === "true" })),
  };
}

function measureFacility(spec) {
  const pc = window.__pc;
  const out = pc.common();
  const main = document.querySelector("main") ?? document.body;
  const phoneRe = /\(\d{3}\)\s?\d{3}-\d{4}|\b\d{3}[-.]\d{3}[-.]\d{4}\b/;
  const routeRe = new RegExp(`(${spec.routeLabels.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "i");
  const list = (els, n = 6) => els.slice(0, n).map((el) => pc.desc(el)).map(({ found, tag, text, x, y, inFirstView, inClosedDetails }) => ({ found, tag, text: text?.slice(0, 240), x, y, inFirstView, inClosedDetails }));
  out.phone = list(pc.findEls(phoneRe, { root: main }));
  out.routeType = list(pc.findEls(routeRe, { root: main }).filter((el) => pc.vis(el).length < 200));
  out.askFor = list(pc.findEls(/ask for/i, { root: main }));
  out.askForHidden = pc.findEls(/ask for/i, { root: main, visibleOnly: false }).filter((el) => !pc.rendered(el)).length;
  const sayLabel = pc.labelEls(/^(say this|what to say|opener|opening( line| question)?|question to ask|first question|once routed.*)$/i, { root: main, maxLen: 60 });
  out.openerLabel = list(sayLabel, 3);
  out.sayThis = sayLabel.slice(0, 2).map((l) => {
    const holder = l.closest("[data-prep]") ?? l.parentElement;
    return { label: pc.vis(l), y: pc.box(l).y, text: pc.vis(holder).slice(0, 400), inFirstView: pc.inFirstView(pc.box(holder)) };
  });
  const qEls = [...main.querySelectorAll('[data-field="opening-question"], [data-field="opener"], [data-field="say"]')];
  out.openerFields = list(qEls, 4);
  // Spoken questions anywhere on the record (visible or behind a disclosure), in page order.
  const qs = [...new Set([...qEls, ...pc.findEls(pc.QUESTION_RE, { root: main, visibleOnly: false })])].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  out.questions = qs.slice(0, 12).map((el) => ({ ...list([el], 1)[0], question: (pc.norm(el.textContent).match(pc.QUESTION_RE) ?? [])[1] ?? null }));
  out.opener = out.questions.find((q) => q.found === "visible") ?? out.questions[0] ?? { found: "absent" };
  // What the record marks as unconfirmed: the items of its amber "Not confirmed: …" lines (match and inferred tags).
  out.unconfirmedChips = pc.unconfirmed(main);
  const next = pc.labelEls(/^next (action|step)$/i, { root: main })[0] ?? null;
  out.nextActionLabel = pc.desc(next);
  if (next) {
    const holder = next.closest("[data-prep]") ?? next.parentElement;
    out.nextAction = pc.vis(holder).replace(/^next (action|step)\s*/i, "").slice(0, 300);
  }
  out.whyOnList = pc.desc(pc.labelEls(/^why it'?s on (your|the) list$/i, { root: main })[0] ?? null);
  out.matchReasonLabel = pc.desc(pc.labelEls(/^(match reason|why this site|why it fits)$/i, { root: main })[0] ?? null);
  const prep = pc.labelEls(/^call prep$/i, { root: main })[0] ?? null;
  out.callPrepHeading = pc.desc(prep);
  const prepSec = prep ? prep.closest("section") ?? prep.parentElement : null;
  out.callPrep = prepSec ? { ...pc.box(prepSec), lines: pc.lines(prepSec).map((l) => ({ y: l.y, x: l.x, text: l.text })) } : { found: "absent" };
  out.relabelNote = list(pc.findEls(/was label?led|re-?label|reclassif|previously (label?led|listed)|relabeled/i, { root: main, visibleOnly: false }), 4);
  out.productionPublishedLines = out.firstView.filter((l) => /production plant|published/i.test(l.text)).map((l) => l.text);
  out.productionPlantPublishedInFirstView = out.firstView.some((l) => /production plant/i.test(l.text) && /published/i.test(l.text));
  out.identity = list(
    pc.findEls(/verify (the )?(facility|site|business) identity|facility identity|identity unresolved|which business|business name|suggested name|ask first|is this (a |the )?(real )?(business|facility|plant)|needs a business name/i, { root: main }),
    6,
  );
  out.review = (() => {
    const sec = [...main.querySelectorAll("section[data-review], [data-review][aria-labelledby]")].find(pc.rendered);
    return sec ? { ...pc.desc(sec), text: undefined, lines: pc.lines(sec).map((l) => l.text) } : { found: "absent" };
  })();
  out.headings = [...main.querySelectorAll("h1, h2, h3")].filter(pc.rendered).map((el) => ({ tag: el.tagName.toLowerCase(), text: pc.vis(el).slice(0, 120), y: pc.box(el).y }));
  out.actions = pc.controls(main).map(({ tag, text, href, y, inFirstView, disabled }) => ({ tag, text, href, y, inFirstView, disabled }));
  return out;
}

function measureBrief() {
  const pc = window.__pc;
  const out = pc.common();
  const main = document.querySelector("main") ?? document.body;
  const list = (els, n = 6) => els.slice(0, n).map((el) => pc.desc(el)).map(({ found, tag, text, x, y, inFirstView }) => ({ found, tag, text: text?.slice(0, 240), x, y, inFirstView }));
  out.territory = list(pc.findEls(/outside (your |the )?territory|inside (your |the )?territory|reference (company|site)|in territory/i, { root: main }), 4);
  out.matchesAction = list(
    pc.labelEls(/(view|review|open) .{0,40}(match|eligible|plants)|matches$/i, { root: main, maxLen: 80 }).filter((el) => el.matches("a, button, [role='button'], [role='link']")),
    4,
  );
  out.callPrep = pc.desc(pc.labelEls(/^call prep$/i, { root: main })[0] ?? null);
  out.contactRoute = pc.desc(pc.labelEls(/^contact route$/i, { root: main })[0] ?? null);
  const say = pc.labelEls(/^(say this|what to say|opener|opening( line| question)?)$/i, { root: main, maxLen: 40 })[0] ?? null;
  out.sayThis = say ? { label: pc.vis(say), y: pc.box(say).y, text: pc.vis(say.closest("[data-prep]") ?? say.parentElement).slice(0, 400) } : { found: "absent" };
  out.siteLine = list(pc.findEls(/^(reference site|site)\b/i, { root: main }), 2);
  out.contactReference = pc.desc(pc.labelEls(/contact the reference company/i, { root: main })[0] ?? null);
  out.headings = [...main.querySelectorAll("h1, h2, h3, summary")].filter(pc.rendered).map((el) => ({ tag: el.tagName.toLowerCase(), text: pc.vis(el).slice(0, 120), y: pc.box(el).y }));
  out.actions = pc.controls(main).filter((c) => c.tag !== "input").map(({ tag, text, href, y, inFirstView }) => ({ tag, text, href, y, inFirstView }));
  // Tag the Evidence disclosure control for the driver (an attribute only).
  const ctl =
    pc.labelEls(/^evidence\b.{0,40}$/i, { root: main, maxLen: 60 }).find((el) => el.tagName === "SUMMARY" || el.closest("summary, button, [aria-expanded]")) ??
    pc.labelEls(/^(sources|source index)\b.{0,40}$/i, { root: main, maxLen: 60 }).find((el) => el.tagName === "SUMMARY" || el.closest("summary, button, [aria-expanded]")) ??
    null;
  const clickable = ctl ? (ctl.matches("summary, button, [aria-expanded]") ? ctl : ctl.closest("summary, button, [aria-expanded]")) : null;
  if (clickable) clickable.setAttribute("data-pc-target", "evidence");
  out.evidenceControl = pc.desc(clickable, clickable ? { open: clickable.tagName === "SUMMARY" ? clickable.parentElement.open : clickable.getAttribute("aria-expanded") } : {});
  return out;
}

function measureEvidence() {
  const pc = window.__pc;
  pc.reset();
  const ctl = document.querySelector('[data-pc-target="evidence"]');
  if (!ctl) return { found: "absent" };
  const controlled = ctl.getAttribute("aria-controls") ? document.getElementById(ctl.getAttribute("aria-controls")) : null;
  const sec = ctl.tagName === "SUMMARY" ? ctl.parentElement : controlled ?? ctl.closest("section") ?? ctl.parentElement;
  const text = pc.vtext(sec);
  const b = pc.box(sec);
  let groups = [...sec.querySelectorAll("[data-source]")].filter((g) => !g.parentElement.closest("[data-source]"));
  let how = "data-source";
  if (!groups.length) {
    how = "external-links";
    const seen = new Set();
    groups = [...sec.querySelectorAll('a[href^="http"]')].filter((a) => {
      if (seen.has(a.href)) return false;
      seen.add(a.href);
      return true;
    });
  }
  const visibleGroups = groups.filter(pc.rendered);
  const sources = groups.map((g) => {
    const link = g.matches?.("a") ? g : [...g.querySelectorAll('a[href^="http"]')].find(pc.rendered) ?? g.querySelector('a[href^="http"]');
    const headEl = g.matches?.("a") ? g : g.querySelector("h3, h4, h5, p") ?? link;
    const gt = pc.rendered(g) ? pc.vis(g) : pc.norm(g.textContent);
    return {
      visible: pc.rendered(g),
      title: link ? (pc.vis(link) || pc.norm(link.textContent)).slice(0, 200) : null,
      headline: headEl ? (pc.vis(headEl) || pc.norm(headEl.textContent)).slice(0, 300) : null,
      href: link?.getAttribute("href") ?? g.getAttribute?.("data-source") ?? null,
      excerptCountText: (gt.match(/\d+ excerpts?/i) ?? [null])[0],
      quotesInGroup: g.querySelectorAll?.("blockquote, q, [data-excerpt]").length ?? 0,
      quotesVisibleInGroup: [...(g.querySelectorAll?.("blockquote, q, [data-excerpt]") ?? [])].filter(pc.rendered).length,
    };
  });
  const keyOf = (s) => (s.href ?? "").replace(/[#?].*$/, "").replace(/\/$/, "").toLowerCase();
  const adjacentRepeats = [];
  for (let i = 1; i < sources.length; i++) {
    const a = sources[i - 1];
    const c = sources[i];
    if ((a.title && a.title === c.title) || (keyOf(a) && keyOf(a) === keyOf(c))) adjacentRepeats.push({ index: i, title: c.title, href: c.href, sameTitle: a.title === c.title, sameUrl: keyOf(a) === keyOf(c) });
  }
  // Consecutive visible links to the same source anywhere in the section (e.g. one packet cited twice in a row).
  const links = [...sec.querySelectorAll('a[href^="http"]')].filter(pc.rendered).map((a) => ({ key: a.href.replace(/[#?].*$/, "").replace(/\/$/, "").toLowerCase(), text: pc.vis(a).slice(0, 120) }));
  const adjacentRepeatedLinks = links.filter((l, i) => i > 0 && links[i - 1].key === l.key).map((l) => l.text);
  const md = [...text.matchAll(/\[[^\]\n]{1,200}\]\([^)\s]{1,400}\)/g)].map((m) => m[0]);
  const og = [...text.matchAll(/.{0,40}meta-og[\w:-]*.{0,60}/gi)].map((m) => m[0]);
  const quotes = [...sec.querySelectorAll("blockquote, q, [data-excerpt]")];
  return {
    found: "visible",
    controlText: pc.vis(ctl),
    open: ctl.tagName === "SUMMARY" ? ctl.parentElement.open : ctl.getAttribute("aria-expanded"),
    section: { y: b.y, height: b.h, lines: pc.lines(sec, { max: 5000 }).length, chars: text.length },
    groupsFoundBy: how,
    sourceRows: groups.length,
    sourceRowsVisible: visibleGroups.length,
    excerptsInDom: quotes.length,
    excerptsVisibleWithoutFurtherClicks: quotes.filter(pc.rendered).length,
    markdownLinkText: { count: md.length, samples: md.slice(0, 8) },
    metaOgText: { count: og.length, samples: og.slice(0, 6) },
    adjacentRepeatedSources: adjacentRepeats,
    visibleSourceLinks: links.length,
    adjacentRepeatedLinks,
    distinctUrls: new Set(sources.map(keyOf).filter(Boolean)).size,
    sources,
    firstLines: pc.lines(sec, { max: 60 }).map((l) => l.text),
  };
}

function measureUtility() {
  const pc = window.__pc;
  const out = pc.common();
  const main = document.querySelector("main") ?? document.body;
  const h1 = [...document.querySelectorAll("h1")].find(pc.rendered);
  const h1b = h1 ? pc.box(h1) : null;
  const heads = [...main.querySelectorAll('h2, h3, h4, [role="heading"]')].filter(pc.rendered).map((el) => ({ el, tag: el.tagName.toLowerCase(), text: pc.vis(el).slice(0, 160), ...pc.box(el) }));
  out.headings = heads.map(({ tag, text, x, y }) => ({ tag, text, x, y, deltaXFromH1: h1b ? x - h1b.x : null }));
  const below = heads.filter((h) => !h1b || h.y >= h1b.y);
  // Empty-state titles: a heading, or a short strong line ("Nothing to call", "No campaigns yet", "Build your first …").
  const emptyRe = /^(nothing to call|no (campaigns|handoffs|calls|completed attempts|attempts|activity|data|callbacks|records|facilities)\b.{0,40}|build your first .{0,40}|.{0,40} yet\.?)$/i;
  const emptyEls = pc
    .labelEls(emptyRe, { root: main, maxLen: 80 })
    .filter((el) => !el.matches("a, button, summary") && !el.closest("a, button, summary, nav"))
    .filter((el, _, arr) => !arr.some((o) => o !== el && el.contains(o)))
    .map((el) => ({ el, b: pc.box(el) }))
    .sort((a, b) => (Math.abs(a.b.y - b.b.y) <= 6 ? a.b.x - b.b.x : a.b.y - b.b.y))
    .map((x) => x.el);
  out.emptyTexts = emptyEls.slice(0, 8).map((el) => ({ text: pc.vis(el).slice(0, 200), tag: el.tagName.toLowerCase(), ...pc.box(el), deltaXFromH1: h1b ? pc.box(el).x - h1b.x : null }));
  const emptyHead = below.find((h) => /\b(no|nothing|empty|yet|none|build your|get started)\b/i.test(h.text)) ?? null;
  const emptyEl = emptyHead?.el ?? emptyEls[0] ?? null;
  if (emptyEl) {
    const b = pc.box(emptyEl);
    out.emptyHeading = { text: pc.vis(emptyEl).slice(0, 200), tag: emptyEl.tagName.toLowerCase(), x: b.x, y: b.y, deltaXFromH1: h1b ? b.x - h1b.x : null, inFirstView: pc.inFirstView(b), emptyStatePanels: emptyEls.length };
    const holder = emptyEl.parentElement;
    out.emptyBlock = { ...pc.box(holder), textAlign: getComputedStyle(emptyEl).textAlign, lines: pc.lines(holder).map((l) => l.text), actions: pc.controls(holder).map(({ tag, text, href, x }) => ({ tag, text, href, x })) };
  } else out.emptyHeading = { found: "absent" };
  out.actions = pc.controls(main).filter((c) => c.tag !== "input").slice(0, 40).map(({ tag, text, href, x, y, inFirstView }) => ({ tag, text, href, x, y, inFirstView }));
  return out;
}

/* ------------------------------------------------------------------ */
/* AFTER measurements (pilot pass; docs/pilot/IMPLEMENTATION_PLAN.md QA1, E2) — B11 data hooks                     */
/* ------------------------------------------------------------------ */

/** Hooks every AFTER page shares: first-view boxes of the B11 hooks, page overflow, overlapping first-view boxes. */
function measureHooks() {
  const pc = window.__pc;
  pc.reset();
  const one = (sel, root = document) => {
    const el = [...root.querySelectorAll(sel)].find(pc.rendered) ?? root.querySelector(sel);
    return pc.desc(el ?? null);
  };
  const all = (sel, root = document) => [...root.querySelectorAll(sel)].map((el) => pc.desc(el));
  const out = {
    overflowX: document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth : false,
    identityLine: one('[data-field="identity-line"]'),
    localMatches: one('[data-field="local-matches"]'),
    localMatchesPrimary: one('#local-matches a.btn-primary, [data-field="local-matches"] a.btn-primary, [data-action="view-matches"]'),
    referenceContact: one('[data-field="reference-contact"]'),
    shortcuts: all('[data-field="research-shortcuts"] a'),
    matchActions: [...document.querySelectorAll('[data-field="match-action"]')].map((a) => {
      const row = a.closest('tr, li, [role="row"]') ?? a.parentElement;
      return { text: pc.vis(a), href: a.getAttribute("href"), row: pc.vis(row).slice(0, 300), secondary: [...row.querySelectorAll('[data-field="match-secondary"], [data-field="edit-search"]')].map((s) => pc.vis(s)) };
    }),
    sharedProvenance: one('[data-field="shared-provenance"]'),
    helpRow: one('[data-field="help-row"]'),
    helpButtons: [...document.querySelectorAll('[data-field="help-row"] button, [aria-controls="match-criteria"], [aria-controls="match-types"]')].map((b) => ({ text: pc.vis(b), expanded: b.getAttribute("aria-expanded") })),
    detailsButtons: [...document.querySelectorAll('[data-action="evidence-details"]')].map((b) => ({ text: pc.vis(b), expanded: b.getAttribute("aria-expanded") })),
    editSearch: one('[data-field="edit-search"]'),
    heldNamed: one('[data-field="held-named"]'),
    heldSources: one('[data-field="held-sources"]'),
    needsReview: one("#needs-review"),
    needsReviewHeading: one("#needs-review h2, #needs-review h3, #needs-review-h"),
    callsStart: one('[data-field="calls-start"]'),
    callsStartPrimary: one('[data-action="calls-start-primary"]'),
    callsStartSources: [...document.querySelectorAll('[data-field="calls-start-source"]')].map((el) => ({ text: pc.vis(el).slice(0, 240), searchId: el.getAttribute("data-search-id") })),
    emptyStates: [...document.querySelectorAll("[data-empty-state]")].filter(pc.rendered).map((el) => {
      const h = el.querySelector("h1, h2, h3");
      const h1 = [...document.querySelectorAll("h1")].find(pc.rendered);
      return { state: el.getAttribute("data-state"), heading: h ? pc.vis(h) : null, headingX: h ? pc.box(h).x : null, h1X: h1 ? pc.box(h1).x : null, deltaX: h && h1 ? pc.box(h).x - pc.box(h1).x : null };
    }),
    countingDefinition: [...document.querySelectorAll('[data-field="counting-definition"]')].filter(pc.rendered).length,
    howCounted: pc.labelEls(/^how these are counted$/i).length,
  };
  // Overlapping first-view boxes among the elements a rep reads first (zoom / long names).
  const sel = 'h1, [data-field="identity-line"], [data-field="fit"], [data-field="packing-caveat"], [data-field="route-line"], [data-field="ask-for"], [data-prep="number"], [data-prep="route-line"], [data-field="match-action"], [data-action="calls-start-primary"], a[href*="/facilities/"], main a.btn, main button.btn';
  // Inline elements that wrap are compared line box by line box (getClientRects), so text flowing on after a span
  // on the same line is not counted as an overlap.
  const boxes = [...document.querySelectorAll(sel)]
    .filter(pc.rendered)
    .map((el) => ({ el, rs: [...el.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5) }))
    .filter(({ rs }) => rs.some((r) => r.top < innerHeight && r.bottom > 0));
  const overlaps = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      let best = null;
      for (const ra of a.rs)
        for (const rb of b.rs) {
          const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (w > 2 && h > 2 && (!best || w * h > best.w * best.h)) best = { w, h };
        }
      if (best) overlaps.push({ a: pc.vis(a.el).slice(0, 60), b: pc.vis(b.el).slice(0, 60), w: Math.round(best.w), h: Math.round(best.h) });
    }
  out.firstViewOverlaps = overlaps.slice(0, 12);
  out.caveatsVisible = [...document.querySelectorAll('[data-field="packing-caveat"], [data-prep="caveat"], [data-field="verify-identity"], .uncertain')].filter(pc.rendered).map((el) => pc.vis(el).slice(0, 80));
  return out;
}

/** Firebrand / directory facility record: call prep order, the fit once, colors, identity. */
function measureFacilityAfter(spec) {
  const pc = window.__pc;
  pc.reset();
  const one = (sel) => pc.desc([...document.querySelectorAll(sel)].find(pc.rendered) ?? null);
  const text = pc.vtext(document.querySelector("main") ?? document.body);
  const count = (needle) => (needle ? text.split(needle).length - 1 : 0);
  const prep = document.querySelector('[data-field="call-prep"]') ?? document.querySelector("#call-prep");
  const resolve = (v) => {
    const p = document.createElement("div");
    p.style.background = `var(${v})`;
    document.body.appendChild(p);
    const c = getComputedStyle(p).backgroundColor;
    p.remove();
    return c;
  };
  const surface = resolve("--surface");
  const refBg = resolve("--ref-bg");
  const peach = prep ? [...prep.querySelectorAll("*")].filter((el) => pc.rendered(el) && getComputedStyle(el).backgroundColor === refBg).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`) : [];
  const q = [...document.querySelectorAll('[data-prep="question"]')].find(pc.rendered);
  return {
    h1: one("h1"),
    fact: one('[data-prep="fact"], [data-field="fit"]'),
    fit: one('[data-field="fit"]'),
    number: one('[data-prep="number"]'),
    routeLine: one('[data-prep="route-line"]'),
    question: { ...pc.desc(q ?? null), question: q ? pc.vis(q).replace(/^once routed, ask:\s*/i, "") : null },
    say: one('[data-prep="say"]'),
    verifyIdentity: pc.desc(pc.labelEls(/^verify facility identity$/i)[0] ?? null),
    fitOccurrences: count(spec?.fitText),
    identitySentenceOccurrences: count(spec?.identitySentence),
    relabelInCallPrep: prep ? /was label?led|re-?label|relabeled/i.test(pc.vis(prep)) : null,
    callPrepBackground: prep ? getComputedStyle(prep).backgroundColor : null,
    surface,
    refBg,
    peachElements: peach,
    productionPublishedFirstView: pc.lines(document.body, { maxY: innerHeight }).some((l) => /production plant/i.test(l.text) && /published/i.test(l.text)),
  };
}

/** Mary's brief: Add to campaign under "Contact the reference company" (opened by the driver). */
function measurePicker() {
  const pc = window.__pc;
  pc.reset();
  const d = [...document.querySelectorAll('[data-field="campaign-dialog"], [role="dialog"]')].find(pc.rendered);
  if (!d) return { found: "absent" };
  return { found: "visible", title: pc.vis(d.querySelector('h1, h2, h3, h4, [id$="-title"]')), text: pc.vis(d).slice(0, 800) };
}

/** Matches dialog fields: the prefilled name and the commit label. */
function measureDialogFields() {
  const name = document.querySelector('[data-field="campaign-name"]');
  const commit = document.querySelector('[data-action="create-campaign"]');
  return { nameValue: name ? name.value : null, commit: commit ? commit.innerText.replace(/\s+/g, " ").trim() : null, commitDisabled: commit ? commit.disabled : null };
}

/** The Edit this search form after following the zero-result link. */
function measureEditForm() {
  const f = document.querySelector("#find-similar");
  if (!f) return { found: "absent" };
  const inputs = [...f.querySelectorAll("input")];
  const label = (el) => (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.innerText.trim() : null);
  return {
    found: "visible",
    mode: f.getAttribute("data-mode"),
    heading: f.querySelector("h2")?.innerText.trim() ?? null,
    fields: inputs.map((i) => ({ label: label(i), value: i.value })),
    reference: f.querySelector("select")?.value ?? null,
    territory: (f.querySelector('[data-field="edit-territory"]')?.innerText ?? "").replace(/\s+/g, " ").trim(),
  };
}

/* ------------------------------------------------------------------ */
/* Driver                                                              */
/* ------------------------------------------------------------------ */

/** The numbers a BEFORE / AFTER comparison reads first (everything else stays in `sizes`). */
function summarize(S) {
  const y = (d) => (d && d.found === "visible" ? d.y : d?.found ?? "absent");
  const r = S.research ?? {};
  const sn = S.snack ?? {};
  const fb = S.firebrand ?? {};
  const ev = S.brief?.evidence ?? {};
  const elig = (sn.rows ?? []).filter((x) => x.status === "eligible");
  return {
    research: {
      pageHeight: r.pageHeight,
      referenceHeadingY: y(r.referenceHeading),
      provenanceStringsOnPage: r.provenanceOnPage?.total,
      provenanceStringsInReferenceSection: r.provenanceInReferenceSection?.total,
      referenceRows: (r.referenceRows ?? []).map((x) => ({ name: x.name, y: x.y, links: (x.links ?? []).map((l) => l.text), counts: x.counts, provenance: x.provenance?.total })),
      researchCompanyY: (r.researchCompany ?? []).map((x) => `${x.tag}@${x.y}`),
      findSimilarPlantsY: (r.findSimilarPlants ?? []).map((x) => `${x.tag}@${x.y}`),
    },
    snack: {
      pageHeight: sn.pageHeight,
      firstFacilityY: sn.firstFacility?.y ?? "absent",
      eligibleRowsWithNameFitRouteRoleInFirstView: sn.eligibleRowsFullyVisible,
      eligibleRows: elig.map((x) => ({ name: x.name, nameY: x.nameEl?.y, fit: x.fit?.text, kind: x.matchKind?.text, route: x.routeType?.text, phone: x.phone?.text, askFor: x.askFor?.text, details: (x.detailsControls ?? []).map((c) => c.text), allInFirstView: x.nameFitRouteRoleInFirstView, missing: x.missing, notInFirstView: x.notInFirstView })),
      filtersY: y(sn.filters),
      glossary: { y: y(sn.glossary), open: sn.glossary?.open },
      criteria: { y: y(sn.criteria), open: sn.criteria?.open },
      headerAlignment: Array.isArray(sn.headerAlignment) ? sn.headerAlignment.map((h) => `${h.header}: Δx ${h.deltaX}`) : "absent",
      selectionBar: sn.selection?.atTop
        ? {
            height: sn.selection.atTop.height,
            lines: sn.selection.atTop.lines,
            repeatsSelectedName: sn.selection.atTop.repeatsSelectedName,
            coversLastRowAtPageBottom: sn.selection.atBottom?.lastResultRow?.covered,
            coversLastEligibleRowScrolledToBottomEdge: sn.selection.lastEligibleScrolledIntoView?.covered,
            coversLastEligibleLinkWhenFocused: sn.selection.lastEligibleLinkFocused?.covered,
          }
        : "absent",
      dialog: sn.dialog?.found === "visible" ? { heading: sn.dialog.heading, lines: sn.dialog.lines, buttons: sn.dialog.buttons, closedByEscape: sn.dialog.closedByEscape } : sn.dialog?.found ?? "absent",
    },
    fulfillment: { message: S.fulfillment?.firstScreenMessage?.text ?? "absent", actions: (S.fulfillment?.actions ?? []).filter((a) => a.inFirstView).map((a) => a.text) },
    protein: { message: S.protein?.firstScreenMessage?.text ?? "absent", heldRows: (S.protein?.rows ?? []).map((x) => ({ name: x.name, status: x.status, y: x.nameEl?.y ?? x.found, checkbox: x.checkbox, firstLine: x.lines?.[0]?.text })) },
    firebrand: {
      phoneY: fb.phone?.[0]?.y ?? "absent",
      routeTypeY: fb.routeType?.[0]?.y ?? "absent",
      askForY: fb.askFor?.[0]?.y ?? "absent",
      askForText: fb.askFor?.[0]?.text ?? null,
      nextActionY: y(fb.nextActionLabel),
      nextAction: fb.nextAction ?? null,
      whyOnListY: y(fb.whyOnList),
      opener: fb.opener?.question ?? fb.opener?.text ?? "absent",
      openerY: fb.opener?.y ?? fb.opener?.found ?? "absent",
      relabelNote: (fb.relabelNote ?? [])[0] ? { y: fb.relabelNote[0].y, found: fb.relabelNote[0].found } : "absent",
      unconfirmed: fb.unconfirmedChips,
    },
    directory: {
      h1: S.directory?.h1?.text,
      productionPlantPublishedInFirstView: S.directory?.productionPlantPublishedInFirstView,
      productionPlantLineY: (S.directory?.firstView ?? []).find((l) => /production plant/i.test(l.text))?.y ?? "not in first view",
      identity: (S.directory?.identity ?? []).map((x) => `${x.y}: ${x.text}`),
    },
    brief: {
      firstViewLines: (S.brief?.firstView ?? []).length,
      matchesActionY: S.brief?.matchesAction?.[0]?.y ?? "absent",
      evidence: { sourceRows: ev.sourceRows, excerptsVisible: ev.excerptsVisibleWithoutFurtherClicks, markdownLinks: ev.markdownLinkText?.count, metaOg: ev.metaOgText?.count, adjacentRepeatedSources: ev.adjacentRepeatedSources?.length, adjacentRepeatedLinks: ev.adjacentRepeatedLinks?.length, sectionHeight: ev.section?.height },
    },
    empty: Object.fromEntries(["calls", "campaigns", "handoffs", "metrics", "settings", "workflow"].map((n) => [n, S[n]?.emptyHeading?.found === "absent" ? "no empty state" : { text: S[n]?.emptyHeading?.text, deltaXFromH1: S[n]?.emptyHeading?.deltaXFromH1, panels: S[n]?.emptyHeading?.emptyStatePanels }])),
  };
}

const ROUTE_LABELS = ["Direct business line", "Direct line", "Facility switchboard", "Company line", "Corporate office", "Referral", "Email (fallback)", "Email only", "Web contact form", "Site switchboard", "Published company line"];
const KIND_LABELS = ["Company peer", "Workflow comparison", "Product comparison", "Product-only", "Existing Formic customer", "Possible introduction"];
const ALLOWED_WRITES = [{ method: "POST", path: /^\/api\/queue\/block$/, why: "Calls opens its call block on load" }];

const meta = {
  title: "Pilot capture (docs/pilot) · view-only · temp copy of --db",
  startedAt: new Date().toISOString(),
  buildId,
  sourceDb: path.relative(ROOT, SRC_DB) || SRC_DB,
  sizes: SIZES.map((s) => s.key),
  blockedRequests: [],
  allowedWrites: [],
  pageErrors: [],
  problems: [],
};
const sizesOut = {};

meta.sourceSha256Before = sha256(SRC_DB);
const dir = tempDir("pilot");
const dbPath = path.join(dir, "sdr.sqlite");
assertTempDb(dbPath);
await copyDb(SRC_DB, dbPath);
meta.sourceSha256After = sha256(SRC_DB);
meta.copySha256 = sha256(dbPath);
if (meta.sourceSha256After !== meta.sourceSha256Before) {
  console.error("The source database changed while it was copied; aborting.");
  process.exit(1);
}
log(`pilot-capture: build ${buildId} · source ${meta.sourceDb} sha256 ${meta.sourceSha256Before.slice(0, 12)}… · temp copy ${dbPath}`);
if (LONG_NAMES) {
  // Only the TEMP copy is written (assertTempDb above); the source stays read-only.
  const { default: Database } = await import("better-sqlite3");
  const tdb = new Database(dbPath);
  try {
    const row = tdb
      .prepare(
        `SELECT f.id, f.name FROM search_results r JOIN saved_searches s ON s.id = r.saved_search_id JOIN facilities f ON f.id = r.facility_id
         LEFT JOIN organizations o ON o.id = s.reference_org_id
         WHERE o.name LIKE 'Mary%' AND COALESCE(r.review_status, 'eligible') = 'eligible' AND f.name NOT LIKE 'Firebrand%' ORDER BY r.rank LIMIT 1`,
      )
      .get();
    if (row) {
      tdb.prepare(`UPDATE facilities SET name = ?, display_name = CASE WHEN display_name IS NULL THEN NULL ELSE ? END WHERE id = ?`).run(LONG_NAME, LONG_NAME, row.id);
      meta.longName = { facilityId: row.id, was: row.name, now: LONG_NAME };
    } else meta.problems.push("--long-names: no eligible snack facility to rename");
  } finally {
    tdb.close();
  }
}

let srv = null;
let browser = null;
let exitCode = 0;
let targetsCtx = null;
try {
  srv = await startServer({ dbPath, label: "pilot" });
  if (srv.port === 3000) throw new Error("port 3000 is reserved for the user's server");
  const api = makeClient(srv.url);
  log(`pilot-capture: server ${srv.url}`);

  /* ---------------- records (GET only) ---------------- */
  const searches = (await api("GET", "/api/searches")).data ?? [];
  const briefs = (await api("GET", "/api/briefs")).data ?? [];
  writeJson("api/searches.json", searches);
  writeJson("api/briefs.json", briefs);
  const byRef = (re) => searches.find((s) => re.test(s.referenceOrgName ?? "")) ?? null;
  const snackSum = byRef(/^Mary/i);
  const wpSum = byRef(/^World Pantry/i);
  const tsSum = byRef(/^True Story/i);
  const maryBrief = briefs.find((b) => /^Mary/i.test(b.orgName ?? b.query ?? "")) ?? null;
  const full = {};
  for (const [k, s] of Object.entries({ snack: snackSum, fulfillment: wpSum, protein: tsSum })) {
    if (!s) {
      meta.problems.push(`no saved search for ${k}`);
      continue;
    }
    full[k] = (await api("GET", `/api/searches/${encodeURIComponent(s.id)}`)).data;
    writeJson(`api/search-${k}.json`, full[k]);
  }
  const statusOf = (r) => {
    if (eligibleOf(r)) return "eligible";
    const rs = r.reviewStatus ?? "eligible";
    if (rs === "unsupported" || rs === "rep_rejected") return "removed";
    if (rs === "linked" || r.facility?.reviewStatus === "linked") return "linked";
    if (rs === "needs_review" || r.facility?.reviewStatus === "needs_review") return "held";
    return "not-eligible";
  };
  const specOf = (sv) =>
    (sv?.results ?? []).map((r) => ({
      facilityId: r.facility.id,
      name: r.facility.name,
      city: r.facility.city ?? null,
      status: statusOf(r),
      shortReason: r.shortReason ?? null,
      sharedWorkflow: r.sharedWorkflow ?? null,
    }));
  const allResults = Object.values(full).flatMap((sv) => sv?.results ?? []);
  const firebrand = allResults.find((r) => /^Firebrand/i.test(r.facility.name))?.facility ?? null;
  const directory = allResults.find((r) => /^Best \d+ /i.test(r.facility.name))?.facility ?? null;
  const facData = {};
  for (const [k, f] of Object.entries({ firebrand, directory })) {
    if (!f) {
      meta.problems.push(`no ${k} facility in the saved searches`);
      continue;
    }
    facData[k] = (await api("GET", `/api/facilities/${encodeURIComponent(f.id)}`)).data;
    writeJson(`api/facility-${k}.json`, facData[k]);
  }
  if (maryBrief) writeJson("api/brief-mary.json", (await api("GET", `/api/briefs/${encodeURIComponent(maryBrief.id)}`)).data);
  else meta.problems.push("no brief for Mary's");
  meta.records = {
    snackSearch: snackSum ? { id: snackSum.id, name: snackSum.name, counts: { result: snackSum.resultCount, eligible: snackSum.eligibleCount, review: snackSum.reviewCount, removed: snackSum.removedCount, callable: snackSum.callableCount } } : null,
    fulfillmentSearch: wpSum ? { id: wpSum.id, name: wpSum.name, counts: { result: wpSum.resultCount, eligible: wpSum.eligibleCount, review: wpSum.reviewCount, removed: wpSum.removedCount } } : null,
    proteinSearch: tsSum ? { id: tsSum.id, name: tsSum.name, counts: { result: tsSum.resultCount, eligible: tsSum.eligibleCount, review: tsSum.reviewCount, removed: tsSum.removedCount } } : null,
    otherSearches: searches.filter((s) => ![snackSum, wpSum, tsSum].includes(s)).map((s) => ({ id: s.id, name: s.name, eligible: s.eligibleCount, result: s.resultCount })),
    maryBrief: maryBrief ? { id: maryBrief.id, facility: maryBrief.facilityName, territoryStatus: maryBrief.territoryStatus } : null,
    firebrand: firebrand ? { id: firebrand.id, name: firebrand.name } : null,
    directory: directory ? { id: directory.id, name: directory.name } : null,
    snackRows: (full.snack?.results ?? []).map((r) => ({
      name: r.facility.name,
      status: statusOf(r),
      matchKind: r.matchKind,
      shortReason: r.shortReason ?? null,
      sharedWorkflow: r.sharedWorkflow,
      askFor: r.askFor,
      openingQuestion: r.openingQuestion,
      nextAction: r.nextAction,
      bestRoute: r.bestRoute ?? null,
    })),
  };

  const providers = (await api("GET", "/api/settings/providers")).data;
  const startView = (await api("GET", "/api/calls/start")).data;
  writeJson("api/calls-start.json", startView);
  const fbRowApi = (full.snack?.results ?? []).find((r) => /^Firebrand/i.test(r.facility.name)) ?? null;
  const facWithSearch = firebrand && snackSum ? (await api("GET", `/api/facilities/${encodeURIComponent(firebrand.id)}?searchId=${encodeURIComponent(snackSum.id)}`)).data : null;
  if (facWithSearch) writeJson("api/facility-firebrand-from-snack.json", facWithSearch);
  const X = {
    zoom: ZOOM,
    counts: {
      snack: snackSum ? { eligible: snackSum.eligibleCount, review: snackSum.reviewCount } : null,
      fulfillment: wpSum ? { eligible: wpSum.eligibleCount, review: wpSum.reviewCount } : null,
      protein: tsSum ? { eligible: tsSum.eligibleCount, review: tsSum.reviewCount } : null,
    },
    snackName: snackSum?.name?.slice(0, 80) ?? null,
    snackQuestions: (full.snack?.results ?? []).map((r) => r.openingQuestion).filter(Boolean),
    wpId: wpSum?.id ?? null,
    wpDraft: full.fulfillment?.editDraft ?? null,
    sdrName: providers?.sdrName ?? null,
    firebrandRowQuestion: fbRowApi?.openingQuestion ?? null,
    firebrandFit: facWithSearch?.callPrep?.whyThisSite?.text ?? fbRowApi?.fit?.text ?? null,
    directoryIdentity: facData.directory?.callPrep?.verifyQuestion ?? null,
    referenceNote: "Reference site — outside the territory",
    primarySearchId: (startView?.sources ?? [])[0]?.searchId ?? null,
    populatedFrom: POPULATED_FROM,
  };
  const renamedId = meta.longName?.facilityId ?? null;

  /* ---------------- browser ---------------- */
  browser = await chromium.launch({ executablePath, headless: true });
  const origin = new URL(srv.url).origin;
  async function open(size, urlPath, name) {
    const phone = size.width < 600;
    const ctx = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      isMobile: phone,
      hasTouch: phone,
      deviceScaleFactor: 1,
      locale: "en-US",
      timezoneId: "America/Los_Angeles",
    });
    await ctx.addInitScript(installLib);
    await ctx.route("**/*", (route) => {
      const req = route.request();
      const m = req.method();
      if (["GET", "HEAD", "OPTIONS"].includes(m)) return route.continue();
      const u = new URL(req.url());
      const allowed = u.origin === origin && ALLOWED_WRITES.find((w) => w.method === m && w.path.test(u.pathname));
      const rec = { size: size.key, page: name, method: m, path: u.origin === origin ? u.pathname : u.href };
      if (allowed) {
        meta.allowedWrites.push({ ...rec, why: allowed.why });
        return route.continue();
      }
      meta.blockedRequests.push(rec);
      return route.abort("blockedbyclient");
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => meta.pageErrors.push(`${size.key} ${name}: pageerror ${String(e).slice(0, 240)}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") meta.pageErrors.push(`${size.key} ${name}: console ${msg.text().slice(0, 240)}`);
    });
    await page.goto(srv.url + urlPath, { waitUntil: "domcontentloaded", timeout: 45000 });
    await settle(page);
    if (ZOOM) {
      const fx = await page.evaluate((z) => {
        const before = getComputedStyle(document.body).fontSize;
        document.documentElement.style.fontSize = `${z}%`;
        return { before, after: getComputedStyle(document.body).fontSize, h1: getComputedStyle(document.querySelector("h1") ?? document.body).fontSize };
      }, ZOOM);
      meta.zoomEffect ??= { ...fx, note: "root font-size scales rem/em type; a px font-size does not grow (the run target fails if body text stays put)" };
      await page.waitForTimeout(300);
    }
    return { ctx, page };
  }
  async function settle(page) {
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => document.fonts?.ready).catch(() => {});
    await page
      .waitForFunction(() => !/^\s*Loading\b/i.test(document.querySelector("main")?.innerText ?? "") && !document.querySelector('main [aria-busy="true"]'), null, { timeout: 8000 })
      .catch(() => {});
    await page.waitForTimeout(350);
  }
  const shots = async (page, name, size) => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(OUT, `${name}--${size.key}.png`) });
    await page.screenshot({ path: path.join(OUT, `${name}--${size.key}--full.png`), fullPage: true });
  };
  const measure = async (page, fn, arg) => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(80);
    try {
      return await page.evaluate(fn, arg);
    } catch (e) {
      return { error: String(e?.message ?? e).slice(0, 400) };
    }
  };
  /** Open, measure, screenshot, close; `extra(page, m)` may interact (view-only) and add fields. */
  async function capture(size, name, urlPath, fn, arg, extra) {
    if (!urlPath) return { found: "absent", reason: "no record" };
    const { ctx, page } = await open(size, urlPath, name);
    try {
      const m = await measure(page, fn, arg);
      await shots(page, name, size);
      if (extra) {
        try {
          await extra(page, m);
        } catch (e) {
          m.interactionError = String(e?.message ?? e).slice(0, 400);
          meta.problems.push(`${size.key} ${name}: ${m.interactionError}`);
        }
      }
      return m;
    } catch (e) {
      meta.problems.push(`${size.key} ${name}: ${String(e?.message ?? e).slice(0, 300)}`);
      return { error: String(e?.message ?? e).slice(0, 400) };
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  const refNames = [...new Set(briefs.map((b) => b.orgName).filter(Boolean))];
  const snackSpec = { results: specOf(full.snack), routeLabels: ROUTE_LABELS, kindLabels: KIND_LABELS };
  const hrefs = {};

  for (const size of SIZES) {
    log(`\n— ${size.key}`);
    const S = (sizesOut[size.key] = {});

    S.research = await capture(size, "research", "/research", measureResearch, { refNames }, async (page, m) => {
      m.after = await page.evaluate(measureHooks);
    });
    log(`  research: height ${S.research.pageHeight} · Reference companies y ${S.research.referenceHeading?.y} · provenance ${S.research.provenanceOnPage?.total}`);

    S.snack = await capture(size, "snack", snackSum ? `/research/searches/${encodeURIComponent(snackSum.id)}` : null, measureMatches, snackSpec, async (page, m) => {
      for (const r of m.rows ?? []) if (r.href && !hrefs[r.name]) hrefs[r.name] = r.href;
      m.after = await page.evaluate(measureHooks);
      const rowFacts = (id) =>
        page.evaluate((fid) => {
          const pc = window.__pc;
          const a = [...document.querySelectorAll(`a[href*="/facilities/${fid}"]`)].find((x) => pc.rendered(x) && !x.closest('[data-field="details"]'));
          const row = a?.closest("li[data-result]") ?? a?.closest("li");
          if (!row) return { found: "absent" };
          const q = (sel) => [...row.querySelectorAll(sel)].find((el) => pc.rendered(el)) ?? null;
          const fit = q('[data-field="fit"]');
          const cav = row.querySelector('[data-field="packing-caveat"]');
          const det = row.querySelector('[data-action="evidence-details"]');
          const cb = cav ? cav.getBoundingClientRect() : null;
          return {
            found: "visible",
            fit: fit ? pc.vis(fit) : null,
            caveat: cav && pc.rendered(cav) ? pc.vis(cav) : null,
            caveatBesideFit: !!fit && !!cav && fit.parentElement === cav.parentElement,
            caveatInClosed: !!cav?.closest("details:not([open]), [hidden]"),
            caveatInFirstView: !!cb && pc.rendered(cav) && cb.top >= 0 && cb.bottom <= innerHeight,
            detailsClosed: det ? det.getAttribute("aria-expanded") === "false" : null,
            routeLine: q('[data-field="route-line"]') ? pc.vis(q('[data-field="route-line"]')) : null,
            routeAge: q('[data-field="route-age"]') ? pc.vis(q('[data-field="route-age"]')) : null,
          };
        }, id);
      const fbId = snackSpec.results.find((r) => /^Firebrand/i.test(r.name))?.facilityId;
      const tchoId = snackSpec.results.find((r) => /^TCHO/i.test(r.name) && r.status === "eligible")?.facilityId ?? snackSpec.results.find((r) => /^TCHO/i.test(r.name))?.facilityId;
      m.firebrandRow = fbId ? await rowFacts(fbId) : { found: "absent" };
      m.tchoRow = tchoId ? await rowFacts(tchoId) : { found: "absent" };
      m.domQuestions = await page.evaluate(() => [...document.querySelectorAll('[data-field="opening-question"], [data-prep="question"]')].map((el) => el.textContent.replace(/\s+/g, " ").trim()));
      const eligibleIds = snackSpec.results.filter((r) => r.status === "eligible").map((r) => r.facilityId);
      const allIds = snackSpec.results.filter((r) => r.status !== "removed").map((r) => r.facilityId);
      const fb = snackSpec.results.find((r) => /^Firebrand/i.test(r.name));
      if (!fb) {
        m.selection = { found: "absent", reason: "Firebrand not in the snack search" };
        return;
      }
      // Tick Firebrand's checkbox (view-only: nothing is sent until a campaign is chosen).
      let cb = page.locator(`[data-pc-check="${fb.facilityId}"]`);
      if (!(await cb.count())) cb = page.getByRole("checkbox", { name: /Firebrand/i });
      if (!(await cb.count())) {
        m.selection = { found: "absent", reason: "no checkbox for Firebrand" };
        return;
      }
      await cb.first().check({ timeout: 5000 });
      await page.waitForTimeout(400);
      // Order the visible rows by their position on the page to know the last eligible / last row.
      const order = await page.evaluate((ids) => {
        const ys = ids
          .map((id) => {
            const a = [...document.querySelectorAll(`a[href*="/facilities/${id}"]`)].find((x) => window.__pc.rendered(x) && !x.closest('[data-field="details"]'));
            return a ? { id, y: a.getBoundingClientRect().top + scrollY } : null;
          })
          .filter(Boolean)
          .sort((a, b) => a.y - b.y);
        return ys.map((x) => x.id);
      }, allIds);
      const lastEligibleId = order.filter((id) => eligibleIds.includes(id)).pop() ?? null;
      const lastResultId = order[order.length - 1] ?? null;
      const selArg = { selectedName: fb.name, lastEligibleId, lastResultId };
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
      const atTop = await page.evaluate(measureSelection, selArg);
      await page.screenshot({ path: path.join(OUT, `snack-selected--${size.key}.png`) });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(250);
      const atBottom = await page.evaluate(measureSelection, selArg);
      await page.screenshot({ path: path.join(OUT, `snack-selected-bottom--${size.key}.png`) });
      // The last eligible row brought into view from below: (1) its whole row scrolled to the bottom edge (honors
      // scroll-padding), (2) its name link focused from the top of the page (the browser scrolls focus into view).
      let lastEligibleInView = null;
      let lastEligibleFocused = null;
      if (lastEligibleId) {
        await page.evaluate((id) => {
          const a = [...document.querySelectorAll(`a[href*="/facilities/${id}"]`)].find((x) => window.__pc.rendered(x));
          const row = a?.closest('li, tr, [role="row"], [data-result], article') ?? a;
          row?.scrollIntoView({ block: "end" });
        }, lastEligibleId);
        await page.waitForTimeout(250);
        lastEligibleInView = (await page.evaluate(measureSelection, selArg)).lastEligibleRow;
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(100);
        const link = page.locator(`a[href*="/facilities/${lastEligibleId}"]`).first();
        if (await link.count()) {
          await link.focus();
          await page.waitForTimeout(250);
          lastEligibleFocused = await page.evaluate(() => {
            const el = document.activeElement;
            const bar = document.querySelector("[data-pc-bar]");
            if (!el || !bar) return null;
            const r = el.getBoundingClientRect();
            const b = bar.getBoundingClientRect();
            const overlap = Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top));
            return { focused: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80), top: Math.round(r.top), bottom: Math.round(r.bottom), barTop: Math.round(b.top), overlapPx: Math.round(overlap), covered: overlap > 0 };
          });
        }
      }
      m.selection = { atTop, atBottom, lastEligibleScrolledIntoView: lastEligibleInView, lastEligibleLinkFocused: lastEligibleFocused };
      // Open the campaign picker from the selection bar, record it, close it with Escape (never submitted).
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
      let add = page.locator("[data-pc-bar]").getByRole("button", { name: /campaign/i });
      if (!(await add.count())) add = page.getByRole("button", { name: /add to campaign|create campaign|add .*campaign/i });
      if (!(await add.count())) {
        m.dialog = { found: "absent", reason: "no Add to campaign button" };
        return;
      }
      m.addButtonText = (await add.first().innerText()).replace(/\s+/g, " ").trim();
      await add.first().click({ timeout: 5000 });
      await page.locator('[role="dialog"], [role="alertdialog"], dialog[open]').first().waitFor({ state: "visible", timeout: 6000 }).catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(300);
      m.dialog = await page.evaluate(measureDialog);
      await page.waitForFunction(() => !!document.querySelector('[data-field="campaign-name"]')?.value, null, { timeout: 8000 }).catch(() => {});
      m.dialogFields = await page.evaluate(measureDialogFields);
      await page.screenshot({ path: path.join(OUT, `snack-dialog--${size.key}.png`) });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(350);
      m.dialog.closedByEscape = (await page.evaluate(measureDialog)).found === "absent";
      m.selectionKeptAfterEscape = (await page.evaluate(measureSelection, selArg)).lines;
    });
    const sn = S.snack;
    log(`  snack: first facility y ${sn.firstFacility?.y} · eligible rows fully visible ${sn.eligibleRowsFullyVisible} · bar h ${sn.selection?.atTop?.height} · dialog ${sn.dialog?.found}`);

    S.fulfillment = await capture(size, "fulfillment", wpSum ? `/research/searches/${encodeURIComponent(wpSum.id)}` : null, measureMatches, { results: specOf(full.fulfillment), routeLabels: ROUTE_LABELS, kindLabels: KIND_LABELS }, async (page, m) => {
      m.after = await page.evaluate(measureHooks);
      // Edit this search in one action (GET only): follow the link and read the prefilled form.
      const link = page.locator('a[data-field="edit-search"]').first();
      if (!(await link.count())) return;
      m.editHref = await link.getAttribute("href");
      const blockedBefore = meta.blockedRequests.length;
      await link.click();
      await page.locator("#find-similar[data-mode='edit']").waitFor({ timeout: 15000 }).catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await page.waitForFunction(() => !!document.querySelector("#find-similar input")?.value, null, { timeout: 8000 }).catch(() => {});
      m.editForm = await page.evaluate(measureEditForm);
      m.editWrites = meta.blockedRequests.length - blockedBefore;
      await page.screenshot({ path: path.join(OUT, `fulfillment-edit--${size.key}.png`) });
    });
    S.protein = await capture(size, "protein", tsSum ? `/research/searches/${encodeURIComponent(tsSum.id)}` : null, measureMatches, { results: specOf(full.protein), routeLabels: ROUTE_LABELS, kindLabels: KIND_LABELS }, async (page, m) => {
      m.after = await page.evaluate(measureHooks);
      const sourceIds = (full.protein?.results ?? []).filter((r) => r.heldGroup === "needs_business_name").map((r) => r.facility.id);
      m.held = await page.evaluate((ids) => {
        const pc = window.__pc;
        const named = document.querySelector('[data-field="held-named"]');
        const sources = document.querySelector('[data-field="held-sources"]');
        const rowsOf = (root) => (root ? [...root.querySelectorAll("li")].filter((li) => li.querySelector('a[href*="/facilities/"]')) : []);
        const namedRows = rowsOf(named).map((li) => ({
          y: Math.round(li.getBoundingClientRect().top + scrollY),
          missingFact: !!li.querySelector('[data-field="missing-fact"]'),
          verifyQuestion: li.querySelector('[data-field="verify-question"]') ? pc.norm(li.querySelector('[data-field="verify-question"]').textContent) : null,
        }));
        const srcTop = sources ? Math.round(sources.getBoundingClientRect().top + scrollY) : null;
        const outside = ids.filter((id) => !sources || ![...sources.querySelectorAll(`a[href*="/facilities/${id}"]`)].length);
        return { named: namedRows, sourcesTop: srcTop, namedFirst: srcTop === null || namedRows.every((r) => r.y < srcTop), sourceIds: ids, sourceRowsOutside: outside.length };
      }, sourceIds);
    });
    log(`  fulfillment: message "${(S.fulfillment.firstScreenMessage?.text ?? "absent").slice(0, 80)}" · protein: message "${(S.protein.firstScreenMessage?.text ?? "absent").slice(0, 80)}"`);

    const facSpec = { routeLabels: ROUTE_LABELS };
    const fbHref = firebrand ? hrefs[firebrand.name] ?? `/facilities/${encodeURIComponent(firebrand.id)}` : null;
    S.firebrand = await capture(size, "firebrand", fbHref, measureFacility, facSpec, async (page, m) => {
      m.after = await page.evaluate(measureHooks);
      m.facilityAfter = await page.evaluate(measureFacilityAfter, { fitText: X.firebrandFit });
    });
    log(`  firebrand: phone y ${S.firebrand.phone?.[0]?.y} · ask-for y ${S.firebrand.askFor?.[0]?.y} · opener "${(S.firebrand.opener?.text ?? "").slice(0, 70)}"`);
    const dirHref = directory ? hrefs[directory.name] ?? `/facilities/${encodeURIComponent(directory.id)}` : null;
    S.directory = await capture(size, "directory", dirHref, measureFacility, facSpec, async (page, m) => {
      m.after = await page.evaluate(measureHooks);
      m.facilityAfter = await page.evaluate(measureFacilityAfter, { identitySentence: X.directoryIdentity });
    });
    if (renamedId) {
      S.renamed = await capture(size, "renamed", `/facilities/${encodeURIComponent(renamedId)}?from=search:${encodeURIComponent(snackSum?.id ?? "")}`, measureFacility, facSpec, async (page, m) => {
        m.after = await page.evaluate(measureHooks);
      });
    }

    S.brief = await capture(size, "brief", maryBrief ? `/research/briefs/${encodeURIComponent(maryBrief.id)}` : null, measureBrief, undefined, async (page, m) => {
      m.after = await page.evaluate(measureHooks);
      // The reference site's Add to campaign (GET-only: the dialog reads the preview; Escape closes it).
      const refAdd = page.locator('[data-field="reference-contact"]').getByRole("button", { name: /Add to campaign/ }).first();
      if (await refAdd.count()) {
        const blockedBefore = meta.blockedRequests.length;
        await refAdd.scrollIntoViewIfNeeded();
        await refAdd.click();
        await page.locator('[data-field="campaign-dialog"], [role="dialog"]').first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
        await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
        await page.waitForTimeout(300);
        m.picker = await page.evaluate(measurePicker);
        await page.screenshot({ path: path.join(OUT, `brief-reference-picker--${size.key}.png`) });
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
        m.picker.closedByEscape = (await page.evaluate(measurePicker)).found === "absent";
        m.picker.writes = meta.blockedRequests.length - blockedBefore;
        await page.evaluate(() => window.scrollTo(0, 0));
      } else m.picker = { found: "absent", reason: "no Add to campaign in Contact the reference company" };
      const ctl = page.locator('[data-pc-target="evidence"]');
      if (!(await ctl.count())) {
        m.evidence = { found: "absent", reason: "no Evidence disclosure" };
        return;
      }
      const open = await ctl.first().evaluate((el) => (el.tagName === "SUMMARY" ? el.parentElement.open : el.getAttribute("aria-expanded") === "true"));
      if (!open) await ctl.first().click({ timeout: 5000 });
      await page.waitForTimeout(500);
      m.evidence = await page.evaluate(measureEvidence);
      await page.evaluate(() => {
        const c = document.querySelector('[data-pc-target="evidence"]');
        if (c) window.scrollTo(0, c.getBoundingClientRect().top + scrollY - 80);
      });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(OUT, `brief-evidence--${size.key}.png`) });
      await page.screenshot({ path: path.join(OUT, `brief-evidence--${size.key}--full.png`), fullPage: true });
      // Claim attribution → excerpt focused → Back to claim, with the keyboard only (in-page anchors; GET-only).
      const attr = page.locator('[data-field="claim-attribution"]').first();
      if (await attr.count()) {
        const href = await attr.getAttribute("href");
        await attr.focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(600);
        const s1 = await page.evaluate(() => ({ hash: location.hash, activeId: document.activeElement?.id ?? null, activeField: document.activeElement?.getAttribute("data-field") ?? null }));
        let foundBack = false;
        for (let i = 0; i < 15 && !foundBack; i++) {
          await page.keyboard.press("Tab");
          foundBack = await page.evaluate(() => document.activeElement?.getAttribute("data-field") === "back-to-claim");
        }
        if (foundBack) await page.keyboard.press("Enter");
        await page.waitForTimeout(500);
        const s2 = await page.evaluate(() => ({ hash: location.hash, activeId: document.activeElement?.id ?? null }));
        m.claimKeyboard = { href, s1, foundBack, s2, ok: !!href && s1.hash === href && s1.activeField === "excerpt" && `#${s1.activeId}` === href && foundBack && /^#claim-/.test(s2.hash) };
      } else m.claimKeyboard = { ok: false, reason: "no claim attribution" };
    });
    log(`  brief: evidence sources ${S.brief.evidence?.sourceRows} · excerpts visible ${S.brief.evidence?.excerptsVisibleWithoutFurtherClicks} · markdown ${S.brief.evidence?.markdownLinkText?.count} · meta-og ${S.brief.evidence?.metaOgText?.count}`);

    for (const name of ["calls", "campaigns", "handoffs", "metrics", "settings", "workflow"]) {
      S[name] = await capture(size, name, `/${name}`, measureUtility, undefined, async (page, m) => {
        m.after = await page.evaluate(measureHooks);
      });
    }
    log(`  utility: ${["calls", "campaigns", "handoffs", "metrics"].map((n) => `${n} empty Δx ${S[n].emptyHeading?.deltaXFromH1 ?? "absent"}`).join(" · ")}`);
  }

  if (POPULATED_FROM) {
    const dest = path.join(OUT, "populated");
    fs.mkdirSync(dest, { recursive: true });
    const pngs = fs.existsSync(POPULATED_FROM) ? fs.readdirSync(POPULATED_FROM).filter((f) => f.toLowerCase().endsWith(".png")) : [];
    for (const f of pngs) fs.copyFileSync(path.join(POPULATED_FROM, f), path.join(dest, f));
    meta.populated = { from: path.relative(ROOT, POPULATED_FROM), files: pngs };
    if (!pngs.length) meta.problems.push(`no PNGs in --populated-from ${POPULATED_FROM}`);
    const pj = path.join(POPULATED_FROM, "populated.json");
    X.populatedFile = path.relative(ROOT, pj);
    if (fs.existsSync(pj)) {
      X.populated = JSON.parse(fs.readFileSync(pj, "utf8"));
      const buildAt = fs.statSync(path.join(ROOT, ".next", "BUILD_ID")).mtimeMs;
      const popAt = fs.statSync(pj).mtimeMs;
      X.buildAt = new Date(buildAt).toISOString();
      X.populatedAt = new Date(popAt).toISOString();
      X.populatedFresh = popAt > buildAt && X.populated?.buildId === buildId;
      fs.copyFileSync(pj, path.join(dest, "populated.json"));
    }
  }
  targetsCtx = X;
} catch (e) {
  exitCode = 1;
  meta.problems.push(`fatal: ${String(e?.stack ?? e).slice(0, 800)}`);
  console.error(e);
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop().catch(() => {});
  meta.sourceSha256AtEnd = sha256(SRC_DB);
  if (meta.sourceSha256AtEnd !== meta.sourceSha256Before) {
    meta.problems.push("SOURCE DATABASE CHANGED during the run");
    exitCode = 1;
  }
  if (KEEP_DB) meta.keptDb = dbPath;
  else {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may hold the file briefly */
    }
  }
  meta.finishedAt = new Date().toISOString();
  const summary = {};
  for (const [k, S] of Object.entries(sizesOut)) {
    try {
      summary[k] = summarize(S);
    } catch (e) {
      summary[k] = { error: String(e?.message ?? e) };
    }
  }
  writeJson("measurements.json", { meta, summary, sizes: sizesOut });
  if (targetsCtx) {
    const targets = evaluateTargets(sizesOut, targetsCtx);
    targets.push({ page: "All", size: "run", target: "0 page errors", pass: meta.pageErrors.length === 0, value: meta.pageErrors.slice(0, 10) });
    targets.push({ page: "All", size: "run", target: "0 blocked non-GET requests (only POST /api/queue/block allowed)", pass: meta.blockedRequests.length === 0, value: meta.blockedRequests.slice(0, 10) });
    targets.push({ page: "All", size: "run", target: "the source database is unchanged", pass: meta.sourceSha256AtEnd === meta.sourceSha256Before, value: meta.sourceSha256AtEnd });
    if (ZOOM) {
      // QA finding 4: the zoom checks are vacuous unless the type actually grows with the root font-size.
      const fx = meta.zoomEffect ?? {};
      const grew = parseFloat(fx.after) >= parseFloat(fx.before) * (ZOOM / 100) * 0.98;
      targets.push({ page: "All", size: "run", target: `${ZOOM}% root font-size: body text grows (${fx.before ?? "?"} → ${fx.after ?? "?"})`, pass: !!fx.before && grew, value: fx });
    }
    const failed = targets.filter((t) => !t.pass);
    writeJson("targets.json", { generatedAt: new Date().toISOString(), buildId, zoom: ZOOM, longNames: LONG_NAMES, total: targets.length, failed: failed.length, targets });
    log(`targets: ${targets.length - failed.length}/${targets.length} met · ${path.relative(ROOT, path.join(OUT, "targets.json"))}`);
    for (const f of failed) log(`  MISS ${f.page} · ${f.size} · ${f.target}`);
    if (!ZOOM) {
      try {
        writeComparison(BEFORE_DIR, SIZES, targets);
        log(`comparison: ${path.relative(ROOT, path.join(OUT, "comparison.html"))}`);
      } catch (e) {
        log(`comparison not written: ${e?.message ?? e}`);
      }
    }
    if (CHECK && failed.length) exitCode = 1;
  } else if (CHECK) exitCode = 1;
  log(`\nmeasurements: ${path.relative(ROOT, path.join(OUT, "measurements.json"))}`);
  log(`blocked requests: ${meta.blockedRequests.length} · allowed on-load writes: ${meta.allowedWrites.length} · page errors: ${meta.pageErrors.length} · problems: ${meta.problems.length}`);
  for (const p of meta.problems) log(`  problem: ${p}`);
}
process.exit(exitCode);

/* ------------------------------------------------------------------ */
/* E2 targets (--check) and the BEFORE | AFTER comparison page          */
/* ------------------------------------------------------------------ */

/** Evaluate docs/pilot/IMPLEMENTATION_PLAN.md E2 against the measurements; every row { page, size, target, pass, value }. */
function evaluateTargets(sizesOut, X) {
  const T = [];
  const add = (page, size, target, pass, value) => T.push({ page, size, target, pass: !!pass, value: value ?? null });
  const vis = (d) => d && d.found === "visible";
  const inView = (d) => vis(d) && d.inFirstView === true;
  const under = (d, h) => vis(d) && d.bottom <= h;
  for (const [key, S] of Object.entries(sizesOut)) {
    const [W, H] = key.split("x").map(Number);
    const phone = W < 600;
    if (X.zoom) {
      for (const [n, label] of [["research", "Research"], ["snack", "snack matches"], ["renamed", "renamed facility"], ["brief", "Mary's brief"], ["calls", "Calls"]]) {
        const a = S[n]?.after;
        if (!a) {
          add(label, key, "captured at zoom", false, S[n]?.error ?? "absent");
          continue;
        }
        add(label, key, `${X.zoom}% text: no horizontal scroll`, a.overflowX === false, a.overflowX);
        add(label, key, `${X.zoom}% text: no overlapping first-view boxes`, (a.firstViewOverlaps ?? []).length === 0, a.firstViewOverlaps);
      }
      add("snack matches", key, "zoom: the packing caveat is still visible", (S.snack?.after?.caveatsVisible ?? []).some((t) => /packing method unconfirmed/i.test(t)), S.snack?.after?.caveatsVisible);
      add("Mary's brief", key, "zoom: the identity caveat (Outside territory) is still visible", vis(S.brief?.after?.identityLine) && /outside territory/i.test(S.brief.after.identityLine.text ?? ""), S.brief?.after?.identityLine);
      add("snack matches", key, "zoom: the selection bar does not cover the last row", S.snack?.selection?.atBottom?.lastResultRow?.covered === false, S.snack?.selection?.atBottom?.lastResultRow);
      add("renamed facility", key, "long name shown in full on the record", vis(S.renamed?.h1) && (S.renamed.h1.text ?? "").length >= 80, S.renamed?.h1?.text);
      continue;
    }

    /* Research */
    const ra = S.research?.after ?? {};
    if (phone) {
      for (const want of ["Find plants", "Research a company"]) {
        const s = (ra.shortcuts ?? []).find((x) => x.text === want);
        add("Research", key, `"${want}" shortcut inside the first view`, s && s.inFirstView, s);
      }
    }
    const live = S.research?.provenanceOnPage;
    add("Research", key, '"Live research · <date>" appears once on the page when all items share it', vis(ra.sharedProvenance) ? (live?.total ?? 0) === 1 : (Object.keys(live?.byString ?? {}).length > 1), { shared: ra.sharedProvenance?.text, onPage: live });
    const rowFor = (re) => (ra.matchActions ?? []).find((m) => re.test(m.row));
    const mary = rowFor(/Mary/i);
    const wp = rowFor(/World Pantry/i);
    const ts = rowFor(/True Story/i);
    const c = X.counts;
    add("Research", key, `Mary's row: "View ${c.snack?.eligible} eligible" + "${c.snack?.review} need review"`, mary && mary.text === `View ${c.snack?.eligible} eligible` && (mary.secondary ?? []).some((s) => s === `${c.snack?.review} need review` || s === `${c.snack?.review} needs review`), mary);
    add("Research", key, 'World Pantry: "0 matches" + "Edit this search"', wp && wp.text === "0 matches" && (wp.secondary ?? []).some((s) => /^Edit this search$/.test(s)), wp);
    add("Research", key, `True Story: "Review ${c.protein?.review} held"`, ts && ts.text === `Review ${c.protein?.review} held`, ts);

    /* Snack matches */
    const sn = S.snack ?? {};
    const sa = sn.after ?? {};
    if (key === "1366x768") {
      add("Snack matches", key, "≥ 2 eligible rows with name, fit, route and role in the first view", (sn.eligibleRowsFullyVisible ?? 0) >= 2, sn.eligibleRowsFullyVisible);
      const ha = Array.isArray(sn.headerAlignment) ? sn.headerAlignment : null;
      add("Snack matches", key, "header vs row Δx ≤ 2 px for every column", ha && ha.length >= 3 && ha.every((h) => h.deltaX !== null && Math.abs(h.deltaX) <= 2), sn.headerAlignment);
    }
    if (phone) {
      const firstElig = (sn.rows ?? []).filter((r) => r.status === "eligible").sort((a, b) => (a.nameEl?.y ?? 1e9) - (b.nameEl?.y ?? 1e9))[0];
      const route = firstElig && (firstElig.routeType?.found === "visible" ? firstElig.routeType : firstElig.phone);
      add("Snack matches", key, "the first eligible row's name, fit and route in the first view", firstElig && inView(firstElig.nameEl) && inView(firstElig.fit) && inView(route), firstElig && { name: firstElig.name, nameY: firstElig.nameEl?.y, fitY: firstElig.fit?.y, routeY: route?.y });
    }
    add("Snack matches", key, "glossary (Match criteria / Match types) closed", (sa.helpButtons ?? []).length >= 2 && sa.helpButtons.every((b) => b.expanded === "false"), sa.helpButtons);
    add("Snack matches", key, 'row control "Evidence & details" on every eligible row', (sa.detailsButtons ?? []).length >= (c.snack?.eligible ?? 1) && sa.detailsButtons.every((b) => /^Evidence & details\b/.test(b.text)), sa.detailsButtons);
    const fb = sn.firebrandRow ?? {};
    add("Snack matches", key, 'Firebrand fit "Baking and mixing documented here in 2022."', fb.fit === "Baking and mixing documented here in 2022.", fb.fit);
    add("Snack matches", key, '"Packing method unconfirmed" beside the fit, visible with Evidence & details closed' + (key === "1366x768" ? ", in the first view" : ""), fb.caveat === "Packing method unconfirmed" && fb.caveatBesideFit && !fb.caveatInClosed && fb.detailsClosed && (key !== "1366x768" || fb.caveatInFirstView), fb);
    add("Snack matches", key, 'Firebrand route line "Company line · Ask for the production or packing manager"', fb.routeLine === "Company line · Ask for the production or packing manager", fb.routeLine);
    add("Snack matches", key, 'no opening question contains "bagged"', !(X.snackQuestions ?? []).some((q) => /bagged/i.test(q)) && !(sn.domQuestions ?? []).some((q) => /bagged/i.test(q)), { api: X.snackQuestions, dom: sn.domQuestions });
    add("Snack matches", key, 'TCHO shows the route-age label "Number dated 2021"', sn.tchoRow?.routeAge === "Number dated 2021", sn.tchoRow);

    /* Snack selected + dialog */
    const top = sn.selection?.atTop;
    if (phone) add("Snack selected", key, "selection bar ≤ 64 px tall", top && top.height <= 64, top?.height);
    if (key === "1366x768") add("Snack selected", key, "selection bar is one line", top && (top.lines ?? []).length === 1, top?.lines);
    add("Snack selected", key, "no will-add sentence in the bar", top && !(top.lines ?? []).some((l) => /adds? \d+ facilit/i.test(l)), top?.lines);
    add("Snack selected", key, "the last row stays reachable (not under the bar)", sn.selection?.atBottom?.lastResultRow?.covered === false, sn.selection?.atBottom?.lastResultRow);
    add("Snack selected", key, "dialog name prefilled with the stored search name", sn.dialogFields?.nameValue === X.snackName, { value: sn.dialogFields?.nameValue, stored: X.snackName });
    add("Snack selected", key, 'dialog commit "Create campaign with 1 facility"', sn.dialogFields?.commit === "Create campaign with 1 facility", sn.dialogFields?.commit);
    add("Snack selected", key, "Escape closes the dialog and keeps the selection", sn.dialog?.closedByEscape === true && (sn.selectionKeptAfterEscape ?? []).some((l) => /^1 selected\b/.test(l)), { closed: sn.dialog?.closedByEscape, kept: sn.selectionKeptAfterEscape });

    /* Fulfillment (zero) */
    const fu = S.fulfillment ?? {};
    add("Fulfillment (zero)", key, "Edit this search visible in the first view, href /research?edit=<id>#find-similar", inView(fu.after?.editSearch) && fu.editHref === `/research?edit=${X.wpId}#find-similar`, { at: fu.after?.editSearch, href: fu.editHref });
    const ef = fu.editForm ?? {};
    const q = (ef.fields ?? []).find((f) => /what to find/i.test(f.label ?? ""));
    const nm = (ef.fields ?? []).find((f) => /search name/i.test(f.label ?? ""));
    add("Fulfillment (zero)", key, "one action: query, reference, name and read-only territory prefilled; no non-GET request", ef.mode === "edit" && q?.value === X.wpDraft?.query && ef.reference === (X.wpDraft?.referenceBriefId ?? "") && nm?.value === X.wpDraft?.name && !!X.wpDraft?.territoryName && ef.territory.includes(X.wpDraft.territoryName) && (fu.editWrites ?? 0) === 0, { form: ef, draft: X.wpDraft, writes: fu.editWrites });

    /* Protein (held only) */
    const pr = S.protein ?? {};
    add("Protein (held only)", key, "the held list starts in the first view", inView(pr.after?.needsReviewHeading) || (vis(pr.after?.needsReview) && pr.after.needsReview.y < H), pr.after?.needsReviewHeading);
    add("Protein (held only)", key, "glossary closed", (pr.after?.helpButtons ?? []).every((b) => b.expanded === "false"), pr.after?.helpButtons);
    add("Protein (held only)", key, 'directory/map rows under "Sources needing a business name"', (pr.held?.sourceRowsOutside ?? 1) === 0, pr.held);
    add("Protein (held only)", key, 'named holds first, each with a missing fact and an "Ask first" question', pr.held && pr.held.namedFirst && pr.held.named.every((n) => n.missingFact && /^Ask first/i.test(n.verifyQuestion ?? "")), pr.held);

    /* Firebrand facility */
    const fa = S.firebrand?.facilityAfter ?? {};
    if (key === "1366x768") {
      add("Firebrand facility", key, "number, routing instruction and the routed question above y = 768", under(fa.number, H) && under(fa.routeLine, H) && under(fa.question, H), { number: fa.number?.bottom, route: fa.routeLine?.bottom, question: fa.question?.bottom });
    }
    if (phone) add("Firebrand facility", key, "name, fact and number above y = 844", under(fa.h1, H) && under(fa.fact, H) && under(fa.number, H), { h1: fa.h1?.bottom, fact: fa.fact?.bottom, number: fa.number?.bottom });
    add("Firebrand facility", key, "the fit sentence appears once on the page", fa.fitOccurrences === 1, fa.fitOccurrences);
    add("Firebrand facility", key, "no relabel note in call prep", fa.relabelInCallPrep === false, fa.relabelInCallPrep);
    add("Firebrand facility", key, `opener starts "Hi, this is ${X.sdrName}"`, (fa.say?.text ?? "").includes(`Hi, this is ${X.sdrName}`), fa.say?.text);
    add("Firebrand facility", key, "call-prep background is --surface; only the .say callout is --ref-bg", fa.callPrepBackground === fa.surface && (fa.peachElements ?? []).length >= 1 && fa.peachElements.every((e) => /\.say\b/.test(e)), { bg: fa.callPrepBackground, surface: fa.surface, peach: fa.peachElements });
    add("Firebrand facility", key, "the routed question equals the snack search row's opening question", !!fa.question?.question && fa.question.question === X.firebrandRowQuestion, { page: fa.question?.question, row: X.firebrandRowQuestion });

    /* Directory record */
    const da = S.directory?.facilityAfter ?? {};
    add("Directory record", key, '"Verify facility identity" in the first view', inView(da.verifyIdentity), da.verifyIdentity);
    add("Directory record", key, 'no "Production plant · Published" in the first view', da.productionPublishedFirstView === false, da.productionPublishedFirstView);
    add("Directory record", key, "the identity sentence occurs once", da.identitySentenceOccurrences === 1, { n: da.identitySentenceOccurrences, sentence: X.directoryIdentity });

    /* Mary's brief */
    const ba = S.brief?.after ?? {};
    add("Mary's brief", key, 'identity line with "Reference site" and "Outside territory" in the first view', inView(ba.identityLine) && /Reference site/.test(ba.identityLine.text ?? "") && /Outside territory/.test(ba.identityLine.text ?? ""), ba.identityLine);
    add("Mary's brief", key, "the primary local-matches control in the first view", inView(ba.localMatchesPrimary), ba.localMatchesPrimary);
    const pk = S.brief?.picker ?? {};
    add("Mary's brief", key, 'reference "Add to campaign" names the Reno site, "Reno, NV" and the reference-site note; GET-only', pk.found === "visible" && /Reno/.test(pk.title ?? pk.text ?? "") && /Reno, NV/.test(pk.text ?? "") && pk.text.includes(X.referenceNote) && pk.closedByEscape === true && (pk.writes ?? 0) === 0, pk);
    const ev = S.brief?.evidence ?? {};
    add("Mary's brief", key, "evidence open: 9 source rows", ev.sourceRows === 9, ev.sourceRows);
    add("Mary's brief", key, "evidence open: 0 excerpts visible", ev.excerptsVisibleWithoutFurtherClicks === 0, ev.excerptsVisibleWithoutFurtherClicks);
    add("Mary's brief", key, "evidence open: 0 literal Markdown links and 0 meta-og in summaries", ev.markdownLinkText?.count === 0 && ev.metaOgText?.count === 0, { md: ev.markdownLinkText, og: ev.metaOgText });
    add("Mary's brief", key, "the GOED packet is one row", (ev.sources ?? []).filter((s) => /goed/i.test(`${s.title ?? ""} ${s.headline ?? ""} ${s.href ?? ""}`)).length === 1, (ev.sources ?? []).filter((s) => /goed/i.test(`${s.title ?? ""} ${s.headline ?? ""} ${s.href ?? ""}`)).map((s) => s.title));
    if (key === "1366x768") add("Mary's brief", key, "expanded evidence section ≤ 900 px", (ev.section?.height ?? 1e9) <= 900, ev.section?.height);
    add("Mary's brief", key, "claim attribution → excerpt focused → back to claim, by keyboard", S.brief?.claimKeyboard?.ok === true, S.brief?.claimKeyboard);

    /* Calls / Campaigns / Handoffs / Metrics */
    const ca = S.calls?.after ?? {};
    add("Calls (empty)", key, "one empty state (emptyStatePanels = 1) inside calls-start", (ca.emptyStates ?? []).length === 1 && vis(ca.callsStart), { emptyStates: ca.emptyStates, callsStart: ca.callsStart?.found });
    add("Calls (empty)", key, "empty-state heading Δx from h1 ≤ 2 px", (ca.emptyStates ?? []).length === 1 && Math.abs(ca.emptyStates[0].deltaX ?? 99) <= 2, ca.emptyStates);
    add("Calls (empty)", key, "primary text matches ^Review \\d+ eligible in .+", /^Review \d+ eligible in .+/.test(ca.callsStartPrimary?.text ?? ""), ca.callsStartPrimary?.text);
    add("Calls (empty)", key, "the saved-records list shown as secondary with its provenance", (ca.callsStartSources ?? []).some((s) => s.searchId !== X.primarySearchId && /Saved public record/.test(s.text)), ca.callsStartSources);
    for (const [n, label] of [["campaigns", "Campaigns"], ["handoffs", "Handoffs"]]) {
      const a = S[n]?.after ?? {};
      add(label, key, "one empty state, heading Δx from h1 ≤ 2 px", (a.emptyStates ?? []).length === 1 && Math.abs(a.emptyStates[0].deltaX ?? 99) <= 2, a.emptyStates);
    }
    const ma = S.metrics?.after ?? {};
    add("Metrics", key, 'the counting definition once; "How these are counted" present', ma.countingDefinition === 1 && ma.howCounted >= 1, { definition: ma.countingDefinition, how: ma.howCounted });

    /* All */
    if (phone) {
      const over = Object.entries(S).filter(([, m]) => m && typeof m === "object" && m.overflowX).map(([n, m]) => `${n}: ${m.overflowX}`);
      add("All", key, "no horizontal page scroll at 390", over.length === 0, over);
    }
  }

  /* Calls (populated), from the regenerated r2c captures (fixture-verified) */
  if (!X.zoom && X.populatedFrom) {
    const P = X.populated;
    add("Calls (populated)", "r2c", "r2c/populated.json exists and is newer than the build", !!P && X.populatedFresh === true, { file: X.populatedFile, fresh: X.populatedFresh, buildAt: X.buildAt, populatedAt: X.populatedAt });
    for (const [key, o] of Object.entries(P?.sizes ?? {})) {
      const p = o.panel ?? {};
      add("Calls (populated)", key, "routingInstruction directly under the number; number, route type and role in one group", p.routeDirectlyUnderNumber === true && p.numberRouteRoleGrouped === true, { route: p.routeLine?.text, error: o.error });
      add("Calls (populated)", key, `≥ --space-task (${p.spaceTask ?? "?"} px) between .say and .actions, with the hairline`, typeof p.gapSayToActions === "number" && p.gapSayToActions >= (p.spaceTask ?? 32) && p.actions?.hairline === true, { gap: p.gapSayToActions, border: p.actions?.borderTop });
      add("Calls (populated)", key, "due-callback banner line 2 carries the person and the referrer", p.bannerLine2PersonAndReferrer === true, p.banner?.lines);
      if (key === "390x844") add("Calls (populated)", key, "the last queue item and its outcome controls are reachable", !!o.lastItem?.reachable && !!o.lastItemLogOutcome?.reachable && !!o.lastItemSave?.reachable, { last: o.lastItem, log: o.lastItemLogOutcome, save: o.lastItemSave });
    }
  }
  return T;
}



function writeComparison(beforeDir, sizes, targets) {
  const PAIRS = [
    ["research", "Research", "shortcuts in the first view at 390; one shared provenance line; View N eligible / Review N held / 0 matches"],
    ["snack", "Snack matches", "1366: ≥ 2 eligible rows with name, fit, route and role; 390: the first row's name, fit and route"],
    ["firebrand", "Firebrand facility", "1366: number, routing line and question above 768; 390: name, fact and number above 844"],
    ["brief-evidence", "Mary's brief, evidence open", "9 source rows, 0 excerpts open, no Markdown or meta-og in summaries"],
  ];
  const rel = (p) => path.relative(OUT, p).split(path.sep).join("/");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const rows = [];
  for (const [name, title, target] of PAIRS) {
    for (const size of sizes) {
      const before = path.join(beforeDir, `${name}--${size.key}.png`);
      const after = path.join(OUT, `${name}--${size.key}.png`);
      const results = targets.filter((t) => t.size === size.key && t.page.startsWith(title.split(",")[0].replace(" facility", " facility")));
      const passCount = results.filter((t) => t.pass).length;
      rows.push(`<section><h2>${esc(title)} · ${size.key}</h2><p class="cap">Target: ${esc(target)}. Measured: ${passCount}/${results.length} targets met${results.length ? ` (${results.filter((t) => !t.pass).map((t) => esc(t.target)).join("; ") || "all met"})` : ""}.</p>
<div class="pair"><figure><figcaption>BEFORE</figcaption>${fs.existsSync(before) ? `<img src="${esc(rel(before))}" alt="BEFORE ${esc(title)} ${size.key}">` : "<p>(no BEFORE capture)</p>"}</figure><figure><figcaption>AFTER</figcaption>${fs.existsSync(after) ? `<img src="${esc(rel(after))}" alt="AFTER ${esc(title)} ${size.key}">` : "<p>(no AFTER capture)</p>"}</figure></div></section>`);
    }
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pilot BEFORE | AFTER</title><style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#222;background:#fff}h1{font-size:22px}h2{font-size:16px;margin:28px 0 4px}
.cap{color:#555;margin:0 0 8px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}figure{margin:0}figcaption{font-weight:600;margin-bottom:4px}
img{max-width:100%;border:1px solid #ccc}</style></head><body><h1>Pilot pass · BEFORE | AFTER first views</h1>
<p>BEFORE: ${esc(path.relative(ROOT, beforeDir))} · AFTER: ${esc(path.relative(ROOT, OUT))} · ${esc(new Date().toISOString())}. Local file; not published.</p>
${rows.join("\n")}</body></html>`;
  fs.writeFileSync(path.join(OUT, "comparison.html"), html);
}
