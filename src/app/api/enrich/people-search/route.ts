import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, readJson } from "@/lib/http";
import { searchPeopleForFacility } from "@/lib/enrich";
import type { PeopleSearchResponse } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  facilityId: z.string().trim().min(1).max(100),
  titles: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});

/**
 * POST /api/enrich/people-search {facilityId, titles?} -> PeopleSearchResponse.
 * Without APOLLO_API_KEY: { configured: false, candidates: [] } with HTTP 200.
 */
export const POST = handle(async (req) => {
  const body = await readJson(req, schema);
  const db = appDb();
  return json<PeopleSearchResponse>(await searchPeopleForFacility(db, body));
});
