import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { updateRouteStatus } from "@/lib/calls/facility";
import type { RouteView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH /api/routes/[id] {status, reason?} -> RouteView. Retire (wrong_person / manual: this pairing only;
 * disconnected: the number for everyone) or restore (restores the number too if it had been disconnected).
 */
export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await readBody(req, z.unknown());
  return json<RouteView>(updateRouteStatus(appDb(), id, body, requestNow(req)));
});
