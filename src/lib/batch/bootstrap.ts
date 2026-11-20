/**
 * Idempotent workspace setup, safe to call on every start (and on every request):
 *
 * 1. The default territory row (DEFAULT_TERRITORY, is_default 1) when no default territory exists. An edited
 *    territory is never overwritten.
 * 2. The singleton first batch (kind 'first_batch') and its six run slots from definitions.ts, status 'defined',
 *    with stable ids `stableId('run','first_batch',slot)` and slots 4–6 depending on slots 1–3. INSERT OR IGNORE
 *    semantics: repeated calls never duplicate. Slots that were never launched are kept in sync with the definitions.
 * 3. The saved public research corpus and Formic references (src/lib/saved/load.ts; skipped when unchanged).
 * 4. The credibility review (src/lib/review/revalidate.ts) over every stored record when the stored rules version is
 *    older than CREDIBILITY_RULES_VERSION, or when the saved corpus was (re)loaded. Repeatable: a second run is a no-op.
 */
import type { DB } from "../db";
import { FIRST_BATCH, FIRST_BATCH_NAME } from "./definitions";
import { DEFAULT_TERRITORY } from "../research/territory";
import { loadSavedCorpus, SAVED_CORPUS } from "../saved/load";
import { nowIso, stableId } from "../util/ids";
import { revalidateIfOutdated } from "../review/revalidate";

export const FIRST_BATCH_KIND = "first_batch";
export const FIRST_BATCH_ID = stableId("batch", FIRST_BATCH_KIND);

/** Stable id of a first-batch run slot (1–6). */
export function firstBatchRunId(slot: number): string {
  return stableId("run", FIRST_BATCH_KIND, slot);
}

/**
 * Idempotent workspace setup: default territory, the first-batch row with its six run slots (status "defined"),
 * the saved public research corpus (labeled saved/demo), and Formic references. Safe to call on every start.
 */
export function ensureWorkspace(db: DB): void {
  db.transaction(() => {
    const now = nowIso();
    ensureDefaultTerritory(db, now);
    ensureFirstBatch(db, now);
  }).immediate();
  const loaded = loadSavedCorpus(db, SAVED_CORPUS);
  try {
    revalidateIfOutdated(db, new Date(), !loaded.skipped);
  } catch (e) {
    // Saved work stays usable; the version is not recorded, so the next start retries the review.
    console.error("[review] Credibility review at startup failed:", e);
  }
}

function ensureDefaultTerritory(db: DB, now: string): void {
  const hasDefault = db.prepare(`SELECT 1 FROM territories WHERE is_default = 1 LIMIT 1`).get();
  if (hasDefault) return;
  db.prepare(
    `INSERT INTO territories (id, name, config_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET is_default = 1, updated_at = excluded.updated_at`,
  ).run(DEFAULT_TERRITORY.id, DEFAULT_TERRITORY.name, JSON.stringify(DEFAULT_TERRITORY), now, now);
}

function ensureFirstBatch(db: DB, now: string): void {
  db.prepare(
    `INSERT INTO batches (id, kind, name, status, created_at, updated_at) VALUES (?, ?, ?, 'defined', ?, ?)
     ON CONFLICT DO NOTHING`,
  ).run(FIRST_BATCH_ID, FIRST_BATCH_KIND, FIRST_BATCH_NAME, now, now);
  const batchId = (db.prepare(`SELECT id FROM batches WHERE kind = ?`).get(FIRST_BATCH_KIND) as { id: string }).id;

  const slotId = (slot: number): string | null =>
    (db.prepare(`SELECT id FROM runs WHERE batch_id = ? AND slot = ?`).get(batchId, slot) as { id: string } | undefined)?.id ?? null;

  const insert = db.prepare(
    `INSERT OR IGNORE INTO runs (id, batch_id, slot, kind, label, input_json, depends_on_run_id, status, attempt_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'defined', 0, ?, ?)`,
  );
  // Never-launched slots follow the definitions (labels/inputs may be refined between versions).
  const sync = db.prepare(
    `UPDATE runs SET kind = ?, label = ?, input_json = ?, depends_on_run_id = ?, updated_at = ?
     WHERE batch_id = ? AND slot = ? AND status = 'defined'
       AND (kind IS NOT ? OR label IS NOT ? OR input_json IS NOT ? OR depends_on_run_id IS NOT ?)`,
  );

  // Dependencies (slots 1–3) are inserted before the runs that reference them (slots 4–6).
  for (const def of [...FIRST_BATCH].sort((a, b) => a.slot - b.slot)) {
    const dependsOn = def.dependsOnSlot != null ? slotId(def.dependsOnSlot) : null;
    const inputJson = JSON.stringify(def.input);
    insert.run(firstBatchRunId(def.slot), batchId, def.slot, def.kind, def.label, inputJson, dependsOn, now, now);
    sync.run(def.kind, def.label, inputJson, dependsOn, now, batchId, def.slot, def.kind, def.label, inputJson, dependsOn);
  }
}
