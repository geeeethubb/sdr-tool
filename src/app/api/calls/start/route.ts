/**
 * GET /api/calls/start -> CallsStartView. Read-only (decision 4): what empty Calls should offer, from the active
 * territory's saved research and due callbacks. Never starts a call block, adds to a campaign or dials.
 */
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { getCallsStart } from "@/lib/calls/start";
import type { CallsStartView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  return json<CallsStartView>(getCallsStart(appDb(), requestNow(req)));
});
