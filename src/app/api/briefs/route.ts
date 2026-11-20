/** GET /api/briefs -> BriefSummary[] (newest first). */
import { appDb } from "@/lib/server";
import { handle, json } from "@/lib/http";
import { listBriefs } from "@/lib/research/company";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  return json(listBriefs(appDb()));
});
