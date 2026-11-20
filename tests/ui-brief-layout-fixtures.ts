/**
 * Real-browser harness and long-content fixtures for the brief and facility layout tests (not a test file itself).
 *
 * esbuild bundles the root layout (real header) plus BriefView and FacilityDetail for the browser, with globals.css
 * and the CSS modules compiled the way the app ships them and next/navigation, next/link swapped for tests/shims. A
 * throwaway local HTTP server serves the bundle at any app path and answers /api/* from the test's own handler, so
 * nothing touches ./data, a dev server or the network. TEST DATA ONLY: every business is a "(Fixture)" name on a
 * .fixture.example domain with 555-01xx numbers; the shapes copy the observed records (docs/audit/analysis/U3-fixture.md).
 */
import { build, type Plugin } from "esbuild";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { BriefView, FacilityDetail } from "../src/lib/api-types";
import type { BriefContent } from "../src/lib/types";
import { findChrome } from "./browser-harness";
import { callPrepView, contact, ev, facilityDetail, localTargetBrief as localTargetRender, matchReason, referenceBrief, route, src, unresolvedBrief } from "./ui-brief-render-fixtures";

export const chrome = findChrome();
const ROOT = path.resolve(__dirname, "..");

/** The three sizes the spec checks: phone, the 855 px browser side panel, wide desktop. */
export const SIZES: readonly (readonly [number, number])[] = [
  [390, 844],
  [855, 643],
  [1440, 900],
];
/** The pilot pass sizes (docs/pilot/IMPLEMENTATION_PLAN.md decision 14, UB9). */
export const PILOT_SIZES: readonly (readonly [number, number])[] = [
  [1366, 768],
  [840, 900],
  [390, 844],
];

/* ------------------------------------------------------------------ */
/* Bundle + server                                                     */
/* ------------------------------------------------------------------ */

const ENTRY = `
import { createElement as h, Fragment, Suspense } from "react";
import { createRoot } from "react-dom/client";
import RootLayout from "@/app/layout";
import { BriefView } from "@/components/research/BriefView";
import { FacilityDetail } from "@/components/facility/FacilityDetail";

function Page() {
  const p = window.location.pathname;
  if (p.startsWith("/research/briefs/")) return h(BriefView, { id: p.split("/")[3] });
  if (p.startsWith("/facilities/")) return h(Suspense, { fallback: null }, h(FacilityDetail, { id: p.split("/")[2] }));
  return h("main", { className: "app-main" }, h("h1", null, "Test page " + p));
}
// RootLayout returns <html><body>…</body></html>; mount the body's children (skip link, header, #main) so
// first-screen measurements include the sticky app header.
const html = RootLayout({ children: h(Page) });
const body = html.props.children;
createRoot(document.getElementById("root")).render(h(Fragment, null, body.props.children));
`;

const shims: Plugin = {
  name: "brief-layout-shims",
  setup(b) {
    b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-navigation.ts") }));
    b.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-link.tsx") }));
    b.onResolve({ filter: /^@fontsource/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "", loader: "css" }));
  },
};

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/__t/app.css"></head><body><div id="root"></div><script src="/__t/app.js"></script></body></html>`;

export interface ServedRequest {
  method: string;
  path: string;
  body: unknown;
  contentType: string | null;
}
/** Answer an /api request with a JSON-able value, or undefined for 404. */
export type Answer = (req: ServedRequest) => unknown;

export interface Pages {
  base: string;
  browser: Browser;
  /** Every /api request the pages made, in order. */
  calls: ServedRequest[];
  close: () => Promise<void>;
}

export async function startPages(answer: Answer): Promise<Pages> {
  const out = await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: "tsx", sourcefile: "brief-layout-entry.tsx" },
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    write: false,
    outdir: path.join(ROOT, ".brief-layout-test"), // virtual; write:false keeps everything in memory
    loader: { ".module.css": "local-css", ".css": "css" },
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [shims],
    tsconfig: path.join(ROOT, "tsconfig.json"),
    logLevel: "silent",
  });
  const js = out.outputFiles.find((f) => f.path.endsWith(".js"))!.text;
  const css = out.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
  const calls: ServedRequest[] = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (code: number, type: string, body: string) => {
      res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(body);
    };
    if (u.pathname === "/__t/app.js") return send(200, "text/javascript; charset=utf-8", js);
    if (u.pathname === "/__t/app.css") return send(200, "text/css; charset=utf-8", css);
    if (!u.pathname.startsWith("/api/")) return send(200, "text/html; charset=utf-8", PAGE);
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      const served: ServedRequest = { method: req.method ?? "GET", path: u.pathname, body, contentType: req.headers["content-type"] ?? null };
      calls.push(served);
      const a = answer(served);
      if (a === undefined) return send(404, "application/json", JSON.stringify({ error: "Not found" }));
      send(200, "application/json", JSON.stringify(a));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch({ executablePath: chrome!, headless: true });
  return {
    base,
    browser,
    calls,
    close: async () => {
      await browser.close().catch(() => {});
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** A fresh page at a viewport size (phone emulation below 600 px), collecting uncaught page errors. */
export async function openPage(p: Pages, url: string, width: number, height: number): Promise<{ page: Page; errors: string[] }> {
  const phone = width < 600;
  const ctx = await p.browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  // Fail fast with the locator's name instead of the test's 30 s timeout.
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(p.base + url);
  return { page, errors };
}

export const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/**
 * Reading order: every visible focusable element inside <main>, in DOM order, never sits above the previous one (a
 * later element on the same line sits to its right). Returns the first violation, or null.
 */
export function readingOrderViolation(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const sel = 'a[href], button:not([disabled]), summary, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';
    // checkVisibility: content of a closed <details> keeps a stale box in Chrome (content-visibility) but is not shown.
    const els = [...document.querySelectorAll<HTMLElement>(`main ${sel}`)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true });
    });
    for (let i = 1; i < els.length; i++) {
      const a = els[i - 1].getBoundingClientRect();
      const b = els[i].getBoundingClientRect();
      const label = (el: HTMLElement) => `${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 40)}"`;
      // Same visual line when the vertical ranges overlap: the later one must start to the right.
      const sameLine = b.top < a.bottom - 2 && a.top < b.bottom - 2;
      if (sameLine ? b.left < a.left - 1 : b.top < a.top - 1) return `${label(els[i])} (y=${Math.round(b.top)}, x=${Math.round(b.left)}) comes after ${label(els[i - 1])} (y=${Math.round(a.top)}, x=${Math.round(a.left)})`;
    }
    return null;
  });
}

/* ------------------------------------------------------------------ */
/* Long-content fixtures (observed shapes)                             */
/* ------------------------------------------------------------------ */

const LONG_URL = "https://www.ridge-crackers-and-baked-snacks-of-northern-nevada.fixture.example/pages/frequently-asked-questions-about-the-reno-bakery";
const FAQ = src("faq", { url: LONG_URL, domain: "www.ridge-crackers-and-baked-snacks-of-northern-nevada.fixture.example", title: "FAQ" });
const TRADE = src("trade", { url: "https://trade-press.fixture.example/articles/62656-improvements-breed-confidence", domain: "trade-press.fixture.example", title: "Improvements breed confidence at a cracker bakery (Fixture)", publishedAt: "2024-03-12T12:00:00.000Z" });

export const MARYS_KEY_UNKNOWN =
  "Packaging step unconfirmed: no source says how finished crackers get into shipping cases at the Reno, NV plant, or whether any of that step is done by hand today.";
export const MARYS_OPENER =
  "Hi, this is Nick with Formic — quick question about the Reno plant. Who owns the step between finished crackers and shipping cases there, and is any of it still done by hand?";

/** A long reference brief like the observed Mary's brief: 16 tags (14 unverified), several work steps and contacts, repeated excerpts. */
export function longReferenceBrief(): BriefView {
  const base = referenceBrief();
  const tagValues = ["crackers", "snacks", "baked goods", "gluten-free", "bags", "cartons", "shipping cases", "bagging", "case packing", "cartoning", "palletizing", "weighing", "sealing", "baking", "mixing", "seeds"];
  const tags: BriefContent["worthDiscussing"]["tags"] = tagValues.map((value, i) => ({
    kind: i < 4 ? "product" : i < 7 ? "pack_format" : i < 13 ? "work_step" : "process",
    value,
    status: i < 2 ? "published" : "hypothesis",
  }));
  return {
    ...base,
    id: "brf_long",
    headline: "Reno, NV cracker plant operated by Ridge Baking (Fixture); the state expansion filing names an engineering lead and a direct business line",
    content: {
      ...base.content,
      headline: "Reno, NV cracker plant operated by Ridge Baking (Fixture); the state expansion filing names an engineering lead and a direct business line",
      worthDiscussing: {
        tags,
        workSteps: [
          { text: "Packaged crackers → shipping cases (how is not stated)", status: "hypothesis", evidenceIds: [] },
          { text: "Bagging on a weigher and bagger — stated company-wide in a trade article", status: "published", evidenceIds: ["e_trade"] },
          base.content.worthDiscussing.workSteps[0],
        ],
        openQuestions: ["Is case packing done by hand today?", "How many SKUs share the case packing step?", "Who owns line changeovers?"],
      },
      whoKnowsTheWork: {
        ...base.content.whoKnowsTheWork,
        targetRoles: ["Packaging manager", "Plant manager", "Director of engineering", "Operations manager"],
      },
      talkTrack: { ...base.content.talkTrack, operatorOpener: MARYS_OPENER },
      keyUnknown: MARYS_KEY_UNKNOWN,
    },
    evidence: [
      ...base.evidence,
      ev("e_faq1", { field: "product", claim: "Product: snacks", quote: "- [Snack Generator](https://ridge.fixture.example/pages/snack-generator)", source: FAQ, acceptance: "weak", acceptanceReason: "Menu link on the company's own site", scope: "company" }),
      ev("e_faq2", { field: "product", claim: "Allergen statement", quote: "Our crackers are made in a facility that also handles soy, fish, shellfish and sesame.", source: FAQ, acceptance: "rejected", acceptanceReason: "Allergen boilerplate, not a product", scope: "company" }),
      ev("e_trade", { field: "work_step", claim: "Work step: bagging", quote: "The weigher feeds a bagger that runs 42 bags of snacks a minute.", source: TRADE, scope: "company" }),
      ev("e_trade2", { field: "contact_title", claim: "Contact: automation engineer", quote: "Before Lee Park, automation engineer, arrived at the bakery, …", source: TRADE }),
    ],
    // The derived local search, reviewed: eligible and held counts, its territory snapshot, what connects them.
    derivedSearches: [
      {
        id: "ss_snack",
        name: "Harbor snack & bakery plants (Fixture)",
        resultCount: 7,
        status: "succeeded",
        eligibleCount: 2,
        reviewCount: 2,
        removedCount: 3,
        callableCount: 2,
        territoryName: "Harbor district (Fixture)",
        connects: "snacks & bakery · baking, mixing",
        editable: true,
      },
    ],
  };
}

/** The long reference brief with the reference site's call prep from the server (Contact the reference company). */
export function referenceWithPrep(): BriefView {
  return {
    ...longReferenceBrief(),
    id: "brf_refprep",
    role: "reference",
    callPrep: callPrepView({
      whyThisSite: null,
      route: { routeId: "rt_direct", routeType: "direct_line", phoneDisplay: "(289) 555-0100", telUri: "tel:+12895550100", dates: "Dated Aug 7, 2025 · Retrieved Nov 18, 2026", datedAt: "2025-08-07", timeZone: "America/Los_Angeles", timeScope: "site" },
      askFor: { text: "Dana Rivers, Director, Engineering", kind: "contact" },
      routeLine: "Direct line · Dana Rivers",
      routingInstruction: "Direct line · Dana Rivers",
      opener: "Hi, this is Sam Rep (Fixture) with Formic. I'm trying to reach whoever oversees packing at the Reno plant. Are you the right person?",
      question: "How do finished crackers get packed for shipping today?",
      caveats: ["Number dated 2025"],
    }),
  };
}

/**
 * The in-territory (local target) brief with call prep from the server: role "local_target" and `callPrep` set. No
 * such brief exists in the workspace, so this fixture is the evidence for the call-prep-first layout (UB4, B6; E1).
 */
export function localTargetBrief(): BriefView {
  return localTargetRender({ role: "local_target", callPrep: callPrepView() });
}

/** A bakery inside the territory with call prep from the server (the Firebrand-like record of decision 14's targets). */
export function prepFacilityDetail(): FacilityDetail {
  const d = facilityDetail({ callPrep: callPrepView() }, { id: "fac_prep" });
  return { ...d, routes: d.routes.map((r) => ({ ...r, facilityId: "fac_prep" })) };
}

/** The reference site's facility record as the brief loads it: a direct line for a named person, name statuses. */
export function referenceSiteDetail(): FacilityDetail {
  const d = facilityDetail(
    {},
    {
      id: "fac_ref",
      name: "Ridge Crackers (Fixture) — Reno plant",
      city: "Reno",
      state: "NV",
      zip: "89506",
      addressLine: "9480 N Virginia St.",
      territoryStatus: "outside",
      timezone: "America/Los_Angeles",
      territoryZone: null,
      territory: { status: "outside", method: "address", zone: null, evidence: null, checkedAt: null },
    },
  );
  return {
    ...d,
    contacts: [
      contact("ct_dan", { fullName: "Dana Rivers", title: "Director, Engineering", nameStatus: "ok" }),
      contact("ct_bad", { fullName: "Before Lee Park", title: "automation engineer", nameStatus: "needs_review", suggestedName: "Lee Park", nameReviewReason: "Starts with a sentence word" }),
      contact("ct_place", { fullName: "Camp Hill", title: "Operations", nameStatus: "rejected", nameReviewReason: "Place name" }),
    ],
    routes: [
      route("rt_direct", {
        contactId: "ct_dan",
        routeType: "direct_line",
        basis: "published",
        sourceUrl: "https://filing.fixture.example/board-packet.pdf",
        sourceDate: "2025-08-07",
        phone: { id: "ph_direct", e164: "+12895550100", display: "(289) 555-0100", extension: null, kind: "direct", status: "active", sourceDate: "2025-08-07" },
      }),
    ],
  };
}

/** The unresolved ship point's record: a corporate office number, no street address. */
export function shipPointDetail(): FacilityDetail {
  const d = facilityDetail(
    {},
    {
      id: "fac_ship",
      name: "Pantry Fulfillment (Fixture) — Newark, CA operation",
      operatorName: null,
      addressLine: null,
      city: "Newark",
      state: "CA",
      zip: null,
      facilityType: "unconfirmed",
      territoryStatus: "outside",
      territoryZone: null,
      territory: { status: "outside", method: "none", zone: null, evidence: "Only a city is known", checkedAt: null },
      facilityTypeStatus: "hypothesis",
      bestPhone: { id: "ph_corp", e164: "+15165550181", display: "(516) 555-0181", extension: null, kind: "corporate", status: "active", sourceDate: "2026-11-18" },
    },
  );
  return {
    ...d,
    contacts: [],
    routes: [route("rt_corp", { routeType: "corporate_office", label: "Wholesale department", basis: "published", phone: { id: "ph_corp", e164: "+15165550181", display: "(516) 555-0181", extension: null, kind: "corporate", status: "active", sourceDate: "2026-11-18" } })],
    matchReasons: [],
  };
}

export { unresolvedBrief };

/** A directory-page record held for review, with a suggested name and a possible duplicate. */
export function heldFacilityDetail(status: "needs_review" | "eligible" = "needs_review"): FacilityDetail {
  const d = facilityDetail(
    {},
    {
      id: "fac_dir",
      name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews (Fixture listing) — Oakland site",
      operatorName: null,
      addressLine: "221 7th St",
      city: "Oakland",
      zip: "94607",
      territoryZone: "Oakland–Alameda estuary",
      territory: { status: "inside", method: "address", zone: "Oakland–Alameda estuary", evidence: "Street address in ZIP 94607", checkedAt: "2026-11-19T12:00:00.000Z" },
      reviewStatus: status,
      bestPhone: { id: "ph_dir", e164: "+15105550199", display: "(510) 555-0199", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
    },
  );
  return {
    ...d,
    routes: [route("rt_dir", { routeType: "company_line", routeTypeOriginal: "facility_switchboard", routeTypeReason: "A directory listing's number, not the site's own page", basis: "published", phone: { id: "ph_dir", e164: "+15105550199", display: "(510) 555-0199", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" } })],
    matchReasons: [matchReason("ss_snack", { searchName: "East Bay snack & bakery plants", matchKind: "company_peer", reason: "A directory page lists wholesale bakeries in Oakland.", reviewStatus: status === "eligible" ? "eligible" : "needs_review", reviewReasons: status === "eligible" ? [] : [{ code: "directory_or_map_page", text: "The name is a directory page title." }] })],
    review:
      status === "eligible"
        ? { status: "eligible", reasons: [], identityBasis: "rep_confirmed", originalName: null, suggestedName: null, links: [], decisions: [{ decision: "confirm", decidedAt: "2026-11-19T18:00:00.000Z", note: null }] }
        : {
            status: "needs_review",
            reasons: [{ code: "directory_or_map_page", text: "The name is a directory page title, not a business at this address." }],
            identityBasis: "unresolved",
            originalName: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews",
            suggestedName: "Fortune Bakery (Fixture)",
            links: [{ facilityId: "fac_main", name: "Fortune Bakery (Fixture) — Oakland", relation: "possible_duplicate", origin: "auto", isCanonical: true }],
            decisions: [],
          },
  };
}
