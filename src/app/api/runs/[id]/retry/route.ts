/**
 * POST /api/runs/[id]/retry -> RunView (202 while queued/running).
 * Retries one failed / pending / blocked / partial / needs-selection run; successful runs are returned untouched.
 */
import { appDb } from "@/lib/server";
import { handle, json, notFound } from "@/lib/http";
import { retryRun, RunStateError } from "@/lib/batch/runs";
import type { RunView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: the retried run is kept alive with after() for up to this many seconds (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

export const POST = handle<{ params: Promise<{ id: string }> }>(async (_req, ctx) => {
  const { id } = await ctx.params;
  let view: RunView;
  try {
    view = retryRun(appDb(), id);
  } catch (e) {
    if (e instanceof RunStateError && e.code === "not_found") throw notFound("Run");
    throw e;
  }
  return json<RunView>(view, view.status === "queued" || view.status === "running" ? 202 : 200);
});
