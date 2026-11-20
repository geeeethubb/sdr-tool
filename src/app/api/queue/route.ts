import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { getQueue, scopeParam } from "@/lib/calls/queue";
import type { QueueView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/queue?campaignId= -> QueueView (uses the active call block for the scope, if any). */
export const GET = handle(async (req) => {
  const campaignId = scopeParam(new URL(req.url).searchParams.get("campaignId"));
  return json<QueueView>(getQueue(appDb(), campaignId, requestNow(req)));
});
