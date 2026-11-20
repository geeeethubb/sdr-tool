/**
 * Server read for the Workflow tab: where the reference research stands (the same reads the Research tab makes:
 * the first batch, briefs, saved searches, provider status), the names a "Back to …" link can use, and the
 * configured rep and territory names the illustrations use (never literals, rule 4). Read-only.
 */
import "server-only";
import { appDb } from "@/lib/server";
import { batchView } from "@/lib/batch/views";
import { providerStatusFor } from "@/lib/batch/setupStatus";
import { listBriefs } from "@/lib/research/company";
import { listSavedSearches } from "@/lib/research/discovery";
import { getActiveTerritory } from "@/lib/research/territory";
import { briefTitle } from "@/components/research/labels";
import { batchTerritoryName } from "@/components/research/batchRows";
import { FRESH_STATE, researchState, type ResearchState } from "@/components/workflow/researchState";
import type { BackNames } from "@/components/workflow/guideNav";

export interface WorkflowWorkspace {
  research: ResearchState;
  names: BackNames;
  /** The configured rep name (SDR_NAME), for the sample opener. */
  sdrName: string | null;
  /** The active territory's name, else the batch searches' territory; null when neither is known. */
  territoryName: string | null;
}

export function readWorkflowWorkspace(now: Date = new Date()): WorkflowWorkspace {
  try {
    const db = appDb();
    const batch = batchView(db);
    const briefs = listBriefs(db);
    const searches = listSavedSearches(db);
    const providers = providerStatusFor(db);
    const bySearch = new Map(searches.map((x) => [x.id, x]));
    let territoryName: string | null = null;
    try {
      territoryName = getActiveTerritory(db).name?.trim() || null;
    } catch {
      territoryName = null;
    }
    return {
      research: researchState({ batch, briefs, searches, providers, now }),
      names: {
        briefs: new Map(briefs.map((b) => [b.id, briefTitle(b)])),
        searches: new Map(searches.map((x) => [x.id, x.name])),
      },
      sdrName: providers.sdrName?.trim() || null,
      territoryName: territoryName ?? batchTerritoryName(batch, bySearch),
    };
  } catch (e) {
    // The guide still renders (with the fresh-workspace first step) if the workspace cannot be read.
    console.error("[workflow] could not read the workspace", e);
    return { research: FRESH_STATE, names: {}, sdrName: null, territoryName: null };
  }
}
