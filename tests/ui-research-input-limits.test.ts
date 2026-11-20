/**
 * Pilot review fix (finding 3, round 2; docs/pilot/IMPLEMENTATION_PLAN.md decision 8, cf. K26 "one limit for client
 * and server"): besides the Edit this search name, the "What to find" request (POST /api/discover, squished then at
 * most 400) and the Research a company "Name or domain" (POST /api/research, squished then at most 200) are held to
 * their routes' own limits on the client, so a long request can no longer pass the form and then fail with a bare
 * "Invalid request". The routes are called in-process to prove each client limit IS the server's (exactly the limit
 * is accepted, one more is a 400), and a body built from an over-long request now starts a run. Runs use the labeled
 * fixture provider. TEST DATA ONLY: a temp database; never ./data.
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
import * as discoverRoute from "@/app/api/discover/route";
import * as researchRoute from "@/app/api/research/route";
import { COMPANY_QUERY_MAX, DISCOVER_QUERY_MAX, clipText, discoverBody } from "@/components/research/ResearchTools";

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
  db.close();
  if (prevProvider === undefined) delete process.env.SEARCH_PROVIDER;
  else process.env.SEARCH_PROVIDER = prevProvider;
  resetProviderCache();
});

const postTo = (route: { POST: (req: Request, ctx: { params: Promise<Record<string, never>> }) => Promise<Response> }, p: string, body: unknown) =>
  route.POST(new Request(`http://localhost${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), {
    params: Promise.resolve({}),
  });
const postDiscover = (body: unknown) => postTo(discoverRoute as never, "/api/discover", body);
const postResearch = (body: unknown) => postTo(researchRoute as never, "/api/research", body);

/** Invented text of exactly `n` characters with no edge whitespace (so squish leaves the length alone). */
const longText = (seed: string, n: number) => (seed + " ").repeat(Math.ceil(n / (seed.length + 1)) + 1).slice(0, n).replace(/\s$/, "x");
const longRequest = (n: number) => longText("Test harbor snack makers packing bags into cases for retail", n);
const longCompany = (n: number) => longText("Test Harbor Pantry Partners Fixture Foods", n);

describe("clipText: the routes' squish, cut to a limit", () => {
  it("collapses whitespace like the server, cuts to the limit, and never splits a character", () => {
    expect(clipText("  Snack   makers \n packing ", DISCOVER_QUERY_MAX)).toBe("Snack makers packing");
    expect(clipText(null, DISCOVER_QUERY_MAX)).toBe("");
    expect(clipText(longRequest(450), DISCOVER_QUERY_MAX)).toHaveLength(DISCOVER_QUERY_MAX);
    expect(clipText(longRequest(DISCOVER_QUERY_MAX), DISCOVER_QUERY_MAX)).toBe(longRequest(DISCOVER_QUERY_MAX));
    const emoji = "x".repeat(COMPANY_QUERY_MAX - 1) + "\u{1F3ED}"; // the factory emoji straddles the limit
    const cut = clipText(emoji, COMPANY_QUERY_MAX);
    expect(cut.length).toBeLessThanOrEqual(COMPANY_QUERY_MAX);
    expect(cut).not.toMatch(/[\uD800-\uDBFF]$/);
  });
});

describe("Find similar plants / Edit this search: the What to find limit is the route's", () => {
  it("POST /api/discover accepts exactly DISCOVER_QUERY_MAX characters and rejects one more", async () => {
    const ok = await postDiscover({ query: longRequest(DISCOVER_QUERY_MAX), kind: "plain" });
    expect(ok.status).toBe(202);
    const tooLong = await postDiscover({ query: longRequest(DISCOVER_QUERY_MAX + 1), kind: "plain" });
    expect(tooLong.status).toBe(400);
    await awaitRunsIdle(db);
  });

  it("the request body never carries a query longer than DISCOVER_QUERY_MAX, typed or generated", () => {
    const typed = discoverBody({ query: longRequest(450), referenceBriefId: null, referenceTitle: null, territoryName: null });
    expect(typed.query).toHaveLength(DISCOVER_QUERY_MAX);
    // A reference-only request is named from the territory and the reference title; long ones cannot push it over.
    const generated = discoverBody({ query: "", referenceBriefId: "brf_x", referenceTitle: longCompany(300), territoryName: longCompany(300) });
    expect(generated.query.length).toBeLessThanOrEqual(DISCOVER_QUERY_MAX);
    expect(generated.query.length).toBeGreaterThanOrEqual(2);
  });

  it("a 450-character request pasted into What to find now starts the run instead of failing after submit", async () => {
    const res = await postDiscover(discoverBody({ query: longRequest(450), referenceBriefId: null, referenceTitle: null, territoryName: null }));
    expect(res.status).toBe(202);
    const { runId } = (await res.json()) as { runId: string };
    expect(runId).toBeTruthy();
    await awaitRunsIdle(db);
  });
});

describe("Research a company: the Name or domain limit is the route's", () => {
  it("POST /api/research accepts exactly COMPANY_QUERY_MAX characters and rejects one more", async () => {
    const ok = await postResearch({ query: longCompany(COMPANY_QUERY_MAX) });
    expect(ok.status).toBe(202);
    const tooLong = await postResearch({ query: longCompany(COMPANY_QUERY_MAX + 1) });
    expect(tooLong.status).toBe(400);
    await awaitRunsIdle(db);
  });

  it("the value the tool sends (clipText to COMPANY_QUERY_MAX) is accepted even when 250 characters were entered", async () => {
    const res = await postResearch({ query: clipText(longCompany(250), COMPANY_QUERY_MAX) });
    expect(res.status).toBe(202);
    await awaitRunsIdle(db);
  });
});
