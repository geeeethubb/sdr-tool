import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { skipInBlock, skipSchema } from "@/lib/calls/queue";
import type { QueueView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/queue/block/[id]/skip {facilityId, undo?} -> QueueView */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await readBody(req, skipSchema);
  return json<QueueView>(skipInBlock(appDb(), id, body.facilityId, body.undo, requestNow(req)));
});
