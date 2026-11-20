/** GET /api/batch -> BatchView (runs ordered by slot). Resumes an interrupted batch first. */
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { resumeBatch } from "@/lib/batch/runner";
import type { DB } from "@/lib/db";
import { batchView } from "@/lib/batch/views";
import type { BatchView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: runs this poll resumes are kept alive with after() for up to this many seconds (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

export const GET = handle(async (req) => {
  const db = appDb();
  resumeSafely(db, requestNow(req));
  return json<BatchView>(batchView(db));
});

/** Resuming is best-effort: a failure to resume must not hide the saved workspace. */
function resumeSafely(db: DB, now: Date): void {
  try {
    resumeBatch(db, now);
  } catch (e) {
    console.error("[batch] resume failed", e);
  }
}
