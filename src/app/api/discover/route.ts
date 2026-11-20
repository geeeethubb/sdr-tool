/**
 * POST /api/discover {query, kind, referenceBriefId?, name?, editedFromSearchId?} -> StartedRun (202).
 * Accepts an industry, a reference company, a workflow, a plain-language request, or a reference brief.
 *
 * Edit this search (decision 8): `editedFromSearchId` names the saved search this run revises (400 when it names
 * none). It is stored in the run input as lineage only: the request always creates a NEW run and saved search with
 * the rep's wording, the reference brief and the active territory; the original search, its results and its history
 * are never touched (no retry).
 */
import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, notFound, readJson, badRequest } from "@/lib/http";
import type { DiscoverRequest, StartedRun } from "@/lib/api-types";
import type { DiscoveryInput, RunStatus } from "@/lib/types";
import { createRun, startRun } from "@/lib/batch/runs";
import { getActiveTerritory } from "@/lib/research/territory";
import { squish } from "@/lib/util/text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: the run started here is kept alive with after() for up to this many seconds (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

const schema = z.object({
  query: z
    .string()
    .transform((s) => squish(s))
    .pipe(z.string().min(2, "Describe what to look for").max(400, "Keep the request under 400 characters")),
  kind: z.enum(["industry", "reference_company", "workflow", "plain", "reference_brief"]),
  referenceBriefId: z.string().trim().min(1).nullish(),
  name: z
    .string()
    .transform((s) => squish(s))
    .pipe(z.string().max(120))
    .nullish(),
  editedFromSearchId: z.string().trim().min(1).max(100).nullish(),
});

/** DiscoverRequest, tolerating explicit nulls for the optional fields. */
type DiscoverBody = Pick<DiscoverRequest, "query" | "kind" | "editedFromSearchId"> & { referenceBriefId?: string | null; name?: string | null };

export const POST = handle(async (req) => {
  const body: DiscoverBody = await readJson(req, schema);
  const db = appDb();
  let referenceBriefId: string | undefined;
  if (body.referenceBriefId) {
    const brief = db.prepare(`SELECT id FROM briefs WHERE id = ?`).get(body.referenceBriefId) as { id: string } | undefined;
    if (!brief) throw notFound("Reference brief");
    referenceBriefId = brief.id;
  } else if (body.kind === "reference_brief") {
    throw badRequest("Choose the brief to search from");
  }
  let editedFromSearchId: string | undefined;
  if (body.editedFromSearchId) {
    const original = db.prepare(`SELECT id FROM saved_searches WHERE id = ?`).get(body.editedFromSearchId) as { id: string } | undefined;
    if (!original) throw badRequest("The search being edited was not found", { editedFromSearchId: body.editedFromSearchId });
    editedFromSearchId = original.id;
  }
  const territory = getActiveTerritory(db);
  const input: DiscoveryInput = {
    query: body.query,
    kind: body.kind,
    ...(referenceBriefId ? { referenceBriefId } : {}),
    ...(body.name ? { name: body.name } : {}),
    territoryId: territory.id,
    ...(editedFromSearchId ? { editedFromSearchId } : {}),
  };
  const runId = createRun(db, { kind: "discovery", label: `Discover: ${body.name || body.query}`, input });
  startRun(db, runId);
  const row = db.prepare(`SELECT status FROM runs WHERE id = ?`).get(runId) as { status: RunStatus } | undefined;
  const out: StartedRun = { runId, status: row?.status ?? "queued" };
  return json(out, 202);
});
