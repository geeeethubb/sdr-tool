/** GET /api/briefs/[id] -> BriefView. */
import { appDb } from "@/lib/server";
import { handle, json, notFound } from "@/lib/http";
import { getBriefView } from "@/lib/research/company";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ params: Promise<{ id: string }> }>(async (_req, ctx) => {
  const { id } = await ctx.params;
  const view = getBriefView(appDb(), id);
  if (!view) throw notFound("Brief");
  return json(view);
});
