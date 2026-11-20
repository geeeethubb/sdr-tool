import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { readBody } from "@/lib/calls/common";
import { logDial } from "@/lib/calls/facility";
import type { DialResponse } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/dial DialRequest -> DialResponse. Logs the dialer/copy action; it is not a call attempt. */
export const POST = handle(async (req) => {
  const body = await readBody(req, z.unknown());
  return json<DialResponse>(logDial(appDb(), body, requestNow(req)), 201);
});
