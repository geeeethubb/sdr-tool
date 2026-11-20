import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, notFound, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { getHandoff, updateHandoff } from "@/lib/calls/handoffs";
import type { HandoffView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/handoffs/[id] -> HandoffView */
export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const h = getHandoff(appDb(), id);
  if (!h) throw notFound("Handoff");
  return json<HandoffView>(h);
});

/** PATCH /api/handoffs/[id] {fields?, status?} -> HandoffView (only known handoff fields are merged). */
export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await readBody(req, z.unknown());
  return json<HandoffView>(updateHandoff(appDb(), id, body, requestNow(req)));
});
