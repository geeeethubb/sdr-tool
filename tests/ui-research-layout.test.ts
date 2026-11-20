/**
 * Real-browser layout checks for Research and East Bay Matches (and the provider/citation lines on the brief and
 * Settings): rows that read facility → why it fits → route and next step, sources behind Details, the first eligible
 * facility visible without scrolling at 390×844, 855×643 and 1440×900 on a snack-like fixture with a long
 * "From the brief" list, no whole-row click, hidden-selection handling, a sticky selection bar that never covers the
 * last row, and no horizontal scroll. Runs the client components inside the real root layout (header included) in
 * headless Chrome against canned API answers (TEST DATA ONLY; no app server, no ./data, no network). Skipped when no
 * Chrome/Edge is installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build, type Plugin } from "esbuild";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { BatchView, BriefSummary, BriefView, ProviderStatus, RunView, SavedSearchSummary, SavedSearchView, SearchResultView, SourceView, WorkspaceView } from "../src/lib/api-types";
import type { BriefContent, DiscoveryCriteria } from "../src/lib/types";
import { findChrome } from "./browser-harness";

const ROOT = path.resolve(__dirname, "..");
const chrome = findChrome();

/* ---------------- canned API answers (fixture data) ---------------- */

const LONG_DOMAIN = "estuary-kitting-and-contract-packaging-services-of-alameda.fixture.example";
function source(over: Partial<SourceView> = {}): SourceView {
  return {
    id: "src_1",
    url: `https://www.${LONG_DOMAIN}/locations/alameda-point-building-twenty-two`,
    title: "Locations — Estuary Kitting (Fixture)",
    domain: LONG_DOMAIN,
    provider: "fixture",
    provenance: "fixture",
    publishedAt: null,
    retrievedAt: "2026-11-18T17:00:00.000Z",
    ...over,
  };
}

function result(i: number, over: Partial<SearchResultView> = {}): SearchResultView {
  return {
    id: `res_${i}`,
    rank: i,
    facility: {
      id: `fac_${i}`,
      name: `Estuary Kitting Co. (Fixture) ${i} — Alameda Point Building 22 contract packaging site`,
      operatorName: "Harbor Pack Holdings International Contract Packaging (Fixture)",
      brandName: null,
      addressLine: "2100 Clement Avenue, Building 22, Suite 140",
      city: "Alameda",
      state: "CA",
      zip: "94501",
      facilityType: "co_packer",
      territoryStatus: "inside",
      provenance: "fixture",
      isDemo: false,
      crmStatus: "unknown",
      accountOwner: null,
      dnc: false,
      leadStatus: "new",
      bestPhone: { id: "ph_1", e164: "+15105550142", display: "(510) 555-0142", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
      callable: true,
    },
    matchKind: "workflow_comparison",
    matchReason: "Packs mixed snack assortments into retail shipping cases and builds pallets for distribution, like World Pantry's variety packs.",
    sharedWorkflow: "Variety-pack kitting and case packing",
    referenceOrgName: "World Pantry",
    referenceBriefId: "brf_2",
    evidence: [],
    unconfirmed: ["palletizing", "stretch wrapping"],
    nextAction: null,
    provenance: "fixture",
    alsoIn: [],
    campaignIds: [],
    addressClaim: { text: "2100 Clement Avenue, Building 22, Suite 140, Alameda, CA 94501", status: "published", quote: "Our Alameda facility: 2100 Clement Avenue, Building 22", source: source() },
    whatHappens: {
      text: "Kitting, case packing and palletizing of mixed snack assortments for retail and e-commerce customers",
      status: "published",
      quote: "We kit, case pack and palletize snack assortments",
      source: source({ id: "src_2", url: `https://${LONG_DOMAIN}/services/kitting-case-packing-palletizing` }),
    },
    askFor: "Operations manager or packaging line supervisor at the Alameda site",
    openingQuestion: "How are the variety packs moved from kitting into shipping cases and onto pallets today — mostly by hand?",
    ...over,
  };
}

const criteria = {
  description: "Facilities that kit and case pack snack assortments",
  productTerms: ["snacks"],
  workSteps: ["kitting", "case packing"],
  facilityTypes: [],
  excludeOrgIds: [],
  excludeNames: [],
  excludeDomains: [],
  derivedFrom: { briefId: "brf_2", facts: [] },
} as DiscoveryCriteria;

function search(over: Partial<SavedSearchView> = {}): SavedSearchView {
  return {
    id: "ss_1",
    runId: null,
    name: "East Bay plants like World Pantry (Fixture)",
    queryText: "East Bay facilities that kit and case pack snack assortments",
    inputKind: "reference_brief",
    referenceBriefId: "brf_2",
    referenceOrgName: "World Pantry",
    status: "succeeded",
    provenance: "fixture",
    isDemo: false,
    resultCount: 2,
    searchedSummary: "Searched Oakland, Alameda, Emeryville and Berkeley",
    executedAt: "2026-11-18T17:00:00.000Z",
    createdAt: "2026-11-18T17:00:00.000Z",
    territoryName: "East Bay waterfront",
    criteria,
    territory: null,
    run: null,
    results: [result(1), result(2)],
    ...over,
  };
}

/**
 * Snack-like search (shapes from the observed fixture, docs/audit/analysis/U3-fixture.md): 13 "From the brief" facts,
 * three match kinds, process chips, rows held for review and removed by validation, a same-site record.
 */
function snack(): SavedSearchView {
  const facts = Array.from({ length: 13 }, (_, i) => `Brief fact ${i + 1}: produces crackers and packs bags into shipping cases (published, company-wide, Fixture source ${i + 1})`);
  const bake = (i: number, name: string, over: Partial<SearchResultView> = {}, fac: Partial<SearchResultView["facility"]> = {}) => {
    const base = result(i, over);
    return { ...base, facility: { ...base.facility, name, ...fac } };
  };
  const results: SearchResultView[] = [
    bake(
      11,
      "Firebrand Artisan Breads (Fixture) — Alameda Point",
      {
        matchKind: "company_peer",
        sharedWorkflow: "Baking, mixing and flow wrapping",
        matchReason: "A 2022 city record lists a production bakery, flow wrapper and slicer (alameda.fixture.example, Sep 20, 2022). Current manual packing is unknown.",
        shortReason: "A 2022 city record lists a flow wrapper and slicer; manual packing unknown",
        reviewStatus: "eligible",
        bestRoute: { routeType: "company_line", label: "Company number (site footer)", phoneDisplay: "(510) 555-0111", basis: "published", sourceDate: "2026-11-18" },
        whatHappens: { text: "Production bakery with flow wrapper and slicer", status: "published", quote: "flow wrapper, bread slicer", source: source({ id: "s_fb", publishedAt: "2022-09-20" }), scope: "historical" },
        askFor: "Production or packing manager",
      },
      { id: "fac_firebrand", facilityType: "production_plant", territoryZone: "Alameda Point", reviewStatus: "eligible" },
    ),
    bake(12, "Best 30 Wholesale Bakeries in Oakland, CA with Reviews (Fixture)", {
      matchKind: "company_peer",
      reviewStatus: "needs_review",
      reviewReasons: [{ code: "directory_or_map_page", text: "A directory page lists several businesses; the operator at this address is not resolved." }],
    }),
    bake(
      13,
      "Cocoa Works (Fixture) — Berkeley site",
      { matchKind: "product_comparison", sharedWorkflow: null, matchReason: "Makes chocolate; no shared work step documented.", reviewStatus: "eligible" },
      { id: "fac_cocoa", facilityType: "production_plant" },
    ),
    bake(14, "Connect (Fixture) — Berkeley site", { reviewStatus: "linked" }, { reviewStatus: "linked", linkedTo: { facilityId: "fac_cocoa", name: "Cocoa Works (Fixture) — Berkeley site" } }),
    bake(15, "Bayline Snack Works (Fixture) — Oakland site", { matchKind: "company_peer", sharedWorkflow: "Bagging and hand case packing", reviewStatus: "eligible" }, { id: "fac_bayline" }),
    bake(16, "Somersault Snack Company (Fixture) — Berkeley", {
      reviewStatus: "needs_review",
      reviewReasons: [{ code: "weak_evidence_only", text: "“Snacks” appears only in the business name." }],
    }),
    bake(17, "Harborline Seafood (Fixture) — Oakland site", { reviewStatus: "unsupported", reviewReasons: [{ code: "weak_evidence_only", text: "Only an allergen list mentions seafood." }] }),
  ];
  return search({
    id: "ss_snack",
    name: "East Bay snack & bakery plants like Mary’s Gone Crackers (Fixture)",
    queryText: "East Bay snack plants packing into bags, cartons or cases · from brief: crackers, baking, production plant",
    referenceBriefId: "brf_1",
    referenceOrgName: "Mary’s Gone Crackers",
    resultCount: results.length,
    eligibleCount: 3,
    reviewCount: 2,
    removedCount: 1,
    criteria: { ...criteria, productTerms: ["crackers", "snacks", "baked goods", "cookies"], derivedFrom: { briefId: "brf_1", facts } },
    results,
  });
}

const content: Partial<BriefContent> = {
  headline: "Reno, NV cracker plant (Fixture)",
  site: {
    facilityId: null,
    whatHappensHere: { text: "Production plant — crackers baked and packed into retail cartons and shipping cases", status: "published", evidenceIds: ["e_what"] },
    facilityType: "production_plant",
    address: "1080 Hames Way, Reno, NV 89502",
    territoryLabel: "Outside East Bay waterfront (Reno, NV) — benchmark",
  },
};
const brief = {
  id: "brf_1",
  runId: null,
  query: "Mary's Gone Crackers",
  orgName: "Mary’s Gone Crackers (Fixture)",
  facilityId: null,
  facilityName: null,
  city: "Reno",
  state: "NV",
  territoryStatus: "outside",
  status: "ready",
  provenance: "fixture",
  asOf: "2026-11-18",
  headline: "",
  updatedAt: "2026-11-18T17:00:00Z",
  content: content as BriefContent,
  candidates: [],
  evidence: [
    { id: "e_what", field: "facility_type", claim: "Bakes crackers", value: null, status: "published", quote: "We bake and pack crackers in Reno", observedAt: "2026-11-18", provenance: "fixture", source: source({ id: "s_w" }) },
    { id: "e_addr", field: "address", claim: "Street address", value: "1080 Hames Way, Reno, NV 89502", status: "published", quote: "1080 Hames Way", observedAt: "2026-11-18", provenance: "fixture", source: source({ id: "s_a", url: `https://${LONG_DOMAIN}/contact` }) },
  ],
  run: null,
  derivedSearches: [],
} as unknown as BriefView;

const status = (search: Partial<ProviderStatus["search"]>): ProviderStatus => ({
  search: { provider: "claude", configured: true, label: "Claude web search · claude-opus-5-5", model: "claude-opus-5-5", lastSetupError: null, ...search },
  apollo: { configured: false, missing: "APOLLO_API_KEY" },
  geocoder: { provider: "none", configured: false },
  sdrName: "Nick",
  callbackNumber: null,
});
const MISSING = status({ provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: null });
const SEARCH_OFF = status({
  lastSetupError: {
    message: "Web search is turned off for this Anthropic organization — an admin can enable it in the Claude Console (Settings → Capabilities)",
    at: "2026-11-17T17:00:00.000Z",
  },
});

/* A launched reference batch for the Research tab. */
const REF = ["Mary’s Gone Crackers (Fixture)", "World Pantry (Fixture)", "True Story Foods (Fixture)"];
function batchRun(slot: number): RunView {
  const company = slot <= 3;
  return {
    id: `run_${slot}`,
    batchId: "batch_1",
    slot,
    kind: company ? "company_research" : "discovery",
    label: company ? `${REF[slot - 1]} — company brief` : `East Bay plants like ${REF[slot - 4]}`,
    input: company ? { query: REF[slot - 1] } : { query: "East Bay plants", kind: "reference_brief" },
    dependsOnRunId: company ? null : `run_${slot - 3}`,
    status: "succeeded",
    statusReason: null,
    mode: "fixture",
    provider: "fixture",
    queries: [],
    criteria: null,
    referenceBriefId: null,
    outputBriefId: company ? `brf_${slot}` : null,
    savedSearchId: company ? null : `ss_${slot}`,
    resultCount: company ? null : 4,
    attemptCount: 1,
    lastError: null,
    startedAt: "2026-11-18T17:00:00.000Z",
    finishedAt: "2026-11-18T17:01:00.000Z",
    updatedAt: "2026-11-18T17:01:00.000Z",
    hasSavedOutput: false,
    canRetry: false,
    eligibleCount: company ? null : 2,
    reviewCount: company ? null : 2,
  };
}
const launchedBatch: BatchView = { id: "batch_1", name: "First research batch", status: "completed", launchedAt: "2026-11-18T17:00:00.000Z", finishedAt: "2026-11-18T17:02:00.000Z", runs: [1, 2, 3, 4, 5, 6].map(batchRun) };
const batchSearches: SavedSearchSummary[] = [4, 5, 6].map((n) => {
  const { criteria: _c, territory: _t, run: _r, results: _x, ...rest } = search({ id: `ss_${n}`, name: `East Bay plants like ${REF[n - 4]}`, eligibleCount: 2, reviewCount: 2 });
  return rest;
});
const batchBriefs: BriefSummary[] = [1, 2, 3].map((n) => ({
  id: `brf_${n}`,
  runId: `run_${n}`,
  query: REF[n - 1],
  orgName: REF[n - 1],
  facilityId: null,
  facilityName: null,
  city: ["Reno", "Newark", "Fairfield"][n - 1],
  state: n === 1 ? "NV" : "CA",
  territoryStatus: "outside",
  status: "ready",
  provenance: "fixture",
  asOf: "2026-11-18",
  headline: "",
  updatedAt: "2026-11-18T17:00:00Z",
}));

let providers: ProviderStatus = MISSING;
let savedSearch: SavedSearchView = search();
let launched = false;

function workspace(): WorkspaceView {
  return {
    providers,
    batch: launched ? launchedBatch : { id: "batch_1", name: "First research batch", status: "defined", launchedAt: null, finishedAt: null, runs: [] },
    counts: { facilities: 0, callableFacilities: 0, campaigns: 0, openFollowUps: 0, dueFollowUps: 0, callAttempts: 0 },
    freshWorkspace: !launched,
  };
}

function answer(p: string): unknown {
  if (p === "/api/settings/providers") return providers;
  if (p === "/api/workspace") return workspace();
  if (p === "/api/batch") return workspace().batch;
  if (p.startsWith("/api/searches/")) return savedSearch.id === p.split("/")[3] ? savedSearch : undefined;
  if (p === "/api/briefs/brf_1") return brief;
  if (p === "/api/searches") return launched ? batchSearches : [];
  if (p === "/api/briefs") return launched ? batchBriefs : [];
  if (p === "/api/campaigns") return [];
  return undefined;
}

/* ---------------- browser bundle + server ---------------- */

const ENTRY = `
import { createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import RootLayout from "@/app/layout";
import { SavedSearchView } from "@/components/research/SavedSearchView";
import { BriefView } from "@/components/research/BriefView";
import { ResearchHome } from "@/components/research/ResearchHome";
import { ProvidersPanel } from "@/components/settings/ProvidersPanel";

function Page() {
  const p = window.location.pathname;
  if (p.startsWith("/research/searches/")) return h(SavedSearchView, { id: p.split("/")[3] });
  if (p.startsWith("/research/briefs/")) return h(BriefView, { id: p.split("/")[3] });
  if (p.startsWith("/facilities/")) return h("main", { className: "app-main" }, h("h1", null, "Facility (test page)"));
  if (p === "/settings") return h("main", { className: "app-main" }, h("h1", null, "Settings"), h(ProvidersPanel));
  return h(ResearchHome);
}
// RootLayout returns <html><body>…</body></html>; mount the body's children (skip link, real header, #main) so
// first-screen measurements include the app header.
const html = RootLayout({ children: h(Page) });
const body = html.props.children;
createRoot(document.getElementById("root")).render(h(Fragment, null, body.props.children));
`;

const shims: Plugin = {
  name: "layout-shims",
  setup(b) {
    b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-navigation.ts") }));
    b.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-link.tsx") }));
    b.onResolve({ filter: /^@fontsource/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "", loader: "css" }));
  },
};

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/__t/app.css"></head><body><div id="root"></div><script src="/__t/app.js"></script></body></html>`;

let browser: Browser | null = null;
let server: http.Server | null = null;
let base = "";

describe.skipIf(!chrome)("Research and East Bay Matches in a real browser", () => {
  beforeAll(async () => {
    const out = await build({
      stdin: { contents: ENTRY, resolveDir: ROOT, loader: "tsx", sourcefile: "layout-entry.tsx" },
      bundle: true,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      write: false,
      outdir: path.join(ROOT, ".layout-test"), // virtual; write:false keeps everything in memory
      loader: { ".module.css": "local-css", ".css": "css" },
      define: { "process.env.NODE_ENV": '"development"' },
      plugins: [shims],
      tsconfig: path.join(ROOT, "tsconfig.json"),
      logLevel: "silent",
    });
    const js = out.outputFiles.find((f) => f.path.endsWith(".js"))!.text;
    const css = out.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      const send = (code: number, type: string, body: string) => {
        res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
        res.end(body);
      };
      if (u.pathname === "/__t/app.js") return send(200, "text/javascript; charset=utf-8", js);
      if (u.pathname === "/__t/app.css") return send(200, "text/css; charset=utf-8", css);
      if (!u.pathname.startsWith("/api/")) return send(200, "text/html; charset=utf-8", PAGE);
      const a = answer(u.pathname);
      if (a === undefined) return send(404, "application/json", JSON.stringify({ error: "Not found" }));
      send(200, "application/json", JSON.stringify(a));
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ executablePath: chrome!, headless: true });
  }, 120000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  });

  async function open(p: string, width: number, height?: number): Promise<Page> {
    const phone = width < 600;
    const ctx = await browser!.newContext({ viewport: { width, height: height ?? (phone ? 844 : 800) }, isMobile: phone, hasTouch: phone });
    const page = await ctx.newPage();
    await page.goto(base + p);
    return page;
  }
  const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  /** Optional screenshots for a visual check: UI_SHOTS_DIR=<dir> npx vitest run tests/ui-research-layout.test.ts */
  const shot = async (page: Page, name: string) => {
    if (process.env.UI_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.UI_SHOTS_DIR, `${name}.png`), fullPage: false });
  };
  const rowOf = (page: Page, checkboxName: RegExp) => page.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: checkboxName }) });

  it("desktop: each match reads facility → why it fits → route; Details holds the address and sources", async () => {
    providers = status({});
    savedSearch = search();
    const page = await open("/research/searches/ss_1", 1280);
    const row = rowOf(page, /^Select Estuary Kitting Co\. \(Fixture\) 1/);
    await row.waitFor();
    const boxes = await Promise.all(["facility", "why", "route"].map((f) => row.locator(`[data-field="${f}"]`).first().boundingBox()));
    expect(boxes.every(Boolean)).toBe(true);
    expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x);
    expect(boxes[1]!.x).toBeLessThan(boxes[2]!.x);
    expect(await row.locator('[data-field="ask-for"]').innerText()).toMatch(/^Ask for: Operations manager/);
    // Sources and the opener are behind Details (collapsed), then reachable.
    expect(await row.locator('[data-field="address"]').isVisible()).toBe(false);
    const details = row.getByRole("button", { name: /^Details/ });
    expect(await details.getAttribute("aria-expanded")).toBe("false");
    await details.click();
    expect(await details.getAttribute("aria-expanded")).toBe("true");
    const addrLink = row.locator('[data-field="address"] a[target="_blank"]');
    const whatLink = row.locator('[data-field="what-happens"] a[target="_blank"]');
    expect(await addrLink.getAttribute("href")).toContain("/locations/alameda-point");
    expect(await whatLink.getAttribute("href")).toContain("/services/kitting");
    expect(await addrLink.innerText()).toMatch(/· Retrieved Nov 18, 2026/);
    expect(await addrLink.getAttribute("title")).toContain("“Our Alameda facility: 2100 Clement Avenue, Building 22”");
    expect(await row.locator('[data-field="opening-question"]').innerText()).toMatch(/mostly by hand\?”$/);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, "search-1280");

    // Selecting keeps the existing behavior: the selection bar with Add to campaign, saying what it will add.
    await page.getByRole("checkbox", { name: /^Select Estuary Kitting Co\. \(Fixture\) 1/ }).check();
    expect(await page.getByRole("button", { name: /Add to campaign/ }).first().isVisible()).toBe(true);
    expect(await page.locator('[data-field="will-add"]').innerText()).toMatch(/^Add to campaign adds 1 facility: Estuary Kitting Co\. \(Fixture\) 1/);
    await page.context().close();
  });

  it("phone 390: rows are three short lines with no horizontal scroll; source links stay on screen", async () => {
    providers = status({});
    // The first row carries evidence rows from two long-domain pages, so the grouped evidence list is exercised too.
    const evidence = [
      { id: "ev_1", field: "work_step", claim: "Kitting", value: null, status: "published" as const, quote: "We kit, case pack and palletize snack assortments", observedAt: "2026-11-18", retrievedAt: null, provenance: "fixture" as const, source: source({ id: "src_2", url: `https://${LONG_DOMAIN}/services/kitting-case-packing-palletizing` }) },
      { id: "ev_2", field: "address", claim: "Street address", value: "2100 Clement Avenue", status: "published" as const, quote: "Our Alameda facility: 2100 Clement Avenue, Building 22", observedAt: "2026-11-18", retrievedAt: null, provenance: "fixture" as const, source: source() },
    ];
    savedSearch = search({ results: [result(1, { evidence }), result(2)] });
    const page = await open("/research/searches/ss_1", 390);
    await page.getByRole("checkbox", { name: /^Select Estuary Kitting Co\. \(Fixture\) 2/ }).waitFor();
    expect(await noHorizontalScroll(page)).toBe(true);
    const row = page.getByRole("listitem").first();
    const ys = await Promise.all(["facility", "why", "route"].map(async (f) => (await row.locator(`[data-field="${f}"]`).first().boundingBox())!.y));
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(ys[1]).toBeLessThan(ys[2]);
    // Details closes the route line, as in the DOM / keyboard order (not beside the name above it).
    const detailsBox = (await row.getByRole("button", { name: /^Details/ }).boundingBox())!;
    expect(detailsBox.y).toBeGreaterThanOrEqual(ys[2] - 1);
    expect(detailsBox.x + detailsBox.width).toBeLessThanOrEqual(390);
    await row.getByRole("button", { name: /^Details/ }).click();
    // The match's evidence is one more disclosure inside Details.
    const evidenceSummary = row.locator('[data-field="evidence"] > summary');
    expect(await evidenceSummary.innerText()).toMatch(/^Evidence \(2 sources\)/);
    await evidenceSummary.click();
    expect(await row.locator('[data-field="evidence"]').evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
    let checked = 0;
    for (const link of await row.locator('a[target="_blank"]').all()) {
      if (!(await link.isVisible())) continue; // e.g. the original rows under the nested, closed "Every evidence row"
      const b = (await link.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(390);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(4);
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.getByRole("checkbox", { name: /^Select Estuary Kitting Co\. \(Fixture\) 2/ }).check();
    expect(await page.getByRole("button", { name: /Add to campaign/ }).first().isVisible()).toBe(true);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, "search-390");
    await page.context().close();
  });

  for (const [w, h] of [
    [390, 844],
    [855, 643],
    [1440, 900],
  ] as const) {
    it(`snack fixture at ${w}×${h}: the first eligible facility is visible without scrolling`, async () => {
      providers = status({});
      savedSearch = snack();
      const page = await open("/research/searches/ss_snack", w, h);
      const first = page.getByRole("link", { name: "Firebrand Artisan Breads (Fixture) — Alameda Point" }).first();
      await first.waitFor();
      // It is the first facility link on the page (eligible rows come before Needs review).
      const firstHref = await page.locator('main a[href*="/facilities/"]').first().getAttribute("href");
      expect(firstHref).toContain("/facilities/fac_firebrand");
      const box = (await first.boundingBox())!;
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `first eligible facility bottom at ${w}×${h}`).toBeLessThanOrEqual(h);
      // The 13 brief facts are folded into Match criteria (closed), not printed above the results.
      expect(await page.getByText("Brief fact 1:", { exact: false }).isVisible()).toBe(false);
      expect(await page.locator("summary", { hasText: "Match criteria" }).isVisible()).toBe(true);
      expect(await page.getByText("3 eligible · 2 need review").first().isVisible()).toBe(true);
      expect(await noHorizontalScroll(page)).toBe(true);
      await shot(page, `snack-${w}x${h}`);
      await page.context().close();
    });
  }

  it("no whole-row click: clicking the reason stays on the list; the name opens the record with ?from=", async () => {
    providers = status({});
    savedSearch = snack();
    const page = await open("/research/searches/ss_snack", 1280);
    const row = rowOf(page, /^Select Firebrand Artisan Breads/);
    await row.waitFor();
    await row.locator('[data-field="why"]').click();
    expect(new URL(page.url()).pathname).toBe("/research/searches/ss_snack");
    expect(await row.getByRole("checkbox").isChecked()).toBe(false);
    await row.getByRole("link", { name: "Firebrand Artisan Breads (Fixture) — Alameda Point" }).click();
    await page.waitForURL(/\/facilities\/fac_firebrand\?from=search%3Ass_snack$/);
    await page.context().close();
  });

  it("hidden selection: the bar counts selected rows the filters hide; Show them lists them", async () => {
    providers = status({});
    savedSearch = snack();
    const page = await open("/research/searches/ss_snack", 855, 643);
    await page.getByRole("checkbox", { name: /^Select Bayline Snack Works/ }).check();
    await page.getByRole("searchbox", { name: "Filter matches" }).fill("firebrand");
    const bar = page.getByRole("region", { name: "Selection" });
    await bar.getByText("1 selected row hidden by filters").waitFor();
    expect(await bar.innerText()).toMatch(/Add to campaign adds 1 facility: Bayline Snack Works \(Fixture\) — Oakland site \(1 hidden by filters\)/);
    expect(await page.getByRole("checkbox", { name: /^Select Bayline Snack Works/ }).count()).toBe(0);
    await bar.getByRole("button", { name: "Show them" }).click();
    const row = rowOf(page, /^Select Bayline Snack Works/);
    await row.waitFor();
    expect(await row.innerText()).toContain("Selected · outside these filters");
    // Review selection lists the actual selection before adding.
    await bar.getByRole("button", { name: "Review selection" }).click();
    expect(await page.getByRole("list", { name: "Selected facilities" }).innerText()).toContain("Bayline Snack Works (Fixture) — Oakland site");
    await page.context().close();
  });

  it("the sticky selection bar never covers the last row or a focused checkbox", async () => {
    providers = status({});
    savedSearch = snack();
    for (const [w, h] of [
      [390, 844],
      [855, 643],
    ] as const) {
      const page = await open("/research/searches/ss_snack", w, h);
      await page.getByRole("checkbox", { name: /^Select Firebrand Artisan Breads/ }).check();
      const bar = page.getByRole("region", { name: "Selection" });
      await bar.waitFor();
      // Space reserved: the page's scroll padding equals the bar's height.
      const pad = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom || "0"));
      const barBox = (await bar.boundingBox())!;
      expect(pad).toBeGreaterThanOrEqual(barBox.height);
      // At the end of the page the last row sits fully above the bar.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const lastRow = page.locator("main li").last();
      const lastBox = (await lastRow.boundingBox())!;
      const barAtEnd = (await bar.boundingBox())!;
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(barAtEnd.y + 1);
      // Keyboard focus on the last eligible checkbox is scrolled clear of the bar.
      await page.evaluate(() => window.scrollTo(0, 0));
      const lastBox2 = page.getByRole("checkbox", { name: /^Select Bayline Snack Works/ });
      await lastBox2.focus();
      const fb = (await lastBox2.boundingBox())!;
      const bb = (await bar.boundingBox())!;
      expect(fb.y + fb.height).toBeLessThanOrEqual(bb.y + 1);
      await page.context().close();
    }
  });

  it("all held for review: a first-screen message with a jump to the review group", async () => {
    providers = status({});
    const all = snack();
    savedSearch = { ...all, eligibleCount: 0, reviewCount: 2, results: all.results.filter((r) => r.reviewStatus === "needs_review") };
    const page = await open("/research/searches/ss_snack", 390);
    const msg = page.getByText("No eligible matches yet — 2 need review");
    await msg.waitFor();
    expect((await msg.boundingBox())!.y).toBeLessThan(844);
    expect(await page.locator("main").innerText()).not.toMatch(/\b0 matches\b/);
    await page.getByRole("link", { name: "Review them" }).click();
    expect(await page.getByRole("heading", { name: "Needs review (2)" }).isVisible()).toBe(true);
    await page.context().close();
  });

  it("a failed search with nothing saved never reads 0 matches; a pending one shows the setup line", async () => {
    providers = MISSING;
    savedSearch = search({ status: "failed", resultCount: 0, results: [] });
    let page = await open("/research/searches/ss_1", 390);
    await page.getByRole("heading", { level: 1, name: /East Bay plants like World Pantry/ }).waitFor();
    await page.getByText("No results yet").waitFor();
    expect(await page.locator("main").innerText()).not.toMatch(/\b0 match/);
    await page.context().close();

    savedSearch = search({ status: "partial", resultCount: 0, results: [] });
    page = await open("/research/searches/ss_1", 390);
    const line = page.getByRole("link", { name: "Live research: Setup needed — Add ANTHROPIC_API_KEY to .env.local, then restart the app" });
    await line.waitFor();
    expect(await line.getAttribute("href")).toBe("/settings");
    expect(await page.locator("main").innerText()).not.toMatch(/\b0 match/);
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.context().close();
  });

  it("Research tab: one actionable setup line linking to Settings, no Brave wording", async () => {
    providers = MISSING;
    launched = false;
    const page = await open("/research", 390);
    const line = page.getByRole("link", { name: /^Live research: Setup needed — Add ANTHROPIC_API_KEY to \.env\.local, then restart the app$/ });
    await line.waitFor();
    expect(await line.getAttribute("href")).toBe("/settings");
    expect(await page.locator("body").innerText()).not.toMatch(/brave/i);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, "research-390");
    await page.context().close();
  });

  it("Research tab: tinted Reference companies first with Open brief / View N matches, history below and collapsed", async () => {
    providers = status({});
    launched = true;
    try {
      for (const [w, h] of [
        [390, 844],
        [855, 643],
        [1440, 900],
      ] as const) {
        const page = await open("/research", w, h);
        const heading = page.getByRole("heading", { name: "Reference companies" });
        await heading.waitFor();
        const view = page.getByRole("link", { name: /^View 2 matches/ }).first();
        await view.waitFor();
        expect(await page.getByRole("link", { name: /^Open brief/ }).count()).toBe(3);
        expect((await heading.boundingBox())!.y).toBeLessThan(h);
        expect((await view.boundingBox())!.y).toBeLessThan(h);
        expect(await page.getByText("2 eligible · 2 need review").first().isVisible()).toBe(true);
        // Tinted section: the reference background token, not the page or a white surface.
        const bg = await page.locator('section[aria-labelledby="ref-h"]').evaluate((el) => getComputedStyle(el).backgroundColor);
        expect(bg).toBe("rgb(255, 243, 232)");
        // Reading order: reference section → tools → history.
        const ys = await Promise.all(
          [page.getByRole("heading", { name: "Reference companies" }), page.getByRole("heading", { name: "Find similar plants" }), page.getByRole("heading", { name: "Research history" })].map(
            async (l) => (await l.boundingBox())!.y,
          ),
        );
        expect(ys[0]).toBeLessThan(ys[1]);
        expect(ys[1]).toBeLessThan(ys[2]);
        // History is compact once the batch has run, and opens on demand.
        const saved = page.locator("summary", { hasText: "Saved searches (3)" });
        expect(await saved.isVisible()).toBe(true);
        expect(await page.locator("#history-searches").evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
        expect(await noHorizontalScroll(page)).toBe(true);
        await shot(page, `research-launched-${w}x${h}`);
        await page.context().close();
      }
    } finally {
      launched = false;
    }
  });

  it("Settings: setup error with its date, the model, Apollo optional — at 390 px without horizontal scroll", async () => {
    providers = SEARCH_OFF;
    const page = await open("/settings", 390);
    const research = page.locator('[data-provider="research"]');
    await research.waitFor();
    const t = (await research.innerText()).replace(/\s+/g, " ");
    expect(t).toContain("Live research");
    expect(t).toContain("Claude web search · claude-opus-5-5");
    expect(t).toContain("Setup needed");
    expect(t).toContain("Web search is turned off for this Anthropic organization — an admin can enable it in the Claude Console (Settings → Capabilities) · Nov 17");
    expect(t).toContain("ANTHROPIC_MODEL in .env.local overrides it");
    const apollo = (await page.locator('[data-provider="apollo"]').innerText()).replace(/\s+/g, " ");
    expect(apollo).toContain("Contact lookup (optional)");
    expect(apollo).toContain("Apollo — add APOLLO_API_KEY");
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, "settings-390");
    await page.context().close();
  });

  it("brief: the site line and the address carry a clickable source with its date; no horizontal scroll at 390", async () => {
    providers = status({});
    const page = await open("/research/briefs/brf_1", 390);
    // The site block is the brief's call-prep panel (UI-2), formerly the "At this address" section.
    const site = page.locator('#call-prep, section[aria-labelledby="sec-site"]').first();
    await site.waitFor();
    const links = site.locator('a[target="_blank"]');
    expect(await links.count()).toBeGreaterThanOrEqual(2);
    const hrefs = await links.evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    expect(hrefs.some((h) => h.endsWith("/contact"))).toBe(true);
    expect(await links.first().innerText()).toMatch(/Nov 18/);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, "brief-390");
    await page.context().close();
  });
});
