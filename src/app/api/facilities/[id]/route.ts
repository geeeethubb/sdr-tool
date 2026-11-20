import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { getFacilityDetail } from "@/lib/calls/facility";
import type { FacilityDetail } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/facilities/[id]?searchId=<id> -> FacilityDetail (one record and one call history across campaigns).
 * `searchId` (optional) is the search the rep came from; its result supplies the call prep's fit. An unknown or blank
 * id falls back to the facility's first eligible match, as when the page is opened without one.
 */
export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const searchId = new URL(req.url).searchParams.get("searchId")?.trim() || null;
  return json<FacilityDetail>(getFacilityDetail(appDb(), id, requestNow(req), { searchId }));
});
