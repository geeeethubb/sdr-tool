/**
 * CONFIG (docs/vercel/DESIGN.md §4): environment-aware setup text, the "Storage is temporary" notice, the CRM import
 * cap on Vercel, SDR_ALLOW_CLOCK_OVERRIDE ignored on Vercel, next.config tracing for libsql, and the deployment docs.
 * Every database is a temp file; no network; all secrets are obvious placeholders.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { openDb, storageMode } from "@/lib/db";

const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/db").DB }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));
vi.mock("@/lib/research/territory", () => ({
  getActiveTerritory: () => {
    throw new Error("no territory in this test");
  },
  applyTerritory: async () => null,
}));

import * as previewRoute from "@/app/api/import/preview/route";
import type { ImportPreview, ProviderStatus } from "@/lib/api-types";
import { SESSION_COOKIE, sessionKey, signSession } from "@/lib/auth/session";
import { providerErrorText } from "@/lib/batch/runs";
import { MAX_IMPORT_BYTES } from "@/lib/crm";
import {
  LOCAL_IMPORT_MAX_BYTES,
  TEMPORARY_STORAGE_NOTICE,
  VERCEL_ENV_SETTINGS,
  VERCEL_IMPORT_MAX_BYTES,
  addEnvAction as hostingAddEnvAction,
  applyStep,
  envPlace,
  fixThenRetryNote,
  geocoderAction,
  hostingFromEnv,
  hostingOf,
  importErrorText,
  importLeadText,
  importMaxBytes,
  importMaxRequestBytes,
  importSizeError,
  importTooLargeMessage,
  malformedKeyLabel,
  modelOverrideNote,
  rejectedKeyMessage,
  removeSearchOffAction,
  storageIsTemporary,
} from "@/lib/hosting";
import { allowedHostnames, guardRequest, requestNow } from "@/lib/http";
import { checkCronAuth } from "@/lib/batch/cron";
import { toProviderError } from "@/lib/research/claude";
import { MALFORMED_ANTHROPIC_KEY_LABEL, getProviderStatus } from "@/lib/research/providers";
import { addEnvAction, liveResearchState, providerRows, setupLine } from "@/components/research/liveResearch";
import { CRM_ROWS_TEXT, GUIDE_CHAPTERS, chapterControls, chapterLinks, chapterTexts, guideChaptersFor, guideText } from "@/components/workflow/guide";
import nextConfig from "../next.config";
import { tsxRenderer } from "./workflow-render-tsx";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const MB = 1024 * 1024;

/*
 * Next's own proxy body copy (next/dist/server/body-streams.js). Whenever src/proxy.ts runs on a request with a body,
 * next-server.js (runMiddleware) calls cloneBodyStream() for the proxy and finalize(), which swaps the copy in for the
 * request body the route handler then reads. The copy keeps at most experimental.proxyClientMaxBodySize bytes.
 */
const nodeRequire = createRequire(path.join(ROOT, "package.json"));
const { getCloneableBody } = nodeRequire("next/dist/server/body-streams") as {
  getCloneableBody: (readable: Readable, sizeLimit?: number) => { cloneBodyStream(): Readable; finalize(): Promise<void> };
};
/** Next's default proxied-body limit (10 MB): what the import route got before next.config.ts set its own. */
const NEXT_DEFAULT_PROXY_BODY_LIMIT = (nodeRequire("next/dist/server/config-shared") as { defaultConfig: { experimental: { proxyClientMaxBodySize: number } } })
  .defaultConfig.experimental.proxyClientMaxBodySize;
/** The limit Next applies for this config, normalised as next/dist/server/config.js does (a size string → bytes). */
function proxyBodyLimit(): number {
  const v = nextConfig.experimental?.proxyClientMaxBodySize;
  if (v === undefined) return NEXT_DEFAULT_PROXY_BODY_LIMIT;
  return typeof v === "string" ? (nodeRequire("next/dist/compiled/bytes") as { parse(s: string): number }).parse(v) : v;
}
const VERCEL_PAGE = "Vercel → Project → Settings → Environment Variables";
// Placeholders only (never real values).
const PLACEHOLDER_PASSWORD = "test-password-placeholder";
const PLACEHOLDER_TURSO_URL = "libsql://example-db-example-org.turso.io";

type Env = Record<string, string | undefined>;
const asEnv = (e: Env) => e as unknown as NodeJS.ProcessEnv;

afterEach(() => {
  vi.unstubAllEnvs();
});

/* ------------------------------------------------------------------ */
/* Environment-aware setup text                                        */
/* ------------------------------------------------------------------ */

describe("setup text follows where the app runs", () => {
  it("hostingFromEnv: VERCEL set → vercel, otherwise local; hostingOf reads only the literal \"vercel\"", () => {
    expect(hostingFromEnv({})).toBe("local");
    expect(hostingFromEnv({ VERCEL: "" })).toBe("local");
    expect(hostingFromEnv({ VERCEL: "1" })).toBe("vercel");
    expect(hostingOf(null)).toBe("local");
    expect(hostingOf({})).toBe("local");
    expect(hostingOf({ hosting: "local" })).toBe("local");
    expect(hostingOf({ hosting: "vercel" })).toBe("vercel");
  });

  it("local wording is byte-for-byte the text the app showed before", () => {
    expect(envPlace("local")).toBe(".env.local");
    expect(applyStep("local")).toBe("restart the app");
    expect(hostingAddEnvAction("ANTHROPIC_API_KEY")).toBe("Add ANTHROPIC_API_KEY to .env.local, then restart the app");
    expect(addEnvAction("APOLLO_API_KEY")).toBe("Add APOLLO_API_KEY to .env.local, then restart the app");
    expect(removeSearchOffAction()).toBe("Remove SEARCH_PROVIDER=none from .env.local, then restart the app");
    expect(geocoderAction()).toBe("Set GEOCODER=census in .env.local, then restart the app.");
    expect(modelOverrideNote("claude-opus-5-5")).toBe("Model in use: claude-opus-5-5. ANTHROPIC_MODEL in .env.local overrides it.");
    expect(fixThenRetryNote()).toBe("Fix this, restart the app, then retry from Research.");
    expect(rejectedKeyMessage()).toBe("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local");
    expect(MALFORMED_ANTHROPIC_KEY_LABEL).toBe(
      "ANTHROPIC_API_KEY contains spaces, line breaks or non-ASCII characters — paste the key on one line in .env.local",
    );
    expect(malformedKeyLabel("local")).toBe(MALFORMED_ANTHROPIC_KEY_LABEL);
  });

  it("Vercel wording names Project → Settings → Environment Variables and a redeploy, never .env.local or a restart", () => {
    expect(VERCEL_ENV_SETTINGS).toBe(VERCEL_PAGE);
    const texts = [
      hostingAddEnvAction("ANTHROPIC_API_KEY", "vercel"),
      removeSearchOffAction("vercel"),
      geocoderAction("vercel"),
      modelOverrideNote("claude-opus-5-5", "vercel"),
      fixThenRetryNote("vercel"),
      rejectedKeyMessage("vercel"),
      malformedKeyLabel("vercel"),
    ];
    expect(texts[0]).toBe(`Add ANTHROPIC_API_KEY in ${VERCEL_PAGE}, then redeploy`);
    expect(texts[1]).toBe(`Remove SEARCH_PROVIDER=none from ${VERCEL_PAGE}, then redeploy`);
    expect(texts[4]).toBe("Fix this, redeploy, then retry from Research.");
    for (const t of texts) {
      expect(t).not.toMatch(/\.env\.local|restart/);
      expect(t).toMatch(/Vercel → Project → Settings → Environment Variables|redeploy/);
    }
  });

  it("getProviderStatus adds hosting: \"vercel\" only on Vercel (the local response is unchanged) and never a value", () => {
    const local = getProviderStatus(asEnv({}));
    expect("hosting" in local).toBe(false);
    const env = { VERCEL: "1", VERCEL_URL: "example-app-git-branch.vercel.app", ANTHROPIC_API_KEY: "test-key", SDR_PASSWORD: PLACEHOLDER_PASSWORD };
    const onVercel = getProviderStatus(asEnv(env));
    expect(onVercel.hosting).toBe("vercel");
    const body = JSON.stringify(onVercel);
    for (const v of ["test-key", "example-app-git-branch", PLACEHOLDER_PASSWORD]) expect(body).not.toContain(v);
    // A malformed key reads with the Vercel place on Vercel.
    expect(getProviderStatus(asEnv({ VERCEL: "1", ANTHROPIC_API_KEY: "sk-ant-PART ONE" })).search.label).toBe(malformedKeyLabel("vercel"));
    expect(getProviderStatus(asEnv({ ANTHROPIC_API_KEY: "sk-ant-PART ONE" })).search.label).toBe(MALFORMED_ANTHROPIC_KEY_LABEL);
  });

  const status = (over: Partial<ProviderStatus["search"]> = {}, hosting?: "vercel"): ProviderStatus => ({
    search: { provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: "claude-opus-5-5", ...over },
    apollo: { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: { provider: "none", configured: false },
    sdrName: "Nick",
    callbackNumber: null,
    ...(hosting ? { hosting } : {}),
  });

  it("Research / Settings lines on Vercel say where to set the variable and to redeploy", () => {
    expect(setupLine(status())).toBe("Live research: Setup needed — Add ANTHROPIC_API_KEY to .env.local, then restart the app");
    expect(setupLine(status({}, "vercel"))).toBe(`Live research: Setup needed — Add ANTHROPIC_API_KEY in ${VERCEL_PAGE}, then redeploy`);
    const off = status({ provider: "none", configured: false, label: "Off (SEARCH_PROVIDER=none)", missing: undefined }, "vercel");
    expect(liveResearchState(off)).toMatchObject({ kind: "off", action: `Remove SEARCH_PROVIDER=none from ${VERCEL_PAGE}, then redeploy` });

    const rows = providerRows(status({}, "vercel"));
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.research.action).toBe(`Add ANTHROPIC_API_KEY in ${VERCEL_PAGE}, then redeploy.`);
    expect(byKey.research.notes).toContain(`Model in use: claude-opus-5-5. ANTHROPIC_MODEL in ${VERCEL_PAGE} overrides it.`);
    expect(byKey.apollo.action).toBe(`Add APOLLO_API_KEY in ${VERCEL_PAGE}, then redeploy.`);
    expect(byKey.geocoder.action).toBe(`Set GEOCODER=census in ${VERCEL_PAGE}, then redeploy.`);
    const rejected = providerRows(
      status({ provider: "claude", configured: true, missing: undefined, label: "Claude web search · claude-opus-5-5", lastSetupError: { message: rejectedKeyMessage("vercel"), at: "2026-11-18T17:00:00.000Z" } }, "vercel"),
    );
    expect(rejected[0].notes[0]).toBe("Fix this, redeploy, then retry from Research.");
    for (const r of [...rows, ...rejected]) expect(JSON.stringify(r)).not.toMatch(/\.env\.local|restart the app/);
  });

  it("server-made setup errors (rejected key) use the Vercel place when VERCEL is set", () => {
    const H = () => new Headers({ "request-id": "req_test" });
    const authError = () => new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, undefined, H());
    vi.stubEnv("VERCEL", "");
    expect(toProviderError(authError(), "claude-opus-5-5").message).toBe("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local");
    expect(providerErrorText({ kind: "auth", message: "" })).toBe("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local");
    vi.stubEnv("VERCEL", "1");
    expect(toProviderError(authError(), "claude-opus-5-5").message).toBe(`Anthropic rejected ANTHROPIC_API_KEY — check the key in ${VERCEL_PAGE}`);
    expect(providerErrorText({ kind: "auth", message: "" })).toBe(`Anthropic rejected ANTHROPIC_API_KEY — check the key in ${VERCEL_PAGE}`);
  });

  it("no client-side code reads VERCEL: the browser learns the hosting from the server response only", () => {
    const clientFiles = ["src/components/research/liveResearch.ts", "src/components/settings/CrmImport.tsx", "src/components/settings/ProvidersPanel.tsx"];
    for (const f of clientFiles) expect(read(f)).not.toMatch(/process\.env/);
    // hosting.ts reads the environment only through hostingFromEnv / storageIsTemporary (called by server code).
    const src = read("src/lib/hosting.ts");
    expect(src).not.toMatch(/process\.env/);
  });
});

/* ------------------------------------------------------------------ */
/* Workflow guide: where imported CRM rows go                          */
/* ------------------------------------------------------------------ */

describe("Workflow guide follows where the app runs", () => {
  const allText = (chapters: readonly (typeof GUIDE_CHAPTERS)[number][]) => chapters.map((c) => guideText(chapterTexts(c))).join("\n");

  it("locally the guide is unchanged; on Vercel the admin CRM step says the rows go into the deployment's database", () => {
    expect(guideChaptersFor("local")).toBe(GUIDE_CHAPTERS);
    const local = allText(GUIDE_CHAPTERS);
    expect(local.split(CRM_ROWS_TEXT.local).length - 1).toBe(1); // the sentence the Vercel variant replaces
    const vercel = guideChaptersFor("vercel");
    const vercelText = allText(vercel);
    expect(vercelText).toBe(local.replace(CRM_ROWS_TEXT.local, CRM_ROWS_TEXT.vercel)); // only that sentence differs
    expect(vercelText).not.toMatch(/this computer|this machine|\.env\.local|restart the app/);
    expect(vercel.map(chapterControls)).toEqual(GUIDE_CHAPTERS.map(chapterControls));
    expect(vercel.map(chapterLinks)).toEqual(GUIDE_CHAPTERS.map(chapterLinks));
    const admin = vercel.flatMap((c) => c.sections ?? []).find((s) => s.id === "admin-setup")!;
    expect(guideText(admin.steps.at(-1)!.parts).endsWith(CRM_ROWS_TEXT.vercel)).toBe(true);
    // Same place as Settings → CRM import says on Vercel.
    expect(importLeadText("vercel")).toMatch(/this deployment's database/);
    expect(CRM_ROWS_TEXT.vercel).toMatch(/this deployment’s database/);
  });

  it("the Workflow page gets the hosting from the server; locally it renders exactly as before", () => {
    const render = (props: Record<string, unknown>) => tsxRenderer("src/components/workflow/WorkflowPage.tsx")("WorkflowPage", props);
    const local = render({});
    expect(local).toContain(CRM_ROWS_TEXT.local);
    expect(render({ hosting: "local" })).toBe(local);
    const onVercel = render({ hosting: "vercel" });
    expect(onVercel).toBe(local.replace(CRM_ROWS_TEXT.local, CRM_ROWS_TEXT.vercel));
    expect(onVercel).not.toContain("stay on this computer");
    // The server page reads VERCEL (a name only) and passes "vercel" | "local"; the guide (a client component) gets it
    // only on Vercel, so the local page payload is unchanged.
    expect(read("src/app/workflow/page.tsx")).toMatch(/hosting=\{hostingFromEnv\(process\.env\)\}/);
    expect(read("src/components/workflow/WorkflowPage.tsx")).toMatch(/\.\.\.\(hosting === "vercel" \? \{ hosting \} : \{\}\)/);
  });
});

/* ------------------------------------------------------------------ */
/* Storage notice                                                      */
/* ------------------------------------------------------------------ */

describe("Storage is temporary notice", () => {
  it("storageIsTemporary mirrors DRIVER's storageMode() === \"temporary\" for every combination", () => {
    const values = {
      TURSO_DATABASE_URL: [undefined, "", PLACEHOLDER_TURSO_URL],
      VERCEL: [undefined, "", "1"],
      SDR_DB_DRIVER: [undefined, "libsql"],
      SDR_DB_PATH: [undefined, "/tmp/sdr-test.sqlite"],
    };
    let n = 0;
    for (const a of values.TURSO_DATABASE_URL)
      for (const b of values.VERCEL)
        for (const c of values.SDR_DB_DRIVER)
          for (const d of values.SDR_DB_PATH) {
            const env: Env = { TURSO_DATABASE_URL: a, VERCEL: b, SDR_DB_DRIVER: c, SDR_DB_PATH: d };
            expect(storageIsTemporary(env), JSON.stringify(env)).toBe(storageMode(env) === "temporary");
            n++;
          }
    expect(n).toBe(36);
  });

  const render = tsxRenderer("src/components/shell/StorageNotice.tsx");
  const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();

  it("shows the notice on Vercel without Turso, with names only", () => {
    const html = render("StorageNotice", { env: { VERCEL: "1", TURSO_AUTH_TOKEN: "placeholder-token-value" } });
    expect(text(html)).toBe(TEMPORARY_STORAGE_NOTICE);
    expect(TEMPORARY_STORAGE_NOTICE).toBe(
      "Storage is temporary — data on this deployment is lost when the server restarts. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.",
    );
    expect(html).toMatch(/role="note"/);
    expect(html).toMatch(/aria-hidden="true"/); // the icon; the words carry the meaning
    expect(html).not.toContain("placeholder-token-value");
  });

  it("shows nothing locally, with Turso, or with SDR_DB_DRIVER=libsql", () => {
    expect(render("StorageNotice", { env: {} })).toBe("");
    expect(render("StorageNotice", { env: { SDR_DB_DRIVER: "libsql", SDR_DB_PATH: "/tmp/x.sqlite" } })).toBe("");
    expect(render("StorageNotice", { env: { VERCEL: "1", TURSO_DATABASE_URL: PLACEHOLDER_TURSO_URL, TURSO_AUTH_TOKEN: "placeholder" } })).toBe("");
  });

  it("is rendered by the root layout on every page, right under the header", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toMatch(/import \{ StorageNotice \} from "@\/components\/shell\/StorageNotice";/);
    expect(layout).toMatch(/<AppHeader[^>]*\/>\s*<StorageNotice \/>\s*<div id="main">/);
    // The layout is bundled for the browser by the UI test harness: the notice must not pull in Node-only modules.
    expect(read("src/components/shell/StorageNotice.tsx")).not.toMatch(/from "@\/lib\/db"|from "node:/);
    // Styling uses the existing design tokens (amber notice pair), no new colors.
    const css = read("src/components/shell/StorageNotice.module.css");
    expect(css).toMatch(/var\(--warn-bg\)/);
    expect(css).toMatch(/var\(--warn\)/);
    expect(css).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });
});

/* ------------------------------------------------------------------ */
/* CRM import cap                                                      */
/* ------------------------------------------------------------------ */

describe("CRM import upload cap", () => {
  it("4 MB on Vercel, 20 MB locally (the local cap and message are unchanged)", () => {
    expect(LOCAL_IMPORT_MAX_BYTES).toBe(MAX_IMPORT_BYTES);
    expect(importMaxBytes("local")).toBe(20 * MB);
    expect(importMaxBytes("vercel")).toBe(4 * MB);
    expect(VERCEL_IMPORT_MAX_BYTES).toBe(4 * MB);
    // The Content-Length pre-check: local keeps its 1 MB multipart allowance; Vercel stays under its 4.5 MB body limit.
    expect(importMaxRequestBytes("local")).toBe(MAX_IMPORT_BYTES + MB);
    expect(importMaxRequestBytes("vercel")).toBeLessThan(4.5 * 1000 * 1000);
    expect(importTooLargeMessage("local")).toBe("The file is larger than 20 MB. Export the tabs you need as CSV.");
    expect(importTooLargeMessage("vercel")).toMatch(/larger than 4 MB, the upload limit on this deployment/);
  });

  it("the browser refuses a file over 4 MB before upload on Vercel only", () => {
    expect(importSizeError(4 * MB + 1, "vercel")).toBe(importTooLargeMessage("vercel"));
    expect(importSizeError(4 * MB, "vercel")).toBeNull();
    expect(importSizeError(50 * MB, "local")).toBeNull(); // locally the server decides, as before
    expect(importLeadText("local")).toBe("Files stay on this computer: rows go into the local database and never into search queries.");
    expect(importLeadText("vercel")).toMatch(/^Up to 4 MB per file on this deployment/);
    // Vercel's own 413 (no JSON body, so no code) reads as the cap; the app's JSON errors keep their message.
    const platform413 = Object.assign(new Error("Request failed (413)"), { status: 413 });
    expect(importErrorText(platform413)).toBe(importTooLargeMessage("vercel"));
    const app413 = Object.assign(new Error(importTooLargeMessage("local")), { status: 413, code: "too_large" });
    expect(importErrorText(app413)).toBe(importTooLargeMessage("local"));
    expect(importErrorText(Object.assign(new Error("Choose a .xlsx or .csv file."), { status: 400, code: "validation" }))).toBe("Choose a .xlsx or .csv file.");
    // Rendered before the hosting is known (and always locally): the local text, no cap line, no extra attributes.
    const html = tsxRenderer("src/components/settings/CrmImport.tsx")("CrmImport");
    expect(html).toContain(importLeadText("local"));
    expect(html).not.toMatch(/4 MB|aria-describedby/);
    // CrmImport wires the check before upload and on file selection.
    const ui = read("src/components/settings/CrmImport.tsx");
    expect(ui).toMatch(/importSizeError\(f\.size, hosting\)/);
    expect(ui).toMatch(/if \(sizeError\) \{\s*setError\(sizeError\);\s*return;/);
    expect(ui).toMatch(/useApi<ProviderStatus>\("\/api\/settings\/providers"\)/);
  });

  describe("POST /api/import/preview", () => {
    let file: string;
    beforeEach(() => {
      file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
      h.db = openDb(file);
    });
    afterEach(() => {
      h.db.close();
      for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    });

    const noParams = { params: Promise.resolve({}) };
    /** A one-row CSV of about `bytes` bytes (a long notes cell). */
    const csvOf = (bytes: number) => {
      const head = "Company,Notes\r\nTide Works,";
      return head + "x".repeat(Math.max(0, bytes - head.length - 2)) + "\r\n";
    };
    const upload = (content: string, headers: Record<string, string> = {}) => {
      const form = new FormData();
      form.append("file", new Blob([content]), "Call list.csv");
      form.append("tab", "Call list");
      return new Request("http://localhost/api/import/preview", { method: "POST", body: form, headers });
    };

    /** Vercel with sign-in configured (AUTH fails closed on Vercel without a password), plus a valid session. */
    const onVercel = () => {
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv("SDR_PASSWORD", PLACEHOLDER_PASSWORD);
      vi.stubEnv("SDR_SESSION_SECRET", "");
      const key = sessionKey();
      expect(key).not.toBeNull();
      return { cookie: `${SESSION_COOKIE}=${signSession(key!)}` };
    };

    it("on Vercel: a file over 4 MB gets a 413 JSON (too_large) and nothing is stored", async () => {
      const auth = onVercel();
      const res = await previewRoute.POST(upload(csvOf(4 * MB + 10), auth), noParams);
      expect(res.status).toBe(413);
      expect(res.headers.get("content-type")).toMatch(/application\/json/);
      const body = (await res.json()) as { error: string; code: string };
      expect(body).toMatchObject({ code: "too_large", error: importTooLargeMessage("vercel") });
      expect((h.db.prepare("SELECT COUNT(*) AS n FROM imports").get() as { n: number }).n).toBe(0);
    });

    it("on Vercel: a declared Content-Length over the cap is refused before the body is read", async () => {
      const auth = onVercel();
      const res = await previewRoute.POST(upload(csvOf(1000), { ...auth, "content-length": String(5 * MB) }), noParams);
      expect(res.status).toBe(413);
      expect(((await res.json()) as { code: string }).code).toBe("too_large");
    });

    it("on Vercel: a file under 4 MB is previewed", async () => {
      const auth = onVercel();
      const res = await previewRoute.POST(upload(csvOf(3 * MB), auth), noParams);
      expect(res.status).toBe(200);
      const p = (await res.json()) as ImportPreview;
      expect(p.tabs[0]).toMatchObject({ tab: "call_list", rowCount: 1 });
    });

    it("locally (no VERCEL): the same 4 MB+ file is accepted, as before", async () => {
      vi.stubEnv("VERCEL", "");
      vi.stubEnv("SDR_PASSWORD", "");
      const res = await previewRoute.POST(upload(csvOf(4 * MB + 10)), noParams);
      expect(res.status).toBe(200);
      const big = await previewRoute.POST(upload(csvOf(1000), { "content-length": String(22 * MB) }), noParams);
      expect(big.status).toBe(413);
      expect(await big.json()).toMatchObject({ code: "too_large", error: "The file is larger than 20 MB. Export the tabs you need as CSV." });
    });

    /**
     * The request as the route handler receives it when the sign-in proxy (src/proxy.ts, whose matcher covers
     * /api/import/preview) runs first: the body goes through Next's own copy, capped at `limit`, exactly as
     * next-server.js does it (cloneBodyStream for the proxy, which src/proxy.ts never reads; then finalize, which
     * swaps the copy in for the request body). The route's Request then streams that body, as Next's adapter does.
     */
    const throughProxy = async (form: Request, limit: number) => {
      const contentType = form.headers.get("content-type")!;
      const body = Buffer.from(await form.arrayBuffer());
      const incoming = new Readable({ read() {} }); // stands in for the IncomingMessage
      for (let i = 0; i < body.length; i += 64 * 1024) incoming.push(body.subarray(i, i + 64 * 1024));
      incoming.push(null);
      const cloneable = getCloneableBody(incoming, limit);
      cloneable.cloneBodyStream();
      await cloneable.finalize();
      const init = {
        method: "POST",
        headers: { "content-type": contentType, "content-length": String(body.length) },
        body: incoming as unknown as BodyInit,
        duplex: "half",
      };
      return { req: new Request("http://localhost/api/import/preview", init as RequestInit), size: body.length };
    };

    it("locally, through the sign-in proxy: a 15 MB file arrives whole and is previewed (Next's 10 MB default cut it)", async () => {
      vi.stubEnv("VERCEL", "");
      vi.stubEnv("SDR_PASSWORD", "");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const whole = await throughProxy(upload(csvOf(15 * MB)), proxyBodyLimit());
        const res = await previewRoute.POST(whole.req, noParams);
        expect(res.status).toBe(200);
        expect(((await res.json()) as ImportPreview).tabs[0]).toMatchObject({ tab: "call_list", rowCount: 1 });
        expect(warn).not.toHaveBeenCalled();

        // Self-check (the defect this guards against): with Next's default limit the same upload reaches the route
        // cut at 10 MB, and the user gets "Could not read the upload" instead of a preview.
        const cut = await throughProxy(upload(csvOf(15 * MB)), NEXT_DEFAULT_PROXY_BODY_LIMIT);
        const bad = await previewRoute.POST(cut.req, noParams);
        expect(bad.status).toBe(400);
        expect(((await bad.json()) as { error: string }).error).toMatch(/^Could not read the upload/);
        expect(warn.mock.calls.flat().join(" ")).toMatch(/Request body exceeded 10MB/);
      } finally {
        warn.mockRestore();
      }
    });

    it("locally, through the sign-in proxy: a 20.5 MB file still gets the 20 MB message, and the largest request the route reads is not cut", async () => {
      vi.stubEnv("VERCEL", "");
      vi.stubEnv("SDR_PASSWORD", "");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const over = await throughProxy(upload(csvOf(20.5 * MB)), proxyBodyLimit());
        const res = await previewRoute.POST(over.req, noParams);
        expect(res.status).toBe(413);
        expect(await res.json()).toMatchObject({ code: "too_large", error: importTooLargeMessage("local") });

        // A request of exactly importMaxRequestBytes("local") (the most the route's Content-Length check lets through)
        // passes the proxy copy whole: previewImport sees the whole file (over 20 MB → 413), not a cut body (400).
        const probe = await throughProxy(upload(csvOf(1000)), proxyBodyLimit());
        const framing = probe.size - 1000;
        const largest = await throughProxy(upload(csvOf(importMaxRequestBytes("local") - framing)), proxyBodyLimit());
        expect(largest.size).toBe(importMaxRequestBytes("local"));
        const at = await previewRoute.POST(largest.req, noParams);
        expect(at.status).toBe(413);
        expect(((await at.json()) as { code: string }).code).toBe("too_large");
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });
  });
});

/* ------------------------------------------------------------------ */
/* SDR_ALLOW_CLOCK_OVERRIDE                                            */
/* ------------------------------------------------------------------ */

describe("SDR_ALLOW_CLOCK_OVERRIDE", () => {
  const req = () => new Request("http://localhost/api/calls", { headers: { "x-sdr-now": "2031-01-02T03:04:05.000Z" } });

  it("moves the request clock locally when set (test servers)", () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("SDR_ALLOW_CLOCK_OVERRIDE", "1");
    expect(requestNow(req()).toISOString()).toBe("2031-01-02T03:04:05.000Z");
    vi.stubEnv("SDR_ALLOW_CLOCK_OVERRIDE", "");
    expect(requestNow(req()).getFullYear()).not.toBe(2031);
  });

  it("is ignored when VERCEL is set", () => {
    vi.stubEnv("SDR_ALLOW_CLOCK_OVERRIDE", "1");
    vi.stubEnv("VERCEL", "1");
    const before = Date.now();
    const now = requestNow(req()).getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThan(before + 60_000);
  });

  it("is read in exactly one place in src (src/lib/http.ts requestNow)", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e.name) && fs.readFileSync(p, "utf8").includes("SDR_ALLOW_CLOCK_OVERRIDE")) hits.push(path.relative(ROOT, p).replace(/\\/g, "/"));
      }
    };
    walk(path.join(ROOT, "src"));
    expect(hits).toEqual(["src/lib/http.ts"]);
    expect(read("src/lib/http.ts")).toMatch(/SDR_ALLOW_CLOCK_OVERRIDE === "1" && !process\.env\.VERCEL/);
  });
});

/* ------------------------------------------------------------------ */
/* next.config.ts                                                      */
/* ------------------------------------------------------------------ */

describe("next.config.ts", () => {
  it("keeps the native modules and exceljs external", () => {
    expect(nextConfig.serverExternalPackages).toEqual(expect.arrayContaining(["better-sqlite3", "libsql", "exceljs"]));
  });

  it("traces libsql's loader and the Linux x64 binary into every server route", () => {
    const includes = nextConfig.outputFileTracingIncludes ?? {};
    expect(Object.keys(includes)).toEqual(["/**"]);
    const globs = includes["/**"];
    expect(globs).toEqual(expect.arrayContaining(["./node_modules/@libsql/linux-x64-gnu/**/*", "./node_modules/libsql/**/*", "./node_modules/@neon-rs/load/**/*"]));

    // Route keys are matched the way Next does (picomatch, dot + contains) against every app route.
    const req = createRequire(path.join(ROOT, "package.json"));
    const picomatch = req("next/dist/compiled/picomatch") as (glob: string, opts: object) => (s: string) => boolean;
    const isMatch = picomatch("/**", { dot: true, contains: true });
    const routes: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/^(page\.tsx|route\.ts)$/.test(e.name)) {
          const rel = path.relative(path.join(ROOT, "src", "app"), path.dirname(p)).replace(/\\/g, "/");
          routes.push("/" + rel);
        }
      }
    };
    walk(path.join(ROOT, "src", "app"));
    expect(routes.length).toBeGreaterThan(40);
    for (const r of routes) expect(isMatch(r === "/" ? "/" : r), r).toBe(true);

    // The loader globs match real files here; the binary is a Linux-only optional dependency pinned in the lockfile.
    expect(fs.existsSync(path.join(ROOT, "node_modules", "libsql", "index.js"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "node_modules", "@neon-rs", "load", "dist", "index.js"))).toBe(true);
    const lock = JSON.parse(read("package-lock.json")) as { packages: Record<string, { version?: string; os?: string[]; cpu?: string[] }> };
    expect(lock.packages["node_modules/@libsql/linux-x64-gnu"]).toMatchObject({ version: "0.5.29", os: ["linux"], cpu: ["x64"] });
  });

  it("lets a proxied request body hold the largest local CRM upload (Next keeps only proxyClientMaxBodySize bytes)", () => {
    // Next's default is 10 MB; the import route reads requests up to 20 MB of file + 1 MB of multipart framing.
    expect(NEXT_DEFAULT_PROXY_BODY_LIMIT).toBe(10 * MB);
    expect(nextConfig.experimental?.proxyClientMaxBodySize).toBeDefined();
    expect(proxyBodyLimit()).toBeGreaterThanOrEqual(importMaxRequestBytes("local"));
    expect(importMaxRequestBytes("local")).toBe(MAX_IMPORT_BYTES + MB);
  });
});

/* ------------------------------------------------------------------ */
/* The build never opens the database                                  */
/* ------------------------------------------------------------------ */

describe("build-time rendering", () => {
  it("every page or GET route that reads the database is dynamic; the static ones never import the data layer", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/^(page|layout)\.tsx$|^route\.ts$/.test(e.name)) files.push(p);
      }
    };
    walk(path.join(ROOT, "src", "app"));
    const DATA = /@\/lib\/server|@\/lib\/db|\bappDb\(|\bgetDb\(|\bopenDb\(|\.\/workspace"/;
    const staticOnes: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      const rel = path.relative(ROOT, f).replace(/\\/g, "/");
      // A page under a [param] segment without generateStaticParams is rendered on request, never at build time.
      const onDemand = /\/\[[^/]+\]\//.test(rel) && !/generateStaticParams/.test(src);
      const dynamic = /export const dynamic = "force-dynamic"/.test(src) || onDemand;
      if (/route\.ts$/.test(rel) && /export const GET\b/.test(src)) expect(/export const dynamic = "force-dynamic"/.test(src), rel).toBe(true);
      if (!dynamic) {
        staticOnes.push(rel);
        expect(src, rel).not.toMatch(DATA);
      }
    }
    // Prerendered at build time: the layout and pages that only mount client components.
    expect(staticOnes).toEqual(expect.arrayContaining(["src/app/layout.tsx", "src/app/research/page.tsx", "src/app/settings/page.tsx"]));
  });
});

/* ------------------------------------------------------------------ */
/* Docs: names only, placeholders only                                 */
/* ------------------------------------------------------------------ */

const ENV_VARS = [
  "TURSO_DATABASE_URL",
  "TURSO_AUTH_TOKEN",
  "SDR_DB_DRIVER",
  "SDR_DB_PATH",
  "SDR_PASSWORD",
  "SDR_SESSION_SECRET",
  "CRON_SECRET",
  "SDR_RUN_TIMEOUT_MS",
  "SDR_ALLOWED_HOSTS",
  "SDR_ALLOW_CLOCK_OVERRIDE",
  "ANTHROPIC_API_KEY",
  "APOLLO_API_KEY",
];
const VERCEL_SYSTEM_VARS = ["VERCEL", "VERCEL_ENV", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"];

describe("deployment docs", () => {
  it(".env.example names every variable with placeholders only", () => {
    const ex = read(".env.example");
    for (const v of [...ENV_VARS, ...VERCEL_SYSTEM_VARS]) expect(ex, v).toMatch(new RegExp(`\\b${v}\\b`));
    // Every assignment of a secret is empty, commented out, or an obvious placeholder.
    const secrets = ["TURSO_AUTH_TOKEN", "SDR_PASSWORD", "SDR_SESSION_SECRET", "CRON_SECRET", "ANTHROPIC_API_KEY", "APOLLO_API_KEY"];
    for (const line of ex.split(/\r?\n/)) {
      const m = /^#?\s*([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (!m || !secrets.includes(m[1])) continue;
      expect(m[2].trim(), line).toMatch(/^(|your-[a-z0-9-]+)$/);
    }
    expect(ex).not.toMatch(/sk-ant-|eyJ[A-Za-z0-9_-]{10,}/);
  });

  it("DEPLOY_VERCEL.md covers the steps the code relies on", () => {
    const doc = read("docs/DEPLOY_VERCEL.md");
    for (const v of [...ENV_VARS.filter((v) => v !== "SDR_DB_DRIVER" && v !== "SDR_ALLOW_CLOCK_OVERRIDE")]) expect(doc, v).toContain(v);
    for (const s of ["aws-us-east-1", "iad1", "Setup needed", "Storage is temporary", "4 MB", "Deployment Protection", "/api/cron/runs", "Redeploy"]) {
      expect(doc, s).toContain(s);
    }
    expect(doc).not.toMatch(/sk-ant-|eyJ[A-Za-z0-9_-]{10,}/);
    expect(read("SETUP.md")).toContain("docs/DEPLOY_VERCEL.md");
  });

  /** One "### " or "## " section of a Markdown file, whitespace collapsed (the docs wrap lines). */
  const sectionOf = (doc: string, heading: string) => {
    const start = doc.indexOf(`\n${heading}\n`);
    expect(start, heading).toBeGreaterThan(-1);
    const level = heading.split(" ")[0];
    const rest = doc.slice(start + heading.length + 2);
    const end = rest.search(new RegExp(`\\n#{2,${level.length}} `));
    return (end === -1 ? rest : rest.slice(0, end)).replace(/\s+/g, " ");
  };

  it("custom domains: the guide says the vercel.app address must be listed, as allowedHostnames() requires", async () => {
    const domains = sectionOf(read("docs/DEPLOY_VERCEL.md"), "### Custom domains");
    expect(domains).toMatch(/only while the project has no custom domain/);
    expect(domains).toMatch(/SDR_ALLOWED_HOSTS[^.]*the `vercel\.app` address/);
    expect(domains).toContain("This workbench only answers on its configured hosts.");
    expect(read("docs/DEPLOY_VERCEL.md")).not.toMatch(/SDR_ALLOWED_HOSTS`: only needed for an extra custom domain/);

    // The code behind it: with a custom domain, Vercel's three host variables no longer name the vercel.app address.
    const at = (host: string) => guardRequest(new Request("http://placeholder/api/calls", { headers: { host } }));
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_URL", "your-project-abc123-your-team.vercel.app");
    vi.stubEnv("VERCEL_BRANCH_URL", "your-project-git-main-your-team.vercel.app");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "sdr.your-company.example");
    vi.stubEnv("SDR_ALLOWED_HOSTS", "");
    expect(allowedHostnames().has("your-project.vercel.app")).toBe(false);
    expect(at("sdr.your-company.example")).toBeNull();
    const refused = at("your-project.vercel.app");
    expect(refused?.status).toBe(403);
    expect(((await refused!.json()) as { error: string }).error).toBe("This workbench only answers on its configured hosts.");
    vi.stubEnv("SDR_ALLOWED_HOSTS", "your-project.vercel.app");
    expect(at("your-project.vercel.app")).toBeNull();
  });

  it("troubleshooting gives the cron statuses checkCronAuth really returns", () => {
    const rows = read("docs/DEPLOY_VERCEL.md")
      .split(/\r?\n/)
      .filter((l) => l.startsWith("| Cron calls"));
    const r503 = rows.find((r) => /\b503\b/.test(r.split("|")[1]));
    const r401 = rows.find((r) => /\b401\b/.test(r.split("|")[1]));
    expect(r503).toMatch(/setup_required/);
    expect(r503).toMatch(/added without a redeploy/);
    expect(r401).toMatch(/unauthorized/);
    expect(r401).not.toMatch(/\badded\b/);
    // A deployment without CRON_SECRET (never set, or added without a redeploy) → 503; a secret and a wrong bearer → 401.
    expect(checkCronAuth("Bearer anything", {})).toMatchObject({ ok: false, status: 503, code: "setup_required" });
    expect(checkCronAuth("Bearer wrong-placeholder", { CRON_SECRET: "test-cron-secret-placeholder" })).toMatchObject({ ok: false, status: 401, code: "unauthorized" });
  });

  it("the 20 MB local import limit the docs promise holds through the sign-in proxy", () => {
    expect(read("SETUP.md")).toMatch(/Locally the limit is 20 MB/);
    expect(sectionOf(read("docs/DEPLOY_VERCEL.md"), "### The 4 MB limit on CRM imports")).toMatch(/Locally the limit stays 20 MB/);
    expect(importMaxBytes("local")).toBe(20 * MB);
    expect(proxyBodyLimit()).toBeGreaterThanOrEqual(importMaxRequestBytes("local"));
  });
});
