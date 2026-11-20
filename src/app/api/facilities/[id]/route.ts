import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { getFacilityDetail } from "@/lib/calls/facility";
import type { FacilityDetail } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/facilities/[id] -> FacilityDetail (one record and one call history across campaigns). */
export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return json<FacilityDetail>(getFacilityDetail(appDb(), id, requestNow(req)));
});
