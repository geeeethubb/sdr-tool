import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { setOrganizationDnc } from "@/lib/calls/facility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/organizations/[id]/dnc {dnc, reason?} -> { ok: true, orgId, dnc } (suppressed across campaigns). */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await readBody(req, z.unknown());
  return json(setOrganizationDnc(appDb(), id, body, requestNow(req)));
});
