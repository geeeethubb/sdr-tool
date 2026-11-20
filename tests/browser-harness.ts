/**
 * Test helper (not a test): run real client pages in headless Chrome without Next.
 *
 * esbuild bundles the root layout plus the page components for the browser (next/navigation and next/link swapped
 * for the shims in tests/shims, the Inter font stubbed out), with globals.css and the CSS modules compiled the way
 * the app ships them. A throwaway local HTTP server serves the bundle at any app path and answers /api/* from the
 * test's own handler, so nothing touches ./data or a dev server. Returns null when no Chrome/Edge is installed
 * (set CHROME_PATH to point at one).
 */
import { build, type Plugin } from "esbuild";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";

const ROOT = path.resolve(__dirname, "..");

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

export function findChrome(): string | null {
  return process.env.CHROME_PATH || BROWSERS.find((p) => fs.existsSync(p)) || null;
}

/** Answer an /api request: return a JSON-able value (200), `{ status, json }`, or undefined for 404. */
export type ApiHandler = (req: { method: string; path: string; search: URLSearchParams; body: unknown }) => unknown;

export interface Harness {
  url: string;
  browser: Browser;
  /** Every /api call the pages made, in order. */
  calls: { method: string; path: string }[];
  close: () => Promise<void>;
}

const ENTRY = `
import { createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import RootLayout from "@/app/layout";
import CallsPage from "@/app/calls/page";
import { CampaignDetail } from "@/components/campaigns/CampaignDetail";
import { CampaignList } from "@/components/campaigns/CampaignList";
import { HandoffList } from "@/components/handoff/HandoffList";
import { HandoffEditor } from "@/components/handoff/HandoffEditor";
import { PilotMetrics } from "@/components/calls/PilotMetrics";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { SavedSearchView } from "@/components/research/SavedSearchView";

// The same components the app routes render (src/app/<route>/page.tsx), chosen by path.
function Page() {
  const p = window.location.pathname;
  if (p.startsWith("/research/searches/")) return h(SavedSearchView, { id: decodeURIComponent(p.split("/")[3]) });
  // A facility record stand-in: the match-list return trip only needs a page to leave to and come back from.
  if (p.startsWith("/facilities/")) return h("main", { className: "app-main" }, h("h1", null, "Facility (test page)"));
  if (p.startsWith("/campaigns/")) return h("main", { className: "app-main" }, h(CampaignDetail, { campaignId: p.split("/")[2] }));
  if (p === "/campaigns") return h(CampaignList);
  if (p.startsWith("/handoffs/")) return h(HandoffEditor, { handoffId: decodeURIComponent(p.split("/")[2]) });
  if (p === "/handoffs") return h(HandoffList);
  if (p === "/metrics") return h(PilotMetrics);
  if (p === "/settings") return h(SettingsScreen);
  return h(CallsPage);
}

// RootLayout returns <html><body>…</body></html>; mount the body's children (skip link, header, #main).
const html = RootLayout({ children: h(Page) });
const body = html.props.children;
createRoot(document.getElementById("root")).render(h(Fragment, null, body.props.children));
`;

const shims: Plugin = {
  name: "harness-shims",
  setup(b) {
    b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-navigation.ts") }));
    b.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(ROOT, "tests", "shims", "next-link.tsx") }));
    b.onResolve({ filter: /^@fontsource/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "", loader: "css" }));
  },
};

let bundled: Promise<{ js: string; css: string }> | null = null;

function bundle(): Promise<{ js: string; css: string }> {
  bundled ??= build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: "tsx", sourcefile: "browser-entry.tsx" },
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    write: false,
    outdir: path.join(ROOT, ".browser-harness"), // virtual; write:false keeps everything in memory
    loader: { ".module.css": "local-css", ".css": "css" },
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [shims],
    tsconfig: path.join(ROOT, "tsconfig.json"),
    logLevel: "silent",
  }).then((r) => {
    const js = r.outputFiles.find((f) => f.path.endsWith(".js"))?.text;
    const css = r.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
    if (!js) throw new Error("esbuild produced no JavaScript for the browser harness");
    return { js, css };
  });
  return bundled;
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/__harness/app.css"></head><body><div id="root"></div><script src="/__harness/app.js"></script></body></html>`;

export async function startHarness(api: ApiHandler): Promise<Harness | null> {
  const executablePath = findChrome();
  if (!executablePath) return null;
  const { js, css } = await bundle();
  const calls: Harness["calls"] = [];

  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(body);
    };
    if (u.pathname === "/__harness/app.js") return send(200, "text/javascript; charset=utf-8", js);
    if (u.pathname === "/__harness/app.css") return send(200, "text/css; charset=utf-8", css);
    if (!u.pathname.startsWith("/api/")) return send(200, "text/html; charset=utf-8", PAGE);
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      calls.push({ method: req.method ?? "GET", path: u.pathname });
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      const out = api({ method: req.method ?? "GET", path: u.pathname, search: u.searchParams, body });
      if (out === undefined) return send(404, "application/json", JSON.stringify({ error: "Not found" }));
      const shaped = out && typeof out === "object" && "status" in out && "json" in out ? (out as { status: number; json: unknown }) : { status: 200, json: out };
      send(shaped.status, "application/json", JSON.stringify(shaped.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const browser = await chromium.launch({ executablePath, headless: true });
  return {
    url: `http://127.0.0.1:${port}`,
    browser,
    calls,
    close: async () => {
      await browser.close().catch(() => {});
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
