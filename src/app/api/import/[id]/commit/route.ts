import { z } from "zod";
import { appDb } from "@/lib/server";
import { handle, json, readJson, requestNow } from "@/lib/http";
import { commitImport } from "@/lib/crm";
import type { ImportCommitResult } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const commitSchema = z.object({
  resolutions: z
    .record(
      z.string().min(1).max(100),
      z.object({
        facilityId: z.string().min(1).max(100).nullish(),
        orgId: z.string().min(1).max(100).nullish(),
        action: z.enum(["link", "new", "skip"]),
      }),
    )
    .default({}),
});

/** POST /api/import/[id]/commit {resolutions} -> ImportCommitResult (idempotent). */
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await readJson(req, commitSchema);
  const db = appDb();
  return json<ImportCommitResult>(await commitImport(db, id, body, requestNow(req)));
});
