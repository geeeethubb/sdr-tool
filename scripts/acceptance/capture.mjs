// BEFORE / AFTER capture for the visual and credibility acceptance checks (docs/audit/Formic_SDR_Claude_Code_System_Prompt.md §6).
//
//   node scripts/acceptance/capture.mjs --out test-results/before                 # default scenario "observed"
//   node scripts/acceptance/capture.mjs --out test-results/after --scenario ok
//   node scripts/acceptance/capture.mjs --out <dir> --no-browser                    # API data + defect probes only
//   options: --sizes 1366x768,840x900,390x844,855x643,1440x900 (default: the pilot sizes plus the older acceptance
//            sizes, docs/pilot/IMPLEMENTATION_PLAN.md QA2) · --timeout-min 10 · --keep-db (keep the temp database)
//
// What it does (needs a production build: `npm run build`; it never builds):
//  1. Starts the local mock of the Anthropic Messages API (scripts/lib/mock-anthropic.mjs) with the chosen scenario.
//     "observed" is TEST DATA reproducing the defect shapes seen after a live batch (mock-anthropic-observed.mjs).
//  2. Starts `next start` on a free port against a NEW temporary database (os.tmpdir) with ANTHROPIC_API_KEY=test-key and
//     ANTHROPIC_BASE_URL=<mock>. ./data is never opened; port 3000 is never used.
//  3. Launches the first research batch and waits until every run has finished.
//  4. With playwright-core + an installed Chrome/Edge, at 390×844, 855×643 and 1440×900, opens Research, Mary's brief,
//     World Pantry's brief, the snack/bakery matches, the fulfillment matches and Firebrand's facility detail; saves an
//     above-the-fold PNG and a full-page PNG of each, and records layout measurements.
//
// Output (--out, default test-results/capture-<scenario>):
//   <page>--<W>x<H>.png, <page>--<W>x<H>--full.png
//   measurements.json   per page and size: page height, y of the first facility name on matches pages (and whether it
//                       is inside the first viewport), y of the brief's site/territory line, key unknown, contact route
//                       and opener, the counts shown on screen. Anything not found is recorded as "absent" (or
//                       "hidden" when it is in the DOM but not rendered, e.g. inside a closed disclosure).
//   observations.json   probes over the API data for each observed defect (true = the defect shape is present) and
//                       the positive controls, so BEFORE and AFTER can be compared without reading screenshots.
//   api/*.json          the raw API views the probes read (batch, briefs, searches, facility).
//
// Selectors are text/role based (headings, labels, facility links, the brief's own text from the API) so the same
// script can measure a redesigned UI; a missing element is recorded, never thrown.
//
// AFTER acceptance (spec §6.1; `npm run acceptance:visual`), recorded in assertions.json and failing the run (exit 1):
//   - snack/bakery matches: the first ELIGIBLE facility name is inside the first viewport at every size;
//   - Mary's brief: the first view shows the site and the main unknown, plus the route and the opener or the labeled
//     shortcut to them: a[href="#reference-contact"] ("Contact the reference company") on a reference brief,
//     a[href="#prep-number"] ("Jump to number and opener") or the older a[href="#prep-route"] on a local target;
//   - fulfillment matches (nothing eligible): a useful message inside the first viewport;
//   - no horizontal overflow at 390 px on any captured page; rows held for review carry no checkbox;
//   - the sticky selection bar never covers the last result or the focused element (snack matches, all selected);
//   - keyboard Tab order follows DOM and reading order with a visible focus ring (Research, Mary's brief, Matches);
//   - sources are reachable: the brief's call prep carries in-page claim attributions (Publisher · year → the
//     excerpt), a match's "Evidence & details" and the facility record carry the source links;
//   - no numeric lead score and no source date without a year in any captured page (text and tooltips);
//   - the observed-defect probes are absent and the positive controls present (review-aware: a record held for
//     review, or linked to the same site, is not an actionable prospect).
//   Then, when a BEFORE capture exists (--before, default test-results/before), side-by-side BEFORE | AFTER images go
//   to --compare (default test-results/compare/<page>--<size>.png) with compare/summary.json of the numbers.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, makeClient, startServer, tempDir, waitFor } from "../lib/server.mjs";
import { SCENARIOS, startMockAnthropic } from "../lib/mock-anthropic.mjs";

/* ------------------------------------------------------------------ */
/* Arguments                                                           */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const arg = (name, dflt = undefined) => {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(name);
if (flag("--help") || flag("-h")) {
  console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
  process.exit(0);
}
const SCENARIO = arg("--scenario", "observed");
if (!SCENARIOS.includes(SCENARIO)) {
  console.error(`Unknown --scenario "${SCENARIO}" (one of ${SCENARIOS.join(", ")})`);
  process.exit(2);
}
const OUT = path.resolve(arg("--out", path.join(ROOT, "test-results", `capture-${SCENARIO}`)));
const TIMEOUT_MS = Number(arg("--timeout-min", "10")) * 60000;
const NO_BROWSER = flag("--no-browser");
const KEEP_DB = flag("--keep-db");
const BEFORE_DIR = path.resolve(arg("--before", path.join(ROOT, "test-results", "before")));
const COMPARE_DIR = path.resolve(arg("--compare", path.join(ROOT, "test-results", "compare")));
const NO_ASSERT = flag("--no-assert"); // BEFORE captures: measure only
const SIZES = (arg("--sizes", "1366x768,840x900,390x844,855x643,1440x900") ?? "")
  .split(",")
  .map((s) => s.trim().match(/^(\d+)x(\d+)$/))
  .filter(Boolean)
  .map((m) => ({ width: Number(m[1]), height: Number(m[2]), key: `${m[1]}x${m[2]}` }));

const DATA_DIR = path.join(ROOT, "data");
if (path.resolve(OUT).toLowerCase().startsWith(DATA_DIR.toLowerCase())) {
  console.error("Refusing to write captures under ./data");
  process.exit(2);
}
fs.mkdirSync(path.join(OUT, "api"), { recursive: true });

const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((p) => fs.existsSync(p));

const writeJson = (rel, data) => fs.writeFileSync(path.join(OUT, rel), JSON.stringify(data, null, 2));
const log = (...a) => console.log(...a);

/* ------------------------------------------------------------------ */
/* In-page measurement (runs in the browser; must be self-contained)   */
/* ------------------------------------------------------------------ */

/**
 * spec: { kind, labels: {name: [regexSource, ...]}, texts: {name: [needle, ...]}, facilityNames: string[],
 *         referenceNames: string[], routeLabelRe: string }
 */
function measureInPage(spec) {
  const vh = window.innerHeight;
  const norm = (s) =>
    String(s ?? "")
      .replace(/[\u2018\u2019\u02bc]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "svg", "SVG", "PATH"]);
  const all = [...document.body.querySelectorAll("*")].filter((el) => !SKIP.has(el.tagName));
  const textOf = new Map(all.map((el) => [el, norm(el.textContent)]));
  const rendered = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
    }
    return true;
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { y: Math.round(r.top + window.scrollY), bottom: Math.round(r.bottom + window.scrollY) };
  };
  const result = (els, how) => {
    if (!els.length) return { found: "absent", how };
    const vis = els.filter(rendered);
    if (!vis.length) return { found: "hidden", how, text: textOf.get(els[0])?.slice(0, 100) ?? null };
    const best = vis.map((el) => ({ el, ...box(el) })).sort((a, b) => a.y - b.y)[0];
    return {
      found: "visible",
      how,
      y: best.y,
      bottom: best.bottom,
      withinViewport: best.y >= 0 && best.y < vh,
      fullyWithinViewport: best.y >= 0 && best.bottom <= vh,
      tag: best.el.tagName.toLowerCase(),
      text: (textOf.get(best.el) ?? "").slice(0, 120),
    };
  };
  /** Elements whose whole (short) text matches a label pattern. */
  const findLabel = (sources) => {
    const res = (sources ?? []).map((s) => new RegExp(s, "i"));
    const els = all.filter((el) => {
      const t = textOf.get(el);
      return t && t.length <= 80 && res.some((re) => re.test(t)) && ![...el.children].some((c) => textOf.get(c) === t);
    });
    return result(els, "label");
  };
  /**
   * Deepest elements containing one of the text snippets: the earliest visible hit across all needles (a page may show
   * the verify question or the operator opener in call prep and the switchboard script further down).
   */
  const findText = (needles) => {
    const found = [];
    for (const needle of needles ?? []) {
      const n = norm(needle);
      if (!n || n.length < 4) continue;
      const hits = all.filter((el) => textOf.get(el)?.includes(n));
      const deepest = hits.filter((el) => ![...el.children].some((c) => textOf.get(c)?.includes(n)));
      if (deepest.length) found.push({ ...result(deepest, "text"), needle: needle.slice(0, 80) });
    }
    const vis = found.filter((f) => f.found === "visible").sort((a, b) => a.y - b.y);
    return vis[0] ?? found[0] ?? { found: "absent", how: "text" };
  };
  /** A section's position: its own content (the text the API says it shows) when rendered, else its label. */
  const combine = (label, text) => {
    const pick = text?.found === "visible" ? text : label?.found === "visible" ? label : null;
    if (pick) return { found: "visible", y: pick.y, withinViewport: pick.withinViewport, via: pick.how };
    if ([label, text].some((x) => x?.found === "hidden")) return { found: "hidden" };
    return { found: "absent" };
  };

  const out = {
    url: location.pathname + location.search,
    viewport: { width: window.innerWidth, height: vh },
    pageHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    h1: result([...document.querySelectorAll("h1")], "h1"),
  };
  const visibleText = document.body.innerText || "";
  // "N matches", "View N matches", "N eligible", "1 selected outside these filters", … (number and words on one line).
  out.countsShown = [
    ...new Set(
      (
        visibleText.match(
          /(?<![\w-])(?:view[ \t ]+)?\d+[ \t ]+(?:of[ \t ]+\d+[ \t ]+)?(?:eligible(?:[ \t ]+[a-z]+)?|saved[ \t ]+matches|(?:east[ \t ]+bay[ \t ]+)?matches?(?:[ \t ]+so[ \t ]+far)?|need(?:s)?[ \t ]+review|held(?:[ \t ]+for[ \t ]+review)?|in[ \t ]+review|for[ \t ]+review|selected(?:[ \t ]+outside[^\n.]{0,40})?|results?|facilities|callable|peers?|workflow[ \t ]+comparisons?)\b/gi,
        ) ?? []
      ).map((s) => s.replace(/\s+/g, " ").trim()),
    ),
  ].slice(0, 40);
  // Filter chips / tabs that carry a count ("Company peer 5", "Needs review 2").
  out.countChips = [
    ...new Set(
      [...document.querySelectorAll("button, [role=tab], [role=radio], label, a")]
        .filter(rendered)
        .map((el) => (el.innerText || "").replace(/\s+/g, " ").trim())
        .filter((t) => /^[A-Za-z][A-Za-z '’&/-]{2,40} \(?\d+\)?$/.test(t)),
    ),
  ].slice(0, 30);

  // Sections defined by a label and/or the brief's own text (from the API).
  out.sections = {};
  const names = new Set([...Object.keys(spec.labels ?? {}), ...Object.keys(spec.texts ?? {})]);
  for (const name of names) {
    const label = spec.labels?.[name] ? findLabel(spec.labels[name]) : { found: "absent", how: "label" };
    const text = spec.texts?.[name] ? findText(spec.texts[name]) : { found: "absent", how: "text" };
    out.sections[name] = { ...combine(label, text), label, text };
  }

  if (spec.kind === "matches") {
    const wanted = (spec.facilityNames ?? []).map(norm).filter(Boolean);
    const heads = wanted.map((n) => n.split(" - ")[0]).filter((n) => n.length >= 4);
    const links = [...document.querySelectorAll('a[href*="/facilities/"]')].filter(rendered);
    const rows = links
      .map((a) => ({ text: norm(a.textContent), ...box(a) }))
      .filter((r) => r.text && (wanted.some((n) => r.text.includes(n) || n.includes(r.text)) || heads.some((h) => r.text.includes(h))))
      .sort((a, b) => a.y - b.y);
    out.facilityLinks = rows.map((r) => ({ name: r.text.slice(0, 100), y: r.y, withinViewport: r.y >= 0 && r.y < vh }));
    out.firstFacility = rows.length
      ? { found: "visible", name: rows[0].text.slice(0, 100), y: rows[0].y, bottom: rows[0].bottom, withinViewport: rows[0].y >= 0 && rows[0].y < vh, fullyWithinViewport: rows[0].bottom <= vh }
      : findText(spec.facilityNames ?? []);
    out.selectionControls = document.querySelectorAll('input[type="checkbox"]').length;
    // AFTER markup: eligible rows are [data-result] without [data-review]; held / removed rows carry data-review.
    const eligibleRows = [...document.querySelectorAll("[data-result]:not([data-review]):not([data-blocked])")];
    const eligibleLinks = eligibleRows
      .flatMap((row) => [...row.querySelectorAll('a[href*="/facilities/"]')].filter((a) => !a.closest('[data-field="details"]')).slice(0, 1))
      .filter(rendered)
      .map((a) => ({ text: norm(a.textContent), ...box(a) }))
      .sort((a, b) => a.y - b.y);
    out.eligibleRows = eligibleRows.length;
    out.reviewRows = document.querySelectorAll('[data-review="needs_review"]').length;
    out.heldRowCheckboxes = document.querySelectorAll('[data-review] input[type="checkbox"]').length;
    out.firstEligible = eligibleLinks.length
      ? {
          found: "visible",
          name: eligibleLinks[0].text.slice(0, 100),
          y: eligibleLinks[0].y,
          bottom: eligibleLinks[0].bottom,
          withinViewport: eligibleLinks[0].y >= 0 && eligibleLinks[0].y < vh,
          fullyWithinViewport: eligibleLinks[0].y >= 0 && eligibleLinks[0].bottom <= vh,
        }
      : { found: eligibleRows.length ? "hidden" : "absent" };
    // The first-screen message (nothing eligible, all held, empty search).
    // Pilot pass: a zero-result search leads with its #edit-search block ("0 matches", why, Edit this search).
    const msg = [...document.querySelectorAll('[data-field="first-screen-message"], [data-field="empty"], section#edit-search, [data-field="review-only"]')].filter(rendered)[0];
    out.firstScreenMessage = msg
      ? (() => {
          const b = box(msg);
          return { found: "visible", y: b.y, bottom: b.bottom, withinViewport: b.y >= 0 && b.y < vh, fullyWithinViewport: b.y >= 0 && b.bottom <= vh, text: (msg.innerText || "").replace(/\s+/g, " ").trim().slice(0, 240) };
        })()
      : { found: "absent" };
    // Filters: the first rendered text box / select / element labelled as a filter or search.
    const filterEls = [
      ...document.querySelectorAll('input:not([type="checkbox"]):not([type="hidden"]):not([type="radio"]), select, [aria-label*="filter" i], [role="search"]'),
    ].filter(rendered);
    out.filters = result(filterEls, "control");
  }

  if (spec.kind === "research") {
    out.referenceRows = {};
    for (const ref of spec.referenceNames ?? []) {
      const n = norm(ref);
      const hits = all.filter((el) => textOf.get(el)?.includes(n) && ![...el.children].some((c) => textOf.get(c)?.includes(n))).filter(rendered);
      if (!hits.length) {
        out.referenceRows[ref] = { found: "absent" };
        continue;
      }
      const first = hits.map((el) => ({ el, ...box(el) })).sort((a, b) => a.y - b.y)[0];
      let row = first.el;
      for (let i = 0; i < 6 && row.parentElement; i++) {
        if (/\d+\s+(?:saved\s+)?(?:matches?|eligible)/i.test(row.innerText || "") || ["TR", "LI"].includes(row.tagName) || row.getAttribute("role") === "row") break;
        row = row.parentElement;
      }
      const txt = (row.innerText || "").replace(/\s+/g, " ").trim();
      out.referenceRows[ref] = {
        found: "visible",
        y: first.y,
        withinViewport: first.y < vh,
        rowText: txt.slice(0, 240),
        counts: txt.match(/\b(?:view\s+)?\d+\s+(?:saved\s+)?(?:eligible|matches?|need(?:s)?\s+review|in\s+review)\b/gi) ?? [],
      };
    }
  }

  if (spec.kind === "facility") {
    const re = new RegExp(spec.routeLabelRe, "gi");
    out.routeLabelsShown = [...new Set((visibleText.match(re) ?? []).map((s) => s.trim()))];
    out.dateMentions2022 = (visibleText.match(/\b2022\b/g) ?? []).length;
  }

  if (spec.kind === "brief") {
    // The labeled shortcut to the route and opener: "Contact the reference company" on a reference brief, "Jump to
    // number and opener" (or the older "Jump to route and opener") on a local target.
    const a = [...document.querySelectorAll('a[href="#reference-contact"], a[href="#prep-number"], a[href="#prep-route"]')].find(rendered) ?? null;
    // Pilot pass (decision 5): a reference brief leads with its identity line and the local-matches action.
    const at2 = (el) => {
      if (!el || !rendered(el)) return { found: el ? "hidden" : "absent" };
      const b = box(el);
      return { found: "visible", y: b.y, withinViewport: b.y >= 0 && b.bottom <= vh, text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 160) };
    };
    out.identityLine = at2(document.querySelector('[data-field="identity-line"]'));
    out.localMatchesPrimary = at2([...document.querySelectorAll('#local-matches a.btn-primary, [data-field="local-matches"] a.btn-primary, [data-action="view-matches"]')].find(rendered) ?? null);
    out.reference = !!document.querySelector('[data-field="reference-contact"]');
    if (a && rendered(a)) {
      const b = box(a);
      out.shortcut = { found: "visible", y: b.y, withinViewport: b.y >= 0 && b.y < vh, text: (a.textContent || "").trim() };
    } else out.shortcut = { found: a ? "hidden" : "absent" };
  }

  // Overflow and the text a reader (or a tooltip) can see, for the lead-score and year-less-date scans.
  out.overflowX = { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  out.scanText = [
    visibleText,
    ...[...document.querySelectorAll("[title], [aria-label]")].map((el) => [el.getAttribute("title"), el.getAttribute("aria-label")].filter(Boolean).join(" ")),
  ].join("\n");
  return out;
}

/* ------------------------------------------------------------------ */
/* API helpers and defect probes                                       */
/* ------------------------------------------------------------------ */

const PHONE_RE = /\(\d{3}\)\s?\d{3}-\d{4}/;
const baseStreet = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/,?\s*(?:suite|ste\.?|unit|#)\s*[\w-]+/g, "")
    .replace(/\bavenue\b/g, "ave")
    .replace(/\bstreet\b/g, "st")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const firstWords = (s, n = 8) => String(s ?? "").split(/\s+/).slice(0, n).join(" ");
const kittingRe = /kitting|kit assembly|variety pack|bundl|co-?pack|fulfil|3pl|pick and pack|pick-and-pack/i;

function probe(name, kind, fn) {
  try {
    const r = fn();
    return { name, kind, ...r };
  } catch (e) {
    return { name, kind, present: "unknown", detail: `probe error: ${String(e?.message ?? e)}` };
  }
}

/** Read-only look at the TEMP database for evidence no API view of the captured pages exposes. */
async function dbEvidence(dbPath) {
  try {
    const { default: Database } = await import("better-sqlite3");
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      const rows = db
        .prepare(
          `SELECT e.subject_type AS subjectType, e.field, e.value, e.claim, e.quote, f.name AS facility
             FROM evidence e LEFT JOIN facilities f ON e.subject_type = 'facility' AND f.id = e.subject_id
            WHERE e.quote LIKE '%food and snacks we sell%'`,
        )
        .all();
      const contacts = db
        .prepare(
          `SELECT c.full_name AS fullName, c.title, c.provenance, f.name AS facility
             FROM contacts c LEFT JOIN facilities f ON f.id = c.facility_id
            WHERE c.full_name IS NOT NULL`,
        )
        .all();
      return { perk: rows, contacts };
    } finally {
      db.close();
    }
  } catch (e) {
    return { error: String(e?.message ?? e) };
  }
}

/**
 * A row a rep could act on: the result and its facility are eligible (fields absent on a BEFORE build = eligible).
 * Rows held for review, linked to their same-site record or removed by validation are kept for the record and the
 * rep's decision, but they are not prospects: no checkbox, no campaign, no queue.
 */
const actionable = (r) => (r?.reviewStatus ?? "eligible") === "eligible" && (r?.facility?.reviewStatus ?? "eligible") === "eligible";
/** Evidence that can decide a match or appear as a claim (weak or rejected evidence never does). */
const accepted = (e) => !["weak", "rejected"].includes(e?.acceptance ?? "accepted");
const reviewOf = (r) => ({ reviewStatus: r?.reviewStatus ?? null, facilityReviewStatus: r?.facility?.reviewStatus ?? null, linkedTo: r?.facility?.linkedTo?.name ?? null });

function observations({ briefs, searches, firebrand, db }) {
  const s4 = searches[4];
  const s5 = searches[5];
  const s6 = searches[6];
  const resultsOf = (s) => s?.results ?? [];
  const allResults = [4, 5, 6].flatMap((k) => resultsOf(searches[k]).map((r) => ({ search: searches[k]?.name, slot: k, r })));
  const marys = briefs[1];
  const wp = briefs[2];
  const brief = (b) => b?.content ?? {};
  const out = [];

  out.push(
    probe("directory-or-map-page-as-facility", "defect", () => {
      const hits = allResults.filter(({ r }) => /^Best \d+ .*with Reviews|Interactive Properties Map/i.test(r.facility?.name ?? ""));
      return {
        present: hits.some(({ r }) => actionable(r)),
        detail: hits.map(({ search, r }) => ({ search, facility: r.facility.name, ...reviewOf(r), matchKind: r.matchKind, callable: r.facility.callable, phone: r.facility.bestPhone?.display ?? null, nextAction: r.nextAction })),
      };
    }),
  );
  out.push(
    probe("tagline-named-facility", "defect", () => {
      const hits = allResults.filter(({ r }) => /The Tofu Everyone Raves About/i.test(r.facility?.name ?? ""));
      return { present: hits.some(({ r }) => actionable(r)), detail: hits.map(({ search, r }) => ({ search, facility: r.facility.name, ...reviewOf(r), matchKind: r.matchKind, reason: r.matchReason })) };
    }),
  );
  out.push(
    probe("same-domain-same-address-duplicate (TCHO / Connect)", "defect", () => {
      const per = [4, 5].map((k) => {
        const rows = resultsOf(searches[k]).filter((r) => baseStreet(r.facility?.addressLine).startsWith("3100 san pablo") && !/Ashby/i.test(r.facility?.name ?? ""));
        return { search: searches[k]?.name, rows: rows.map((r) => ({ id: r.facility.id, name: r.facility.name, address: r.facility.addressLine, matchKind: r.matchKind, actionable: actionable(r), ...reviewOf(r) })) };
      });
      // Two prospects for one site only when both rows are actionable (a linked or held row is one record of the site).
      return { present: per.some((p) => new Set(p.rows.filter((r) => r.actionable).map((r) => r.id)).size >= 2), detail: per };
    }),
  );
  out.push(
    probe("cpg-only-peer-in-fulfillment-search", "defect", () => {
      const rows = resultsOf(s5).filter(actionable).filter((r) => {
        const support = [r.sharedWorkflow, r.whatHappens?.text, ...(r.evidence ?? []).flatMap((e) => [e.value, e.quote])].join(" ");
        return r.matchKind === "company_peer" && !kittingRe.test(support);
      });
      return { present: rows.length > 0, detail: rows.map((r) => ({ facility: r.facility.name, matchKind: r.matchKind, sharedWorkflow: r.sharedWorkflow, reason: r.matchReason })) };
    }),
  );
  out.push(
    probe("seafood-claim-from-allergen-faq", "defect", () => {
      const tag = (brief(marys).worthDiscussing?.tags ?? []).filter((t) => /seafood|fish/i.test(t.value));
      const ev = (marys?.evidence ?? []).filter(accepted).filter((e) => /seafood/i.test(e.value ?? "") || /shellfish/i.test(e.quote ?? ""));
      const crit = [...(s4?.criteria?.productTerms ?? []), ...(s4?.criteria?.derivedFrom?.facts ?? [])].filter((x) => /seafood/i.test(x));
      return { present: tag.length + ev.length + crit.length > 0, detail: { briefTags: tag, evidence: ev.map((e) => ({ claim: e.claim, quote: e.quote })), snackCriteria: crit } };
    }),
  );
  out.push(
    probe("snacks-claim-from-nav-link", "defect", () => {
      const navRe = /^\s*[-+*]\s*\[[^\]]+\]\([^)]+\)\s*$/;
      const all = [...(marys?.evidence ?? []), ...resultsOf(s4).filter(actionable).flatMap((r) => r.evidence ?? [])].filter((e) => navRe.test(e.quote ?? ""));
      // A menu link kept as weak evidence (shown for the record, never deciding a match) is the fix, not the defect.
      const ev = all.filter(accepted);
      const crit = (s4?.criteria?.derivedFrom?.facts ?? []).filter((f) => /snacks/i.test(f));
      return {
        present: ev.length > 0,
        detail: { acceptedNavEvidence: ev.map((e) => ({ field: e.field, value: e.value, quote: e.quote })), heldAsWeak: all.filter((e) => !accepted(e)).map((e) => ({ value: e.value, acceptance: e.acceptance, reason: e.acceptanceReason })), snackCriteriaFacts: crit },
      };
    }),
  );
  out.push(
    probe("snacks-claim-from-job-perk", "defect", () => {
      const pool = [...(wp?.evidence ?? []), ...allResults.flatMap(({ r }) => r.evidence ?? [])];
      const ev = pool.filter((e) => /food and snacks we sell/i.test(e.quote ?? ""));
      const stored = (db?.perk ?? []).filter((e) => /snack/i.test(`${e.value} ${e.claim}`));
      return {
        present: ev.length > 0 || stored.length > 0,
        detail: { inViews: ev.map((e) => ({ claim: e.claim, quote: e.quote })), storedEvidence: stored, dbError: db?.error ?? null },
      };
    }),
  );
  out.push(
    probe("malformed-contact-name", "defect", () => {
      const labels = [...(brief(marys).whoKnowsTheWork?.contacts ?? []), ...(brief(wp).whoKnowsTheWork?.contacts ?? [])].map((c) => c.label);
      const bad = labels.filter((l) => /^(Before|After|When|Since|Camp Hill)\b/.test(l));
      // Stored contacts outside the briefs (e.g. "Camp Hill — Operations" on World Pantry's Camp Hill site).
      const stored = (db?.contacts ?? []).filter((c) => /^(Before|After|When|Since)\s|^Camp Hill$/.test(c.fullName ?? ""));
      return {
        present: bad.length > 0 || stored.length > 0,
        detail: { flaggedInBriefs: bad, storedContacts: stored, allMarysContacts: (brief(marys).whoKnowsTheWork?.contacts ?? []).map((c) => c.label) },
      };
    }),
  );
  out.push(
    probe("company-footer-number-as-facility-switchboard (Firebrand)", "defect", () => {
      const routes = (firebrand?.routes ?? []).filter((r) => r.phone);
      const sw = routes.filter((r) => r.routeType === "facility_switchboard" && /footer|company/i.test(r.label ?? ""));
      const next = allResults.filter(({ r }) => /Firebrand/i.test(r.facility?.name ?? "") && /^Facility switchboard/i.test(r.nextAction ?? ""));
      return {
        present: sw.length > 0 || next.length > 0,
        detail: { routes: routes.map((r) => ({ routeType: r.routeType, label: r.label, phone: r.phone?.display, sourceDate: r.sourceDate })), matchNextActions: next.map(({ search, r }) => ({ search, nextAction: r.nextAction })) },
      };
    }),
  );
  out.push(
    probe("historical-equipment-without-historical-label (Firebrand)", "defect", () => {
      const rows = allResults.filter(({ r }) => /Firebrand/i.test(r.facility?.name ?? ""));
      const texts = rows.map(({ search, r }) => ({ search, whatHappens: r.whatHappens?.text ?? null, reason: r.matchReason }));
      const labeled = texts.every((t) => /histor|as of 2022|in 2022|documented 2022|2022 (?:record|filing|list)/i.test(`${t.whatHappens} ${t.reason}`));
      return { present: rows.length > 0 && !labeled, detail: texts };
    }),
  );
  out.push(
    probe("world-pantry-opener-assumes-packaging-at-newark", "defect", () => {
      const t = brief(wp).talkTrack ?? {};
      const openers = [t.switchboardOpener, t.operatorOpener, t.question].filter(Boolean);
      const bad = openers.filter((o) => /packag|packing|kitting/i.test(o) && !/operate|who runs|who could confirm/i.test(o));
      return { present: bad.length > 0, detail: { openers, siteStatus: brief(wp).site?.whatHappensHere?.status ?? null, keyUnknown: brief(wp).keyUnknown ?? null } };
    }),
  );
  out.push(
    probe("directory-facility-callable", "defect", () => {
      const hits = allResults.filter(({ r }) => /^Best \d+ /i.test(r.facility?.name ?? "") && r.facility?.callable);
      // A held record keeps its stored number but is out of the callable list, campaigns and the queue.
      return { present: hits.some(({ r }) => actionable(r)), detail: hits.map(({ search, r }) => ({ search, ...reviewOf(r), phone: r.facility.bestPhone?.display, nextAction: r.nextAction })) };
    }),
  );

  // Positive controls: expected present before AND after a fix.
  out.push(
    probe("named-business-directory-listing (Somersault /mip/)", "control", () => {
      const hits = allResults.filter(({ r }) => /Somersault/i.test(r.facility?.name ?? ""));
      return { present: hits.length > 0, detail: hits.map(({ search, r }) => ({ search, facility: r.facility.name, address: r.facility.addressLine, phone: r.facility.bestPhone?.display ?? null })) };
    }),
  );
  out.push(
    probe("genuine-operator-site-evidence (Bayline (Fixture))", "control", () => {
      const hits = resultsOf(s4).filter((r) => /Bayline/i.test(r.facility?.name ?? ""));
      return { present: hits.length > 0, detail: hits.map((r) => ({ facility: r.facility.name, whatHappens: r.whatHappens?.text ?? null, phone: r.facility.bestPhone?.display ?? null, nextAction: r.nextAction })) };
    }),
  );
  out.push(
    probe("co-located-distinct-business (Ashby Cracker Works (Fixture), 3100 San Pablo Ave Ste 120)", "control", () => {
      const ashby = resultsOf(s4).filter((r) => /Ashby/i.test(r.facility?.name ?? ""));
      const others = resultsOf(s4).filter((r) => baseStreet(r.facility?.addressLine).startsWith("3100 san pablo") && !/Ashby/i.test(r.facility?.name ?? ""));
      return { present: ashby.length === 1 && ashby.every((a) => !others.some((o) => o.facility.id === a.facility.id)), detail: { ashby: ashby.map((r) => ({ id: r.facility.id, name: r.facility.name, address: r.facility.addressLine })), sameStreet: others.map((r) => r.facility.name) } };
    }),
  );
  out.push(
    probe("valid-company-phone-route (World Pantry wholesale dept)", "control", () => {
      const route = brief(wp).whoKnowsTheWork?.bestRoute ?? null;
      return { present: !!route && /516\)\s?518-4781/.test(route.summary ?? ""), detail: route };
    }),
  );
  out.push(
    probe("site-level-cracker-production-evidence (Mary's Reno filing)", "control", () => {
      const what = brief(marys).site?.whatHappensHere ?? null;
      const ev = (marys?.evidence ?? []).filter((e) => /cookie and cracker manufacturing/i.test(e.quote ?? ""));
      return { present: !!what && /cracker/i.test(what.text ?? "") && ev.length > 0, detail: { whatHappensHere: what, address: brief(marys).site?.address ?? null, evidenceQuotes: ev.map((e) => e.quote) } };
    }),
  );
  out.push(
    probe("genuine-protein-peer (Harbor Provisions (Fixture))", "control", () => {
      const hits = resultsOf(s6).filter((r) => /Harbor Provisions/i.test(r.facility?.name ?? ""));
      return { present: hits.length > 0, detail: hits.map((r) => ({ facility: r.facility.name, matchKind: r.matchKind })) };
    }),
  );
  return out;
}

function searchCounts(s) {
  const results = s?.results ?? [];
  const extra = {};
  // Forward-compatible: any eligibility / review fields a later build adds to the view.
  for (const k of Object.keys(s ?? {})) if (/eligib|review|held|callable/i.test(k)) extra[k] = s[k];
  return {
    name: s?.name ?? null,
    status: s?.status ?? null,
    resultCount: s?.resultCount ?? null,
    rows: results.length,
    callableRows: results.filter((r) => r.facility?.callable).length,
    companyPeers: results.filter((r) => r.matchKind === "company_peer").length,
    workflowComparisons: results.filter((r) => r.matchKind === "workflow_comparison").length,
    names: results.map((r) => r.facility?.name),
    ...extra,
  };
}

/* ------------------------------------------------------------------ */
/* Text scans: numeric lead scores, source dates without a year        */
/* ------------------------------------------------------------------ */

const MONTHS = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
/** "Nov 18" / "November 18th" not followed by a year (a range "Nov 18–20, 2026" carries its year after the range). */
const DATE_NO_YEAR = new RegExp(`\\b${MONTHS}\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*[–-]\\s*\\d{1,2})(?!,?\\s*\\d{4})(?!\\d)`, "g");
const SCORE_TEXT = [
  /\b(?:lead|fit|match|priority|confidence|propensity|quality)\s*score\b/gi,
  /\bscore\b\s*[:=]?\s*\d/gi,
  /\d+(?:\.\d+)?\s*(?:pts?|points)?\s*score\b/gi,
  /\b\d{1,3}\s*\/\s*100\b/g,
  /\b\d{1,3}(?:\.\d+)?\s?%\s*(?:match|fit|confidence|likely|probability)\b/gi,
];
const SCORE_ATTR = /\bdata-[\w-]*score[\w-]*\s*=/gi;

function contexts(text, re) {
  const out = [];
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push(text.slice(Math.max(0, m.index - 50), m.index + m[0].length + 40).replace(/\s+/g, " ").trim());
    if (out.length >= 12) break;
  }
  return out;
}

function scanPage(text, html) {
  return {
    leadScores: [...SCORE_TEXT.flatMap((re) => contexts(text, re)), ...contexts(html, SCORE_ATTR)],
    datesWithoutYear: contexts(text, DATE_NO_YEAR),
  };
}

/* ------------------------------------------------------------------ */
/* Keyboard, sticky bar and source-link checks (AFTER)                 */
/* ------------------------------------------------------------------ */

/** The focused element after a Tab press (runs in the page; self-contained). */
function focusInfo() {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  const all = document.querySelectorAll("*");
  let order = -1;
  for (let i = 0; i < all.length; i++)
    if (all[i] === el) {
      order = i;
      break;
    }
  const r = el.getBoundingClientRect();
  const ringOf = (e) => {
    const cs = getComputedStyle(e);
    return (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 1) || (!!cs.boxShadow && cs.boxShadow !== "none");
  };
  // A small native control (a checkbox) may draw its ring on the label around it.
  const ring = ringOf(el) || (!!el.parentElement && el.parentElement.matches(":focus-within") && ringOf(el.parentElement));
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const inView = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  let covered = null;
  if (inView && r.width > 0 && r.height > 0) {
    const x = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    const hit = document.elementFromPoint(x, y);
    if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
      const reg = hit.closest("header, nav, [role=region], [role=dialog], [role=status], footer");
      covered = `${(reg ?? hit).tagName.toLowerCase()}${reg?.getAttribute("aria-label") ? `[${reg.getAttribute("aria-label")}]` : ""}`;
    }
  }
  const bar = document.querySelector('[role="region"][aria-label="Selection"]');
  const b = bar?.getBoundingClientRect();
  const inBar = !!bar && bar.contains(el);
  const underBar = !!b && !inBar && r.height > 0 && r.bottom > b.top + 0.5 && r.top < b.bottom - 0.5;
  const name = (el.getAttribute("aria-label") || el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70);
  return {
    order,
    tag: el.tagName.toLowerCase(),
    name,
    top: Math.round(r.top + window.scrollY),
    left: Math.round(r.left),
    width: Math.round(r.width),
    height: Math.round(r.height),
    inView,
    focusVisible: el.matches(":focus-visible"),
    ring,
    covered,
    inBar,
    underBar,
  };
}

/** Tab through the page from the top (or from the current focus) and record every stop. */
async function tabWalk(page, max, { fromTop = true } = {}) {
  if (fromTop) await page.evaluate(() => window.scrollTo(0, 0));
  const steps = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(25);
    const info = await page.evaluate(focusInfo);
    if (!info) break; // left the document (end of the page)
    if (steps.length && info.order === steps[steps.length - 1].order) break;
    steps.push(info);
  }
  return steps;
}

/** DOM order, reading order (no jump up-and-left), a visible ring, a rendered target, nothing covering it. */
function keyboardReport(steps) {
  const v = { domOrder: [], readingOrder: [], noVisibleRing: [], invisible: [], offscreen: [], covered: [] };
  const label = (s) => `${s.tag} "${s.name.slice(0, 40)}" @${s.top}`;
  steps.forEach((s, i) => {
    if (!(s.ring && s.focusVisible)) v.noVisibleRing.push(label(s));
    if (s.width * s.height <= 1) v.invisible.push(label(s));
    else if (!s.inView) v.offscreen.push(label(s));
    if (s.covered) v.covered.push(`${label(s)} under ${s.covered}`);
    if (i === 0) return;
    const p = steps[i - 1];
    if (s.order < p.order) v.domOrder.push(`${label(p)} → ${label(s)}`);
    // Reading order: the next stop may not sit wholly above the previous one AND to its left.
    if (s.top + s.height <= p.top && s.left < p.left - 8) v.readingOrder.push(`${label(p)} → ${label(s)}`);
  });
  const ok = Object.values(v).every((x) => x.length === 0) && steps.length >= 5;
  return { ok, tabs: steps.length, violations: v, sequence: steps.map(label) };
}

/** Select every eligible row; the sticky bar must never cover the last result or the focused control. */
async function stickyBarCheck(page) {
  const all = page.getByRole("checkbox", { name: /^Select all \d+ shown$/ });
  if (!(await all.count())) return { ok: false, skipped: "no Select all checkbox on the snack matches" };
  await all.first().check();
  await page.getByRole("region", { name: "Selection" }).waitFor({ timeout: 5000 });
  await page.waitForTimeout(300);
  const end = await page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((r) => setTimeout(r, 250));
    const bar = document.querySelector('[role="region"][aria-label="Selection"]').getBoundingClientRect();
    const rows = [...document.querySelectorAll("[data-result]")];
    const last = rows[rows.length - 1];
    const lr = last.getBoundingClientRect();
    const eligible = [...document.querySelectorAll("[data-result]:not([data-review]):not([data-blocked])")];
    const le = eligible[eligible.length - 1]?.getBoundingClientRect();
    return {
      barTop: Math.round(bar.top),
      barHeight: Math.round(bar.height),
      lastRowBottom: Math.round(lr.bottom),
      lastRowName: (last.querySelector('a[href*="/facilities/"]')?.textContent ?? "").trim(),
      lastEligibleBottom: le ? Math.round(le.bottom) : null,
      selbarH: getComputedStyle(document.documentElement).getPropertyValue("--selbar-h").trim(),
      scrollPaddingBottom: document.documentElement.style.scrollPaddingBottom,
    };
  });
  end.lastRowClear = end.lastRowBottom <= end.barTop + 1;
  // Tab on from the Select all checkbox through every row and the bar itself.
  const steps = await tabWalk(page, 80, { fromTop: false });
  const under = steps.filter((s) => s.underBar).map((s) => `${s.tag} "${s.name.slice(0, 40)}" @${s.top}`);
  const reachedBar = steps.some((s) => s.inBar);
  return { ok: end.lastRowClear && under.length === 0 && reachedBar, end, focusStops: steps.length, reachedBar, focusedUnderBar: under };
}

/** Sources one click (or one Tab) away: brief call prep (in-page claim attributions), a match's Evidence & details, the facility record. */
async function sourceLinkChecks(page, load, pageUrl) {
  const out = {};
  const probeLinks = (root) =>
    root.evaluate((el) => {
      const links = [...el.querySelectorAll('a[href^="http"]')];
      const vis = links.filter((a) => {
        const r = a.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(a).visibility !== "hidden";
      });
      const f = vis.find((a) => a.tabIndex >= 0);
      return { links: links.length, visible: vis.length, focusable: vis.filter((a) => a.tabIndex >= 0).length, first: f ? { text: (f.innerText || "").replace(/\s+/g, " ").trim().slice(0, 90), host: new URL(f.href).host } : null };
    });
  if (pageUrl["brief-marys"]) {
    await load(page, pageUrl["brief-marys"]);
    // Claims in call prep cite their source in-page ("Publisher · year" → #ex-…); the original URL is in the source
    // index. Count focusable attributions (in-page) and any external link.
    out.briefCallPrep = await page.locator("#reference-contact, #call-prep").first().evaluate((el) => {
      const ok = (a) => {
        const r = a.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(a).visibility !== "hidden" && a.tabIndex >= 0;
      };
      const attrs = [...el.querySelectorAll('[data-field="claim-attribution"]')].filter(ok);
      const ext = [...el.querySelectorAll('a[href^="http"]')].filter(ok);
      const f = attrs[0] ?? ext[0] ?? null;
      return { links: attrs.length + ext.length, attributions: attrs.length, external: ext.length, focusable: attrs.length + ext.length, first: f ? { text: (f.innerText || "").replace(/\s+/g, " ").trim().slice(0, 90), href: f.getAttribute("href") } : null };
    });
  }
  if (pageUrl["matches-snack"]) {
    await load(page, pageUrl["matches-snack"]);
    const row = page.locator("[data-result]:not([data-review]):not([data-blocked])").first();
    await row.getByRole("button", { name: /^Evidence & details\b/ }).click();
    const details = row.locator('[data-field="details"]');
    await details.waitFor({ state: "visible", timeout: 5000 });
    out.matchDetails = await probeLinks(details);
  }
  if (pageUrl["facility-firebrand"]) {
    await load(page, pageUrl["facility-firebrand"]);
    out.facility = await probeLinks(page.locator("main"));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Assertions and BEFORE | AFTER comparison                            */
/* ------------------------------------------------------------------ */

function buildAssertions({ measurements, obs }) {
  const A = [];
  const add = (name, pass, detail) => A.push({ name, pass: !!pass, detail: detail ?? null });
  const inView = (x) => x?.found === "visible" && x.withinViewport === true;
  const at = (x) => (x ? { found: x.found, y: x.y ?? null, inFirstView: x.withinViewport ?? null, text: x.text ?? x.name ?? x.needle ?? undefined } : null);
  for (const size of SIZES) {
    const k = size.key;
    const pg = (n) => measurements.pages[n]?.[k] ?? {};
    const snack = pg("matches-snack");
    add(`${k} · snack matches: the first eligible facility name is in the first viewport`, inView(snack.firstEligible), { ...at(snack.firstEligible), viewportHeight: size.height });
    const m = pg("brief-marys");
    const sec = m.sections ?? {};
    if (m.reference) {
      // Reference brief (pilot decision 5): the identity line ("Reference site · … · Outside territory") and the primary
      // local-matches action lead; the site, key unknown, route and opener sit under "Contact the reference company",
      // reached by the labeled shortcut checked below.
      add(`${k} · Mary's brief (reference): the identity line with the site and "Outside territory" is in the first view`, inView(m.identityLine) && /Outside territory/.test(m.identityLine?.text ?? ""), m.identityLine);
      add(`${k} · Mary's brief (reference): the primary local-matches action is in the first view`, inView(m.localMatchesPrimary), m.localMatchesPrimary);
    } else {
      add(`${k} · Mary's brief: the site is in the first view`, inView(sec.siteTerritory), at(sec.siteTerritory?.text?.found === "visible" ? sec.siteTerritory.text : sec.siteTerritory));
      add(`${k} · Mary's brief: the main unknown is in the first view`, inView(sec.keyUnknown), at(sec.keyUnknown));
    }
    add(`${k} · Mary's brief: route and opener in the first view, or the labeled shortcut to them`, (inView(sec.contactRoute) && inView(sec.opener)) || inView(m.shortcut), {
      route: at(sec.contactRoute),
      opener: at(sec.opener),
      shortcut: at(m.shortcut),
    });
    const ful = pg("matches-fulfillment");
    add(
      `${k} · fulfillment matches (nothing eligible): a useful message in the first viewport`,
      ful.eligibleRows === 0 && inView(ful.firstScreenMessage) && (ful.firstScreenMessage?.text ?? "").length >= 30,
      { eligibleRows: ful.eligibleRows ?? null, ...at(ful.firstScreenMessage) },
    );
    for (const n of Object.keys(measurements.pages)) {
      const o = pg(n).overflowX;
      if (o) add(`${k} · ${n}: no horizontal overflow`, !o.overflow, o);
    }
    for (const n of ["matches-snack", "matches-fulfillment"]) add(`${k} · ${n}: rows held for review have no checkbox`, (pg(n).heldRowCheckboxes ?? 0) === 0, { reviewRows: pg(n).reviewRows, checkboxes: pg(n).heldRowCheckboxes });
    const ia = measurements.interactions[k] ?? {};
    for (const n of ["research", "brief-marys", "matches-snack"]) {
      const r = ia[`keyboard:${n}`];
      add(`${k} · ${n}: Tab order follows DOM and reading order with a visible focus ring`, r?.ok, r ? { tabs: r.tabs, violations: r.violations, error: r.error } : "not run");
    }
    add(`${k} · snack matches: the sticky selection bar never covers the last result or the focused control`, ia.stickyBar?.ok, ia.stickyBar);
    const src = ia.sources ?? {};
    add(`${k} · Mary's brief: a source is reachable from call prep (claim attribution or link)`, (src.briefCallPrep?.focusable ?? 0) > 0, src.briefCallPrep ?? src.error);
    add(`${k} · snack matches: a source link is reachable in a match's Evidence & details`, (src.matchDetails?.focusable ?? 0) > 0, src.matchDetails ?? src.error);
    add(`${k} · Firebrand facility: a source link is reachable`, (src.facility?.focusable ?? 0) > 0, src.facility ?? src.error);
  }
  for (const [key, s] of Object.entries(measurements.scans)) {
    add(`${key}: no numeric lead score`, s.leadScores.length === 0, s.leadScores);
    add(`${key}: every date shown carries its year`, s.datesWithoutYear.length === 0, s.datesWithoutYear);
  }
  for (const o of obs) {
    if (o.kind === "defect") add(`probe (defect absent): ${o.name}`, o.present === false, o.detail);
    else add(`probe (control present): ${o.name}`, o.present === true, o.detail);
  }
  return A;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pos = (x) => (x?.found === "visible" ? { y: x.y, inFirstView: !!x.withinViewport } : (x?.found ?? "absent"));
const fmtPos = (p) => (p && typeof p === "object" ? `${p.y}${p.inFirstView ? " (in view)" : ""}` : String(p ?? "—"));

/** The numbers compared per page (BEFORE has no eligibility, so its first facility is the first row). */
function pageNumbers(m, name, before) {
  if (!m || m.found === "error" || m.found === "absent") return { found: m?.found ?? "absent" };
  const s = m.sections ?? {};
  if (name.startsWith("brief")) return { pageHeight: m.pageHeight, site: pos(s.siteTerritory), keyUnknown: pos(s.keyUnknown), route: pos(s.contactRoute), opener: pos(s.opener), shortcut: before ? "none" : pos(m.shortcut) };
  if (name.startsWith("matches"))
    return {
      pageHeight: m.pageHeight,
      firstFacility: pos(before ? m.firstFacility : m.firstEligible),
      firstFacilityName: (before ? m.firstFacility?.name : m.firstEligible?.name) ?? null,
      firstScreenMessage: before ? "none" : pos(m.firstScreenMessage),
      filters: pos(m.filters),
      counts: m.countsShown ?? [],
    };
  if (name === "research") return { pageHeight: m.pageHeight, referenceRows: Object.fromEntries(Object.entries(m.referenceRows ?? {}).map(([k, v]) => [k, { y: v.y ?? null, counts: v.counts ?? [] }])), counts: m.countsShown ?? [] };
  return { pageHeight: m.pageHeight, routeLabels: m.routeLabelsShown ?? [], matchContext: pos(s.matchContext), nextAction: pos(s.nextAction) };
}

function captionFor(name, b, a) {
  const pair = (label, x, y) => `${label}: ${fmtPos(x)} → ${fmtPos(y)}`;
  const lines = [`page height: ${b.pageHeight ?? "—"} → ${a.pageHeight ?? "—"}`];
  if (name.startsWith("brief")) lines.push(pair("key unknown y", b.keyUnknown, a.keyUnknown), pair("route y", b.route, a.route), pair("opener y", b.opener, a.opener), `shortcut: ${fmtPos(a.shortcut)}`);
  if (name.startsWith("matches")) lines.push(pair("first (eligible) facility y", b.firstFacility, a.firstFacility), `first-screen message: ${fmtPos(a.firstScreenMessage)}`, `counts: ${(b.counts ?? []).join(", ") || "—"} → ${(a.counts ?? []).join(", ") || "—"}`);
  if (name === "research") lines.push(`counts: ${(b.counts ?? []).join(", ")} → ${(a.counts ?? []).join(", ")}`);
  if (name.startsWith("facility")) lines.push(`route labels: ${(b.routeLabels ?? []).join(", ")} → ${(a.routeLabels ?? []).join(", ")}`);
  return lines;
}

async function compareWithBefore(browser, after) {
  const before = JSON.parse(fs.readFileSync(path.join(BEFORE_DIR, "measurements.json"), "utf8"));
  fs.mkdirSync(COMPARE_DIR, { recursive: true });
  const names = ["research", "brief-marys", "brief-worldpantry", "matches-snack", "matches-fulfillment", "facility-firebrand"];
  const summary = {
    note: "y = CSS px from the top of the page; inFirstView = inside the first viewport. BEFORE has no eligibility: its first facility is the first row of any kind.",
    before: { buildId: before.meta?.buildId ?? null, capturedAt: before.meta?.capturedAt ?? null, dir: BEFORE_DIR },
    after: { buildId: after.meta.buildId, capturedAt: after.meta.capturedAt, dir: OUT },
    sizes: {},
    images: [],
  };
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1200, height: 800 } });
  const page = await ctx.newPage();
  const b64 = (p) => fs.readFileSync(p).toString("base64");
  let written = 0;
  for (const size of SIZES) {
    const k = size.key;
    summary.sizes[k] = {};
    for (const n of names) {
      const b = pageNumbers(before.pages?.[n]?.[k], n, true);
      const a = pageNumbers(after.pages?.[n]?.[k], n, false);
      summary.sizes[k][n] = { before: b, after: a };
      const bp = path.join(BEFORE_DIR, `${n}--${k}.png`);
      const ap = path.join(OUT, `${n}--${k}.png`);
      if (!fs.existsSync(bp) || !fs.existsSync(ap)) continue;
      const cap = captionFor(n, b, a);
      await page.setViewportSize({ width: size.width * 2 + 72, height: size.height + 140 });
      await page.setContent(`<!doctype html><html><body style="margin:0;padding:16px;background:#f8f7f4;color:#242321;font:14px/1.4 system-ui,'Segoe UI',sans-serif">
<h1 style="font-size:16px;margin:0 0 2px">${esc(n)} · ${esc(k.replace("x", " × "))}</h1>
<p style="margin:0 0 10px;color:#58534f">${cap.map(esc).join(" · ")}</p>
<div style="display:flex;gap:24px;align-items:flex-start">
<figure style="margin:0"><figcaption style="font-weight:700;margin:0 0 4px">BEFORE (build ${esc(before.meta?.buildId ?? "?")})</figcaption><img alt="before" width="${size.width}" height="${size.height}" style="display:block;outline:1px solid #8a8580" src="data:image/png;base64,${b64(bp)}"></figure>
<figure style="margin:0"><figcaption style="font-weight:700;margin:0 0 4px">AFTER (build ${esc(after.meta.buildId)})</figcaption><img alt="after" width="${size.width}" height="${size.height}" style="display:block;outline:1px solid #8a8580" src="data:image/png;base64,${b64(ap)}"></figure>
</div></body></html>`);
      await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
      const outPng = path.join(COMPARE_DIR, `${n}--${k}.png`);
      await page.screenshot({ path: outPng, fullPage: true });
      summary.images.push(path.relative(ROOT, outPng).replace(/\\/g, "/"));
      written++;
    }
  }
  await ctx.close();
  fs.writeFileSync(path.join(COMPARE_DIR, "summary.json"), JSON.stringify(summary, null, 2));
  return written;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

const started = Date.now();
const buildId = (() => {
  try {
    return fs.readFileSync(path.join(ROOT, ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return null;
  }
})();
if (!buildId) {
  console.error("No production build found (.next/BUILD_ID). Run `npm run build` first.");
  process.exit(2);
}

const mock = await startMockAnthropic({ scenario: SCENARIO });
const dbDir = tempDir("capture");
const dbPath = path.join(dbDir, "sdr.sqlite");
if (!path.resolve(dbPath).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase())) throw new Error(`temp DB outside os.tmpdir(): ${dbPath}`);
log(`capture: scenario "${SCENARIO}", build ${buildId}, temp DB ${dbPath}`);
const srv = await startServer({ dbPath, env: { ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: mock.url }, label: "capture" });
const api = makeClient(srv.url);
const meta = { scenario: SCENARIO, buildId, capturedAt: new Date().toISOString(), server: srv.url, mock: mock.url, dbPath, out: OUT, sizes: SIZES.map((s) => s.key) };
let exitCode = 0;
let browser = null;
try {
  /* 1. First batch */
  const launched = await api("POST", "/api/batch/launch");
  if (launched.status >= 400) throw new Error(`batch launch failed: ${launched.status} ${JSON.stringify(launched.data)}`);
  const batch = await waitFor(
    async () => {
      const r = await api("GET", "/api/batch");
      const runs = r.data?.runs ?? [];
      return runs.length && runs.every((x) => !["defined", "queued", "running"].includes(x.status)) ? r.data : null;
    },
    { what: "first batch", timeoutMs: TIMEOUT_MS, intervalMs: 1000 },
  );
  const bySlot = Object.fromEntries(batch.runs.map((r) => [r.slot, r]));
  writeJson("api/batch.json", batch);
  log(`capture: batch finished in ${Math.round((Date.now() - started) / 1000)}s — ${batch.runs.map((r) => `${r.slot}:${r.status}`).join(" ")}`);

  /* 2. API views */
  const briefs = {};
  for (const s of [1, 2, 3]) {
    const id = bySlot[s]?.outputBriefId;
    briefs[s] = id ? (await api("GET", `/api/briefs/${id}`)).data : null;
    writeJson(`api/brief-${s}.json`, briefs[s]);
  }
  const searches = {};
  for (const s of [4, 5, 6]) {
    const id = bySlot[s]?.savedSearchId;
    searches[s] = id ? (await api("GET", `/api/searches/${id}`)).data : null;
    writeJson(`api/search-${s}.json`, searches[s]);
  }
  const allSearches = (await api("GET", "/api/searches")).data ?? [];
  writeJson("api/searches.json", allSearches);
  let firebrandId = null;
  for (const s of [4, 5, 6]) firebrandId ??= (searches[s]?.results ?? []).find((r) => /Firebrand/i.test(r.facility?.name ?? ""))?.facility.id ?? null;
  for (const sum of allSearches) {
    if (firebrandId) break;
    const v = (await api("GET", `/api/searches/${sum.id}`)).data;
    firebrandId = (v?.results ?? []).find((r) => /Firebrand/i.test(r.facility?.name ?? ""))?.facility.id ?? null;
  }
  const firebrand = firebrandId ? (await api("GET", `/api/facilities/${firebrandId}`)).data : null;
  writeJson("api/facility-firebrand.json", firebrand);
  const workspace = (await api("GET", "/api/workspace")).data;
  writeJson("api/workspace.json", workspace);

  const obs = observations({ briefs, searches, firebrand, db: await dbEvidence(dbPath) });
  const counts = Object.fromEntries([4, 5, 6].map((s) => [s, searchCounts(searches[s])]));
  writeJson("observations.json", { meta, runs: batch.runs.map((r) => ({ slot: r.slot, label: r.label, status: r.status, mode: r.mode, resultCount: r.resultCount, statusReason: r.statusReason })), counts, probes: obs });

  /* 3. Pages */
  const briefSpec = (b) => {
    const c = b?.content ?? {};
    const phone = c.whoKnowsTheWork?.bestRoute?.summary?.match(PHONE_RE)?.[0];
    return {
      kind: "brief",
      labels: {
        siteTerritory: ["^at this address$", "^site( and territory)?$", "^account$", "^where$", "^site & territory$"],
        keyUnknown: ["^key unknown$", "^confirm on the call$", "^(main|most important) unknown$", "^unknown$", "^what we don.t know$"],
        contactRoute: ["^best route$", "^contact route$", "^best available route$", "^route$", "^who knows the work$"],
        // "Verify first" heads the opener while the site is unverified (the site-verification question).
        opener: ["^what to say$", "^say this$", "^verify first$", "^opener$", "^opening question$", "^switchboard$"],
        primaryAction: ["^view (east bay )?matches$", "^view \\d+ (east bay )?matches$", "^view \\d+ eligible( · .+)?$", "^review \\d+ held$", "^edit this search$", "^add to campaign$"],
      },
      texts: {
        siteTerritory: [c.site?.territoryLabel, c.site?.address].filter(Boolean),
        keyUnknown: [firstWords(c.keyUnknown, 7)].filter(Boolean),
        contactRoute: [phone, firstWords(c.whoKnowsTheWork?.bestRoute?.summary, 4)].filter(Boolean),
        opener: [firstWords(c.talkTrack?.verifyQuestion, 9), firstWords(c.talkTrack?.switchboardOpener, 9), firstWords(c.talkTrack?.operatorOpener, 9)].filter(Boolean),
      },
    };
  };
  const matchesSpec = (s) => ({
    kind: "matches",
    facilityNames: (s?.results ?? []).map((r) => r.facility?.name).filter(Boolean),
    labels: {
      // "From the brief" list (BEFORE: open above the filters) and the "Match criteria" disclosure.
      criteria: ["^from the brief$"],
      matchCriteria: ["^match criteria$"],
      reviewOrEmpty: ["needs? review", "held for review", "^no (verified|eligible|confirmed)"],
    },
    texts: {
      // The first brief fact the search was derived from — hidden once it is folded into Match criteria.
      criteria: (s?.criteria?.derivedFrom?.facts ?? []).slice(0, 1),
    },
  });
  const pages = [
    [
      "research",
      "/research",
      {
        kind: "research",
        referenceNames: ["Mary's Gone Crackers", "World Pantry", "True Story Foods"],
        labels: { referenceCompanies: ["^reference compan(y|ies)$"], researchCompany: ["^research a company$"], findSimilar: ["^find similar plants$"], history: ["^saved searches", "^research history$", "^history$"] },
        texts: {},
      },
    ],
    ["brief-marys", bySlot[1]?.outputBriefId ? `/research/briefs/${bySlot[1].outputBriefId}` : null, briefSpec(briefs[1])],
    ["brief-worldpantry", bySlot[2]?.outputBriefId ? `/research/briefs/${bySlot[2].outputBriefId}` : null, briefSpec(briefs[2])],
    ["matches-snack", bySlot[4]?.savedSearchId ? `/research/searches/${bySlot[4].savedSearchId}` : null, matchesSpec(searches[4])],
    ["matches-fulfillment", bySlot[5]?.savedSearchId ? `/research/searches/${bySlot[5].savedSearchId}` : null, matchesSpec(searches[5])],
    [
      "facility-firebrand",
      firebrandId ? `/facilities/${firebrandId}` : null,
      {
        kind: "facility",
        routeLabelRe: "(?:facility switchboard|corporate office|company (?:number|line|route)[^\\n]{0,30}|published company line|direct (?:business )?line|switchboard)",
        labels: { zone: ["territory", "^zone"], nextAction: ["^next (action|step)$"], matchContext: ["^why it.s on your list$", "^why it matches$", "^match(es| reasons?| context)?$", "^in saved searches$"] },
        texts: {},
      },
    ],
  ];
  // Names and needles are compared after normalizing curly quotes and dashes (measureInPage.norm).
  const measurements = { meta, pages: {}, interactions: {}, scans: {} };
  const pageUrl = Object.fromEntries(pages.map(([name, p]) => [name, p]));
  if (NO_BROWSER) {
    log("capture: --no-browser — skipping screenshots and layout measurements");
  } else if (!executablePath) {
    log("capture: no Chrome/Edge found (set CHROME_PATH) — skipping screenshots and layout measurements");
    measurements.error = "no browser";
  } else {
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({ executablePath, headless: true });
    const load = async (page, p) => {
      await page.goto(srv.url + p, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
      // Wait until the page has rendered its heading (client components fetch their own data).
      await page.waitForSelector("h1", { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(700);
      await page.evaluate(() => window.scrollTo(0, 0));
    };
    for (const size of SIZES) {
      const phone = size.width < 500;
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      for (const [name, p, spec] of pages) {
        measurements.pages[name] ??= {};
        if (!p) {
          measurements.pages[name][size.key] = { found: "absent", reason: "no record for this page in the batch output" };
          continue;
        }
        try {
          await load(page, p);
          const m = await page.evaluate(measureInPage, spec);
          // Scans run on the text a reader or a tooltip shows, plus the raw HTML for score-like attributes.
          measurements.scans[`${name}--${size.key}`] = scanPage(m.scanText, await page.content());
          delete m.scanText;
          measurements.pages[name][size.key] = m;
          await page.screenshot({ path: path.join(OUT, `${name}--${size.key}.png`) });
          await page.screenshot({ path: path.join(OUT, `${name}--${size.key}--full.png`), fullPage: true });
        } catch (e) {
          measurements.pages[name][size.key] = { found: "error", error: String(e?.message ?? e) };
        }
      }
      // Interaction checks on fresh loads of the same pages (after the screenshots, so selection never shows in them).
      if (!NO_ASSERT) {
        const ia = (measurements.interactions[size.key] = {});
        for (const name of ["research", "brief-marys", "matches-snack"]) {
          if (!pageUrl[name]) continue;
          try {
            await load(page, pageUrl[name]);
            ia[`keyboard:${name}`] = keyboardReport(await tabWalk(page, 45));
          } catch (e) {
            ia[`keyboard:${name}`] = { error: String(e?.message ?? e) };
          }
        }
        if (pageUrl["matches-snack"]) {
          try {
            await load(page, pageUrl["matches-snack"]);
            ia.stickyBar = await stickyBarCheck(page);
          } catch (e) {
            ia.stickyBar = { error: String(e?.message ?? e) };
          }
        }
        try {
          ia.sources = await sourceLinkChecks(page, load, pageUrl);
        } catch (e) {
          ia.sources = { error: String(e?.message ?? e) };
        }
      }
      await ctx.close();
    }
  }
  // Compact table for BEFORE / AFTER comparison: y in CSS px from the top of the page; "*" = inside the first viewport.
  const yv = (x) => (x?.found === "visible" ? `${x.y}${x.withinViewport ? "*" : ""}` : (x?.found ?? "absent"));
  measurements.summary = Object.fromEntries(
    SIZES.map((size) => {
      const pg = (n) => measurements.pages[n]?.[size.key] ?? {};
      const brief = (n) => ({
        pageHeight: pg(n).pageHeight ?? null,
        siteTerritory: yv(pg(n).sections?.siteTerritory),
        keyUnknown: yv(pg(n).sections?.keyUnknown),
        contactRoute: yv(pg(n).sections?.contactRoute),
        opener: yv(pg(n).sections?.opener),
        shortcut: yv(pg(n).shortcut),
      });
      const matches = (n) => ({
        pageHeight: pg(n).pageHeight ?? null,
        firstFacility: yv(pg(n).firstFacility),
        firstFacilityName: pg(n).firstFacility?.name ?? null,
        firstEligible: yv(pg(n).firstEligible),
        firstEligibleName: pg(n).firstEligible?.name ?? null,
        firstScreenMessage: yv(pg(n).firstScreenMessage),
        criteriaList: yv(pg(n).sections?.criteria),
        filters: yv(pg(n).filters),
        countsShown: pg(n).countsShown ?? [],
      });
      return [
        size.key,
        {
          research: { pageHeight: pg("research").pageHeight ?? null, referenceRows: pg("research").referenceRows ?? null, countsShown: pg("research").countsShown ?? [] },
          briefMarys: brief("brief-marys"),
          briefWorldPantry: brief("brief-worldpantry"),
          matchesSnack: matches("matches-snack"),
          matchesFulfillment: matches("matches-fulfillment"),
          facilityFirebrand: { pageHeight: pg("facility-firebrand").pageHeight ?? null, routeLabelsShown: pg("facility-firebrand").routeLabelsShown ?? [] },
        },
      ];
    }),
  );
  writeJson("measurements.json", measurements);

  /* 4. Assertions (AFTER) */
  const assertions = NO_ASSERT || NO_BROWSER || !executablePath ? [] : buildAssertions({ measurements, obs, searches });
  if (assertions.length) {
    writeJson("assertions.json", { meta, passed: assertions.filter((a) => a.pass).length, failed: assertions.filter((a) => !a.pass).length, assertions });
    log("\nAcceptance assertions:");
    for (const a of assertions) log(`  ${a.pass ? "PASS" : "FAIL"}  ${a.name}${a.pass ? "" : `\n        ${JSON.stringify(a.detail ?? null).slice(0, 700)}`}`);
    if (assertions.some((a) => !a.pass)) exitCode = 1;
  }

  /* 5. BEFORE | AFTER side by side */
  if (browser && fs.existsSync(path.join(BEFORE_DIR, "measurements.json")) && path.resolve(BEFORE_DIR) !== path.resolve(OUT)) {
    const written = await compareWithBefore(browser, measurements);
    log(`\nBEFORE | AFTER: ${written} side-by-side images and summary.json in ${COMPARE_DIR}`);
  }
  await browser?.close();
  browser = null;

  /* 6. Console summary */
  log("\nCounts (API):");
  for (const s of [4, 5, 6]) log(`  ${counts[s].name}: ${counts[s].rows} rows (${counts[s].companyPeers} peers, ${counts[s].workflowComparisons} workflow), ${counts[s].callableRows} callable — ${counts[s].names.join(" | ")}`);
  log("\nObserved-defect probes (present = defect shape reproduced):");
  for (const o of obs.filter((x) => x.kind === "defect")) log(`  [${o.present === true ? "PRESENT" : o.present === false ? "absent " : String(o.present)}] ${o.name}`);
  log("Positive controls (expected present before and after):");
  for (const o of obs.filter((x) => x.kind === "control")) log(`  [${o.present === true ? "present" : "MISSING"}] ${o.name}`);
  if (!NO_BROWSER && measurements.pages["matches-snack"]) {
    log("\nLayout:");
    for (const size of SIZES) {
      const ms = measurements.pages["matches-snack"]?.[size.key];
      const mf = measurements.pages["matches-fulfillment"]?.[size.key];
      const mb = measurements.pages["brief-marys"]?.[size.key];
      const f = (x) => (x?.found === "visible" ? `${x.y}${x.withinViewport ? " (in view)" : ""}` : x?.found ?? "?");
      log(
        `  ${size.key}: snack first eligible y=${f(ms?.firstEligible ?? ms?.firstFacility)} · fulfillment message y=${f(mf?.firstScreenMessage)} · Mary's brief height=${mb?.pageHeight ?? "?"} key unknown y=${f(mb?.sections?.keyUnknown)} opener y=${f(mb?.sections?.opener)} route y=${f(mb?.sections?.contactRoute)} shortcut y=${f(mb?.shortcut)}`,
      );
    }
  }
  log(`\nWritten to ${OUT}`);
} catch (e) {
  exitCode = 1;
  console.error(`capture failed: ${e?.stack ?? e}`);
  try {
    fs.writeFileSync(path.join(OUT, "server.log"), srv.log());
  } catch {
    /* ignore */
  }
} finally {
  await browser?.close().catch(() => {});
  await srv.stop();
  await mock.close();
  if (KEEP_DB) log(`capture: temp database kept at ${dbPath}`);
  else {
    try {
      fs.rmSync(dbDir, { recursive: true, force: true });
    } catch {
      /* Windows may still hold the file briefly */
    }
  }
}
process.exit(exitCode);
