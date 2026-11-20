/** GET /api/searches/[id] -> SavedSearchView (query, criteria, territory snapshot, run and dated results). */
import { appDb } from "@/lib/server";
import { handle, json, notFound } from "@/lib/http";
import { getSavedSearchView } from "@/lib/research/discovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ params: Promise<{ id: string }> }>(async (_req, ctx) => {
  const { id } = await ctx.params;
  const view = getSavedSearchView(appDb(), id);
  if (!view) throw notFound("Saved search");
  return json(view);
});
