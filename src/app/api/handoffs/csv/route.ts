import { appDb } from "@/lib/server";
import { handle, requestNow } from "@/lib/http";
import { csvFileName, csvResponse, handoffsCsv, listHandoffs } from "@/lib/calls/handoffs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/handoffs/csv -> text/csv attachment with every handoff (newest first). */
export const GET = handle(async (req) => csvResponse(handoffsCsv(listHandoffs(appDb())), csvFileName("formic-handoffs", requestNow(req))));
