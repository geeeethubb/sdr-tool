/** Route wiring for Apollo enrichment without a key: search answers configured=false (200); enrich is a 400. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "@/lib/db";
import { upsertFacility, upsertOrganization } from "@/lib/repo";

const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/db").DB }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));

import * as searchRoute from "@/app/api/enrich/people-search/route";
import * as personRoute from "@/app/api/enrich/person/route";

let file: string;

beforeEach(() => {
  file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  h.db = openDb(file);
  vi.stubEnv("APOLLO_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  h.db.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
});

const noParams = { params: Promise.resolve({}) };
const post = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("enrich routes without APOLLO_API_KEY", () => {
  it("people search returns configured=false with HTTP 200", async () => {
    const org = upsertOrganization(h.db, { name: "Harbor Snacks", domain: "harborsnacks.example", provenance: "fixture" });
    const facilityId = upsertFacility(h.db, { name: "Harbor Snacks — Oakland", operatorOrgId: org, city: "Oakland", state: "CA", provenance: "fixture" });
    const res = await searchRoute.POST(post("/api/enrich/people-search", { facilityId }), noParams);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configured: false, candidates: [], query: {} });
  });

  it("enrich person is a 400 provider_missing; bad bodies are 400 validation", async () => {
    const res = await personRoute.POST(post("/api/enrich/person", { facilityId: "fac_1", apolloId: "abc123" }), noParams);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "provider_missing" });
    const bad = await personRoute.POST(post("/api/enrich/person", { facilityId: "fac_1", apolloId: "../etc" }), noParams);
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe("validation");
    const badSearch = await searchRoute.POST(post("/api/enrich/people-search", { titles: ["x"] }), noParams);
    expect(badSearch.status).toBe(400);
  });
});
