/**
 * Pilot review fix (finding 3; docs/pilot/IMPLEMENTATION_PLAN.md decision 8, cf. K26 "one limit for client and
 * server"): the Edit this search name field, its prefill and the POST /api/discover body hold the name to
 * SEARCH_NAME_MAX — the route's own limit — so a long name can no longer pass the form and then fail with a bare
 * "Invalid request". The route is called in-process to prove the client limit IS the server's (accepts exactly
 * SEARCH_NAME_MAX, rejects one more). Runs use the labeled fixture provider. TEST DATA ONLY: a temp database; never
 * ./data.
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
import { SEARCH_NAME_MAX, cleanSearchName, discoverBody } from "@/components/research/ResearchTools";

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

const post = (body: unknown) =>
  discoverRoute.POST(
    new Request("http://localhost/api/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({}) },
  );

/** An invented, descriptive search name of exactly `n` characters. */
const longName = (n: number) => "Test harbor fulfillment plants kitting variety packs for retail ".repeat(5).slice(0, n).replace(/\s$/, "x");

describe("Edit this search: one name limit, the API's", () => {
  it("cleanSearchName collapses whitespace like the server and cuts to SEARCH_NAME_MAX without splitting a character", () => {
    expect(cleanSearchName("  Harbor   fulfillment \n v2 ")).toBe("Harbor fulfillment v2");
    expect(cleanSearchName(null)).toBe("");
    expect(cleanSearchName(longName(200))).toHaveLength(SEARCH_NAME_MAX);
    expect(cleanSearchName(longName(SEARCH_NAME_MAX))).toBe(longName(SEARCH_NAME_MAX));
    const emoji = "x".repeat(SEARCH_NAME_MAX - 1) + "\u{1F3ED}"; // the factory emoji straddles the limit
    const cut = cleanSearchName(emoji);
    expect(cut.length).toBeLessThanOrEqual(SEARCH_NAME_MAX);
    expect(cut).not.toMatch(/[\uD800-\uDBFF]$/);
  });

  it("the request body never carries a name longer than SEARCH_NAME_MAX", () => {
    const body = discoverBody({ query: "Fulfillment centers kitting variety packs", referenceBriefId: null, referenceTitle: null, territoryName: null, name: longName(200), editedFromSearchId: "ss_zero" });
    expect(body.name).toHaveLength(SEARCH_NAME_MAX);
    expect(body.name).toBe(longName(200).slice(0, SEARCH_NAME_MAX).trim());
  });

  it("the client limit is the route's: exactly SEARCH_NAME_MAX is accepted, one more is a 400", async () => {
    const ok = await post({ query: "Test harbor snack makers packing bags into cases", kind: "plain", name: longName(SEARCH_NAME_MAX) });
    expect(ok.status).toBe(202);
    const tooLong = await post({ query: "Test harbor snack makers packing bags into cases", kind: "plain", name: longName(SEARCH_NAME_MAX + 1) });
    expect(tooLong.status).toBe(400);
    await awaitRunsIdle(db);
  });

  it("a 200-character name typed into the edit form now starts the new run instead of failing after submit", async () => {
    const original = await post({ query: "Test harbor fulfillment centers kitting variety packs", kind: "plain", name: "Original test search" });
    expect(original.status).toBe(202);
    await awaitRunsIdle(db);
    const { saved_search_id: originalId } = db.prepare(`SELECT saved_search_id FROM runs WHERE id = ?`).get(((await original.json()) as { runId: string }).runId) as {
      saved_search_id: string;
    };
    expect(originalId).toBeTruthy();

    const res = await post(
      discoverBody({ query: "Test harbor fulfillment centers kitting variety packs", referenceBriefId: null, referenceTitle: null, territoryName: null, name: longName(200), editedFromSearchId: originalId }),
    );
    expect(res.status).toBe(202);
    const { runId } = (await res.json()) as { runId: string };
    await awaitRunsIdle(db);
    const run = db.prepare(`SELECT saved_search_id FROM runs WHERE id = ?`).get(runId) as { saved_search_id: string | null };
    const saved = db.prepare(`SELECT name FROM saved_searches WHERE id = ?`).get(run.saved_search_id) as { name: string };
    expect(saved.name).toBe(cleanSearchName(longName(200)));
    expect(saved.name.length).toBeLessThanOrEqual(SEARCH_NAME_MAX);
  });
});
