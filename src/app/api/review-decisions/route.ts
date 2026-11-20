import { appDb } from "@/lib/server";
import { handle, json, readJson, requestNow } from "@/lib/http";
import { recordReviewDecision, reviewDecisionSchema } from "@/lib/review/decisions";
import type { ReviewDecisionResponse } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/review-decisions {subjectType, subjectKey, decision, value?, note?} -> ReviewDecisionResponse.
 * A rep decision (confirm / reject / rename / link / unlink, or a route's retype {value.routeType}) always wins over the
 * automatic credibility rules; the
 * subject is revalidated in the same transaction. Local-only and same-origin (handle() guards Host and CSRF).
 */
export const POST = handle(async (req) => {
  const body = await readJson(req, reviewDecisionSchema);
  return json<ReviewDecisionResponse>(recordReviewDecision(appDb(), body, requestNow(req)));
});
