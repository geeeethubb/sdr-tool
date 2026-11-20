import { appDb } from "@/lib/server";
import { handle, json, readJson, requestNow } from "@/lib/http";
import { createCampaign, createCampaignSchema, listCampaigns } from "@/lib/campaigns";
import type { CampaignSummary, CampaignView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/campaigns -> CampaignSummary[] */
export const GET = handle(async () => {
  const db = appDb();
  return json<CampaignSummary[]>(listCampaigns(db));
});

/** POST /api/campaigns {name, description?} -> CampaignView (201) */
export const POST = handle(async (req) => {
  const body = await readJson(req, createCampaignSchema);
  const db = appDb();
  return json<CampaignView>(createCampaign(db, body, requestNow(req)), 201);
});
