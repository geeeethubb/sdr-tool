import { z } from "zod";
import { appDb } from "@/lib/server";
import { badRequest, handle, json, notFound, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { saveCall } from "@/lib/calls/save";
import { activityViews } from "@/lib/calls/activity";
import type { ActivityView, SaveCallResponse } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/calls SaveCallRequest -> SaveCallResponse. One transaction; idempotent on idempotencyKey
 * (a retried save returns the original activity with duplicate: true and status 200; a new save is 201).
 */
export const POST = handle(async (req) => {
  const body = await readBody(req, z.unknown());
  const res = saveCall(appDb(), body, requestNow(req));
  return json<SaveCallResponse>(res, res.duplicate ? 200 : 201);
});

/** GET /api/calls?facilityId= -> ActivityView[] (history across all campaigns, newest first). */
export const GET = handle(async (req) => {
  const facilityId = new URL(req.url).searchParams.get("facilityId")?.trim();
  if (!facilityId) throw badRequest("facilityId is required");
  const db = appDb();
  if (!db.prepare(`SELECT 1 FROM facilities WHERE id = ?`).get(facilityId)) throw notFound("Facility");
  return json<ActivityView[]>(activityViews(db, { facilityId }, requestNow(req)));
});
