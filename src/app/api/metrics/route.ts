import { appDb } from "@/lib/server";
import { handle, json } from "@/lib/http";
import { computeMetrics } from "@/lib/calls/metrics";
import type { MetricsView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/metrics?from=&to= -> MetricsView (YYYY-MM-DD days in Pacific time, or ISO timestamps; `to` inclusive). */
export const GET = handle(async (req) => {
  const p = new URL(req.url).searchParams;
  return json<MetricsView>(computeMetrics(appDb(), { from: p.get("from"), to: p.get("to") }));
});
