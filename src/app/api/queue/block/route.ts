import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { scopeParam, startBlockSchema, startOrResumeBlock } from "@/lib/calls/queue";
import type { QueueView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/queue/block {campaignId?} -> QueueView (starts the block for that scope, or resumes the active one). */
export const POST = handle(async (req) => {
  const body = await readBody(req, startBlockSchema);
  return json<QueueView>(startOrResumeBlock(appDb(), scopeParam(body.campaignId), requestNow(req)));
});
