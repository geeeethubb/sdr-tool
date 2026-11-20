/** POST /api/research {query} -> StartedRun (202). Named-company research runs in the background. */
import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, readJson } from "@/lib/http";
import type { ResearchRequest, StartedRun } from "@/lib/api-types";
import type { CompanyResearchInput, RunStatus } from "@/lib/types";
import { createRun, startRun } from "@/lib/batch/runs";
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
});

export const POST = handle(async (req) => {
  const body = await readJson(req, schema);
  const db = appDb();
  const input: CompanyResearchInput = { query: body.query };
  const runId = createRun(db, { kind: "company_research", label: `Research: ${body.query}`, input });
  startRun(db, runId);
  const row = db.prepare(`SELECT status FROM runs WHERE id = ?`).get(runId) as { status: RunStatus } | undefined;
  const out: StartedRun = { runId, status: row?.status ?? "queued" };
  return json(out, 202);
});
