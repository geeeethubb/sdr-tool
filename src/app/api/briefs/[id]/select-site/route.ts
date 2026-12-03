/** POST /api/briefs/[id]/select-site {facilityId} -> BriefView. The facility must be one of the brief's candidates. */
import { z } from "zod";
import { appDb } from "@/lib/server";
import { HttpError, handle, json, readJson } from "@/lib/http";
import type { SelectSiteRequest } from "@/lib/api-types";
import { isRetryableTransactionError } from "@/lib/db/libsqlCompat";
import { BriefSelectionError, selectBriefSite } from "@/lib/research/company";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: discovery runs re-queued by a site choice start here and are kept alive with after() (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

const schema: z.ZodType<SelectSiteRequest> = z.object({ facilityId: z.string().trim().min(1, "Choose a site") });

/** Wait before the one retry: long enough for another instance's write (a research run, the cron) to finish. */
const SELECT_SITE_RETRY_DELAY_MS = 750;

/** Says nothing certain about what was saved: a COMMIT whose reply was lost may still have gone through. */
const BUSY_MESSAGE = "The database was busy, so the site may not have been selected. Reload the page and try again in a moment.";

export const POST = handle<{ params: Promise<{ id: string }> }>(async (req, ctx) => {
  const { id } = await ctx.params;
  const body = await readJson(req, schema);
  const run = () => selectBriefSite(appDb(), id, body.facilityId);
  try {
    try {
      return json(run());
    } catch (e) {
      // A lost connection, a write lock Turso took back after its 5 s limit, or a busy database: nothing was half-saved
      // (the wrapper never commits a broken transaction) and selectBriefSite is safe to run again as a whole.
      if (!isRetryableTransactionError(e)) throw e;
      console.error(`[api] POST /api/briefs/${id}/select-site: retrying once after`, e);
      await new Promise((r) => setTimeout(r, SELECT_SITE_RETRY_DELAY_MS));
      return json(run());
    }
  } catch (e) {
    if (e instanceof BriefSelectionError) {
      throw new HttpError(e.status, e.message, e.status === 404 ? "not_found" : "validation");
    }
    if (isRetryableTransactionError(e)) {
      console.error(`[api] POST /api/briefs/${id}/select-site: still failing after a retry`, e);
      throw new HttpError(503, BUSY_MESSAGE, "busy");
    }
    throw e;
  }
});
