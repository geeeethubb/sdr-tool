/**
 * POST /api/batch/launch -> BatchView (202 while the batch is running).
 * Idempotent: the first call launches the six runs (company briefs, then the territory searches); later calls never
 * duplicate runs and only re-run work left pending for a search provider once one is configured.
 */
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { launchBatch } from "@/lib/batch/runner";
import type { BatchView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: the batch runner started here is kept alive with after() for up to this many seconds (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

export const POST = handle(async (req) => {
  const db = appDb();
  const view = launchBatch(db, requestNow(req));
  return json<BatchView>(view, view.status === "running" ? 202 : 200);
});
