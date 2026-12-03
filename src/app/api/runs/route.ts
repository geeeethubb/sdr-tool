/**
 * GET /api/runs -> OwnRunsView: the rep's own "Research a company" runs (no batch) that have no brief yet or are
 * queued, running, pending or failed — newest first, at most 10, from the last 14 days (ownRunsView). Research home
 * lists them at the top of Your research and polls this while one is queued or running. Read-only: it never starts or
 * resumes a run (the run's own start, Retry and the cron do that).
 */
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { ownRunsView } from "@/lib/batch/views";
import type { OwnRunsView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  return json<OwnRunsView>(ownRunsView(appDb(), requestNow(req)));
});
