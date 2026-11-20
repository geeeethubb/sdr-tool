/** GET /api/runs/[id] -> RunDetail (inputs, status, queries, criteria, outputs, attempts and sources). */
import { appDb } from "@/lib/server";
import { handle, json, notFound } from "@/lib/http";
import { getRunDetail } from "@/lib/batch/runs";
import type { RunDetail } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ params: Promise<{ id: string }> }>(async (_req, ctx) => {
  const { id } = await ctx.params;
  const detail = getRunDetail(appDb(), id);
  if (!detail) throw notFound("Run");
  return json<RunDetail>(detail);
});
