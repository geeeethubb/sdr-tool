/**
 * POST /api/research {query, location?} -> StartedRun (202). Named-company research runs in the background.
 *
 * `location` is the optional "Plant city or address" of Research a company ("Bartlett, IL", "1350 Munger Rd, Bartlett,
 * IL 60103"). A location typed into the name field instead is split off the name (splitCompanyQuery); the field wins
 * over a split. The run's query is the company part only, and the location becomes the rep's hints (expected city /
 * state / street, city- and street-qualified searches), so research looks for that plant and selects it when found.
 * Without a location the run input is exactly { query }, as before.
 */
import { z } from "zod";
import { appDb } from "@/lib/server";
import { badRequest, handle, json, readJson } from "@/lib/http";
import type { ResearchRequest, StartedRun } from "@/lib/api-types";
import type { RunStatus } from "@/lib/types";
import { createRun, startRun } from "@/lib/batch/runs";
import { LOCATION_HELP, LOCATION_MAX, researchRequestInput } from "@/lib/research/queryLocation";
import { squish } from "@/lib/util/text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: the run started here is kept alive with after() for up to this many seconds (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

const schema: z.ZodType<ResearchRequest> = z.object({
  query: z
    .string()
    .transform((s) => squish(s))
    .pipe(z.string().min(2, "Enter a company name or domain").max(200, "Keep the company name under 200 characters")),
  location: z
    .string()
    .transform((s) => squish(s))
    .pipe(z.string().max(LOCATION_MAX, "Keep the plant location under 200 characters"))
    .nullish(),
});

export const POST = handle(async (req) => {
  const body = await readJson(req, schema);
  const target = researchRequestInput(body.query, body.location);
  // details.field names the input to mark invalid (the plant location, not the company name).
  if (!target) throw badRequest(LOCATION_HELP, { field: "location" });
  const db = appDb();
  const runId = createRun(db, { kind: "company_research", label: target.label, input: target.input });
  startRun(db, runId);
  const row = db.prepare(`SELECT status FROM runs WHERE id = ?`).get(runId) as { status: RunStatus } | undefined;
  const out: StartedRun = { runId, status: row?.status ?? "queued" };
  return json(out, 202);
});
