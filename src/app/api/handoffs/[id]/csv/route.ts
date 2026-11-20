import { appDb } from "@/lib/server";
import { handle, notFound, requestNow } from "@/lib/http";
import { csvFileName, csvResponse, getHandoff, handoffsCsv } from "@/lib/calls/handoffs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/handoffs/[id]/csv -> text/csv attachment (one handoff; blank fields stay blank). */
export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const h = getHandoff(appDb(), id);
  if (!h) throw notFound("Handoff");
  return csvResponse(handoffsCsv([h]), csvFileName(`formic-handoff-${h.fields.accountName || h.facilityName}`, requestNow(req)));
});
