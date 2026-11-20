/** GET /api/briefs/[id] -> BriefView (role, call prep and derived-search fields included; read-only). */
import { appDb } from "@/lib/server";
import { handle, json, notFound, requestNow } from "@/lib/http";
import { getBriefView } from "@/lib/research/briefStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ params: Promise<{ id: string }> }>(async (req, ctx) => {
  const { id } = await ctx.params;
  const view = getBriefView(appDb(), id, requestNow(req));
  if (!view) throw notFound("Brief");
  return json(view);
});
