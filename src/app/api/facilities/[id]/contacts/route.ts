import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { upsertFacilityContact } from "@/lib/calls/facility";
import type { FacilityDetail } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/facilities/[id]/contacts UpsertContactRequest -> FacilityDetail (add or correct a contact and/or route). */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await readBody(req, z.unknown());
  return json<FacilityDetail>(upsertFacilityContact(appDb(), id, body, requestNow(req)));
});
