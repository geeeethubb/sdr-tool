/**
 * GET /api/campaigns/add-preview?ids=<comma list>&from=<searchId> -> AddPreview. Read-only (decision 3): what adding
 * these facilities would do for a new campaign and for each active campaign, from the same planner the commit uses.
 * 400 validation: no ids, more than 200, or an empty id. Unknown ids are listed in plan.unknown (never 404); an unknown
 * `from` gives fromSearch null.
 */
import { appDb } from "@/lib/server";
import { handle, json } from "@/lib/http";
import { addPreview, parseAddPreviewQuery } from "@/lib/campaigns";
import type { AddPreview } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
  const { ids, from } = parseAddPreviewQuery(new URL(req.url).searchParams);
  return json<AddPreview>(addPreview(appDb(), ids, from));
});
