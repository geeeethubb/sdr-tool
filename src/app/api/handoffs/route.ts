import { appDb } from "@/lib/server";
import { handle, json } from "@/lib/http";
import { listHandoffs } from "@/lib/calls/handoffs";
import type { HandoffView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/handoffs -> HandoffView[] (newest first) */
export const GET = handle(async () => json<HandoffView[]>(listHandoffs(appDb())));
