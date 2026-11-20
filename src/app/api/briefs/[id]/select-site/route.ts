/** POST /api/briefs/[id]/select-site {facilityId} -> BriefView. The facility must be one of the brief's candidates. */
import { z } from "zod";
import { appDb } from "@/lib/server";
import { HttpError, handle, json, readJson } from "@/lib/http";
import type { SelectSiteRequest } from "@/lib/api-types";
import { BriefSelectionError, selectBriefSite } from "@/lib/research/company";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: discovery runs re-queued by a site choice start here and are kept alive with after() (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

const schema: z.ZodType<SelectSiteRequest> = z.object({ facilityId: z.string().trim().min(1, "Choose a site") });

export const POST = handle<{ params: Promise<{ id: string }> }>(async (req, ctx) => {
  const { id } = await ctx.params;
  const body = await readJson(req, schema);
  try {
    return json(selectBriefSite(appDb(), id, body.facilityId));
  } catch (e) {
    if (e instanceof BriefSelectionError) {
      throw new HttpError(e.status, e.message, e.status === 404 ? "not_found" : "validation");
    }
    throw e;
  }
});
