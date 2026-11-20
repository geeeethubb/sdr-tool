import { appDb } from "@/lib/server";
import { handle, json, readJson, requestNow } from "@/lib/http";
import { createCampaign, createCampaignSchema, createCampaignWithMembers, listCampaigns } from "@/lib/campaigns";
import type { CampaignSummary, CampaignView, CreateCampaignWithMembersResponse } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/campaigns -> CampaignSummary[] (with dueCallbackCount: callbacks due now for each campaign's members). */
export const GET = handle(async (req) => {
  const db = appDb();
  return json<CampaignSummary[]>(listCampaigns(db, requestNow(req)));
});

/**
 * POST /api/campaigns {name, description?} -> CampaignView (201).
 * With facilityIds (and fromSearchId?, requestKey?): create and add in ONE transaction (decision 3) ->
 * CreateCampaignWithMembersResponse, 201 created; 200 with created: false when requestKey was already used (the first
 * result, nothing created twice); 409 nothing_to_add (details: the plan) when nothing would be added.
 */
export const POST = handle(async (req) => {
  const body = await readJson(req, createCampaignSchema);
  const db = appDb();
  const now = requestNow(req);
  if (body.facilityIds) {
    const res = createCampaignWithMembers(db, body, now);
    return json<CreateCampaignWithMembersResponse>(res.body, res.status);
  }
  return json<CampaignView>(createCampaign(db, body, now), 201);
});
