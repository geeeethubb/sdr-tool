/**
 * POST /api/research {query, location?}: the optional plant location of Research a company becomes the run's
 * location hints (locationSource "rep") and its label names both ("Research: Creative Werks — Bartlett, IL"); a
 * location typed into the name field is split off, so the run's query is the company only; the location field wins
 * over a split; an unreadable or over-long location is a 400; without a location the run input is exactly {query}.
 * Runs execute in-process with the labeled fixture provider. TEST DATA ONLY: a temp database; never ./data.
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
import { LOCATION_HELP } from "@/lib/research/queryLocation";
import type { ApiError, StartedRun } from "@/lib/api-types";
import type { CompanyResearchInput } from "@/lib/types";
import * as researchRoute from "@/app/api/research/route";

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
  researchRoute.POST(
    new Request("http://localhost/api/research", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({}) },
  );

async function started(body: unknown): Promise<{ label: string; input: CompanyResearchInput }> {
  const res = await post(body);
  expect(res.status).toBe(202);
  const { runId } = (await res.json()) as StartedRun;
  await awaitRunsIdle(db);
  const row = db.prepare(`SELECT label, input_json FROM runs WHERE id = ?`).get(runId) as { label: string; input_json: string };
  return { label: row.label, input: JSON.parse(row.input_json) as CompanyResearchInput };
}

describe("POST /api/research with a plant location", () => {
  it("without a location the run input is exactly {query} (the single-field flow)", async () => {
    expect(await started({ query: "Creative Werks" })).toEqual({ label: "Research: Creative Werks", input: { query: "Creative Werks" } });
    expect((await started({ query: "Creative Werks", location: "   " })).input).toEqual({ query: "Creative Werks" });
    expect((await started({ query: "Creative Werks", location: null })).input).toEqual({ query: "Creative Werks" });
  });

  it("the location field becomes the rep's hints and the label names both", async () => {
    const run = await started({ query: "Creative Werks", location: "  1350 Munger Rd,  Bartlett, IL 60103 " });
    expect(run.label).toBe("Research: Creative Werks — 1350 Munger Rd, Bartlett, IL 60103");
    expect(run.input).toEqual({
      query: "Creative Werks",
      hints: {
        locationSource: "rep",
        expectedCity: "Bartlett",
        expectedState: "IL",
        expectedStreet: "1350 Munger Rd",
        expectedZip: "60103",
        extraQueries: ["Creative Werks Bartlett IL", "Creative Werks 1350 Munger Rd Bartlett"],
      },
    });
  });

  it("an address typed into the name field is split off; the location field wins over it", async () => {
    const split = await started({ query: "Creative Werks 1350 Munger Rd Bartlett IL 60103" });
    expect(split.input.query).toBe("Creative Werks");
    expect(split.input.hints?.expectedStreet).toBe("1350 Munger Rd");
    expect(split.label).toBe("Research: Creative Werks — 1350 Munger Rd, Bartlett, IL 60103");

    const both = await started({ query: "Creative Werks, Elk Grove Village, IL", location: "Bartlett, IL" });
    expect(both.label).toBe("Research: Creative Werks — Bartlett, IL");
    expect(both.input.query).toBe("Creative Werks");
    expect(both.input.hints).toMatchObject({ expectedCity: "Bartlett", expectedState: "IL", locationSource: "rep" });
  });

  it("an unreadable location is a 400 that says what to enter; an over-long one is a 400", async () => {
    const bad = await post({ query: "Creative Werks", location: "near the airport by the highway exit ramp" });
    expect(bad.status).toBe(400);
    const body = (await bad.json()) as ApiError;
    expect(body.code).toBe("validation");
    expect(body.error).toBe(LOCATION_HELP);
    // The field to mark invalid is the location, not the company name.
    expect(body.details).toEqual({ field: "location" });
    for (const typed of ["Chicago suburbs", "Munger Road"]) {
      const res = await post({ query: "Creative Werks", location: typed });
      expect(res.status, typed).toBe(400);
    }
    // Typed shapes the field reads: no space after the comma, an AP abbreviation, a lead-in and facility word.
    expect((await started({ query: "Creative Werks", location: "Bartlett,Ill." })).input.hints).toMatchObject({ expectedCity: "Bartlett", expectedState: "IL" });
    expect((await started({ query: "Creative Werks", location: "the Bartlett plant" })).input.hints).toMatchObject({ expectedCity: "Bartlett" });
    const long = await post({ query: "Creative Werks", location: `Bartlett, IL ${"x".repeat(200)}` });
    expect(long.status).toBe(400);
  });
});
