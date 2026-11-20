/**
 * `export const maxDuration = 800` on every route or page that can start or resume research runs (docs/vercel/DESIGN.md
 * §2): on Vercel a run started by a request lives inside that request's invocation (after()), so the invocation must be
 * allowed the Pro maximum. Checked twice: the listed route modules' exports, and a source scan of src/app so a new
 * run-starting route cannot forget it.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server", () => ({ appDb: () => null }));

import * as cronRoute from "@/app/api/cron/runs/route";
import * as researchRoute from "@/app/api/research/route";
import * as discoverRoute from "@/app/api/discover/route";
import * as launchRoute from "@/app/api/batch/launch/route";
import * as batchRoute from "@/app/api/batch/route";
import * as workspaceRoute from "@/app/api/workspace/route";
import * as retryRoute from "@/app/api/runs/[id]/retry/route";
import * as selectSiteRoute from "@/app/api/briefs/[id]/select-site/route";

/** Functions that start or resume runs (directly or through the batch runner / dependents). */
const RUN_STARTERS = /\b(startRun|runInProcess|executeRun|retryRun|launchBatch|resumeBatch|resumeOrphanedRuns|selectBriefSite|markRunBriefReady|reconcileSiteSelections|reconcileBlockedDependents|cronResume)\s*\(/;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/^(route|page|layout)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("maxDuration on run-starting routes", () => {
  it("the listed routes export maxDuration = 800 (nodejs, force-dynamic)", () => {
    const routes = { cronRoute, researchRoute, discoverRoute, launchRoute, batchRoute, workspaceRoute, retryRoute, selectSiteRoute };
    for (const [name, m] of Object.entries(routes)) {
      expect((m as { maxDuration?: number }).maxDuration, name).toBe(800);
      expect((m as { runtime?: string }).runtime, name).toBe("nodejs");
      expect((m as { dynamic?: string }).dynamic, name).toBe("force-dynamic");
    }
  });

  it("every route / page / layout in src/app that calls a run starter exports maxDuration = 800", () => {
    const appDir = path.resolve(__dirname, "..", "src", "app");
    const starters = walk(appDir).filter((f) => RUN_STARTERS.test(fs.readFileSync(f, "utf8")));
    const rel = starters.map((f) => path.relative(appDir, f).split(path.sep).join("/")).sort();
    // The scan finds exactly the known run-starting routes (a new one shows up here and must get maxDuration too).
    expect(rel).toEqual(
      [
        "api/batch/launch/route.ts",
        "api/batch/route.ts",
        "api/briefs/[id]/select-site/route.ts",
        "api/cron/runs/route.ts",
        "api/discover/route.ts",
        "api/research/route.ts",
        "api/runs/[id]/retry/route.ts",
        "api/workspace/route.ts",
      ].sort(),
    );
    for (const f of starters) expect(fs.readFileSync(f, "utf8"), f).toMatch(/^export const maxDuration = 800;$/m);
  });
});
