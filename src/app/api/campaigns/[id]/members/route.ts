import { appDb } from "@/lib/server";
import { handle, json, readJson, requestNow } from "@/lib/http";
import { addMembers, addMembersSchema, updateMembers, updateMembersSchema } from "@/lib/campaigns";
import type { AddMembersResponse, CampaignView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/campaigns/[id]/members {facilityIds, fromSearchId?} -> AddMembersResponse (idempotent per facility). */
export const POST = handle(async (req, ctx: Ctx) => {
  const { id } = await ctx.params;
  const body = await readJson(req, addMembersSchema);
  const db = appDb();
  return json<AddMembersResponse>(addMembers(db, id, body, requestNow(req)));
});

/** PATCH /api/campaigns/[id]/members {order?, remove?} -> CampaignView */
export const PATCH = handle(async (req, ctx: Ctx) => {
  const { id } = await ctx.params;
  const body = await readJson(req, updateMembersSchema);
  const db = appDb();
  return json<CampaignView>(updateMembers(db, id, body, requestNow(req)));
});
