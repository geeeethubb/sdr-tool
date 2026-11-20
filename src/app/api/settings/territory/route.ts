import { z } from "zod";
import type { DB } from "@/lib/db";
import { appDb } from "@/lib/server";
import { handle, json, readJson } from "@/lib/http";
import { getActiveTerritory, saveTerritory } from "@/lib/research/territory";
import type { TerritorySettings } from "@/lib/api-types";
import type { TerritoryConfig } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const slug = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*$/i, "Use letters, numbers and dashes");

const zoneSchema = z.object({
  id: slug,
  name: z.string().trim().min(1).max(80),
  polygon: z
    .array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]))
    .min(3, "A polygon needs at least three points")
    .max(1000)
    .nullish(),
  zips: z.array(z.string().trim().regex(/^\d{5}$/, "ZIP codes are five digits")).max(300).default([]),
  cities: z.array(z.string().trim().min(1).max(80)).max(60).default([]),
  neighborhoods: z.array(z.string().trim().min(1).max(80)).max(150).default([]),
  notes: z.string().trim().max(1000).nullish(),
});

const territorySchema = z
  .object({
    id: slug,
    name: z.string().trim().min(1).max(80),
    state: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, "Use the two-letter state code")
      .transform((s) => s.toUpperCase()),
    zones: z.array(zoneSchema).min(1, "Keep at least one zone").max(40),
    searchPlaces: z.array(z.string().trim().min(1).max(80)).max(60).default([]),
  })
  .refine((t) => new Set(t.zones.map((z) => z.id)).size === t.zones.length, { message: "Zone ids must be unique", path: ["zones"] });

/** Accept either a TerritorySettings body ({ territory }) or a bare TerritoryConfig. */
const bodySchema = z.union([z.object({ territory: territorySchema }).transform((b) => b.territory), territorySchema]);

function toConfig(t: z.output<typeof territorySchema>): TerritoryConfig {
  const dedupe = (xs: string[]) => {
    const seen = new Set<string>();
    return xs.filter((x) => !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase()));
  };
  return {
    id: t.id,
    name: t.name,
    state: t.state,
    searchPlaces: dedupe(t.searchPlaces),
    zones: t.zones.map((z) => ({
      id: z.id,
      name: z.name,
      ...(z.polygon ? { polygon: z.polygon.map(([lat, lng]) => [lat, lng] as [number, number]) } : {}),
      zips: dedupe(z.zips),
      cities: dedupe(z.cities),
      neighborhoods: dedupe(z.neighborhoods),
      ...(z.notes ? { notes: z.notes } : {}),
    })),
  };
}

function territoryUpdatedAt(db: DB, id: string): string | null {
  const r =
    (db.prepare(`SELECT updated_at FROM territories WHERE id = ?`).get(id) as { updated_at: string } | undefined) ??
    (db.prepare(`SELECT updated_at FROM territories WHERE is_default = 1 ORDER BY updated_at DESC LIMIT 1`).get() as { updated_at: string } | undefined);
  return r?.updated_at ?? null;
}

/** GET /api/settings/territory -> TerritorySettings */
export const GET = handle(async () => {
  const db = appDb();
  const territory = getActiveTerritory(db);
  return json<TerritorySettings>({ territory, updatedAt: territoryUpdatedAt(db, territory.id) ?? new Date(0).toISOString() });
});

/** PUT /api/settings/territory {territory} | TerritoryConfig -> TerritorySettings (+ rechecked facility count) */
export const PUT = handle(async (req) => {
  const cfg = toConfig(await readJson(req, bodySchema));
  const db = appDb();
  const saved = saveTerritory(db, cfg);
  const territory = getActiveTerritory(db);
  return json<TerritorySettings & { rechecked: number }>({
    territory,
    updatedAt: territoryUpdatedAt(db, territory.id) ?? saved.updatedAt,
    rechecked: saved.rechecked,
  });
});
