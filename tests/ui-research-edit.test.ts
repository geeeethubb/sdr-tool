/**
 * "Edit this search" (docs/pilot/IMPLEMENTATION_PLAN.md decision 8, UR2, B10 /research?edit=<searchId>#find-similar).
 *
 * Pure part: the prefill (the server's editDraft, else the same fields from the search), the read-only territory note,
 * and the POST /api/discover body (editedFromSearchId and the edited name).
 *
 * Browser part (real Chrome, canned API answers, TEST DATA only; no app server, no ./data, no network; skipped when no
 * Chrome/Edge is installed): following the zero-result search's "Edit this search" link opens the Research form with
 * the query, the reference brief and an editable name prefilled and the territory read-only with its note; nothing but
 * GETs is sent before submit; submit posts once with editedFromSearchId and opens the NEW search; the original search
 * is still listed afterwards. Invented names only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build, type Plugin } from "esbuild";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { BatchView, BriefSummary, ProviderStatus, RunDetail, SavedSearchSummary, SavedSearchView, WorkspaceView } from "../src/lib/api-types";
import { discoverBody, editDraftOf, editTerritoryNote } from "../src/components/research/ResearchTools";
import { findChrome } from "./browser-harness";
import { REMOVED, search, zeroSearch } from "./ui-research-matches-fixtures";

const ROOT = path.resolve(__dirname, "..");
const chrome = findChrome();

describe("Edit this search: prefill, territory note and request body", () => {
  it("uses the server's editDraft; null (a saved public-records list) means there is nothing to edit", () => {
    const zero = zeroSearch();
    expect(editDraftOf(zero)).toEqual(zero.editDraft);
    expect(editDraftOf(zeroSearch({ inputKind: "saved_records", editDraft: null }))).toBeNull();
  });

  it("an older payload without editDraft derives the same fields: run query, else the stored query without its brief tail", () => {
    const { editDraft: _omit, ...legacy } = zeroSearch();
    const fromQuery = editDraftOf({ ...legacy, queryText: "Fulfillment centers kitting variety packs · from brief: kitting, cartons", territory: null } as SavedSearchView);
    expect(fromQuery).toMatchObject({
      query: "Fulfillment centers kitting variety packs",
      kind: "reference_brief",
      referenceBriefId: "brf_2",
      name: "Harbor fulfillment plants (Fixture)",
      territoryName: "East Bay waterfront",
    });
    // The run's own input wins over the stored query text.
    const run = { ...search().run, input: { query: "Snack makers packing bags", kind: "plain" } };
    expect(editDraftOf({ ...legacy, run } as unknown as SavedSearchView)).toMatchObject({ query: "Snack makers packing bags", kind: "plain" });
    expect(editDraftOf({ ...legacy, inputKind: "saved_records" } as SavedSearchView)).toBeNull();
  });

  it("notes when the active territory differs from the search's; silent when they match or either is unknown", () => {
    const draft = { territoryId: "terr_harbor", territoryName: "Harbor District" };
    expect(editTerritoryNote(draft, { id: "terr_north", name: "North Shore" })).toBe("This search used Harbor District; a new run searches North Shore.");
    expect(editTerritoryNote(draft, { id: "terr_harbor", name: "Harbor District" })).toBeNull();
    expect(editTerritoryNote(draft, null)).toBeNull();
    expect(editTerritoryNote({ territoryId: null, territoryName: "Harbor District" }, { id: "terr_north", name: "North Shore" })).toBe(
      "This search used Harbor District; a new run searches North Shore.",
    );
  });

  it("the request revises the search: a new run with editedFromSearchId and the edited name", () => {
    expect(
      discoverBody({ query: " Fulfillment centers kitting variety packs ", referenceBriefId: "brf_2", referenceTitle: "Pantry Partners (Fixture)", territoryName: null, name: " Harbor fulfillment v2 ", editedFromSearchId: "ss_zero" }),
    ).toEqual({ query: "Fulfillment centers kitting variety packs", kind: "reference_brief", referenceBriefId: "brf_2", name: "Harbor fulfillment v2", editedFromSearchId: "ss_zero" });
    // A plain new search (not an edit) carries neither.
    expect(discoverBody({ query: "snack makers", referenceBriefId: null, referenceTitle: null, territoryName: null })).toEqual({ query: "snack makers", kind: "plain" });
    // Reference only, no text: named after the territory, never a literal.
    expect(discoverBody({ query: "", referenceBriefId: "brf_2", referenceTitle: "Pantry Partners (Fixture)", territoryName: "North Shore" }).query).toBe(
      "North Shore facilities comparable to Pantry Partners (Fixture)",
    );
  });
});

/* ---------------- browser: canned API answers (fixture data) ---------------- */

const ACTIVE = { id: "terr_north", name: "North Shore", zoneCount: 3 };
const providers: ProviderStatus = {
  search: { provider: "claude", configured: true, label: "Claude web search", model: "claude-opus-5-5", lastSetupError: null },
  apollo: { configured: false, missing: "APOLLO_API_KEY" },
  geocoder: { provider: "none", configured: false },
  sdrName: "Rep (Fixture)",
  callbackNumber: null,
} as ProviderStatus;
const batch: BatchView = { id: "batch_1", name: "First research batch", status: "defined", launchedAt: null, finishedAt: null, runs: [] };
const briefs: BriefSummary[] = [
  {
    id: "brf_2",
    runId: null,
    query: "Pantry Partners (Fixture)",
    orgName: "Pantry Partners (Fixture)",
    facilityId: null,
    facilityName: null,
    city: "Fairfield",
    state: "CA",
    territoryStatus: "outside",
    status: "ready",
    provenance: "fixture",
    asOf: "2026-11-18",
    headline: "",
    updatedAt: "2026-11-18T17:00:00Z",
  },
];
const ORIGINAL = zeroSearch();
const NEW_SEARCH: SavedSearchView = { ...zeroSearch({ id: "ss_new", name: "Harbor fulfillment v2 (Fixture)", results: [REMOVED], editedFromSearchId: "ss_zero", editedFromName: ORIGINAL.name }) };
const summaryOf = (v: SavedSearchView): SavedSearchSummary => {
  const { criteria: _c, territory: _t, run: _r, results: _x, criteriaDropped: _d, editDraft: _e, ...rest } = v;
  return rest;
};

let posted: { path: string; body: unknown }[] = [];
let created = false;

function answer(method: string, p: string, body: unknown): unknown {
  if (method !== "GET") {
    posted.push({ path: p, body });
    if (p === "/api/discover") {
      created = true;
      return { status: 202, json: { runId: "run_new", status: "queued" } };
    }
    return undefined;
  }
  if (p === "/api/workspace") return { providers, batch, counts: { facilities: 0, callableFacilities: 0, campaigns: 0, openFollowUps: 0, dueFollowUps: 0, callAttempts: 0 }, freshWorkspace: true, territory: ACTIVE } satisfies WorkspaceView;
  if (p === "/api/settings/providers") return providers;
  if (p === "/api/batch") return batch;
  if (p === "/api/briefs") return briefs;
  if (p === "/api/searches") return created ? [summaryOf(NEW_SEARCH), summaryOf(ORIGINAL)] : [summaryOf(ORIGINAL)];
  if (p === "/api/searches/ss_zero") return ORIGINAL;
  if (p === "/api/searches/ss_new") return NEW_SEARCH;
  if (p === "/api/runs/run_new") {
    return { id: "run_new", status: "succeeded", savedSearchId: "ss_new", outputBriefId: null, statusReason: null, lastError: null, canRetry: false, attempts: [], sources: [] } as unknown as RunDetail;
  }
  if (p === "/api/campaigns") return [];
  return undefined;
}

const ENTRY = `
import { createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { usePathname } from "next/navigation";
import RootLayout from "@/app/layout";
import { SavedSearchView } from "@/components/research/SavedSearchView";
import { ResearchHome } from "@/components/research/ResearchHome";

function Page() {
  // Re-render on client navigation (router.push in the shim is history.pushState).
  const p = usePathname();
  if (p.startsWith("/research/searches/")) return h(SavedSearchView, { key: p, id: p.split("/")[3] });
  return h(ResearchHome);
}
const html = RootLayout({ children: h(Page) });
const body = html.props.children;
createRoot(document.getElementById("root")).render(h(Fragment, null, body.props.children));
`;

const shims: Plugin = {
  name: "edit-shims",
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

describe.skipIf(!chrome)("Edit this search in a real browser", () => {
  beforeAll(async () => {
    const out = await build({
      stdin: { contents: ENTRY, resolveDir: ROOT, loader: "tsx", sourcefile: "edit-entry.tsx" },
      bundle: true,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      write: false,
      outdir: path.join(ROOT, ".edit-test"), // virtual; write:false keeps everything in memory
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
      const send = (code: number, type: string, payload: string) => {
        res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
        res.end(payload);
      };
      if (u.pathname === "/__t/app.js") return send(200, "text/javascript; charset=utf-8", js);
      if (u.pathname === "/__t/app.css") return send(200, "text/css; charset=utf-8", css);
      if (!u.pathname.startsWith("/api/")) return send(200, "text/html; charset=utf-8", PAGE);
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        let parsed: unknown = null;
        try {
          parsed = raw ? JSON.parse(raw) : null;
        } catch {
          parsed = raw;
        }
        const a = answer(req.method ?? "GET", u.pathname, parsed);
        if (a === undefined) return send(404, "application/json", JSON.stringify({ error: "Not found" }));
        const shaped = a && typeof a === "object" && "status" in a && "json" in a ? (a as { status: number; json: unknown }) : { status: 200, json: a };
        send(shaped.status, "application/json", JSON.stringify(shaped.json));
      });
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ executablePath: chrome!, headless: true });
  }, 120000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  });

  async function open(p: string, width = 1366, height = 768): Promise<Page> {
    const ctx = await browser!.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    await page.goto(base + p);
    return page;
  }

  it("the zero-result search's Edit this search opens the form prefilled (GET only); submit runs a new search once and keeps the original", async () => {
    posted = [];
    created = false;
    const writes: string[] = [];
    let page = await open("/research/searches/ss_zero");
    page.on("request", (r) => {
      if (r.url().includes("/api/") && r.method() !== "GET") writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });
    const link = page.locator('[data-field="edit-search"]');
    await link.waitFor();
    expect(await link.getAttribute("href")).toBe("/research?edit=ss_zero#find-similar");
    // In the first view of the zero-result page.
    expect((await link.boundingBox())!.y).toBeLessThan(768);
    await link.click();
    await page.waitForURL(/\/research\?edit=ss_zero#find-similar$/);

    const form = page.locator("#find-similar");
    await form.getByRole("heading", { name: "Edit this search" }).waitFor();
    await expect.poll(() => form.getByLabel("What to find").inputValue()).toBe("Fulfillment centers kitting variety packs");
    expect(await form.getByLabel("Reference brief").inputValue()).toBe("brf_2");
    const name = form.getByLabel("Search name");
    expect(await name.inputValue()).toBe("Harbor fulfillment plants (Fixture)");
    expect(await name.isEditable()).toBe(true);
    // The territory is read-only (the search's own), with a note that a new run searches the active one.
    const territory = form.locator('[data-field="edit-territory"]');
    expect(await territory.innerText()).toMatch(/Territory\s*Harbor District\s*This search used Harbor District; a new run searches North Shore\./);
    expect(await territory.locator("input, select, textarea").count()).toBe(0);
    expect(await form.locator('[data-field="edit-run-note"]').innerText()).toContain("The original search and its results stay in history.");
    // The first field has focus (B10: the form's first input on load).
    await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("autocomplete"))).toBe("off");
    // Nothing but GETs so far.
    expect(writes).toEqual([]);
    expect(posted).toEqual([]);

    await name.fill("Harbor fulfillment v2 (Fixture)");
    await form.getByRole("button", { name: "Run edited search" }).click();
    await page.waitForURL(/\/research\/searches\/ss_new$/);
    await page.getByRole("heading", { level: 1, name: "Harbor fulfillment v2 (Fixture)" }).waitFor();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toEqual({
      path: "/api/discover",
      body: { query: "Fulfillment centers kitting variety packs", kind: "reference_brief", referenceBriefId: "brf_2", name: "Harbor fulfillment v2 (Fixture)", editedFromSearchId: "ss_zero" },
    });
    // The new search names its origin; the original is still listed in Research history.
    expect(await page.locator("main").innerText()).toContain(`Edited from ${ORIGINAL.name}`);
    await page.context().close();

    page = await open("/research");
    const original = page.locator('a[href="/research/searches/ss_zero"]');
    await original.first().waitFor({ state: "attached" });
    expect(await original.count()).toBeGreaterThanOrEqual(1);
    expect(await page.locator('a[href="/research/searches/ss_new"]').count()).toBeGreaterThanOrEqual(1);
    await page.context().close();
  });

  it("?reference=<briefId> preselects the reference; Cancel edit returns to a blank Find similar plants form", async () => {
    posted = [];
    let page = await open("/research?reference=brf_2#find-similar");
    const form = page.locator("#find-similar");
    await form.getByRole("heading", { name: "Find similar plants" }).waitFor();
    await expect.poll(() => form.getByLabel("Reference brief").inputValue()).toBe("brf_2");
    expect(await form.getByLabel("Search name").count()).toBe(0);
    await page.context().close();

    page = await open("/research?edit=ss_zero#find-similar");
    const edit = page.locator("#find-similar");
    await edit.getByRole("heading", { name: "Edit this search" }).waitFor();
    await edit.getByRole("button", { name: "Cancel edit" }).click();
    await edit.getByRole("heading", { name: "Find similar plants" }).waitFor();
    expect(await edit.getByLabel("What to find").inputValue()).toBe("");
    expect(new URL(page.url()).search).toBe("");
    expect(posted).toEqual([]);
    await page.context().close();
  });

  it("the header shortcuts scroll to the tools and focus their first field; both sit in the first view at 390×844", async () => {
    const page = await open("/research", 390, 844);
    const nav = page.getByRole("navigation", { name: "Start new research" });
    await nav.waitFor();
    for (const name of ["Find plants", "Research a company"]) {
      const b = (await nav.getByRole("link", { name }).boundingBox())!;
      expect(b.y + b.height).toBeLessThanOrEqual(844);
    }
    await nav.getByRole("link", { name: "Research a company" }).click();
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest("section")?.id)).toBe("research-company");
    await nav.getByRole("link", { name: "Find plants" }).click();
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest("section")?.id)).toBe("find-similar");
    await page.context().close();
  });
});
