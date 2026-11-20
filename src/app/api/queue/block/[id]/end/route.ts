import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { endBlock } from "@/lib/calls/queue";
import type { QueueView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/queue/block/[id]/end -> QueueView (same scope, no block) */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return json<QueueView>(endBlock(appDb(), id, requestNow(req)));
});
