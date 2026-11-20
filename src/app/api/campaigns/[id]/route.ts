import { appDb } from "@/lib/server";
import { handle, json, notFound, requestNow } from "@/lib/http";
import { getCampaignView } from "@/lib/campaigns";
import type { CampaignView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/campaigns/[id] -> CampaignView */
export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const db = appDb();
  const view = getCampaignView(db, id, requestNow(req));
  if (!view) throw notFound("Campaign");
  return json<CampaignView>(view);
});
