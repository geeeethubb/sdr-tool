import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { reorderBlock, reorderSchema } from "@/lib/calls/queue";
import type { QueueView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/queue/block/[id]/reorder {facilityIds} -> QueueView */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await readBody(req, reorderSchema);
  return json<QueueView>(reorderBlock(appDb(), id, body.facilityIds, requestNow(req)));
});
