/**
 * Route wiring for campaigns and settings: zod validation, status codes, Next 16 promise params.
 * appDb() and the retrieval agent's territory/provider modules are replaced with test doubles.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, type DB } from "@/lib/db";
import { upsertFacility, upsertOrganization } from "@/lib/repo";
import type { TerritoryConfig } from "@/lib/types";

const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/db").DB }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));
vi.mock("@/lib/research/territory", () => ({
  getActiveTerritory: (db: DB) => {
    const r = db.prepare(`SELECT config_json FROM territories WHERE is_default = 1`).get() as { config_json: string } | undefined;
    if (!r) throw new Error("no territory");
    return JSON.parse(r.config_json);
  },
  saveTerritory: (db: DB, cfg: TerritoryConfig) => {
    const ts = "2026-11-18T19:00:00.000Z";
    db.prepare(
      `INSERT INTO territories (id, name, config_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, config_json = excluded.config_json, updated_at = excluded.updated_at`,
    ).run(cfg.id, cfg.name, JSON.stringify(cfg), ts, ts);
    return { updatedAt: ts, rechecked: 4 };
  },
  applyTerritory: async () => ({ status: "unverified", method: "none", zoneId: null, zoneName: null, evidence: "" }),
}));
vi.mock("@/lib/research/providers", () => ({
  getProviderStatus: () => ({
    search: { provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: "claude-opus-5-5" },
    apollo: { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: { provider: "none", configured: false },
    sdrName: "Nick",
    callbackNumber: null,
  }),
}));

import * as campaignsRoute from "@/app/api/campaigns/route";
import * as campaignRoute from "@/app/api/campaigns/[id]/route";
import * as membersRoute from "@/app/api/campaigns/[id]/members/route";
import * as territoryRoute from "@/app/api/settings/territory/route";
import * as providersRoute from "@/app/api/settings/providers/route";

let file: string;

beforeEach(() => {
  file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  h.db = openDb(file);
});

afterEach(() => {
  h.db.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
});

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const noParams = { params: Promise.resolve({}) };

function req(method: string, url: string, body?: unknown): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

function fac(name: string): string {
  const org = upsertOrganization(h.db, { name, provenance: "fixture" });
  return upsertFacility(h.db, { name, operatorOrgId: org, city: "Oakland", state: "CA", provenance: "fixture" });
}

describe("campaign routes", () => {
  it("creates, lists, reads and edits a campaign", async () => {
    const a = fac("A Foods");
    const b = fac("B Foods");
    expect(campaignsRoute.dynamic).toBe("force-dynamic");
    expect(campaignsRoute.runtime).toBe("nodejs");

    const created = await campaignsRoute.POST(req("POST", "/api/campaigns", { name: "East Bay lookalikes" }), noParams);
    expect(created.status).toBe(201);
    const view = await created.json();
    expect(view).toMatchObject({ name: "East Bay lookalikes", memberCount: 0, members: [] });

    const add = await membersRoute.POST(req("POST", `/api/campaigns/${view.id}/members`, { facilityIds: [a, b, a] }), params(view.id));
    expect(add.status).toBe(200);
    const added = await add.json();
    expect(added).toMatchObject({ added: 2, alreadyPresent: 0, alreadyPresentFacilityIds: [] });
    // Pilot pass BP7: the applied plan (same shape as the add preview).
    expect(added.plan).toMatchObject({ campaignId: view.id, willAdd: 2, alreadyPresent: 0, unknown: [] });
    const again = await membersRoute.POST(req("POST", `/api/campaigns/${view.id}/members`, { facilityIds: [b] }), params(view.id));
    expect(await again.json()).toMatchObject({ added: 0, alreadyPresent: 1, alreadyPresentFacilityIds: [b] });
    // A site held for review is reported, not added (credibility review, decision 5).
    const held = fac("Interactive Test Map");
    h.db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ? WHERE id = ?`).run(JSON.stringify([{ code: "directory_or_map_page", text: "Identity unresolved: a map page." }]), held);
    const heldRes = await (await membersRoute.POST(req("POST", `/api/campaigns/${view.id}/members`, { facilityIds: [held] }), params(view.id))).json();
    expect(heldRes).toMatchObject({ added: 0, alreadyPresent: 0, held: [{ facilityId: held, name: "Interactive Test Map", reason: "Identity unresolved: a map page." }], mapped: [] });

    const patched = await membersRoute.PATCH(req("PATCH", `/api/campaigns/${view.id}/members`, { order: [b, a] }), params(view.id));
    expect((await patched.json()).members.map((m: { facility: { id: string } }) => m.facility.id)).toEqual([b, a]);

    const list = await (await campaignsRoute.GET(req("GET", "/api/campaigns"), noParams)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: view.id, memberCount: 2, attemptCount: 0, lastActivityAt: null, dueCallbackCount: 0 });

    const one = await campaignRoute.GET(req("GET", `/api/campaigns/${view.id}`), params(view.id));
    expect((await one.json()).memberCount).toBe(2);
  });

  it("returns 400 for invalid bodies and 404 for unknown campaigns", async () => {
    const bad = await campaignsRoute.POST(req("POST", "/api/campaigns", { name: "" }), noParams);
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe("validation");
    const notJson = await campaignsRoute.POST(req("POST", "/api/campaigns", "{oops"), noParams);
    expect(notJson.status).toBe(400);
    const missing = await campaignRoute.GET(req("GET", "/api/campaigns/cmp_x"), params("cmp_x"));
    expect(missing.status).toBe(404);
    const addMissing = await membersRoute.POST(req("POST", "/api/campaigns/cmp_x/members", { facilityIds: ["f1"] }), params("cmp_x"));
    expect(addMissing.status).toBe(404);
    const empty = await membersRoute.POST(req("POST", "/api/campaigns/cmp_x/members", { facilityIds: [] }), params("cmp_x"));
    expect(empty.status).toBe(400);
    const noop = await membersRoute.PATCH(req("PATCH", "/api/campaigns/cmp_x/members", {}), params("cmp_x"));
    expect(noop.status).toBe(400);
  });
});

describe("settings routes", () => {
  const territory: TerritoryConfig = {
    id: "east-bay-waterfront",
    name: "East Bay waterfront",
    state: "ca",
    zones: [
      { id: "oakland-alameda-estuary", name: "Oakland–Alameda estuary", zips: ["94607", "94606"], cities: ["Oakland"], neighborhoods: ["Jack London Square"] },
      { id: "alameda-point", name: "Alameda Point", zips: ["94501"], cities: ["Alameda"], neighborhoods: ["Alameda Point"], polygon: [[37.78, -122.32], [37.79, -122.29], [37.77, -122.28]] },
    ],
    searchPlaces: ["Oakland, CA", "Alameda Point", "oakland, ca"],
  };

  it("saves an edited territory (either body shape) and reads it back with updatedAt from the territories row", async () => {
    const put = await territoryRoute.PUT(req("PUT", "/api/settings/territory", { territory }), noParams);
    expect(put.status).toBe(200);
    const saved = await put.json();
    expect(saved).toMatchObject({ updatedAt: "2026-11-18T19:00:00.000Z", rechecked: 4 });
    expect(saved.territory.state).toBe("CA");
    expect(saved.territory.searchPlaces).toEqual(["Oakland, CA", "Alameda Point"]);
    expect(saved.territory.zones[1].polygon).toHaveLength(3);
    expect(saved.territory.zones[0].polygon).toBeUndefined();

    const bare = await territoryRoute.PUT(req("PUT", "/api/settings/territory", { ...territory, name: "East Bay waterfront (edited)" }), noParams);
    expect((await bare.json()).territory.name).toBe("East Bay waterfront (edited)");

    const got = await (await territoryRoute.GET(req("GET", "/api/settings/territory"), noParams)).json();
    expect(got).toMatchObject({ updatedAt: "2026-11-18T19:00:00.000Z", territory: { id: "east-bay-waterfront", name: "East Bay waterfront (edited)" } });
  });

  it("rejects invalid territories", async () => {
    const badZip = await territoryRoute.PUT(req("PUT", "/api/settings/territory", { ...territory, zones: [{ ...territory.zones[0], zips: ["9460"] }] }), noParams);
    expect(badZip.status).toBe(400);
    const noZones = await territoryRoute.PUT(req("PUT", "/api/settings/territory", { ...territory, zones: [] }), noParams);
    expect(noZones.status).toBe(400);
    const dupZones = await territoryRoute.PUT(req("PUT", "/api/settings/territory", { ...territory, zones: [territory.zones[0], territory.zones[0]] }), noParams);
    expect(dupZones.status).toBe(400);
    const badPoly = await territoryRoute.PUT(
      req("PUT", "/api/settings/territory", { ...territory, zones: [{ ...territory.zones[1], polygon: [[37.7, -122.3]] }] }),
      noParams,
    );
    expect(badPoly.status).toBe(400);
  });

  it("reports provider status without key values", async () => {
    const res = await providersRoute.GET(req("GET", "/api/settings/providers"), noParams);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ search: { configured: false, missing: "ANTHROPIC_API_KEY" }, apollo: { configured: false } });
  });
});
