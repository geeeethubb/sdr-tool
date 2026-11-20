import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, readJson, requestNow } from "@/lib/http";
import { enrichPersonForFacility } from "@/lib/enrich";
import type { EnrichPersonResponse } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  facilityId: z.string().trim().min(1).max(100),
  apolloId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "Invalid Apollo id"),
});

/** POST /api/enrich/person {facilityId, apolloId} -> EnrichPersonResponse (400 provider_missing when not configured). */
export const POST = handle(async (req) => {
  const body = await readJson(req, schema);
  const db = appDb();
  return json<EnrichPersonResponse>(await enrichPersonForFacility(db, body, { now: requestNow(req) }));
});
