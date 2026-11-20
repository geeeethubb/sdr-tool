import { appDb } from "@/lib/server";
import { badRequest, handle, json, requestNow } from "@/lib/http";
import { followUpViews } from "@/lib/read";
import type { FollowUpView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES = ["open", "due", "all"] as const;
type Status = (typeof STATUSES)[number];

/** GET /api/followups?status=open|due|all[&facilityId=] -> FollowUpView[] (ordered by due time). */
export const GET = handle(async (req) => {
  const params = new URL(req.url).searchParams;
  const status = (params.get("status")?.trim() || "open") as Status;
  if (!STATUSES.includes(status)) throw badRequest("status must be open, due or all");
  const facilityId = params.get("facilityId")?.trim() || null;
  return json<FollowUpView[]>(followUpViews(appDb(), { facilityIds: facilityId ? [facilityId] : null, status, now: requestNow(req) }));
});
