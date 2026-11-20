/** GET /api/workspace -> WorkspaceView. Also resumes a batch interrupted by a restart (no duplicate runs). */
import { appDb } from "@/lib/server";
import { handle, json, requestNow } from "@/lib/http";
import { resumeBatch } from "@/lib/batch/runner";
import type { DB } from "@/lib/db";
import { workspaceView } from "@/lib/batch/views";
import type { WorkspaceView } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel: runs this read resumes are kept alive with after() for up to this many seconds (docs/vercel/DESIGN.md §2).
export const maxDuration = 800;

export const GET = handle(async (req) => {
  const db = appDb();
  const now = requestNow(req);
  resumeSafely(db, now);
  return json<WorkspaceView>(workspaceView(db, now));
});

/** Resuming is best-effort: a failure to resume must not hide the saved workspace. */
function resumeSafely(db: DB, now: Date): void {
  try {
    resumeBatch(db, now);
  } catch (e) {
    console.error("[batch] resume failed", e);
  }
}
