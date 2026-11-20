/**
 * R2b routes: /api/research, /api/briefs, /api/briefs/[id], /api/briefs/[id]/select-site, /api/discover,
 * /api/searches, /api/searches/[id]. Runs execute in-process through the run lifecycle (fixture provider).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/server", () => ({ appDb: () => holder.db }));

import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { awaitRunsIdle } from "@/lib/batch/runs";
import { resetProviderCache } from "@/lib/research/providers";
import type { ApiError, BriefSummary, BriefView, SavedSearchSummary, SavedSearchView, StartedRun } from "@/lib/api-types";
import * as researchRoute from "@/app/api/research/route";
import * as briefsRoute from "@/app/api/briefs/route";
import * as briefRoute from "@/app/api/briefs/[id]/route";
import * as selectSiteRoute from "@/app/api/briefs/[id]/select-site/route";
import * as discoverRoute from "@/app/api/discover/route";
import * as searchesRoute from "@/app/api/searches/route";
import * as searchRoute from "@/app/api/searches/[id]/route";

let db: DB;
const prevProvider = process.env.SEARCH_PROVIDER;

beforeAll(() => {
  db = openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
  ensureWorkspace(db);
  holder.db = db;
  process.env.SEARCH_PROVIDER = "fixture";
  resetProviderCache();
});

afterAll(async () => {
  await awaitRunsIdle(db);
  if (prevProvider === undefined) delete process.env.SEARCH_PROVIDER;
  else process.env.SEARCH_PROVIDER = prevProvider;
  resetProviderCache();
});

const req = (method: string, p: string, body?: unknown) =>
  new Request(`http://localhost${p}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const noCtx = { params: Promise.resolve({}) };

describe("R2b routes", () => {
  it("every route is nodejs + force-dynamic", () => {
    for (const m of [researchRoute, briefsRoute, briefRoute, selectSiteRoute, discoverRoute, searchesRoute, searchRoute]) {
      expect(m.runtime).toBe("nodejs");
      expect(m.dynamic).toBe("force-dynamic");
    }
  });

  it("POST /api/research validates the query", async () => {
    const bad = await researchRoute.POST(req("POST", "/api/research", { query: " " }), noCtx);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as ApiError).code).toBe("validation");
    const notJson = await researchRoute.POST(req("POST", "/api/research", "{oops"), noCtx);
    expect(notJson.status).toBe(400);
  });

  it("research -> brief -> discovery -> saved search, end to end through the run lifecycle", async () => {
    const res = await researchRoute.POST(req("POST", "/api/research", { query: "True Story Foods" }), noCtx);
    expect(res.status).toBe(202);
    const started = (await res.json()) as StartedRun;
    expect(started.runId).toBeTruthy();
    expect(["queued", "running", "succeeded", "partial", "needs_selection"]).toContain(started.status);
    await awaitRunsIdle(db);
    const run = db.prepare(`SELECT label, status, output_brief_id, mode FROM runs WHERE id = ?`).get(started.runId) as {
      label: string;
      status: string;
      output_brief_id: string | null;
      mode: string;
    };
    expect(run.label).toBe("Research: True Story Foods");
    expect(run.mode).toBe("fixture");
    expect(run.output_brief_id).toBeTruthy();

    const list = (await (await briefsRoute.GET(req("GET", "/api/briefs"), noCtx)).json()) as BriefSummary[];
    expect(list.map((b) => b.id)).toContain(run.output_brief_id);

    const briefRes = await briefRoute.GET(req("GET", `/api/briefs/${run.output_brief_id}`), ctx(run.output_brief_id!));
    expect(briefRes.status).toBe(200);
    const brief = (await briefRes.json()) as BriefView;
    expect(brief.run?.id).toBe(started.runId);
    expect(brief.evidence.length).toBeGreaterThan(0);
    expect(brief.content.talkTrack.question).toBeTruthy();

    const disc = await discoverRoute.POST(
      req("POST", "/api/discover", {
        query: "East Bay sausage and deli meat processors with sealed retail packs",
        kind: "reference_brief",
        referenceBriefId: brief.id,
        name: "Like True Story",
      }),
      noCtx,
    );
    expect(disc.status).toBe(202);
    const dRun = (await disc.json()) as StartedRun;
    await awaitRunsIdle(db);
    const searches = (await (await searchesRoute.GET(req("GET", "/api/searches"), noCtx)).json()) as SavedSearchSummary[];
    const mine = searches.find((s) => s.runId === dRun.runId)!;
    expect(mine.name).toBe("Like True Story");
    expect(mine.referenceBriefId).toBe(brief.id);
    expect(mine.status).toBe("succeeded");
    const view = (await (await searchRoute.GET(req("GET", `/api/searches/${mine.id}`), ctx(mine.id))).json()) as SavedSearchView;
    expect(view.results.some((r) => r.facility.name.startsWith("Harbor Provisions"))).toBe(true);
    expect(view.run?.id).toBe(dRun.runId);
    const again = (await (await briefRoute.GET(req("GET", `/api/briefs/${brief.id}`), ctx(brief.id))).json()) as BriefView;
    expect(again.derivedSearches.map((d) => d.id)).toContain(mine.id);
  });

  it("POST /api/discover validates kind and the reference brief", async () => {
    const noBrief = await discoverRoute.POST(req("POST", "/api/discover", { query: "like a brief", kind: "reference_brief" }), noCtx);
    expect(noBrief.status).toBe(400);
    const missing = await discoverRoute.POST(
      req("POST", "/api/discover", { query: "like a brief", kind: "reference_brief", referenceBriefId: "brief_missing" }),
      noCtx,
    );
    expect(missing.status).toBe(404);
    const badKind = await discoverRoute.POST(req("POST", "/api/discover", { query: "snack makers", kind: "nope" }), noCtx);
    expect(badKind.status).toBe(400);
    const plain = await discoverRoute.POST(req("POST", "/api/discover", { query: "East Bay snack makers packing bags into cases", kind: "plain" }), noCtx);
    expect(plain.status).toBe(202);
    await awaitRunsIdle(db);
  });

  it("404s for unknown briefs and searches; select-site validates the facility", async () => {
    expect((await briefRoute.GET(req("GET", "/api/briefs/nope"), ctx("nope"))).status).toBe(404);
    expect((await searchRoute.GET(req("GET", "/api/searches/nope"), ctx("nope"))).status).toBe(404);
    const missing = await selectSiteRoute.POST(req("POST", "/api/briefs/nope/select-site", { facilityId: "fac_x" }), ctx("nope"));
    expect(missing.status).toBe(404);
    const briefId = (db.prepare(`SELECT id FROM briefs LIMIT 1`).get() as { id: string }).id;
    const notCandidate = await selectSiteRoute.POST(req("POST", `/api/briefs/${briefId}/select-site`, { facilityId: "fac_x" }), ctx(briefId));
    expect(notCandidate.status).toBe(400);
    const empty = await selectSiteRoute.POST(req("POST", `/api/briefs/${briefId}/select-site`, {}), ctx(briefId));
    expect(empty.status).toBe(400);
  });
});
