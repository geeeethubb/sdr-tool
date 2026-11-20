/** GET /api/searches -> SavedSearchSummary[] (most recently executed first). */
import { appDb } from "@/lib/server";
import { handle, json } from "@/lib/http";
import { listSavedSearches } from "@/lib/research/discovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  return json(listSavedSearches(appDb()));
});
